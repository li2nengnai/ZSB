from datetime import datetime, timedelta
from functools import cache
from hashlib import sha256
from ipaddress import ip_address
import json
import secrets
import socket
from urllib.parse import urlencode
from uuid import uuid4

from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.config import settings
from app.models import (
    AdmissionSchool, AdmissionTarget, AttemptLog, DailyStudyPlan, ExamProfile,
    Flashcard, FocusSession, FsrsReviewLog, FsrsState, KnowledgeNote, Question, QuestionVersion, Subject,
    SyncDevice, SyncEventLog, SyncPairingSession, UserWorkspaceState, WrongBook,
)
from app.models.base import utc_now
from app.schemas.sync import (
    SyncAdmissionTargetItem, SyncAttemptLogItem, SyncChangesPayload, SyncDailyPlanItem,
    SyncDeviceOut, SyncEventLogOut, SyncFlashcardItem, SyncFocusSessionItem, SyncFsrsReviewLogItem,
    SyncFsrsStateItem, SyncPairClaimIn, SyncPairClaimOut, SyncPairStartOut, SyncPullOut,
    SyncKnowledgeNoteItem, SyncLocalProgressOut, SyncLocalProgressPayload, SyncProgressPayload,
    SyncPushIn, SyncPushOut, SyncQuestionItem, SyncStatusOut,
    SyncWorkspaceStateItem, SyncWrongBookItem,
)
from app.security import AppError, is_lan_ipv4
from app.services.admission_service import TARGET_USER
from app.services.core import begin_write, commit, has_tag, infer_source
from app.services.import_records import export_provenance, export_records, merge_provenance, merge_records
from app.services.fsrs import USER, WRONG_FSRS_TAG, as_utc, local_zone
from app.services.grading import WRONG_FSRS_PREFIX, add_version, content_hash, snapshot, upsert_wrong_fsrs_card
from app.services.packages import parse_package
from app.services.seed import SEED_DIR


TARGET_KEY = ("school_name", "undergrad_major", "joint_group", "candidate_category")
CONTENT_DOMAINS = (
    ("knowledge_notes", KnowledgeNote, SyncKnowledgeNoteItem),
    ("flashcards", Flashcard, SyncFlashcardItem),
    ("questions", Question, SyncQuestionItem),
)
PRIVATE_JSON_KEYS = {
    "aiproviders", "aitaskroutes", "apikey", "credential", "credentialref", "credentials",
    "authorization", "accesstoken", "refreshtoken", "synctoken", "tokenhash", "xzsbsynctoken",
    "codehash", "password", "secretkey", "clientsecret", "encryptionsalt",
}


def lan_addresses() -> list[str]:
    try:
        interfaces = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
    except OSError:
        return []
    addresses = {entry[4][0] for entry in interfaces if is_lan_ipv4(entry[4][0])}
    return sorted(addresses, key=ip_address)


def _secret_hash(value: str) -> str:
    return sha256(value.encode()).hexdigest()


async def _active_pairing(db: AsyncSession):
    return await db.scalar(
        select(SyncPairingSession).where(SyncPairingSession.status == "active")
        .order_by(SyncPairingSession.id.desc()).limit(1)
    )


def _utc_fields(values: dict) -> dict:
    return {
        key: as_utc(field) if isinstance(field, datetime) else field
        for key, field in values.items()
    }


def _from_row(schema: type[BaseModel], row):
    values = {key: getattr(row, key) for key in schema.model_fields}
    return schema.model_validate(_utc_fields(values))


async def status(db: AsyncSession) -> SyncStatusOut:
    pairing = await _active_pairing(db)
    if pairing is not None and as_utc(pairing.expires_at) <= utc_now():
        pairing = None
    devices = await db.scalars(select(SyncDevice).order_by(SyncDevice.id))
    logs = await db.scalars(
        select(SyncEventLog).order_by(SyncEventLog.created_at.desc(), SyncEventLog.id.desc()).limit(20)
    )
    return SyncStatusOut(
        lan_addresses=lan_addresses(),
        port=settings.port,
        listening_on_lan=settings.host == "0.0.0.0",
        active_pairing_expires_at=as_utc(pairing.expires_at) if pairing else None,
        active_pairing_code_masked=pairing.code_masked if pairing else None,
        devices=[_from_row(SyncDeviceOut, device) for device in devices],
        recent_logs=[_from_row(SyncEventLogOut, log) for log in logs],
    )


