#!/usr/bin/env python3
"""Validate ZSB Stage B ``.zsb.json`` share bundles.

The validator checks one or more bundles against the Stage B contract and the
row shapes consumed by :mod:`scripts.import_zsb_json_to_sqlite`:

* required top-level and per-row fields, with ``notes``/``knowledge_notes`` and
  ``content_md``/``raw_text_md`` alias support for older bundles;
* zero private-use / replacement garbage characters (``[\\ue000-\\uf8ff\\ufffd]``);
* choice answers that strictly hit an ``options_json`` key (``multiple`` needs at
  least two), and type-appropriate answer payloads for ``judge``/``fill``/``calc``;
* LaTeX safety: ``$`` paired, no ``\\(`` or ``\\[`` delimiters, inline code spans
  and Excel-style cell references (``$A$1``, ``A$1``, ``$A1``) excluded from the
  dollar-balance check because there ``$`` is not a math delimiter;
* zero duplicate ``uid`` and zero duplicate stem / card front inside the bundle;
* a per-subject summary table, and an optional ``--db`` duplicate-rate report
  against the live SQLite database.

Only the standard library is used. Exit codes: ``0`` all clear, ``1`` contract
violations, ``2`` unusable arguments or unreadable input.

Usage::

    python scripts/validate_stage_b_bundle.py data/seeds/it_intro_stage_b_boost.zsb.json
    python scripts/validate_stage_b_bundle.py a.zsb.json b.zsb.json --db data/zsb.db
"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path

SCHEMA_VERSION = "1.0"
JUNK_CHARS = re.compile("[\ue000-\uf8ff\ufffd]")
CODE_SPAN = re.compile(r"`[^`]*`")
EXCEL_REF = re.compile(r"\$?[A-Za-z]{1,3}\$?\d+")
QUESTION_TYPES = {"single", "multiple", "judge", "fill", "calc", "essay"}
CHOICE_TYPES = {"single", "multiple", "judge"}
NOTE_CONTAINERS = ("knowledge_notes", "notes")
CARD_TYPES = {"qa", "cloze"}
TOP_LEVEL_REQUIRED = ("schema_version",)
CARD_FIELDS = ("uid", "subject_code", "card_type", "front_md", "back_md")
QUESTION_FIELDS = ("uid", "subject_code", "q_type", "stem_md", "answer_json")


# --------------------------------------------------------------------- helpers
def normalize(text: str) -> str:
    """Mirror the importer's business-key normalization (NFKC + strip noise)."""
    cleaned = JUNK_CHARS.sub("", text or "")
    cleaned = unicodedata.normalize("NFKC", cleaned).lower()
    return re.sub(r"[\s\u3000.,;:!?()\[\]{}<>\"'`~!@#$%^&*_+=|\\/—-]+", "", cleaned)


def latex_body(text: str) -> str:
    """Remove inline code and Excel cell references before counting ``$``."""
    return EXCEL_REF.sub("", CODE_SPAN.sub("", text or ""))


