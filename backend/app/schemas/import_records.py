from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import SourceOrigin


class ImportStats(BaseModel):
    inserted_notes: int = Field(ge=0)
    inserted_flashcards: int = Field(ge=0)
    inserted_questions: int = Field(ge=0)
    exact_duplicates: int = Field(ge=0)
    near_duplicates_merged: int = Field(ge=0)
    near_duplicates_skipped: int = Field(ge=0)
    ai_completed_count: int = Field(ge=0)
    inbox_quarantined: int = Field(ge=0)


class SubjectBreakdown(BaseModel):
    subject_code: str
    notes: int = Field(ge=0)
    questions: int = Field(ge=0)
    flashcards: int = Field(ge=0)
    covered_chapters: list[str]
    missing_chapters: list[str]


class ActionSuggestion(BaseModel):
    label: str
    route: str


class ImportReport(BaseModel):
    id: str = Field(min_length=1, max_length=128)
    created_at: datetime
    source_name: str
    source_kind: str
    file_count: int = Field(ge=1)
    ai_enhanced: bool
    stats: ImportStats
    knowledge_summary_md: str = Field(min_length=1)
    subject_breakdown: list[SubjectBreakdown]
    highlights: list[str]
    action_suggestions: list[ActionSuggestion]
    inserted_note_ids: list[int]
    inserted_question_ids: list[int]
    inserted_flashcard_ids: list[int]
    pending_questions: list[str] = Field(default_factory=list)


class ImportInboxItem(BaseModel):
    id: str = Field(min_length=1, max_length=128)
    created_at: datetime
    source_name: str
    source_kind: str
    subject_code: str
    raw_text: str
    reason: str


class SyncedImportReport(ImportReport):
    updated_at: datetime
    note_uids: list[str] = Field(default_factory=list)
    question_uids: list[str] = Field(default_factory=list)
    flashcard_uids: list[str] = Field(default_factory=list)


class SyncedImportInboxItem(ImportInboxItem):
    updated_at: datetime
    deleted: bool = False


class SyncedProvenance(BaseModel):
    kind: Literal["questions", "flashcards", "knowledge_notes"]
    updated_at: datetime
    uid: str
    source_origin: SourceOrigin
    needs_review: bool
