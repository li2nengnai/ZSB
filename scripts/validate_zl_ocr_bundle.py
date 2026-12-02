#!/usr/bin/env python3
"""Validate a ZL OCR ZSB bundle and summarize its coverage."""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

CATEGORIES = {
    "politics_pdf_text": "politics",
    "politics_png": "politics",
    "math_printed_pdf": "math1",
    "math_handwritten_pdf": "math1",
}
SUBJECTS = ("politics", "english", "math1", "it")
CONTENT_FIELDS = {
    "knowledge_notes": ("title", "raw_text_md"),
    "flashcards": ("front_md", "back_md"),
    "questions": ("stem_md",),
}
JUNK = re.compile(r"[\uE000-\uF8FF\uFFFD\U000F0000-\U000FFFFD\U00100000-\U0010FFFD]")
WATERMARK = re.compile(
    r"(?:[CＣ]\s*[SＳ]\s*)?扫\s*描\s*全\s*能\s*王"
    r"|[3３]\s*亿\s*人\s*都\s*在\s*用\s*的\s*扫\s*描\s*[AＡ]\s*[PＰ]\s*[PＰ]"
    r"|帮\s*助\s*所\s*有\s*学\s*子\s*实\s*现\s*升\s*本\s*梦\s*想"
    r"|用\s*心\s*服\s*务\s*超\s*越\s*期\s*待|含\s*梦\s*所\s*有"
    r"|佳\s*鑫\s*诺\s*成\s*人\s*教\s*育\s*事\s*业\s*部|佳\s*鑫\s*诺\s*专\s*升\s*本"
    r"|JIAXINNUO\s*Adult\s*Education\s*Division|JIAXINNUO\s*UPGRADE\s*EDUCATION",
    re.IGNORECASE,
)


def clean_text(value: str) -> str:
    return WATERMARK.sub("", JUNK.sub("", value))


def reject_constant(token: str) -> None:
    raise ValueError(f"非法 JSON 常量 {token}")


def load_bundle(path: Path) -> dict:
    bundle = json.loads(path.read_text(encoding="utf-8-sig"), parse_constant=reject_constant)
    if not isinstance(bundle, dict) or bundle.get("schema_version") != "1.0":
        raise ValueError("共享包必须是 JSON 对象，且 schema_version 必须为 1.0")
    return bundle


@dataclass(frozen=True)
class Page:
    category: str
    source_path: str
    group_name: str
    page_index: int
    page_total: int
    status: str
    text: str
    needs_review: bool
    error: str


def load_cache(path: Path) -> list[Page]:
    latest = {}
    with path.open(encoding="utf-8-sig") as stream:
        for line_number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line, parse_constant=reject_constant)
                if not isinstance(row, dict) or not isinstance(row.get("page_id"), str) or not row["page_id"].strip():
                    raise ValueError("缺少有效 page_id")
            except ValueError as error:
                raise ValueError(f"{path}:{line_number}: {error}") from error
            latest[row["page_id"]] = (line_number, row)

    pages = []
    for line_number, row in latest.values():
        try:
            pages.append(parse_page(row))
        except ValueError as error:
            raise ValueError(f"{path}:{line_number}: {error}") from error
    return sorted(pages, key=lambda page: (
        page.category, page.group_name, page.page_index, page.source_path,
    ))


def parse_page(row: dict) -> Page:
    category, status = row.get("category"), row.get("status")
    if category not in tuple(CATEGORIES) or row.get("subject_code") != CATEGORIES[category]:
        raise ValueError("category 与 subject_code 不匹配")
    if status not in ("ok", "error", "empty"):
        raise ValueError(f"未知 OCR 状态 {status!r}")
    for field in ("source_path", "group_name", "text_md", "error"):
        if not isinstance(row.get(field), str):
            raise ValueError(f"{field} 必须为字符串")
    for field in ("source_path", "group_name"):
        if not row[field].strip():
            raise ValueError(f"{field} 为空")
    for field in ("page_index", "page_total"):
        if type(row.get(field)) is not int or row[field] < 1:
            raise ValueError(f"{field} 必须为正整数")
    if not isinstance(row.get("needs_review"), bool):
        raise ValueError("needs_review 必须为布尔值")
    text = clean_text(row["text_md"]).strip() if status == "ok" else ""
    error = clean_text(row["error"]).strip()
    if status == "ok" and not text:
        status, error = "empty", "二次清洗后无文本"
    return Page(
        category, row["source_path"], row["group_name"], row["page_index"],
        row["page_total"], status, text, row["needs_review"], error,
    )


