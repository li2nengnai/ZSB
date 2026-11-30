from fastapi import APIRouter, Query

from app.schemas.m3 import (
    DailyPlanOut, DailyPlanUpdateIn, FocusSessionCreateIn, FocusSessionOut,
    FocusStatsOut, SprintOverviewOut,
)
from app.services import plan_service
from app.services.core import DB, ERROR_RESPONSES

router = APIRouter(responses=ERROR_RESPONSES)


@router.get("/plan/today", tags=["plan"], response_model=DailyPlanOut)
async def get_daily_plan(db: DB):
    return await plan_service.daily_plan(db)


@router.put("/plan/today", tags=["plan"], response_model=DailyPlanOut)
async def update_daily_plan(payload: DailyPlanUpdateIn, db: DB):
    return await plan_service.daily_plan(db, payload)


@router.post("/focus/sessions", tags=["focus"], response_model=FocusSessionOut)
async def create_focus_session(payload: FocusSessionCreateIn, db: DB):
    return await plan_service.create_focus_session(db, payload)


@router.get("/focus/stats", tags=["focus"], response_model=FocusStatsOut)
async def focus_stats(db: DB, days: int = Query(default=7, ge=1, le=90)):
    return await plan_service.focus_stats(db, days)


@router.get("/sprint/overview", tags=["sprint"], response_model=SprintOverviewOut)
async def sprint_overview(
    db: DB, subject_id: int | None = None, limit: int = Query(default=20, ge=1, le=100),
):
    return await plan_service.sprint_overview(db, subject_id, limit)
