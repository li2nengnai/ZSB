#!/usr/bin/env python3
"""ZSB Studio v0.11.0 Stage C（Track B）静态契约 + 回归校验。

对应 ``docs/V011_STAGE_C_CONTRACT.md`` §3.3 的四项门禁：

1. 目标文件存在：``examRemediation.ts``、``hebeiExamBlueprint.ts``、
   ``verify_v011_stage_c.mjs``；
2. ``hebeiExamBlueprint.ts`` 四科 ``fullScore`` 之和严格等于 500
   （politics 100 / english 100 / math1 150 / it_intro 150）；
3. ``examRemediation.ts`` 不含 React / DOM / window / document 依赖，且
   导出 ``analyzeExamReport``、``summarizeExamHistory``、
   ``buildRemediationFlashcardDrafts``；
4. 调用 ``scripts/validate_platform_isolation.py``，双端隔离 0 违规。

全部通过退出码 ``0``；任一失败打印具体项并返回 ``1``。

说明：脚本只做静态文本分析（不依赖 TypeScript 编译器），因此对 TS 源码
采用「先剥离注释、再按字符串/括号配对解析字面量」的轻量策略；字符串
内容会被保留，若 Track A 在字符串里写到 ``document`` 等词会被判违规，
届时应改为真正引用 DOM，而不是绕开校验。

用法::

    python scripts/validate_stage_c_contract.py
    python scripts/validate_stage_c_contract.py --allow-pending-track-a
"""

from __future__ import annotations

import argparse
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

BLUEPRINT_REL = "frontend/src/lib/hebeiExamBlueprint.ts"
REMEDIATION_REL = "frontend/src/lib/examRemediation.ts"
VERIFY_REL = "scripts/verify_v011_stage_c.mjs"
ISOLATION_REL = "scripts/validate_platform_isolation.py"

# Track A（Codex）负责的文件：未合流时可用 --allow-pending-track-a 降级为警告。
TRACK_A_FILES = frozenset({REMEDIATION_REL, VERIFY_REL})

EXPECTED_SUBJECT_SCORES: dict[str, int] = {
    "politics": 100,
    "english": 100,
    "math1": 150,
    "it_intro": 150,
}
HEBEI_TOTAL_SCORE = 500

EXPECTED_BENCHMARKS: dict[str, int] = {
    "provincial": 240,
    "public_safe": 340,
    "public_target": 390,
}
MIN_PRESET_COUNT = 4

REQUIRED_BLUEPRINT_EXPORTS = (
    "HEBEI_TOTAL_SCORE",
    "HEBEI_ZSB_BLUEPRINT",
    "MOCK_EXAM_PRESETS",
    "HEBEI_SCORE_BENCHMARKS",
    "getBlueprintSubject",
    "getBenchmarkStatus",
)
REQUIRED_REMEDIATION_EXPORTS = (
    "analyzeExamReport",
    "summarizeExamHistory",
    "buildRemediationFlashcardDrafts",
)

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


def _match_bracket(text: str, start: int) -> int:
    """返回与 ``text[start]`` 处 ``[`` / ``{`` 配对的闭合下标，失败返回 -1。"""
    pairs = {"[": "]", "{": "}"}
    open_ch = text[start]
    close_ch = pairs[open_ch]
    depth = 0
    i = start
    total = len(text)
    while i < total:
        char = text[i]
        if char in "\"'`":
            i = _skip_string(text, i)
            continue
        if char == open_ch:
            depth += 1
        elif char == close_ch:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def extract_array_literal(text: str, name: str) -> tuple[str | None, str | None]:
    """取出 ``name`` 声明右侧的数组字面量源码；返回 (源码, 错误信息)。"""
    pattern = re.compile(rf"\b{re.escape(name)}\b[\s\S]{{0,240}}?=\s*\[")
    match = pattern.search(text)
    if match is None:
        return None, f"未找到 `{name}` 的 `= [` 数组字面量声明"
    start = match.end() - 1
    end = _match_bracket(text, start)
    if end == -1:
        return None, f"`{name}` 数组字面量括号不配对"
    return text[start : end + 1], None


def split_top_level_objects(array_src: str) -> list[str]:
    """把数组源码（含外层 ``[]``）拆成顶层对象字面量列表。"""
    objects: list[str] = []
    i = 1  # 跳过外层 '['
    depth = 0  # 顶层 [] / () 的嵌套深度
    total = len(array_src)
    while i < total:
        char = array_src[i]
        if char in "\"'`":
            i = _skip_string(array_src, i)
            continue
        if depth == 0 and char == "{":
            end = _match_bracket(array_src, i)
            if end == -1:
                break
            objects.append(array_src[i : end + 1])
            i = end + 1
            continue
        if char in "[(":
            depth += 1
        elif char in "])":
            depth -= 1
        i += 1
    return objects


