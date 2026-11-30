from dataclasses import dataclass
from io import BytesIO
import json
from pathlib import Path
import re
from time import monotonic
from uuid import uuid4
from zipfile import ZipFile

from fastapi import UploadFile
from openpyxl import load_workbook
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
import yaml

from app.config import settings
from app.models import KnowledgeNode, Subject
from app.models.base import utc_now
from app.schemas.package import ImportPreviewOut
from app.security import AppError
from app.services.packages import PackageInput, apply_package, parse_package

FILE_TYPES = {".json": "zsb_json", ".md": "markdown", ".xlsx": "excel", ".pdf": "pdf_text"}
QUESTION_COLUMNS = {
    "subject_code", "node_path", "q_type", "stem_md", "options_json_or_abcd",
    "answer", "analysis_md", "difficulty", "source_ref", "license",
}
CARD_COLUMNS = {"subject_code", "front_md", "back_md"}
MARKDOWN_FIELDS = re.compile(r"(?m)^\s*\[(类型|章节|题干|选项|答案|解析)\][：:]?[ \t]*")
OPTION = re.compile(r"(?m)(?:^|[ \t]+)([A-Z])[.．、:：)）]\s*")
PDF_NUMBER = re.compile(r"(?m)^[ \t]*(?:第[ \t]*)?\d+[ \t]*(?:[.．、)）]|题[：:]?)[ \t]*")
TYPE_NAMES = {
    "单选": "single", "多选": "multiple", "判断": "judge", "填空": "fill", "主观": "essay",
    "计算": "calc", "简答": "essay", "论述": "essay",
}


@dataclass
class Batch:
    source: PackageInput
    expires: float


def invalid(detail: str) -> AppError:
    return AppError(400, "ERR_IMPORT_INVALID", detail)


def enforce_count(count: int) -> None:
    if count > settings.max_import_items:
        raise AppError(413, "ERR_IMPORT_ITEM_LIMIT", f"单批最多导入 {settings.max_import_items} 条")


def options_from(text: str) -> dict:
    pieces = OPTION.split(text)
    return {pieces[i]: pieces[i + 1].strip() for i in range(1, len(pieces), 2)}


def question_row(row: dict, location: str) -> dict:
    raw_type = str(row.get("q_type") or "").strip()
    q_type = TYPE_NAMES.get(raw_type.removesuffix("题"), raw_type)
    raw_answer = row.get("answer")
    raw_options = row.get("options_json_or_abcd")
    options = None
    if raw_options:
        options = json.loads(raw_options) if raw_options.lstrip().startswith("{") else options_from(raw_options)
        if not options:
            raise invalid(f"{location}.options_json_or_abcd 无法解析选项")

    answer = str(raw_answer).strip() if raw_answer is not None else ""
    if not answer:
        raise invalid(f"{location}.answer 不能为空")
    if answer.startswith("{"):
        answer_json = json.loads(answer)
    elif q_type == "single":
        answer_json = {"correct": answer.upper()}
    elif q_type == "multiple":
        answer_json = {"correct": re.findall(r"[A-Z]", answer.upper())}
    elif q_type == "judge":
        values = {"true": True, "false": False, "对": True, "错": False, "正确": True, "错误": False,
                  "√": True, "×": False, "1": True, "0": False}
        if answer.lower() not in values:
            raise invalid(f"{location}.answer 须为真假值")
        answer_json = {"correct": values[answer.lower()]}
    elif q_type == "fill":
        answer_json = {"blanks": [{"acceptable": [part.strip()]} for part in re.split(r"[;；]", answer)]}
    else:
        answer_json = {"reference_md": answer}
    fields = {
        "subject_code": row.get("subject_code"), "node_path": row.get("node_path"),
        "q_type": q_type, "stem_md": row.get("stem_md"), "options_json": options,
        "answer_json": answer_json, "analysis_md": row.get("analysis_md") or "",
        "difficulty": row.get("difficulty") or 3,
    }
    fields.update({key: row[key] for key in ("uid", "source_ref", "license") if row.get(key) is not None})
    if row.get("node_uid") is not None:
        fields["node_uid"] = row["node_uid"]
    return fields


