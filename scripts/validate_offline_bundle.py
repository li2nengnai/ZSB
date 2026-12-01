#!/usr/bin/env python3
"""Validate the generated standalone-offline seed bundle.

Checks ``frontend/src/data/offlineSeedBundle.json`` against section 2 of
``docs/STANDALONE_OFFLINE_AND_UPDATE_SPEC.md``:

* exact top-level / per-entity field sets;
* manifest statistics equal the real array lengths;
* the four subjects are present in the locked order;
* admission policy rows match the source seed;
* every numeric id is continuous from 1 and every uid is unique;
* every foreign key resolves (0 dangling references).

Only the Python standard library is used.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from build_offline_seed_bundle import build_major_mappings, build_schools, build_score_lines
from validate_policy_reference import SEED_PATH as POLICY_PATH, read_policy

ROOT = Path(__file__).resolve().parents[1]
BUNDLE_PATH = ROOT / "frontend" / "src" / "data" / "offlineSeedBundle.json"
SEED_DIR = ROOT / "backend" / "seed_data"

SUBJECT_ORDER = ("politics", "english", "math1", "it_intro")
SUBJECT_CATEGORIES = {
    "politics": "common",
    "english": "common",
    "math1": "professional",
    "it_intro": "professional",
}
SUBJECT_CONFIGS = [
    ("politics", 100, 60, "common"),
    ("english", 100, 60, "common"),
    ("math1", 150, 90, "professional"),
    ("it_intro", 150, 90, "professional"),
]

BUNDLE_FIELDS = (
    "hebei_syllabus_2026",
    "bundle_version", "generated_from", "exam_profiles", "subjects",
    "knowledge_nodes", "knowledge_edges", "questions", "flashcards", "notes",
    "major_mappings", "schools", "score_lines", "manifest",
)
MANIFEST_FIELDS = (
    "subjects", "knowledge_nodes", "knowledge_edges", "questions", "flashcards",
    "notes", "major_mappings", "schools", "score_lines",
)
EXAM_PROFILE_FIELDS = (
    "id", "uid", "name", "exam_year", "joint_group", "syllabus_version",
    "exam_date", "policy_status", "subject_configs_json", "is_default",
)
SUBJECT_FIELDS = ("id", "code", "name", "category", "sort_order")
NODE_FIELDS = (
    "id", "uid", "subject_id", "subject_code", "parent_id", "parent_uid", "title",
    "level", "weight", "verification_status", "summary_md", "sort_order",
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

Q_TYPES = {"single", "multiple", "judge", "fill", "essay", "calc"}
CARD_TYPES = {"basic", "cloze", "mnemonic", "vocab", "pair"}
RELATION_TYPES = {"contains", "contrasts", "causes", "mnemonic_group", "relates"}
SCHOOL_TYPES = {"public", "private", "independent"}
LINE_TYPES = {"provincial_control", "filing_min", "admission_min"}
CANDIDATE_CATEGORIES = {"ordinary", "special_poor", "retired_soldier", "skill_competition"}


def read_bundle(errors: list[str]) -> dict | None:
    if not BUNDLE_PATH.is_file():
        errors.append(f"{BUNDLE_PATH.relative_to(ROOT)}: file is missing")
        return None
    try:
        text = BUNDLE_PATH.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        errors.append(f"{BUNDLE_PATH.relative_to(ROOT)}: cannot read UTF-8 text ({exc})")
        return None
    try:
        bundle = json.loads(text)
    except json.JSONDecodeError as exc:
        errors.append(f"{BUNDLE_PATH.relative_to(ROOT)}: invalid JSON ({exc})")
        return None
    if not isinstance(bundle, dict):
        errors.append(f"{BUNDLE_PATH.relative_to(ROOT)}: root value must be a JSON object")
        return None
    return bundle


def check_fields(label: str, row: dict, expected: tuple[str, ...], errors: list[str]) -> bool:
    actual = set(row)
    expected_set = set(expected)
    missing = sorted(expected_set - actual)
    extra = sorted(actual - expected_set)
    ok = True
    if missing:
        errors.append(f"{label}: missing fields {missing}")
        ok = False
    if extra:
        errors.append(f"{label}: unexpected fields {extra}")
        ok = False
    return ok


def check_rows(label: str, bundle: dict, fields: tuple[str, ...], errors: list[str]) -> list[dict]:
    rows = bundle.get(label)
    if not isinstance(rows, list):
        errors.append(f"{label}: must be a JSON array")
        return []
    valid: list[dict] = []
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            errors.append(f"{label}[{index}]: must be a JSON object")
            continue
        check_fields(f"{label}[{index}]", row, fields, errors)
        valid.append(row)
    ids = [row.get("id") for row in valid]
    if ids != list(range(1, len(valid) + 1)):
        errors.append(f"{label}: ids must be continuous 1..{len(valid)}, got {ids[:8]}...")
    return valid


def check_unique_uids(label: str, rows: list[dict], errors: list[str]) -> None:
    seen: set[str] = set()
    duplicates: list[str] = []
    for row in rows:
        uid = row.get("uid")
        if not isinstance(uid, str) or not uid:
            errors.append(f"{label}: missing or non-string uid")
            continue
        if uid in seen:
            duplicates.append(uid)
        seen.add(uid)
    if duplicates:
        errors.append(f"{label}: duplicate uid(s) {sorted(set(duplicates))[:5]}")


def check_manifest(bundle: dict, stats: dict[str, int], errors: list[str]) -> None:
    manifest = bundle.get("manifest")
    if not isinstance(manifest, dict):
        errors.append("manifest: must be a JSON object")
        return
    check_fields("manifest", manifest, MANIFEST_FIELDS, errors)
    for key in MANIFEST_FIELDS:
        expected = stats.get(key)
        value = manifest.get(key)
        if not isinstance(value, int) or isinstance(value, bool):
            errors.append(f"manifest.{key}: must be an integer")
        elif value != expected:
            errors.append(f"manifest.{key}: declared {value} but array has {expected} rows")


def main() -> int:
    errors: list[str] = []
    bundle = read_bundle(errors)
    if bundle is None:
        print("[FAIL] offline bundle validation failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    check_fields("bundle", bundle, BUNDLE_FIELDS, errors)
    if bundle.get("bundle_version") != "1.0":
        errors.append("bundle_version: must be '1.0'")

    generated_from = bundle.get("generated_from")
    if not isinstance(generated_from, list) or not generated_from:
        errors.append("generated_from: must be a non-empty array")
        generated_from = []
    else:
        if not all(isinstance(name, str) and name for name in generated_from):
            errors.append("generated_from: every entry must be a non-empty string")
        if len(set(generated_from)) != len(generated_from):
            errors.append("generated_from: contains duplicate file names")
        seed_files = sorted(path.name for path in SEED_DIR.glob("*.zsb.json"))
        if seed_files and sorted(generated_from) != seed_files:
            errors.append(
                "generated_from: does not match backend/seed_data/*.zsb.json "
                f"(bundle={sorted(generated_from)}, disk={seed_files})"
            )

    exam_profiles = check_rows("exam_profiles", bundle, EXAM_PROFILE_FIELDS, errors)
    if len(exam_profiles) != 2:
        errors.append(f"exam_profiles: expected 2 rows, got {len(exam_profiles)}")
    expected_profiles = (
        ("exam-2026-ligong3", 2026, "historical", "2026-04-18", False),
        ("exam-2027-ligong3", 2027, "active", None, True),
    )
    for index, expected in enumerate(expected_profiles):
        if index >= len(exam_profiles):
            break
        profile = exam_profiles[index]
        uid, year, status, exam_date, is_default = expected
        label = f"exam_profiles[{index}]"
        if profile.get("uid") != uid:
            errors.append(f"{label}: uid must be {uid!r}")
        if profile.get("exam_year") != year:
            errors.append(f"{label}: exam_year must be {year}")
        if profile.get("policy_status") != status:
            errors.append(f"{label}: policy_status must be {status!r}")
        if profile.get("exam_date") != exam_date:
            errors.append(f"{label}: exam_date must be {exam_date!r}")
        if profile.get("is_default") is not is_default:
            errors.append(f"{label}: is_default must be {is_default}")
        configs = profile.get("subject_configs_json")
        if not isinstance(configs, list) or len(configs) != 4:
            errors.append(f"{label}.subject_configs_json: must contain 4 subjects")
            continue
        for config_index, (code, full_score, duration, category) in enumerate(SUBJECT_CONFIGS):
            config = configs[config_index]
            if not isinstance(config, dict):
                errors.append(f"{label}.subject_configs_json[{config_index}]: must be an object")
                continue
            actual = (
                config.get("subject_code"), config.get("full_score"),
                config.get("duration_min"), config.get("category"),
            )
            if actual != (code, full_score, duration, category):
                errors.append(
                    f"{label}.subject_configs_json[{config_index}]: expected "
                    f"{(code, full_score, duration, category)}, got {actual}"
                )

    subjects = check_rows("subjects", bundle, SUBJECT_FIELDS, errors)
    if len(subjects) != 4:
        errors.append(f"subjects: expected 4 rows, got {len(subjects)}")
    for index, code in enumerate(SUBJECT_ORDER):
        if index >= len(subjects):
            break
        subject = subjects[index]
        label = f"subjects[{index}]"
        if subject.get("code") != code:
            errors.append(f"{label}: code must be {code!r} (fixed order)")
        if subject.get("id") != index + 1:
            errors.append(f"{label}: id must be {index + 1}")
        if not isinstance(subject.get("name"), str) or not subject.get("name"):
            errors.append(f"{label}: name must be a non-empty string")
        if subject.get("category") != SUBJECT_CATEGORIES[code]:
            errors.append(f"{label}: category must be {SUBJECT_CATEGORIES[code]!r}")
        if subject.get("sort_order") != index + 1:
            errors.append(f"{label}: sort_order must be {index + 1}")

    nodes = check_rows("knowledge_nodes", bundle, NODE_FIELDS, errors)
    edges = check_rows("knowledge_edges", bundle, EDGE_FIELDS, errors)
    questions = check_rows("questions", bundle, QUESTION_FIELDS, errors)
    flashcards = check_rows("flashcards", bundle, FLASHCARD_FIELDS, errors)
    notes = check_rows("notes", bundle, NOTE_FIELDS, errors)
    majors = check_rows("major_mappings", bundle, MAJOR_FIELDS, errors)
    schools = check_rows("schools", bundle, SCHOOL_FIELDS, errors)
    score_lines = check_rows("score_lines", bundle, SCORE_LINE_FIELDS, errors)

    for label, rows in (
        ("knowledge_nodes", nodes),
        ("questions", questions),
        ("flashcards", flashcards),
        ("notes", notes),
        ("major_mappings", majors),
        ("schools", schools),
        ("score_lines", score_lines),
    ):
        check_unique_uids(label, rows, errors)

    for label, rows in (
        ("knowledge_nodes", nodes),
        ("questions", questions),
        ("flashcards", flashcards),
        ("notes", notes),
    ):
        if not rows:
            errors.append(f"{label}: must not be empty")

    try:
        policy = read_policy(POLICY_PATH)
    except (OSError, ValueError) as exc:
        errors.append(f"{POLICY_PATH.name}: cannot read policy seed ({exc})")
    else:
        source_majors = build_major_mappings(policy, errors)
        source_schools, source_schools_by_uid = build_schools(policy, errors)
        source_score_lines = build_score_lines(policy, source_schools_by_uid, errors)
        for name, actual, expected in (
            ("major_mappings", majors, source_majors),
            ("schools", schools, source_schools),
            ("score_lines", score_lines, source_score_lines),
        ):
            if actual != expected:
                errors.append(f"{name}: bundle differs from {POLICY_PATH.name}")

    subjects_by_id = {row.get("id"): row for row in subjects}
    nodes_by_id = {row.get("id"): row for row in nodes}
    nodes_by_uid = {row.get("uid"): row for row in nodes}
    questions_by_id = {row.get("id"): row for row in questions}
    schools_by_id = {row.get("id"): row for row in schools}

    fk_checks = 0
    dangling = 0

    def ref(table: dict, value, label: str) -> dict | None:
        nonlocal fk_checks, dangling
        fk_checks += 1
        row = table.get(value)
        if row is None:
            dangling += 1
            errors.append(f"{label}: dangling reference {value!r}")
        return row

    for row in nodes:
        label = f"knowledge_nodes {row.get('uid')}"
        subject = ref(subjects_by_id, row.get("subject_id"), f"{label}.subject_id")
        if subject is not None and row.get("subject_code") != subject.get("code"):
            errors.append(f"{label}: subject_code does not match subject_id")
        parent_id, parent_uid = row.get("parent_id"), row.get("parent_uid")
        if (parent_id is None) != (parent_uid is None):
            errors.append(f"{label}: parent_id and parent_uid must both be set or both be null")
        if parent_id is not None:
            parent = ref(nodes_by_id, parent_id, f"{label}.parent_id")
            if parent is not None:
                if parent.get("uid") != parent_uid:
                    errors.append(f"{label}: parent_uid does not match parent_id")
                if parent.get("subject_id") != row.get("subject_id"):
                    errors.append(f"{label}: parent belongs to another subject")
                if row.get("level") != parent.get("level", 0) + 1:
                    errors.append(f"{label}: level must be parent.level + 1")
        elif row.get("level") != 1:
            errors.append(f"{label}: root node level must be 1")

    for row in edges:
        label = f"knowledge_edges id={row.get('id')}"
        subject = ref(subjects_by_id, row.get("subject_id"), f"{label}.subject_id")
        source = ref(nodes_by_id, row.get("source_node_id"), f"{label}.source_node_id")
        target = ref(nodes_by_id, row.get("target_node_id"), f"{label}.target_node_id")
        if source is not None and target is not None and source.get("id") == target.get("id"):
            errors.append(f"{label}: self-loop is not allowed")
        for node in (source, target):
            if node is not None and subject is not None and node.get("subject_id") != subject.get("id"):
                errors.append(f"{label}: endpoint belongs to another subject")
        if row.get("relation_type") not in RELATION_TYPES:
            errors.append(f"{label}: invalid relation_type {row.get('relation_type')!r}")

    for row in questions:
        label = f"questions {row.get('uid')}"
        subject = ref(subjects_by_id, row.get("subject_id"), f"{label}.subject_id")
        if subject is not None and row.get("subject_code") != subject.get("code"):
            errors.append(f"{label}: subject_code does not match subject_id")
        if row.get("node_id") is None:
            if row.get("node_uid") is not None:
                errors.append(f"{label}: node_uid must be null when node_id is null")
        else:
            node = ref(nodes_by_id, row.get("node_id"), f"{label}.node_id")
            if node is not None:
                if node.get("uid") != row.get("node_uid"):
                    errors.append(f"{label}: node_uid does not match node_id")
                if node.get("subject_id") != row.get("subject_id"):
                    errors.append(f"{label}: node belongs to another subject")
        if row.get("q_type") not in Q_TYPES:
            errors.append(f"{label}: invalid q_type {row.get('q_type')!r}")
        options = row.get("options_json")
        if options is not None and not isinstance(options, dict):
            errors.append(f"{label}: options_json must be an object or null")
        if not isinstance(row.get("answer_json"), dict):
            errors.append(f"{label}: answer_json must be an object")
        if not isinstance(row.get("tags_json"), list):
            errors.append(f"{label}: tags_json must be an array")
        if not isinstance(row.get("difficulty"), int) or not 1 <= row.get("difficulty", 0) <= 5:
            errors.append(f"{label}: difficulty must be an integer 1..5")
        if not isinstance(row.get("version"), int):
            errors.append(f"{label}: version must be an integer")
        if not isinstance(row.get("source_year"), int):
            errors.append(f"{label}: source_year must be an integer")

    for row in flashcards:
        label = f"flashcards {row.get('uid')}"
        subject = ref(subjects_by_id, row.get("subject_id"), f"{label}.subject_id")
        if row.get("node_id") is not None:
            node = ref(nodes_by_id, row.get("node_id"), f"{label}.node_id")
            if node is not None and subject is not None and node.get("subject_id") != subject.get("id"):
                errors.append(f"{label}: node belongs to another subject")
        if row.get("card_type") not in CARD_TYPES:
            errors.append(f"{label}: invalid card_type {row.get('card_type')!r}")
        if not isinstance(row.get("tags_json"), list):
            errors.append(f"{label}: tags_json must be an array")
        if row.get("source_question_id") is not None:
            question = ref(questions_by_id, row.get("source_question_id"), f"{label}.source_question_id")
            if question is not None and question.get("subject_id") != row.get("subject_id"):
                errors.append(f"{label}: source question belongs to another subject")

    for row in notes:
        label = f"notes {row.get('uid')}"
        subject = ref(subjects_by_id, row.get("subject_id"), f"{label}.subject_id")
        if row.get("node_id") is not None:
            node = ref(nodes_by_id, row.get("node_id"), f"{label}.node_id")
            if node is not None and subject is not None and node.get("subject_id") != subject.get("id"):
                errors.append(f"{label}: node belongs to another subject")
        for field in ("annotations_json", "confusable_pairs_json"):
            if not isinstance(row.get(field), list):
                errors.append(f"{label}: {field} must be an array")

    for row in majors:
        label = f"major_mappings {row.get('uid')}"
        if not isinstance(row.get("exam_subjects_json"), list) or not row.get("exam_subjects_json"):
            errors.append(f"{label}: exam_subjects_json must be a non-empty array")
        for field in ("junior_major_code", "junior_major_name", "undergrad_major_name"):
            if not isinstance(row.get(field), str) or not row.get(field):
                errors.append(f"{label}: {field} must be a non-empty string")

    for row in schools:
        label = f"schools {row.get('uid')}"
        if row.get("school_type") not in SCHOOL_TYPES:
            errors.append(f"{label}: invalid school_type {row.get('school_type')!r}")
        if not isinstance(row.get("name"), str) or not row.get("name"):
            errors.append(f"{label}: name must be a non-empty string")
        for field in ("joint_groups_json", "majors_json"):
            if not isinstance(row.get(field), list):
                errors.append(f"{label}: {field} must be an array")

    for row in score_lines:
        label = f"score_lines {row.get('uid')}"
        subject_school = row.get("school_id")
        if subject_school is None:
            if row.get("line_type") != "provincial_control":
                errors.append(f"{label}: only provincial_control lines may omit school_id")
            if row.get("school_name") != "" or row.get("school_type") != "":
                errors.append(f"{label}: school_name/school_type must be empty without a school")
        else:
            school = ref(schools_by_id, subject_school, f"{label}.school_id")
            if school is not None:
                if row.get("school_name") != school.get("name"):
                    errors.append(f"{label}: school_name does not match school_id")
                if row.get("school_type") != school.get("school_type"):
                    errors.append(f"{label}: school_type does not match school_id")
            if row.get("line_type") not in {"filing_min", "admission_min"}:
                errors.append(f"{label}: school lines must be filing_min or admission_min")
        if row.get("line_type") not in LINE_TYPES:
            errors.append(f"{label}: invalid line_type {row.get('line_type')!r}")
        if row.get("candidate_category") not in CANDIDATE_CATEGORIES:
            errors.append(f"{label}: invalid candidate_category {row.get('candidate_category')!r}")
        score, max_score = row.get("score"), row.get("max_score")
        if not isinstance(max_score, int) or not isinstance(score, (int, float)):
            errors.append(f"{label}: score/max_score must be numeric")
        elif score > max_score:
            errors.append(f"{label}: score exceeds max_score")
        plan_count = row.get("plan_count")
        if plan_count is not None and (not isinstance(plan_count, int) or plan_count < 0):
            errors.append(f"{label}: plan_count must be a non-negative integer or null")

    stats = {
        "subjects": len(subjects),
        "knowledge_nodes": len(nodes),
        "knowledge_edges": len(edges),
        "questions": len(questions),
        "flashcards": len(flashcards),
        "notes": len(notes),
        "major_mappings": len(majors),
        "schools": len(schools),
        "score_lines": len(score_lines),
    }
    check_manifest(bundle, stats, errors)

    print("-" * 64)
    if errors:
        print("[FAIL] offline bundle validation failed:")
        for error in errors[:80]:
            print(f"  - {error}")
        if len(errors) > 80:
            print(f"  ... and {len(errors) - 80} more error(s)")
        return 1

    print("[PASS] offline seed bundle is valid")
    print(
        "[PASS] manifest matches arrays: "
        + ", ".join(f"{key}={stats[key]}" for key in MANIFEST_FIELDS)
    )
    print("[PASS] subjects: 4 in fixed order (politics=1, english=2, math1=3, it_intro=4)")
    print(f"[PASS] admission policy: {len(majors)} major mappings / "
          f"{len(schools)} schools / {len(score_lines)} score lines")
    print(f"[PASS] foreign keys: {fk_checks} checked, {dangling} dangling")
    total_uids = sum(len(rows) for rows in (nodes, questions, flashcards, notes, majors, schools, score_lines))
    print(f"[PASS] uids: {total_uids} rows checked, 0 duplicates")
    print(f"[PASS] bundle: {BUNDLE_PATH.relative_to(ROOT).as_posix()} ({BUNDLE_PATH.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
