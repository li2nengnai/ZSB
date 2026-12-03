#!/usr/bin/env python3
"""Platform isolation validator for the v0.10.0 Stage A update/import surfaces.

Static (no browser, no TypeScript compiler) checks for the two components Track C
owns:

* ``frontend/src/components/UpdateCheckerPanel.tsx``
  - must not keep a cross-platform tab switcher (``setActiveTab`` / ``role="tablist"``);
  - must render the desktop and iOS branches under ``iosRuntime`` conditions.

* ``frontend/src/components/WechatImportWorkbench.tsx``
  - camera capture trigger (``cameraInputRef.current?.click()``) must only render on iOS;
  - desktop-only "Ctrl+V" paste hint must not render on iOS.

The validator intentionally works on the *old* files too: current violations are
reported with ``path:line`` so Track C can drive them to zero. Exit code 0 means
all checks pass, 1 means violations were found, 2 means a target file is missing.

Only the Python standard library is used.
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path

# Windows 控制台默认 GBK，统一用 UTF-8 输出，避免中文违规信息变乱码。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

MOBILE_FLAGS = frozenset(
    {"iosRuntime", "isIosRuntime", "isIosTauriRuntime", "isIos", "isMobile", "isPhone"}
)
DESKTOP_FLAGS = frozenset({"isDesktop", "isDesktopRuntime", "desktopRuntime"})
CAMERA_FLAGS = frozenset({"showCamera", "canUseCamera", "cameraAvailable"})
ALL_FLAGS = MOBILE_FLAGS | DESKTOP_FLAGS | CAMERA_FLAGS

_FLAG_PATTERN = "|".join(sorted(ALL_FLAGS, key=len, reverse=True))
GATE_RE = re.compile(
    rf"(?P<neg>!)?\s*(?P<flag>{_FLAG_PATTERN})\s*(?:\(\))?\s*(?P<op>&&|\|\||\?(?![.?=]))"
)
TABLIST_RE = re.compile(r"""role\s*=\s*["']tablist["']""")
CTRL_V_RE = re.compile(r"Ctrl\s*[+＋]\s*V", re.IGNORECASE)
CAMERA_CLICK_RE = re.compile(r"cameraInputRef\s*\.\s*current\s*\?\.\s*click\s*\(")


@dataclass(frozen=True)
class Gate:
    """A JSX conditional expression and the line span it protects."""

    start: int  # 0-based first line
    end: int  # 0-based inclusive last line
    flag: str
    negated: bool
    op: str


def strip_source(text: str, keep_strings: bool) -> str:
    """Blank comments (and optionally string contents) while preserving line numbers."""
    out: list[str] = []
    i = 0
    total = len(text)
    while i < total:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < total else ""
        if ch == "/" and nxt == "/":
            end = text.find("\n", i)
            end = total if end == -1 else end
            out.append(" " * (end - i))
            i = end
            continue
        if ch == "/" and nxt == "*":
            end = text.find("*/", i + 2)
            end = total if end == -1 else end + 2
            segment = text[i:end]
            out.append("".join("\n" if c == "\n" else " " for c in segment))
            i = end
            continue
        if ch in "\"'`":
            quote = ch
            out.append(ch)
            i += 1
            while i < total:
                c = text[i]
                if c == "\\":
                    if keep_strings:
                        out.append(text[i : i + 2])
                    else:
                        out.append("  ")
                    i += 2
                    continue
                if c == quote:
                    out.append(c)
                    i += 1
                    break
                if keep_strings:
                    out.append(c)
                else:
                    out.append("\n" if c == "\n" else " ")
                i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _find_paren_extent(
    lines: list[str], line_no: int, from_col: int
) -> tuple[int, int, int] | None:
    """Find the first '(' at/after (line_no, from_col) and return its closing span."""
    for look in range(4):
        idx = line_no + look
        if idx >= len(lines):
            return None
        text = lines[idx]
        start_col = max(from_col, 0) if look == 0 else 0
        pos = text.find("(", start_col)
        if pos == -1:
            continue
        depth = 0
        cur = idx
        while cur < len(lines):
            t = lines[cur]
            begin = pos if cur == idx else 0
            for col in range(begin, len(t)):
                if t[col] == "(":
                    depth += 1
                elif t[col] == ")":
                    depth -= 1
                    if depth == 0:
                        return idx, cur, col
            cur += 1
        return idx, len(lines) - 1, len(lines[-1])
    return None


def _find_alt_branch(lines: list[str], end_line: int, end_col: int) -> tuple[int, int] | None:
    """Given the end of a ternary true branch, locate the ':' and the false-branch span."""
    colon_line = colon_col = -1
    for look in range(4):
        idx = end_line + look
        if idx >= len(lines):
            return None
        text = lines[idx]
        start_col = end_col + 1 if look == 0 else 0
        pos = text.find(":", start_col)
        if pos != -1:
            colon_line, colon_col = idx, pos
            break
    if colon_line == -1:
        return None
    extent = _find_paren_extent(lines, colon_line, colon_col + 1)
    if extent is None:
        return colon_line, colon_line
    return colon_line, extent[1]


def find_gates(code_lines: list[str]) -> list[Gate]:
    gates: list[Gate] = []
    for line_no, text in enumerate(code_lines):
        for match in GATE_RE.finditer(text):
            flag = match.group("flag")
            negated = bool(match.group("neg"))
            op = match.group("op")
            extent = _find_paren_extent(code_lines, line_no, match.end())
            if extent is None:
                gates.append(Gate(line_no, line_no, flag, negated, op))
                continue
            start, end, end_col = extent
            gates.append(Gate(start, end, flag, negated, op))
            if op == "?":
                alt = _find_alt_branch(code_lines, end, end_col)
                if alt is not None:
                    alt_start, alt_end = alt
                    gates.append(Gate(alt_start, alt_end, flag, not negated, ":"))
    return gates


def inline_directions(text: str) -> tuple[bool, bool]:
    """Return (ios_allowed, desktop_allowed) implied by conditionals on one line."""
    ios_allowed = desktop_allowed = False
    for match in GATE_RE.finditer(text):
        flag = match.group("flag")
        negated = bool(match.group("neg"))
        op = match.group("op")
        if flag in MOBILE_FLAGS:
            if op == "?":
                ios_allowed = desktop_allowed = True
            elif negated:
                desktop_allowed = True
            else:
                ios_allowed = True
        elif flag in DESKTOP_FLAGS:
            if op == "?":
                ios_allowed = desktop_allowed = True
            elif negated:
                ios_allowed = True
            else:
                desktop_allowed = True
        elif flag in CAMERA_FLAGS:
            if negated:
                desktop_allowed = True
            else:
                ios_allowed = True
    return ios_allowed, desktop_allowed


def gate_allows(gate: Gate, ios: bool) -> bool:
    if gate.flag in MOBILE_FLAGS:
        return (not gate.negated) if ios else gate.negated
    if gate.flag in DESKTOP_FLAGS:
        return gate.negated if ios else (not gate.negated)
    if gate.flag in CAMERA_FLAGS:
        return (not gate.negated) if ios else gate.negated
    return False


def line_allows(
    code_lines: list[str], gates: list[Gate], line_no: int, ios: bool
) -> bool:
    ios_inline, desktop_inline = inline_directions(code_lines[line_no])
    if ios and ios_inline:
        return True
    if not ios and desktop_inline:
        return True
    return any(
        gate.start <= line_no <= gate.end and gate_allows(gate, ios) for gate in gates
    )


def collect_conditionals(
    code_lines: list[str], gates: list[Gate]
) -> tuple[bool, bool]:
    """Whether an iOS branch and a desktop branch are guarded anywhere."""
    ios_branch = any(gate_allows(gate, True) for gate in gates)
    desktop_branch = any(gate_allows(gate, False) for gate in gates)
    for text in code_lines:
        if GATE_RE.search(text):
            ios_inline, desktop_inline = inline_directions(text)
            ios_branch = ios_branch or ios_inline
            desktop_branch = desktop_branch or desktop_inline
    return ios_branch, desktop_branch


@dataclass
class Violation:
    path: str
    line: int
    message: str

    def render(self) -> str:
        return f"{self.path}:{self.line}  {self.message}"


class SourceFile:
    def __init__(self, path: Path, repo_root: Path) -> None:
        self.path = path
        self.label = path.relative_to(repo_root).as_posix() if repo_root in path.parents else str(path)
        raw = path.read_text(encoding="utf-8")
        self.no_comments = strip_source(raw, keep_strings=True)
        self.code = strip_source(raw, keep_strings=False)
        self.marker_lines = self.no_comments.split("\n")
        self.code_lines = self.code.split("\n")
        self.gates = find_gates(self.code_lines)

    def line_text(self, line_no: int) -> str:
        return self.marker_lines[line_no]


def check_update_checker(source: SourceFile) -> list[Violation]:
    violations: list[Violation] = []

    for index, text in enumerate(source.marker_lines):
        if "setActiveTab" in text:
            violations.append(
                Violation(
                    source.label,
                    index + 1,
                    "存在跨端手动切换入口 setActiveTab（桌面/iOS 不得互切）",
                )
            )
        if TABLIST_RE.search(text):
            violations.append(
                Violation(
                    source.label,
                    index + 1,
                    '存在跨端 Tab 容器 role="tablist"（必须按 iosRuntime 单端渲染）',
                )
            )

    platform_line = any(
        re.search(r"\b(?:iosRuntime|isIosRuntime|isIosTauriRuntime)\b", text)
        for text in source.marker_lines
    )
    if not platform_line:
        violations.append(
            Violation(
                source.label,
                1,
                "未找到 iosRuntime / isIosTauriRuntime 平台判定，无法单端隔离",
            )
        )
        return violations

    ios_branch, desktop_branch = collect_conditionals(source.code_lines, source.gates)
    if not ios_branch:
        violations.append(
            Violation(
                source.label,
                1,
                "没有用 iosRuntime 门控的 iOS 专属分支（iOS 端内容必须显式隔离）",
            )
        )
    if not desktop_branch:
        violations.append(
            Violation(
                source.label,
                1,
                "没有 !iosRuntime（或等价桌面判定）门控，桌面端内容可能在 iOS 上泄漏",
            )
        )
    return violations


def check_wechat_import(source: SourceFile) -> list[Violation]:
    violations: list[Violation] = []

    references = any(
        re.search(r"\b(?:isIosRuntime|iosRuntime|isIosTauriRuntime|isIos)\b", text)
        for text in source.marker_lines
    )
    if not references:
        violations.append(
            Violation(
                source.label,
                1,
                "未找到 isIosRuntime / iosRuntime 判定，无法按平台隔离拍照入口",
            )
        )
        return violations

    camera_hits = 0
    ctrl_v_hits = 0
    for index, text in enumerate(source.marker_lines):
        if CAMERA_CLICK_RE.search(text):
            camera_hits += 1
            if not line_allows(source.code_lines, source.gates, index, ios=True):
                violations.append(
                    Violation(
                        source.label,
                        index + 1,
                        "拍照按钮（cameraInputRef.current?.click()）未受 iOS 门控，桌面端会误触发相机",
                    )
                )
        if CTRL_V_RE.search(text):
            ctrl_v_hits += 1
            if not line_allows(source.code_lines, source.gates, index, ios=False):
                violations.append(
                    Violation(
                        source.label,
                        index + 1,
                        "Ctrl+V 桌面快捷键提示未受 !iosRuntime 门控，会出现在 iOS 端",
                    )
                )

    if camera_hits == 0:
        print(
            f"[WARN] {source.label}: 未找到 cameraInputRef.current?.click() 拍照触发点，跳过拍照门控检查",
            file=sys.stderr,
        )
    if ctrl_v_hits == 0:
        print(
            f"[WARN] {source.label}: 未找到 Ctrl+V 提示文案，跳过快捷键门控检查",
            file=sys.stderr,
        )
    return violations


def validate(repo_root: Path) -> int:
    targets = {
        "frontend/src/components/UpdateCheckerPanel.tsx": check_update_checker,
        "frontend/src/components/WechatImportWorkbench.tsx": check_wechat_import,
    }

    sources: dict[str, SourceFile] = {}
    missing: list[str] = []
    for relative in targets:
        path = repo_root / relative
        if not path.is_file():
            missing.append(relative)
        else:
            sources[relative] = SourceFile(path, repo_root)

    if missing:
        for relative in missing:
            print(f"[ERROR] 缺少目标文件: {relative}", file=sys.stderr)
        return 2

    all_violations: list[Violation] = []
    for relative, checker in targets.items():
        all_violations.extend(checker(sources[relative]))

    if not all_violations:
        print(f"[PASS] 平台隔离校验通过（{len(targets)} 个文件，0 violation）")
        return 0

    for violation in all_violations:
        print(f"[FAIL] {violation.render()}")
    affected = len({violation.path for violation in all_violations})
    print(
        f"[FAIL] 共 {len(all_violations)} 处平台隔离违规，涉及 {affected} 个文件；"
        "Track C 改造后应归零"
    )
    return 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "静态校验 ZSB v0.10.0 Stage A 的平台隔离：UpdateCheckerPanel 不得跨端切 Tab，"
            "WechatImportWorkbench 的拍照按钮与 Ctrl+V 提示必须按 iosRuntime 隔离。"
        ),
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
        "--quiet",
        action="store_true",
        help="仅在失败时输出违规明细（成功时不打印 [PASS] 行）",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    repo_root = args.repo.resolve()
    exit_code = validate(repo_root)
    if exit_code == 0 and args.quiet:
        return 0
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
