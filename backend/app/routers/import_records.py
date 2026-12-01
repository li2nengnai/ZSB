from datetime import timedelta

from fastapi import APIRouter
from sqlalchemy import select

from app.models import ImportInboxRecord, ImportReportRecord, KnowledgeNote, Subject
from app.models.base import utc_now
from app.schemas.import_records import ImportInboxItem, ImportReport, SyncedImportInboxItem
from app.security import AppError
from app.services.core import DB, ERROR_RESPONSES, begin_write, commit, require
from app.services.fsrs import as_utc
from app.services.import_records import local_report, merge_records, report_for_storage

router = APIRouter(tags=["import-records"], responses=ERROR_RESPONSES)


@router.get("/import-reports", response_model=list[ImportReport])
async def list_reports(db: DB):
    query = select(ImportReportRecord).order_by(
        ImportReportRecord.data["created_at"].as_string().desc(), ImportReportRecord.id)
    return [await local_report(db, row.data) for row in (await db.scalars(query)).all()]


@router.post("/import-reports", response_model=ImportReport)
async def save_report(report: ImportReport, db: DB):
    await begin_write(db)
    previous = await db.get(ImportReportRecord, report.id)
    now = utc_now()
    if previous:
        now = max(now, as_utc(previous.updated_at) + timedelta(microseconds=1))
    stored = await report_for_storage(db, report, now)
    if previous:
        for field in ("note_uids", "question_uids", "flashcard_uids"):
            setattr(stored, field, list(dict.fromkeys(previous.data[field] + getattr(stored, field))))
    await merge_records(db, [stored], [])
    await commit(db)
    return await local_report(db, stored.model_dump(mode="json"))


@router.post("/import-reports/{id}/save-note")
async def save_report_note(id: str, db: DB):
    await begin_write(db)
    report = (await require(db, ImportReportRecord, id)).data
    code = next((item["subject_code"] for item in report["subject_breakdown"]), None)
    subject = await db.scalar(select(Subject).where(Subject.code == code)) if code else await db.scalar(
        select(Subject).order_by(Subject.sort_order, Subject.id).limit(1))
    if subject is None:
        raise AppError(400, "ERR_UNKNOWN_SUBJECT", "报告科目不存在")
    uid = "import-report-" + id
    note = await db.scalar(select(KnowledgeNote).where(KnowledgeNote.uid == uid))
    if note is None:
        note = KnowledgeNote(
            uid=uid, subject_id=subject.id, title=("导入报告：" + report["source_name"])[:256],
            raw_text_md=report["knowledge_summary_md"], source_ref=report["source_name"],
            source_origin="user_import", needs_review=False,
        )
        db.add(note)
        await db.flush()
    await commit(db)
    return {"note_id": note.id}


@router.get("/import-inbox", response_model=list[ImportInboxItem])
async def list_inbox(db: DB):
    records = (await db.scalars(select(ImportInboxRecord).order_by(
        ImportInboxRecord.updated_at.desc(), ImportInboxRecord.id))).all()
    return [row.data for row in records if not row.data["deleted"]]


@router.post("/import-inbox", response_model=ImportInboxItem)
async def save_inbox(item: ImportInboxItem, db: DB):
    await begin_write(db)
    await merge_records(db, [], [SyncedImportInboxItem(**item.model_dump(), updated_at=utc_now())])
    await commit(db)
    return item


@router.delete("/import-inbox")
async def delete_inbox(id: str, db: DB):
    await begin_write(db)
    row = await require(db, ImportInboxRecord, id)
    stamp = max(utc_now(), as_utc(row.updated_at) + timedelta(microseconds=1))
    item = SyncedImportInboxItem.model_validate(row.data | {"deleted": True, "updated_at": stamp})
    await merge_records(db, [], [item])
    await commit(db)
    return {"deleted": True}
