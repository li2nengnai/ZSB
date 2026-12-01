from time import perf_counter
from typing import Annotated, TypeVar, get_args

from fastapi import Depends
import httpx
from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.client import AiHttpClient, InputImage, InvalidProviderResponse, ProviderClient, get_client
from app.ai.credentials import resolve_keys
from app.ai.url_guard import validate_base_url
from app.config import settings
from app.models import AiProvider, AiTaskRoute
from app.models.base import utc_now
from app.schemas.ai import AiExecutionMeta, AiTaskRoutesUpdateIn, AiTaskType
from app.security import AppError
from app.services.core import begin_write, commit, require

AIClient = Annotated[AiHttpClient, Depends(get_client)]
TASKS = get_args(AiTaskType)
UPLOAD_TASKS = {"ocr_question", "ocr_annotations", "parse_doc"}
T = TypeVar("T", bound=BaseModel)


async def _ensure_routes(db: AsyncSession) -> None:
    statement = insert(AiTaskRoute).values([{"task_type": task} for task in TASKS])
    await db.execute(statement.on_conflict_do_nothing(index_elements=[AiTaskRoute.task_type]))


async def list_routes(db: AsyncSession) -> list[AiTaskRoute]:
    routes = (await db.scalars(select(AiTaskRoute).order_by(AiTaskRoute.id))).all()
    if len(routes) == len(TASKS):
        return list(routes)
    await _ensure_routes(db)
    await commit(db)
    return list((await db.scalars(select(AiTaskRoute).order_by(AiTaskRoute.id))).all())


async def update_routes(db: AsyncSession, payload: AiTaskRoutesUpdateIn) -> list[AiTaskRoute]:
    if len({item.task_type for item in payload.routes}) != len(payload.routes):
        raise AppError(400, "ERR_AI_DUPLICATE_ROUTE", "同一 AI 任务只能配置一次")
    await begin_write(db)
    await _ensure_routes(db)
    routes = list((await db.scalars(select(AiTaskRoute).order_by(AiTaskRoute.id))).all())
    by_task = {route.task_type: route for route in routes}
    provider_ids = {pid for item in payload.routes
                    for pid in (item.primary_provider_id, item.fallback_provider_id) if pid is not None}
    for provider_id in provider_ids:
        await require(db, AiProvider, provider_id)
    for item in payload.routes:
        route = by_task[item.task_type]
        for key, value in item.model_dump(exclude={"task_type"}).items():
            setattr(route, key, value)
        route.updated_at = utc_now()
    await commit(db)
    return routes


def _retryable(exc: httpx.HTTPError) -> bool:
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        return status in (408, 429) or 500 <= status <= 599
    return isinstance(exc, httpx.RequestError)


async def _candidate_slots(db: AsyncSession, route: AiTaskRoute, allow_remote: bool):
    providers = (await db.scalars(select(AiProvider).where(AiProvider.enabled.is_(True))
                                .order_by(AiProvider.priority, AiProvider.id))).all()
    by_id = {provider.id: provider for provider in providers}
    configured = {route.primary_provider_id, route.fallback_provider_id}
    ordered = dict.fromkeys((route.primary_provider_id, route.fallback_provider_id, *by_id))
    slots = []
    blocked = False
    configured_blocked = False
    for provider_id in ordered:
        if provider_id not in configured and configured_blocked and not slots:
            # Preserve the upload consent error when all explicitly selected channels require consent.
            break
        provider = by_id.get(provider_id)
        if provider is None:
            continue
        try:
            base, is_remote = validate_base_url(provider.base_url)
        except AppError:
            continue
        if is_remote and not allow_remote:
            blocked = True
            configured_blocked |= provider_id in configured
            continue
        try:
            keys = resolve_keys(provider.credential_ref)
        except AppError:
            continue
        for slot, key in enumerate(keys or [""]):
            slots.append((provider, base, keys, slot, key))
    return slots, blocked


async def execute(
    db: AsyncSession, client: AiHttpClient, task: AiTaskType, prompt: str, output: type[T],
    *, images: tuple[InputImage, ...] = (), confirm_remote_upload: bool = False, normalize=None,
) -> T:
    routes = await list_routes(db)
    route = next(route for route in routes if route.task_type == task)
    allow_remote = task not in UPLOAD_TASKS or (route.allow_remote_upload and confirm_remote_upload)
    candidates, blocked = await _candidate_slots(db, route, allow_remote)
    now = perf_counter()
    for slot_id, until in tuple(client.cooldowns.items()):
        if until <= now:
            client.cooldowns.pop(slot_id)
    eligible = [entry for entry in candidates if (entry[0].id, entry[3]) not in client.cooldowns]
    if not eligible and candidates:
        eligible = [min(candidates, key=lambda entry: client.cooldowns[(entry[0].id, entry[3])])]
    malformed = False
    for provider, base, keys, slot, key in eligible:
        slot_id = (provider.id, slot)
        start = perf_counter()
        try:
            connection = ProviderClient(client, provider, base, key, keys)
            models = [route.model_override] if route.model_override else provider.models_json
            models = models or await connection.models()
            if not models:
                continue
            model = models[0]
            use_json_mode = provider.capabilities_json.get("json_mode_supported", True)
            try:
                data = await connection.chat(model, prompt, images, json_mode=use_json_mode)
            except httpx.HTTPStatusError as exc:
                if not use_json_mode or exc.response.status_code not in (400, 422):
                    raise
                data = await connection.chat(model, prompt, images, json_mode=False)
            if normalize is not None:
                data = normalize(data)
            meta = AiExecutionMeta(
                provider_name=provider.name, model_used=model,
                used_fallback=provider.id != route.primary_provider_id or slot > 0,
                latency_ms=round((perf_counter() - start) * 1000),
            )
            result = output.model_validate(data | {"meta": meta})
            client.cooldowns.pop(slot_id, None)
            return result
        except (InvalidProviderResponse, ValidationError):
            malformed = True
        except httpx.HTTPError as exc:
            if _retryable(exc):
                client.cooldowns[slot_id] = perf_counter() + settings.ai_pool_cooldown_sec
    if blocked and not eligible:
        raise AppError(403, "ERR_REMOTE_UPLOAD_NOT_ALLOWED", "远程上传需要任务设置和本次请求同时授权")
    if malformed:
        raise AppError(502, "ERR_AI_INVALID_RESPONSE", "AI 渠道未返回符合任务格式的结果")
    raise AppError(503, "ERR_AI_OFFLINE_DEGRADED", "AI 渠道离线或未配置，仍可使用本地学习功能")
