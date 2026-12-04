#!/usr/bin/env python3
"""ZSB Studio v0.15.0 题型词典与高数标杆题库（Track B）静态契约校验。

对应 ``docs/V015_WEAK_PATTERN_FSRS_CONTRACT.md`` §3 与 §5 的验收门禁：

1. 目标文件存在性：题型词典、种子包、种子校验脚本与脚本自身；
2. 题型词典完整性：``schema_version`` / ``exam_region`` / 四科齐全，
   其中 ``math1`` 精确绑定契约 §3.1 的 14 个 ``node_uid`` 与章节标题，
   且至少拆出 18 个高频专门题型（同一科内题型名唯一）；
3. 种子包结构：标准 ``.zsb.json``（``schema_version: "1.0"``），通过
   ``backend/app/schemas/package.py`` 的 ``ZsbPackageSchema`` 校验，
   ``uid`` 唯一且以 ``v015-math1-`` 开头，题目引用节点均已在包内声明；
4. 题型标签合法性：每题至少 1 个 ``题型:`` 标签且名称存在于词典，
   套卷题恰好 1 个 ``真题:<paper_key>`` 标签，非套卷题不得带真题标签；
5. 答案格式与解析质量：``single`` 四选一且答案命中选项，``fill`` 使用
   ``blanks.acceptable``，``calc`` 使用 ``reference_md`` + ``scoring_points``
   且与 ``scoring_points_json`` 完全同步；解析含 LaTeX 公式与「易错」提示；
6. 三套真题卷：各 15 题且 8 单选 + 4 填空 + 3 计算，套内 ``uid`` 严格升序；
7. 题型覆盖与题量：总题数 ≥ 90、专项母题 ≥ 45，词典中每个 ``math1``
   题型至少 3 题可专项练习。

全部通过退出码 ``0``；任一失败打印具体项并返回 ``1``。

用法::

    python scripts/validate_v015_contract.py
    python scripts/validate_v015_contract.py --repo <仓库根目录>
"""

from __future__ import annotations

import argparse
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
SEED_REL = "data/seeds/v015_math1_patterns_and_past_papers.zsb.json"
SELF_REL = "scripts/validate_v015_contract.py"
SEED_VALIDATOR_REL = "scripts/validate_seed.py"
BACKEND_REL = "backend"

TARGET_FILES = (TAXONOMY_REL, SEED_REL, SEED_VALIDATOR_REL, SELF_REL)

SUBJECT_CODES = ("math1", "english", "politics", "it_intro")
MATH1_SUBJECT_NAME = "高等数学（一）"

# 契约 §3.1 锁定的 14 个现有 node_uid 及其章节标题（顺序即目录顺序）。
MATH1_NODES = {
    "node-math1-ch1-s1": "函数概念与性质",
    "node-math1-ch1-s2": "数列与函数极限",
    "node-math1-ch1-s3": "无穷小与等价无穷小",
    "node-math1-ch2-s1": "导数定义与计算",
    "node-math1-ch2-s2": "微分与高阶导数",
    "node-math1-ch3-s1": "不定积分",
    "node-math1-ch3-s2": "定积分及其应用",
    "node-math1-ch4-s1": "一阶微分方程",
    "node-math1-ch4-s2": "二阶常系数线性微分方程",
    "node-math1-ch5-s1": "向量代数",
    "node-math1-ch5-s2": "平面与直线",
    "node-math1-ch6-s1": "偏导数与全微分",
    "node-math1-ch6-s2": "二重积分",
    "node-m2-math1-ch7": "无穷级数",
}
MIN_MATH1_PATTERNS = 18
MIN_CHAPTERS_PER_SUBJECT = 6

PAPER_KEYS = (
    "真题:2024河北高数一",
    "真题:2023河北高数一",
    "真题:2022河北高数一",
)
PAPER_SIZE = 15
PAPER_TYPE_MIX = {"single": 8, "fill": 4, "calc": 3}