def coverage_lines(pages: list[Page]) -> list[str]:
    counts = {category: Counter() for category in CATEGORIES}
    subjects = {subject: Counter() for subject in SUBJECTS}
    documents = defaultdict(list)
    for page in pages:
        document = page.group_name if page.category == "politics_png" else page.source_path
        documents[page.category, document].append(page)
        counts[page.category][page.status] += 1
    for (category, _), group in documents.items():
        counts[category]["total"] += max(len(group), max(page.page_total for page in group))
    for category, subject in CATEGORIES.items():
        subjects[subject].update(counts[category])

    lines = [
        "| 来源分类 | 科目 | 成功 | 空页 | 失败 | 未缓存 | 页/图总数 | 成功覆盖率 |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    rows = [(category, subject, counts[category]) for category, subject in CATEGORIES.items()]
    rows.extend(("科目合计", subject, count) for subject, count in subjects.items())
    for category, subject, count in rows:
        total = count["total"]
        missing = total - count["ok"] - count["empty"] - count["error"]
        rate = f"{count['ok'] / total:.1%}" if total else "—"
        lines.append(
            f"| {category} | {subject} | {count['ok']} | {count['empty']} | "
            f"{count['error']} | {missing} | {total} | {rate} |"
        )
    return lines


def count_lines(bundle: dict, field: str, labels: tuple[str, ...]) -> list[str]:
    counts = {table: Counter() for table in CONTENT_FIELDS}
    categories = bundle["meta"].get("ocr_categories", {})
    for table in counts:
        for row in bundle[table]:
            label = row["subject_code"] if field == "科目" else categories.get(row["uid"], "base")
            counts[table][label] += 1
    lines = [
        f"| {field} | 笔记 | 闪卡 | 题目 |",
        "| --- | ---: | ---: | ---: |",
    ]
    for label in labels:
        values = " | ".join(str(count[label]) for count in counts.values())
        lines.append(f"| {label} | {values} |")
    return lines


def invalid_text(value: object) -> bool:
    return not isinstance(value, str) or not value.strip()


def payload_strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from payload_strings(item)
    elif isinstance(value, dict):
        yield from value
        for item in value.values():
            yield from payload_strings(item)


def validate_bundle(bundle: dict, *, check_unique: bool = True) -> list[str]:
    errors = []
    if invalid_text(bundle.get("exported_at")):
        errors.append("exported_at 缺失或为空")
    meta = bundle.get("meta")
    if not isinstance(meta, dict):
        errors.append("meta 必须为 JSON 对象")
    elif "ocr_categories" in meta:
        categories = meta["ocr_categories"]
        if not isinstance(categories, dict) or any(value not in tuple(CATEGORIES) for value in categories.values()):
            errors.append("meta.ocr_categories 必须将 UID 映射到合法 OCR 来源分类")

    strings = list(payload_strings(bundle))
    if any(JUNK.search(value) for value in strings):
        errors.append("共享包含 PUA 或 U+FFFD 字符")
    if any(WATERMARK.search(value) for value in strings):
        errors.append("共享包含残留水印")

    seen = set()
    uid_tables = {**CONTENT_FIELDS, "knowledge_nodes": ("title",), "knowledge_edges": ()}
    for table, required_fields in uid_tables.items():
        if table not in bundle and table not in CONTENT_FIELDS:
            continue
        rows = bundle.get(table)
        if not isinstance(rows, list):
            errors.append(f"{table} 必须为数组")
            continue
        for index, row in enumerate(rows, 1):
            location = f"{table}[{index}]"
            if not isinstance(row, dict):
                errors.append(f"{location} 必须为 JSON 对象")
                continue
            uid = row.get("uid")
            if invalid_text(uid):
                errors.append(f"{location}.uid 缺失或为空")
            elif check_unique and uid in seen:
                errors.append(f"{location} 的 UID 重复：{uid}")
            else:
                seen.add(uid)
            if row.get("subject_code") not in SUBJECTS:
                errors.append(f"{location}.subject_code 非法：{row.get('subject_code')!r}")
            for field in required_fields:
                if invalid_text(row.get(field)):
                    errors.append(f"{location}.{field} 缺失或为空")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--cache", type=Path)
    args = parser.parse_args()
    try:
        bundle = load_bundle(args.bundle)
        errors = validate_bundle(bundle)
        if errors:
            print("\n".join(errors), file=sys.stderr)
            return 1
        pages = load_cache(args.cache) if args.cache else None
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1

    print("共享包校验通过\n")
    print("\n".join(count_lines(bundle, "科目", SUBJECTS)))
    print()
    print("\n".join(count_lines(bundle, "来源分类", (*CATEGORIES, "base"))))
    if pages is not None:
        print()
        print("\n".join(coverage_lines(pages)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
