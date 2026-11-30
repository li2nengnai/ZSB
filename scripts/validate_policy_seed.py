#!/usr/bin/env python3
"""校验河北专升本政策与三类分数线离线参考样本。

只使用 Python 标准库，读取：
  backend/seed_data/policy_hebei_reference.json

校验通过时打印 [PASS] 并 return 0；发现任何问题打印 [FAIL] 和具体错误并 return 1。
"""

from __future__ import annotations

import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SEED_PATH = ROOT / "backend" / "seed_data" / "policy_hebei_reference.json"

SCHOOL_TYPES = {"public", "private", "independent"}
CANDIDATE_CATEGORIES = {"ordinary", "special_poor", "retired_soldier", "skill_competition"}
LINE_TYPES = {"provincial_control", "filing_min", "admission_min"}
VERIFICATION_STATUSES = {"verified", "unverified", "sample_reference"}
REQUIRED_YEARS = {2024, 2025, 2026}
PROVINCIAL_CATEGORIES = {"ordinary", "special_poor", "retired_soldier"}

TOP_LEVEL_FIELDS = (
    "schema_version",
    "region",
    "generated_note",
    "major_mappings",
    "schools",
    "score_lines",
)
MAPPING_FIELDS = (
    "uid",
    "junior_major_code",
    "junior_major_name",
    "undergrad_major_name",
    "joint_group",
    "exam_subjects",
    "policy_year",
    "source_ref",
    "verification_status",
    "note",
)
SCHOOL_FIELDS = (
    "uid",
    "school_code",
    "name",
    "city",
    "school_type",
    "tuition_min",
    "tuition_max",
    "joint_groups",
    "majors",
    "official_url",
    "source_ref",
    "verification_status",
    "note",
)
SCORE_FIELDS = (
    "uid",
    "year",
    "joint_group",
    "undergrad_major",
    "school_uid",
    "candidate_category",
    "line_type",
    "score",
    "full_score",
    "plan_count",
    "source_ref",
    "verification_status",
    "note",
)


def is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def is_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def is_non_empty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def check_required_fields(
    record: dict[str, Any], fields: tuple[str, ...], location: str, errors: list[str]
) -> None:
    for field in fields:
        if field not in record:
            errors.append(f"{location} 缺少字段 {field}")


def check_status_and_source(
    record: dict[str, Any], location: str, errors: list[str]
) -> None:
    status = record.get("verification_status")
    if status not in VERIFICATION_STATUSES:
        errors.append(
            f"{location}.verification_status 非法：{status!r}，"
            f"允许值 {sorted(VERIFICATION_STATUSES)}"
        )
    elif status != "sample_reference":
        errors.append(
            f"{location}.verification_status 必须为 sample_reference（内置样本禁止标记为 {status!r}）"
        )

    source = record.get("source_ref")
    if not is_non_empty_str(source):
        errors.append(f"{location}.source_ref 必须是非空字符串")
        return
    missing = [marker for marker in ("内置参考样本", "复核") if marker not in source]
    if missing:
        errors.append(
            f"{location}.source_ref 缺少说明标记：{missing}；当前值：{source!r}"
        )


def check_uid(
    record: dict[str, Any],
    location: str,
    seen_uids: dict[str, str],
    errors: list[str],
) -> str | None:
    uid = record.get("uid")
    if not is_non_empty_str(uid):
        errors.append(f"{location}.uid 必须是非空字符串")
        return None
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", uid):
        errors.append(f"{location}.uid 格式不合法：{uid!r}（只允许小写字母、数字、连字符）")
    if uid in seen_uids:
        errors.append(f"{location}.uid 重复：{uid!r}（已在 {seen_uids[uid]} 出现）")
    else:
        seen_uids[uid] = location
    return uid