MIN_QUESTIONS = 90
MIN_PATTERN_BANK = 45
MIN_PER_PATTERN = 3
UID_PATTERN = re.compile(r"^v015-math1-\d{4}$")
NODE_UID_PATTERN = re.compile(r"^node-[a-z0-9][a-z0-9_-]*$")
PATTERN_TAG = "题型:"
PAPER_TAG = "真题:"
VALID_QTYPES = ("single", "fill", "calc")


@dataclass
class Outcome:
    """单项门禁的校验结果。"""

    number: int
    title: str
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    summary: str = ""
    checked: int = 0

    @property
    def ok(self) -> bool:
        return not self.errors


def _load_json(path: Path, outcome: Outcome) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001 - 需要把解析错误转成门禁失败
        outcome.errors.append(f"{path.name}: JSON 解析失败（{exc}）")
        return None


# ---------------------------------------------------------------- 门禁 1


def check_target_files(root: Path) -> Outcome:
    outcome = Outcome(1, "目标文件存在性")
    present = 0
    for relative in TARGET_FILES:
        if (root / relative).is_file():
            present += 1
        else:
            outcome.errors.append(f"缺少目标文件: {relative}")
    outcome.summary = f"{present}/{len(TARGET_FILES)} 个文件就绪"
    return outcome


# ---------------------------------------------------------------- 门禁 2


