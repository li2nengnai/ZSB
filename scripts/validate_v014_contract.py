#!/usr/bin/env python3
"""ZSB Studio v0.14.0 学习进度云同步（Track B）静态契约 + 隔离校验。

对应 ``docs/V014_CLOUD_PROGRESS_SYNC_CONTRACT.md`` §3 的验收门禁：

1. 目标文件存在性：契约文档、``cloudProgressSummary.ts``、
   ``backend/app/routers/sync.py``、``frontend/src/lib/cloudSyncEngine.ts``、
   ``scripts/verify_v014_cloud_progress.mjs`` 与脚本自身；
2. 契约文档关键符号：本地进度 GET/POST 端点、``ERR_SYNC_LOCAL_ONLY``、
   信封 ``progress?: Record<string, unknown> | null``、``wrapCloudSnapshot``
   第 3 参数、``applyOfflineProgressPayload``、7 张进度表与 ``breakdown``；
3. Track B 纯函数模块：``CloudProgressCounts`` 七字段、三个导出函数签名与中文
   文案模板，且零 ``import`` / 零 React / 零 DOM 引用；
4. 后端路由含 ``GET`` 与 ``POST /local-progress``、环回放行判定、``403`` 与
   ``ERR_SYNC_LOCAL_ONLY``；
5. 前端引擎信封 ``progress?: Record<string, unknown> | null``、
   ``counts.attempts?`` 等可选计数、``wrapCloudSnapshot`` 第 3 参数与
   ``CloudPullResult.progress``；
6. Node 校验脚本存在且覆盖 ``local-progress`` / ``progress`` 关键符号；
7. 子进程调用 ``scripts/validate_platform_isolation.py``，要求 0 violation。

全部通过退出码 ``0``；任一失败打印具体项并返回 ``1``。

用法::

    python scripts/validate_v014_contract.py
    python scripts/validate_v014_contract.py --allow-pending-track-a

``--allow-pending-track-a``：Track A（Codex：后端路由 / 前端引擎 / Node 校验脚本）
尚未合流时，把这些文件的缺失或符号缺口降级为 ``[WARN]``，仅校验 Track B 交付物。

说明：脚本只做静态文本分析，不依赖 TypeScript 编译器；TS 源码采用「先剥离注释、
再按字符串与括号配对」的轻量解析，字符串内容保留（若在字符串里写到 ``window``
等 DOM 全局同样会被判违规）。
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

CONTRACT_REL = "docs/V014_CLOUD_PROGRESS_SYNC_CONTRACT.md"
SUMMARY_REL = "frontend/src/lib/cloudProgressSummary.ts"
ROUTER_REL = "backend/app/routers/sync.py"
ENGINE_REL = "frontend/src/lib/cloudSyncEngine.ts"
VERIFY_REL = "scripts/verify_v014_cloud_progress.mjs"
SELF_REL = "scripts/validate_v014_contract.py"
ISOLATION_REL = "scripts/validate_platform_isolation.py"

TARGET_FILES = (CONTRACT_REL, SUMMARY_REL, ROUTER_REL, ENGINE_REL, VERIFY_REL, SELF_REL)

# Track A（Codex）负责的文件：未合流时可用 --allow-pending-track-a 降级为警告。
TRACK_A_FILES = frozenset({ROUTER_REL, ENGINE_REL, VERIFY_REL})

# 契约 §1/§2.1 锁定的七张进度表（也是后端 SyncChangesPayload 的字段名）。
PROGRESS_TABLES = (
    "attempt_logs",
    "wrong_book",
    "fsrs_states",
    "fsrs_review_logs",
    "daily_plans",
    "focus_sessions",
    "admission_targets",
)

# 契约 §2.2 的 counts 可选计数（键名与 CloudProgressCounts 一致）。
OPTIONAL_COUNTS = ("attempts", "wrong_book", "fsrs_states")

CONTRACT_MARKERS = (
    ("GET /api/v1/sync/local-progress", "本地进度 GET 端点"),
    ("POST /api/v1/sync/local-progress", "本地进度 POST 端点"),
    ("ERR_SYNC_LOCAL_ONLY", "非环回请求的拒绝错误码"),
    ("progress?: Record<string, unknown> | null", "快照信封 progress 可选字段"),
    ("cloud_sync_version: 1", "向后兼容的快照版本号"),
    ("wrapCloudSnapshot(payload, meta, progress?)", "封装函数第 3 参数 progress"),
    ("pullCloudSnapshot(config)", "拉取返回值 progress 契约"),
    ("applyOfflineProgressPayload", "离线引擎进度合并导出"),
    ("counts.attempts", "counts 可选计数扩展"),
    ("breakdown", "合并结果 breakdown"),
    ("环回", "环回安全边界"),
    ("平台隔离", "平台隔离门禁"),
)

SUMMARY_TYPE_RE = re.compile(r"\bexport\s+type\s+CloudProgressCounts\s*=\s*\{")
SUMMARY_FUNCTION_RES: tuple[tuple[str, re.Pattern[str], str], ...] = (
    (
        "extractProgressCounts",
        re.compile(
            r"\bexport\s+function\s+extractProgressCounts\s*\(\s*progress\s*:\s*"
            r"Record\s*<\s*string\s*,\s*unknown\s*>\s*\|\s*null\s*\|\s*undefined\s*,?\s*"
            r"\)\s*:\s*CloudProgressCounts\b"
        ),
        "progress: Record<string, unknown> | null | undefined",
    ),
    (
        "formatProgressPushSummary",
        re.compile(
            r"\bexport\s+function\s+formatProgressPushSummary\s*\(\s*counts\s*:\s*"
            r"CloudProgressCounts\s*\)\s*:\s*string\b"
        ),
        "counts: CloudProgressCounts",
    ),
    (
        "formatProgressPullSummary",
        re.compile(
            r"\bexport\s+function\s+formatProgressPullSummary\s*\(\s*applied\s*:\s*"
            r"number\s*,\s*skipped\s*:\s*number\s*\)\s*:\s*string\b"
        ),
        "applied: number, skipped: number",
    ),
)

# 契约 §1「零外部依赖」：纯函数模块不得 import 任何模块。
SUMMARY_IMPORT_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"""^\s*import\s+[\s\S]{0,240}?\bfrom\s+["']""", re.M), "存在 import ... from 外部模块"),
    (re.compile(r"""^\s*import\s+["']""", re.M), "存在副作用 import"),
    (re.compile(r"\brequire\s*\("), "存在 require()"),
    (re.compile(r"\bimport\s*\("), "存在动态 import()"),
)

