from fastapi import APIRouter
from pydantic import ValidationError
from sqlalchemy import func, select

from app.schemas.common import SourceOrigin
from app.services.core import infer_source
from app.models import Flashcard, FsrsState, KnowledgeEdge, KnowledgeNode, KnowledgeNote, Question, Subject
from app.models.base import utc_now
from app.schemas.knowledge import (
    GraphNodeOut, KnowledgeEdgeCreateIn, KnowledgeEdgeOut, KnowledgeGraphOut, KnowledgeNoteCreateIn,
    KnowledgeNoteOut, KnowledgeNoteUpdateIn, ToFlashcardsOut,
)
from app.security import AppError
from app.services.analytics import subject_tree
from app.services.core import (
    DB, ERROR_RESPONSES, begin_write, check_node, check_subject, commit, digest, new_uid, require, update_fields,
)
from app.services.fsrs import USER, as_utc, day_window, new_card
from app.services.notes import validate_annotations
from app.services.syllabus_classifier import build_subject_note_flashcards, classify_node_uid

router = APIRouter(prefix="/knowledge", tags=["knowledge"], responses=ERROR_RESPONSES)


@router.get("/graph", response_model=KnowledgeGraphOut)
async def graph(subject_id: int, db: DB):
    await check_subject(db, subject_id)
    start, end = await day_window(db, utc_now())
    cards = dict((await db.execute(
        select(Flashcard.node_id, func.count()).where(Flashcard.subject_id == subject_id, Flashcard.user_id == USER)
        .group_by(Flashcard.node_id)
    )).all())
    review_rows = (await db.execute(
        select(Flashcard.node_id, func.min(FsrsState.due_at), func.count()).join(Flashcard.fsrs_state)
        .where(Flashcard.subject_id == subject_id, Flashcard.user_id == USER, FsrsState.state != "new",
               FsrsState.due_at < end).group_by(Flashcard.node_id)
    )).all()
    reviews = {node_id: (as_utc(first), count) for node_id, first, count in review_rows}
    counts = []
    for model in (KnowledgeNote, Question):
        counts.append(dict((await db.execute(select(model.node_id, func.count())
                                             .where(model.subject_id == subject_id).group_by(model.node_id))).all()))
    notes, questions = counts
    pending = list(reversed(await subject_tree(db, subject_id)))
    nodes = []
    while pending:
        node = pending.pop()
        pending.extend(reversed(node.children))
        first, due_count = reviews.get(node.id, (end, 0))
        if first < start:
            urgency = "overdue"
        elif due_count:
            urgency = "due_soon"
        else:
            urgency = "normal" if node.id in cards else "none"
        nodes.append(GraphNodeOut(
            **node.model_dump(include={"id", "uid", "subject_id", "parent_id", "title", "level", "weight",
                                       "summary_md", "mastery_rate"}),
            mastery_status=node.status, urgency_level=urgency, due_card_count=due_count,
            note_count=notes.get(node.id, 0), question_count=questions.get(node.id, 0),
        ))
    edges = (await db.scalars(select(KnowledgeEdge).where(KnowledgeEdge.subject_id == subject_id)
                             .order_by(KnowledgeEdge.id))).all()
    return {"subject_id": subject_id, "nodes": nodes, "edges": edges}


@router.post("/edges", response_model=KnowledgeEdgeOut, status_code=201)
async def create_edge(payload: KnowledgeEdgeCreateIn, db: DB):
    await check_subject(db, payload.subject_id, payload.source_node_id)
    await check_node(db, payload.subject_id, payload.target_node_id)
    if payload.source_node_id == payload.target_node_id:
        raise AppError(400, "ERR_EDGE_SELF_LINK", "关联边须连接两个不同节点")
    edge = KnowledgeEdge(**(payload.model_dump() | {"uid": new_uid(payload.uid)}))
    db.add(edge)
    await commit(db)
    return edge


@router.delete("/edges/{id}")
async def delete_edge(id: int, db: DB) -> dict[str, bool]:
    await db.delete(await require(db, KnowledgeEdge, id))
    await commit(db)
    return {"deleted": True}