def check_string_list(
    record: dict[str, Any], field: str, location: str, errors: list[str], *, non_empty: bool = True
) -> list[str]:
    value = record.get(field)
    if not isinstance(value, list):
        errors.append(f"{location}.{field} 必须是字符串数组")
        return []
    if non_empty and not value:
        errors.append(f"{location}.{field} 不能为空数组")
    if any(not is_non_empty_str(item) for item in value):
        errors.append(f"{location}.{field} 存在空值或非字符串元素")
        return []
    if len(set(value)) != len(value):
        errors.append(f"{location}.{field} 存在重复元素")
    return value


def main() -> int:
    errors: list[str] = []
    try:
        raw = json.loads(SEED_PATH.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        print(f"[FAIL] {SEED_PATH.name}: 文件不存在：{SEED_PATH}")
        return 1
    except json.JSONDecodeError as exc:
        print(f"[FAIL] {SEED_PATH.name}: JSON 解析失败：{exc}")
        return 1
    except OSError as exc:
        print(f"[FAIL] {SEED_PATH.name}: 文件读取失败：{exc}")
        return 1

    if not isinstance(raw, dict):
        print(f"[FAIL] {SEED_PATH.name}: 顶层必须是 JSON 对象")
        return 1

    for field in TOP_LEVEL_FIELDS:
        if field not in raw:
            errors.append(f"顶层缺少字段 {field}")

    if raw.get("schema_version") != "1.0":
        errors.append(f"schema_version 必须为 '1.0'，实际为 {raw.get('schema_version')!r}")
    if raw.get("region") != "hebei":
        errors.append(f"region 必须为 'hebei'，实际为 {raw.get('region')!r}")
    if not is_non_empty_str(raw.get("generated_note")):
        errors.append("generated_note 必须是非空字符串")

    major_mappings = raw.get("major_mappings")
    schools = raw.get("schools")
    score_lines = raw.get("score_lines")
    for name, value in (
        ("major_mappings", major_mappings),
        ("schools", schools),
        ("score_lines", score_lines),
    ):
        if not isinstance(value, list):
            errors.append(f"顶层 {name} 必须是数组")
    if not isinstance(major_mappings, list) or not isinstance(schools, list) or not isinstance(
        score_lines, list
    ):
        for error in errors:
            print(f"  - {error}")
        print(f"[FAIL] {SEED_PATH.name}")
        return 1

    # 先清理非对象元素，避免后续字段访问抛异常。
    for name, records in (
        ("major_mappings", major_mappings),
        ("schools", schools),
        ("score_lines", score_lines),
    ):
        for index, record in enumerate(records, 1):
            if not isinstance(record, dict):
                errors.append(f"{name}[{index}] 必须是 JSON 对象")
        records[:] = [record for record in records if isinstance(record, dict)]

    seen_uids: dict[str, str] = {}
    mapping_groups: Counter[str] = Counter()

    for index, record in enumerate(major_mappings, 1):
        location = f"major_mappings[{index}]"
        check_required_fields(record, MAPPING_FIELDS, location, errors)
        check_uid(record, location, seen_uids, errors)

        for field in (
            "junior_major_code",
            "junior_major_name",
            "undergrad_major_name",
            "joint_group",
            "note",
        ):
            if not is_non_empty_str(record.get(field)):
                errors.append(f"{location}.{field} 必须是非空字符串")

        joint_group = record.get("joint_group")
        if is_non_empty_str(joint_group):
            mapping_groups[joint_group] += 1

        subjects = check_string_list(record, "exam_subjects", location, errors)
        if subjects and len(subjects) < 2:
            errors.append(f"{location}.exam_subjects 至少应包含 2 门考试科目")

        policy_year = record.get("policy_year")
        if not is_int(policy_year) or not 2020 <= policy_year <= 2035:
            errors.append(f"{location}.policy_year 必须是 2020~2035 的整数")

        check_status_and_source(record, location, errors)

    if len(major_mappings) < 18:
        errors.append(f"major_mappings 数量不足：{len(major_mappings)}，至少需要 18 条")
    if mapping_groups.get("ligong3", 0) < 12:
        errors.append(
            f"major_mappings 中 ligong3 仅 {mapping_groups.get('ligong3', 0)} 条，"
            "应不少于 12 条以覆盖理工 3 高频专科专业"
        )
    other_group_mapping_count = sum(
        count for group, count in mapping_groups.items() if group != "ligong3"
    )
    if other_group_mapping_count < 3:
        errors.append(
            f"major_mappings 中其他联考组样例仅 {other_group_mapping_count} 条，至少需要 3 条"
        )

    school_by_uid: dict[str, dict[str, Any]] = {}
    school_names: set[str] = set()
    school_codes: set[str] = set()
    school_type_counts: Counter[str] = Counter()

    for index, record in enumerate(schools, 1):
        location = f"schools[{index}]"
        check_required_fields(record, SCHOOL_FIELDS, location, errors)
        uid = check_uid(record, location, seen_uids, errors)

        name = record.get("name")
        if not is_non_empty_str(name):
            errors.append(f"{location}.name 必须是非空字符串")
        elif name in school_names:
            errors.append(f"{location}.name 重复：{name!r}")
        else:
            school_names.add(name)

        code = record.get("school_code")
        if not is_non_empty_str(code):
            errors.append(f"{location}.school_code 必须是非空字符串")
        elif not re.fullmatch(r"\d{5}", code):
            errors.append(f"{location}.school_code 必须是 5 位数字：{code!r}")
        elif code in school_codes:
            errors.append(f"{location}.school_code 重复：{code!r}")
        else:
            school_codes.add(code)

        if not is_non_empty_str(record.get("city")):
            errors.append(f"{location}.city 必须是非空字符串")

        school_type = record.get("school_type")
        if school_type not in SCHOOL_TYPES:
            errors.append(
                f"{location}.school_type 非法：{school_type!r}，允许值 {sorted(SCHOOL_TYPES)}"
            )
        else:
            school_type_counts[school_type] += 1

        tuition_min = record.get("tuition_min")
        tuition_max = record.get("tuition_max")
        if not is_int(tuition_min) or tuition_min < 0:
            errors.append(f"{location}.tuition_min 必须是非负整数")
        if not is_int(tuition_max) or tuition_max < 0:
            errors.append(f"{location}.tuition_max 必须是非负整数")
        if is_int(tuition_min) and is_int(tuition_max) and tuition_min > tuition_max:
            errors.append(
                f"{location} 学费区间不合法：tuition_min={tuition_min} > tuition_max={tuition_max}"
            )

        groups = check_string_list(record, "joint_groups", location, errors)
        unknown_groups = sorted(set(groups) - set(mapping_groups))
        if unknown_groups:
            errors.append(
                f"{location}.joint_groups 引用了 major_mappings 中不存在的联考组：{unknown_groups}"
            )

        majors = check_string_list(record, "majors", location, errors)
        if majors and len(majors) < 1:
            errors.append(f"{location}.majors 至少应包含 1 个本科专业")

        url = record.get("official_url")
        if not is_non_empty_str(url) or not re.match(r"^https?://\S+$", url):
            errors.append(f"{location}.official_url 必须是 http(s) URL")

        check_status_and_source(record, location, errors)

        if uid:
            school_by_uid[uid] = record

    if len(schools) < 14:
        errors.append(f"schools 数量不足：{len(schools)}，至少需要 14 所")
    if school_type_counts.get("public", 0) < 8:
        errors.append(f"公办院校不足：{school_type_counts.get('public', 0)} 所，至少需要 8 所")
    if school_type_counts.get("private", 0) < 3:
        errors.append(f"民办院校不足：{school_type_counts.get('private', 0)} 所，至少需要 3 所")
    if school_type_counts.get("independent", 0) < 3:
        errors.append(
            f"独立学院不足：{school_type_counts.get('independent', 0)} 所，至少需要 3 所"
        )

    for group in sorted(mapping_groups):
        if not any(group in school.get("joint_groups", []) for school in schools):
            errors.append(f"联考组 {group!r} 没有任何院校的 joint_groups 覆盖")

    line_type_counts: Counter[str] = Counter()
    year_counts: Counter[int] = Counter()
    control_scores: dict[tuple[int, str, str], float] = {}
    pair_lines: dict[tuple[int, str, str, str, str], dict[str, dict[str, Any]]] = defaultdict(dict)

    for index, record in enumerate(score_lines, 1):
        location = f"score_lines[{index}]"
        check_required_fields(record, SCORE_FIELDS, location, errors)
        check_uid(record, location, seen_uids, errors)

        year = record.get("year")
        if not is_int(year) or not 2020 <= year <= 2035:
            errors.append(f"{location}.year 必须是 2020~2035 的整数")
        if is_int(year):
            year_counts[year] += 1

        group = record.get("joint_group")
        if not is_non_empty_str(group):
            errors.append(f"{location}.joint_group 必须是非空字符串")
        elif group not in mapping_groups:
            errors.append(f"{location}.joint_group 引用了 major_mappings 中不存在的联考组：{group!r}")

        major = record.get("undergrad_major")
        if not is_non_empty_str(major):
            errors.append(f"{location}.undergrad_major 必须是非空字符串")

        category = record.get("candidate_category")
        if category not in CANDIDATE_CATEGORIES:
            errors.append(
                f"{location}.candidate_category 非法：{category!r}，"
                f"允许值 {sorted(CANDIDATE_CATEGORIES)}"
            )

        line_type = record.get("line_type")
        if line_type not in LINE_TYPES:
            errors.append(
                f"{location}.line_type 非法：{line_type!r}，允许值 {sorted(LINE_TYPES)}"
            )
        else:
            line_type_counts[line_type] += 1

        if "school_uid" not in record:
            errors.append(f"{location} 缺少字段 school_uid")
        school_uid = record.get("school_uid")

        if line_type == "provincial_control":
            if school_uid is not None:
                errors.append(
                    f"{location} 是省控线，school_uid 必须为 null，实际为 {school_uid!r}"
                )
            if major != "联考组通用":
                errors.append(
                    f"{location} 是省控线，undergrad_major 必须为 '联考组通用'，实际为 {major!r}"
                )
        elif line_type in {"filing_min", "admission_min"}:
            if not is_non_empty_str(school_uid):
                errors.append(f"{location} 是 {line_type}，school_uid 必须是非空字符串")
            elif school_uid not in school_by_uid:
                errors.append(f"{location} 引用了不存在的 school_uid：{school_uid!r}")
            else:
                school = school_by_uid[school_uid]
                if major == "联考组通用":
                    errors.append(f"{location} 是 {line_type}，必须绑定具体本科专业")
                if major not in school.get("majors", []):
                    errors.append(
                        f"{location} 的专业 {major!r} 不在院校 {school_uid!r} 的 majors 列表中"
                    )
                if group not in school.get("joint_groups", []):
                    errors.append(
                        f"{location} 的联考组 {group!r} 不在院校 {school_uid!r} 的 joint_groups 列表中"
                    )

        score = record.get("score")
        full_score = record.get("full_score")
        if not is_number(score):
            errors.append(f"{location}.score 必须是有限数字")
        if not is_int(full_score) or full_score <= 0:
            errors.append(f"{location}.full_score 必须是正整数")
        if is_number(score) and is_int(full_score):
            if not 0 <= score <= full_score:
                errors.append(f"{location}.score 越界：{score} 不在 0~{full_score} 之间")

        if is_int(full_score) and full_score != 500:
            errors.append(f"{location}.full_score 必须为 500（河北专升本 500 分制）")

        plan_count = record.get("plan_count")
        if plan_count is not None and (not is_int(plan_count) or not 0 <= plan_count <= 10000):
            errors.append(f"{location}.plan_count 必须是 null 或 0~10000 的整数")

        check_status_and_source(record, location, errors)

        if is_int(year) and is_non_empty_str(group) and category in CANDIDATE_CATEGORIES:
            if line_type == "provincial_control" and is_number(score):
                key = (year, group, category)
                if key in control_scores:
                    errors.append(f"{location} 与已有省控线重复：{key}")
                control_scores[key] = float(score)
            elif line_type in {"filing_min", "admission_min"} and is_non_empty_str(
                school_uid
            ) and is_non_empty_str(major):
                pair_key = (year, group, school_uid, major, category)
                if line_type in pair_lines[pair_key]:
                    errors.append(f"{location} 同一院校专业年度的 {line_type} 重复")
                else:
                    pair_lines[pair_key][line_type] = record

    if len(score_lines) < 45:
        errors.append(f"score_lines 数量不足：{len(score_lines)}，至少需要 45 条")
    if not LINE_TYPES.issubset(line_type_counts):
        missing = sorted(LINE_TYPES - set(line_type_counts))
        errors.append(f"score_lines 缺少 line_type：{missing}")
    if not REQUIRED_YEARS.issubset(year_counts):
        missing_years = sorted(REQUIRED_YEARS - set(year_counts))
        errors.append(f"score_lines 缺少年度：{missing_years}")

    for year in sorted(REQUIRED_YEARS):
        for category in sorted(PROVINCIAL_CATEGORIES):
            if not any(
                record.get("line_type") == "provincial_control"
                and record.get("year") == year
                and record.get("candidate_category") == category
                for record in score_lines
            ):
                errors.append(
                    f"缺少 {year} 年 {category} 类别的省控线（provincial_control）"
                )

    for pair_key, lines in pair_lines.items():
        year, group, school_uid, major, category = pair_key
        missing_types = {"filing_min", "admission_min"} - set(lines)
        if missing_types:
            errors.append(
                f"院校专业年度 {pair_key} 缺少 {sorted(missing_types)}，无法验证分数线梯度"
            )
            continue
        filing = lines["filing_min"].get("score")
        admission = lines["admission_min"].get("score")
        control = control_scores.get((year, group, category))
        if control is None:
            errors.append(f"院校专业年度 {pair_key} 找不到对应省控线")
            continue
        if not is_number(filing) or not is_number(admission):
            continue
        if filing < control:
            errors.append(
                f"{pair_key} 投档线 {filing} 低于省控线 {control}"
            )
        if admission < filing:
            errors.append(
                f"{pair_key} 录取最低分 {admission} 低于投档线 {filing}"
            )

    # 同一联考组、同一年度内，公办院校录取/投档均值应不低于民办与独立学院。
    for year in sorted(REQUIRED_YEARS):
        for group in sorted(mapping_groups):
            for line_type in ("filing_min", "admission_min"):
                public_scores = []
                non_public_scores = []
                for record in score_lines:
                    if (
                        record.get("year") == year
                        and record.get("joint_group") == group
                        and record.get("line_type") == line_type
                        and is_number(record.get("score"))
                    ):
                        school = school_by_uid.get(record.get("school_uid"))
                        if school is None:
                            continue
                        if school.get("school_type") == "public":
                            public_scores.append(float(record["score"]))
                        elif school.get("school_type") in {"private", "independent"}:
                            non_public_scores.append(float(record["score"]))
                if public_scores and non_public_scores:
                    public_avg = sum(public_scores) / len(public_scores)
                    non_public_avg = sum(non_public_scores) / len(non_public_scores)
                    if public_avg < non_public_avg:
                        errors.append(
                            f"{year} 年 {group} 的 {line_type} 公办均值 {public_avg:.1f} "
                            f"低于民办/独立学院均值 {non_public_avg:.1f}，梯度不合理"
                        )

    if errors:
        print(f"[FAIL] {SEED_PATH.name} ({len(errors)} 项错误)")
        for index, error in enumerate(errors, 1):
            print(f"  {index}. {error}")
        return 1

    print(
        f"[PASS] {SEED_PATH.name} "
        f"(major_mappings={len(major_mappings)}, schools={len(schools)}, "
        f"score_lines={len(score_lines)}, years=2024-2026)"
    )
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    raise SystemExit(main())