async def _revoke_pairings(db: AsyncSession) -> int:
    result = await db.execute(
        update(SyncPairingSession).where(SyncPairingSession.status == "active").values(status="revoked")
    )
    return result.rowcount


async def start_pairing(db: AsyncSession, ttl_seconds: int) -> SyncPairStartOut:
    addresses = lan_addresses()
    await begin_write(db)
    await _revoke_pairings(db)
    while True:
        code = f"{secrets.randbelow(1_000_000):06d}"
        code_hash = _secret_hash(code)
        if await db.scalar(select(SyncPairingSession.id).where(SyncPairingSession.code_hash == code_hash)) is None:
            break
    now = utc_now()
    expires = now + timedelta(seconds=ttl_seconds)
    db.add(SyncPairingSession(
        code_hash=code_hash, code_masked=f"{code[:2]}**{code[-2:]}", created_at=now,
        expires_at=expires,
    ))
    await commit(db)
    query = urlencode({"host": addresses[0] if addresses else "127.0.0.1", "port": settings.port, "code": code})
    return SyncPairStartOut(
        pairing_code=code, expires_at=expires, pair_uri=f"zsb-sync://pair?{query}",
        lan_urls=[f"http://{address}:{settings.port}" for address in addresses],
    )


async def stop_pairing(db: AsyncSession) -> int:
    await begin_write(db)
    count = await _revoke_pairings(db)
    await commit(db)
    return count


async def revoke_device(db: AsyncSession, device_id: str) -> None:
    await begin_write(db)
    device = await db.scalar(select(SyncDevice).filter_by(device_id=device_id))
    if device is None:
        raise AppError(404, "ERR_NOT_FOUND", "同步设备不存在")
    device.is_revoked = True
    await commit(db)


async def _claim_pairing(db: AsyncSession, code: str, device_id: str, now: datetime) -> None:
    pairing = await _active_pairing(db)
    if pairing is not None:
        if as_utc(pairing.expires_at) <= now:
            pairing.status = "expired"
        elif secrets.compare_digest(pairing.code_hash, _secret_hash(code)):
            pairing.status = "claimed"
            pairing.claimed_device_id = device_id
            pairing.claimed_at = now
            return
        else:
            pairing.failed_attempts += 1
            if pairing.failed_attempts >= pairing.max_attempts:
                pairing.status = "expired"
        await commit(db)
    raise AppError(401, "ERR_SYNC_INVALID_PAIRING_CODE", "配对码无效或已失效")


async def claim(db: AsyncSession, payload: SyncPairClaimIn, ip: str) -> SyncPairClaimOut:
    await begin_write(db)
    now = utc_now()
    await _claim_pairing(db, payload.pairing_code, payload.device_id, now)
    token = secrets.token_urlsafe(32)
    device = await db.scalar(select(SyncDevice).filter_by(device_id=payload.device_id))
    if device is None:
        device = SyncDevice(device_id=payload.device_id)
        db.add(device)
    device.device_name = payload.device_name
    device.platform = payload.platform
    device.token_hash = _secret_hash(token)
    device.is_revoked = False
    device.last_ip = ip
    await commit(db)
    return SyncPairClaimOut(device=_from_row(SyncDeviceOut, device), sync_token=token, server_time=now)


async def authenticate(db: AsyncSession, token: str | None) -> SyncDevice:
    if token:
        device = await db.scalar(select(SyncDevice).filter_by(token_hash=_secret_hash(token), is_revoked=False))
        if device is not None:
            return device
    raise AppError(401, "ERR_SYNC_UNAUTHORIZED", "同步设备令牌无效或已吊销")


