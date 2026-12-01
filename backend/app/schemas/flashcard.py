from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field

from app.schemas.common import SourceOrigin
from app.schemas.common import CardType, OrmBase


class FsrsStateOut(OrmBase):
    stability: float
    difficulty: float
    elapsed_days: int
    scheduled_days: int
    reps: int
    lapses: int
    state: Literal["new", "learning", "review", "relearning"]
    due_at: datetime
    last_review_at: datetime | None


class FlashcardCreateIn(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool = False
    uid: str | None = None
    subject_id: int
    node_id: int | None = None
    source_question_id: int | None = None
    source_note_id: int | None = None
    card_type: CardType = "basic"
    front_md: str = Field(min_length=1)
    back_md: str = Field(min_length=1)
    mnemonic_hint: str = ""
    source_ref: str = "自编样例"
    license: str = "CC-BY-4.0"
    tags_json: list[str] = Field(default_factory=list)


class FlashcardPatchIn(BaseModel):
    source_origin: SourceOrigin | None = None
    needs_review: bool | None = None
    front_md: str | None = Field(default=None, min_length=1)
    back_md: str | None = Field(default=None, min_length=1)
    mnemonic_hint: str | None = None
    card_type: Literal["basic", "cloze", "qa"] | None = None


class FlashcardOut(OrmBase):
    source_origin: SourceOrigin = "builtin_seed"
    needs_review: bool = False
    id: int
    uid: str
    subject_id: int
    node_id: int | None
    source_question_id: int | None
    source_note_id: int | None
    card_type: CardType
    front_md: str
    back_md: str
    mnemonic_hint: str
    source_ref: str
    license: str
    tags_json: list[str]
    fsrs_state: FsrsStateOut | None = None
    interval_preview: dict[str, str] = Field(default_factory=dict)


class FlashcardDeleteOut(BaseModel):
    ok: Literal[True]
    id: int


class FsrsReviewIn(BaseModel):
    client_review_id: str = Field(min_length=8, max_length=128)
    rating: Literal[1, 2, 3, 4]


class FsrsReviewOut(BaseModel):
    review_log_id: int
    duplicate: bool
    card_id: int
    fsrs_state: FsrsStateOut