# 纯函数边界：不得触碰 React / DOM / 浏览器全局。
SUMMARY_FORBIDDEN_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"""\bfrom\s+["']react(?:-dom)?(?:/[^"']*)?["']"""), "React 依赖"),
    (re.compile(r"""\brequire\(\s*["']react(?:-dom)?["']\s*\)"""), "React 依赖"),
    (re.compile(r"\bdocument\b"), "document 引用"),
    (re.compile(r"\bwindow\b"), "window 引用"),
    (
        re.compile(r"\b(?:localStorage|sessionStorage|navigator|fetch|HTMLElement)\b"),
        "浏览器全局引用",
    ),
)

# Track B 模块必须覆盖的中文文案片段（契约 §2.2 的摘要格式）。
SUMMARY_TEXT_MARKERS = (
    ("含 ", "推送摘要前缀「含 」"),
    ("学习进度：合并", "拉取摘要前缀「学习进度：合并」"),
    ("条，跳过", "拉取摘要「条，跳过」句式"),
)

ROUTER_GET_RE = re.compile(r"@router\.get\(\s*[\"']/local-progress[\"']")
ROUTER_POST_RE = re.compile(r"@router\.post\(\s*[\"']/local-progress[\"']")
LOOPBACK_RE = re.compile(
    r"is_loopback|_loopback|127\.0\.0\.1|::1|testclient|localhost", re.IGNORECASE
)

ENVELOPE_PROGRESS_RE = re.compile(
    r"\bprogress\s*\?\s*:\s*Record\s*<\s*string\s*,\s*unknown\s*>\s*\|\s*null\b"
)
OPTIONAL_COUNT_RE = re.compile(r"\b(?P<name>[a-z_]+)\s*\?\s*:\s*number\b")