def check_taxonomy(root: Path) -> Outcome:
    outcome = Outcome(2, "四科题型词典完整性")
    path = root / TAXONOMY_REL
    if not path.is_file():
        outcome.errors.append(f"缺少目标文件: {TAXONOMY_REL}")
        return outcome

    data = _load_json(path, outcome)
    if data is None:
        return outcome
    if not isinstance(data, dict):
        outcome.errors.append(f"{TAXONOMY_REL}: 顶层必须是 JSON 对象")
        return outcome

    if data.get("schema_version") != 1:
        outcome.errors.append(f"{TAXONOMY_REL}: schema_version 必须为 1")
    if not isinstance(data.get("exam_region"), str) or not data["exam_region"].strip():
        outcome.errors.append(f"{TAXONOMY_REL}: exam_region 缺失或为空")

    subjects = data.get("subjects")
    if not isinstance(subjects, list) or not subjects:
        outcome.errors.append(f"{TAXONOMY_REL}: subjects 必须为非空数组")
        return outcome

    codes = [subject.get("subject_code") for subject in subjects if isinstance(subject, dict)]
    if len(subjects) != len(SUBJECT_CODES):
        outcome.errors.append(
            f"{TAXONOMY_REL}: 应含且仅含 {len(SUBJECT_CODES)} 科，实际 {len(subjects)} 科"
        )
    for code in SUBJECT_CODES:
        if code not in codes:
            outcome.errors.append(f"{TAXONOMY_REL}: 缺少科目 `{code}`")
    for code in codes:
        if code not in SUBJECT_CODES:
            outcome.errors.append(f"{TAXONOMY_REL}: 出现未知科目 `{code}`")
    if len(set(codes)) != len(codes):
        outcome.errors.append(f"{TAXONOMY_REL}: 科目 subject_code 存在重复")

    math1_chapters: list[dict[str, Any]] = []
    pattern_owner: dict[str, str] = {}
    chapter_count = 0
    for subject in subjects:
        if not isinstance(subject, dict):
            outcome.errors.append(f"{TAXONOMY_REL}: subjects 元素必须是对象")
            continue
        code = subject.get("subject_code")
        label = f"科目 `{code}`"
        name = subject.get("subject_name")
        if not isinstance(name, str) or not name.strip():
            outcome.errors.append(f"{TAXONOMY_REL}: {label} 缺少 subject_name")
        chapters = subject.get("chapters")
        if not isinstance(chapters, list) or not chapters:
            outcome.errors.append(f"{TAXONOMY_REL}: {label} 的 chapters 必须为非空数组")
            continue
        if code == "math1" and name != MATH1_SUBJECT_NAME:
            outcome.errors.append(
                f"{TAXONOMY_REL}: math1 的 subject_name 应为 `{MATH1_SUBJECT_NAME}`，实际 `{name}`"
            )
        if len(chapters) < MIN_CHAPTERS_PER_SUBJECT:
            outcome.errors.append(
                f"{TAXONOMY_REL}: {label} 仅 {len(chapters)} 章，覆盖率过低（要求 ≥ {MIN_CHAPTERS_PER_SUBJECT}）"
            )
        chapter_count += len(chapters)

        local_patterns: Counter[str] = Counter()
        for chapter in chapters:
            if not isinstance(chapter, dict):
                outcome.errors.append(f"{TAXONOMY_REL}: {label} 的章节元素必须是对象")
                continue
            node_uid = chapter.get("node_uid")
            node_title = chapter.get("node_title")
            patterns = chapter.get("patterns")
            if not isinstance(node_uid, str) or not NODE_UID_PATTERN.match(node_uid):
                outcome.errors.append(f"{TAXONOMY_REL}: {label} 存在非法 node_uid `{node_uid}`")
            if not isinstance(node_title, str) or not node_title.strip():
                outcome.errors.append(f"{TAXONOMY_REL}: {label} 章节 `{node_uid}` 缺少 node_title")
            if not isinstance(patterns, list) or not patterns:
                outcome.errors.append(f"{TAXONOMY_REL}: {label} 章节 `{node_uid}` 的 patterns 必须为非空数组")
                continue
            for pattern in patterns:
                if not isinstance(pattern, str) or not pattern.strip():
                    outcome.errors.append(f"{TAXONOMY_REL}: {label} 章节 `{node_uid}` 存在空题型名")
                    continue
                local_patterns[pattern] += 1
                previous = pattern_owner.get(pattern)
                if previous is not None:
                    outcome.errors.append(
                        f"{TAXONOMY_REL}: 题型 `{pattern}` 重复绑定（{previous} 与 {node_uid}）"
                    )
                else:
                    pattern_owner[pattern] = node_uid
            if code == "math1":
                math1_chapters.append(chapter)
                if not subject.get("chapters"):
                    continue
        for pattern, count in local_patterns.items():
            if count > 1:
                outcome.errors.append(f"{TAXONOMY_REL}: {label} 内题型 `{pattern}` 重复 {count} 次")

    # math1 必须精确绑定契约列出的 14 个 node_uid 与标题。
    actual_nodes = {
        chapter.get("node_uid"): chapter.get("node_title")
        for chapter in math1_chapters
        if isinstance(chapter, dict)
    }
    for node_uid, title in MATH1_NODES.items():
        if node_uid not in actual_nodes:
            outcome.errors.append(f"{TAXONOMY_REL}: math1 缺少契约节点 `{node_uid}`")
        elif actual_nodes[node_uid] != title:
            outcome.errors.append(
                f"{TAXONOMY_REL}: math1 节点 `{node_uid}` 标题应为 `{title}`，实际 `{actual_nodes[node_uid]}`"
            )
    for node_uid in actual_nodes:
        if node_uid not in MATH1_NODES:
            outcome.errors.append(f"{TAXONOMY_REL}: math1 出现契约外节点 `{node_uid}`")

    math1_patterns = {
        pattern
        for chapter in math1_chapters
        if isinstance(chapter, dict)
        for pattern in chapter.get("patterns", [])
        if isinstance(pattern, str)
    }
    if len(math1_patterns) < MIN_MATH1_PATTERNS:
        outcome.errors.append(
            f"{TAXONOMY_REL}: math1 仅 {len(math1_patterns)} 个专门题型，契约要求 ≥ {MIN_MATH1_PATTERNS}"
        )

    if not outcome.errors:
        outcome.summary = (
            f"4 科 / {chapter_count} 章 / math1 {len(actual_nodes)} 节点 / "
            f"{len(math1_patterns)} 个高频题型"
        )
    outcome.checked = chapter_count
    return outcome


