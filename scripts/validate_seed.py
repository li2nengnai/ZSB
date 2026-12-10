"""校验 backend/seed_data/ 下的所有 .zsb.json 种子包是否严格符合 ZsbPackageSchema 及跨表引用完整性。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from pydantic import ValidationError  # noqa: E402
from app.schemas.package import ZsbPackageSchema  # noqa: E402


def validate_package_file(path: Path) -> list[str]:
    errors: list[str] = []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"JSON 解析失败: {exc}"]

    try:
        pkg = ZsbPackageSchema.model_validate(raw)
    except ValidationError as exc:
        for err in exc.errors():
            loc = ".".join(str(x) for x in err["loc"])
            errors.append(f"Schema 校验失败 [{loc}]: {err['msg']}")
        return errors

    subject_codes = {s.code for s in pkg.subjects}
    node_uids = {n.uid for n in pkg.knowledge_nodes}
    q_uids = {q.uid for q in pkg.questions}
    note_uids = {n.uid for n in pkg.knowledge_notes}

    if len(node_uids) != len(pkg.knowledge_nodes):
        errors.append("knowledge_nodes 存在重复 uid")
    if len(q_uids) != len(pkg.questions):
        errors.append("questions 存在重复 uid")

    for n in pkg.knowledge_nodes:
        if n.subject_code not in subject_codes:
            errors.append(f"节点 {n.uid} 引用未知 subject_code={n.subject_code}")
        if n.parent_uid and n.parent_uid not in node_uids:
            errors.append(f"节点 {n.uid} 引用未知 parent_uid={n.parent_uid}")

    OFFICIAL_VERIFIED_REF = "河北省教育考试院专升本考试说明对齐"

    for q in pkg.questions:
        if q.subject_code not in subject_codes:
            errors.append(f"题目 {q.uid} 引用未知 subject_code={q.subject_code}")
        if q.node_uid and q.node_uid not in node_uids:
            errors.append(f"题目 {q.uid} 引用未知 node_uid={q.node_uid}")
        if q.q_type in ("single", "multiple") and not q.options_json:
            errors.append(f"选择题 {q.uid} 缺少 options_json")
        if q.verification_status == "verified" and (
            "自编" in (q.source_ref or "") or OFFICIAL_VERIFIED_REF not in (q.source_ref or "")
        ):
            errors.append(
                f"题目 {q.uid} 来源为 '{q.source_ref}'，不得标注 verification_status='verified'"
            )

    for c in pkg.flashcards:
        if c.subject_code not in subject_codes:
            errors.append(f"卡片 {c.uid} 引用未知 subject_code={c.subject_code}")
        if c.node_uid and c.node_uid not in node_uids:
            errors.append(f"卡片 {c.uid} 引用未知 node_uid={c.node_uid}")
        if c.source_question_uid and c.source_question_uid not in q_uids:
            errors.append(f"卡片 {c.uid} 引用未知 source_question_uid={c.source_question_uid}")
        if c.source_note_uid and c.source_note_uid not in note_uids:
            errors.append(f"卡片 {c.uid} 引用未知 source_note_uid={c.source_note_uid}")

    for note in pkg.knowledge_notes:
        if note.subject_code not in subject_codes:
            errors.append(f"整理稿 {note.uid} 引用未知 subject_code={note.subject_code}")
        if note.node_uid and note.node_uid not in node_uids:
            errors.append(f"整理稿 {note.uid} 引用未知 node_uid={note.node_uid}")
        if note.verification_status == "verified" and (
            "自编" in (note.source_ref or "") or OFFICIAL_VERIFIED_REF not in (note.source_ref or "")
        ):
            errors.append(
                f"整理稿 {note.uid} 来源为 '{note.source_ref}'，不得标注 verification_status='verified'"
            )
        text_len = len(note.raw_text_md)
        for ann in note.annotations_json:
            if ann.end > text_len or ann.start >= ann.end:
                errors.append(f"整理稿 {note.uid} 勾画区间越界: [{ann.start}, {ann.end}] > {text_len}")

    for edge in pkg.knowledge_edges:
        if edge.source_node_uid not in node_uids or edge.target_node_uid not in node_uids:
            errors.append(f"图谱边 {edge.uid} 引用未知节点")

    return errors


def main() -> int:
    seed_dir = ROOT / "backend" / "seed_data"
    files = sorted(seed_dir.glob("*.zsb.json"))
    if not files:
        print("未找到 backend/seed_data/*.zsb.json 文件")
        return 0

    failed = 0
    for f in files:
        errs = validate_package_file(f)
        if errs:
            failed += 1
            print(f"[FAIL] {f.name}:")
            for e in errs:
                print(f"  - {e}")
        else:
            print(f"[PASS] {f.name}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
