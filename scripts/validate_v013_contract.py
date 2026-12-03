#!/usr/bin/env python3
"""ZSB Studio v0.13.0 跨网络云同步（Track B）静态契约 + 回归校验。

对应 ``docs/V013_CLOUD_SYNC_CONTRACT.md`` §3.2 的四项门禁：

1. 目标文件存在性：``cloudSyncEngine.ts``、``verify_v013_cloud_sync.mjs``、
   ``cloudSyncPresets.ts``、``validate_v013_contract.py`` 自身；
2. ``cloudSyncEngine.ts`` 零 React/DOM 引用，且契约规定的常量、函数与类型
   导出齐备；
3. ``cloudSyncPresets.ts`` 含 ``github_private`` / ``jianguoyun_webdav`` /
   ``custom_webdav`` 三套预设（字段完整、配置步骤非空）并导出
   ``diagnoseCloudSyncError``；
4. 调用 ``scripts/validate_platform_isolation.py``，双端隔离 0 违规。

全部通过退出码 ``0``；任一失败打印具体项并返回 ``1``。

用法::

    python scripts/validate_v013_contract.py
    python scripts/validate_v013_contract.py --allow-pending-track-a

说明：脚本只做静态文本分析，不依赖 TypeScript 编译器；TS 源码采用「先剥离
注释、再按字符串与括号配对」的轻量解析，字符串内容保留，若在字符串里写到
``document`` 等词会被判违规。
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

# Windows 控制台默认 GBK，统一用 UTF-8 输出，避免中文提示变乱码。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

ENGINE_REL = "frontend/src/lib/cloudSyncEngine.ts"
VERIFY_REL = "scripts/verify_v013_cloud_sync.mjs"
PRESETS_REL = "frontend/src/lib/cloudSyncPresets.ts"
SELF_REL = "scripts/validate_v013_contract.py"
ISOLATION_REL = "scripts/validate_platform_isolation.py"

TARGET_FILES = (ENGINE_REL, VERIFY_REL, PRESETS_REL, SELF_REL)

# Track A（Codex）负责的文件：未合流时可用 --allow-pending-track-a 降级为警告。
TRACK_A_FILES = frozenset({ENGINE_REL, VERIFY_REL})

ENGINE_VALUE_EXPORTS = (
    "CLOUD_SYNC_STORAGE_KEY",
    "createDefaultCloudSyncConfig",
    "loadCloudSyncConfig",
    "saveCloudSyncConfig",
    "utf8ToBase64",
    "base64ToUtf8",
    "encodeCloudSyncShareCode",
    "decodeCloudSyncShareCode",
    "wrapCloudSnapshot",
    "unwrapCloudSnapshot",
    "testCloudSyncConnection",
    "pushCloudSnapshot",
    "pullCloudSnapshot",
)
ENGINE_TYPE_EXPORTS = (
    "CloudSyncProvider",
    "GitHubSyncConfig",
    "WebDavSyncConfig",
    "CloudSyncConfig",
    "CloudSnapshotEnvelope",
    "CloudRemoteInfo",
    "CloudPushResult",
    "CloudPullResult",
)

# 契约 §2.1 明确允许标准 Web API（fetch / btoa / localStorage 带安全兜底），
# 因此这里只拦截 React 依赖、document 引用与 DOM 元素级全局，不误伤 localStorage。
FORBIDDEN_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"""\bfrom\s+["']react(?:-dom)?(?:/[^"']*)?["']"""), "React 依赖"),
    (re.compile(r"""\brequire\(\s*["']react(?:-dom)?["']\s*\)"""), "React 依赖"),
    (re.compile(r"\bdocument\b"), "document 引用"),
    (
        re.compile(
            r"\b(?:HTMLElement|HTMLCanvasElement|navigator|"
            r"requestAnimationFrame|matchMedia)\b"
        ),
        "DOM 全局引用",
    ),
)

REQUIRED_PRESET_IDS = ("github_private", "jianguoyun_webdav", "custom_webdav")
REQUIRED_PRESET_FIELDS = (
    "id",
    "provider",
    "label",
    "badge",
    "description",
    "defaultEndpointOrPath",
)
MIN_SETUP_STEPS = 2
VALID_PROVIDERS = frozenset({"github", "webdav"})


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


# ---------------------------------------------------------------- TS 静态解析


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


def extract_quoted_field(obj_src: str, field_name: str) -> str | None:
    match = re.search(rf"\b{field_name}\s*:\s*[\"']([^\"']+)[\"']", obj_src)
    return match.group(1) if match else None


def count_string_array(obj_src: str, field_name: str) -> int:
    """统计对象中某个字符串数组字段的元素个数（用于 setupSteps）。"""
    match = re.search(rf"\b{field_name}\s*:\s*\[", obj_src)
    if match is None:
        return -1
    start = match.end() - 1
    end = _match_bracket(obj_src, start)
    if end == -1:
        return -1
    body = obj_src[start : end + 1]
    return len(re.findall(r'"(?:[^"\\]|\\.)*"', body))


def has_value_export(text: str, name: str) -> bool:
    """检测 ``export function/const/let/var/class name`` 或 ``export { name }``。"""
    declaration = re.compile(
        rf"\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+{re.escape(name)}\b"
    )
    re_export = re.compile(rf"\bexport\s*\{{[^}}]*\b{re.escape(name)}\b[^}}]*\}}")
    return bool(declaration.search(text) or re_export.search(text))


def has_type_export(text: str, name: str) -> bool:
    """检测 ``export type/interface name``。"""
    pattern = re.compile(rf"\bexport\s+(?:type|interface)\s+{re.escape(name)}\b")
    return bool(pattern.search(text))


# ---------------------------------------------------------------- 门禁实现


def check_target_files(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(1, "目标文件存在性")
    present = 0
    for relative in TARGET_FILES:
        if (root / relative).is_file():
            present += 1
            continue
        if allow_pending_track_a and relative in TRACK_A_FILES:
            outcome.warnings.append(f"{relative} 尚未合流（Track A，--allow-pending-track-a 已放行）")
            continue
        outcome.errors.append(f"缺少目标文件: {relative}")
    outcome.summary = f"{present}/{len(TARGET_FILES)} 个文件就绪"
    return outcome


def check_engine(root: Path) -> Outcome:
    outcome = Outcome(2, "TS 引擎纯函数边界与导出")
    path = root / ENGINE_REL
    if not path.is_file():
        outcome.skipped = True
        outcome.warnings.append(f"{ENGINE_REL} 缺失，跳过内容校验")
        return outcome

    cleaned = strip_comments(path.read_text(encoding="utf-8", errors="replace"))
    for pattern, label in FORBIDDEN_PATTERNS:
        for match in pattern.finditer(cleaned):
            outcome.errors.append(
                f"{ENGINE_REL}: {label} 第 {_line_of(cleaned, match.start())} 行 `{match.group(0)}`"
            )

    for name in ENGINE_VALUE_EXPORTS:
        if not has_value_export(cleaned, name):
            outcome.errors.append(f"{ENGINE_REL}: 缺少契约要求的导出 `{name}`")
    for name in ENGINE_TYPE_EXPORTS:
        if not has_type_export(cleaned, name):
            outcome.errors.append(f"{ENGINE_REL}: 缺少契约要求的类型导出 `{name}`")

    if not outcome.errors:
        outcome.summary = (
            f"零 React/DOM 引用，{len(ENGINE_VALUE_EXPORTS)} 个值导出 + "
            f"{len(ENGINE_TYPE_EXPORTS)} 个类型导出齐备"
        )
    return outcome


def check_presets(root: Path) -> Outcome:
    outcome = Outcome(3, "云同步预设结构与排障函数")
    path = root / PRESETS_REL
    if not path.is_file():
        outcome.skipped = True
        outcome.warnings.append(f"{PRESETS_REL} 缺失，跳过内容校验")
        return outcome

    cleaned = strip_comments(path.read_text(encoding="utf-8", errors="replace"))

    if not has_type_export(cleaned, "CloudSyncPreset"):
        outcome.errors.append(f"{PRESETS_REL}: 缺少 `CloudSyncPreset` 接口/类型导出")
    if not has_value_export(cleaned, "CLOUD_SYNC_PRESETS"):
        outcome.errors.append(f"{PRESETS_REL}: 缺少 `CLOUD_SYNC_PRESETS` 常量导出")
    if not has_value_export(cleaned, "diagnoseCloudSyncError"):
        outcome.errors.append(f"{PRESETS_REL}: 缺少 `diagnoseCloudSyncError` 函数导出")

    array_src, parse_error = extract_array_literal(cleaned, "CLOUD_SYNC_PRESETS")
    if parse_error is not None:
        outcome.errors.append(f"{PRESETS_REL}: {parse_error}")
        return outcome

    objects = split_top_level_objects(array_src)
    if len(objects) < len(REQUIRED_PRESET_IDS):
        outcome.errors.append(
            f"{PRESETS_REL}: `CLOUD_SYNC_PRESETS` 仅 {len(objects)} 项，"
            f"契约要求至少 {len(REQUIRED_PRESET_IDS)} 项"
        )

    found_ids: list[str] = []
    for index, obj in enumerate(objects):
        label = f"CLOUD_SYNC_PRESETS[{index}]"
        for name in REQUIRED_PRESET_FIELDS:
            value = extract_quoted_field(obj, name)
            if value is None or not value.strip():
                outcome.errors.append(f"{PRESETS_REL}: {label}.{name} 缺失或为空")
        preset_id = extract_quoted_field(obj, "id") or f"<第 {index + 1} 项>"
        provider = extract_quoted_field(obj, "provider")
        if provider is not None and provider not in VALID_PROVIDERS:
            outcome.errors.append(f"{PRESETS_REL}: {label}.provider={provider!r} 非法")
        steps = count_string_array(obj, "setupSteps")
        if steps == -1:
            outcome.errors.append(f"{PRESETS_REL}: {label}.setupSteps 必须是字符串数组")
        elif steps < MIN_SETUP_STEPS:
            outcome.errors.append(
                f"{PRESETS_REL}: {label}.setupSteps 仅 {steps} 条中文步骤，"
                f"契约要求至少 {MIN_SETUP_STEPS} 条"
            )
        found_ids.append(preset_id)

    for preset_id in REQUIRED_PRESET_IDS:
        count = found_ids.count(preset_id)
        if count == 0:
            outcome.errors.append(f"{PRESETS_REL}: 缺少预设 `{preset_id}`")
        elif count > 1:
            outcome.errors.append(f"{PRESETS_REL}: 预设 `{preset_id}` 重复 {count} 次")

    if not outcome.errors:
        outcome.summary = f"{len(found_ids)} 项预设 / 排障函数就绪（{', '.join(found_ids)}）"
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


# ---------------------------------------------------------------- CLI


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
            "静态校验 ZSB v0.13.0 跨网络云同步契约：Track A 引擎的纯函数边界与导出、"
            "Track B 的三套云同步预设，以及双端平台隔离。"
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
        help="Track A（cloudSyncEngine.ts / verify_v013_cloud_sync.mjs）尚未合流时降级为警告",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo.resolve()

    outcomes: list[Outcome] = [
        check_target_files(root, args.allow_pending_track_a),
        check_engine(root),
        check_presets(root),
        check_platform_isolation(root),
    ]

    _print_report(outcomes)

    failed = [outcome for outcome in outcomes if not outcome.ok]
    if failed:
        total_errors = sum(len(outcome.errors) for outcome in failed)
        print(
            f"[FAIL] v0.13 契约校验未通过：{total_errors} 项失败，"
            f"涉及门禁 {', '.join(str(outcome.number) for outcome in failed)}"
        )
        return 1

    warnings = sum(len(outcome.warnings) for outcome in outcomes)
    if warnings:
        print(f"[PASS] v0.13 契约校验通过（{warnings} 项待合流提示，无阻塞）")
    else:
        print("[PASS] v0.13 契约校验全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
