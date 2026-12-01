from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


class ApiErrorOut(BaseModel):
    code: str
    detail: str


class OrmBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


QType = Literal["single", "multiple", "judge", "fill", "essay", "calc"]
GradingStatus = Literal["correct", "partial", "wrong", "pending_review"]
PracticeMode = Literal["practice", "chapter", "random", "memorize", "exam", "review", "sprint"]
MasteryStatus = Literal["unmastered", "reviewing", "mastered"]
VerificationStatus = Literal["verified", "unverified"]
CardType = Literal["basic", "cloze", "mnemonic", "vocab", "pair", "qa"]
AnnotationKind = Literal["box", "underline", "bracket"]
EdgeRelationType = Literal["contains", "contrasts", "causes", "mnemonic_group", "relates"]


class SubjectConfigItem(BaseModel):
    subject_code: str
    full_score: int = Field(gt=0)
    duration_min: int = Field(gt=0)
    category: Literal["common", "professional"] = "common"


class PageResult(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[Any]


SourceOrigin = Literal["builtin_seed", "official_research", "user_import", "ai_completed"]
