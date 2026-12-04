from fastapi import APIRouter
from sqlalchemy import select

from app.models import ExamPaper, ExamSession
from app.models.base import utc_now
from app.schemas.exam import (
    ExamPaperGenerateIn,
    ExamPaperOut,
    ExamReportOut,
    ExamSectionDraftIn,
    ExamSectionDraftOut,
    ExamSectionStartOut,
    ExamSectionSubmitIn,
    ExamSectionSubmitOut,
    ExamSessionCreateIn,
    ExamSessionOut,
    PastPaperSummaryOut,
)
from app.services import exam_engine
from app.services.core import DB, ERROR_RESPONSES

router = APIRouter(prefix="/exams", tags=["exams"], responses=ERROR_RESPONSES)


@router.get("/past-papers", response_model=list[PastPaperSummaryOut])
async def past_papers(db: DB, subject_code: str | None = None):
    return await exam_engine.past_papers(db, subject_code)


@router.get("/papers", response_model=list[ExamPaperOut])
async def list_exam_papers(db: DB) -> list[ExamPaperOut]:
    papers = await db.scalars(select(ExamPaper).order_by(ExamPaper.id.desc()))
    return [exam_engine.paper_out(paper) for paper in papers]


@router.post("/papers/generate", response_model=ExamPaperOut, status_code=201)
async def generate_exam_paper(payload: ExamPaperGenerateIn, db: DB) -> ExamPaperOut:
    return await exam_engine.generate_paper(db, payload)


@router.get("/sessions", response_model=list[ExamSessionOut])
async def list_exam_sessions(db: DB) -> list[ExamSessionOut]:
    sessions = await db.scalars(exam_engine.session_query().order_by(ExamSession.id.desc()))
    now = utc_now()
    return [exam_engine.session_out(session, now) for session in sessions]


@router.post("/sessions", response_model=ExamSessionOut, status_code=201)
async def create_exam_session(payload: ExamSessionCreateIn, db: DB) -> ExamSessionOut:
    return await exam_engine.create_session(db, payload.paper_id)


@router.get("/sessions/{session_id}", response_model=ExamSessionOut)
async def get_exam_session(session_id: int, db: DB) -> ExamSessionOut:
    return await exam_engine.get_session(db, session_id)


@router.post("/sessions/{session_id}/sections/{section_code}/start", response_model=ExamSectionStartOut)
async def start_exam_section(session_id: int, section_code: str, db: DB) -> ExamSectionStartOut:
    return await exam_engine.start_section(db, session_id, section_code)


@router.put("/sessions/{session_id}/sections/{section_code}/draft", response_model=ExamSectionDraftOut)
async def save_exam_section_draft(
    session_id: int, section_code: str, payload: ExamSectionDraftIn, db: DB
) -> ExamSectionDraftOut:
    return await exam_engine.save_draft(db, session_id, section_code, payload)


@router.post("/sessions/{session_id}/sections/{section_code}/submit", response_model=ExamSectionSubmitOut)
async def submit_exam_section(
    session_id: int, section_code: str, payload: ExamSectionSubmitIn, db: DB
) -> ExamSectionSubmitOut:
    return await exam_engine.submit_section(db, session_id, section_code, payload)


@router.get("/sessions/{session_id}/report", response_model=ExamReportOut)
async def get_exam_report(session_id: int, db: DB) -> ExamReportOut:
    return await exam_engine.report(db, session_id)
