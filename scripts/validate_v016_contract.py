#!/usr/bin/env python3
"""ZSB Studio v0.16.0 三科历年真题与专门题型种子包（Track B）契约校验。

对应 ``docs/V016_ALL_SUBJECTS_PAST_PAPERS_AND_IMPORT_CONTRACT.md`` §2.2 - §2.5：

1. 三个种子包存在、UTF-8 可解析，并通过 ``scripts/validate_seed.py`` 的
   ``validate_package_file()`` 等价结构 / 跨表引用校验；
2. ``knowledge_nodes`` 层级铁律：先列全部 ``level: 1`` 父节点（``parent_uid``
   为 ``null``），再列 ``level: 2`` 子节点并填写精确 ``parent_uid``；父节点必须
   同包存在且为 ``level: 1``，标题与契约 §2.3 / 题型词典一致；
3. 三包全部 ``uid`` 全局唯一、符合命名规范，且不与 v0.15 高数包冲突；
4. 每科 ≥ 80 题、专项巩固题 ≥ 35 题；9 套真题卷（每科 3 套）每套 ≥ 15 题，
   套内 ``uid`` 严格升序；
5. 每道题至少 1 个 ``题型:<pattern>`` 标签，100% 命中
   ``frontend/src/data/patternTaxonomy.json`` 对应科目的 patterns，且每个
   pattern 在该科包内累计 ≥ 3 题；真题卷题额外携带对应 ``真题:<paper_key>``；
6. ``q_type`` 与 ``answer_json`` / ``options_json`` 严格合规：
   - ``single``：四选一，``{"correct": "A"}``；
   - ``multiple``：``{"correct": ["A", "C"]}`` 且答案命中选项；
   - ``judge``：``options_json`` 为 null，``{"correct": true/false}``；
   - ``fill``：``options_json`` 为 null，``{"blanks": [{"acceptable": [...]}]}``；
   - ``essay`` / ``calc``：``reference_md`` + ``scoring_points``，且与
     ``scoring_points_json`` 完全同步（后端 ``QType`` 只接受 ``calc``/``essay``，
     不接受契约文字中的 ``calculation``/``short_answer`` 别名）。

全部通过退出码 ``0``；任一失败打印具体项并返回 ``1``。

用法::

    python scripts/validate_v016_contract.py
    python scripts/validate_v016_contract.py --repo <仓库根目录>
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# Windows 控制台默认 GBK，统一用 UTF-8 输出，避免中文提示变乱码。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

TAXONOMY_REL = "frontend/src/data/patternTaxonomy.json"
V015_SEED_REL = "data/seeds/v015_math1_patterns_and_past_papers.zsb.json"
SEED_VALIDATOR_REL = "scripts/validate_seed.py"
SELF_REL = "scripts/validate_v016_contract.py"

SUBJECTS = ("english", "politics", "it_intro")
SEED_FILES = {
    code: f"data/seeds/v016_{code}_patterns_and_past_papers.zsb.json" for code in SUBJECTS
}
UID_PREFIX = {
    "english": "q-v016-english",
    "politics": "q-v016-politics",
    "it_intro": "q-v016-it",
}
UID_PATTERNS = {
    code: re.compile(rf"^{re.escape(prefix)}-(?:drill-\d{{2}}|\d{{4}}-\d{{2}})$")
    for code, prefix in UID_PREFIX.items()
}

# 契约 §2.3 的 level-1 父节点标题（顺序即目录顺序）。
PARENT_TITLES = {
    "english": {
        "node-english-ch1": "核心词汇",
        "node-english-ch2": "语法结构",
        "node-english-ch3": "阅读理解",
        "node-english-ch4": "翻译与写作",
    },
    "politics": {
        "node-politics-ch1": "马克思主义哲学",
        "node-politics-ch2": "毛泽东思想和中国特色社会主义理论体系概论",
        "node-politics-ch3": "习近平新时代中国特色社会主义思想",
        "node-politics-ch4": "时事政治与形势政策",
    },
    "it_intro": {
        "node-it-ch1": "数制与编码",
        "node-it-ch2": "计算机硬件与操作系统",
        "node-it-ch3": "计算机网络与子网划分",
        "node-it-ch4": "数据库与SQL",
        "node-it-ch5": "算法与数据结构基础",
    },
}

PAPER_KEYS = {
    "english": (
        "真题:2024河北英语",
        "真题:2023河北英语",
        "真题:2022河北英语",
    ),
    "politics": (
        "真题:2024河北政治",
        "真题:2023河北政治",
        "真题:2022河北政治",
    ),
    "it_intro": (
        "真题:2024河北信息",
        "真题:2023河北信息",
        "真题:2022河北信息",
    ),
}

MIN_QUESTIONS = 80
MIN_DRILL = 35
MIN_PER_PATTERN = 3
MIN_PAPER_SIZE = 15
PAPER_COUNT = 3
PATTERN_TAG = "题型:"
PAPER_TAG = "真题:"
VALID_QTYPES = ("single", "multiple", "judge", "fill", "essay", "calc")
LETTERS = ("A", "B", "C", "D")


@dataclass
class Outcome:
    number: int
    title: str
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    summary: str = ""
    checked: int = 0

    @property
    def ok(self) -> bool:
        return not self.errors


def _read_json(path: Path, outcome: Outcome) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        outcome.errors.append(f"{path.name}: UTF-8 JSON 解析失败（{exc}）")
        return None


def _tags(question: dict, prefix: str) -> list[str]:
    tags = question.get("tags")
    if not isinstance(tags, list):
        return []
    return [tag for tag in tags if isinstance(tag, str) and tag.startswith(prefix)]


# ---------------------------------------------------------------- 门禁 1


def check_files_and_official_schema(
    root: Path, packs: dict[str, Any]
) -> Outcome:
    outcome = Outcome(1, "三包存在性 / UTF-8 / 官方结构校验")
    if not packs:
        outcome.errors.append("三个种子包均无法解析")
        return outcome

    seed_validator = root / SEED_VALIDATOR_REL
    checker = None
    if not seed_validator.is_file():
        outcome.errors.append(f"缺少官方校验脚本: {SEED_VALIDATOR_REL}")
    else:
        try:
            spec = importlib.util.spec_from_file_location(
                "zsb_validate_seed", seed_validator
            )
            module = importlib.util.module_from_spec(spec)
            assert spec.loader is not None
            spec.loader.exec_module(module)
            checker = module.validate_package_file
        except Exception as exc:  # noqa: BLE001
            outcome.errors.append(f"无法加载 {SEED_VALIDATOR_REL}（{exc}）")

    for code in SUBJECTS:
        path = root / SEED_FILES[code]
        if not path.is_file():
            outcome.errors.append(f"缺少种子包: {SEED_FILES[code]}")
            continue
        if packs.get(code) is None:
            continue
        if checker is not None:
            try:
                official_errors = checker(path)
            except Exception as exc:  # noqa: BLE001
                official_errors = [f"官方校验异常：{exc}"]
            for error in official_errors[:10]:
                outcome.errors.append(f"{path.name}: 官方结构校验失败：{error}")

    if not outcome.errors:
        outcome.summary = "3 个包 UTF-8 可解析，官方 validate_seed 等价校验 0 错误"
    outcome.checked = len(packs)
    return outcome


# ---------------------------------------------------------------- 门禁 2


def _expected_child_parents(taxonomy: dict[str, dict], code: str) -> dict[str, str]:
    parents = PARENT_TITLES[code]
    mapping: dict[str, str] = {}
    for child_uid in taxonomy[code]["titles"]:
        for parent_uid in parents:
            if child_uid.startswith(parent_uid + "-"):
                mapping[child_uid] = parent_uid
                break
    return mapping


def check_node_hierarchy(
    root: Path, packs: dict[str, Any], taxonomy: dict[str, dict]
) -> Outcome:
    outcome = Outcome(2, "knowledge_nodes 父子层级铁律")
    for code in SUBJECTS:
        package = packs.get(code)
        if package is None:
            outcome.errors.append(f"{SEED_FILES[code]}: 缺失，无法校验节点层级")
            continue
        nodes = package.get("knowledge_nodes")
        if not isinstance(nodes, list) or not nodes:
            outcome.errors.append(f"{SEED_FILES[code]}: knowledge_nodes 必须为非空数组")
            continue

        declared: dict[str, dict] = {}
        seen_level2 = False
        for node in nodes:
            if not isinstance(node, dict):
                outcome.errors.append(f"{SEED_FILES[code]}: 节点元素必须是对象")
                continue
            uid = node.get("uid")
            level = node.get("level")
            if level not in (1, 2):
                outcome.errors.append(f"{SEED_FILES[code]}: 节点 `{uid}` 的 level 非法（{level}）")
                continue
            if level == 1:
                if seen_level2:
                    outcome.errors.append(
                        f"{SEED_FILES[code]}: level 1 父节点 `{uid}` 出现在 level 2 之后"
                    )
                if node.get("parent_uid") is not None:
                    outcome.errors.append(
                        f"{SEED_FILES[code]}: level 1 父节点 `{uid}` 的 parent_uid 必须为 null"
                    )
            else:
                seen_level2 = True
            if uid in declared:
                outcome.errors.append(f"{SEED_FILES[code]}: 节点 uid 重复 `{uid}`")
            declared[uid] = node

        expected_parents = PARENT_TITLES[code]
        for parent_uid, title in expected_parents.items():
            node = declared.get(parent_uid)
            if node is None:
                outcome.errors.append(f"{SEED_FILES[code]}: 缺少 level 1 父节点 `{parent_uid}`")
                continue
            if node.get("level") != 1:
                outcome.errors.append(f"{SEED_FILES[code]}: `{parent_uid}` 必须为 level 1")
            if node.get("parent_uid") is not None:
                outcome.errors.append(f"{SEED_FILES[code]}: `{parent_uid}` 的 parent_uid 必须为 null")
            if node.get("title") != title:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: `{parent_uid}` 标题应为 `{title}`，实际 `{node.get('title')}`"
                )

        expected_children = _expected_child_parents(taxonomy, code)
        taxonomy_titles = taxonomy[code]["titles"]
        for child_uid, parent_uid in expected_children.items():
            node = declared.get(child_uid)
            if node is None:
                outcome.errors.append(f"{SEED_FILES[code]}: 缺少 level 2 子节点 `{child_uid}`")
                continue
            if node.get("level") != 2:
                outcome.errors.append(f"{SEED_FILES[code]}: `{child_uid}` 必须为 level 2")
            if node.get("parent_uid") != parent_uid:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: `{child_uid}` 的 parent_uid 应为 `{parent_uid}`，"
                    f"实际 `{node.get('parent_uid')}`"
                )
            expected_title = taxonomy_titles.get(child_uid)
            if expected_title is not None and node.get("title") != expected_title:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: `{child_uid}` 标题应为 `{expected_title}`，"
                    f"实际 `{node.get('title')}`"
                )
            parent = declared.get(parent_uid)
            if parent is None or parent.get("level") != 1:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: `{child_uid}` 的父节点 `{parent_uid}` 不在同包或不是 level 1"
                )

        extra = set(declared) - set(expected_parents) - set(expected_children)
        if extra:
            outcome.errors.append(f"{SEED_FILES[code]}: 出现契约外节点 {sorted(extra)}")

    if not outcome.errors:
        counts = ", ".join(
            f"{code}{len(packs[code]['knowledge_nodes'])}"
            for code in SUBJECTS
            if packs.get(code)
        )
        outcome.summary = f"父节点先列、子节点 parent_uid 精确（{counts} 节点）"
    return outcome


# ---------------------------------------------------------------- 门禁 3


def check_uid_uniqueness(root: Path, packs: dict[str, Any]) -> Outcome:
    outcome = Outcome(3, "全局 UID 唯一性与命名规范")
    owners: dict[str, str] = {}

    baseline_path = root / V015_SEED_REL
    if baseline_path.is_file():
        baseline = _read_json(baseline_path, outcome)
        if isinstance(baseline, dict):
            for question in baseline.get("questions", []):
                uid = question.get("uid")
                if isinstance(uid, str):
                    owners[uid] = "v015"

    for code in SUBJECTS:
        package = packs.get(code)
        if package is None:
            continue
        pattern = UID_PATTERNS[code]
        for question in package.get("questions", []):
            uid = question.get("uid")
            if not isinstance(uid, str):
                outcome.errors.append(f"{SEED_FILES[code]}: 存在非字符串 uid")
                continue
            if not pattern.match(uid):
                outcome.errors.append(
                    f"{SEED_FILES[code]}: uid `{uid}` 不符合 {UID_PREFIX[code]}-drill-XX / 年份-XX 规范"
                )
            previous = owners.get(uid)
            if previous is not None:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: uid `{uid}` 与 {previous} 冲突"
                )
            else:
                owners[uid] = code

    if not outcome.errors:
        outcome.summary = f"{len(owners)} 个 uid 全局唯一（含 v015 基线，无冲突）"
    outcome.checked = len(owners)
    return outcome


# ---------------------------------------------------------------- 门禁 4


def check_volume_and_papers(packs: dict[str, Any]) -> Outcome:
    outcome = Outcome(4, "题量与 9 套真题卷结构")
    total_papers = 0
    for code in SUBJECTS:
        package = packs.get(code)
        if package is None:
            outcome.errors.append(f"{SEED_FILES[code]}: 缺失，无法校验题量")
            continue
        questions = [q for q in package.get("questions", []) if isinstance(q, dict)]
        if len(questions) < MIN_QUESTIONS:
            outcome.errors.append(
                f"{SEED_FILES[code]}: 题目 {len(questions)} 题，契约要求 ≥ {MIN_QUESTIONS}"
            )
        drills = [q for q in questions if not _tags(q, PAPER_TAG)]
        if len(drills) < MIN_DRILL:
            outcome.errors.append(
                f"{SEED_FILES[code]}: 专项巩固题 {len(drills)} 题，契约要求 ≥ {MIN_DRILL}"
            )

        paper_tags = Counter(
            tag for q in questions for tag in _tags(q, PAPER_TAG)
        )
        unknown = set(paper_tags) - set(PAPER_KEYS[code])
        if unknown:
            outcome.errors.append(f"{SEED_FILES[code]}: 出现契约外套卷标签 {sorted(unknown)}")
        for key in PAPER_KEYS[code]:
            rows = [q for q in questions if key in _tags(q, PAPER_TAG)]
            total_papers += 1
            if len(rows) < MIN_PAPER_SIZE:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: 套卷 `{key}` 仅 {len(rows)} 题，要求 ≥ {MIN_PAPER_SIZE}"
                )
            uids = [q.get("uid") for q in rows]
            if uids != sorted(uids):
                outcome.errors.append(f"{SEED_FILES[code]}: 套卷 `{key}` 的 uid 未严格升序")
            for question in rows:
                extra = [t for t in _tags(question, PAPER_TAG) if t != key]
                if extra:
                    outcome.errors.append(
                        f"{SEED_FILES[code]}: 套卷题 `{question.get('uid')}` 混入其他真题标签 {extra}"
                    )

    if not outcome.errors:
        outcome.summary = f"3 科各 ≥ {MIN_QUESTIONS} 题、专项 ≥ {MIN_DRILL} 题；{total_papers} 套卷各 ≥ 15 题"
    outcome.checked = total_papers
    return outcome


# ---------------------------------------------------------------- 门禁 5


def check_pattern_tags(
    packs: dict[str, Any], taxonomy: dict[str, dict]
) -> Outcome:
    outcome = Outcome(5, "题型标签 100% 命中与全量覆盖")
    for code in SUBJECTS:
        package = packs.get(code)
        if package is None:
            outcome.errors.append(f"{SEED_FILES[code]}: 缺失，无法校验题型标签")
            continue
        valid_patterns = set(taxonomy[code]["patterns"])
        counts: Counter[str] = Counter()
        for question in package.get("questions", []):
            if not isinstance(question, dict):
                continue
            uid = question.get("uid", "<无 uid>")
            patterns = _tags(question, PATTERN_TAG)
            papers = _tags(question, PAPER_TAG)
            if not patterns:
                outcome.errors.append(f"{SEED_FILES[code]}: 题目 `{uid}` 缺少 `题型:` 标签")
            if len(patterns) > 1:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: 题目 `{uid}` 含 {len(patterns)} 个 `题型:` 标签（只允许 1 个）"
                )
            if len(papers) > 1:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: 题目 `{uid}` 含 {len(papers)} 个 `真题:` 标签（只允许 1 个）"
                )
            for tag in patterns:
                pattern = tag[len(PATTERN_TAG):]
                if pattern not in valid_patterns:
                    outcome.errors.append(
                        f"{SEED_FILES[code]}: 题目 `{uid}` 的题型 `{pattern}` 不在词典中"
                    )
                else:
                    counts[pattern] += 1
            for tag in papers:
                if tag not in PAPER_KEYS[code]:
                    outcome.errors.append(
                        f"{SEED_FILES[code]}: 题目 `{uid}` 的真题标签 `{tag}` 不在契约清单中"
                    )
            node_uid = question.get("node_uid")
            if node_uid not in taxonomy[code]["titles"]:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: 题目 `{uid}` 的 node_uid `{node_uid}` 不在词典章节内"
                )

        for pattern in valid_patterns:
            if counts.get(pattern, 0) < MIN_PER_PATTERN:
                outcome.errors.append(
                    f"{SEED_FILES[code]}: 题型 `{pattern}` 仅 {counts.get(pattern, 0)} 题，"
                    f"契约要求 ≥ {MIN_PER_PATTERN} 题"
                )

    if not outcome.errors:
        outcome.summary = (
            f"3 科题型标签全部命中词典；"
            + "，".join(f"{code} {len(taxonomy[code]['patterns'])} 个题型均 ≥3 题" for code in SUBJECTS)
        )
    return outcome


# ---------------------------------------------------------------- 门禁 6


def _check_single(question: dict, uid: str, label: str) -> list[str]:
    errors: list[str] = []
    options = question.get("options_json")
    answer = question.get("answer_json")
    if not isinstance(options, dict) or set(options) != set(LETTERS):
        errors.append(f"{label}: 单选题 `{uid}` 的 options_json 必须恰含 A/B/C/D")
        return errors
    if any(not isinstance(value, str) or not value.strip() for value in options.values()):
        errors.append(f"{label}: 单选题 `{uid}` 存在空选项")
    if not isinstance(answer, dict) or set(answer) != {"correct"}:
        errors.append(f"{label}: 单选题 `{uid}` 的 answer_json 必须只含 correct")
        return errors
    if answer.get("correct") not in options:
        errors.append(f"{label}: 单选题 `{uid}` 的 correct 未命中选项")
    if question.get("scoring_points_json"):
        errors.append(f"{label}: 单选题 `{uid}` 的 scoring_points_json 应为空")
    return errors


def _check_multiple(question: dict, uid: str, label: str) -> list[str]:
    errors: list[str] = []
    options = question.get("options_json")
    answer = question.get("answer_json")
    if not isinstance(options, dict) or len(options) < 3:
        errors.append(f"{label}: 多选题 `{uid}` 的 options_json 至少 3 个选项")
        return errors
    if any(not isinstance(value, str) or not value.strip() for value in options.values()):
        errors.append(f"{label}: 多选题 `{uid}` 存在空选项")
    if not isinstance(answer, dict) or set(answer) != {"correct"}:
        errors.append(f"{label}: 多选题 `{uid}` 的 answer_json 必须只含 correct")
        return errors
    correct = answer.get("correct")
    if not isinstance(correct, list) or len(correct) < 2:
        errors.append(f"{label}: 多选题 `{uid}` 的 correct 必须为至少 2 项的数组")
        return errors
    if len(set(correct)) != len(correct):
        errors.append(f"{label}: 多选题 `{uid}` 的 correct 存在重复项")
    for letter in correct:
        if letter not in options:
            errors.append(f"{label}: 多选题 `{uid}` 的答案 `{letter}` 未命中选项")
    if question.get("scoring_points_json"):
        errors.append(f"{label}: 多选题 `{uid}` 的 scoring_points_json 应为空")
    return errors


def _check_judge(question: dict, uid: str, label: str) -> list[str]:
    errors: list[str] = []
    if question.get("options_json") not in (None, {}):
        errors.append(f"{label}: 判断题 `{uid}` 的 options_json 必须为 null")
    answer = question.get("answer_json")
    if not isinstance(answer, dict) or set(answer) != {"correct"}:
        errors.append(f"{label}: 判断题 `{uid}` 的 answer_json 必须只含 correct")
        return errors
    if not isinstance(answer.get("correct"), bool):
        errors.append(f"{label}: 判断题 `{uid}` 的 correct 必须为布尔值")
    if question.get("scoring_points_json"):
        errors.append(f"{label}: 判断题 `{uid}` 的 scoring_points_json 应为空")
    return errors


def _check_fill(question: dict, uid: str, label: str) -> list[str]:
    errors: list[str] = []
    if question.get("options_json") not in (None, {}):
        errors.append(f"{label}: 填空题 `{uid}` 的 options_json 必须为 null")
    answer = question.get("answer_json")
    if not isinstance(answer, dict) or set(answer) != {"blanks"}:
        errors.append(f"{label}: 填空题 `{uid}` 的 answer_json 必须只含 blanks")
        return errors
    blanks = answer.get("blanks")
    if not isinstance(blanks, list) or not blanks:
        errors.append(f"{label}: 填空题 `{uid}` 的 blanks 必须为非空数组")
        return errors
    for index, blank in enumerate(blanks, start=1):
        if not isinstance(blank, dict):
            errors.append(f"{label}: 填空题 `{uid}` 第 {index} 空必须是对象")
            continue
        if set(blank) - {"acceptable", "case_sensitive"}:
            errors.append(f"{label}: 填空题 `{uid}` 第 {index} 空存在未知字段")
        acceptable = blank.get("acceptable")
        if not isinstance(acceptable, list) or not acceptable:
            errors.append(f"{label}: 填空题 `{uid}` 第 {index} 空 acceptable 必须为非空数组")
            continue
        if any(not isinstance(item, str) or not item.strip() for item in acceptable):
            errors.append(f"{label}: 填空题 `{uid}` 第 {index} 空 acceptable 存在空字符串")
        if "case_sensitive" in blank and not isinstance(blank["case_sensitive"], bool):
            errors.append(f"{label}: 填空题 `{uid}` 第 {index} 空 case_sensitive 必须为布尔值")
    if question.get("scoring_points_json"):
        errors.append(f"{label}: 填空题 `{uid}` 的 scoring_points_json 应为空")
    return errors


def _check_essay(question: dict, uid: str, label: str) -> list[str]:
    errors: list[str] = []
    if question.get("options_json") not in (None, {}):
        errors.append(f"{label}: 主观题 `{uid}` 的 options_json 必须为 null")
    answer = question.get("answer_json")
    if not isinstance(answer, dict) or set(answer) != {"reference_md", "scoring_points"}:
        errors.append(f"{label}: 主观题 `{uid}` 的 answer_json 必须含 reference_md 与 scoring_points")
        return errors
    reference = answer.get("reference_md")
    if not isinstance(reference, str) or len(reference.strip()) < 10:
        errors.append(f"{label}: 主观题 `{uid}` 的 reference_md 过短或为空")
    points = answer.get("scoring_points")
    synced = question.get("scoring_points_json")
    if not isinstance(points, list) or not points:
        errors.append(f"{label}: 主观题 `{uid}` 的 scoring_points 必须为非空数组")
        return errors
    if points != synced:
        errors.append(f"{label}: 主观题 `{uid}` 的 scoring_points 与 scoring_points_json 不同步")
    total = 0.0
    for index, point in enumerate(points, start=1):
        tag = f"{label}: 主观题 `{uid}` 第 {index} 个评分点"
        if not isinstance(point, dict) or not {"keyword", "score"} <= set(point):
            errors.append(f"{tag} 必须包含 keyword 与 score")
            continue
        if set(point) - {"keyword", "score", "description"}:
            errors.append(f"{tag} 存在未知字段")
        if not isinstance(point.get("keyword"), str) or not point["keyword"].strip():
            errors.append(f"{tag} 的 keyword 为空")
        score = point.get("score")
        if not isinstance(score, (int, float)) or isinstance(score, bool) or score <= 0:
            errors.append(f"{tag} 的 score 必须为正数")
        else:
            total += float(score)
        if "description" in point and not isinstance(point["description"], str):
            errors.append(f"{tag} 的 description 必须为字符串")
    if total <= 0:
        errors.append(f"{label}: 主观题 `{uid}` 的评分点总分必须大于 0")
    return errors


def check_answer_formats(packs: dict[str, Any]) -> Outcome:
    outcome = Outcome(6, "q_type / answer_json / options_json 严格合规")
    for code in SUBJECTS:
        package = packs.get(code)
        if package is None:
            outcome.errors.append(f"{SEED_FILES[code]}: 缺失，无法校验答案格式")
            continue
        label = SEED_FILES[code]
        for question in package.get("questions", []):
            if not isinstance(question, dict):
                outcome.errors.append(f"{label}: questions 元素必须是对象")
                continue
            uid = question.get("uid", "<无 uid>")
            q_type = question.get("q_type")
            if q_type not in VALID_QTYPES:
                outcome.errors.append(
                    f"{label}: 题目 `{uid}` 的 q_type `{q_type}` 非法（仅允许 {', '.join(VALID_QTYPES)}）"
                )
                continue
            if q_type == "single":
                outcome.errors.extend(_check_single(question, uid, label))
            elif q_type == "multiple":
                outcome.errors.extend(_check_multiple(question, uid, label))
            elif q_type == "judge":
                outcome.errors.extend(_check_judge(question, uid, label))
            elif q_type == "fill":
                outcome.errors.extend(_check_fill(question, uid, label))
            else:
                outcome.errors.extend(_check_essay(question, uid, label))

            stem = question.get("stem_md")
            analysis = question.get("analysis_md")
            if not isinstance(stem, str) or not stem.strip():
                outcome.errors.append(f"{label}: 题目 `{uid}` 的 stem_md 为空")
            if not isinstance(analysis, str) or not analysis.strip():
                outcome.errors.append(f"{label}: 题目 `{uid}` 的 analysis_md 为空")

    if not outcome.errors:
        outcome.summary = f"三科全部题目答案结构与 scoring_points 同步合规"
    return outcome


# ---------------------------------------------------------------- 门禁 7


def check_subject_declarations(
    root: Path, packs: dict[str, Any], taxonomy: dict[str, dict]
) -> Outcome:
    outcome = Outcome(7, "包元信息与科目声明")
    expected_names = {"english": "英语", "politics": "政治", "it_intro": "信息技术导论"}
    taxonomy_names = {
        code: taxonomy[code]["name"] for code in SUBJECTS if "name" in taxonomy[code]
    }
    for code in SUBJECTS:
        package = packs.get(code)
        if package is None:
            continue
        label = SEED_FILES[code]
        if package.get("schema_version") != "1.0":
            outcome.errors.append(f"{label}: schema_version 必须为 \"1.0\"")
        if not isinstance(package.get("exported_at"), str):
            outcome.errors.append(f"{label}: 缺少 exported_at")
        subjects = package.get("subjects")
        if not isinstance(subjects, list) or len(subjects) != 1:
            outcome.errors.append(f"{label}: subjects 必须恰含 1 个科目")
            continue
        subject = subjects[0]
        if subject.get("code") != code:
            outcome.errors.append(f"{label}: subjects[0].code 应为 `{code}`")
        name = expected_names[code]
        if taxonomy_names.get(code) and taxonomy_names[code] != name:
            outcome.errors.append(
                f"{label}: 词典科目名 `{taxonomy_names[code]}` 与契约 `{name}` 不一致"
            )
        if subject.get("name") not in (name, taxonomy_names.get(code)):
            outcome.errors.append(f"{label}: subjects[0].name 应为 `{name}`")
        meta = package.get("meta")
        if not isinstance(meta, dict) or not isinstance(meta.get("title"), str):
            outcome.errors.append(f"{label}: meta.title 缺失")

    if not outcome.errors:
        outcome.summary = "3 个包 schema_version / 科目声明 / meta 均合规"
    return outcome


# ---------------------------------------------------------------- CLI


def _print_report(outcomes: list[Outcome]) -> None:
    for outcome in outcomes:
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
            "静态校验 ZSB v0.16.0 Track B 交付物：英语 / 政治 / 信息技术导论三个种子包的"
            "知识节点层级、UID 唯一性、题量、9 套真题卷、题型标签与答案格式。"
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


def load_taxonomy(root: Path) -> dict[str, dict]:
    data = json.loads((root / TAXONOMY_REL).read_text(encoding="utf-8"))
    result: dict[str, dict] = {}
    for subject in data["subjects"]:
        patterns: list[str] = []
        titles: dict[str, str] = {}
        for chapter in subject["chapters"]:
            titles[chapter["node_uid"]] = chapter["node_title"]
            patterns.extend(chapter["patterns"])
        result[subject["subject_code"]] = {
            "name": subject.get("subject_name"),
            "patterns": patterns,
            "titles": titles,
        }
    return result


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo.resolve()

    taxonomy = load_taxonomy(root)
    packs: dict[str, Any] = {}
    load_errors: list[str] = []
    for code in SUBJECTS:
        path = root / SEED_FILES[code]
        if not path.is_file():
            load_errors.append(f"缺少种子包: {SEED_FILES[code]}")
            continue
        try:
            packs[code] = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            load_errors.append(f"{SEED_FILES[code]}: JSON 解析失败（{exc}）")

    outcomes = [
        check_files_and_official_schema(root, packs),
        check_node_hierarchy(root, packs, taxonomy),
        check_uid_uniqueness(root, packs),
        check_volume_and_papers(packs),
        check_pattern_tags(packs, taxonomy),
        check_answer_formats(packs),
        check_subject_declarations(root, packs, taxonomy),
    ]
    for error in load_errors:
        outcomes[0].errors.append(error)

    _print_report(outcomes)

    failed = [outcome for outcome in outcomes if not outcome.ok]
    if failed:
        total_errors = sum(len(outcome.errors) for outcome in failed)
        print(
            f"[FAIL] v0.16 Track B 契约校验未通过：{total_errors} 项失败，"
            f"涉及门禁 {', '.join(str(outcome.number) for outcome in failed)}"
        )
        return 1

    warnings = sum(len(outcome.warnings) for outcome in outcomes)
    suffix = f"（{warnings} 条非阻塞提示）" if warnings else ""
    print(f"[PASS] v0.16 Track B 契约校验全部通过{suffix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