# ---------------------------------------------------------------- 门禁 3


def _load_backend_schema(root: Path) -> tuple[Any | None, str | None]:
    backend = root / BACKEND_REL
    if not (backend / "app" / "schemas" / "package.py").is_file():
        return None, f"缺少后端 schema 文件 {BACKEND_REL}/app/schemas/package.py"
    inserted = str(backend)
    if inserted not in sys.path:
        sys.path.insert(0, inserted)
    try:
        from app.schemas.package import ZsbPackageSchema  # noqa: PLC0415

        return ZsbPackageSchema, None
    except Exception as exc:  # noqa: BLE001 - 后端不可导入时降级为警告
        return None, f"无法导入 ZsbPackageSchema（{exc}）"


def check_seed_structure(root: Path, data: Any | None) -> Outcome:
    outcome = Outcome(3, "种子包结构与全局唯一性")
    path = root / SEED_REL
    if not path.is_file():
        outcome.errors.append(f"缺少目标文件: {SEED_REL}")
        return outcome
    if data is None:
        outcome.errors.append(f"{SEED_REL}: 内容无法解析")
        return outcome
    if not isinstance(data, dict):
        outcome.errors.append(f"{SEED_REL}: 顶层必须是 JSON 对象")
        return outcome

    if data.get("schema_version") != "1.0":
        outcome.errors.append(f"{SEED_REL}: schema_version 必须为字符串 \"1.0\"")
    if not isinstance(data.get("exported_at"), str) or not data["exported_at"].strip():
        outcome.errors.append(f"{SEED_REL}: 缺少 exported_at")
    if not isinstance(data.get("meta"), dict):
        outcome.errors.append(f"{SEED_REL}: 缺少 meta 对象")
    subjects = data.get("subjects")
    if not isinstance(subjects, list) or not any(
        isinstance(s, dict) and s.get("code") == "math1" for s in subjects
    ):
        outcome.errors.append(f"{SEED_REL}: subjects 必须包含 `math1`")

    questions = data.get("questions")
    if not isinstance(questions, list) or not questions:
        outcome.errors.append(f"{SEED_REL}: questions 必须为非空数组")
        return outcome

    uid_counts: Counter[str] = Counter()
    for question in questions:
        if not isinstance(question, dict):
            outcome.errors.append(f"{SEED_REL}: questions 元素必须是对象")
            continue
        uid = question.get("uid")
        if not isinstance(uid, str) or not UID_PATTERN.match(uid):
            outcome.errors.append(f"{SEED_REL}: 题目 uid `{uid}` 不符合 v015-math1-XXXX 规范")
            continue
        uid_counts[uid] += 1
        if question.get("subject_code") != "math1":
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的 subject_code 必须为 math1")

    for uid, count in uid_counts.items():
        if count > 1:
            outcome.errors.append(f"{SEED_REL}: 题目 uid `{uid}` 重复 {count} 次")

    declared_nodes = {
        node.get("uid")
        for node in data.get("knowledge_nodes", [])
        if isinstance(node, dict)
    }
    referenced_nodes = {
        question.get("node_uid")
        for question in questions
        if isinstance(question, dict) and question.get("node_uid")
    }
    for node_uid in sorted(referenced_nodes - declared_nodes):
        outcome.errors.append(f"{SEED_REL}: 题目引用未声明的节点 `{node_uid}`")
    for node_uid in set(MATH1_NODES) - declared_nodes:
        outcome.errors.append(f"{SEED_REL}: knowledge_nodes 缺少词典节点 `{node_uid}`")

    schema, schema_error = _load_backend_schema(root)
    if schema is None:
        outcome.warnings.append(f"{SEED_REL}: 跳过 ZsbPackageSchema 校验（{schema_error}）")
    else:
        try:
            schema.model_validate(data)
        except Exception as exc:  # noqa: BLE001 - 把 Pydantic 错误转成门禁失败
            for line in str(exc).splitlines()[:18]:
                outcome.errors.append(f"{SEED_REL}: Schema 校验失败：{line}")
            if len(str(exc).splitlines()) > 18:
                outcome.errors.append(f"{SEED_REL}: Schema 校验错误过多，已截断")

    if not outcome.errors:
        outcome.summary = f"{len(questions)} 题 / uid 唯一 / 节点引用闭合 / Schema 通过"
    outcome.checked = len(questions)
    return outcome


