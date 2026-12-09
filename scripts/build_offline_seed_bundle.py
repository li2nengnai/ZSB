#!/usr/bin/env python3
"""Build the standalone-offline seed bundle consumed by the pure-local iOS app.

Reads every ``backend/seed_data/*.zsb.json`` package (sorted by file name) plus
``backend/seed_data/policy_hebei_reference.json`` and emits a single compact
UTF-8 JSON document at ``frontend/src/data/offlineSeedBundle.json``.

The output follows section 2 of ``docs/STANDALONE_OFFLINE_AND_UPDATE_SPEC.md``:
strict field sets, fixed subject order, uid de-duplication (first definition
wins) and continuous numeric ids with every foreign key resolved.

Only the Python standard library is used.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))

from app.services.syllabus_classifier import (  # noqa: E402
    classify_node_uid,
    get_ordered_sections,
    get_subject_spine,
    resolve_canonical_node_uid,
    spine_weight_to_db_weight,
)

SEED_DIR = ROOT / "backend" / "seed_data"
POLICY_PATH = SEED_DIR / "policy_hebei_reference.json"
OUTPUT_PATH = ROOT / "frontend" / "src" / "data" / "offlineSeedBundle.json"

SUBJECT_ORDER = ("politics", "english", "math1", "it_intro")
SUBJECT_CATEGORIES = {
    "politics": "common",
    "english": "common",
    "math1": "professional",
    "it_intro": "professional",
}
SUBJECT_CONFIGS = [
    {"subject_code": "politics", "full_score": 100, "duration_min": 60, "category": "common"},
    {"subject_code": "english", "full_score": 100, "duration_min": 60, "category": "common"},
    {"subject_code": "math1", "full_score": 150, "duration_min": 90, "category": "professional"},
    {"subject_code": "it_intro", "full_score": 150, "duration_min": 90, "category": "professional"},
]
EXAM_PROFILES = [
    {
        "id": 1,
        "uid": "exam-2026-ligong3",
        "name": "2026 历史参考",
        "exam_year": 2026,
        "joint_group": "ligong3",
        "syllabus_version": "2026",
        "exam_date": "2026-04-18",
        "policy_status": "historical",
        "subject_configs_json": SUBJECT_CONFIGS,
        "is_default": False,
    },
    {
        "id": 2,
        "uid": "exam-2027-ligong3",
        "name": "2027 默认备考",
        "exam_year": 2027,
        "joint_group": "ligong3",
        "syllabus_version": "2027",
        "exam_date": None,
        "policy_status": "active",
        "subject_configs_json": SUBJECT_CONFIGS,
        "is_default": True,
    },
]

# Entity schema as locked in section 2 of the M4 contract.  The tuple order is
# the serialized key order; strict key sets keep the bundle easy to diff.
NODE_FIELDS = (
    "id", "uid", "subject_id", "subject_code", "parent_id", "parent_uid",
    "title", "level", "weight", "verification_status", "summary_md", "sort_order",
)
EDGE_FIELDS = ("id", "subject_id", "source_node_id", "target_node_id", "relation_type", "label")
QUESTION_FIELDS = (
    "source_origin", "needs_review",
    "id", "uid", "subject_id", "subject_code", "node_id", "node_uid", "q_type",
    "stem_md", "options_json", "answer_json", "analysis_md", "difficulty",
    "source_type", "source_year", "tags_json", "version",
)
FLASHCARD_FIELDS = (
    "source_origin", "needs_review",
    "id", "uid", "subject_id", "node_id", "source_question_id", "card_type",
    "front_md", "back_md", "mnemonic_hint", "tags_json",
)
NOTE_FIELDS = (
    "source_origin", "needs_review",
    "id", "uid", "subject_id", "node_id", "title", "raw_text_md",
    "annotations_json", "mnemonic_text", "confusable_pairs_json",
)
MAJOR_FIELDS = (
    "id", "uid", "junior_major_code", "junior_major_name", "undergrad_major_name",
    "joint_group", "exam_subjects_json", "policy_year", "source_ref",
    "verification_status", "note",
)
SCHOOL_FIELDS = (
    "id", "uid", "name", "school_type", "city", "joint_groups_json", "majors_json",
    "official_url", "tuition_note", "verification_status", "note",
)
SCORE_LINE_FIELDS = (
    "id", "uid", "year", "joint_group", "school_id", "school_name", "school_type",
    "undergrad_major", "candidate_category", "line_type", "score", "max_score",
    "plan_count", "source_ref", "verification_status", "note",
)


class BuildError(Exception):
    """Raised when the seed inputs cannot satisfy the locked bundle contract."""


def load_json(path: Path) -> dict:
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise BuildError(f"{path.relative_to(ROOT)}: cannot read file ({exc})") from exc
    try:
        document = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise BuildError(f"{path.relative_to(ROOT)}: invalid JSON ({exc})") from exc
    if not isinstance(document, dict):
        raise BuildError(f"{path.relative_to(ROOT)}: root value must be a JSON object")
    return document


def require(condition: bool, message: str, errors: list[str]) -> None:
    if not condition:
        errors.append(message)


def require_subject(item: dict, subject_ids: dict[str, int], label: str, errors: list[str]) -> int | None:
    code = item.get("subject_code")
    if code not in subject_ids:
        errors.append(f"{label} ({item.get('uid')}): unknown subject_code {code!r}")
        return None
    return subject_ids[code]


def pick(item: dict, fields: tuple[str, ...], overrides: dict) -> dict:
    """Return one output row with exactly the contract fields, in contract order."""
    row = {}
    for field in fields:
        row[field] = overrides[field] if field in overrides else item.get(field)
    return row


def build_subjects(packages: list[tuple[Path, dict]], errors: list[str]):
    definitions: dict[str, dict] = {}
    for path, document in packages:
        for item in document.get("subjects") or []:
            code = item.get("code")
            if not isinstance(code, str) or not code:
                errors.append(f"{path.name}: subject without a valid code")
                continue
            definitions.setdefault(code, item)

    missing = [code for code in SUBJECT_ORDER if code not in definitions]
    extra = sorted(code for code in definitions if code not in SUBJECT_ORDER)
    require(not missing, f"subjects: missing required codes {missing}", errors)
    require(not extra, f"subjects: unexpected codes {extra}", errors)
    if missing:
        return [], {}

    rows = []
    for index, code in enumerate(SUBJECT_ORDER, start=1):
        source = definitions[code]
        name = source.get("name")
        category = source.get("category")
        require(isinstance(name, str) and bool(name), f"subjects.{code}: name is missing", errors)
        require(
            category == SUBJECT_CATEGORIES[code],
            f"subjects.{code}: category must be {SUBJECT_CATEGORIES[code]!r}",
            errors,
        )
        rows.append({
            "id": index,
            "code": code,
            "name": name or code,
            "category": SUBJECT_CATEGORIES[code],
            "sort_order": index,
        })
    return rows, {row["code"]: row["id"] for row in rows}


def build_nodes(packages, subject_ids, errors):
    rows: list[dict] = []
    by_uid: dict[str, dict] = {}
    duplicates = 0

    # Canonical 4-subject Hebei ZSB syllabus tree from syllabusSpine.json (eliminates legacy M2/orphan trees)
    for code in SUBJECT_ORDER:
        subject_id = subject_ids.get(code)
        spine = get_subject_spine(code)
        if subject_id is None or spine is None:
            errors.append(f"syllabusSpine: missing subject {code!r}")
            continue
        for ch in spine.get("chapters") or []:
            ch_uid = ch["uid"]
            row = {
                "id": len(rows) + 1,
                "uid": ch_uid,
                "subject_id": subject_id,
                "subject_code": code,
                "parent_id": None,
                "parent_uid": None,
                "title": ch["title"],
                "level": 1,
                "weight": spine_weight_to_db_weight(ch.get("weight", 10)),
                "verification_status": "verified",
                "summary_md": ch.get("summary_md", ""),
                "sort_order": int(ch.get("chapter_order", 0)),
            }
            rows.append(row)
            by_uid[ch_uid] = row

    for code in SUBJECT_ORDER:
        subject_id = subject_ids.get(code)
        spine = get_subject_spine(code)
        if subject_id is None or spine is None:
            continue
        for ch in spine.get("chapters") or []:
            parent = by_uid[ch["uid"]]
            for sec in ch.get("sections") or []:
                sec_uid = sec["uid"]
                summary = f"【{sec.get('score_label', '')}】{sec.get('exam_focus', '')}".strip()
                row = {
                    "id": len(rows) + 1,
                    "uid": sec_uid,
                    "subject_id": subject_id,
                    "subject_code": code,
                    "parent_id": parent["id"],
                    "parent_uid": parent["uid"],
                    "title": sec["title"],
                    "level": 2,
                    "weight": spine_weight_to_db_weight(sec.get("weight", 8)),
                    "verification_status": "verified",
                    "summary_md": summary,
                    "sort_order": int(sec.get("step_order", 0)),
                }
                rows.append(row)
                by_uid[sec_uid] = row

    for _path, document in packages:
        for item in document.get("knowledge_nodes") or []:
            if item.get("uid") in by_uid:
                duplicates += 1
    return rows, by_uid, duplicates


def build_edges(packages, subject_ids, nodes_by_uid, errors):
    rows: list[dict] = []
    seen: set[str] = set()
    seen_pairs: set[tuple[int, int, str]] = set()
    duplicates = 0

    # 1. Sequential prerequisite edges across ordered sections per subject
    for code in SUBJECT_ORDER:
        subject_id = subject_ids.get(code)
        if subject_id is None:
            continue
        ordered = get_ordered_sections(code)
        for idx in range(len(ordered) - 1):
            src = nodes_by_uid.get(ordered[idx]["uid"])
            tgt = nodes_by_uid.get(ordered[idx + 1]["uid"])
            if src and tgt and src["id"] != tgt["id"]:
                pair_key = (src["id"], tgt["id"], "causes")
                seen_pairs.add(pair_key)
                rows.append({
                    "id": len(rows) + 1,
                    "subject_id": subject_id,
                    "source_node_id": src["id"],
                    "target_node_id": tgt["id"],
                    "relation_type": "causes",
                    "label": "先修递进",
                })

    # 2. Seed semantic edges (remapped onto canonical nodes, skipping self-loops/unresolved legacy)
    for _path, document in packages:
        for item in document.get("knowledge_edges") or []:
            uid = item.get("uid")
            if isinstance(uid, str) and uid:
                if uid in seen:
                    duplicates += 1
                    continue
                seen.add(uid)
            code = item.get("subject_code")
            subject_id = require_subject(item, subject_ids, "knowledge_edges", errors)
            if subject_id is None or not isinstance(code, str):
                continue
            src_uid = resolve_canonical_node_uid(code, item.get("source_node_uid"))
            tgt_uid = resolve_canonical_node_uid(code, item.get("target_node_uid"))
            source = nodes_by_uid.get(src_uid) if src_uid else None
            target = nodes_by_uid.get(tgt_uid) if tgt_uid else None
            if source is None or target is None or source["id"] == target["id"]:
                continue
            if source["subject_id"] != subject_id or target["subject_id"] != subject_id:
                continue
            rel_type = item.get("relation_type") or "relates"
            pair_key = (source["id"], target["id"], rel_type)
            if pair_key in seen_pairs:
                duplicates += 1
                continue
            seen_pairs.add(pair_key)
            rows.append(pick(item, EDGE_FIELDS, {
                "id": len(rows) + 1,
                "subject_id": subject_id,
                "source_node_id": source["id"],
                "target_node_id": target["id"],
            }))
    return rows, duplicates


def classify_source(source_ref) -> str:
    text = source_ref if isinstance(source_ref, str) else ""
    lowered = text.lower()
    if "模拟" in text or "mock" in lowered:
        return "mock"
    if "真题" in text or "past" in lowered:
        return "past_exam"
    return "sample"


def build_questions(packages, subject_ids, nodes_by_uid, errors):
    rows: list[dict] = []
    by_uid: dict[str, dict] = {}
    duplicates = 0
    for path, document in packages:
        meta = document.get("meta") or {}
        source_year = meta.get("exam_year_ref") if isinstance(meta.get("exam_year_ref"), int) else None
        for item in document.get("questions") or []:
            uid = item.get("uid")
            if not isinstance(uid, str) or not uid:
                errors.append(f"{path.name}: question without uid")
                continue
            if uid in by_uid:
                duplicates += 1
                continue
            subject_id = require_subject(item, subject_ids, "questions", errors)
            if subject_id is None:
                continue
            subject_code = item.get("subject_code") or ""
            raw_node_uid = item.get("node_uid") or None
            resolved_uid = classify_node_uid(
                subject_code,
                title=item.get("stem_md") or "",
                body=item.get("analysis_md") or "",
                tags=list(item.get("tags") or []),
                node_uid=raw_node_uid,
            )
            node = nodes_by_uid.get(resolved_uid) if resolved_uid else None
            node_uid = node["uid"] if node else None
            if node is not None and node["subject_id"] != subject_id:
                errors.append(f"questions {uid}: node belongs to another subject")
                continue
            row = pick(item, QUESTION_FIELDS, {
                "id": len(rows) + 1,
                "subject_id": subject_id,
                "source_origin": item.get("source_origin", "builtin_seed"),
                "needs_review": item.get("needs_review", False),
                "node_id": node["id"] if node else None,
                "node_uid": node_uid,
                "source_type": classify_source(item.get("source_ref")),
                "source_year": source_year,
                "tags_json": list(item.get("tags") or []),
                "version": 1,
            })
            rows.append(row)
            by_uid[uid] = row
    return rows, by_uid, duplicates


def build_flashcards(packages, subject_ids, nodes_by_uid, questions_by_uid, errors):
    rows: list[dict] = []
    seen: set[str] = set()
    duplicates = 0
    for path, document in packages:
        for item in document.get("flashcards") or []:
            uid = item.get("uid")
            if not isinstance(uid, str) or not uid:
                errors.append(f"{path.name}: flashcard without uid")
                continue
            if uid in seen:
                duplicates += 1
                continue
            seen.add(uid)
            subject_id = require_subject(item, subject_ids, "flashcards", errors)
            if subject_id is None:
                continue
            subject_code = item.get("subject_code") or ""
            raw_node_uid = item.get("node_uid") or None
            resolved_uid = classify_node_uid(
                subject_code,
                title=item.get("front_md") or "",
                body=item.get("back_md") or "",
                tags=list(item.get("tags") or []),
                node_uid=raw_node_uid,
            )
            node = nodes_by_uid.get(resolved_uid) if resolved_uid else None
            if node is not None and node["subject_id"] != subject_id:
                errors.append(f"flashcards {uid}: node belongs to another subject")
                continue
            question_uid = item.get("source_question_uid") or None
            question = questions_by_uid.get(question_uid) if question_uid else None
            if question_uid and question is None:
                errors.append(f"flashcards {uid}: unknown source_question_uid {question_uid!r}")
                continue
            if question is not None and question["subject_id"] != subject_id:
                errors.append(f"flashcards {uid}: source question belongs to another subject")
                continue
            rows.append(pick(item, FLASHCARD_FIELDS, {
                "id": len(rows) + 1,
                "subject_id": subject_id,
                "source_origin": item.get("source_origin", "builtin_seed"),
                "needs_review": item.get("needs_review", False),
                "node_id": node["id"] if node else None,
                "source_question_id": question["id"] if question else None,
                "tags_json": list(item.get("tags") or []),
            }))
    return rows, duplicates


def build_notes(packages, subject_ids, nodes_by_uid, errors):
    rows: list[dict] = []
    seen: set[str] = set()
    duplicates = 0
    for path, document in packages:
        for item in document.get("knowledge_notes") or []:
            uid = item.get("uid")
            if not isinstance(uid, str) or not uid:
                errors.append(f"{path.name}: note without uid")
                continue
            if uid in seen:
                duplicates += 1
                continue
            seen.add(uid)
            subject_id = require_subject(item, subject_ids, "knowledge_notes", errors)
            if subject_id is None:
                continue
            subject_code = item.get("subject_code") or ""
            raw_node_uid = item.get("node_uid") or None
            resolved_uid = classify_node_uid(
                subject_code,
                title=item.get("title") or "",
                body=item.get("raw_text_md") or "",
                node_uid=raw_node_uid,
            )
            node = nodes_by_uid.get(resolved_uid) if resolved_uid else None
            if node is not None and node["subject_id"] != subject_id:
                errors.append(f"knowledge_notes {uid}: node belongs to another subject")
                continue
            rows.append(pick(item, NOTE_FIELDS, {
                "id": len(rows) + 1,
                "subject_id": subject_id,
                "source_origin": item.get("source_origin", "builtin_seed"),
                "needs_review": item.get("needs_review", False),
                "node_id": node["id"] if node else None,
                "annotations_json": list(item.get("annotations_json") or []),
                "confusable_pairs_json": list(item.get("confusable_pairs_json") or []),
            }))
    return rows, duplicates


def build_major_mappings(policy: dict, errors):
    rows = []
    seen = set()
    for item in policy.get("major_mappings") or []:
        uid = item.get("uid")
        if not isinstance(uid, str) or not uid:
            errors.append("major_mappings: entry without uid")
            continue
        if uid in seen:
            errors.append(f"major_mappings: duplicate uid {uid!r}")
            continue
        seen.add(uid)
        rows.append(pick(item, MAJOR_FIELDS, {
            "id": len(rows) + 1,
            "exam_subjects_json": list(item.get("exam_subjects") or []),
        }))
    return rows


def tuition_note(item: dict) -> str:
    low, high = item.get("tuition_min"), item.get("tuition_max")
    if isinstance(low, int) and isinstance(high, int):
        return f"学费 {low}-{high} 元/年" if low != high else f"学费 {low} 元/年"
    if isinstance(low, int):
        return f"学费 {low} 元/年起"
    if isinstance(high, int):
        return f"学费不超过 {high} 元/年"
    return ""


def build_schools(policy: dict, errors):
    rows = []
    by_uid: dict[str, dict] = {}
    for item in policy.get("schools") or []:
        uid = item.get("uid")
        if not isinstance(uid, str) or not uid:
            errors.append("schools: entry without uid")
            continue
        if uid in by_uid:
            errors.append(f"schools: duplicate uid {uid!r}")
            continue
        row = pick(item, SCHOOL_FIELDS, {
            "id": len(rows) + 1,
            "joint_groups_json": list(item.get("joint_groups") or []),
            "majors_json": list(item.get("majors") or []),
            "tuition_note": tuition_note(item),
        })
        rows.append(row)
        by_uid[uid] = row
    return rows, by_uid


def build_score_lines(policy: dict, schools_by_uid: dict[str, dict], errors):
    rows = []
    seen = set()
    for item in policy.get("score_lines") or []:
        uid = item.get("uid")
        if not isinstance(uid, str) or not uid:
            errors.append("score_lines: entry without uid")
            continue
        if uid in seen:
            errors.append(f"score_lines: duplicate uid {uid!r}")
            continue
        seen.add(uid)
        school_uid = item.get("school_uid") or None
        school = schools_by_uid.get(school_uid) if school_uid else None
        if school_uid and school is None:
            errors.append(f"score_lines {uid}: unknown school_uid {school_uid!r}")
            continue
        line_type = item.get("line_type")
        if line_type == "provincial_control" and school is not None:
            errors.append(f"score_lines {uid}: provincial control line must not reference a school")
            continue
        if line_type in ("filing_min", "admission_min") and school is None:
            errors.append(f"score_lines {uid}: school line requires a school reference")
            continue
        full_score = item.get("full_score")
        score = item.get("score")
        if isinstance(score, (int, float)) and isinstance(full_score, int) and score > full_score:
            errors.append(f"score_lines {uid}: score exceeds full_score")
            continue
        rows.append(pick(item, SCORE_LINE_FIELDS, {
            "id": len(rows) + 1,
            "school_id": school["id"] if school else None,
            "school_name": school["name"] if school else "",
            "school_type": school["school_type"] if school else "",
            "max_score": full_score,
        }))
    return rows


def main() -> int:
    try:
        package_paths = sorted(SEED_DIR.glob("*.zsb.json"), key=lambda path: path.name)
        if not package_paths:
            raise BuildError(f"{SEED_DIR.relative_to(ROOT)}: no *.zsb.json packages found")
        packages = [(path, load_json(path)) for path in package_paths]
        policy = load_json(POLICY_PATH)

        errors: list[str] = []
        subjects, subject_ids = build_subjects(packages, errors)
        nodes, nodes_by_uid, node_dups = build_nodes(packages, subject_ids, errors)
        edges, edge_dups = build_edges(packages, subject_ids, nodes_by_uid, errors)
        questions, questions_by_uid, question_dups = build_questions(
            packages, subject_ids, nodes_by_uid, errors,
        )
        flashcards, flashcard_dups = build_flashcards(
            packages, subject_ids, nodes_by_uid, questions_by_uid, errors,
        )
        notes, note_dups = build_notes(packages, subject_ids, nodes_by_uid, errors)
        major_mappings = build_major_mappings(policy, errors)
        schools, schools_by_uid = build_schools(policy, errors)
        score_lines = build_score_lines(policy, schools_by_uid, errors)

        for name, rows in (
            ("major_mappings", major_mappings), ("schools", schools), ("score_lines", score_lines),
        ):
            expected = len(policy.get(name) or [])
            require(expected > 0 and len(rows) == expected,
                    f"{name}: expected {expected} non-empty source rows, got {len(rows)}", errors)

        if errors:
            raise BuildError("\n".join(errors))

        bundle = {
            "bundle_version": "1.0",
            "hebei_syllabus_2026": load_json(SEED_DIR / "hebei_syllabus_2026.json"),
            "generated_from": [path.name for path in package_paths],
            "exam_profiles": [
                {**profile, "subject_configs_json": [dict(config) for config in SUBJECT_CONFIGS]}
                for profile in EXAM_PROFILES
            ],
            "subjects": subjects,
            "knowledge_nodes": nodes,
            "knowledge_edges": edges,
            "questions": questions,
            "flashcards": flashcards,
            "notes": notes,
            "major_mappings": major_mappings,
            "schools": schools,
            "score_lines": score_lines,
            "manifest": {
                "subjects": len(subjects),
                "knowledge_nodes": len(nodes),
                "knowledge_edges": len(edges),
                "questions": len(questions),
                "flashcards": len(flashcards),
                "notes": len(notes),
                "major_mappings": len(major_mappings),
                "schools": len(schools),
                "score_lines": len(score_lines),
            },
        }

        OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT_PATH.write_text(
            json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
    except BuildError as exc:
        print("[FAIL] offline seed bundle build failed:")
        for line in str(exc).splitlines():
            print(f"  - {line}")
        return 1

    print(f"[OK] packages read (sorted): {', '.join(path.name for path in package_paths)}")
    if any((node_dups, edge_dups, question_dups, flashcard_dups, note_dups)):
        print(
            "[INFO] duplicate uid dropped (first definition kept): "
            f"nodes={node_dups}, edges={edge_dups}, questions={question_dups}, "
            f"flashcards={flashcard_dups}, notes={note_dups}"
        )
    print(
        "[OK] rows: "
        f"subjects={len(subjects)}, knowledge_nodes={len(nodes)}, knowledge_edges={len(edges)}, "
        f"questions={len(questions)}, flashcards={len(flashcards)}, notes={len(notes)}, "
        f"major_mappings={len(major_mappings)}, schools={len(schools)}, score_lines={len(score_lines)}"
    )
    print(f"[OK] wrote {OUTPUT_PATH.relative_to(ROOT).as_posix()} ({OUTPUT_PATH.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