VERIFY_SCRIPT_MARKERS = (
    ("local-progress", "本地进度端点用例"),
    ("progress", "进度字段断言"),
    ("assert", "node:assert 断言库"),
)
MIN_VERIFY_BYTES = 512


@dataclass
class Outcome:
    """单项门禁的校验结果。"""

    number: int
    title: str
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    summary: str = ""
    skipped: bool = False
    pending: int = 0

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
    """返回与 ``text[start]`` 处 ``[`` / ``{`` / ``(`` 配对的闭合下标，失败返回 -1。"""
    pairs = {"[": "]", "{": "}", "(": ")"}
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


def extract_brace_block(
    text: str, pattern: re.Pattern[str]
) -> tuple[str | None, str | None]:
    """取出 ``pattern`` 中 ``{`` 起头声明的主体源码；返回 (主体, 错误信息)。"""
    match = pattern.search(text)
    if match is None:
        return None, "未找到声明"
    start = match.end() - 1
    if text[start] != "{":
        return None, "声明结尾不是 `{`"
    end = _match_bracket(text, start)
    if end == -1:
        return None, "花括号不配对"
    return text[start + 1 : end], None


def extract_function_body(
    text: str, name: str
) -> tuple[str | None, str | None, str | None]:
    """定位 ``export function name(...)``，返回 (参数列表, 函数体, 错误信息)。"""
    match = re.search(
        rf"\bexport\s+(?:async\s+)?function\s+{re.escape(name)}\s*\(", text
    )
    if match is None:
        return None, None, f"未找到 `export function {name}(` 声明"
    paren_start = match.end() - 1
    paren_end = _match_bracket(text, paren_start)
    if paren_end == -1:
        return None, None, f"`{name}` 参数括号不配对"
    signature = text[paren_start + 1 : paren_end]
    brace = text.find("{", paren_end)
    if brace == -1:
        return signature, None, f"`{name}` 缺少函数体"
    body_end = _match_bracket(text, brace)
    if body_end == -1:
        return signature, None, f"`{name}` 函数体花括号不配对"
    return signature, text[brace + 1 : body_end], None


def has_value_export(text: str, name: str) -> bool:
    """检测 ``export function/const/let/var/class name`` 或 ``export { name }``。"""
    declaration = re.compile(
        rf"\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+{re.escape(name)}\b"
    )
    re_export = re.compile(rf"\bexport\s*\{{[^}}]*\b{re.escape(name)}\b[^}}]*\}}")
    return bool(declaration.search(text) or re_export.search(text))


def has_type_export(text: str, name: str) -> bool:
    """检测 ``export type/interface name``。"""
    return bool(re.search(rf"\bexport\s+(?:type|interface)\s+{re.escape(name)}\b", text))


# ---------------------------------------------------------------- 门禁实现


def _degrade(outcome: Outcome, ok: bool, message: str, *, pending_ok: bool) -> None:
    """缺口登记：Track A 待合流时降级为警告，否则记为错误。"""
    if ok:
        return
    if pending_ok:
        outcome.pending += 1
        outcome.warnings.append(f"{message}（Track A 待合流）")
    else:
        outcome.errors.append(message)


