from dataclasses import dataclass
from uuid import uuid4

from pydantic import ValidationError
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.config import settings
from app.models import ExamProfile, Flashcard, KnowledgeEdge, KnowledgeNode, KnowledgeNote, Question, Subject
from app.models.base import utc_now
from app.schemas.package import ZsbPackageSchema
from app.security import AppError
from app.services.fsrs import USER, WRONG_FSRS_TAG, new_card
from app.services.grading import add_version, content_hash, validate_answer
from app.services.notes import validate_annotations
from app.services.import_records import export_records, merge_records
from app.services.core import digest, has_tag, infer_source
from app.services.syllabus_classifier import classify_node_uid, is_legacy_node_uid, resolve_canonical_node_uid

EXPORT_SOURCE = "ZSB 导出"

MODELS = {
    "knowledge_nodes": KnowledgeNode,
    "questions": Question,
    "knowledge_notes": KnowledgeNote,
    "flashcards": Flashcard,
    "knowledge_edges": KnowledgeEdge,
}
LINKS = {
    "parent_uid": ("knowledge_nodes", "parent_id"),
    "node_uid": ("knowledge_nodes", "node_id"),
    "source_question_uid": ("questions", "source_question_id"),
    "source_note_uid": ("knowledge_notes", "source_note_id"),
    "source_node_uid": ("knowledge_nodes", "source_node_id"),
    "target_node_uid": ("knowledge_nodes", "target_node_id"),
}


@dataclass
class PackageInput:
    package: ZsbPackageSchema
    without_uid: set[tuple[str, int]]


def parse_package(raw) -> PackageInput:
    absent = set()
    if isinstance(raw, dict):
        count = sum(len(items) for key in ("subjects", *MODELS)
                    if isinstance(items := raw.get(key), list))
        if count > settings.max_import_items:
            raise AppError(413, "ERR_IMPORT_ITEM_LIMIT", f"单批最多导入 {settings.max_import_items} 条")
        for key in MODELS:
            items = raw.get(key, [])
            if isinstance(items, list):
                for index, item in enumerate(items):
                    if isinstance(item, dict) and item.get("uid") in (None, ""):
                        absent.add((key, index))
                        item["uid"] = uuid4().hex
    try:
        package = ZsbPackageSchema.model_validate(raw)
    except ValidationError as exc:
        error = exc.errors()[0]
        field = ".".join(map(str, error["loc"]))
        raise AppError(400, "ERR_IMPORT_INVALID", f"{field}: {error['msg']}") from exc

    for key, index in absent:
        item = getattr(package, key)[index]
        values = item.model_dump(exclude={"uid"})
        item.uid = f"import-{digest([key, item.subject_code, fingerprint(key, values)])}"
    for key in MODELS:
        for index, item in enumerate(getattr(package, key)):
            try:
                if not item.uid.strip():
                    raise AppError(400, "ERR_INVALID_UID", "uid 不能为空")
                if key == "questions":
                    # Verification can clear the review flag on an imported question with no answer.
                    allow_empty = item.needs_review or (item.source_origin or infer_source(item.uid)) == "user_import"
                    validate_answer(item.q_type, item.answer_json, item.scoring_points_json, allow_empty)
                elif key == "knowledge_notes":
                    validate_annotations(item.raw_text_md, [a.model_dump() for a in item.annotations_json])
            except AppError as exc:
                raise AppError(400, exc.code, f"{key}[{index}]: {exc.detail}") from exc
    return PackageInput(package, absent)


def fingerprint(key: str, values: dict) -> str:
    if key == "questions":
        return content_hash(values)
    if key == "flashcards":
        return digest({field: values.get(field) for field in ("card_type", "front_md", "back_md")})
    return digest({field: value for field, value in values.items() if field not in {"subject_code", "source_origin", "needs_review"}})


def public_scoring_points(points: list[dict]) -> list[dict]:
    return [
        {key: point[key] for key in ("keyword", "score", "description") if key in point}
        for point in points
    ]


