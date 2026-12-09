from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import database
from app.config import settings
from app.database import engine, init_db
from app.routers import (
    admission,
    ai,
    exams,
    flashcards,
    knowledge,
    import_records,
    packages,
    plan,
    policy,
    practice,
    questions,
    sync,
    workspace,
    wrong_book,
)
from app.security import AppError, LocalSecurityMiddleware
from app.services.exam_engine import repair_legacy_session_scores
from app.services.seed import seed_if_empty


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_db()
    async with database.AsyncSessionLocal() as db:
        await repair_legacy_session_scores(db)
    await seed_if_empty(_app)
    yield
    await engine.dispose()


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.app_name,
        version="2.0.0-m2",
        lifespan=lifespan,
    )

    app.add_middleware(LocalSecurityMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.allowed_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "X-Requested-With", "X-ZSB-Sync-Token"],
    )

    @app.exception_handler(AppError)
    async def _handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "detail": exc.detail},
        )

    @app.get("/api/v1/health", tags=["system"])
    async def health() -> dict[str, str]:
        return {"status": "ok", "version": "2.0.0-m2"}

    for module in (policy, questions, practice, wrong_book, flashcards, knowledge, workspace, packages, exams, ai, plan, admission, sync, import_records):
        app.include_router(module.router, prefix="/api/v1")
    return app


app = create_app()