def _clean_json(value):
    if isinstance(value, dict):
        return {
            key: _clean_json(item)
            for key, item in value.items()
            if key.lower().replace("_", "").replace("-", "") not in PRIVATE_JSON_KEYS
        }
    if isinstance(value, list):
        return [_clean_json(item) for item in value]
    return value


async def _export_rows(db, schema, statement, timestamp, since, *, natural_field=None, unique=()):
    if since is not None:
        statement = statement.where(timestamp > since)
    statement = statement.order_by(timestamp.desc(), statement.column_descriptions[0]["entity"].id.desc())
    items = []
    seen = set()
    for row, *natural in await db.execute(statement):
        values = {key: getattr(row, key) for key in schema.model_fields if key != natural_field}
        if "source_origin" in values:
            values["source_origin"] = values["source_origin"] or infer_source(row.uid)
            values["needs_review"] = bool(values["needs_review"])
        if natural_field:
            values[natural_field] = natural[0]
        if unique:
            key = tuple(values[field] for field in unique)
            if key in seen:
                continue
            seen.add(key)
        items.append(schema.model_validate(_utc_fields(_clean_json(values))))
    return items


def _seed_fields(item):
    return item.model_dump(exclude={"updated_at", "content_hash", "current_version",
                                    "node_uid", "source_question_uid", "source_note_uid"})


@cache
def _builtin_content():
    contents = {name: {} for name, _, _ in CONTENT_DOMAINS}
    for path in sorted(SEED_DIR.glob("*.zsb.json")):
        package = parse_package(json.loads(path.read_text(encoding="utf-8"))).package
        for name, _, _ in CONTENT_DOMAINS:
            for item in getattr(package, name):
                fields = _seed_fields(item)
                fields["source_origin"] = item.source_origin or infer_source(item.uid)
                if "tags" in fields:
                    fields["tags_json"] = fields.pop("tags")
                contents[name].setdefault(item.uid, _clean_json(fields))
    return contents


async def _export_content(db: AsyncSession, since: datetime | None) -> dict:
    output = {}
    for name, model, schema in CONTENT_DOMAINS:
        query = select(model, Subject.code).join(Subject, Subject.id == model.subject_id)
        if model is Flashcard:
            query = query.where(model.user_id == USER, ~has_tag(model.tags_json, WRONG_FSRS_TAG))
        rows = await _export_rows(db, schema, query, model.updated_at, since, natural_field="subject_code")
        if since is None:
            seed = _builtin_content()[name]
            rows = [row for row in rows if row.source_origin != "builtin_seed"
                    or getattr(row, "current_version", 1) > 1 or _seed_fields(row) != seed.get(row.uid)]
        output[name] = rows
    return output


async def _export_learning_progress(db: AsyncSession, since: datetime | None) -> dict:
    attempts = await _export_rows(db, SyncAttemptLogItem, select(AttemptLog, Question.uid)
        .join(Question, Question.id == AttemptLog.question_id).where(AttemptLog.user_id == USER),
        AttemptLog.created_at, since, natural_field="question_uid")
    wrong = await _export_rows(db, SyncWrongBookItem, select(WrongBook, Question.uid)
        .join(Question, Question.id == WrongBook.question_id).where(WrongBook.user_id == USER),
        WrongBook.updated_at, since, natural_field="question_uid")
    states = await _export_rows(db, SyncFsrsStateItem, select(FsrsState, Flashcard.uid)
        .join(Flashcard, Flashcard.id == FsrsState.card_id).where(FsrsState.user_id == USER),
        FsrsState.updated_at, since, natural_field="card_uid")
    reviews = await _export_rows(db, SyncFsrsReviewLogItem, select(FsrsReviewLog, Flashcard.uid)
        .join(Flashcard, Flashcard.id == FsrsReviewLog.card_id).where(FsrsReviewLog.user_id == USER),
        FsrsReviewLog.reviewed_at, since, natural_field="card_uid")
    plans = await _export_rows(db, SyncDailyPlanItem, select(DailyStudyPlan, ExamProfile.exam_year)
        .join(ExamProfile, ExamProfile.id == DailyStudyPlan.exam_profile_id).where(DailyStudyPlan.user_id == USER),
        DailyStudyPlan.updated_at, since, natural_field="exam_year", unique=("exam_year", "plan_date"))
    focus = await _export_rows(db, SyncFocusSessionItem, select(FocusSession, Subject.code)
        .outerjoin(Subject, Subject.id == FocusSession.subject_id).where(FocusSession.user_id == USER),
        FocusSession.created_at, since, natural_field="subject_code")
    targets = await _export_rows(db, SyncAdmissionTargetItem,
        select(AdmissionTarget).where(AdmissionTarget.user_id == TARGET_USER),
        AdmissionTarget.updated_at, since, unique=TARGET_KEY)
    return dict(
        attempt_logs=attempts, wrong_book=wrong, fsrs_states=states, fsrs_review_logs=reviews,
        daily_study_plans=plans, focus_sessions=focus, admission_targets=targets,
    )