def markdown_rows(data: bytes) -> list[dict]:
    text = data.decode("utf-8-sig")
    blocks = re.split(r"(?m)^---[ \t]*\r?$", text)
    if len(blocks) < 3 or blocks[0].strip() or len(blocks[1]) > 16384:
        raise invalid("Markdown 文件须以 YAML 元数据开始")
    meta = yaml.safe_load(blocks[1])
    if not isinstance(meta, dict) or any(not isinstance(meta.get(key), str) or not meta[key].strip()
                                        for key in ("subject_code", "source_ref", "license")):
        raise invalid("YAML 须提供 subject_code、source_ref 与 license")
    result = []
    for block in blocks[2:]:
        if not block.strip():
            continue
        enforce_count(len(result) + 1)
        pieces = MARKDOWN_FIELDS.split(block)
        fields = dict(zip(pieces[1::2], (piece.strip() for piece in pieces[2::2])))
        result.append(question_row({
            **meta, "q_type": fields.get("类型"), "node_path": fields.get("章节"), "stem_md": fields.get("题干"),
            "options_json_or_abcd": fields.get("选项"), "answer": fields.get("答案"),
            "analysis_md": fields.get("解析"),
        }, f"Markdown 第 {len(result) + 1} 题"))
    return result


def check_workbook(data: bytes) -> None:
    max_expanded = 5 * settings.max_upload_bytes_text
    with ZipFile(BytesIO(data)) as archive:
        members = archive.infolist()
        if (
            len(members) > settings.max_import_items
            or sum(member.file_size for member in members) > max_expanded
            or any(member.file_size > 1024 * 1024 and member.file_size > 200 * member.compress_size
                   for member in members)
        ):
            raise AppError(413, "ERR_IMPORT_EXPANSION_LIMIT", "Excel 解压规模超出安全限制")
        for member in members:
            if member.filename.lower().endswith((".xml", ".rels")):
                # openpyxl may use an XML parser without defusedxml.
                content = archive.read(member).replace(b"\x00", b"")
                if b"<!DOCTYPE" in content or b"<!ENTITY" in content:
                    raise invalid("Excel 文件含不受支持的 XML 声明")


def workbook_rows(data: bytes) -> tuple[list[dict], list[dict]]:
    check_workbook(data)
    workbook = load_workbook(BytesIO(data), read_only=True, data_only=True, keep_links=False)
    records = [[], []]
    try:
        if "questions" not in workbook:
            raise invalid("Excel 缺少 questions 工作表")
        for sheet_index, (name, required) in enumerate((("questions", QUESTION_COLUMNS), ("flashcards", CARD_COLUMNS))):
            if name not in workbook:
                continue
            sheet = workbook[name]
            sheet.reset_dimensions()
            rows = sheet.iter_rows(max_col=32, values_only=True)
            header = tuple(str(value).strip() if value is not None else "" for value in next(rows, ()))
            if required - set(header):
                raise invalid(f"{name} 缺少列：{', '.join(sorted(required - set(header)))}")
            if len(set(filter(None, header))) != sum(bool(value) for value in header):
                raise invalid(f"{name} 含重复列名")
            for number, values in enumerate(rows, 2):
                enforce_count(number - 1)
                if all(value is None for value in values):
                    continue
                enforce_count(sum(map(len, records)) + 1)
                row = {key: value for key, value in zip(header, values) if key and value is not None}
                if sheet_index == 0:
                    row = question_row(row, f"questions 第 {number} 行")
                elif isinstance(row.get("tags"), str):
                    row["tags"] = [tag.strip() for tag in row["tags"].split(",") if tag.strip()]
                records[sheet_index].append(row)
    finally:
        workbook.close()
    return records[0], records[1]


def pdf_rows(data: bytes, subject_code: str | None, subjects: dict) -> list[dict]:
    reader = PdfReader(BytesIO(data))
    if reader.is_encrypted:
        raise invalid("加密 PDF 无法导入")
    enforce_count(len(reader.pages))
    pages, text_size = [], 0
    for page in reader.pages:
        page_text = page.extract_text() or ""
        text_size += len(page_text)
        if text_size > settings.max_upload_bytes_pdf:
            raise AppError(413, "ERR_IMPORT_EXPANSION_LIMIT", "PDF 文本展开后超出安全限制")
        pages.append(page_text)
    text = "\n".join(pages).strip()
    if not text:
        raise AppError(400, "ERR_PDF_TEXT_REQUIRED", "PDF 没有可提取文本。扫描件可在 M2 使用 AI 识图录题。")
    chunks = PDF_NUMBER.split(text)
    heading = chunks[0]
    if subject_code is None:
        explicit = re.search(r"(?mi)^\s*subject_code\s*[:：]\s*([a-z0-9_]+)", heading)
        if explicit:
            subject_code = explicit[1]
        else:
            found = [code for code, subject in subjects.items() if subject.name in heading or code in heading]
            if len(found) == 1:
                subject_code = found[0]
            elif len(subjects) == 1:
                subject_code = next(iter(subjects))
    if subject_code is None:
        raise invalid("PDF 须在试卷标题标明科目，或提供 subject_code")
    result = []
    for index, chunk in enumerate(chunks[1:], 1):
        enforce_count(index)
        parts = re.split(r"(?m)^[ \t]*(答案|解析)[：:][ \t]*", chunk)
        notes = dict(zip(parts[1::2], (part.strip() for part in parts[2::2])))
        body = parts[0].strip()
        option = OPTION.search(body)
        raw_answer = notes.get("答案", "")
        if option:
            q_type = "single" if len(re.findall(r"[A-Z]", raw_answer.upper())) == 1 else "multiple"
        elif raw_answer in ("对", "错", "正确", "错误", "√", "×", "true", "false"):
            q_type = "judge"
        else:
            q_type = "essay"
        result.append(question_row({
            "subject_code": subject_code, "q_type": q_type,
            "stem_md": body[:option.start()].strip() if option else body,
            "options_json_or_abcd": body[option.start():] if option else None,
            "answer": raw_answer, "analysis_md": notes.get("解析"),
        }, f"PDF 第 {index} 题"))
    return result