@router.get("/notes", response_model=list[KnowledgeNoteOut])
async def list_notes(db: DB, subject_id: int | None = None, node_id: int | None = None,
                     source_origin: SourceOrigin | None = None, needs_review: bool | None = None):
    query = select(KnowledgeNote)
    if subject_id is not None:
        query = query.where(KnowledgeNote.subject_id == subject_id)
    if node_id is not None:
        query = query.where(KnowledgeNote.node_id == node_id)
    if source_origin is not None:
        query = query.where(KnowledgeNote.source_origin == source_origin)
    if needs_review is not None:
        query = query.where(KnowledgeNote.needs_review == needs_review)
    return (await db.scalars(query.order_by(KnowledgeNote.updated_at.desc(), KnowledgeNote.id))).all()


@router.get("/notes/{id}", response_model=KnowledgeNoteOut)
async def get_note(id: int, db: DB):
    return await require(db, KnowledgeNote, id)


async def _classify_note_node(db: DB, subject: Subject, title: str, raw_text: str) -> int | None:
    uid = classify_node_uid(subject.code, title=title, body=raw_text)
    if uid is None:
        return None
    return await db.scalar(select(KnowledgeNode.id).where(
        KnowledgeNode.subject_id == subject.id, KnowledgeNode.uid == uid,
    ))


@router.post("/notes", response_model=KnowledgeNoteOut, status_code=201)
async def create_note(payload: KnowledgeNoteCreateIn, db: DB):
    subject = await require(db, Subject, payload.subject_id)
    await check_node(db, subject.id, payload.node_id)
    fields = payload.model_dump()
    validate_annotations(fields["raw_text_md"], fields["annotations_json"])
    if payload.node_id is None:
        fields["node_id"] = await _classify_note_node(db, subject, payload.title, payload.raw_text_md)
    uid = new_uid(payload.uid)
    fields["source_origin"] = fields["source_origin"] or infer_source(uid)
    note = KnowledgeNote(**(fields | {"uid": uid}))
    db.add(note)
    await commit(db)
    return note


@router.put("/notes/{id}", response_model=KnowledgeNoteOut)
async def update_note(id: int, payload: KnowledgeNoteUpdateIn, db: DB):
    await begin_write(db)
    note = await require(db, KnowledgeNote, id)
    changes = update_fields(payload, ("node_id",))
    if "node_id" in changes:
        await check_node(db, note.subject_id, changes["node_id"])
    try:
        fields = KnowledgeNoteCreateIn.model_validate(vars(note) | changes).model_dump()
    except ValidationError as exc:
        error = exc.errors()[0]
        field = ".".join(map(str, error["loc"]))
        raise AppError(400, "ERR_INVALID_NOTE", f"{field}: {error['msg']}") from exc
    validate_annotations(fields["raw_text_md"], fields["annotations_json"])
    for field, value in changes.items():
        setattr(note, field, value)
    await commit(db)
    return note


@router.delete("/notes/{id}")
async def delete_note(id: int, db: DB) -> dict[str, bool]:
    await db.delete(await require(db, KnowledgeNote, id))
    await commit(db)
    return {"deleted": True}


@router.post("/notes/{id}/to-flashcards", response_model=ToFlashcardsOut)
async def note_to_cards(id: int, db: DB):
    await begin_write(db)
    note = await require(db, KnowledgeNote, id)
    subject = await require(db, Subject, note.subject_id)
    if note.node_id is None:
        note.node_id = await _classify_note_node(db, subject, note.title, note.raw_text_md)
    entries = build_subject_note_flashcards(
        subject.code, note.title, note.raw_text_md, note.annotations_json, note.confusable_pairs_json,
    )
    candidates = {f"note-card-{digest([note.uid, entry[:3]])}": entry for entry in entries}
    existing = dict((await db.execute(select(Flashcard.uid, Flashcard.id)
                                      .where(Flashcard.uid.in_(candidates)))).all())
    fresh = []
    for uid, (card_type, front, back, tags) in candidates.items():
        if uid in existing:
            continue
        card = new_card(
            uid=uid, subject_id=note.subject_id, node_id=note.node_id, source_note_id=note.id,
            card_type=card_type, front_md=front, back_md=back, tags_json=tags, mnemonic_hint=note.mnemonic_text,
            source_ref=note.source_ref, license=note.license,
            source_origin=note.source_origin, needs_review=note.needs_review,
        )
        fresh.append(card)
    db.add_all(fresh)
    await commit(db)
    card_ids = existing | {card.uid: card.id for card in fresh}
    return ToFlashcardsOut(
        created_count=len(fresh), skipped_count=len(entries) - len(fresh),
        card_ids=[card_ids[uid] for uid in candidates],
    )
