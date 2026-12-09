from fastapi import APIRouter
from sqlalchemy import select

from app.config import settings
from app.models import ExamProfile, UserWorkspaceState
from app.schemas.knowledge import WorkspaceStateOut, WorkspaceStateUpdateIn
from app.services.core import DB, ERROR_RESPONSES, begin_write, commit, require, update_fields
from app.services.fsrs import USER, local_zone

router = APIRouter(prefix="/workspace", tags=["workspace"], responses=ERROR_RESPONSES)


async def workspace_row(db: DB) -> UserWorkspaceState:
    workspace = await db.scalar(select(UserWorkspaceState).where(UserWorkspaceState.user_id == USER))
    if workspace is None:
        profile_id = await db.scalar(select(ExamProfile.id).where(ExamProfile.is_default).limit(1))
        workspace = UserWorkspaceState(
            user_id=USER, active_profile_id=profile_id, timezone=settings.default_timezone,
            day_rollover_hour=settings.day_rollover_hour,
        )
        db.add(workspace)
    return workspace


@router.get("/state", response_model=WorkspaceStateOut)
async def get_workspace(db: DB):
    await begin_write(db)
    workspace = await workspace_row(db)
    await commit(db)
    return workspace


@router.put("/state", response_model=WorkspaceStateOut)
async def update_workspace(payload: WorkspaceStateUpdateIn, db: DB):
    fields = update_fields(payload, ("active_profile_id",))
    if "timezone" in fields:
        local_zone(fields["timezone"])
    await begin_write(db)
    if fields.get("active_profile_id") is not None:
        await require(db, ExamProfile, fields["active_profile_id"])
    workspace = await workspace_row(db)
    if "practice_cursors_json" in fields:
        cursors = (workspace.practice_cursors_json or {}) | fields["practice_cursors_json"]
        fields["practice_cursors_json"] = {code: cursor for code, cursor in cursors.items() if cursor is not None}
    for field, value in fields.items():
        setattr(workspace, field, value)
    await commit(db)
    return workspace