def _extract_field(obj_src: str, field_name: str, quoted: bool) -> str | None:
    if quoted:
        match = re.search(rf"\b{field_name}\s*:\s*[\"']([^\"']+)[\"']", obj_src)
    else:
        match = re.search(rf"\b{field_name}\s*:\s*(-?\d+(?:\.\d+)?)", obj_src)
    return match.group(1) if match else None


def has_export(text: str, name: str) -> bool:
    """检测 ``export function/const/let/var/class name`` 或 ``export { name }``。"""
    declaration = re.compile(
        rf"\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+{re.escape(name)}\b"
    )
    re_export = re.compile(rf"\bexport\s*\{{[^}}]*\b{re.escape(name)}\b[^}}]*\}}")
    return bool(declaration.search(text) or re_export.search(text))


def check_target_files(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(1, "目标文件存在性")
    present = 0
    for relative in (REMEDIATION_REL, BLUEPRINT_REL, VERIFY_REL):
        if (root / relative).is_file():
            present += 1
            continue
        if allow_pending_track_a and relative in TRACK_A_FILES:
            outcome.warnings.append(f"{relative} 尚未合流（Track A，--allow-pending-track-a 已放行）")
            continue
        outcome.errors.append(f"缺少目标文件: {relative}")
    outcome.summary = f"{present}/{len((REMEDIATION_REL, BLUEPRINT_REL, VERIFY_REL))} 个文件就绪"
    return outcome


def check_blueprint_totals(text: str) -> Outcome:
    outcome = Outcome(2, "河北 500 分蓝图总分与基准线")

    total_match = re.search(r"\bHEBEI_TOTAL_SCORE\s*=\s*(-?\d+(?:\.\d+)?)", text)
    if total_match is None:
        outcome.errors.append("未找到 `HEBEI_TOTAL_SCORE` 常量声明")
    elif float(total_match.group(1)) != HEBEI_TOTAL_SCORE:
        outcome.errors.append(
            f"`HEBEI_TOTAL_SCORE` = {total_match.group(1)}，契约要求 {HEBEI_TOTAL_SCORE}"
        )

    missing_exports = [name for name in REQUIRED_BLUEPRINT_EXPORTS if not has_export(text, name)]
    for name in missing_exports:
        outcome.errors.append(f"缺少契约要求的导出: {name}")

    array_src, parse_error = extract_array_literal(text, "HEBEI_ZSB_BLUEPRINT")
    if parse_error is not None:
        outcome.errors.append(parse_error)
        return outcome

    objects = split_top_level_objects(array_src)
    scores: dict[str, float] = {}
    for obj in objects:
        code = _extract_field(obj, "code", quoted=True)
        raw_score = _extract_field(obj, "fullScore", quoted=False)
        if code is None or raw_score is None:
            snippet = obj.replace("\n", " ")[:60]
            outcome.errors.append(f"无法解析蓝图科目条目（需要 code 与 fullScore）: {snippet}…")
            continue
        if code in scores:
            outcome.errors.append(f"蓝图科目代码重复: {code}")
            continue
        scores[code] = float(raw_score)

    for expected_code, expected_score in EXPECTED_SUBJECT_SCORES.items():
        if expected_code not in scores:
            outcome.errors.append(f"蓝图缺少科目: {expected_code}（应为 {expected_score} 分）")
        elif scores[expected_code] != expected_score:
            outcome.errors.append(
                f"科目 {expected_code} fullScore = {scores[expected_code]:g}，契约要求 {expected_score}"
            )

    unexpected = sorted(set(scores) - set(EXPECTED_SUBJECT_SCORES))
    if unexpected:
        outcome.errors.append(f"蓝图出现契约外科目: {', '.join(unexpected)}")

    total = sum(scores.values())
    if len(objects) != len(EXPECTED_SUBJECT_SCORES):
        outcome.errors.append(
            f"蓝图科目数量 = {len(objects)}，契约要求 {len(EXPECTED_SUBJECT_SCORES)} 科"
        )
    if total != HEBEI_TOTAL_SCORE:
        outcome.errors.append(f"四科 fullScore 之和 = {total:g}，契约要求严格等于 {HEBEI_TOTAL_SCORE}")

    presets_src, preset_error = extract_array_literal(text, "MOCK_EXAM_PRESETS")
    if preset_error is not None:
        outcome.errors.append(preset_error)
    else:
        preset_count = len(split_top_level_objects(presets_src))
        if preset_count < MIN_PRESET_COUNT:
            outcome.errors.append(
                f"`MOCK_EXAM_PRESETS` 仅 {preset_count} 套预设，契约要求至少 {MIN_PRESET_COUNT} 套"
            )

    benchmarks_src, benchmark_error = extract_array_literal(text, "HEBEI_SCORE_BENCHMARKS")
    if benchmark_error is not None:
        outcome.errors.append(benchmark_error)
    else:
        found: dict[str, float] = {}
        for obj in split_top_level_objects(benchmarks_src):
            benchmark_id = _extract_field(obj, "id", quoted=True)
            raw_score = _extract_field(obj, "score", quoted=False)
            if benchmark_id is None or raw_score is None:
                outcome.errors.append("`HEBEI_SCORE_BENCHMARKS` 存在无法解析的条目（需要 id 与 score）")
                continue
            found[benchmark_id] = float(raw_score)
        for benchmark_id, expected_score in EXPECTED_BENCHMARKS.items():
            if benchmark_id not in found:
                outcome.errors.append(f"分数线基准缺少 {benchmark_id}（应为 {expected_score} 分）")
            elif found[benchmark_id] != expected_score:
                outcome.errors.append(
                    f"分数线 {benchmark_id} = {found[benchmark_id]:g}，契约要求 {expected_score}"
                )

    outcome.summary = f"四科合计 {total:g} 分 / {len(objects)} 科"
    return outcome


def check_remediation_purity(text: str) -> Outcome:
    outcome = Outcome(3, "examRemediation 纯函数边界与导出")
    cleaned = strip_comments(text)

    for pattern, label in FORBIDDEN_PATTERNS:
        for match in pattern.finditer(cleaned):
            outcome.errors.append(
                f"{label}: 第 {_line_of(cleaned, match.start())} 行 `{match.group(0)}`"
            )

    for name in REQUIRED_REMEDIATION_EXPORTS:
        if not has_export(cleaned, name):
            outcome.errors.append(f"缺少核心函数导出: {name}")

    outcome.summary = "零 React/DOM 引用，3 个核心函数就绪"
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
        detail = "\n".join(
            part for part in (output, stderr) if part
        )[-1200:] or "（无输出）"
        outcome.errors.append(
            f"`{ISOLATION_REL}` 退出码 {completed.returncode}:\n{detail}"
        )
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
            "静态校验 ZSB v0.11.0 Stage C 契约：Track B 的 500 分蓝图、Track A 的纯函数"
            "引擎导出，以及双端平台隔离。"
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
        help="Track A（examRemediation.ts / verify_v011_stage_c.mjs）尚未合流时降级为警告",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo.resolve()

    outcomes: list[Outcome] = [check_target_files(root, args.allow_pending_track_a)]

    blueprint_path = root / BLUEPRINT_REL
    if blueprint_path.is_file():
        blueprint_text = blueprint_path.read_text(encoding="utf-8", errors="replace")
        outcomes.append(check_blueprint_totals(strip_comments(blueprint_text)))
    else:
        skipped = Outcome(2, "河北 500 分蓝图总分与基准线", skipped=True)
        skipped.warnings.append(f"{BLUEPRINT_REL} 缺失，跳过内容校验")
        outcomes.append(skipped)

    remediation_path = root / REMEDIATION_REL
    if remediation_path.is_file():
        outcomes.append(
            check_remediation_purity(
                remediation_path.read_text(encoding="utf-8", errors="replace")
            )
        )
    else:
        skipped = Outcome(3, "examRemediation 纯函数边界与导出", skipped=True)
        skipped.warnings.append(f"{REMEDIATION_REL} 缺失，跳过内容校验")
        outcomes.append(skipped)

    outcomes.append(check_platform_isolation(root))

    _print_report(outcomes)

    failed = [outcome for outcome in outcomes if not outcome.ok]
    if failed:
        total_errors = sum(len(outcome.errors) for outcome in failed)
        print(
            f"[FAIL] Stage C 契约校验未通过：{total_errors} 项失败，"
            f"涉及门禁 {', '.join(str(outcome.number) for outcome in failed)}"
        )
        return 1

    warnings = sum(len(outcome.warnings) for outcome in outcomes)
    if warnings:
        print(f"[PASS] Stage C 契约校验通过（{warnings} 项待合流提示，无阻塞）")
    else:
        print("[PASS] Stage C 契约校验全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