def check_target_files(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(1, "目标文件存在性")
    present = 0
    for relative in TARGET_FILES:
        if (root / relative).is_file():
            present += 1
            continue
        if allow_pending_track_a and relative in TRACK_A_FILES:
            outcome.pending += 1
            outcome.warnings.append(f"{relative} 尚未合流（Track A，--allow-pending-track-a 已放行）")
            continue
        outcome.errors.append(f"缺少目标文件: {relative}")
    outcome.summary = f"{present}/{len(TARGET_FILES)} 个文件就绪"
    return outcome


def check_contract_doc(root: Path) -> Outcome:
    outcome = Outcome(2, "契约文档关键符号")
    path = root / CONTRACT_REL
    if not path.is_file():
        outcome.errors.append(f"缺少契约文档: {CONTRACT_REL}")
        return outcome

    text = path.read_text(encoding="utf-8", errors="replace")
    for marker, label in CONTRACT_MARKERS:
        if marker not in text:
            outcome.errors.append(f"{CONTRACT_REL}: 缺少{label}（`{marker}`）")
    for table in PROGRESS_TABLES:
        if table not in text:
            outcome.errors.append(f"{CONTRACT_REL}: 缺少进度表 `{table}`")

    if not outcome.errors:
        outcome.summary = (
            f"{len(CONTRACT_MARKERS)} 项契约符号 + {len(PROGRESS_TABLES)} 张进度表齐备"
        )
    return outcome


def check_summary_module(root: Path) -> Outcome:
    outcome = Outcome(3, "进度摘要纯函数模块")
    path = root / SUMMARY_REL
    if not path.is_file():
        outcome.errors.append(f"缺少目标文件: {SUMMARY_REL}")
        return outcome

    cleaned = strip_comments(path.read_text(encoding="utf-8", errors="replace"))

    if not has_type_export(cleaned, "CloudProgressCounts"):
        outcome.errors.append(f"{SUMMARY_REL}: 缺少 `CloudProgressCounts` 类型导出")
    else:
        body, parse_error = extract_brace_block(cleaned, SUMMARY_TYPE_RE)
        if parse_error is not None:
            outcome.errors.append(f"{SUMMARY_REL}: `CloudProgressCounts` {parse_error}")
        elif body is not None:
            for key in (
                "attempts",
                "wrong_book",
                "fsrs_states",
                "fsrs_review_logs",
                "daily_plans",
                "focus_sessions",
                "admission_targets",
            ):
                if not re.search(rf"\b{key}\s*:\s*number\b", body):
                    outcome.errors.append(
                        f"{SUMMARY_REL}: `CloudProgressCounts` 缺少数值字段 `{key}: number`"
                    )

    for name, signature_re, expected in SUMMARY_FUNCTION_RES:
        if not has_value_export(cleaned, name):
            outcome.errors.append(f"{SUMMARY_REL}: 缺少契约要求的导出函数 `{name}`")
            continue
        if not signature_re.search(cleaned):
            outcome.errors.append(
                f"{SUMMARY_REL}: `{name}` 签名与契约不一致（应为 `{expected}`）"
            )

    for pattern, label in SUMMARY_IMPORT_PATTERNS:
        for match in pattern.finditer(cleaned):
            outcome.errors.append(
                f"{SUMMARY_REL}: {label} 第 {_line_of(cleaned, match.start())} 行 `{match.group(0).strip()[:60]}`"
            )
    for pattern, label in SUMMARY_FORBIDDEN_PATTERNS:
        for match in pattern.finditer(cleaned):
            outcome.errors.append(
                f"{SUMMARY_REL}: {label} 第 {_line_of(cleaned, match.start())} 行 `{match.group(0)}`"
            )

    for table in PROGRESS_TABLES:
        if table not in cleaned:
            outcome.errors.append(f"{SUMMARY_REL}: 未映射进度表 `{table}`")
    for marker, label in SUMMARY_TEXT_MARKERS:
        if marker not in cleaned:
            outcome.errors.append(f"{SUMMARY_REL}: 缺少中文文案{label}")

    if not outcome.errors:
        outcome.summary = (
            f"7 字段类型 + {len(SUMMARY_FUNCTION_RES)} 个导出函数齐备，零 import / 零 DOM"
        )
    return outcome


def check_backend_router(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(4, "后端本地进度端点")
    path = root / ROUTER_REL
    if not path.is_file():
        _degrade(
            outcome,
            False,
            f"缺少目标文件: {ROUTER_REL}",
            pending_ok=allow_pending_track_a,
        )
        return outcome

    text = path.read_text(encoding="utf-8", errors="replace")
    _degrade(
        outcome,
        bool(ROUTER_GET_RE.search(text)),
        f"{ROUTER_REL}: 缺少 `GET /local-progress` 路由",
        pending_ok=allow_pending_track_a,
    )
    _degrade(
        outcome,
        bool(ROUTER_POST_RE.search(text)),
        f"{ROUTER_REL}: 缺少 `POST /local-progress` 路由",
        pending_ok=allow_pending_track_a,
    )
    _degrade(
        outcome,
        "ERR_SYNC_LOCAL_ONLY" in text,
        f"{ROUTER_REL}: 缺少非环回拒绝错误码 `ERR_SYNC_LOCAL_ONLY`",
        pending_ok=allow_pending_track_a,
    )
    _degrade(
        outcome,
        bool(LOOPBACK_RE.search(text)),
        f"{ROUTER_REL}: 缺少环回判定（is_loopback / 127.0.0.1 / ::1 / testclient）",
        pending_ok=allow_pending_track_a,
    )
    _degrade(
        outcome,
        "403" in text,
        f"{ROUTER_REL}: 缺少非环回请求的 HTTP 403 状态码",
        pending_ok=allow_pending_track_a,
    )
    _degrade(
        outcome,
        "SyncChangesPayload" in text,
        f"{ROUTER_REL}: 未复用 `SyncChangesPayload` 请求/响应模型",
        pending_ok=allow_pending_track_a,
    )

    if not outcome.errors and outcome.pending == 0:
        outcome.summary = "GET/POST /local-progress + 环回 403 + SyncChangesPayload 就绪"
    return outcome


def check_sync_engine(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(5, "前端云快照信封 progress 扩展")
    path = root / ENGINE_REL
    if not path.is_file():
        _degrade(
            outcome,
            False,
            f"缺少目标文件: {ENGINE_REL}",
            pending_ok=allow_pending_track_a,
        )
        return outcome

    cleaned = strip_comments(path.read_text(encoding="utf-8", errors="replace"))
    pending = allow_pending_track_a

    envelope_body, envelope_error = extract_brace_block(
        cleaned, re.compile(r"\binterface\s+CloudSnapshotEnvelope\s*\{")
    )
    if envelope_body is None:
        _degrade(
            outcome,
            False,
            f"{ENGINE_REL}: 未找到 `CloudSnapshotEnvelope` 接口（{envelope_error}）",
            pending_ok=pending,
        )
    else:
        _degrade(
            outcome,
            bool(ENVELOPE_PROGRESS_RE.search(envelope_body)),
            f"{ENGINE_REL}: `CloudSnapshotEnvelope` 缺少 "
            "`progress?: Record<string, unknown> | null` 可选字段",
            pending_ok=pending,
        )
        _degrade(
            outcome,
            bool(re.search(r"\bcloud_sync_version\s*:\s*1\b", envelope_body)),
            f"{ENGINE_REL}: `cloud_sync_version` 必须保持字面量 `1`（v0.13 向后兼容）",
            pending_ok=pending,
        )
        optional = {match.group("name") for match in OPTIONAL_COUNT_RE.finditer(envelope_body)}
        for key in OPTIONAL_COUNTS:
            _degrade(
                outcome,
                key in optional,
                f"{ENGINE_REL}: `counts` 缺少可选计数 `{key}?: number`",
                pending_ok=pending,
            )

    signature, body, body_error = extract_function_body(cleaned, "wrapCloudSnapshot")
    if body_error is not None:
        _degrade(outcome, False, f"{ENGINE_REL}: {body_error}", pending_ok=pending)
    else:
        _degrade(
            outcome,
            "progress" in (signature or ""),
            f"{ENGINE_REL}: `wrapCloudSnapshot` 缺少第 3 参数 `progress`",
            pending_ok=pending,
        )
        _degrade(
            outcome,
            "progress" in (body or ""),
            f"{ENGINE_REL}: `wrapCloudSnapshot` 未把 `progress` 写入快照信封",
            pending_ok=pending,
        )

    pull_body, pull_error = extract_brace_block(
        cleaned, re.compile(r"\binterface\s+CloudPullResult\s*\{")
    )
    if pull_body is None:
        _degrade(
            outcome,
            False,
            f"{ENGINE_REL}: 未找到 `CloudPullResult` 接口（{pull_error}）",
            pending_ok=pending,
        )
    else:
        _degrade(
            outcome,
            bool(re.search(r"\bprogress\s*:\s*Record\s*<\s*string\s*,\s*unknown\s*>\s*\|\s*null\b", pull_body)),
            f"{ENGINE_REL}: `CloudPullResult` 缺少 `progress: Record<string, unknown> | null`",
            pending_ok=pending,
        )

    if not outcome.errors and outcome.pending == 0:
        outcome.summary = "信封 progress? + counts.attempts? + wrap/pull 双向透传就绪"
    return outcome


def check_verify_script(root: Path, allow_pending_track_a: bool) -> Outcome:
    outcome = Outcome(6, "v0.14 Node 校验脚本")
    path = root / VERIFY_REL
    pending = allow_pending_track_a
    if not path.is_file():
        _degrade(
            outcome,
            False,
            f"缺少目标文件: {VERIFY_REL}",
            pending_ok=pending,
        )
        return outcome

    text = path.read_text(encoding="utf-8", errors="replace")
    _degrade(
        outcome,
        len(text.encode("utf-8")) >= MIN_VERIFY_BYTES,
        f"{VERIFY_REL}: 内容过短（{len(text.encode('utf-8'))} 字节），疑似占位文件",
        pending_ok=pending,
    )
    for marker, label in VERIFY_SCRIPT_MARKERS:
        _degrade(
            outcome,
            marker in text,
            f"{VERIFY_REL}: 缺少{label}（`{marker}`）",
            pending_ok=pending,
        )
    if "cloudProgressSummary" not in text:
        outcome.warnings.append(
            f"{VERIFY_REL}: 未引用 `cloudProgressSummary`，"
            "建议补一条摘要函数断言（Track A 可选）"
        )

    if not outcome.errors and outcome.pending == 0:
        outcome.summary = f"{len(VERIFY_SCRIPT_MARKERS)} 项关键符号齐备"
    return outcome


def check_platform_isolation(root: Path) -> Outcome:
    outcome = Outcome(7, "双端隔离 0 violation")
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

    violation = re.search(r"(\d+)\s*(?:处\s*)?violation", output, re.IGNORECASE)
    if violation is not None and int(violation.group(1)) > 0:
        outcome.errors.append(
            f"`{ISOLATION_REL}` 报出 {violation.group(1)} 处平台隔离违规（要求 0 violation）"
        )
        return outcome

    last_line = output.splitlines()[-1] if output else "隔离校验通过"
    outcome.summary = last_line if "0 violation" in output else f"{last_line} · 0 violation"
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
            "静态校验 ZSB v0.14.0 学习进度云同步契约：契约文档关键符号、Track B 进度摘要"
            "纯函数、后端 local-progress 环回端点、前端快照信封 progress 扩展、Node 校验"
            "脚本，以及双端平台隔离 0 violation。"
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
        help=(
            "Track A（backend/app/routers/sync.py / cloudSyncEngine.ts / "
            "verify_v014_cloud_progress.mjs）尚未合流时降级为警告"
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo.resolve()

    outcomes: list[Outcome] = [
        check_target_files(root, args.allow_pending_track_a),
        check_contract_doc(root),
        check_summary_module(root),
        check_backend_router(root, args.allow_pending_track_a),
        check_sync_engine(root, args.allow_pending_track_a),
        check_verify_script(root, args.allow_pending_track_a),
        check_platform_isolation(root),
    ]

    _print_report(outcomes)

    failed = [outcome for outcome in outcomes if not outcome.ok]
    if failed:
        total_errors = sum(len(outcome.errors) for outcome in failed)
        print(
            f"[FAIL] v0.14 契约校验未通过：{total_errors} 项失败，"
            f"涉及门禁 {', '.join(str(outcome.number) for outcome in failed)}"
        )
        if not args.allow_pending_track_a:
            print(
                "       提示：若 Track A（后端路由 / 前端引擎 / Node 校验脚本）尚未合流，"
                "可加 --allow-pending-track-a 只校验 Track B 交付物。"
            )
        return 1

    pending = sum(outcome.pending for outcome in outcomes)
    warnings = sum(len(outcome.warnings) for outcome in outcomes)
    if pending:
        print(f"[PASS] v0.14 Track B 契约校验通过（{pending} 项 Track A 待合流，{warnings} 条提示）")
    elif warnings:
        print(f"[PASS] v0.14 契约校验通过（{warnings} 条非阻塞提示）")
    else:
        print("[PASS] v0.14 契约校验全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
