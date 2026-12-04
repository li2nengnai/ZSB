from datetime import timezone
from io import BytesIO
import json
from pathlib import Path

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy import select

from app.ai import credentials, prompts, router_engine
from app.ai.client import probe
from app.ai.router_engine import AIClient
from app.ai.url_guard import validate_base_url
from app.models import AiProvider, Question, Subject
from app.models.base import utc_now

from app.schemas.ai import (
    AiExplainWrongIn,
    AiExplainWrongOut,
    AiGenerateVariantsIn,
    AiGenerateVariantsOut,
    AiGradeEnglishIn,
    AiGradeEnglishOut,
    AiGradePoliticsIn,
    AiGradePoliticsOut,
    AiOcrAnnotationsOut,
    AiOcrQuestionOut,
    AiParseDocOut,
    AiProviderCreateIn,
    AiProviderOut,
    AiProviderTestOut,
    AiProviderUpdateIn,
    AiTaskRouteOut,
    AiTaskRoutesUpdateIn,
)
from app.schemas.common import ApiErrorOut
from app.security import AppError
from app.services import importers
from app.services.core import DB, ERROR_RESPONSES, begin_write, commit, require, update_fields
from app.services.pattern_tagging import enrich_question_tags, load_subject_patterns, normalize_paper_tag


class AiRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def sanitized(request: Request):
            try:
                return await handle(request)
            except RequestValidationError as exc:
                # Default validation errors echo the input, which may include an API key.
                errors = [{"loc": error["loc"], "msg": error["msg"], "type": error["type"]}
                          for error in exc.errors()]
                return JSONResponse(status_code=422, content={"detail": errors})

        return sanitized


router = APIRouter(
    prefix="/ai", tags=["ai"], route_class=AiRoute,
    responses=ERROR_RESPONSES | {502: {"model": ApiErrorOut}, 503: {"model": ApiErrorOut}},
)


def _provider_out(provider: AiProvider) -> AiProviderOut:
    return AiProviderOut.model_validate(provider).model_copy(
        update={
            "has_credential": bool(provider.credential_ref),
            "created_at": provider.created_at.replace(tzinfo=timezone.utc),
            "updated_at": provider.updated_at.replace(tzinfo=timezone.utc),
        },
    )


async def _check_name(db: DB, name: str, current_id: int | None = None) -> None:
    existing = await db.scalar(select(AiProvider.id).where(AiProvider.name == name))
    if existing is not None and existing != current_id:
        raise AppError(409, "ERR_CONFLICT", "AI 渠道名称已存在")


@router.get("/providers", response_model=list[AiProviderOut])
async def list_ai_providers(db: DB) -> list[AiProviderOut]:
    providers = await db.scalars(select(AiProvider).order_by(AiProvider.priority, AiProvider.id))
    return [_provider_out(provider) for provider in providers]


@router.post("/providers", response_model=AiProviderOut, status_code=201)
async def create_ai_provider(payload: AiProviderCreateIn, db: DB) -> AiProviderOut:
    fields = payload.model_dump(exclude={"api_key"})
    _, fields["is_remote"] = validate_base_url(payload.base_url)
    credentials.validate_reference(payload.credential_ref)
    await begin_write(db)
    await _check_name(db, payload.name)
    provider = AiProvider(**fields)
    db.add(provider)
    if payload.api_key:
        await db.flush()
        provider.credential_ref = credentials.store(provider.id, provider.name, payload.api_key)
    await commit(db)
    return _provider_out(provider)


@router.put("/providers/{provider_id}", response_model=AiProviderOut)
async def update_ai_provider(provider_id: int, payload: AiProviderUpdateIn, db: DB) -> AiProviderOut:
    fields = update_fields(payload, nullable=("api_key",))
    api_key = fields.pop("api_key", None)
    await begin_write(db)
    provider = await require(db, AiProvider, provider_id)
    _, fields["is_remote"] = validate_base_url(fields.get("base_url", provider.base_url))
    if "credential_ref" in fields:
        credentials.validate_reference(fields["credential_ref"])
    if "name" in fields:
        await _check_name(db, fields["name"], provider_id)
    if api_key:
        fields["credential_ref"] = credentials.store(provider_id, fields.get("name", provider.name), api_key)
    if fields.keys() & {"base_url", "provider_type", "models_json", "credential_ref"}:
        fields["capabilities_json"] = {}
    for key, value in fields.items():
        setattr(provider, key, value)
    provider.updated_at = utc_now()
    await commit(db)
    return _provider_out(provider)


@router.delete("/providers/{provider_id}", status_code=204)
async def delete_ai_provider(provider_id: int, db: DB) -> None:
    await begin_write(db)
    await db.delete(await require(db, AiProvider, provider_id))
    await commit(db)


@router.post("/providers/{provider_id}/test", response_model=AiProviderTestOut)
async def test_ai_provider(provider_id: int, db: DB, client: AIClient) -> AiProviderTestOut:
    provider = await require(db, AiProvider, provider_id)
    response = await probe(client, provider)
    provider.capabilities_json = {
        "vision_supported": response.vision_supported,
        "json_mode_supported": response.json_mode_supported,
    }
    await commit(db)
    return response


@router.get("/routes", response_model=list[AiTaskRouteOut])
async def list_ai_routes(db: DB) -> list[AiTaskRouteOut]:
    return [AiTaskRouteOut.model_validate(route) for route in await router_engine.list_routes(db)]


@router.put("/routes", response_model=list[AiTaskRouteOut])
async def update_ai_routes(payload: AiTaskRoutesUpdateIn, db: DB) -> list[AiTaskRouteOut]:
    return [AiTaskRouteOut.model_validate(route) for route in await router_engine.update_routes(db, payload)]


