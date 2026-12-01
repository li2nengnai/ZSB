#!/usr/bin/env python3
"""Validate the M5 WeChat import sample files.

Checks the three plain-text samples (UTF-8, non-empty, no secret/privacy
patterns, expected study content) and the minimal English DOCX sample (valid
ZIP package, required OOXML parts, parseable XML, Chinese + English text).

This validator intentionally uses only the Python standard library.
"""

from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DIR_REL = "seed/wechat_samples"

POLITICS_REL = f"{SAMPLE_DIR_REL}/wechat_chat_politics.txt"
MATH_REL = f"{SAMPLE_DIR_REL}/wechat_favorites_math.md"
IT_REL = f"{SAMPLE_DIR_REL}/wechat_it_flashcards.txt"
DOCX_REL = f"{SAMPLE_DIR_REL}/wechat_english_sample.docx"

WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
DOCX_REQUIRED_PARTS = ("[Content_Types].xml", "_rels/.rels", "word/document.xml")

PRIVACY_PATTERNS = (
    ("mainland mobile number", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")),
    ("PRC ID card number", re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")),
    ("email address", re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
    ("OpenAI-style API key", re.compile(r"\bsk-[A-Za-z0-9_-]{16,}")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}\b")),
    ("Slack token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    (
        "credential assignment",
        re.compile(
            r"(?i)\b(?:password|passwd|api[_-]?key|secret[_-]?key|access[_-]?token)\b"
            r"\s*[:=]\s*\S+"
        ),
    ),
    (
        "social account id",
        re.compile(r"(?:微信号|wxid|QQ号|QQ)\s*[:：]\s*[A-Za-z0-9_-]{5,}", re.IGNORECASE),
    ),
)


def read_text_sample(rel_path: str, errors: list[str]) -> str | None:
    """Return UTF-8 text, or record why the sample is unusable."""
    path = ROOT / rel_path
    if not path.is_file():
        errors.append(f"{rel_path}: file is missing")
        return None

    data = path.read_bytes()
    if not data.strip():
        errors.append(f"{rel_path}: file is empty")
        return None
    if b"\x00" in data:
        errors.append(f"{rel_path}: contains NUL bytes; expected a plain-text file")
        return None

    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        errors.append(f"{rel_path}: not valid UTF-8 ({exc})")
        return None

    print(f"[PASS] {rel_path}: exists and is valid UTF-8 ({len(data)} bytes)")
    return text


def scan_privacy(label: str, text: str, errors: list[str]) -> None:
    hits = []
    for name, pattern in PRIVACY_PATTERNS:
        match = pattern.search(text)
        if match:
            hits.append(f"{name}: {match.group(0)[:24]!r}")
    if hits:
        errors.append(f"{label}: possible secret/privacy data found ({'; '.join(hits)})")
    else:
        print(f"[PASS] {label}: no secret/privacy patterns found")


def require_tokens(
    label: str,
    text: str,
    tokens: list[str],
    errors: list[str],
) -> None:
    missing = [token for token in tokens if token not in text]
    if missing:
        errors.append(f"{label}: missing content marker(s): {', '.join(repr(t) for t in missing)}")


def validate_politics(text: str, errors: list[str]) -> None:
    label = POLITICS_REL
    require_tokens(
        label,
        text,
        ["马原", "毛中特", "单选", "多选", "答案：", "解析："],
        errors,
    )
    timestamps = re.findall(r"(?m)^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]", text)
    if len(timestamps) < 4:
        errors.append(f"{label}: expected WeChat-style sender timestamps, found {len(timestamps)}")
    answers = len(re.findall(r"答案：", text))
    if answers < 3:
        errors.append(f"{label}: expected at least 3 answered questions, found {answers}")
    for option in ("A.", "B.", "C.", "D."):
        if option not in text:
            errors.append(f"{label}: missing option {option}")
    if not any(error.startswith(label) for error in errors):
        print(f"[PASS] {label}: 2 Q&A groups and 3 choice questions are present")


def validate_math(text: str, errors: list[str]) -> None:
    label = MATH_REL
    require_tokens(
        label,
        text,
        ["等价无穷小", "洛必达法则", "泰勒公式", "易混概念对照"],
        errors,
    )
    confusion_groups = len(re.findall(r"易混概念对照", text))
    if confusion_groups < 2:
        errors.append(f"{label}: expected 2 confusion-concept groups, found {confusion_groups}")
    if len(re.findall(r"口诀", text)) < 3:
        errors.append(f"{label}: expected at least 3 mnemonic passages")
    if not any(error.startswith(label) for error in errors):
        print(f"[PASS] {label}: formulas, mnemonics and 2 confusion groups are present")


def validate_it(text: str, errors: list[str]) -> None:
    label = IT_REL
    require_tokens(
        label,
        text,
        ["TCP", "UDP", "OSI", "原码", "补码", "判断题", "答案：", "解析："],
        errors,
    )
    concepts = re.findall(r"(?m)^【\d+】", text)
    if len(concepts) < 8:
        errors.append(f"{label}: expected 8 concept entries, found {len(concepts)}")
    judgments = re.findall(r"(?m)^【判断题", text)
    if len(judgments) < 2:
        errors.append(f"{label}: expected 2 true/false questions, found {len(judgments)}")
    if not any(error.startswith(label) for error in errors):
        print(f"[PASS] {label}: 8 concepts and 2 true/false questions are present")


def extract_docx_text(xml_bytes: bytes) -> str:
    root = ET.fromstring(xml_bytes)
    lines = []
    for paragraph in root.iter(WORD_NS + "p"):
        line = "".join(node.text or "" for node in paragraph.iter(WORD_NS + "t"))
        if line:
            lines.append(line)
    return "\n".join(lines)


def validate_docx(errors: list[str]) -> None:
    label = DOCX_REL
    path = ROOT / label
    if not path.is_file():
        errors.append(f"{label}: file is missing")
        return

    if path.stat().st_size == 0:
        errors.append(f"{label}: file is empty")
        return
    if not zipfile.is_zipfile(path):
        errors.append(f"{label}: not a valid ZIP container")
        return

    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        bad_part = archive.testzip()
        if bad_part is not None:
            errors.append(f"{label}: corrupt ZIP member {bad_part!r}")
            return

        missing_parts = [part for part in DOCX_REQUIRED_PARTS if part not in names]
        if missing_parts:
            errors.append(f"{label}: missing OOXML part(s): {', '.join(missing_parts)}")
            return
        if "word/vbaProject.bin" in names:
            errors.append(f"{label}: macro-enabled DOCX is not allowed")

        for part in DOCX_REQUIRED_PARTS:
            try:
                ET.fromstring(archive.read(part))
            except ET.ParseError as exc:
                errors.append(f"{label}: {part} is not well-formed XML ({exc})")
                return

        text = extract_docx_text(archive.read("word/document.xml"))

    print(
        f"[PASS] {label}: valid DOCX ZIP with parseable "
        f"{', '.join(DOCX_REQUIRED_PARTS)} ({path.stat().st_size} bytes)"
    )

    if len(re.findall(r"[\u4e00-\u9fff]", text)) < 50:
        errors.append(f"{label}: too little Chinese text was extracted")
    if len(re.findall(r"[A-Za-z]", text)) < 200:
        errors.append(f"{label}: too little English text was extracted")

    lowered = text.lower()
    collocations = [
        "be committed to",
        "make up one's mind",
        "look forward to",
        "into account",
        "be equipped with",
    ]
    missing_collocations = [item for item in collocations if item not in lowered]
    if missing_collocations:
        errors.append(
            f"{label}: missing collocation(s): {', '.join(missing_collocations)}"
        )

    if "Directions:" not in text:
        errors.append(f"{label}: missing English question directions")
    for option in ("A.", "B.", "C.", "D."):
        if text.count(option) < 2:
            errors.append(f"{label}: expected at least 2 questions with option {option}")
    if text.count("答案：") < 2 or text.count("解析：") < 2:
        errors.append(f"{label}: expected 2 answered questions with explanations")

    scan_privacy(label, text, errors)
    if not any(error.startswith(label) for error in errors):
        print(f"[PASS] {label}: 5 collocations and 2 English single-choice questions extracted")


def main() -> int:
    errors: list[str] = []

    print("Validating M5 WeChat import samples...")
    print("-" * 64)

    politics = read_text_sample(POLITICS_REL, errors)
    if politics is not None:
        scan_privacy(POLITICS_REL, politics, errors)
        validate_politics(politics, errors)

    math = read_text_sample(MATH_REL, errors)
    if math is not None:
        scan_privacy(MATH_REL, math, errors)
        validate_math(math, errors)

    it_text = read_text_sample(IT_REL, errors)
    if it_text is not None:
        scan_privacy(IT_REL, it_text, errors)
        validate_it(it_text, errors)

    validate_docx(errors)

    print("-" * 64)
    if errors:
        print("[FAIL] WeChat sample validation failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    print("[PASS] WeChat sample validation passed")
    print(f"  - text samples: {POLITICS_REL}, {MATH_REL}, {IT_REL}")
    print(f"  - docx sample: {DOCX_REL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