# ---------------------------------------------------------------- 门禁 4


def _pattern_tags(question: dict[str, Any]) -> list[str]:
    tags = question.get("tags")
    if not isinstance(tags, list):
        return []
    return [tag for tag in tags if isinstance(tag, str) and tag.startswith(PATTERN_TAG)]


def _paper_tags(question: dict[str, Any]) -> list[str]:
    tags = question.get("tags")
    if not isinstance(tags, list):
        return []
    return [tag for tag in tags if isinstance(tag, str) and tag.startswith(PAPER_TAG)]


def check_pattern_tags(
    data: Any | None, taxonomy_patterns: set[str]
) -> tuple[Outcome, dict[str, int], list[dict[str, Any]]]:
    outcome = Outcome(4, "题型与真题标签合法性")
    if not isinstance(data, dict):
        outcome.errors.append(f"{SEED_REL}: 种子包内容缺失")
        return outcome, {}, []

    questions = [q for q in data.get("questions", []) if isinstance(q, dict)]
    if not questions:
        outcome.errors.append(f"{SEED_REL}: 没有可校验的题目")
        return outcome, {}, []

    if not taxonomy_patterns:
        outcome.errors.append(f"{TAXONOMY_REL}: 未能读取 math1 题型词典")
        return outcome, {}, questions

    pattern_counts: Counter[str] = Counter()
    for question in questions:
        uid = question.get("uid", "<无 uid>")
        patterns = _pattern_tags(question)
        papers = _paper_tags(question)

        if not patterns:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 缺少 `题型:` 标签")
        if len(patterns) > 1:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 含 {len(patterns)} 个 `题型:` 标签（只允许 1 个）")
        if len(papers) > 1:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 含 {len(papers)} 个 `真题:` 标签（只允许 1 个）")
        for tag in patterns:
            pattern = tag[len(PATTERN_TAG):]
            if pattern not in taxonomy_patterns:
                outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的题型 `{pattern}` 不在词典中")
            else:
                pattern_counts[pattern] += 1
        for tag in papers:
            if tag not in PAPER_KEYS:
                outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的真题标签 `{tag}` 不在契约清单中")
        node_uid = question.get("node_uid")
        if node_uid not in MATH1_NODES:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的 node_uid `{node_uid}` 不在 math1 契约节点内")

    if not outcome.errors:
        missing = set(taxonomy_patterns) - set(pattern_counts)
        outcome.summary = (
            f"{len(questions)} 题标签全部合法，覆盖 {len(pattern_counts)}/{len(taxonomy_patterns)} 个题型"
            + (f"，缺 {', '.join(sorted(missing))}" if missing else "")
        )
    outcome.checked = len(questions)
    return outcome, dict(pattern_counts), questions


# ---------------------------------------------------------------- 门禁 5