async def export_local_progress(db: AsyncSession) -> SyncLocalProgressPayload:
    return SyncLocalProgressPayload(**await _export_learning_progress(db, None))


async def _export_changes(db: AsyncSession, since: datetime | None) -> SyncChangesPayload:
    progress = await _export_learning_progress(db, since)
    workspace = await _export_rows(db, SyncWorkspaceStateItem,
        select(UserWorkspaceState).where(UserWorkspaceState.user_id == USER), UserWorkspaceState.updated_at, since)
    return SyncChangesPayload(
        **progress,
        workspace_state=workspace[0] if workspace else None,
        provenance=await export_provenance(db, since), **await export_records(db, since),
        **await _export_content(db, since),
    )


async def pull(db: AsyncSession, token: str | None, since: datetime | None, ip: str) -> SyncPullOut:
    await begin_write(db)
    device = await authenticate(db, token)
    since = as_utc(since) if since is not None else None
    # Imported rows keep peer timestamps. The audit log can detect a push inside this window,
    # but has no per-row receipt times to distinguish backdated imports from unchanged rows.
    pushed_since = since is not None and await db.scalar(
        select(SyncEventLog.id).where(
            SyncEventLog.pushed_applied > 0, SyncEventLog.server_watermark > since,
        ).limit(1)
    )
    payload = await _export_changes(db, None if pushed_since else since)
    total = sum(len(items) for field, items in payload if field != "workspace_state")
    total += int(payload.workspace_state is not None)
    now = utc_now()
    db.add(SyncEventLog(
        device_id=device.device_id, client_sync_id=f"pull-{uuid4().hex}", direction="pull",
        pulled_count=total, server_watermark=now,
    ))
    device.last_sync_at = now
    device.last_ip = ip
    await commit(db)
    return SyncPullOut(server_time=now, since=since, total_items=total, payload=payload)


async def _daily_profile(db: AsyncSession, values: dict) -> int | None:
    year = values["exam_year"]
    existing = await db.scalar(
        select(DailyStudyPlan.exam_profile_id).join(ExamProfile)
        .where(DailyStudyPlan.user_id == USER, DailyStudyPlan.plan_date == values["plan_date"],
               ExamProfile.exam_year == year)
        .order_by(DailyStudyPlan.updated_at.desc(), DailyStudyPlan.id.desc()).limit(1)
    )
    if existing is not None:
        return existing
    return await db.scalar(
        select(ExamProfile.id).where(ExamProfile.exam_year == year)
        .order_by(ExamProfile.is_default.desc(), ExamProfile.id).limit(1)
    )


