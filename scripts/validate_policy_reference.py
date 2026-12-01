#!/usr/bin/env python3
"""校验河北专升本政策参考数据及理工 3/4 年度覆盖。"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

SEED_PATH = Path(__file__).resolve().parents[1] / "backend/seed_data/policy_hebei_reference.json"

SCHOOL_TYPES = ("public", "private", "independent")
CATEGORIES = ("ordinary", "special_poor", "retired_soldier", "skill_competition")
LINE_TYPES = ("provincial_control", "filing_min", "admission_min")
STATUSES = ("verified", "unverified", "sample_reference")
GROUPS = ("ligong3", "ligong4")
YEARS = (2025, 2026)
CONTROL_CATEGORIES = ("ordinary", "special_poor")

TOP_LEVEL_FIELDS = ("schema_version", "region", "generated_note", "major_mappings", "schools", "score_lines")
MAPPING_FIELDS = (
    "uid", "junior_major_code", "junior_major_name", "undergrad_major_name", "joint_group",
    "exam_subjects", "policy_year", "source_ref", "verification_status", "note",
)
SCHOOL_FIELDS = (
    "uid", "school_code", "name", "city", "school_type", "tuition_min", "tuition_max",
    "joint_groups", "majors", "official_url", "source_ref", "verification_status", "note",
)
SCORE_FIELDS = (
    "uid", "year", "joint_group", "undergrad_major", "school_uid", "candidate_category",
    "line_type", "score", "full_score", "plan_count", "source_ref", "verification_status", "note",
)


def unique_object(pairs: list[tuple[str, object]]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"JSON 对象字段重复：{key!r}")
        result[key] = value
    return result


def invalid_constant(value: str) -> None:
    raise ValueError(f"非法 JSON 数值：{value}")


def read_policy(path: Path) -> dict:
    return json.loads(
        path.read_text(encoding="utf-8"),
        object_pairs_hook=unique_object,
        parse_constant=invalid_constant,
    )


def check_fields(row: dict, fields: tuple[str, ...], label: str, errors: list[str]) -> bool:
    missing = set(fields) - row.keys()
    extra = row.keys() - set(fields)
    if missing or extra:
        errors.append(f"{label} 字段不符（缺少 {sorted(missing)}，多出 {sorted(extra)}）")
    return not missing and not extra


def is_text(value: object, limit: int | None = None) -> bool:
    return isinstance(value, str) and bool(value.strip()) and (limit is None or len(value) <= limit)


def is_string_list(value: object) -> bool:
    return (
        isinstance(value, list) and bool(value)
        and all(is_text(item) for item in value)
        and len(value) == len(set(value))
    )


def is_year(value: object) -> bool:
    return type(value) is int and 2020 <= value <= 2035


def check_row(row: dict, fields: tuple[str, ...], label: str, errors: list[str]) -> bool:
    if not isinstance(row, dict):
        errors.append(f"{label} 必须是 JSON 对象")
        return False
    if not check_fields(row, fields, label, errors):
        return False

    checks = {
        "uid": is_text(row["uid"], 128) and re.fullmatch(r"[a-z0-9][a-z0-9-]*", row["uid"]),
        "source_ref": is_text(row["source_ref"], 256) and len(row["source_ref"]) >= 2,
        "verification_status": row["verification_status"] in STATUSES,
        "note": isinstance(row["note"], str),
    }
    if fields == MAPPING_FIELDS:
        checks.update(
            junior_major_code=is_text(row["junior_major_code"], 32),
            junior_major_name=is_text(row["junior_major_name"], 128),
            undergrad_major_name=is_text(row["undergrad_major_name"], 128),
            joint_group=is_text(row["joint_group"], 64),
            exam_subjects=is_string_list(row["exam_subjects"]),
            policy_year=is_year(row["policy_year"]),
        )
    elif fields == SCHOOL_FIELDS:
        low, high = row["tuition_min"], row["tuition_max"]
        checks.update(
            school_code=is_text(row["school_code"]) and re.fullmatch(r"[0-9]{5}", row["school_code"]),
            name=is_text(row["name"], 128),
            city=is_text(row["city"], 64),
            school_type=row["school_type"] in SCHOOL_TYPES,
            tuition_min=low is None or (type(low) is int and low >= 0),
            tuition_max=high is None or (type(high) is int and high >= 0),
            joint_groups=is_string_list(row["joint_groups"]),
            majors=is_string_list(row["majors"]),
            official_url=is_text(row["official_url"], 256) and re.fullmatch(r"https?://\S+", row["official_url"]),
        )
        if type(low) is int and type(high) is int and low > high:
            errors.append(f"{label} 学费区间倒置")
    else:
        score, plan = row["score"], row["plan_count"]
        checks.update(
            year=is_year(row["year"]),
            joint_group=is_text(row["joint_group"], 64) and len(row["joint_group"]) >= 2,
            undergrad_major=is_text(row["undergrad_major"], 128),
            school_uid=row["school_uid"] is None or is_text(row["school_uid"], 128),
            candidate_category=row["candidate_category"] in CATEGORIES,
            line_type=row["line_type"] in LINE_TYPES,
            score=type(score) in (int, float) and 0 <= score <= 500,
            full_score=type(row["full_score"]) is int and row["full_score"] == 500,
            plan_count=plan is None or (type(plan) is int and 0 <= plan <= 10000),
        )
        checks["note"] = checks["note"] and len(row["note"]) <= 500

    invalid = [field for field, valid in checks.items() if not valid]
    errors.extend(f"{label}.{field} 无效" for field in invalid)
    return not invalid


def check_unique(key: object, seen: set, label: str, errors: list[str]) -> None:
    if key in seen:
        errors.append(f"{label} 重复或冲突：{key!r}")
    seen.add(key)


def validate_policy(policy: object) -> list[str]:
    if not isinstance(policy, dict):
        return ["顶层必须是 JSON 对象"]
    errors: list[str] = []
    if not check_fields(policy, TOP_LEVEL_FIELDS, "顶层", errors):
        return errors
    if policy["schema_version"] != "1.0" or policy["region"] != "hebei" or not is_text(policy["generated_note"]):
        errors.append("顶层 schema_version、region 或 generated_note 无效")

    uids: set[str] = set()
    rows = {}
    for section, fields in zip(TOP_LEVEL_FIELDS[3:], (MAPPING_FIELDS, SCHOOL_FIELDS, SCORE_FIELDS)):
        if not isinstance(policy[section], list):
            errors.append(f"{section} 必须是数组")
            continue
        rows[section] = []
        for index, row in enumerate(policy[section], 1):
            label = f"{section}[{index}]"
            if check_row(row, fields, label, errors):
                check_unique(row["uid"], uids, f"{label}.uid", errors)
                rows[section].append(row)
    if errors:
        return errors

    known_groups = set()
    mapping_keys = set()
    mapping_coverage = set()
    for row in rows["major_mappings"]:
        year, group = row["policy_year"], row["joint_group"]
        known_groups.add(group)
        mapping_coverage.add((year, group))
        key = (year, group, row["junior_major_code"], row["undergrad_major_name"])
        check_unique(key, mapping_keys, "专本对照", errors)

    names, codes = set(), set()
    schools = {}
    for row in rows["schools"]:
        schools[row["uid"]] = row
        check_unique(row["name"], names, "院校名称", errors)
        check_unique(row["school_code"], codes, "院校代码", errors)
        unknown = set(row["joint_groups"]) - known_groups
        if unknown:
            errors.append(f"{row['uid']} 引用了未知联考组：{sorted(unknown)}")

    scores, controls, school_coverage = set(), {}, set()
    school_lines = []
    for row in rows["score_lines"]:
        uid = row["uid"]
        year, group, category = row["year"], row["joint_group"], row["candidate_category"]
        school_uid, major, line_type = row["school_uid"], row["undergrad_major"], row["line_type"]
        if group not in known_groups:
            errors.append(f"{uid} 引用了未知联考组：{group}")
        check_unique((year, group, category, school_uid, major, line_type), scores, "分数线", errors)
        if line_type == "provincial_control":
            if school_uid is not None or major != "联考组通用":
                errors.append(f"{uid} 省控线须使用联考组通用且不关联院校")
            if year in YEARS and group in GROUPS and category == "retired_soldier":
                errors.append(f"{uid} 退役大学生士兵按专项规则执行，不设统一省控线")
            controls[year, group, category] = row["score"]
            continue
        school = schools.get(school_uid)
        if school is None or group not in school["joint_groups"] or major not in school["majors"]:
            errors.append(f"{uid} 的院校、联考组或专业关联无效")
        else:
            school_lines.append(row)
            if category == "ordinary":
                school_coverage.add((year, group, school["school_type"]))

    for row in school_lines:
        control = controls.get((row["year"], row["joint_group"], row["candidate_category"]))
        if control is not None and row["score"] < control:
            errors.append(f"{row['uid']} 院校分数线低于对应省控线 {control}")

    for year in YEARS:
        for group in GROUPS:
            if (year, group) not in mapping_coverage:
                errors.append(f"{year} 年 {group} 缺少专本专业对照")
            for school_type in ("public", "private"):
                if (year, group, school_type) not in school_coverage:
                    errors.append(f"{year} 年 {group} 缺少 {school_type} 院校普通考生分数线")
            for category in CONTROL_CATEGORIES:
                if (year, group, category) not in controls:
                    errors.append(f"{year} 年 {group} 缺少 {category} 省控线")
    return errors


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        policy = read_policy(SEED_PATH)
    except (OSError, ValueError) as exc:
        print(f"[FAIL] {SEED_PATH.name}：{exc}")
        return 1

    errors = validate_policy(policy)
    if errors:
        print(f"[FAIL] {SEED_PATH.name}")
        for error in errors:
            print(f"  - {error}")
        return 1

    counts = " / ".join(f"{section}={len(policy[section])}" for section in TOP_LEVEL_FIELDS[3:])
    print(f"[PASS] {SEED_PATH.name}（{counts}；2025/2026 ligong3 + ligong4）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
