"""ZSB Studio v0.19 Stage-0 契约静态校验器（Track B 交付件）。

校验对象：
1. frontend/src/data/syllabusSpine.json：四科齐全、共 25 章 61 节、每科 step_order 从 1..N 严格连续递增，
   所有 prereq_uids 与 legacy_node_aliases 目标值均落在标准 level=2 节节点集中。
2. backend/seed_data/v019_syllabus_complete_pack.zsb.json：
   - 直接复用 scripts/validate_seed.py 的 validate_package_file 做 Schema 与跨表引用校验；
   - 与 syllabusSpine.json 的 86 个标准节点逐一对齐（含 level / parent_uid / weight 区间 / summary 帽词）；
   - 笔记 / 题目 / 闪卡的数量下限、每科下限、node_uid 必填且属于标准 level=2 节节点；
   - 勾画区间 raw_text_md[start:end] == text 100% 精确相等；
   - 全部 v0.19 种子包文本不含 \\( \\) \\[ \\]，行内 $ 和可跨行的 $$ 均须成对闭合；
   - 题目 answer_json 严格符合 backend/app/services/grading.py 的 validate_answer 格式。
3. 下游 Track C 文件就位后的接线断言（未就位时仅打印 [INFO] pending integration check）。

仅依赖 Python 标准库 + scripts/validate_seed.py，可在仓库根直接运行：
    python scripts/validate_v019_contract.py
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = ROOT / "scripts"
BACKEND_DIR = ROOT / "backend"
for _path in (str(SCRIPTS_DIR), str(BACKEND_DIR)):
    if _path not in sys.path:
        sys.path.insert(0, _path)

from validate_seed import validate_package_file  # noqa: E402

SPINE_PATH = ROOT / "frontend" / "src" / "data" / "syllabusSpine.json"
SEED_DIR = ROOT / "backend" / "seed_data"
PACK_PATH = SEED_DIR / "v019_syllabus_complete_pack.zsb.json"

SUBJECT_CODES = ("english", "math1", "it_intro", "politics")
EXPECTED_SUBJECTS = {
    "politics": ("政治", "common", 1),
    "english": ("英语", "common", 2),
    "math1": ("高等数学（一）", "professional", 3),
    "it_intro": ("信息技术概论", "professional", 4),
}
EXPECTED_CHAPTERS = 25
EXPECTED_SECTIONS = 61
EXPECTED_NODES = EXPECTED_CHAPTERS + EXPECTED_SECTIONS
EXPECTED_EDGES = 57
EXPECTED_PACK_TITLE = "2026-2027 河北专升本全考纲缺章补齐与四科笔试结构化讲义包（v0.19）"
EXPECTED_SOURCE_REF = "河北省教育考试院专升本考试说明对齐"

MIN_NOTES = 22
MIN_NOTES_BY_SUBJECT = {"english": 5, "math1": 7, "it_intro": 6, "politics": 4}
MIN_QUESTIONS = 48
MIN_QUESTIONS_BY_SUBJECT = {"english": 12, "math1": 12, "it_intro": 12, "politics": 12}
MIN_FLASHCARDS = 40
MIN_FLASHCARDS_BY_SUBJECT = {"english": 10, "math1": 10, "it_intro": 10, "politics": 10}

ANNOTATION_KINDS = {"box", "underline", "bracket"}
CARD_TYPES = {"basic", "cloze", "mnemonic", "vocab", "pair"}
Q_TYPES = {"single", "multiple", "judge", "fill", "essay", "calc"}
FORBIDDEN_LATEX = ("\\(", "\\)", "\\[", "\\]")

PEDAGOGY_TS = ROOT / "frontend" / "src" / "lib" / "subjectPedagogy.ts"
ROADMAP_TSX = ROOT / "frontend" / "src" / "components" / "SyllabusRoadmapView.tsx"
WORKBENCH_TSX = ROOT / "frontend" / "src" / "components" / "SubjectStudyWorkbench.tsx"
STUDIO_PAGE = ROOT / "frontend" / "src" / "pages" / "KnowledgeStudioPage.tsx"


def rel(path: Path) -> str:
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def read_json(path: Path) -> tuple[object, list[str]]:
    try:
        return json.loads(path.read_text(encoding="utf-8")), []
    except Exception as exc:  # noqa: BLE001 - 静态校验器需要吞掉一切解析异常并转成错误行
        return None, [f"{rel(path)} 读取/解析失败: {exc}"]


def collect_spine_units(spine: dict) -> tuple[list[dict], list[dict]]:
    """按 syllabusSpine.json 顺序收集 25 个章节点与 61 个节节点。"""
    chapters: list[dict] = []
    sections: list[dict] = []
    for code in SUBJECT_CODES:
        subject = spine["subjects"].get(code) or {"chapters": []}
        for chapter in subject.get("chapters") or []:
            chapters.append(
                {
                    "uid": chapter["uid"],
                    "subject_code": code,
                    "level": 1,
                    "parent_uid": None,
                    "title": chapter["title"],
                    "weight": chapter["weight"],
                    "score_label": chapter["score_label"],
                    "sort_order": chapter.get("chapter_order", 0),
                }
            )
        for chapter in subject.get("chapters") or []:
            for section in chapter.get("sections") or []:
                sections.append(
                    {
                        "uid": section["uid"],
                        "subject_code": code,
                        "level": 2,
                        "parent_uid": chapter["uid"],
                        "title": section["title"],
                        "weight": section["weight"],
                        "score_label": section["score_label"],
                        "prereq_uids": list(section.get("prereq_uids") or []),
                        "sort_order": section["step_order"],
                    }
                )
    return chapters, sections


def check_spine(spine: dict) -> list[str]:
    errors: list[str] = []
    subjects = spine.get("subjects")
    if not isinstance(subjects, dict):
        return ["syllabusSpine.json 缺少 subjects 字典"]
    if set(subjects.keys()) != set(SUBJECT_CODES):
        errors.append(f"syllabusSpine.json subjects 科目集合异常: {sorted(subjects.keys())}")

    chapters, sections = collect_spine_units(spine)
    if len(chapters) != EXPECTED_CHAPTERS:
        errors.append(f"章节点数量应为 {EXPECTED_CHAPTERS}，实际 {len(chapters)}")
    if len(sections) != EXPECTED_SECTIONS:
        errors.append(f"节节点数量应为 {EXPECTED_SECTIONS}，实际 {len(sections)}")

    chapter_uids = [unit["uid"] for unit in chapters]
    section_uids = [unit["uid"] for unit in sections]
    if len(set(chapter_uids)) != len(chapter_uids):
        errors.append("章节点 uid 存在重复")
    if len(set(section_uids)) != len(section_uids):
        errors.append("节节点 uid 存在重复")
    section_uid_set = set(section_uids)
    chapter_uid_set = set(chapter_uids)

    for unit in chapters:
        if not unit["uid"] or not unit["title"]:
            errors.append(f"章节点字段缺失: {unit}")
        if unit["subject_code"] not in SUBJECT_CODES:
            errors.append(f"章节点 {unit['uid']} 的 subject_code 非法")

    for unit in sections:
        if not unit["uid"] or not unit["title"]:
            errors.append(f"节节点字段缺失: {unit}")
        if unit["subject_code"] not in SUBJECT_CODES:
            errors.append(f"节节点 {unit['uid']} 的 subject_code 非法")
        if unit["parent_uid"] not in chapter_uid_set:
            errors.append(f"节节点 {unit['uid']} 的 parent_uid={unit['parent_uid']} 不在章节点集中")
        for prereq in unit["prereq_uids"]:
            if prereq not in section_uid_set:
                errors.append(f"节节点 {unit['uid']} 的 prereq_uids 悬空: {prereq}")

    for code in SUBJECT_CODES:
        subject_sections = [unit for unit in sections if unit["subject_code"] == code]
        if not subject_sections:
            errors.append(f"科目 {code} 没有任何节节点")
            continue
        orders = [unit["sort_order"] for unit in subject_sections]
        expected = list(range(1, len(subject_sections) + 1))
        if orders != expected:
            errors.append(f"科目 {code} step_order 不是从 1 连续递增: {orders}")
        # 每个章节点必须具备非空 sections，避免出现“空章”
        subject = spine["subjects"].get(code) or {"chapters": []}
        for chapter in subject.get("chapters") or []:
            if not chapter.get("sections"):
                errors.append(f"科目 {code} 章 {chapter['uid']} 没有任何节")

    aliases = spine.get("legacy_node_aliases") or {}
    if not isinstance(aliases, dict) or not aliases:
        errors.append("syllabusSpine.json 缺少 legacy_node_aliases 映射")
    else:
        for legacy, target in aliases.items():
            if target not in section_uid_set:
                errors.append(f"legacy_node_aliases 目标悬空: {legacy} -> {target}")

    # 确保 syllabusSpine.json 中所有 pedagogy_mode 均在 subjectPedagogy.ts 的 PEDAGOGY_MODE_META 中注册，杜绝运行时 undefined.badge 崩溃
    pedagogy_ts_path = ROOT / "frontend" / "src" / "lib" / "subjectPedagogy.ts"
    if pedagogy_ts_path.is_file():
        pedagogy_src = pedagogy_ts_path.read_text(encoding="utf-8")
        used_modes = sorted(
            {
                sec.get("pedagogy_mode", "")
                for sub in spine["subjects"].values()
                for ch in sub.get("chapters") or []
                for sec in ch.get("sections") or []
                if sec.get("pedagogy_mode")
            }
        )
        for mode in used_modes:
            if f"{mode}:" not in pedagogy_src:
                errors.append(f"subjectPedagogy.ts 缺少 pedagogy_mode 注册: {mode}")
    return errors


def latex_errors(label: str, text: object) -> list[str]:
    if not isinstance(text, str) or not text:
        return []
    errors: list[str] = []
    for token in FORBIDDEN_LATEX:
        if token in text:
            errors.append(f"{label} 含非法 LaTeX 定界符 {token}")
    delimiter = ""
    opened_at = 0
    for lineno, line in enumerate(text.splitlines(), start=1):
        for match in re.finditer(r"\\.|(\${1,2})", line):
            token = match.group(1)
            if token is None:
                continue
            if not delimiter:
                delimiter, opened_at = token, lineno
            elif delimiter == token:
                delimiter = ""
            else:
                errors.append(f"{label} 第 {lineno} 行定界符 {token} 与 {delimiter} 混用")
        if delimiter == "$":
            errors.append(f"{label} 第 {lineno} 行 $ 未闭合: {line[:48]}")
            delimiter = ""
    if delimiter == "$$":
        errors.append(f"{label} 第 {opened_at} 行 $$ 未闭合")
    return errors


def iter_pack_texts(pack: dict):
    for node in pack.get("knowledge_nodes") or []:
        uid = node.get("uid")
        yield f"节点 {uid} title", node.get("title", "")
        yield f"节点 {uid} summary_md", node.get("summary_md", "")
    for edge in pack.get("knowledge_edges") or []:
        yield f"图谱边 {edge.get('uid')} label", edge.get("label", "")
    for note in pack.get("knowledge_notes") or []:
        uid = note.get("uid")
        yield f"笔记 {uid} title", note.get("title", "")
        yield f"笔记 {uid} raw_text_md", note.get("raw_text_md", "")
        yield f"笔记 {uid} mnemonic_text", note.get("mnemonic_text", "")
        for index, ann in enumerate(note.get("annotations_json") or [], start=1):
            yield f"笔记 {uid} 勾画{index} text", ann.get("text", "")
            yield f"笔记 {uid} 勾画{index} label", ann.get("label", "")
        for index, pair in enumerate(note.get("confusable_pairs_json") or [], start=1):
            yield f"笔记 {uid} 易混{index} attr", pair.get("attr", "")
            yield f"笔记 {uid} 易混{index} concept", pair.get("concept", "")
            yield f"笔记 {uid} 易混{index} note", pair.get("note", "")
    for question in pack.get("questions") or []:
        uid = question.get("uid")
        yield f"题目 {uid} stem_md", question.get("stem_md", "")
        yield f"题目 {uid} analysis_md", question.get("analysis_md", "")
        for key, value in (question.get("options_json") or {}).items():
            yield f"题目 {uid} 选项{key}", value
        reference = (question.get("answer_json") or {}).get("reference_md")
        if isinstance(reference, str):
            yield f"题目 {uid} reference_md", reference
        for index, point in enumerate(question.get("scoring_points_json") or [], start=1):
            yield f"题目 {uid} 采分点{index} keyword", point.get("keyword", "")
    for card in pack.get("flashcards") or []:
        uid = card.get("uid")
        yield f"闪卡 {uid} front_md", card.get("front_md", "")
        yield f"闪卡 {uid} back_md", card.get("back_md", "")
        yield f"闪卡 {uid} mnemonic_hint", card.get("mnemonic_hint", "")


def answer_format_errors(question: dict) -> list[str]:
    """等价复刻 backend/app/services/grading.py::validate_answer 的格式约束。"""
    uid = question.get("uid")
    q_type = question.get("q_type")
    answer = question.get("answer_json") or {}
    points = question.get("scoring_points_json") or []
    options = question.get("options_json")
    errors: list[str] = []

    if q_type not in Q_TYPES:
        return [f"题目 {uid} q_type 非法: {q_type}"]

    if q_type in ("single", "multiple"):
        if not isinstance(options, dict) or not options:
            errors.append(f"题目 {uid} 选择题缺少 options_json")
        else:
            for key in options:
                if not isinstance(options[key], str) or not options[key].strip():
                    errors.append(f"题目 {uid} 选项 {key} 为空")

    correct = answer.get("correct")
    if q_type == "single":
        if not (isinstance(correct, str) and correct):
            errors.append(f"题目 {uid} single 的 answer_json.correct 必须为非空字符串")
        elif isinstance(options, dict) and correct not in options:
            errors.append(f"题目 {uid} single 的正确答案 {correct} 不在选项中")
    elif q_type == "multiple":
        if not (
            isinstance(correct, list)
            and correct
            and all(isinstance(item, str) and item for item in correct)
            and len(set(correct)) == len(correct)
        ):
            errors.append(f"题目 {uid} multiple 的 answer_json.correct 必须为非空去重字符串数组")
        elif isinstance(options, dict):
            for item in correct:
                if item not in options:
                    errors.append(f"题目 {uid} 多选答案 {item} 不在选项中")
    elif q_type == "judge":
        if type(correct) is not bool:
            errors.append(f"题目 {uid} judge 的 answer_json.correct 必须为布尔值")
    elif q_type == "fill":
        blanks = answer.get("blanks")
        if not isinstance(blanks, list) or not blanks:
            errors.append(f"题目 {uid} fill 缺少 answer_json.blanks")
        else:
            for index, blank in enumerate(blanks, start=1):
                if not (
                    isinstance(blank, dict)
                    and isinstance(blank.get("acceptable"), list)
                    and blank["acceptable"]
                    and all(isinstance(value, str) and value.strip() for value in blank["acceptable"])
                    and type(blank.get("case_sensitive", False)) is bool
                ):
                    errors.append(f"题目 {uid} fill 第 {index} 空格式非法")
    else:  # essay / calc
        if not isinstance(answer.get("reference_md"), str):
            errors.append(f"题目 {uid} {q_type} 缺少 answer_json.reference_md")
        effective_points = points or answer.get("scoring_points") or []
        if not isinstance(effective_points, list) or not effective_points:
            errors.append(f"题目 {uid} {q_type} 缺少 scoring_points_json 采分点")
        else:
            for index, point in enumerate(effective_points, start=1):
                score = point.get("score") if isinstance(point, dict) else None
                if not (
                    isinstance(point, dict)
                    and isinstance(point.get("keyword"), str)
                    and isinstance(score, (int, float))
                    and not isinstance(score, bool)
                    and score > 0
                ):
                    errors.append(f"题目 {uid} {q_type} 第 {index} 个采分点非法")
    return errors


def check_pack_against_spine(pack: dict, chapters: list[dict], sections: list[dict]) -> list[str]:
    errors: list[str] = []
    expected = chapters + sections
    expected_by_uid = {unit["uid"]: unit for unit in expected}
    section_uid_set = {unit["uid"] for unit in sections}

    nodes = pack.get("knowledge_nodes") or []
    pack_uids = [node.get("uid") for node in nodes]
    if len(pack_uids) != EXPECTED_NODES:
        errors.append(f"种子包节点数应为 {EXPECTED_NODES}，实际 {len(pack_uids)}")
    if len(set(pack_uids)) != len(pack_uids):
        errors.append("种子包 knowledge_nodes 存在重复 uid")
    missing = sorted(set(expected_by_uid) - set(pack_uids))
    extra = sorted(set(pack_uids) - set(expected_by_uid))
    if missing:
        errors.append(f"种子包缺少标准考纲节点: {missing}")
    if extra:
        errors.append(f"种子包包含非标准考纲节点: {extra}")

    for node in nodes:
        uid = node.get("uid")
        unit = expected_by_uid.get(uid)
        if unit is None:
            continue
        if node.get("subject_code") != unit["subject_code"]:
            errors.append(f"节点 {uid} subject_code 应为 {unit['subject_code']}，实际 {node.get('subject_code')}")
        if node.get("level") != unit["level"]:
            errors.append(f"节点 {uid} level 应为 {unit['level']}，实际 {node.get('level')}")
        if node.get("parent_uid") != unit["parent_uid"]:
            errors.append(f"节点 {uid} parent_uid 应为 {unit['parent_uid']}，实际 {node.get('parent_uid')}")
        if node.get("title") != unit["title"]:
            errors.append(f"节点 {uid} title 与 syllabusSpine 不一致: {node.get('title')}")
        weight = node.get("weight")
        if not isinstance(weight, int) or isinstance(weight, bool) or not 1 <= weight <= 5:
            errors.append(f"节点 {uid} weight 必须为 1..5 整数，实际 {weight}")
        if unit["level"] == 2 and not str(node.get("summary_md") or "").startswith("【"):
            errors.append(f"节节点 {uid} summary_md 必须以“【分值标签】”帽词开头")

    # 章节点在前、节节点在后（Track B 契约排序要求）
    levels = [node.get("level") for node in nodes]
    if levels != sorted(levels):
        errors.append("knowledge_nodes 必须先排全部 level=1 章节点，再排全部 level=2 节节点")

    # 图谱边：每科按 step_order 相邻节生成先修递进边
    expected_edges = []
    for code in SUBJECT_CODES:
        ordered = sorted([unit for unit in sections if unit["subject_code"] == code], key=lambda unit: unit["sort_order"])
        for index in range(len(ordered) - 1):
            expected_edges.append(
                (
                    f"edge-v019-{code}-step-{index + 1}",
                    ordered[index]["uid"],
                    ordered[index + 1]["uid"],
                    code,
                )
            )
    edges = pack.get("knowledge_edges") or []
    if len(edges) != EXPECTED_EDGES:
        errors.append(f"knowledge_edges 数量应为 {EXPECTED_EDGES}，实际 {len(edges)}")
    actual_edges = {(edge.get("uid"), edge.get("source_node_uid"), edge.get("target_node_uid"), edge.get("subject_code")) for edge in edges}
    for expected_edge in expected_edges:
        if expected_edge not in actual_edges:
            errors.append(f"缺少先修递进边: {expected_edge[0]} ({expected_edge[1]} -> {expected_edge[2]})")
    for edge in edges:
        uid = edge.get("uid")
        if edge.get("relation_type") != "causes":
            errors.append(f"图谱边 {uid} relation_type 应为 causes")
        if edge.get("label") != "先修递进":
            errors.append(f"图谱边 {uid} label 应为 先修递进")
        if edge.get("source_node_uid") == edge.get("target_node_uid"):
            errors.append(f"图谱边 {uid} 出现自环")
        for endpoint in ("source_node_uid", "target_node_uid"):
            if edge.get(endpoint) not in section_uid_set:
                errors.append(f"图谱边 {uid} 端点 {endpoint} 不是标准 level=2 节节点")

    return errors


def check_pack_content(pack: dict, sections: list[dict]) -> list[str]:
    errors: list[str] = []
    section_uid_set = {unit["uid"] for unit in sections}

    notes = pack.get("knowledge_notes") or []
    questions = pack.get("questions") or []
    flashcards = pack.get("flashcards") or []

    if len(notes) < MIN_NOTES:
        errors.append(f"笔记总数应 >= {MIN_NOTES}，实际 {len(notes)}")
    if len(questions) < MIN_QUESTIONS:
        errors.append(f"题目总数应 >= {MIN_QUESTIONS}，实际 {len(questions)}")
    if len(flashcards) < MIN_FLASHCARDS:
        errors.append(f"闪卡总数应 >= {MIN_FLASHCARDS}，实际 {len(flashcards)}")

    for code in SUBJECT_CODES:
        note_count = sum(1 for note in notes if note.get("subject_code") == code)
        question_count = sum(1 for question in questions if question.get("subject_code") == code)
        card_count = sum(1 for card in flashcards if card.get("subject_code") == code)
        if note_count < MIN_NOTES_BY_SUBJECT[code]:
            errors.append(f"{code} 笔记数应 >= {MIN_NOTES_BY_SUBJECT[code]}，实际 {note_count}")
        if question_count < MIN_QUESTIONS_BY_SUBJECT[code]:
            errors.append(f"{code} 题目数应 >= {MIN_QUESTIONS_BY_SUBJECT[code]}，实际 {question_count}")
        if card_count < MIN_FLASHCARDS_BY_SUBJECT[code]:
            errors.append(f"{code} 闪卡数应 >= {MIN_FLASHCARDS_BY_SUBJECT[code]}，实际 {card_count}")

    note_uids = [note.get("uid") for note in notes]
    question_uids = [question.get("uid") for question in questions]
    card_uids = [card.get("uid") for card in flashcards]
    for label, uids in (("笔记", note_uids), ("题目", question_uids), ("闪卡", card_uids)):
        if len(set(uids)) != len(uids):
            errors.append(f"{label} uid 存在重复")
        if any(not uid for uid in uids):
            errors.append(f"{label} 存在空 uid")

    for note in notes:
        uid = note.get("uid")
        if note.get("subject_code") not in SUBJECT_CODES:
            errors.append(f"笔记 {uid} subject_code 非法: {note.get('subject_code')}")
        node_uid = note.get("node_uid")
        if not node_uid:
            errors.append(f"笔记 {uid} node_uid 为空")
        elif node_uid not in section_uid_set:
            errors.append(f"笔记 {uid} node_uid 不是标准 level=2 节节点: {node_uid}")
        if note.get("source_origin") != "official_research":
            errors.append(f"笔记 {uid} source_origin 应为 official_research")
        if note.get("verification_status") != "verified":
            errors.append(f"笔记 {uid} verification_status 应为 verified")
        raw_text = note.get("raw_text_md") or ""
        if not raw_text:
            errors.append(f"笔记 {uid} raw_text_md 为空")
        annotations = note.get("annotations_json") or []
        for index, ann in enumerate(annotations, start=1):
            kind = ann.get("kind")
            start = ann.get("start")
            end = ann.get("end")
            text = ann.get("text") or ""
            if kind not in ANNOTATION_KINDS:
                errors.append(f"笔记 {uid} 勾画{index} kind 非法: {kind}")
                continue
            if not isinstance(start, int) or not isinstance(end, int):
                errors.append(f"笔记 {uid} 勾画{index} start/end 必须为整数")
                continue
            if start < 0 or end <= start or end > len(raw_text):
                errors.append(f"笔记 {uid} 勾画{index} 区间越界: [{start}, {end}] / 长度 {len(raw_text)}")
                continue
            if raw_text[start:end] != text:
                errors.append(
                    f"笔记 {uid} 勾画{index} 偏移不精确: raw_text_md[{start}:{end}]="
                    f"{raw_text[start:end]!r} != text={text!r}"
                )
        for index, pair in enumerate(note.get("confusable_pairs_json") or [], start=1):
            if not pair.get("attr") or not pair.get("concept"):
                errors.append(f"笔记 {uid} 易混{index} attr/concept 不能为空")

    for question in questions:
        uid = question.get("uid")
        if question.get("subject_code") not in SUBJECT_CODES:
            errors.append(f"题目 {uid} subject_code 非法: {question.get('subject_code')}")
        node_uid = question.get("node_uid")
        if not node_uid:
            errors.append(f"题目 {uid} node_uid 为空")
        elif node_uid not in section_uid_set:
            errors.append(f"题目 {uid} node_uid 不是标准 level=2 节节点: {node_uid}")
        if question.get("source_origin") != "official_research":
            errors.append(f"题目 {uid} source_origin 应为 official_research")
        if question.get("verification_status") != "verified":
            errors.append(f"题目 {uid} verification_status 应为 verified")
        errors.extend(answer_format_errors(question))

    for card in flashcards:
        uid = card.get("uid")
        if card.get("subject_code") not in SUBJECT_CODES:
            errors.append(f"闪卡 {uid} subject_code 非法: {card.get('subject_code')}")
        node_uid = card.get("node_uid")
        if not node_uid:
            errors.append(f"闪卡 {uid} node_uid 为空")
        elif node_uid not in section_uid_set:
            errors.append(f"闪卡 {uid} node_uid 不是标准 level=2 节节点: {node_uid}")
        if card.get("card_type") not in CARD_TYPES:
            errors.append(f"闪卡 {uid} card_type 非法: {card.get('card_type')}")
        if not (card.get("front_md") or "").strip() or not (card.get("back_md") or "").strip():
            errors.append(f"闪卡 {uid} front_md/back_md 不能为空")
        tags = card.get("tags") or []
        if not any(str(tag).startswith("学科卡型:") for tag in tags):
            errors.append(f"闪卡 {uid} tags 缺少“学科卡型:*”标签")

    return errors


def check_meta(pack: dict) -> list[str]:
    errors: list[str] = []
    meta = pack.get("meta") or {}
    if pack.get("schema_version") != "1.0":
        errors.append(f"schema_version 应为 1.0，实际 {pack.get('schema_version')}")
    if meta.get("title") != EXPECTED_PACK_TITLE:
        errors.append(f"meta.title 与本契约不一致: {meta.get('title')}")
    if meta.get("source_ref") != EXPECTED_SOURCE_REF:
        errors.append(f"meta.source_ref 与本契约不一致: {meta.get('source_ref')}")
    exam_year = meta.get("exam_year_ref")
    if type(exam_year) is not int or exam_year != 2026:
        errors.append(f"meta.exam_year_ref 必须为整数 2026，实际 {exam_year!r}")

    subjects = pack.get("subjects") or []
    codes = {subject.get("code") for subject in subjects}
    if codes != set(SUBJECT_CODES):
        errors.append(f"种子包 subjects 应覆盖四科，实际 {sorted(codes)}")
    by_code = {subject.get("code"): subject for subject in subjects}
    for code, (name, category, sort_order) in EXPECTED_SUBJECTS.items():
        subject = by_code.get(code)
        if subject is None:
            continue
        if subject.get("name") != name:
            errors.append(f"科目 {code} name 应为 {name}，实际 {subject.get('name')}")
        if subject.get("category") != category:
            errors.append(f"科目 {code} category 应为 {category}，实际 {subject.get('category')}")
        if subject.get("sort_order") != sort_order:
            errors.append(f"科目 {code} sort_order 应为 {sort_order}，实际 {subject.get('sort_order')}")
    return errors


def check_downstream() -> list[str]:
    required = (PEDAGOGY_TS, ROADMAP_TSX, WORKBENCH_TSX)
    missing = [path for path in required if not path.exists()]
    if missing:
        print(
            "[INFO] pending integration check: "
            + ", ".join(rel(path) for path in missing)
            + " 尚未就位，跳过 Track C 接线断言"
        )
        return []

    errors: list[str] = []
    if not STUDIO_PAGE.exists():
        errors.append(f"{rel(STUDIO_PAGE)} 不存在，无法校验工作台接线")
        return errors

    page_text = STUDIO_PAGE.read_text(encoding="utf-8")
    if "语音听背" in page_text:
        errors.append("KnowledgeStudioPage.tsx 仍包含“语音听背”，未剔除非笔试噱头")
    if "SubjectStudyWorkbench" not in page_text:
        errors.append("KnowledgeStudioPage.tsx 未接入 SubjectStudyWorkbench")
    if "SyllabusRoadmapView" not in page_text:
        errors.append("KnowledgeStudioPage.tsx 未接入 SyllabusRoadmapView")
    return errors


def main() -> int:
    failures: list[str] = []

    def gate(title: str, errors: list[str]) -> None:
        if errors:
            failures.extend(errors)
            print(f"[FAIL] {title}")
            for error in errors:
                print(f"  - {error}")
        else:
            print(f"[PASS] {title}")

    spine_raw, spine_errors = read_json(SPINE_PATH)
    chapters: list[dict] = []
    sections: list[dict] = []
    if spine_raw is None:
        gate("syllabusSpine.json 结构（25 章 61 节 / step_order / 先修与历史别名）", spine_errors)
    else:
        spine_errors = check_spine(spine_raw)
        if not spine_errors:
            chapters, sections = collect_spine_units(spine_raw)
        gate("syllabusSpine.json 结构（25 章 61 节 / step_order / 先修与历史别名）", spine_errors)

    pack_raw, pack_parse_errors = read_json(PACK_PATH)
    if pack_raw is None:
        gate("v019 种子包 validate_seed.py 结构校验", pack_parse_errors)
        print("\n[FAIL] 校验未通过：种子包缺失或无法解析")
        return 1

    gate("v019 种子包 validate_seed.py 结构校验", validate_package_file(PACK_PATH))

    all_seed_errors: list[str] = []
    for seed_file in sorted(SEED_DIR.glob("*.zsb.json")):
        for error in validate_package_file(seed_file):
            all_seed_errors.append(f"{seed_file.name}: {error}")
    gate("scripts/validate_seed.py 全库种子扫描（含历史种子包）", all_seed_errors)

    gate("v019 种子包 meta / 四科 subjects 契约", check_meta(pack_raw))

    if chapters and sections:
        gate("v019 种子包 86 个标准考纲节点与先修递进边", check_pack_against_spine(pack_raw, chapters, sections))
        gate(
            "v019 种子包 笔记/题目/闪卡数量、node_uid 归位与勾画偏移精确性",
            check_pack_content(pack_raw, sections),
        )
    else:
        gate("v019 种子包 86 个标准考纲节点与先修递进边", ["syllabusSpine.json 未通过结构校验，无法对齐节点"])
        gate("v019 种子包 笔记/题目/闪卡数量、node_uid 归位与勾画偏移精确性", ["syllabusSpine.json 未通过结构校验"])

    text_errors: list[str] = []
    for label, text in iter_pack_texts(pack_raw):
        text_errors.extend(latex_errors(label, text))
    for seed_file in sorted(SEED_DIR.glob("v019_hebei_highfreq_*.zsb.json")):
        pack, errors = read_json(seed_file)
        text_errors.extend(errors)
        if pack is not None:
            for label, text in iter_pack_texts(pack):
                text_errors.extend(latex_errors(f"{seed_file.name} {label}", text))
    gate("v0.19 种子包 LaTeX 定界符闭合", text_errors)

    gate("Track C 下游工作台与路线图接线", check_downstream())

    if failures:
        print(f"\n[FAIL] v0.19 Track B 契约校验未通过：共 {len(failures)} 处问题")
        return 1
    print("\n[PASS] v0.19 Track B 契约校验全部通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
