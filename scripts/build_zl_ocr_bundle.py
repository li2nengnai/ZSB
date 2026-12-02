#!/usr/bin/env python3
"""Build OCR-only and merged ZL ZSB packages from the page cache."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from collections import defaultdict
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

from validate_zl_ocr_bundle import (
    CATEGORIES,
    CONTENT_FIELDS,
    SUBJECTS,
    Page,
    clean_text,
    count_lines,
    coverage_lines,
    load_bundle,
    load_cache,
    validate_bundle,
)

LICENSE = "CC-BY-4.0"
UID_PREFIXES = {"knowledge_notes": "note", "flashcards": "card", "questions": "q"}
HEADING_PREFIX = r"^[ \t]*(?:#{1,6}[ \t]*)?"
POLITICS_HEADING = re.compile(
    HEADING_PREFIX + r"(考点[ \t]*[0-9０-９]+)(?![0-9０-９])[ \t:：.．、]*(.*)$"
    r"|^[ \t]*#{1,6}[ \t]+(\S.*)$|^[ \t]*【([^】\n]+)】[ \t]*$",
    re.MULTILINE,
)
DEFINITION = re.compile(r"^[ \t]*(?:[-*][ \t]+)?([^\n:：]{2,40}?)[ \t]*(?:[：:]|是指)[ \t]*(\S.*)$", re.MULTILINE)
MATH_HEADING = re.compile(
    HEADING_PREFIX + r"(第[ \t]*[零〇一二三四五六七八九十百0-9０-９]+[ \t]*[章节][^\n]*)$",
    re.MULTILINE,
)
QUESTION_START = re.compile(
    HEADING_PREFIX + r"(?:第[ \t]*\d+[ \t]*题[：:]?|(?:题目[ \t]*)?\d+[.．、)）](?!\d)|题干[：:])[ \t]*",
    re.MULTILINE,
)
OPTION = re.compile(r"(?<!\S)([A-HＡ-Ｈ])[.．、)）:：][ \t]*")
ANSWER = re.compile(r"(?:^|[ \t])(?:【(?:参考|正确)?答案】[：:]?|(?:参考|正确)?答案[ \t]*[：:])[ \t]*", re.MULTILINE)
CHOICES = re.compile(r"[（(]?[ \t]*([A-HＡ-Ｈ](?:[ \t,，、;/；]*[A-HＡ-Ｈ])*)[ \t]*[)）]?(?=$|[\s。．.，,；;【])")
ANALYSIS = re.compile(r"(?:【解析】[：:]?|(?:答案)?解析[：:])[ \t]*(.+)", re.DOTALL)


def normalize_key(value: str, subject: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).casefold()
    if subject in ("math1", "it"):
        return "".join(normalized.split()).strip("。！？!?；;")
    return "".join(
        char for char in normalized
        if not char.isspace() and not unicodedata.category(char).startswith("P")
    )


def add_item(items: dict, table: str, pages: list[Page], **fields: object) -> None:
    first = pages[0]
    category = first.category
    subject = CATEGORIES[category]
    key = normalize_key(fields[CONTENT_FIELDS[table][0]], subject)
    uid = hashlib.sha256(f"{subject}\x1f{key}".encode("utf-8")).hexdigest()[:16]
    row = {
        "uid": f"{UID_PREFIXES[table]}-{uid}",
        "subject_code": subject,
        "source_ref": clean_text(first.source_path).strip() or first.source_path,
        "license": LICENSE,
        "source_origin": "user_import",
        "needs_review": category == "math_handwritten_pdf" or any(page.needs_review for page in pages),
        **fields,
    }
    if category == "math_handwritten_pdf":
        row["tags"] = [*row.get("tags", []), "ocr_handwritten"]
    items[table].append((category, row))


def add_note(items: dict, pages: list[Page], title: str, body: str) -> None:
    add_item(
        items, "knowledge_notes", pages, title=title[:256], raw_text_md=body,
        annotations_json=[], mnemonic_text="", confusable_pairs_json=[],
        verification_status="unverified",
    )


def add_politics_pdf(items: dict, pages: list[Page]) -> None:
    name = clean_text(PurePosixPath(pages[0].source_path).stem).strip()
    title = "【马哲主观题目录】" if normalize_key(name, "politics") == "主观题汇总" else f"【答案速查】{name}"
    add_note(items, pages, title, "\n\n".join(page.text for page in pages))


def dedupe_screenshots(pages: list[Page]) -> list[Page]:
    kept = []
    previous = ""
    previous_grams = set()
    previous_index = 0
    for page in pages:
        if page.status != "ok":
            previous_index = 0
            continue
        text = "".join(char for char in unicodedata.normalize("NFKC", page.text).casefold() if char.isalnum())
        grams = {text[index:index + 3] for index in range(len(text) - 2)}
        union = grams | previous_grams
        duplicate = previous_index > 0 and page.page_index - previous_index <= 1 and (
            (len(grams & previous_grams) / len(union) >= 0.75) if union else (bool(text) and text == previous)
        )
        if duplicate:
            if len("".join(page.text.split())) > len("".join(kept[-1].text.split())):
                kept[-1] = page
        else:
            kept.append(page)
        previous, previous_grams, previous_index = text, grams, page.page_index
    return kept


def page_sections(text: str, pattern: re.Pattern) -> list[tuple[re.Match | None, str]]:
    sections = []
    heading = None
    start = 0
    for match in pattern.finditer(text):
        if start < match.start() or heading is not None:
            sections.append((heading, text[start:match.start()].strip()))
        heading, start = match, match.end()
    sections.append((heading, text[start:].strip()))
    return sections


def add_politics_card(items: dict, pages: list[Page], front: str, back: str) -> None:
    front = front.strip(" \t*#：:")
    if front in {"定义", "含义", "注意", "例如", "答案", "解析", "说明", "举例"}:
        return
    if not 2 <= sum(char.isalnum() for char in front) <= 40 or not 10 <= sum(char.isalnum() for char in back) <= 400:
        return
    add_item(
        items, "flashcards", pages, card_type="basic", front_md=front, back_md=back,
        mnemonic_hint="", tags=["ocr"],
    )


def add_politics_screenshots(items: dict, pages: list[Page]) -> None:
    group = clean_text(pages[0].group_name).strip()
    sections = []
    active_title = ""
    pending_front = ""
    for page in pages:
        for heading, body in page_sections(page.text, POLITICS_HEADING):
            if heading:
                _, topic, markdown, bracket = heading.groups()
                active_title = heading[0].strip(" \t#")
                pending_front = (topic or markdown or bracket or "").strip()
            if body and pending_front:
                add_politics_card(items, [page], pending_front, body.split("\n\n", 1)[0])
                pending_front = ""
            first = (page.page_index - 1) // 10 * 10 + 1
            title = active_title or f"第 {first}–{first + 9} 张"
            if not sections or sections[-1][0] != title:
                sections.append((title, [], []))
            if heading or body:
                sections[-1][1].append(page)
                if heading:
                    sections[-1][2].append(heading[0].strip())
                if body:
                    sections[-1][2].append(body)
            for definition in DEFINITION.finditer(body):
                add_politics_card(items, [page], definition[1], definition[2].strip())
    for title, source_pages, parts in sections:
        if parts:
            add_note(items, source_pages, f"{group} · {title}", "\n\n".join(parts))


def add_math_notes(items: dict, pages: list[Page]) -> None:
    name = clean_text(PurePosixPath(pages[0].source_path).stem).strip()
    sections = []
    active_title = ""
    total = max(max(page.page_index, page.page_total) for page in pages)
    for page in pages:
        for heading, body in page_sections(page.text, MATH_HEADING):
            if heading:
                active_title = heading[1].strip()
                body = "\n\n".join(part for part in (heading[0].strip(), body) if part)
            if not body:
                continue
            first = (page.page_index - 1) // 10 * 10 + 1
            title = active_title or f"第 {first}–{min(first + 9, total)} 页"
            if not sections or sections[-1][0] != title:
                sections.append((title, [], []))
            _, source_pages, parts = sections[-1]
            source_pages.append(page)
            parts.append(f"> 第 {page.page_index} 页\n\n{body}")
    for title, source_pages, parts in sections:
        add_note(items, source_pages, f"{name} · {title}", "\n\n".join(parts))


def add_math_questions(items: dict, pages: list[Page]) -> None:
    text = "\n\n".join(page.text for page in pages)
    for _, block in page_sections(text, QUESTION_START):
        answer = ANSWER.search(block)
        if not answer:
            continue
        details = block[answer.end():]
        choices = CHOICES.match(details)
        if not choices:
            continue
        options = list(OPTION.finditer(block, 0, answer.start()))
        letters = [unicodedata.normalize("NFKC", option[1]) for option in options]
        if len(letters) < 2 or letters != list("ABCDEFGH"[:len(letters)]):
            continue
        stem = block[:options[0].start()].strip()
        values = [
            block[option.end():end].strip()
            for option, end in zip(options, [*(option.start() for option in options[1:]), answer.start()])
        ]
        correct = list(dict.fromkeys(re.findall(r"[A-H]", unicodedata.normalize("NFKC", choices[1]))))
        if not stem or not all(values) or not set(correct).issubset(letters):
            continue
        analysis = ANALYSIS.search(details, choices.end())
        multiple = len(correct) > 1 or "多选" in stem
        add_item(
            items, "questions", pages, q_type="multiple" if multiple else "single",
            stem_md=stem, options_json=dict(zip(letters, values)),
            answer_json={"correct": correct if multiple else correct[0]},
            analysis_md=analysis[1].strip() if analysis else "",
            scoring_points_json=[], difficulty=3, verification_status="unverified", tags=["ocr"],
        )


def aggregate(pages: list[Page]) -> tuple[dict, int]:
    groups = defaultdict(list)
    for page in pages:
        document = page.group_name if page.category == "politics_png" else page.source_path
        groups[page.category, document].append(page)

    items = {table: [] for table in CONTENT_FIELDS}
    duplicates = 0
    for (category, _), group in sorted(groups.items()):
        group.sort(key=lambda page: (page.page_index, page.source_path))
        successful = [page for page in group if page.status == "ok"]
        if not successful:
            continue
        if category == "politics_pdf_text":
            add_politics_pdf(items, successful)
        elif category == "politics_png":
            # The engine can emit index 1 for every individual screenshot.
            if all(page.page_index == 1 for page in group):
                group = [replace(page, page_index=index) for index, page in enumerate(group, 1)]
            kept = dedupe_screenshots(group)
            duplicates += len(successful) - len(kept)
            add_politics_screenshots(items, kept)
        else:
            add_math_notes(items, successful)
            add_math_questions(items, successful)
    return items, duplicates


def clean_payload(value):
    if isinstance(value, str):
        return clean_text(value)
    if isinstance(value, list):
        return [clean_payload(item) for item in value]
    if isinstance(value, dict):
        return {clean_text(key): clean_payload(item) for key, item in value.items()}
    return value


def row_size(table: str, row: dict) -> tuple[bool, int]:
    if table == "questions":
        fields = ("stem_md", "options_json", "answer_json", "analysis_md", "scoring_points_json")
        text = json.dumps([row.get(field) for field in fields], ensure_ascii=False)
        return bool(row.get("answer_json")), len("".join(text.split()))
    return True, len("".join(row[CONTENT_FIELDS[table][1]].split()))


def package(items: dict, base: dict, title: str, timestamp: str) -> dict:
    meta = {
        "exam_year_ref": 2027, "joint_group": "ligong3", "license": LICENSE,
        **base.get("meta", {}),
        "title": title, "source_ref": "ZL 资料 OCR", "ocr_categories": {},
    }
    result = {**base, "schema_version": "1.0", "exported_at": timestamp, "meta": meta}
    base_categories = base.get("meta", {}).get("ocr_categories", {})
    for table, fields in CONTENT_FIELDS.items():
        rows = {}
        base_rows = [(base_categories.get(row["uid"]), row) for row in base.get(table, [])]
        for category, row in [*base_rows, *items[table]]:
            subject = row["subject_code"]
            key = subject, normalize_key(row[fields[0]], subject)
            if key not in rows or row_size(table, row) > row_size(table, rows[key][1]):
                rows[key] = category, row
        result[table] = [row for _, row in rows.values()]
        meta["ocr_categories"].update({row["uid"]: category for category, row in rows.values() if category})
    return result


def report(pages: list[Page], ocr: dict, merged: dict, duplicates: int) -> str:
    lines = [
        "# ZL 全量资料整理与 OCR 报告",
        "",
        "## OCR 页与截图覆盖率",
        "",
        "以缓存中已发现的文档和截图组为范围。成功覆盖率按二次清洗后的成功页除以申报总页数计算。",
        "",
        *coverage_lines(pages),
        "",
        f"相邻截图去重数：{duplicates}",
        "",
        "## OCR 新增内容",
        "",
        *count_lines(ocr, "科目", SUBJECTS),
        "",
        *count_lines(ocr, "来源分类", tuple(CATEGORIES)),
        "",
        "## 合并后全量内容",
        "",
        *count_lines(merged, "科目", SUBJECTS),
        "",
        *count_lines(merged, "来源分类", (*CATEGORIES, "base")),
    ]
    for status, heading in (("error", "失败页"), ("empty", "空页")):
        listed = []
        for page in pages:
            if page.status == status:
                path = " ".join(clean_text(page.source_path).split())
                reason = " ".join(page.error.split())
                listed.append(f"- {page.category} · {path} · 第 {page.page_index} 页" + (f" · {reason}" if reason else ""))
        lines.extend(["", f"## {heading}（{len(listed)}）", "", *(listed or ["无"])])
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("cache", "base-bundle", "out-ocr-bundle", "out-merged-bundle", "out-report"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    args = parser.parse_args()

    try:
        pages = load_cache(args.cache)
        base = clean_payload(load_bundle(args.base_bundle))
        if errors := validate_bundle(base, check_unique=False):
            raise ValueError(f"{args.base_bundle}\n" + "\n".join(errors))
        items, duplicates = aggregate(pages)
        timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
        ocr = package(items, {}, "ZL OCR 新增资料", timestamp)
        merged = package(items, base, "ZL 全量资料合集", timestamp)
        for path, bundle in ((args.out_ocr_bundle, ocr), (args.out_merged_bundle, merged)):
            if errors := validate_bundle(bundle):
                raise ValueError(f"{path}\n" + "\n".join(errors))
        outputs = (
            (args.out_ocr_bundle, json.dumps(ocr, ensure_ascii=False, indent=2, allow_nan=False) + "\n"),
            (args.out_merged_bundle, json.dumps(merged, ensure_ascii=False, indent=2, allow_nan=False) + "\n"),
            (args.out_report, report(pages, ocr, merged, duplicates)),
        )
        for path, content in outputs:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
