from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request

from app.config import settings
from app.models.base import utc_now
from app.schemas.common import ApiErrorOut
from app.schemas.sync import (
    SyncChangesPayload, SyncLocalProgressOut, SyncLocalProgressPayload,
    SyncPairClaimIn, SyncPairClaimOut, SyncPairStartIn, SyncPairStartOut, SyncPairStopOut,
    SyncPingOut, SyncPullOut, SyncPushIn, SyncPushOut, SyncStatusOut,
)
from app.security import AppError
from app.services import sync_service
from app.services.core import DB, ERROR_RESPONSES


router = APIRouter(
    prefix="/sync", tags=["sync"], responses=ERROR_RESPONSES | {401: {"model": ApiErrorOut}},
)
SyncToken = Annotated[str | None, Header(alias="X-ZSB-Sync-Token")]


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else ""


def _require_loopback(request: Request) -> None:
    if _client_ip(request) not in {"127.0.0.1", "::1", "testclient"}:
        raise AppError(403, "ERR_SYNC_LOCAL_ONLY", "学习进度同步仅允许本机访问")


@router.get("/local-progress", response_model=SyncLocalProgressPayload, dependencies=[Depends(_require_loopback)])
async def export_local_progress(db: DB):
    return await sync_service.export_local_progress(db)


@router.post("/local-progress", response_model=SyncLocalProgressOut, dependencies=[Depends(_require_loopback)])
async def apply_local_progress(payload: SyncChangesPayload, db: DB):
    return await sync_service.apply_local_progress(db, payload)


@router.get("/status", response_model=SyncStatusOut)
async def status(db: DB):
    return await sync_service.status(db)


@router.post("/pair/start", response_model=SyncPairStartOut)
async def start_pairing(db: DB, payload: SyncPairStartIn | None = None):
    return await sync_service.start_pairing(db, (payload or SyncPairStartIn()).ttl_seconds)


@router.post("/pair/stop", response_model=SyncPairStopOut)
async def stop_pairing(db: DB):
    return SyncPairStopOut(revoked_sessions=await sync_service.stop_pairing(db))


@router.delete("/devices/{device_id}")
async def revoke_device(device_id: str, db: DB) -> dict[str, bool]:
    await sync_service.revoke_device(db, device_id)
    return {"revoked": True}


@router.post("/pair/claim", response_model=SyncPairClaimOut)
async def claim(payload: SyncPairClaimIn, request: Request, db: DB):
    return await sync_service.claim(db, payload, _client_ip(request))


@router.get("/ping", response_model=SyncPingOut)
async def ping(db: DB, token: SyncToken = None):
    device = await sync_service.authenticate(db, token)
    return SyncPingOut(app=settings.app_name, device_id=device.device_id, server_time=utc_now())


@router.get("/changes", response_model=SyncPullOut)
async def changes(request: Request, db: DB, since: datetime | None = None, token: SyncToken = None):
    return await sync_service.pull(db, token, since, _client_ip(request))


@router.post("/push", response_model=SyncPushOut)
async def push(payload: SyncPushIn, request: Request, db: DB, token: SyncToken = None):
    return await sync_service.push(db, token, payload, _client_ip(request))