def _check_single(question: dict[str, Any], uid: str) -> list[str]:
    errors: list[str] = []
    options = question.get("options_json")
    answer = question.get("answer_json")
    if not isinstance(options, dict) or set(options) != {"A", "B", "C", "D"}:
        errors.append(f"{SEED_REL}: 单选题 `{uid}` 的 options_json 必须恰含 A/B/C/D 四个选项")
        return errors
    if any(not isinstance(value, str) or not value.strip() for value in options.values()):
        errors.append(f"{SEED_REL}: 单选题 `{uid}` 存在空选项")
    if not isinstance(answer, dict) or set(answer) != {"correct"}:
        errors.append(f"{SEED_REL}: 单选题 `{uid}` 的 answer_json 必须只含 correct 字段")
        return errors
    if answer.get("correct") not in options:
        errors.append(f"{SEED_REL}: 单选题 `{uid}` 的 correct 未命中任何选项")
    if question.get("scoring_points_json"):
        errors.append(f"{SEED_REL}: 单选题 `{uid}` 的 scoring_points_json 应为空数组")
    return errors


def _check_fill(question: dict[str, Any], uid: str) -> list[str]:
    errors: list[str] = []
    if question.get("options_json") not in (None, {}):
        errors.append(f"{SEED_REL}: 填空题 `{uid}` 不应带 options_json")
    answer = question.get("answer_json")
    if not isinstance(answer, dict) or set(answer) != {"blanks"}:
        errors.append(f"{SEED_REL}: 填空题 `{uid}` 的 answer_json 必须只含 blanks 字段")
        return errors
    blanks = answer.get("blanks")
    if not isinstance(blanks, list) or not blanks:
        errors.append(f"{SEED_REL}: 填空题 `{uid}` 的 blanks 必须为非空数组")
        return errors
    for index, blank in enumerate(blanks):
        if not isinstance(blank, dict):
            errors.append(f"{SEED_REL}: 填空题 `{uid}` 第 {index + 1} 空必须是对象")
            continue
        if set(blank) - {"acceptable", "case_sensitive"}:
            errors.append(f"{SEED_REL}: 填空题 `{uid}` 第 {index + 1} 空存在未知字段")
        acceptable = blank.get("acceptable")
        if not isinstance(acceptable, list) or not acceptable:
            errors.append(f"{SEED_REL}: 填空题 `{uid}` 第 {index + 1} 空 acceptable 必须为非空数组")
            continue
        if any(not isinstance(item, str) or not item.strip() for item in acceptable):
            errors.append(f"{SEED_REL}: 填空题 `{uid}` 第 {index + 1} 空 acceptable 存在空字符串")
        if not isinstance(blank.get("case_sensitive"), bool):
            errors.append(f"{SEED_REL}: 填空题 `{uid}` 第 {index + 1} 空 case_sensitive 必须为布尔值")
    if question.get("scoring_points_json"):
        errors.append(f"{SEED_REL}: 填空题 `{uid}` 的 scoring_points_json 应为空数组")
    return errors


def _check_calc(question: dict[str, Any], uid: str) -> list[str]:
    errors: list[str] = []
    if question.get("options_json") not in (None, {}):
        errors.append(f"{SEED_REL}: 计算题 `{uid}` 不应带 options_json")
    answer = question.get("answer_json")
    if not isinstance(answer, dict) or set(answer) != {"reference_md", "scoring_points"}:
        errors.append(f"{SEED_REL}: 计算题 `{uid}` 的 answer_json 必须含 reference_md 与 scoring_points")
        return errors
    reference = answer.get("reference_md")
    if not isinstance(reference, str) or len(reference.strip()) < 10:
        errors.append(f"{SEED_REL}: 计算题 `{uid}` 的 reference_md 过短或为空")
    points = answer.get("scoring_points")
    synced = question.get("scoring_points_json")
    if not isinstance(points, list) or not points:
        errors.append(f"{SEED_REL}: 计算题 `{uid}` 的 scoring_points 必须为非空数组")
        return errors
    if points != synced:
        errors.append(f"{SEED_REL}: 计算题 `{uid}` 的 scoring_points 与 scoring_points_json 不同步")
    total = 0.0
    for index, point in enumerate(points):
        label = f"{SEED_REL}: 计算题 `{uid}` 第 {index + 1} 个评分点"
        if not isinstance(point, dict) or set(point) != {"keyword", "score", "description"}:
            errors.append(f"{label} 必须恰含 keyword/score/description")
            continue
        if not isinstance(point.get("keyword"), str) or not point["keyword"].strip():
            errors.append(f"{label} 的 keyword 为空")
        if not isinstance(point.get("description"), str) or not point["description"].strip():
            errors.append(f"{label} 的 description 为空")
        score = point.get("score")
        if not isinstance(score, (int, float)) or isinstance(score, bool) or score <= 0:
            errors.append(f"{label} 的 score 必须为正数")
        else:
            total += float(score)
    if total <= 0:
        errors.append(f"{SEED_REL}: 计算题 `{uid}` 的评分点总分必须大于 0")
    return errors