def public_answer(question: Question) -> dict:
    answer = question.answer_json
    if not isinstance(answer, dict) or not answer:
        return {}
    if question.q_type == "fill":
        raw_blanks = answer.get("blanks")
        if isinstance(raw_blanks, list):
            blanks = []
            for blank in raw_blanks:
                if isinstance(blank, dict):
                    blanks.append({key: blank[key] for key in ("acceptable", "case_sensitive") if key in blank})
                elif isinstance(blank, list):
                    blanks.append({"acceptable": [str(item) for item in blank], "case_sensitive": False})
                else:
                    blanks.append({"acceptable": [str(blank)], "case_sensitive": False})
            return {"blanks": blanks}
        fallback = answer.get("correct") or answer.get("value") or answer.get("reference_md")
        if fallback is not None:
            values = [str(v) for v in fallback] if isinstance(fallback, list) else [str(fallback)]
            return {"blanks": [{"acceptable": values, "case_sensitive": False}]}
        return {"blanks": []}
    if question.q_type in ("essay", "calc"):
        ref = answer.get("reference_md")
        if ref is None:
            ref = answer.get("reference") or answer.get("correct") or ""
        fields = {"reference_md": str(ref)}
        if isinstance(answer.get("scoring_points"), list):
            fields["scoring_points"] = public_scoring_points(answer["scoring_points"])
        return fields
    if question.q_type == "judge" and "correct" in answer:
        raw = answer["correct"]
        if isinstance(raw, bool):
            return {"correct": raw}
        if isinstance(raw, str):
            norm = raw.strip().lower()
            if norm in ("a", "t", "true", "1", "对", "正确", "yes", "✓", "√"):
                return {"correct": True}
            if norm in ("b", "f", "false", "0", "错", "错误", "no", "✗", "×"):
                return {"correct": False}
        return {}
    if question.q_type == "single" and "correct" in answer:
        raw = answer["correct"]
        if isinstance(raw, list) and raw:
            return {"correct": str(raw[0]).strip()}
        if isinstance(raw, str) and raw.strip():
            return {"correct": raw.strip()}
        return {}
    if question.q_type == "multiple" and "correct" in answer:
        raw = answer["correct"]
        if isinstance(raw, list):
            items = [str(item).strip() for item in raw if str(item).strip()]
            return {"correct": items} if items else {}
        if isinstance(raw, str) and raw.strip():
            letters = [ch for ch in raw.strip().upper() if ch.isalpha()]
            return {"correct": letters or [raw.strip()]}
        return {}
    if "correct" in answer:
        return {"correct": answer["correct"]}
    return dict(answer)


def public_fields(key: str, row, codes: dict, uid_by_id: dict) -> dict:
    from app.schemas import package as schemas

    schemas_by_key = {
        "knowledge_nodes": schemas.ZsbPackageNode,
        "questions": schemas.ZsbPackageQuestion,
        "knowledge_notes": schemas.ZsbPackageNote,
        "flashcards": schemas.ZsbPackageFlashcard,
        "knowledge_edges": schemas.ZsbPackageEdge,
    }
    fields = {}
    for name in schemas_by_key[key].model_fields:
        if name == "subject_code":
            fields[name] = codes[row.subject_id]
        elif name in LINKS:
            link_key, attribute = LINKS[name]
            fields[name] = uid_by_id[link_key].get(getattr(row, attribute))
        else:
            value = getattr(row, "tags_json" if name == "tags" else name)
            if name in ("annotations_json", "tags") and not isinstance(value, list):
                value = []
            fields[name] = value
    return fields


