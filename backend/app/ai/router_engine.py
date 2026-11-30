from time import perf_counter
from typing import Annotated, TypeVar, get_args

from fastapi import Depends
import httpx
from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.client import InputImage, InvalidProviderResponse, ProviderClient, get_client
from app.ai.url_guard import validate_base_url
from app.models import AiProvider, AiTaskRoute
from app.models.base import utc_now
from app.schemas.ai import AiExecutionMeta, AiTaskRoutesUpdateIn, AiTaskType
from app.security import AppError
from app.services.core import begin_write, commit, require

AIClient = Annotated[httpx.AsyncClient, Depends(get_client)]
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


async def execute(
    db: AsyncSession, client: httpx.AsyncClient, task: AiTaskType, prompt: str, output: type[T],
    *, images: tuple[InputImage, ...] = (), confirm_remote_upload: bool = False, normalize=None,
) -> T:
    routes = await list_routes(db)
    route = next(route for route in routes if route.task_type == task)
    candidates = list(dict.fromkeys(pid for pid in (route.primary_provider_id, route.fallback_provider_id)
                                    if pid is not None))
    blocked = False
    attempted = False
    malformed = False
    for provider_id in candidates:
        provider = await db.get(AiProvider, provider_id)
        if provider is None or not provider.enabled:
            continue
        base, is_remote = validate_base_url(provider.base_url)
        if task in UPLOAD_TASKS and is_remote and not (route.allow_remote_upload and confirm_remote_upload):
            blocked = True
            continue
        attempted = True
        start = perf_counter()
        try:
            connection = ProviderClient(client, provider, base)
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
                used_fallback=provider.id != route.primary_provider_id,
                latency_ms=round((perf_counter() - start) * 1000),
            )
            return output.model_validate(data | {"meta": meta})
        except (InvalidProviderResponse, ValidationError):
            malformed = True
        except httpx.HTTPError:
            continue
    if blocked and not attempted:
        raise AppError(403, "ERR_REMOTE_UPLOAD_NOT_ALLOWED", "远程上传需要任务设置和本次请求同时授权")
    if malformed:
        raise AppError(502, "ERR_AI_INVALID_RESPONSE", "AI 渠道未返回符合任务格式的结果")
    raise AppError(503, "ERR_AI_OFFLINE_DEGRADED", "AI 渠道离线或未配置，仍可使用本地学习功能")