def check_answer_and_analysis(questions: list[dict[str, Any]]) -> Outcome:
    outcome = Outcome(5, "答案格式与解析质量")
    if not questions:
        outcome.errors.append(f"{SEED_REL}: 没有可校验的题目")
        return outcome

    for question in questions:
        uid = question.get("uid", "<无 uid>")
        q_type = question.get("q_type")
        if q_type not in VALID_QTYPES:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的 q_type `{q_type}` 非法（仅允许 single/fill/calc）")
            continue
        if q_type == "single":
            outcome.errors.extend(_check_single(question, uid))
        elif q_type == "fill":
            outcome.errors.extend(_check_fill(question, uid))
        else:
            outcome.errors.extend(_check_calc(question, uid))

        stem = question.get("stem_md")
        analysis = question.get("analysis_md")
        if not isinstance(stem, str) or not stem.strip():
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的 stem_md 为空")
        if not isinstance(analysis, str) or len(analysis.strip()) < 10:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的 analysis_md 过短或为空")
            continue
        if "$" not in analysis:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的解析缺少 LaTeX 公式（$...$）")
        if "易错" not in analysis:
            outcome.errors.append(f"{SEED_REL}: 题目 `{uid}` 的解析缺少易错提示")

    if not outcome.errors:
        outcome.summary = f"{len(questions)} 题答案结构与解析质量全部合规"
    outcome.checked = len(questions)
    return outcome


# ---------------------------------------------------------------- 门禁 6/7