async def apply_package(db: AsyncSession, source: PackageInput, *, persist: bool, inserted_ids: dict | None = None) -> tuple[dict, dict]:
    package = source.package
    counts = {key: 0 for key in ("subjects", *MODELS)}
    inserted, skipped = counts.copy(), counts.copy()
    subjects = {subject.code: subject for subject in (await db.scalars(select(Subject))).all()}
    existing_ids = {subject.id: subject.code for subject in subjects.values()}
    for item in package.subjects:
        if item.code in subjects:
            skipped["subjects"] += 1
            continue
        subject = Subject(**item.model_dump())
        subjects[item.code] = subject
        inserted["subjects"] += 1
        if persist:
            db.add(subject)
    if persist:
        await db.flush()

    incoming = {key: list(enumerate(getattr(package, key))) for key in MODELS}
    subject_codes = {item.subject_code for items in incoming.values() for _, item in items}
    selected_ids = [subject_id for subject_id, code in existing_ids.items() if code in subject_codes]
    records, uid_by_id = {}, {}
    for key, model in MODELS.items():
        uids = [item.uid for _, item in incoming[key]]
        rows = (await db.scalars(select(model).where(
            or_(model.subject_id.in_(selected_ids), model.uid.in_(uids))
        ))).all()
        records[key] = {row.uid: (existing_ids[row.subject_id], row) for row in rows}
        uid_by_id[key] = {row.id: row.uid for row in rows}

    hashes = {key: {} for key in MODELS}
    for key in {key for key, _ in source.without_uid}:
        for code, row in records[key].values():
            values = public_fields(key, row, existing_ids, uid_by_id)
            values.pop("uid")
            hashes[key][(code, fingerprint(key, values))] = row

    node_map = records["knowledge_nodes"]

    def _resolve_item_node_id(subject_code, raw_node_uid, title="", body="", tags=None):
        raw = node_map.get(raw_node_uid)
        raw_id = raw[1].id if raw and raw[0] == subject_code else None
        if raw_id is not None and not is_legacy_node_uid(raw_node_uid):
            canonical = resolve_canonical_node_uid(subject_code, raw_node_uid)
            if canonical is None or canonical == raw_node_uid:
                return raw_id
        uid = classify_node_uid(subject_code, title=title, body=body, tags=tags, node_uid=raw_node_uid)
        target = node_map.get(uid)
        return target[1].id if target and target[0] == subject_code else raw_id

    def process(key: str, entries) -> list:
        fresh = []
        for index, item in entries:
            location = f"{key}[{index}] ({item.uid})"
            subject = subjects.get(item.subject_code)
            if subject is None:
                raise AppError(400, "ERR_IMPORT_REFERENCE", f"{location}.subject_code 不存在")
            code = item.subject_code
            data = item.model_dump(exclude={"uid", "subject_code"})
            linked = {}
            for field, (link_key, attribute) in LINKS.items():
                if field not in data:
                    continue
                uid = data.pop(field)
                # ZSB exports retain their original chapter links when reimported.
                if field == "node_uid" and package.meta.source_ref != EXPORT_SOURCE:
                    data[attribute] = _resolve_item_node_id(
                        code, uid, data.get("title") or data.get("stem_md") or data.get("front_md", ""),
                        data.get("raw_text_md") or data.get("analysis_md") or data.get("back_md", ""), data.get("tags"),
                    )
                    continue
                target = records[link_key].get(uid)
                if uid is not None and (target is None or target[0] != code):
                    raise AppError(400, "ERR_IMPORT_REFERENCE", f"{location}.{field} 无法在本科目解析：{uid}")
                linked[attribute] = target[1] if target else None
            if key == "knowledge_nodes":
                parent = linked["parent_id"]
                if item.level != (parent.level + 1 if parent else 1):
                    raise AppError(400, "ERR_IMPORT_REFERENCE", f"{location}.level 与父节点层级不符")
            if key == "knowledge_edges" and item.source_node_uid == item.target_node_uid:
                raise AppError(400, "ERR_IMPORT_REFERENCE", f"{location} 的关联边不能指向自身")

            existing = records[key].get(item.uid)
            if existing and existing[0] != code:
                raise AppError(400, "ERR_IMPORT_REFERENCE", f"{location}.uid 已属于其他科目")
            signature = (code, fingerprint(key, item.model_dump(exclude={"uid", "subject_code"})))
            duplicate = existing[1] if existing else None
            if duplicate is None and (key, index) in source.without_uid:
                duplicate = hashes[key].get(signature)
            if duplicate is not None:
                records[key][item.uid] = (code, duplicate)
                skipped[key] += 1
                if persist and data.get("node_id") is not None and duplicate.node_id is None:
                    duplicate.node_id = data["node_id"]
                    # A link-only repair preserves the package content timestamp.
                    if duplicate.updated_at is not None:
                        flag_modified(duplicate, "updated_at")
                if key == "questions" and persist:
                    merged = list(duplicate.tags_json or [])
                    original_count = len(merged)
                    for tag in item.tags:
                        if tag not in merged:
                            merged.append(tag)
                    if len(merged) != original_count:
                        duplicate.tags_json = merged
                        duplicate.updated_at = utc_now()
                continue

            if "source_origin" in data:
                data["source_origin"] = item.source_origin or infer_source(item.uid)
            if "tags" in data:
                data["tags_json"] = data.pop("tags")
            if key == "questions":
                data.update(current_version=1, content_hash=content_hash(data))
            data.update(uid=item.uid, subject_id=subject.id)
            data.update({field: target.id if target is not None else None for field, target in linked.items()})
            row = new_card(**data) if key == "flashcards" else MODELS[key](**data)
            records[key][item.uid] = (code, row)
            hashes[key][signature] = row
            inserted[key] += 1
            if persist:
                db.add(row)
                fresh.append(row)
        return fresh

    async def flush(location: str) -> None:
        if persist:
            try:
                await db.flush()
            except IntegrityError as exc:
                raise AppError(400, "ERR_IMPORT_CONSTRAINT", f"{location}: {exc.orig}") from exc

    for level in range(1, 6):
        process("knowledge_nodes", ((index, item) for index, item in incoming["knowledge_nodes"] if item.level == level))
        await flush(f"knowledge_nodes level {level}")
    for key in ("questions", "knowledge_notes", "flashcards", "knowledge_edges"):
        fresh = process(key, incoming[key])
        await flush(key)
        if inserted_ids is not None and persist:
            inserted_ids[key] = [row.id for row in fresh]
        if key == "questions" and persist:
            for question in fresh:
                add_version(db, question)
            await flush("question_versions")
    if persist:
        await merge_records(db, package.import_reports, package.import_inbox)
    return inserted, skipped