async def resolve_paths(db: AsyncSession, rows: list[dict], subjects: dict) -> None:
    if not any(row.get("node_path") for row in rows):
        return
    nodes = (await db.scalars(select(KnowledgeNode))).all()
    by_id = {node.id: node for node in nodes}
    by_subject_path = {}
    for node in nodes:
        path, parent = [node.title], by_id.get(node.parent_id)
        while parent is not None:
            path.append(parent.title)
            parent = by_id.get(parent.parent_id)
        by_subject_path.setdefault((node.subject_id, tuple(reversed(path))), []).append(node.uid)
        if len(path) > 1:
            by_subject_path.setdefault((node.subject_id, (node.title,)), []).append(node.uid)
        by_subject_path[(node.subject_id, (node.uid,))] = [node.uid]
    for index, row in enumerate(rows):
        path_value = row.pop("node_path", None)
        if path_value and not row.get("node_uid"):
            subject = subjects.get(row.get("subject_code"))
            path = tuple(part.strip() for part in re.split(r"[/／>＞]", str(path_value)))
            matches = by_subject_path.get((subject.id, path), []) if subject else []
            if len(matches) != 1:
                raise invalid(f"第 {index + 1} 条 node_path 无法唯一匹配考纲：{path_value}")
            row["node_uid"] = matches[0]


async def load_upload(db: AsyncSession, file: UploadFile, *, package_only: bool,
                      subject_code: str | None) -> tuple[str, PackageInput]:
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in FILE_TYPES or (package_only and suffix != ".json"):
        raise invalid("请选择支持的 MD、JSON、XLSX 或纯文本 PDF 文件" if not package_only else "请选择 .zsb.json 共享包")
    maximum = settings.max_upload_bytes_pdf if suffix == ".pdf" else settings.max_upload_bytes_text
    if file.size is not None and file.size > maximum:
        raise AppError(413, "ERR_UPLOAD_TOO_LARGE", f"文件超过 {maximum // (1024 * 1024)} MB")
    data = await file.read(maximum + 1)
    if len(data) > maximum:
        raise AppError(413, "ERR_UPLOAD_TOO_LARGE", f"文件超过 {maximum // (1024 * 1024)} MB")
    try:
        if suffix == ".json":
            return FILE_TYPES[suffix], parse_package(json.loads(data.decode("utf-8-sig")))
        subjects = {subject.code: subject for subject in (await db.scalars(select(Subject))).all()}
        cards = []
        if suffix == ".md":
            questions = markdown_rows(data)
        elif suffix == ".xlsx":
            questions, cards = workbook_rows(data)
        else:
            questions = pdf_rows(data, subject_code, subjects)
        if not questions and not cards:
            raise invalid("模板未包含可导入条目")
        await resolve_paths(db, questions + cards, subjects)
        payload = {
            "exported_at": utc_now(), "meta": {"title": Path(file.filename).name[:256]},
            "questions": questions, "flashcards": cards,
        }
        return FILE_TYPES[suffix], parse_package(payload)
    except AppError:
        raise
    except Exception as exc:
        raise invalid(f"{suffix} 文件无法解析：{type(exc).__name__}") from exc


async def preview(db: AsyncSession, file: UploadFile, batches: dict[str, Batch], *, package_only: bool,
                  subject_code: str | None = None) -> ImportPreviewOut:
    file_type, source = await load_upload(db, file, package_only=package_only, subject_code=subject_code)
    inserted, skipped = await apply_package(db, source, persist=False)
    batch_id = uuid4().hex
    now = monotonic()
    for key in [key for key, batch in batches.items() if batch.expires <= now]:
        del batches[key]
    batches[batch_id] = Batch(source, now + settings.import_batch_ttl_sec)
    return ImportPreviewOut(
        import_batch_id=batch_id, file_type=file_type,
        counts={key: inserted[key] + skipped[key] for key in inserted}, duplicate_counts=skipped,
        sample_questions=source.package.questions[:5], sample_flashcards=source.package.flashcards[:5],
    )