def iter_strings(value):
    """Yield every string nested inside a JSON value."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield str(key)
            yield from iter_strings(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from iter_strings(item)


def as_list(value) -> list:
    return value if isinstance(value, list) else []


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


# ---------------------------------------------------------------------- issues
@dataclass
class Report:
    bundle: Path
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    stats: "OrderedDict[str, dict]" = field(default_factory=lambda: OrderedDict())
    db_overlap: dict[str, dict] = field(default_factory=dict)

    def error(self, message: str) -> None:
        if len(self.errors) < 200:
            self.errors.append(message)

    def warn(self, message: str) -> None:
        if len(self.warnings) < 200:
            self.warnings.append(message)


def check_text(report: Report, where: str, text, *, latex: bool = True) -> None:
    if text is None:
        return
    if not isinstance(text, str):
        report.error(f"{where}: 期望字符串，实际为 {type(text).__name__}")
        return
    if JUNK_CHARS.search(text):
        report.error(f"{where}: 含乱码字符（私用区或替换符）")
    if latex:
        if "\\(" in text or "\\[" in text:
            report.error(f"{where}: 使用了 \\( 或 \\[ 作为公式定界符，应改为 $...$")
        body = latex_body(text)
        if body.count("$") % 2:
            report.error(f"{where}: LaTeX $ 未成对闭合")


def require_fields(report: Report, where: str, row: dict, fields: tuple[str, ...]) -> None:
    for name in fields:
        if name not in row or row[name] in (None, ""):
            report.error(f"{where}: 缺少必填字段 {name!r}")


# ------------------------------------------------------------------- validation
def validate_notes(report: Report, rows: list, subject_stats) -> list[str]:
    seen_titles: dict[str, str] = {}
    checked_uids = []
    for index, row in enumerate(rows):
        where = f"knowledge_notes[{index}]"
        if not isinstance(row, dict):
            report.error(f"{where}: 不是对象")
            continue
        require_fields(report, where, row, ("uid", "subject_code", "title"))
        uid = str(row.get("uid", ""))
        where = f"note {uid or index}"
        subject = str(row.get("subject_code", ""))
        body = row.get("raw_text_md", row.get("content_md"))
        if not body:
            report.error(f"{where}: 缺少正文 raw_text_md / content_md")
        for name in ("uid", "subject_code", "title", "raw_text_md", "content_md", "source_ref"):
            check_text(report, f"{where}.{name}", row.get(name))
        for tag in iter_strings(row.get("tags")):
            check_text(report, f"{where}.tags", tag, latex=False)
        title_key = normalize(str(row.get("title", "")))
        if title_key:
            if title_key in seen_titles:
                report.error(f"{where}: 标题与 {seen_titles[title_key]} 重复")
            seen_titles.setdefault(title_key, uid or where)
        stat = subject_stats.setdefault(subject, {"notes": 0, "questions": 0, "cards": 0, "single": 0,
                                                  "multiple": 0, "judge": 0, "fill": 0, "calc": 0,
                                                  "essay": 0, "qa": 0, "cloze": 0})
        stat["notes"] += 1
        if uid:
            checked_uids.append(uid)
    return checked_uids


def validate_question_answer(report: Report, where: str, q_type: str, options: dict, answer: dict) -> None:
    correct = answer.get("correct")
    if q_type == "single":
        if not options:
            report.error(f"{where}: single 题缺少 options_json")
            return
        if not isinstance(correct, str) or correct not in options:
            report.error(f"{where}: single 答案 {correct!r} 不在选项键 {sorted(options)} 中")
    elif q_type == "multiple":
        if not options:
            report.error(f"{where}: multiple 题缺少 options_json")
            return
        if not isinstance(correct, list) or len(correct) < 2:
            report.error(f"{where}: multiple 答案必须是至少含 2 项的数组，实际为 {correct!r}")
            return
        missing = [key for key in correct if key not in options]
        if missing:
            report.error(f"{where}: multiple 答案 {missing} 不在选项键 {sorted(options)} 中")
    elif q_type == "judge":
        if options:
            if set(options) != {"A", "B"}:
                report.error(f"{where}: judge 选项应为 {{'A': '正确', 'B': '错误'}} 或空对象")
        if isinstance(correct, bool):
            return
        if not isinstance(correct, str) or (options and correct not in options) or correct not in {"A", "B", "T", "F", "true", "false"}:
            report.error(f"{where}: judge 答案应为 'A'/'B' 或布尔值，实际为 {correct!r}")
    else:  # fill / calc / essay
        if options:
            report.error(f"{where}: {q_type} 题的 options_json 必须为空")
        if isinstance(correct, str):
            if not correct.strip():
                report.error(f"{where}: {q_type} 答案为空")
        elif isinstance(correct, list):
            if not correct or not all(isinstance(item, str) and item.strip() for item in correct):
                report.error(f"{where}: {q_type} 答案数组必须为非空字符串数组")
        else:
            report.error(f"{where}: {q_type} 答案应为字符串或字符串数组，实际为 {type(correct).__name__}")


def validate_questions(report: Report, rows: list, subject_stats) -> list[str]:
    seen_stems: dict[str, str] = {}
    checked_uids = []
    for index, row in enumerate(rows):
        where = f"questions[{index}]"
        if not isinstance(row, dict):
            report.error(f"{where}: 不是对象")
            continue
        require_fields(report, where, row, QUESTION_FIELDS)
        uid = str(row.get("uid", ""))
        where = f"question {uid or index}"
        subject = str(row.get("subject_code", ""))
        q_type = str(row.get("q_type", "")).lower()
        if q_type not in QUESTION_TYPES:
            report.error(f"{where}: 未知题型 {q_type!r}")
            q_type = "single"
        options = as_dict(row.get("options_json"))
        answer = as_dict(row.get("answer_json"))
        if not answer:
            report.error(f"{where}: answer_json 为空或不是对象")
        for name in ("uid", "subject_code", "stem_md", "analysis_md", "source_ref"):
            check_text(report, f"{where}.{name}", row.get(name))
        for key, value in options.items():
            check_text(report, f"{where}.options_json[{key}]", value)
        for value in iter_strings(answer):
            check_text(report, f"{where}.answer_json", value)
        validate_question_answer(report, where, q_type, options, answer)
        stem_key = normalize(str(row.get("stem_md", "")))
        if stem_key:
            if stem_key in seen_stems:
                report.error(f"{where}: 题干与 {seen_stems[stem_key]} 重复")
            seen_stems.setdefault(stem_key, uid or where)
        stat = subject_stats.setdefault(subject, {"notes": 0, "questions": 0, "cards": 0, "single": 0,
                                                  "multiple": 0, "judge": 0, "fill": 0, "calc": 0,
                                                  "essay": 0, "qa": 0, "cloze": 0})
        stat["questions"] += 1
        if q_type in stat:
            stat[q_type] += 1
        if uid:
            checked_uids.append(uid)
    return checked_uids


def validate_cards(report: Report, rows: list, subject_stats) -> list[str]:
    seen_fronts: dict[str, str] = {}
    checked_uids = []
    for index, row in enumerate(rows):
        where = f"flashcards[{index}]"
        if not isinstance(row, dict):
            report.error(f"{where}: 不是对象")
            continue
        require_fields(report, where, row, CARD_FIELDS)
        uid = str(row.get("uid", ""))
        where = f"card {uid or index}"
        subject = str(row.get("subject_code", ""))
        card_type = str(row.get("card_type", "")).lower()
        if card_type not in CARD_TYPES:
            report.warn(f"{where}: card_type {card_type!r} 不属于 Stage B 契约的 qa/cloze")
        if card_type == "cloze" and "{{c" not in str(row.get("front_md", "")):
            report.warn(f"{where}: cloze 卡正面未找到 {{{{c1::...}}}} 挖空标记")
        for name in ("uid", "subject_code", "front_md", "back_md", "mnemonic_hint", "source_ref"):
            check_text(report, f"{where}.{name}", row.get(name))
        back = str(row.get("back_md", ""))
        if not back.strip():
            report.error(f"{where}: back_md 为空")
        front_key = normalize(str(row.get("front_md", "")))
        if front_key:
            if front_key in seen_fronts:
                report.error(f"{where}: 卡面与 {seen_fronts[front_key]} 重复")
            seen_fronts.setdefault(front_key, uid or where)
        stat = subject_stats.setdefault(subject, {"notes": 0, "questions": 0, "cards": 0, "single": 0,
                                                  "multiple": 0, "judge": 0, "fill": 0, "calc": 0,
                                                  "essay": 0, "qa": 0, "cloze": 0})
        stat["cards"] += 1
        if card_type in stat:
            stat[card_type] += 1
        if uid:
            checked_uids.append(uid)
    return checked_uids


def validate_bundle(path: Path) -> Report:
    report = Report(bundle=path)
    if not path.exists():
        report.error(f"找不到共享包：{path}")
        return report
    try:
        bundle = json.loads(path.read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        report.error(f"不是合法的 UTF-8 JSON：{error}")
        return report
    if not isinstance(bundle, dict):
        report.error("顶层结构必须是 JSON 对象")
        return report

    for key in TOP_LEVEL_REQUIRED:
        if not bundle.get(key):
            report.error(f"顶层缺少必填字段 {key!r}")
    if bundle.get("schema_version") and bundle["schema_version"] != SCHEMA_VERSION:
        report.warn(f"schema_version 为 {bundle['schema_version']!r}，当前契约为 {SCHEMA_VERSION!r}")
    if not any(bundle.get(name) for name in NOTE_CONTAINERS):
        report.error("缺少非空的笔记容器：knowledge_notes 或 notes")
    for key in ("questions", "flashcards"):
        if key not in bundle:
            report.error(f"顶层缺少 {key!r} 容器")
        elif not isinstance(bundle[key], list):
            report.error(f"顶层 {key!r} 必须是数组")

    for name in ("package_name", "generated_at", "source_origin", "license"):
        value = bundle.get(name)
        if value is None:
            report.warn(f"顶层缺少推荐字段 {name!r}（旧版包可能写在 meta 里）")
        else:
            check_text(report, f"bundle.{name}", value, latex=False)

    note_rows = next((bundle.get(name) for name in NOTE_CONTAINERS if isinstance(bundle.get(name), list)), [])
    question_rows = as_list(bundle.get("questions"))
    card_rows = as_list(bundle.get("flashcards"))

    uids: list[str] = []
    uids += validate_notes(report, note_rows, report.stats)
    uids += validate_questions(report, question_rows, report.stats)
    uids += validate_cards(report, card_rows, report.stats)

    duplicates = sorted({uid for uid in uids if uids.count(uid) > 1})
    if duplicates:
        report.error(f"包内存在重复 uid：{', '.join(duplicates[:20])}"
                     f"{' ……' if len(duplicates) > 20 else ''}")

    counts = {"notes": len(note_rows), "questions": len(question_rows), "cards": len(card_rows)}
    for name, actual in counts.items():
        if actual == 0:
            report.error(f"{name} 为空，Stage B 包至少需要一类内容非空")
    return report


# -------------------------------------------------------------------- db report
RATIO_NOTE = "重复率 = 与现有库 uid 或业务键（标题/题干/卡面归一化）重合的条数 / 包内条数"


def db_overlap(db_path: Path) -> dict[str, dict]:
    overlap: dict[str, dict] = {}
    try:
        connection = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    except sqlite3.Error as error:
        return {"error": {"message": str(error)}}
    try:
        tables = {
            "knowledge_notes": ("title", "raw_text_md"),
            "questions": ("stem_md", "stem_md"),
            "flashcards": ("front_md", "back_md"),
        }
        for table, (title_col, body_col) in tables.items():
            rows = connection.execute(
                f"SELECT uid, {title_col}, {body_col} FROM {table}").fetchall()
            overlap[table] = {
                "uids": {str(row[0]) for row in rows},
                "keys": {(normalize(str(row[1] or "")), normalize(str(row[2] or ""))[:120]) for row in rows},
            }
        return overlap
    except sqlite3.Error as error:
        return {"error": {"message": str(error)}}
    finally:
        connection.close()


def attach_db_overlap(report: Report, bundle: dict, connection_data: dict) -> None:
    if "error" in connection_data:
        report.warn(f"--db 统计失败：{connection_data['error']['message']}")
        return
    groups = {
        "knowledge_notes": next((as_list(bundle.get(name)) for name in NOTE_CONTAINERS
                                 if isinstance(bundle.get(name), list)), []),
        "questions": as_list(bundle.get("questions")),
        "flashcards": as_list(bundle.get("flashcards")),
    }
    for table, rows in groups.items():
        existing = connection_data.get(table, {})
        uids = existing.get("uids", set())
        keys = existing.get("keys", set())
        uid_hits = 0
        key_hits = 0
        for row in rows:
            if not isinstance(row, dict):
                continue
            uid_key = str(row.get("uid", ""))
            if uid_key in uids:
                uid_hits += 1
            if table == "knowledge_notes":
                key = (normalize(str(row.get("title", ""))), normalize(str(row.get("raw_text_md") or row.get("content_md") or ""))[:120])
            elif table == "questions":
                key = (normalize(str(row.get("stem_md", ""))), "")
            else:
                key = (normalize(str(row.get("front_md", ""))), normalize(str(row.get("back_md", "")))[:120])
            if key in keys:
                key_hits += 1
        total = len([row for row in rows if isinstance(row, dict)])
        report.db_overlap[table] = {
            "total": total,
            "uid_hits": uid_hits,
            "key_hits": key_hits,
            "uid_rate": (uid_hits / total * 100) if total else 0.0,
            "key_rate": (key_hits / total * 100) if total else 0.0,
        }


# ------------------------------------------------------------------------ main
def render(report: Report) -> None:
    print("=" * 74)
    print(f"共享包：{report.bundle}")
    print("=" * 74)
    if report.stats:
        header = f"{'科目':<14}{'笔记':>6}{'题目':>6}{'闪卡':>6}{'单':>5}{'多':>5}{'判':>5}{'填':>5}{'算':>5}{'述':>5}{'qa':>5}{'cloze':>7}"
        print(header)
        print("-" * 74)
        for subject, stat in report.stats.items():
            print(f"{subject or '(空)':<14}{stat['notes']:>6}{stat['questions']:>6}{stat['cards']:>6}"
                  f"{stat['single']:>5}{stat['multiple']:>5}{stat['judge']:>5}{stat['fill']:>5}"
                  f"{stat['calc']:>5}{stat['essay']:>5}{stat['qa']:>5}{stat['cloze']:>7}")
        print("-" * 74)
        total = {key: sum(stat[key] for stat in report.stats.values())
                 for key in ("notes", "questions", "cards", "single", "multiple", "judge",
                             "fill", "calc", "essay", "qa", "cloze")}
        print(f"{'合计':<14}{total['notes']:>6}{total['questions']:>6}{total['cards']:>6}"
              f"{total['single']:>5}{total['multiple']:>5}{total['judge']:>5}{total['fill']:>5}"
              f"{total['calc']:>5}{total['essay']:>5}{total['qa']:>5}{total['cloze']:>7}")
    else:
        print("（没有可统计的内容）")

    if report.db_overlap:
        print("")
        print(RATIO_NOTE)
        print(f"{'表':<20}{'包内':>6}{'uid 重合':>10}{'业务键重合':>12}{'uid 重复率':>12}{'键重复率':>12}")
        for table, item in report.db_overlap.items():
            print(f"{table:<20}{item['total']:>6}{item['uid_hits']:>10}{item['key_hits']:>12}"
                  f"{item['uid_rate']:>11.1f}%{item['key_rate']:>11.1f}%")

    for warning in report.warnings:
        print(f"[WARN] {warning}")
    for error in report.errors:
        print(f"[ERROR] {error}")
    if report.errors:
        print(f"\n结论：不合格，共 {len(report.errors)} 处违规。")
    else:
        print("\n结论：通过（0 乱码 / 0 重复 / Schema 与答案、LaTeX 校验全部通过）。")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="校验 ZSB Stage B .zsb.json 共享包。")
    parser.add_argument("bundles", nargs="+", type=Path, help="一个或多个 .zsb.json 路径")
    parser.add_argument("--db", type=Path, default=None,
                        help="可选的 zsb.db，用于统计与现有库的重复率（只读）")
    args = parser.parse_args(argv)

    if args.db is not None and not args.db.exists():
        print(f"[ERROR] 找不到数据库：{args.db}", file=sys.stderr)
        return 2

    connection_data = None
    if args.db is not None:
        connection_data = db_overlap(args.db)
        if "error" in connection_data:
            print(f"[ERROR] 数据库不可读：{connection_data['error']['message']}", file=sys.stderr)
            return 2

    reports = []
    for path in args.bundles:
        report = validate_bundle(path)
        if connection_data is not None:
            try:
                bundle = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                bundle = {}
            if isinstance(bundle, dict):
                attach_db_overlap(report, bundle, connection_data)
        reports.append(report)

    for index, report in enumerate(reports):
        if index:
            print("")
        render(report)

    failures = sum(1 for report in reports if report.errors)
    if len(reports) > 1:
        print("")
        print(f"批量结果：{len(reports) - failures} 个通过，{failures} 个不合格。")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