async def export_package(db: AsyncSession, codes: list[str] | None, include_questions: bool,
                         include_flashcards: bool, include_notes: bool) -> ZsbPackageSchema:
    query = select(Subject).order_by(Subject.sort_order, Subject.id)
    if codes:
        query = query.where(Subject.code.in_(codes))
    subjects = (await db.scalars(query)).all()
    code_by_id = {subject.id: subject.code for subject in subjects}
    if codes and set(codes) - set(code_by_id.values()):
        raise AppError(400, "ERR_UNKNOWN_SUBJECT", "共享包包含未知科目")
    enabled = {
        "knowledge_nodes": True, "questions": include_questions, "flashcards": include_flashcards,
        "knowledge_notes": include_notes, "knowledge_edges": True,
    }
    rows = {}
    for key, model in MODELS.items():
        statement = select(model).where(model.subject_id.in_(code_by_id)).order_by(model.id)
        if key == "flashcards":
            statement = statement.where(Flashcard.user_id == USER, ~has_tag(Flashcard.tags_json, WRONG_FSRS_TAG))
        rows[key] = (await db.scalars(statement)).all() if enabled[key] else []
    uid_by_id = {key: {row.id: row.uid for row in values} for key, values in rows.items()}
    payload = {key: [public_fields(key, row, code_by_id, uid_by_id) for row in values]
               for key, values in rows.items()}
    for question, public in zip(rows["questions"], payload["questions"]):
        public["answer_json"] = public_answer(question)
        public["scoring_points_json"] = public_scoring_points(question.scoring_points_json)
    profile = await db.scalar(select(ExamProfile).where(ExamProfile.is_default).order_by(ExamProfile.id).limit(1))
    meta = {"title": "ZSB 科目共享包", "source_ref": EXPORT_SOURCE}
    if profile:
        meta.update(exam_year_ref=profile.exam_year, joint_group=profile.joint_group)
    import_records = await export_records(db)
    return ZsbPackageSchema.model_validate({
        "exported_at": utc_now(), "meta": meta,
        "subjects": [vars(subject) for subject in subjects], **payload, **import_records,
    })
