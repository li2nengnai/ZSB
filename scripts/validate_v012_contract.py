#!/usr/bin/env python3
"""ZSB Studio v0.12.0 Stage C（Track B）静态契约 + 回归校验。

对应 ``docs/V012_FINAL_SPRINT_CONTRACT.md`` §2.3 的四项门禁：

1. 目标文件存在：Track A 两个 TS 引擎、验收脚本，以及
   ``data/seeds/hebei_past_papers_labeled.zsb.json``；
2. 两个 TS 引擎零 React/DOM/window 依赖，且导出契约规定的函数；
3. 年份标注题库包：总数 ≥ 80、覆盖四科、覆盖 ≥ 3 个年份、每题带合法
   ``真题:20XX`` / ``样题:20XX`` 标签与非空 ``source_label``、
   ``answer_json`` 严格符合判分格式；
4. 调用 ``scripts/validate_platform_isolation.py``，双端隔离 0 违规。

全部通过退出码 ``0``；任一失败打印具体项并返回 ``1``。

用法::

    python scripts/validate_v012_contract.py
    python scripts/validate_v012_contract.py --allow-pending-track-a

说明：脚本只做静态文本 / JSON 结构分析，不依赖 TypeScript 编译器或后端
运行时；TS 源码采用「剥离注释后匹配字符串与括号」的轻量策略，字符串内容
保留，若在字符串中写到 ``document`` 等词会被判违规。
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

# Windows 控制台默认 GBK，统一用 UTF-8 输出，避免中文违规信息变乱码。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

GRADER_REL = "frontend/src/lib/aiSubjectiveGrader.ts"
INDEX_REL = "frontend/src/lib/pastPaperIndex.ts"
VERIFY_REL = "scripts/verify_v012_engines.mjs"
SEED_REL = "data/seeds/hebei_past_papers_labeled.zsb.json"
ISOLATION_REL = "scripts/validate_platform_isolation.py"

# Track A（Codex）负责的文件：未合流时可用 --allow-pending-track-a 降级为警告。
TRACK_A_FILES = frozenset({GRADER_REL, INDEX_REL, VERIFY_REL})

REQUIRED_EXPORTS: dict[str, tuple[str, ...]] = {
    GRADER_REL: ("buildSubjectiveGradePrompt", "parseSubjectiveGradeResponse", "gradeSubjectiveAnswer"),
    INDEX_REL: (
        "extractQuestionYear",
        "classifyQuestionOrigin",
        "groupQuestionsByYear",
        "filterQuestionsByYearAndOrigin",
        "parseRawPastPaperText",
    ),
}

FORBIDDEN_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"""\bfrom\s+["']react(?:-dom)?(?:/[^"']*)?["']"""), "React 依赖"),
    (re.compile(r"""\brequire\(\s*["']react(?:-dom)?["']\s*\)"""), "React 依赖"),
    (re.compile(r"\bwindow\b"), "window 引用"),
    (re.compile(r"\bdocument\b"), "document 引用"),
    (
        re.compile(
            r"\b(?:HTMLElement|HTMLCanvasElement|localStorage|"
            r"sessionStorage|navigator|requestAnimationFrame|matchMedia)\b"
        ),
        "DOM / 浏览器全局引用",
    ),
)

EXPECTED_SUBJECTS = frozenset({"politics", "english", "math1", "it_intro"})
VALID_Q_TYPES = frozenset({"single", "multiple", "judge", "fill", "essay", "calc"})
CHOICE_QTYPES = frozenset({"single", "multiple"})
SUBJECTIVE_QTYPES = frozenset({"essay", "calc"})
MIN_QUESTIONS = 80
MIN_QUESTIONS_PER_SUBJECT = 20
MIN_SUBJECTIVE_PER_SUBJECT = 2
MIN_YEARS = 3
YEAR_MIN, YEAR_MAX = 2015, 2030
SOURCE_ORIGIN_TAGS = frozenset({"回忆整理版", "考试说明样题"})
YEAR_TAG_RE = re.compile(r"^(真题|样题):(\d{4})$")
MOJIBAKE_MARKERS = ("\ufffd", "锟斤拷", "烫烫烫")


@dataclass
class Outcome:
    """单项门禁的校验结果。"""

    number: int
    title: str
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    summary: str = ""
    skipped: bool = False

    @property
    def ok(self) -> bool:
        return not self.errors


# ---------------------------------------------------------------- TS 静态分析


def _line_of(text: str, index: int) -> int:
    return text.count("\n", 0, index) + 1


def _skip_string(text: str, start: int) -> int:
    """返回从 ``start`` 处引号开始的字符串结束后的下标（容错未闭合）。"""
    quote = text[start]
    i = start + 1
    total = len(text)
    while i < total:
        char = text[i]
        if char == "\\":
            i += 2
            continue
        if char == quote:
            return i + 1
        i += 1
    return total


def strip_comments(text: str) -> str:
    """剥离 ``//`` 与 ``/* */`` 注释，保留字符串内容与原有行号。"""
    out: list[str] = []
    i = 0
    total = len(text)
    while i < total:
        char = text[i]
        nxt = text[i + 1] if i + 1 < total else ""
        if char == "/" and nxt == "/":
            end = text.find("\n", i)
            end = total if end == -1 else end
            out.append(" " * (end - i))
            i = end
            continue
        if char == "/" and nxt == "*":
            end = text.find("*/", i + 2)
            end = total if end == -1 else end + 2
            out.append("".join("\n" if c == "\n" else " " for c in text[i:end]))
            i = end
            continue
        if char in "\"'`":
            end = _skip_string(text, i)
            out.append(text[i:end])
            i = end
            continue
        out.append(char)
        i += 1
    return "".join(out)


def has_export(text: str, name: str) -> bool:
    """检测 ``export function/const/... name`` 或 ``export { name }``。"""
    declaration = re.compile(
        rf"\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+{re.escape(name)}\b"
    )
    re_export = re.compile(rf"\bexport\s*\{{[^}}]*\b{re.escape(name)}\b[^}}]*\}}")
    return bool(declaration.search(text) or re_export.search(text))


def check_engine_file(relative: str, text: str) -> list[str]:
    errors: list[str] = []
    cleaned = strip_comments(text)
    for pattern, label in FORBIDDEN_PATTERNS:
        for match in pattern.finditer(cleaned):
            errors.append(
                f"{relative}: {label} 第 {_line_of(cleaned, match.start())} 行 `{match.group(0)}`"
            )
    for name in REQUIRED_EXPORTS[relative]:
        if not has_export(cleaned, name):
            errors.append(f"{relative}: 缺少契约要求的导出 `{name}`")
    return errors


# ---------------------------------------------------------------- 题库包校验


def _is_non_empty_str(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _check_latex(label: str, text: str) -> str | None:
    """轻量检查：``$...$`` 成对出现（美分数为偶数）。"""
    if text.count("$") % 2 != 0:
        return f"{label}: LaTeX 公式 `$` 未成对出现"
    return None


def _check_mojibake(label: str, text: str) -> str | None:
    for marker in MOJIBAKE_MARKERS:
        if marker in text:
            return f"{label}: 疑似乱码/替换字符 {marker!r}"
    return None


def check_answer(question: dict, options: object) -> list[str]:
    """按系统判分格式校验 ``answer_json``；返回错误列表。"""
    uid = question.get("uid", "<no-uid>")
    q_type = question.get("q_type")
    answer = question.get("answer_json")
    if not isinstance(answer, dict):
        return [f"{uid}: answer_json 不是对象"]

    errors: list[str] = []
    correct = answer.get("correct")

    if q_type == "single":
        if not _is_non_empty_str(correct):
            errors.append(f"{uid}: single 题 answer_json.correct 必须是非空字符串")
        elif isinstance(options, dict) and correct not in options:
            errors.append(f"{uid}: single 题答案 {correct!r} 不在选项 {sorted(options)} 中")
    elif q_type == "multiple":
        if (
            not isinstance(correct, list)
            or not correct
            or not all(_is_non_empty_str(item) for item in correct)
            or len(set(correct)) != len(correct)
        ):
            errors.append(f"{uid}: multiple 题 answer_json.correct 必须是非空且不重复的选项数组")
        elif isinstance(options, dict):
            unknown = sorted(set(correct) - set(options))
            if unknown:
                errors.append(f"{uid}: multiple 题答案含未知选项 {unknown}")
    elif q_type == "judge":
        if type(correct) is not bool:
            errors.append(f"{uid}: judge 题 answer_json.correct 必须是布尔值")
    elif q_type == "fill":
        blanks = answer.get("blanks")
        if not isinstance(blanks, list) or not blanks:
            errors.append(f"{uid}: fill 题 answer_json.blanks 必须是非空数组")
        else:
            for index, blank in enumerate(blanks):
                acceptable = blank.get("acceptable") if isinstance(blank, dict) else None
                if (
                    not isinstance(acceptable, list)
                    or not acceptable
                    or not all(_is_non_empty_str(value) for value in acceptable)
                ):
                    errors.append(f"{uid}: fill 第 {index + 1} 空 acceptable 必须是非空字符串数组")
                if isinstance(blank, dict) and type(blank.get("case_sensitive", False)) is not bool:
                    errors.append(f"{uid}: fill 第 {index + 1} 空 case_sensitive 必须是布尔值")
    elif q_type in SUBJECTIVE_QTYPES:
        reference = answer.get("reference_md")
        if not _is_non_empty_str(reference):
            errors.append(f"{uid}: {q_type} 题 answer_json.reference_md 必须是非空字符串")
        else:
            issue = _check_latex(f"{uid}.reference_md", reference)
            if issue:
                errors.append(issue)
    return errors


def check_seed_package(raw: object) -> Outcome:
    outcome = Outcome(3, "年份标注题库包结构")

    if not isinstance(raw, dict):
        outcome.errors.append("顶层结构不是 JSON 对象")
        return outcome

    if raw.get("schema_version") != "1.0":
        outcome.errors.append(f"schema_version 必须为 \"1.0\"，实际为 {raw.get('schema_version')!r}")
    if not _is_non_empty_str(raw.get("package_name")):
        outcome.errors.append("package_name 必须是非空字符串")

    questions = raw.get("questions")
    if not isinstance(questions, list) or not questions:
        outcome.errors.append("questions 必须是非空数组")
        return outcome

    total = len(questions)
    if total < MIN_QUESTIONS:
        outcome.errors.append(f"题目总数 {total} < 契约要求 {MIN_QUESTIONS}")

    subject_counts: dict[str, int] = {}
    subjective_counts: dict[str, int] = {}
    years: dict[int, int] = {}
    seen_uids: set[str] = set()

    for index, question in enumerate(questions):
        if not isinstance(question, dict):
            outcome.errors.append(f"questions[{index}] 不是对象")
            continue

        uid = question.get("uid")
        label = f"questions[{index}]"
        if not _is_non_empty_str(uid):
            outcome.errors.append(f"{label}: uid 必须是非空字符串")
            label = f"questions[{index}]({uid!r})"
        elif uid in seen_uids:
            outcome.errors.append(f"{label}: uid 重复")
        else:
            seen_uids.add(uid)

        subject = question.get("subject_code")
        if not isinstance(subject, str) or subject not in EXPECTED_SUBJECTS:
            outcome.errors.append(f"{label}: subject_code={subject!r} 不在四科范围内")
            subject = None
        else:
            subject_counts[subject] = subject_counts.get(subject, 0) + 1

        q_type = question.get("q_type")
        if q_type not in VALID_Q_TYPES:
            outcome.errors.append(f"{label}: q_type={q_type!r} 非法")
            continue
        if q_type in SUBJECTIVE_QTYPES and subject is not None:
            subjective_counts[subject] = subjective_counts.get(subject, 0) + 1

        stem = question.get("stem_md")
        if not _is_non_empty_str(stem):
            outcome.errors.append(f"{label}: stem_md 为空")
        else:
            issue = _check_mojibake(f"{label}.stem_md", stem) or _check_latex(f"{label}.stem_md", stem)
            if issue:
                outcome.errors.append(issue)

        analysis = question.get("analysis_md")
        if not _is_non_empty_str(analysis):
            outcome.errors.append(f"{label}: analysis_md 为空")
        elif "锟斤拷" in analysis:
            outcome.errors.append(f"{label}: analysis_md 疑似乱码")

        options = question.get("options_json")
        if q_type in CHOICE_QTYPES:
            if not isinstance(options, dict) or len(options) < 4:
                outcome.errors.append(f"{label}: {q_type} 题 options_json 必须是含 4 个选项的对象")
            elif sorted(options) != ["A", "B", "C", "D"]:
                outcome.errors.append(f"{label}: options_json 选项键必须为 A/B/C/D，实际 {sorted(options)}")
        elif options is not None:
            outcome.errors.append(f"{label}: 非选择题 options_json 必须为 null")

        outcome.errors.extend(check_answer(question, options))

        difficulty = question.get("difficulty")
        if type(difficulty) is not int or not 1 <= difficulty <= 5:
            outcome.errors.append(f"{label}: difficulty 必须是 1..5 的整数")

        tags = question.get("tags_json")
        if not isinstance(tags, list) or not all(isinstance(tag, str) for tag in tags):
            outcome.errors.append(f"{label}: tags_json 必须是字符串数组")
            tags = []
        parsed_years: list[int] = []
        for tag in tags:
            match = YEAR_TAG_RE.match(tag)
            if match:
                year = int(match.group(2))
                if YEAR_MIN <= year <= YEAR_MAX:
                    parsed_years.append(year)
                else:
                    outcome.errors.append(f"{label}: 年份标签 {tag!r} 超出 {YEAR_MIN}..{YEAR_MAX}")
        if not parsed_years:
            outcome.errors.append(f"{label}: tags_json 缺少合法的 真题:20XX / 样题:20XX 标签")
        if not (set(tags) & SOURCE_ORIGIN_TAGS):
            outcome.errors.append(f"{label}: tags_json 缺少来源标签（回忆整理版 / 考试说明样题）")

        source_label = question.get("source_label")
        if not _is_non_empty_str(source_label):
            outcome.errors.append(f"{label}: source_label 为空")
        else:
            if "锟斤拷" in source_label:
                outcome.errors.append(f"{label}: source_label 疑似乱码")
            for year in parsed_years:
                if str(year) not in source_label:
                    outcome.errors.append(f"{label}: source_label 未标注年份 {year}")
                    break

        for year in parsed_years:
            years[year] = years.get(year, 0) + 1

    for subject in sorted(EXPECTED_SUBJECTS):
        count = subject_counts.get(subject, 0)
        if count < MIN_QUESTIONS_PER_SUBJECT:
            outcome.errors.append(
                f"科目 {subject} 仅 {count} 题，契约要求每科至少 {MIN_QUESTIONS_PER_SUBJECT} 题"
            )
        subjective = subjective_counts.get(subject, 0)
        if subjective < MIN_SUBJECTIVE_PER_SUBJECT:
            outcome.errors.append(
                f"科目 {subject} 仅 {subjective} 道 essay/calc 主观题，"
                f"契约要求至少 {MIN_SUBJECTIVE_PER_SUBJECT} 道"
            )

    missing_subjects = sorted(EXPECTED_SUBJECTS - set(subject_counts))
    if missing_subjects:
        outcome.errors.append(f"题库缺少科目: {', '.join(missing_subjects)}")

    if len(years) < MIN_YEARS:
        outcome.errors.append(
            f"仅覆盖 {len(years)} 个年份（{sorted(years)}），契约要求至少 {MIN_YEARS} 个"
        )

    outcome.summary = (
        f"{total} 题 / {len(subject_counts)} 科 / {len(years)} 个年份"
        f"（{', '.join(str(year) for year in sorted(years))}）"
    )
    return outcome


# ---------------------------------------------------------------- 其余门禁


def check_target_files(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(1, "目标文件存在性")
    present = 0
    targets = (GRADER_REL, INDEX_REL, VERIFY_REL, SEED_REL)
    for relative in targets:
        if (root / relative).is_file():
            present += 1
            continue
        if allow_pending_track_a and relative in TRACK_A_FILES:
            outcome.warnings.append(f"{relative} 尚未合流（Track A，--allow-pending-track-a 已放行）")
            continue
        outcome.errors.append(f"缺少目标文件: {relative}")
    outcome.summary = f"{present}/{len(targets)} 个文件就绪"
    return outcome


def check_engines(root: Path) -> Outcome:
    outcome = Outcome(2, "TS 引擎纯函数边界与导出")
    checked = 0
    for relative in (GRADER_REL, INDEX_REL):
        path = root / relative
        if not path.is_file():
            outcome.warnings.append(f"{relative} 缺失，跳过内容校验")
            continue
        checked += 1
        outcome.errors.extend(
            check_engine_file(relative, path.read_text(encoding="utf-8", errors="replace"))
        )
    if checked and not outcome.errors:
        outcome.summary = f"{checked} 个引擎零 React/DOM 引用，规定函数导出齐备"
    elif not checked:
        outcome.skipped = True
    return outcome


def check_platform_isolation(root: Path) -> Outcome:
    outcome = Outcome(4, "双端隔离 0 违规")
    script = root / ISOLATION_REL
    if not script.is_file():
        outcome.errors.append(f"缺少隔离校验脚本: {ISOLATION_REL}")
        return outcome

    completed = subprocess.run(
        [sys.executable, str(script), "--repo", str(root)],
        cwd=str(root),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    output = (completed.stdout or "").strip()
    stderr = (completed.stderr or "").strip()
    if completed.returncode != 0:
        detail = "\n".join(part for part in (output, stderr) if part)[-1200:] or "（无输出）"
        outcome.errors.append(f"`{ISOLATION_REL}` 退出码 {completed.returncode}:\n{detail}")
        return outcome

    outcome.summary = output.splitlines()[-1] if output else "隔离校验通过"
    return outcome


def _print_report(outcomes: list[Outcome]) -> None:
    for outcome in outcomes:
        if outcome.skipped:
            status = "SKIP"
        else:
            status = "PASS" if outcome.ok else "FAIL"
        suffix = f" — {outcome.summary}" if outcome.summary else ""
        print(f"[{status}] {outcome.number}. {outcome.title}{suffix}")
        for warning in outcome.warnings:
            print(f"       [WARN] {warning}")
        for error in outcome.errors:
            for index, line in enumerate(error.splitlines()):
                prefix = "       - " if index == 0 else "         "
                print(f"{prefix}{line}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "静态校验 ZSB v0.12.0 Stage C 契约：Track A 纯引擎导出、年份标注题库包结构，"
            "以及双端平台隔离。"
        )
    )
    parser.add_argument(
        "--repo",
        "--root",
        dest="repo",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="仓库根目录（默认：本脚本所在仓库）",
    )
    parser.add_argument(
        "--allow-pending-track-a",
        action="store_true",
        help="Track A（aiSubjectiveGrader.ts / pastPaperIndex.ts / verify_v012_engines.mjs）"
        "尚未合流时降级为警告",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo.resolve()

    outcomes: list[Outcome] = [check_target_files(root, args.allow_pending_track_a)]
    outcomes.append(check_engines(root))

    seed_path = root / SEED_REL
    if seed_path.is_file():
        try:
            raw = json.loads(seed_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            broken = Outcome(3, "年份标注题库包结构")
            broken.errors.append(f"JSON 解析失败: {exc}")
            outcomes.append(broken)
        else:
            outcomes.append(check_seed_package(raw))
    else:
        skipped = Outcome(3, "年份标注题库包结构", skipped=True)
        skipped.warnings.append(f"{SEED_REL} 缺失，跳过内容校验")
        outcomes.append(skipped)

    outcomes.append(check_platform_isolation(root))

    _print_report(outcomes)

    failed = [outcome for outcome in outcomes if not outcome.ok]
    if failed:
        total_errors = sum(len(outcome.errors) for outcome in failed)
        print(
            f"[FAIL] v0.12 契约校验未通过：{total_errors} 项失败，"
            f"涉及门禁 {', '.join(str(outcome.number) for outcome in failed)}"
        )
        return 1

    warnings = sum(len(outcome.warnings) for outcome in outcomes)
    if warnings:
        print(f"[PASS] v0.12 契约校验通过（{warnings} 项待合流提示，无阻塞）")
    else:
        print("[PASS] v0.12 契约校验全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
