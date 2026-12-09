"""Reorganize four-subject SQLite content under the canonical syllabus."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.app.services.syllabus_classifier import (
    classify_node_uid, get_ordered_sections, get_subject_spine, spine_weight_to_db_weight,
)


SUBJECTS = {
    "politics": ("common", 1),
    "english": ("common", 2),
    "math1": ("professional", 3),
    "it_intro": ("professional", 4),
}
CONTENT = {
    "questions": "item.stem_md, item.analysis_md, item.tags_json",
    "knowledge_notes": "item.title, item.raw_text_md, NULL",
    "flashcards": "item.front_md, item.back_md, item.tags_json",
}
REQUIRED_TABLES = {"subjects", "knowledge_nodes", "knowledge_edges", *CONTENT}


def upsert_node(db, uid, subject_id, parent_id, title, level, weight, summary, order):
    db.execute("""
        INSERT INTO knowledge_nodes
            (uid, subject_id, parent_id, title, level, weight, summary_md, sort_order,
             verification_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unverified', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(uid) DO UPDATE SET subject_id = excluded.subject_id, parent_id = excluded.parent_id,
            title = excluded.title, level = excluded.level, weight = excluded.weight,
            summary_md = excluded.summary_md, sort_order = excluded.sort_order, updated_at = CURRENT_TIMESTAMP
        WHERE (knowledge_nodes.subject_id, knowledge_nodes.parent_id, knowledge_nodes.title, knowledge_nodes.level,
               knowledge_nodes.weight, knowledge_nodes.summary_md, knowledge_nodes.sort_order)
            IS NOT (excluded.subject_id, excluded.parent_id, excluded.title, excluded.level,
                    excluded.weight, excluded.summary_md, excluded.sort_order)
    """, (uid, subject_id, parent_id, title, level, spine_weight_to_db_weight(weight), summary, order))
    return db.execute("SELECT id FROM knowledge_nodes WHERE uid = ?", (uid,)).fetchone()[0]


def ensure_edge(db, subject_id, source, target, relation, label):
    source_uid, source_id = source
    target_uid, target_id = target
    params = (subject_id, source_id, target_id, relation)
    existing = db.execute("""
        SELECT id FROM knowledge_edges WHERE subject_id = ? AND source_node_id = ?
          AND target_node_id = ? AND relation_type = ? ORDER BY id
    """, params).fetchall()
    if existing:
        db.execute("""
            UPDATE knowledge_edges SET label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND label IS NOT ?
        """, (label, existing[0][0], label))
        db.executemany("DELETE FROM knowledge_edges WHERE id = ?", existing[1:])
        return
    uid = f"edge-v019-{relation}-{source_uid}-{target_uid}"
    db.execute("""
        INSERT INTO knowledge_edges
            (uid, subject_id, source_node_id, target_node_id, relation_type, label, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    """, (uid, *params, label))


def ensure_spine(db, subject_id, spine, sections):
    chapters = {chapter["uid"]: upsert_node(
        db, chapter["uid"], subject_id, None, chapter["title"], 1, chapter["weight"],
        chapter["summary_md"], chapter["chapter_order"],
    ) for chapter in spine["chapters"]}
    leaves = {}
    for section in sections:
        uid, parent = section["uid"], section["chapter_uid"]
        summary = f"【{section['score_label']}】{section['exam_focus']}"
        leaves[uid] = upsert_node(db, uid, subject_id, chapters[parent], section["title"], 2, section["weight"],
                                  summary, section["step_order"])
        ensure_edge(db, subject_id, (parent, chapters[parent]), (uid, leaves[uid]), "contains", "章节包含")
    ordered = list(leaves.items())
    for source, target in zip(ordered, ordered[1:]):
        ensure_edge(db, subject_id, source, target, "causes", "先修递进")
    return chapters | leaves, leaves


def unlinked_rows(db, table, fields, subject_id, leaf_uids):
    placeholders = ",".join("?" for _ in leaf_uids)
    return db.execute(f"""
        SELECT {fields} FROM {table} AS item LEFT JOIN knowledge_nodes AS node ON item.node_id = node.id
        WHERE item.subject_id = ? AND (node.subject_id IS NOT ? OR node.level IS NOT 2
                                      OR node.uid NOT IN ({placeholders}))
    """, (subject_id, subject_id, *leaf_uids))


def report_subject(db, subject_id, node_uids, leaf_uids):
    nodes = db.execute("SELECT uid, level FROM knowledge_nodes WHERE subject_id = ?", (subject_id,)).fetchall()
    return (
        sum(uid in node_uids and level == 1 for uid, level in nodes),
        sum(uid in leaf_uids and level == 2 for uid, level in nodes),
        sum(uid not in node_uids for uid, _ in nodes),
        sum(uid.startswith("node-m2-") for uid, _ in nodes),
        *(unlinked_rows(db, table, "COUNT(*)", subject_id, leaf_uids).fetchone()[0] for table in CONTENT),
    )


def relink_content(db, code, subject_id, leaves):
    for table, fields in CONTENT.items():
        rows = unlinked_rows(db, table, f"item.id, node.uid, {fields}", subject_id, leaves).fetchall()
        for row_id, node_uid, title, body, tags in rows:
            canonical = classify_node_uid(code, node_uid=node_uid, title=title or "", body=body or "",
                                           tags=json.loads(tags) if tags else None)
            db.execute(f"UPDATE {table} SET node_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                       (leaves[canonical], row_id))


def reorganize_database(path: Path, *, dry_run: bool = False) -> None:
    if not path.is_file():
        print(f"{path}：数据库不存在，已跳过。")
        return
    with closing(sqlite3.connect(path, isolation_level=None)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        if missing := REQUIRED_TABLES - tables:
            print(f"{path}：缺少数据表 {', '.join(sorted(missing))}，已跳过。")
            return

        db.execute("BEGIN IMMEDIATE")
        subjects = []
        for code, (category, order) in SUBJECTS.items():
            spine, sections = get_subject_spine(code), get_ordered_sections(code)
            db.execute("""
                INSERT INTO subjects (code, name, category, sort_order, created_at, updated_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT(code) DO NOTHING
            """, (code, spine["subject_name"], category, order))
            subject_id = db.execute("SELECT id FROM subjects WHERE code = ?", (code,)).fetchone()[0]
            leaf_uids = {section["uid"] for section in sections}
            node_uids = leaf_uids | {chapter["uid"] for chapter in spine["chapters"]}
            before = report_subject(db, subject_id, node_uids, leaf_uids)
            subjects.append((code, subject_id, spine, sections, before))

        reports = []
        for code, subject_id, spine, sections, before in subjects:
            nodes, leaves = ensure_spine(db, subject_id, spine, sections)
            reports.append((code, subject_id, before, nodes, leaves))
        for code, subject_id, _, _, leaves in reports:
            relink_content(db, code, subject_id, leaves)
        for _, subject_id, _, nodes, _ in reports:
            placeholders = ",".join("?" for _ in nodes)
            # Foreign keys remove edges whose source or target is retired.
            db.execute(f"DELETE FROM knowledge_nodes WHERE subject_id = ? AND uid NOT IN ({placeholders})",
                       (subject_id, *nodes))
        final = [(code, before, report_subject(db, subject_id, nodes, leaves))
                 for code, subject_id, before, nodes, leaves in reports]
        for code, _, after in final:
            if any(after[2:]):
                raise RuntimeError(f"{code} 仍有旧节点或未归位内容：{after}")
        db.execute("ROLLBACK" if dry_run else "COMMIT")

    print(f"{path}（{'试运行，已回滚' if dry_run else '已提交'}）")
    print("科目 | 标准章 | 标准节 | 旧节点 | M2 节点 | 未归位题 | 未归位笔记 | 未归位闪卡")
    for code, before, after in final:
        print(code, *[f"{old} → {new}" for old, new in zip(before, after)], sep=" | ")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, action="append", help="SQLite 路径，可重复指定")
    parser.add_argument("--dry-run", action="store_true", help="验证重整结果后回滚")
    args = parser.parse_args()
    appdata = Path(os.environ.get("APPDATA") or Path.home() / "AppData/Roaming")
    for path in args.db or [appdata / "Zsb/zsb.db"]:
        reorganize_database(path, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
