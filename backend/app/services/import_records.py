from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Flashcard, ImportInboxRecord, ImportReportRecord, KnowledgeNote, Question
from app.schemas.import_records import SyncedImportInboxItem, SyncedImportReport, SyncedProvenance
from app.services.fsrs import as_utc

REPORT_LINKS = (
    (KnowledgeNote, "inserted_note_ids", "note_uids"),
    (Question, "inserted_question_ids", "question_uids"),
    (Flashcard, "inserted_flashcard_ids", "flashcard_uids"),
)


async def report_for_storage(db: AsyncSession, report, now) -> SyncedImportReport:
    payload = report.model_dump()
    for model, ids, uids in REPORT_LINKS:
        rows = await db.execute(select(model.id, model.uid).where(model.id.in_(payload[ids])))
        uid_by_id = dict(rows.all())
        payload[uids] = [uid_by_id[id_] for id_ in payload[ids] if id_ in uid_by_id]
    return SyncedImportReport(**payload, updated_at=now)


async def local_report(db: AsyncSession, payload: dict) -> dict:
    payload = payload.copy()
    for model, ids, uids in REPORT_LINKS:
        rows = await db.execute(select(model.uid, model.id).where(model.uid.in_(payload[uids])))
        id_by_uid = dict(rows.all())
        payload[ids] = [id_by_uid[uid] for uid in payload[uids] if uid in id_by_uid]
    routes = {"/practice?question_ids=": "inserted_question_ids",
              "/flashcards?card_ids=": "inserted_flashcard_ids"}
    payload["action_suggestions"] = [
        {**action, "route": next((prefix + ",".join(map(str, payload[ids]))
                                  for prefix, ids in routes.items() if action["route"].startswith(prefix)),
                                 action["route"])}
        for action in payload["action_suggestions"]
    ]
    return payload


async def export_records(db: AsyncSession, since=None) -> dict:
    output = {}
    for key, model in (("import_reports", ImportReportRecord), ("import_inbox", ImportInboxRecord)):
        query = select(model).order_by(model.updated_at, model.id)
        if since is not None:
            query = query.where(model.updated_at > since)
        output[key] = [row.data for row in (await db.scalars(query)).all()]
    return output


async def merge_records(db: AsyncSession, reports: list[SyncedImportReport], inbox: list[SyncedImportInboxItem]):
    counts = {}
    for key, model, incoming in (
        ("import_reports", ImportReportRecord, reports), ("import_inbox", ImportInboxRecord, inbox)
    ):
        counts[key] = 0
        for item in incoming:
            stamp = as_utc(item.updated_at)
            row = await db.get(model, item.id)
            if row is not None and as_utc(row.updated_at) >= stamp:
                continue
            data = item.model_dump(mode="json")
            if row is None:
                db.add(model(id=item.id, data=data, updated_at=stamp))
            else:
                row.data, row.updated_at = data, stamp
            counts[key] += 1
    if reports:
        await db.flush()
        keep = select(ImportReportRecord.id).order_by(
            ImportReportRecord.data["created_at"].as_string().desc(), ImportReportRecord.id,
        ).limit(50)
        await db.execute(delete(ImportReportRecord).where(ImportReportRecord.id.not_in(keep)))
    return counts


PROVENANCE_MODELS = {"questions": Question, "flashcards": Flashcard, "knowledge_notes": KnowledgeNote}


async def export_provenance(db: AsyncSession, since) -> list[SyncedProvenance]:
    output = []
    for kind, model in PROVENANCE_MODELS.items():
        query = select(model).where((model.source_origin != "builtin_seed") | model.needs_review)
        if since is not None:
            query = query.where(model.updated_at > since)
        for row in (await db.scalars(query)).all():
            output.append(SyncedProvenance(kind=kind, uid=row.uid, updated_at=as_utc(row.updated_at),
                                          source_origin=row.source_origin, needs_review=row.needs_review))
    return output


async def merge_provenance(db: AsyncSession, incoming: list[SyncedProvenance]) -> int:
    applied = 0
    for item in incoming:
        model = PROVENANCE_MODELS[item.kind]
        row = await db.scalar(select(model).where(model.uid == item.uid))
        if row is None or as_utc(row.updated_at) >= as_utc(item.updated_at):
            continue
        row.source_origin, row.needs_review = item.source_origin, item.needs_review
        row.updated_at = as_utc(item.updated_at)
        applied += 1
    return applied
