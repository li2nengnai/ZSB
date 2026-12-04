from hashlib import sha256
import json
from typing import Annotated
from uuid import uuid4

from fastapi import Depends
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import KnowledgeNode, Subject
from app.schemas.common import ApiErrorOut
from app.security import AppError

DB = Annotated[AsyncSession, Depends(get_db)]
ERROR_RESPONSES = {
    status: {"model": ApiErrorOut} for status in (400, 403, 404, 409, 413)
}


def digest(value) -> str:
    data = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256(data.encode()).hexdigest()


def has_tag(column, tag: str):
    tags = func.json_each(column).table_valued("value", joins_implicitly=True)
    return select(1).select_from(tags).where(tags.c.value == tag).exists()


def new_uid(uid: str | None) -> str:
    if uid is None:
        return uuid4().hex
    if not uid.strip() or len(uid) > 128:
        raise AppError(400, "ERR_INVALID_UID", "uid 长度须为 1 至 128 个字符")
    return uid


async def require(db: AsyncSession, model, item_id: int):
    item = await db.get(model, item_id)
    if item is None:
        raise AppError(404, "ERR_NOT_FOUND", f"{model.__name__} {item_id} 不存在")
    return item


async def check_node(db: AsyncSession, subject_id: int, node_id: int | None):
    if node_id is None:
        return None
    node = await require(db, KnowledgeNode, node_id)
    if node.subject_id != subject_id:
        raise AppError(400, "ERR_SUBJECT_MISMATCH", "考纲节点不属于此科目")
    return node


async def check_subject(db: AsyncSession, subject_id: int, node_id: int | None = None):
    await require(db, Subject, subject_id)
    return await check_node(db, subject_id, node_id)


def update_fields(payload, nullable: tuple[str, ...] = ()) -> dict:
    fields = payload.model_dump(exclude_unset=True)
    for key, value in fields.items():
        if value is None and key not in nullable:
            raise AppError(400, "ERR_INVALID_FIELD", f"{key} 不能为 null")
    return fields


async def begin_write(db: AsyncSession) -> None:
    # SQLite reserves the writer before reading a row used to decide the write.
    await db.execute(text("BEGIN IMMEDIATE"))


async def commit(db: AsyncSession) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise AppError(409, "ERR_CONFLICT", "数据与现有记录冲突") from exc


async def node_scope(db: AsyncSession, subject_id: int, node_id: int):
    await check_node(db, subject_id, node_id)
    scope = select(KnowledgeNode.id).where(KnowledgeNode.id == node_id).cte(recursive=True)
    return scope.union_all(
        select(KnowledgeNode.id).join(scope, KnowledgeNode.parent_id == scope.c.id)
    )


def infer_source(uid: str) -> str:
    if uid.startswith("wechat-"):
        return "user_import"
    if uid.startswith("hb-research-"):
        return "official_research"
    return "builtin_seed"