async def _locate_fk(db: AsyncSession, values: dict, natural: str) -> int | None:
    if natural == "exam_year":
        return await _daily_profile(db, values)
    if natural == "question_uid":
        return await db.scalar(select(Question.id).where(Question.uid == values[natural]))
    if natural == "card_uid":
        uid = values[natural]
        card = await db.scalar(select(Flashcard).where(Flashcard.uid == uid, Flashcard.user_id == USER))
        if card is not None:
            return card.id
        if uid.startswith(WRONG_FSRS_PREFIX):
            question = await db.scalar(select(Question).where(Question.uid == uid[len(WRONG_FSRS_PREFIX):]))
            if question is not None:
                card = upsert_wrong_fsrs_card(question)
                db.add(card)
                await db.flush()
                return card.id
        return None
    return await db.scalar(select(Subject.id).where(Subject.code == values[natural])) if values[natural] else None


def _merge_fields(row, values: dict) -> bool:
    incoming_time = values.get("updated_at")
    if incoming_time is None:
        return False
    if isinstance(row, WrongBook):
        values["wrong_count"] = max(row.wrong_count, values["wrong_count"])
        if incoming_time <= as_utc(row.updated_at) and values["wrong_count"] > row.wrong_count:
            row.wrong_count = values["wrong_count"]
            flag_modified(row, "updated_at")  # Keep the LWW timestamp despite the column's onupdate default.
            return True
    if incoming_time <= as_utc(row.updated_at):
        return False
    for field, value in values.items():
        setattr(row, field, value)
    return True


async def _merge_rows(db, model, items, key_fields, *, user=USER, reference=None) -> int:
    applied = 0
    rows = {}
    for item in items:
        values = _utc_fields(_clean_json(item.model_dump()))
        if model is WrongBook and "error_tag" not in item.model_fields_set:
            values.pop("error_tag")
        if reference:
            natural, foreign_key = reference
            local_id = await _locate_fk(db, values, natural)
            if local_id is None and natural != "subject_code":
                continue
            values.pop(natural)
            values[foreign_key] = local_id
        key = {field: values[field] for field in key_fields}
        if model is not FocusSession:
            key["user_id"] = user
        identity = tuple(key.values())
        if identity not in rows:
            statement = select(model).filter_by(**key)
            if "updated_at" in values:
                statement = statement.order_by(model.updated_at.desc(), model.id.desc())
            rows[identity] = await db.scalar(statement.limit(1))
        row = rows[identity]
        if row is None:
            if model is AdmissionTarget:
                values["school_id"] = await db.scalar(select(AdmissionSchool.id).filter_by(name=values["school_name"]))
            row = model(user_id=user, **values)
            db.add(row)
            rows[identity] = row
            applied += 1
        else:
            applied += _merge_fields(row, values)
    return applied


async def _apply_learning_progress(
    db: AsyncSession, payload: SyncProgressPayload,
) -> tuple[dict[str, int], dict[str, int]]:
    domains = (
        ("attempt_logs", AttemptLog, ("client_submission_id",), ("question_uid", "question_id")),
        ("wrong_book", WrongBook, ("question_id",), ("question_uid", "question_id")),
        ("fsrs_states", FsrsState, ("card_id",), ("card_uid", "card_id")),
        ("fsrs_review_logs", FsrsReviewLog, ("client_review_id",), ("card_uid", "card_id")),
        ("daily_study_plans", DailyStudyPlan, ("exam_profile_id", "plan_date"), ("exam_year", "exam_profile_id")),
        ("focus_sessions", FocusSession, ("client_session_id",), ("subject_code", "subject_id")),
        ("admission_targets", AdmissionTarget, TARGET_KEY, None),
    )
    applied, skipped = {}, {}
    for name, model, keys, reference in domains:
        items = getattr(payload, name)
        applied[name] = await _merge_rows(
            db, model, items, keys, user=TARGET_USER if model is AdmissionTarget else USER, reference=reference,
        )
        skipped[name] = len(items) - applied[name]
    return applied, skipped


