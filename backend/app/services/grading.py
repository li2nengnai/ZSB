import math
import unicodedata
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Flashcard, FsrsState, Question, QuestionVersion, WrongBook
from app.models.base import utc_now
from app.security import AppError
from app.services.core import digest, require
from app.services.fsrs import USER, WEIGHTS, WRONG_FSRS_TAG

PATTERN_PREFIX = "题型:"
WRONG_FSRS_PREFIX = "wrong-fsrs-"
WRONG_BOOK_GRADES = ("wrong", "partial")

CORE_FIELDS = (
    "q_type", "stem_md", "options_json", "answer_json", "analysis_md", "scoring_points_json"
)
SNAPSHOT_FIELDS = CORE_FIELDS + (
    "uid", "subject_id", "node_id", "difficulty", "source_ref",
    "license", "verification_status", "tags_json",
)


def validate_answer(q_type: str, answer: dict, points: list[dict], needs_review: bool = False) -> None:
    if needs_review and not answer:
        return
    correct = answer.get("correct")
    if q_type == "single":
        valid = isinstance(correct, str) and bool(correct)
    elif q_type == "multiple":
        valid = isinstance(correct, list) and bool(correct) and all(
            isinstance(option, str) and option for option in correct
        ) and len(set(correct)) == len(correct)
    elif q_type == "judge":
        valid = type(correct) is bool
    elif q_type == "fill":
        blanks = answer.get("blanks")
        valid = isinstance(blanks, list) and bool(blanks) and all(
            isinstance(blank, dict)
            and isinstance(blank.get("acceptable"), list)
            and bool(blank["acceptable"])
            and all(isinstance(value, str) and value.strip() for value in blank["acceptable"])
            and type(blank.get("case_sensitive", False)) is bool
            for blank in blanks
        )
    else:
        valid = isinstance(answer.get("reference_md"), str)
        points = points or answer.get("scoring_points", [])
        valid = valid and isinstance(points, list) and all(
            isinstance(point, dict) and isinstance(point.get("keyword"), str)
            and type(point.get("score")) in (int, float)
            and math.isfinite(point["score"]) and point["score"] > 0
            for point in points
        )
    if not valid:
        raise AppError(400, "ERR_INVALID_ANSWER", f"{q_type} 题型的标准答案格式无效")


def content_hash(values: dict) -> str:
    return digest({field: values.get(field) for field in ("q_type", "stem_md", "options_json", "answer_json")})


def snapshot(question: Question) -> dict:
    return {field: getattr(question, field) for field in SNAPSHOT_FIELDS}


def add_version(db: AsyncSession, question: Question) -> None:
    db.add(QuestionVersion(
        question_id=question.id, version=question.current_version, snapshot_json=snapshot(question),
    ))


async def load_snapshot(db: AsyncSession, question_id: int, version: int) -> dict:
    result = await db.scalar(select(QuestionVersion.snapshot_json).where(
        QuestionVersion.question_id == question_id, QuestionVersion.version == version,
    ))
    if result is None:
        raise AppError(404, "ERR_QUESTION_VERSION", "题目版本不存在")
    return result


def _normalized(text: str, case_sensitive: bool) -> str:
    value = " ".join(unicodedata.normalize("NFKC", text).split())
    return value if case_sensitive else value.casefold()


def grade(question: dict, user_answer: dict) -> tuple[str, float, float]:
    q_type = question["q_type"]
    answer = question["answer_json"]
    if not answer:
        return "pending_review", 0.0, 1.0
    if q_type in ("essay", "calc"):
        points = question["scoring_points_json"] or answer.get("scoring_points", [])
        return "pending_review", 0.0, sum(point["score"] for point in points) or 1.0

    fraction = 0.0
    if q_type == "single":
        fraction = float(user_answer.get("selected") == answer["correct"])
    elif q_type == "judge":
        fraction = float(user_answer.get("value") is answer["correct"])
    elif q_type == "multiple":
        selected = user_answer.get("selected")
        if isinstance(selected, list) and selected and all(isinstance(option, str) for option in selected):
            chosen, correct = set(selected), set(answer["correct"])
            if chosen <= correct:
                fraction = len(chosen) / len(correct)
    elif q_type == "fill":
        provided = user_answer.get("blanks")
        expected = answer["blanks"]
        if isinstance(provided, list) and len(provided) <= len(expected):
            matches = 0
            for submitted, blank in zip(provided, expected):
                if isinstance(submitted, str):
                    case_sensitive = blank.get("case_sensitive", False)
                    acceptable = {_normalized(value, case_sensitive) for value in blank["acceptable"]}
                    matches += _normalized(submitted, case_sensitive) in acceptable
            fraction = matches / len(expected)
    status = "correct" if fraction == 1 else "partial" if fraction else "wrong"
    return status, fraction, 1.0


def upsert_wrong_fsrs_card(question: Question, card: Flashcard | None = None) -> Flashcard:
    values = {
        "subject_id": question.subject_id, "node_id": question.node_id, "source_question_id": question.id,
        "card_type": "qa", "front_md": question.stem_md[:500],
        "back_md": question.analysis_md[:1000] or "请前往错题重做验真",
        "tags_json": [WRONG_FSRS_TAG, *(tag for tag in question.tags_json if tag.startswith(PATTERN_PREFIX))],
    }
    if card is None:
        return Flashcard(uid=WRONG_FSRS_PREFIX + question.uid, user_id=USER, **values)
    for key, value in values.items():
        setattr(card, key, value)
    return card


async def mark_wrong(db: AsyncSession, question_id: int, at: datetime | None = None) -> int:
    at = at or utc_now()
    statement = insert(WrongBook).values(
        user_id=settings.default_user_id, question_id=question_id, wrong_count=1, last_wrong_at=at, updated_at=at,
    )
    result = await db.execute(statement.on_conflict_do_update(
        index_elements=[WrongBook.user_id, WrongBook.question_id],
        set_={"wrong_count": WrongBook.wrong_count + 1, "last_wrong_at": at, "updated_at": at,
              "mastery_status": "unmastered"},
    ).returning(WrongBook.id))
    wrong_book_id = result.scalar_one()
    question = await require(db, Question, question_id)
    card = await db.scalar(select(Flashcard).where(
        Flashcard.uid == WRONG_FSRS_PREFIX + question.uid, Flashcard.user_id == USER,
    ))
    if card is None:
        card = upsert_wrong_fsrs_card(question)
        db.add(card)
        await db.flush()
    else:
        upsert_wrong_fsrs_card(question, card)
    state = await db.scalar(select(FsrsState).where(FsrsState.card_id == card.id, FsrsState.user_id == USER))
    if state is None:
        # A learning card needs the initial FSRS Again stability and difficulty.
        db.add(FsrsState(
            user_id=USER, card_id=card.id, state="learning", stability=WEIGHTS[0], difficulty=WEIGHTS[4],
            due_at=at + timedelta(hours=24), scheduled_days=1, updated_at=at,
        ))
    else:
        state.due_at = at + timedelta(hours=12)
        state.lapses += 1
        state.updated_at = at
    return wrong_book_id
