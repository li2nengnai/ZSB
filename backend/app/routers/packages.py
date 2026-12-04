from time import monotonic
from typing import Annotated

from fastapi import APIRouter, File, Form, Query, Request, UploadFile
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from app.schemas.package import ImportConfirmIn, ImportConfirmOut, ImportPreviewOut, ZsbPackageSchema
from app.security import AppError
from app.services.core import DB, ERROR_RESPONSES, begin_write
from app.services.importers import preview
from app.services.packages import apply_package, export_package

router = APIRouter(tags=["packages"], responses=ERROR_RESPONSES)


@router.get("/packages/export", response_model=ZsbPackageSchema)
async def export(
    db: DB,
    subject_codes: Annotated[list[str] | None, Query()] = None,
    include_questions: bool = True,
    include_flashcards: bool = True,
    include_notes_content: bool = False,
):
    package = await export_package(db, subject_codes, include_questions, include_flashcards, include_notes_content)
    return JSONResponse(
        package.model_dump(mode="json"),
        headers={"Content-Disposition": 'attachment; filename="zsb-content.zsb.json"'},
    )


@router.post("/import/preview", response_model=ImportPreviewOut)
async def preview_import(
    request: Request, db: DB, file: Annotated[UploadFile, File()],
    subject_code: Annotated[str | None, Form()] = None,
):
    return await preview(db, file, request.app.state.import_batches, package_only=False, subject_code=subject_code)


@router.post("/packages/preview", response_model=ImportPreviewOut)
async def preview_shared_package(request: Request, db: DB, file: Annotated[UploadFile, File()]):
    return await preview(db, file, request.app.state.import_batches, package_only=True)


@router.post("/import/commit", response_model=ImportConfirmOut, response_model_exclude_none=True)
@router.post("/import/confirm", response_model=ImportConfirmOut, response_model_exclude_none=True)
@router.post("/packages/confirm", response_model=ImportConfirmOut, response_model_exclude_none=True)
async def confirm(payload: ImportConfirmIn, request: Request, db: DB):
    batches = request.app.state.import_batches
    batch = batches.get(payload.import_batch_id)
    if batch is None or batch.expires <= monotonic():
        batches.pop(payload.import_batch_id, None)
        raise AppError(404, "ERR_IMPORT_BATCH_EXPIRED", "导入预览已过期，请重新上传")
    await begin_write(db)
    try:
        inserted_ids: dict[str, list[int]] | None = {} if payload.include_inserted_ids else None
        inserted, skipped = await apply_package(db, batch.source, persist=True, inserted_ids=inserted_ids)
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise AppError(400, "ERR_IMPORT_CONSTRAINT", f"导入无法提交：{exc.orig}") from exc
    except AppError:
        await db.rollback()
        raise
    return ImportConfirmOut(inserted=inserted, skipped=skipped, inserted_ids=inserted_ids)
