#!/usr/bin/env python3
"""ZSB Studio v0.18.0 体验质变版静态契约校验（Track B）。

对应 ``docs/V018_UX_FLOW_AND_AUTO_SYNC_CONTRACT.md``，仅做静态源码检查，
不启动前后端、不连接数据库，供本地与 CI 快速兜底。6 个门禁：

1. 契约文档 ``docs/V018_UX_FLOW_AND_AUTO_SYNC_CONTRACT.md`` 存在且非空；
2. ``frontend/src/lib/autoCloudSync.ts`` 存在并导出
   ``startAutoCloudSync`` / ``markCloudSyncDirty`` / ``syncCloudNow`` /
   ``subscribeAutoSync`` / ``getAutoSyncSnapshot``；
3. ``frontend/src/lib/practiceShortcuts.ts`` 存在并导出
   ``resolvePracticeShortcut`` / ``isEditableEventTarget`` / ``AI_QUICK_FOLLOWUPS``；
4. ``backend/app/services/packages.py`` 与
   ``frontend/src/lib/offlineEngine/index.ts`` 均在处理已存在题目时实现
   ``tags`` 去重保序并集合并；
5. UI 接线：Dashboard 今日浮卡 ``today_dock``、KnowledgeStudio 跳转
   ``/practice`` 携带 ``node=``、Practice 接入 ``speed_mode`` 与
   ``practiceShortcuts``、AiTutorBox 接入 ``AI_QUICK_FOLLOWUPS``、
   Layout 接入 ``autoCloudSync`` / ``syncCloudNow``；
6. ``frontend/src/App.tsx`` 顶层 ``<Route path="/`` 数量不超过 12（零新增路由）。

全部通过退出码 ``0``；任一失败打印具体原因并返回 ``1``。

用法::

    python scripts/validate_v018_contract.py
    python scripts/validate_v018_contract.py --repo <仓库根目录>
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

# Windows 控制台默认 GBK，统一用 UTF-8 输出，避免中文提示变乱码。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

CONTRACT_REL = "docs/V018_UX_FLOW_AND_AUTO_SYNC_CONTRACT.md"
AUTO_SYNC_REL = "frontend/src/lib/autoCloudSync.ts"
AUTO_SYNC_EXPORTS = (
    "startAutoCloudSync",
    "markCloudSyncDirty",
    "syncCloudNow",
    "subscribeAutoSync",
    "getAutoSyncSnapshot",
)
SHORTCUTS_REL = "frontend/src/lib/practiceShortcuts.ts"
SHORTCUTS_EXPORTS = (
    "resolvePracticeShortcut",
    "isEditableEventTarget",
    "AI_QUICK_FOLLOWUPS",
)
PACKAGES_REL = "backend/app/services/packages.py"
OFFLINE_ENGINE_REL = "frontend/src/lib/offlineEngine/index.ts"
APP_REL = "frontend/src/App.tsx"
MAX_TOP_LEVEL_ROUTES = 12

# 契约 §1.5：旧题标签并集合并的静态特征。命中任一即视为具备并集语义，
# 并要求命中点附近出现 `tag` 字样，避免命中无关代码。
TAG_UNION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "merged/union/dedupe 标签变量或函数",
        re.compile(
            r"\b(?:def|function|const|let|var)\s+_?"
            r"(?:\w*(?:merge|union|dedupe)\w*tags?|\w*tags?\w*(?:merge|union|dedupe))\w*\b"
            r"|\b(?:\w*(?:merged|union|dedup)\w*tags?|\w*tags?\w*(?:merged|union|dedup))\w*\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Python 列表推导并集",
        re.compile(
            r"\[[^\[\]\n]{0,240}\bfor\s+\w+\s+in\s+[^\[\]\n]{0,240}"
            r"\bif\s+\w+\s+not\s+in\b[^\[\]\n]{0,240}\]"
        ),
    ),
    (
        "Python 条件去重追加",
        re.compile(
            r"if\s+\w+\s+not\s+in\s+[^\n:]{0,160}:\s*\n"
            r"(?:[^\n]*\n){0,3}?\s*[\w.]+\s*\.\s*(?:append|extend)\(",
            re.MULTILINE,
        ),
    ),
    ("Python dict.fromkeys 保序去重", re.compile(r"dict\.fromkeys\(")),
    (
        "JS/TS 条件 includes 后 push",
        re.compile(
            r"if\s*\(\s*!\s*[^)\n]{0,200}\.includes\([^)\n]*\)\s*\)"
            r"\s*(?:\{\s*)?[\w.$\[\]]+\.push\(",
            re.MULTILINE,
        ),
    ),
    ("JS/TS Set 展开并集", re.compile(r"new Set\(\s*\[[^\]]{0,240}\.\.\.")),
)


@dataclass
class Gate:
    number: int
    title: str
    errors: list[str] = field(default_factory=list)
    evidence: list[str] = field(default_factory=list)
    summary: str = ""

    @property
    def ok(self) -> bool:
        return not self.errors


def _read_utf8(root: Path, rel: str, gate: Gate) -> str | None:
    path = root / rel
    if not path.is_file():
        gate.errors.append(f"缺少文件：{rel}")
        return None
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        gate.errors.append(f"{rel}：UTF-8 读取失败（{exc}）")
        return None
    if not text.strip():
        gate.errors.append(f"{rel}：文件为空")
        return None
    return text


_EXPORT_DECL_RE = re.compile(
    r"^\s*export\s+(?:default\s+)?(?:async\s+)?"
    r"(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)",
    re.MULTILINE,
)
_EXPORT_LIST_RE = re.compile(r"^\s*export\s*\{([^}]*)\}", re.MULTILINE | re.DOTALL)


def _exported_symbols(text: str) -> set[str]:
    """静态收集 TS 模块的具名导出（声明式 + `export { ... }` 列表）。"""
    symbols = {match.group(1) for match in _EXPORT_DECL_RE.finditer(text)}
    for block in _EXPORT_LIST_RE.finditer(text):
        for part in block.group(1).split(","):
            part = part.strip()
            if not part:
                continue
            part = re.sub(r"^type\s+", "", part)
            if " as " in part:
                part = part.split(" as ")[-1].strip()
            part = part.split(":")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", part):
                symbols.add(part)
    return symbols


def _check_exported(
    root: Path, rel: str, required: tuple[str, ...], gate: Gate, label: str
) -> None:
    text = _read_utf8(root, rel, gate)
    if text is None:
        return
    symbols = _exported_symbols(text)
    missing = [name for name in required if name not in symbols]
    if missing:
        gate.errors.append(f"{rel} 缺少导出：{', '.join(missing)}")
        return
    gate.summary = f"{label} {len(required)}/{len(required)} 个导出齐全"


# ---------------------------------------------------------------- 门禁 1


def check_contract_doc(root: Path) -> Gate:
    gate = Gate(1, "契约文档存在且非空")
    path = root / CONTRACT_REL
    if not path.is_file():
        gate.errors.append(f"缺少契约文档：{CONTRACT_REL}")
        return gate
    try:
        raw = path.read_bytes()
    except OSError as exc:
        gate.errors.append(f"{CONTRACT_REL}：读取失败（{exc}）")
        return gate
    if not raw:
        gate.errors.append(f"{CONTRACT_REL}：文件大小为 0")
        return gate
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        gate.errors.append(f"{CONTRACT_REL}：不是合法 UTF-8（{exc}）")
        return gate
    if not text.strip():
        gate.errors.append(f"{CONTRACT_REL}：内容仅含空白字符")
        return gate
    gate.summary = f"{len(raw)} 字节 / {len(text.splitlines())} 行"
    return gate


# ---------------------------------------------------------------- 门禁 2


def check_auto_cloud_sync(root: Path) -> Gate:
    gate = Gate(2, "autoCloudSync.ts 导出无感同步调度 API")
    _check_exported(root, AUTO_SYNC_REL, AUTO_SYNC_EXPORTS, gate, "导出")
    return gate


# ---------------------------------------------------------------- 门禁 3


def check_practice_shortcuts(root: Path) -> Gate:
    gate = Gate(3, "practiceShortcuts.ts 导出快捷键纯函数与 AI 预设")
    _check_exported(root, SHORTCUTS_REL, SHORTCUTS_EXPORTS, gate, "导出")
    return gate


# ---------------------------------------------------------------- 门禁 4


def _find_tag_union_evidence(text: str) -> list[str]:
    evidence: list[str] = []
    for label, pattern in TAG_UNION_PATTERNS:
        for match in pattern.finditer(text):
            window = text[max(0, match.start() - 600): match.end() + 600]
            if not re.search(r"(?<!s)tag", window, re.IGNORECASE):
                continue
            line = text.count("\n", 0, match.start()) + 1
            evidence.append(f"{label}（第 {line} 行）")
            break
    return evidence


def check_tag_union_merge(root: Path) -> Gate:
    gate = Gate(4, "后端 + 离线引擎旧题标签并集合并")
    targets = (
        (PACKAGES_REL, re.compile(r"def\s+apply_package\b"), "apply_package"),
        (
            OFFLINE_ENGINE_REL,
            re.compile(r"(?:function|const|let)\s+applyPackage\b"),
            "applyPackage",
        ),
    )
    for rel, entry_re, entry_name in targets:
        text = _read_utf8(root, rel, gate)
        if text is None:
            continue
        if not entry_re.search(text):
            gate.errors.append(f"{rel}：未找到入口函数 `{entry_name}`")
            continue
        if "questions" not in text or "skipped" not in text:
            gate.errors.append(
                f"{rel}：未检测到已存在题目（`questions` + `skipped`）处理上下文"
            )
            continue
        evidence = _find_tag_union_evidence(text)
        if not evidence:
            gate.errors.append(
                f"{rel}：未检测到旧题 `tags` 去重保序并集合并"
                "（应形成 merged 标签并按需要写回 tags_json / updated_at）"
            )
            continue
        gate.evidence.append(f"{rel}：{'；'.join(evidence)}")
    if not gate.errors:
        gate.summary = "后端与离线引擎均具备标签并集合并语义"
    return gate


# ---------------------------------------------------------------- 门禁 5


def _practice_navigation_passes_node(text: str) -> bool:
    """`/practice` 跳转必须携带 `node=`（URL 拼串或 navigate 调用两种写法）。"""
    if re.search(r"/practice[^\s\"'`]{0,200}[?&]node=", text):
        return True
    for match in re.finditer(r"/practice", text):
        window = text[max(0, match.start() - 160): match.end() + 160]
        if re.search(r"navigate\s*\(", window) and re.search(r"\bnode\s*=", window):
            return True
    return False


def _check_contains(
    gate: Gate, root: Path, rel: str, tokens: tuple[str, ...], *, any_of: bool = False
) -> None:
    text = _read_utf8(root, rel, gate)
    if text is None:
        return
    if any_of:
        if not any(token in text for token in tokens):
            gate.errors.append(f"{rel}：未引用 {', '.join(tokens)} 中的任何一个")
    else:
        missing = [token for token in tokens if token not in text]
        if missing:
            gate.errors.append(f"{rel}：缺少接线点 {', '.join(missing)}")


def check_ui_wiring(root: Path) -> Gate:
    gate = Gate(5, "UI 接线：今日浮卡 / 学练直连 / 极速模式 / AI 追问 / 自动同步")
    _check_contains(gate, root, "frontend/src/pages/DashboardPage.tsx", ("today_dock",))
    _check_contains(gate, root, "frontend/src/pages/PracticePage.tsx", ("speed_mode", "practiceShortcuts"))
    _check_contains(gate, root, "frontend/src/components/AiTutorBox.tsx", ("AI_QUICK_FOLLOWUPS",))
    _check_contains(
        gate, root, "frontend/src/components/Layout.tsx", ("autoCloudSync", "syncCloudNow"), any_of=True
    )

    studio_rel = "frontend/src/pages/KnowledgeStudioPage.tsx"
    studio = _read_utf8(root, studio_rel, gate)
    if studio is not None and not _practice_navigation_passes_node(studio):
        gate.errors.append(f"{studio_rel}：跳转 `/practice` 未携带 `node=` 参数")
    if not gate.errors:
        gate.summary = "5 处 UI 接线全部命中"
    return gate


# ---------------------------------------------------------------- 门禁 6


def check_app_routes(root: Path) -> Gate:
    gate = Gate(6, "App.tsx 零新增顶层路由")
    text = _read_utf8(root, APP_REL, gate)
    if text is None:
        return gate
    routes = len(re.findall(r"<Route\s+path=\"/", text))
    if routes == 0:
        gate.errors.append(f"{APP_REL}：未找到任何 `<Route path=\"/...` 路由声明")
    elif routes > MAX_TOP_LEVEL_ROUTES:
        gate.errors.append(
            f"{APP_REL}：顶层路由 {routes} 个，超过上限 {MAX_TOP_LEVEL_ROUTES}（疑似新增页面）"
        )
    else:
        gate.summary = f"顶层路由 {routes}/{MAX_TOP_LEVEL_ROUTES}，未新增"
    return gate


# ---------------------------------------------------------------- CLI


def _print_report(gates: list[Gate]) -> None:
    for gate in gates:
        status = "PASS" if gate.ok else "FAIL"
        suffix = f" — {gate.summary}" if gate.summary else ""
        print(f"[{status}] 门禁 {gate.number}：{gate.title}{suffix}")
        for line in gate.evidence:
            print(f"       [INFO] {line}")
        for error in gate.errors:
            for index, part in enumerate(error.splitlines()):
                print(f"       {'- ' if index == 0 else '  '}{part}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "静态校验 ZSB Studio v0.18.0 Track B 契约：契约文档、autoCloudSync "
            "调度 API、刷题快捷键纯函数、旧题标签并集合并、UI 接线与零新增路由。"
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
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo.resolve()
    if not root.is_dir():
        print(f"[FAIL] 仓库根目录不存在：{root}")
        return 1

    gates = [
        check_contract_doc(root),
        check_auto_cloud_sync(root),
        check_practice_shortcuts(root),
        check_tag_union_merge(root),
        check_ui_wiring(root),
        check_app_routes(root),
    ]
    _print_report(gates)

    failed = [gate for gate in gates if not gate.ok]
    print()
    if failed:
        total = len(gates)
        print(
            f"[FAIL] v0.18.0 契约静态校验未通过：{len(failed)}/{total} 个门禁失败"
            f"（通过 {total - len(failed)}/{total}）"
        )
        print(
            "       失败门禁："
            + "，".join(f"门禁 {gate.number}（{gate.title}）" for gate in failed)
        )
        return 1

    print(f"[PASS] v0.18.0 契约静态校验全部通过：{len(gates)}/{len(gates)} 个门禁 PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