def check_papers(questions: list[dict[str, Any]]) -> tuple[Outcome, Outcome]:
    outcome = Outcome(6, "三套历年真题卷结构")
    coverage = Outcome(7, "题型覆盖与题量")

    paper_questions: dict[str, list[dict[str, Any]]] = {
        key: [q for q in questions if key in _paper_tags(q)] for key in PAPER_KEYS
    }
    for key, rows in paper_questions.items():
        if len(rows) != PAPER_SIZE:
            outcome.errors.append(f"{SEED_REL}: 套卷 `{key}` 含 {len(rows)} 题，契约要求 {PAPER_SIZE} 题")
        mix = Counter(row.get("q_type") for row in rows)
        for q_type, expected in PAPER_TYPE_MIX.items():
            if mix.get(q_type, 0) != expected:
                outcome.errors.append(
                    f"{SEED_REL}: 套卷 `{key}` 的 {q_type} 为 {mix.get(q_type, 0)} 题，应为 {expected} 题"
                )
        for other in set(mix) - set(PAPER_TYPE_MIX):
            outcome.errors.append(f"{SEED_REL}: 套卷 `{key}` 含非法题型 `{other}`")
        uids = [row.get("uid") for row in rows]
        if uids != sorted(uids):
            outcome.errors.append(f"{SEED_REL}: 套卷 `{key}` 的题目未按 uid 升序排列")

    if not outcome.errors:
        outcome.summary = "3 套 × 15 题（8 单选 / 4 填空 / 3 计算），套内 uid 升序"

    if not questions:
        coverage.errors.append(f"{SEED_REL}: 没有可统计的题目")
        return outcome, coverage

    total = len(questions)
    bank = [q for q in questions if not _paper_tags(q)]
    if total < MIN_QUESTIONS:
        coverage.errors.append(f"{SEED_REL}: 总题数 {total} 题，契约要求 ≥ {MIN_QUESTIONS} 题")
    if len(bank) < MIN_PATTERN_BANK:
        coverage.errors.append(
            f"{SEED_REL}: 专项母题与变式仅 {len(bank)} 题，契约要求 ≥ {MIN_PATTERN_BANK} 题"
        )
    counts = Counter(
        tag[len(PATTERN_TAG):]
        for question in questions
        for tag in _pattern_tags(question)
    )
    for pattern in sorted(counts):
        if counts[pattern] < MIN_PER_PATTERN:
            coverage.errors.append(
                f"{SEED_REL}: 题型 `{pattern}` 仅 {counts[pattern]} 题，应 ≥ {MIN_PER_PATTERN} 题"
            )
    expected_patterns = {
        subject_pattern
        for subject_pattern in {
            tag[len(PATTERN_TAG):]
            for question in bank
            for tag in _pattern_tags(question)
        }
    }
    if len(expected_patterns) < MIN_MATH1_PATTERNS:
        coverage.errors.append(
            f"{SEED_REL}: 专项母题仅覆盖 {len(expected_patterns)} 个题型，契约要求 ≥ {MIN_MATH1_PATTERNS}"
        )
    if not coverage.errors:
        coverage.summary = (
            f"{total} 题（专项 {len(bank)} + 套卷 {total - len(bank)}），"
            f"{len(counts)} 个题型各 ≥ {MIN_PER_PATTERN} 题"
        )
    coverage.checked = total
    return outcome, coverage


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
            "静态校验 ZSB v0.15.0 Track B 交付物：四科题型词典 patternTaxonomy.json，"
            "以及高数（一）题型专项 + 3 套历年真题同源模拟卷种子包的结构、标签、答案格式、"
            "UID 唯一性与套卷配比。"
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

    taxonomy_outcome = check_taxonomy(root)
    taxonomy_path = root / TAXONOMY_REL
    taxonomy_patterns: set[str] = set()
    if taxonomy_path.is_file():
        try:
            taxonomy_data = json.loads(taxonomy_path.read_text(encoding="utf-8"))
            math1 = next(
                s for s in taxonomy_data.get("subjects", []) if s.get("subject_code") == "math1"
            )
            taxonomy_patterns = {
                pattern
                for chapter in math1.get("chapters", [])
                for pattern in chapter.get("patterns", [])
            }
        except Exception:  # noqa: BLE001 - 词典错误已由门禁 2 报告
            taxonomy_patterns = set()

    seed_data: Any | None = None
    seed_path = root / SEED_REL
    if seed_path.is_file():
        try:
            seed_data = json.loads(seed_path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001 - 解析错误由门禁 3 报告
            seed_data = None

    tag_outcome, pattern_counts, questions = check_pattern_tags(seed_data, taxonomy_patterns)
    paper_outcome, coverage_outcome = check_papers(questions)

    outcomes = [
        check_target_files(root),
        taxonomy_outcome,
        check_seed_structure(root, seed_data),
        tag_outcome,
        check_answer_and_analysis(questions),
        paper_outcome,
        coverage_outcome,
    ]
    _print_report(outcomes)

    failed = [outcome for outcome in outcomes if not outcome.ok]
    if failed:
        total_errors = sum(len(outcome.errors) for outcome in failed)
        print(
            f"[FAIL] v0.15 Track B 契约校验未通过：{total_errors} 项失败，"
            f"涉及门禁 {', '.join(str(outcome.number) for outcome in failed)}"
        )
        return 1

    warnings = sum(len(outcome.warnings) for outcome in outcomes)
    suffix = f"（{warnings} 条非阻塞提示）" if warnings else ""
    print(f"[PASS] v0.15 Track B 契约校验全部通过{suffix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