@router.post("/ocr-question", response_model=AiOcrQuestionOut)
async def ocr_question(
    db: DB, client: AIClient,
    file: UploadFile = File(...),
    subject_code: str = Form("math1"),
    confirm_remote_upload: bool = Form(False),
) -> AiOcrQuestionOut:
    image = await prompts.read_image(file)
    task = "ocr_question"
    output = await router_engine.execute(
        db, client, task, prompts.build(task, subject_code=subject_code), AiOcrQuestionOut,
        images=(image,), confirm_remote_upload=confirm_remote_upload,
    )
    output.draft.subject_code = subject_code
    return output


@router.post("/ocr-annotations", response_model=AiOcrAnnotationsOut)
async def ocr_annotations(
    db: DB, client: AIClient,
    file: UploadFile = File(...),
    subject_code: str = Form("politics"),
    confirm_remote_upload: bool = Form(False),
) -> AiOcrAnnotationsOut:
    image = await prompts.read_image(file)
    task = "ocr_annotations"
    return await router_engine.execute(
        db, client, task, prompts.build(task, subject_code=subject_code), AiOcrAnnotationsOut,
        images=(image,), confirm_remote_upload=confirm_remote_upload, normalize=prompts.normalize_annotations,
    )


@router.post("/parse-doc", response_model=AiParseDocOut)
async def parse_doc(
    request: Request, db: DB, client: AIClient,
    file: UploadFile = File(...),
    subject_code: str = Form("math1"),
    confirm_remote_upload: bool = Form(False),
    paper_key: str | None = Form(None),
    auto_tag_patterns: bool = Form(True),
) -> AiParseDocOut:
    document, images = await prompts.read_document(file)
    if not await db.scalar(select(Subject.id).where(Subject.code == subject_code)):
        raise AppError(404, "ERR_NOT_FOUND", "科目不存在")
    task = "parse_doc"
    context: dict[str, str | list[str]] = {"subject_code": subject_code, "document": document}
    if auto_tag_patterns and (allowed_patterns := load_subject_patterns(subject_code)):
        context["allowed_patterns"] = allowed_patterns
    if paper_tag := normalize_paper_tag(paper_key):
        context["paper_tag"] = paper_tag
    output = await router_engine.execute(
        db, client, task, prompts.build(task, **context), AiParseDocOut,
        images=images, confirm_remote_upload=confirm_remote_upload,
    )
    if not output.questions_preview:
        return output.model_copy(update={"import_batch_id": None})
    title = Path(file.filename or "").name[:256] or "AI 拆题"
    for draft in output.questions_preview:
        draft.subject_code = subject_code
        draft.tags = enrich_question_tags(
            draft.tags, subject_code=subject_code, stem_md=draft.stem_md, analysis_md=draft.analysis_md,
            paper_key=paper_key, auto_tag_patterns=auto_tag_patterns,
        )
    document_package = {
        "exported_at": utc_now().isoformat(), "meta": {"title": title},
        "questions": [draft.model_dump() | {"source_ref": title, "license": "unspecified"}
                      for draft in output.questions_preview],
    }
    with BytesIO(json.dumps(document_package, ensure_ascii=False).encode("utf-8")) as package:
        preview = await importers.preview(
            db, UploadFile(package, filename="ai.zsb.json"), request.app.state.import_batches, package_only=True,
        )
    output.import_batch_id = preview.import_batch_id
    return output


async def _question_context(db: DB, question_id: int) -> dict:
    question = await require(db, Question, question_id)
    subject = await require(db, Subject, question.subject_id)
    return prompts.question_context(question, subject.code)


@router.post("/explain-wrong", response_model=AiExplainWrongOut)
async def explain_wrong(payload: AiExplainWrongIn, db: DB, client: AIClient) -> AiExplainWrongOut:
    task = "explain_wrong"
    question = await _question_context(db, payload.question_id)
    return await router_engine.execute(
        db, client, task, prompts.build(task, question=question, **payload.model_dump(exclude={"question_id"})),
        AiExplainWrongOut,
    )


@router.post("/generate-variants", response_model=AiGenerateVariantsOut)
async def generate_variants(payload: AiGenerateVariantsIn, db: DB, client: AIClient) -> AiGenerateVariantsOut:
    task = "generate_variants"
    question = await _question_context(db, payload.question_id)
    output = await router_engine.execute(
        db, client, task, prompts.build(task, question=question, count=payload.count), AiGenerateVariantsOut,
    )
    output.variants = output.variants[:payload.count]
    for variant in output.variants:
        variant.subject_code = question["subject_code"]
    return output


@router.post("/grade-politics", response_model=AiGradePoliticsOut)
async def grade_politics(payload: AiGradePoliticsIn, db: DB, client: AIClient) -> AiGradePoliticsOut:
    task = "grade_politics"
    question = await _question_context(db, payload.question_id)
    return await router_engine.execute(
        db, client, task, prompts.build(task, question=question, user_answer_text=payload.user_answer_text),
        AiGradePoliticsOut,
    )


@router.post("/grade-english", response_model=AiGradeEnglishOut)
async def grade_english(payload: AiGradeEnglishIn, db: DB, client: AIClient) -> AiGradeEnglishOut:
    task = "grade_english"
    output = await router_engine.execute(
        db, client, task, prompts.build(task, **payload.model_dump()), AiGradeEnglishOut,
    )
    output.max_score = payload.max_score
    output.estimated_score = min(payload.max_score, max(0, output.estimated_score))
    return output