async def apply_local_progress(db: AsyncSession, payload: SyncProgressPayload) -> SyncLocalProgressOut:
    await begin_write(db)
    applied, skipped = await _apply_learning_progress(db, payload)
    await commit(db)
    applied["daily_plans"] = applied.pop("daily_study_plans")
    return SyncLocalProgressOut(applied=sum(applied.values()), skipped=sum(skipped.values()), breakdown=applied)


async def _apply_changes(db: AsyncSession, payload: SyncChangesPayload) -> tuple[dict[str, int], dict[str, int]]:
    applied, skipped = {}, {}
    for name, model, _ in CONTENT_DOMAINS:
        items = getattr(payload, name)
        if items:
            applied[name] = await _merge_content(db, model, items)
            skipped[name] = len(items) - applied[name]
    progress_applied, progress_skipped = await _apply_learning_progress(db, payload)
    applied.update(progress_applied)
    skipped.update(progress_skipped)
    workspace = payload.workspace_state
    applied["workspace_state"] = skipped["workspace_state"] = 0
    if workspace is not None:
        local_zone(workspace.timezone)
        applied["workspace_state"] = await _merge_rows(db, UserWorkspaceState, [workspace], ())
        skipped["workspace_state"] = 1 - applied["workspace_state"]
    saved = await merge_records(db, payload.import_reports, payload.import_inbox)
    if payload.provenance:
        saved["provenance"] = await merge_provenance(db, payload.provenance)
    for key, count in saved.items():
        items = getattr(payload, key)
        if items:
            applied[key], skipped[key] = count, len(items) - count
    return applied, skipped


async def _merge_content(db: AsyncSession, model, items) -> int:
    subjects = dict((await db.execute(select(Subject.code, Subject.id))).all())
    applied = 0
    for item in items:
        subject_id = subjects.get(item.subject_code)
        if subject_id is None:
            continue
        query = select(model).where(model.uid == item.uid)
        row = await db.scalar(query)
        if model is Flashcard and row is not None and row.user_id != USER:
            continue
        values = _utc_fields(_clean_json(item.model_dump(exclude={"subject_code"})))
        values["subject_id"] = subject_id
        if model is Question:
            values["content_hash"] = content_hash(values)
        fresh = row is None
        if fresh:
            if model is Flashcard:
                values["user_id"] = USER
            row = model(created_at=values["updated_at"], **values)
            db.add(row)
        else:
            if row.subject_id != subject_id:
                values["node_id"] = None
                if model is Flashcard:
                    values.update(source_question_id=None, source_note_id=None)
            if not _merge_fields(row, values):
                continue
        if model is Question:
            await db.flush()
            if fresh and row.current_version != 1:
                db.add(QuestionVersion(question_id=row.id, version=1, snapshot_json=snapshot(row)))
            existing = await db.scalar(select(QuestionVersion).filter_by(
                question_id=row.id, version=row.current_version,
            ))
            if existing is None:
                add_version(db, row)
            else:
                existing.snapshot_json = snapshot(row)
        await db.flush()
        applied += 1
    return applied


async def push(db: AsyncSession, token: str | None, request: SyncPushIn, ip: str) -> SyncPushOut:
    await begin_write(db)
    device = await authenticate(db, token)
    event = await db.scalar(select(SyncEventLog).filter_by(
        device_id=device.device_id, client_sync_id=request.client_sync_id,
    ))
    if event is not None:
        return SyncPushOut(
            client_sync_id=request.client_sync_id, idempotent_replay=True, applied_counts={},
            skipped_counts={}, server_time=as_utc(event.server_watermark),
        )
    applied, skipped = await _apply_changes(db, request.payload)
    now = utc_now()
    db.add(SyncEventLog(
        device_id=device.device_id, client_sync_id=request.client_sync_id, direction="push",
        pushed_applied=sum(applied.values()), pushed_skipped=sum(skipped.values()), server_watermark=now,
    ))
    device.last_sync_at = now
    device.last_ip = ip
    await commit(db)
    return SyncPushOut(
        client_sync_id=request.client_sync_id, idempotent_replay=False, applied_counts=applied,
        skipped_counts=skipped, server_time=now,
    )
