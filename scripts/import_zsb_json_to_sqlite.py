#!/usr/bin/env python3
"""Import a ZSB share package (.zsb.json) into the desktop SQLite database.

The importer is idempotent: rows are matched by ``uid`` first and then by the
business key of the table (subject + normalised title / front / stem), so the
same package can be re-imported after every rebuild without duplicating content.
When a matched row already exists and the incoming text is clearly more complete
(15% more characters) the row is refreshed, otherwise it is skipped.

Usage::

    python scripts/import_zsb_json_to_sqlite.py dist/zl_bundle.zsb.json
    python scripts/import_zsb_json_to_sqlite.py bundle.zsb.json --dry-run
    python scripts/import_zsb_json_to_sqlite.py bundle.zsb.json --db D:/tmp/zsb.db

Only the standard library is used, so it runs on any Python 3.9+ without a venv.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import sys
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_DB = Path(r"C:\Users\Administrator\AppData\Roaming\Zsb\zsb.db")
DEFAULT_LICENSE = "CC-BY-4.0"
SOURCE_ORIGIN = "user_import"
VERIFICATION = "unverified"
COMPLETENESS_RATIO = 1.15
QUESTION_TYPES = {"single", "multiple", "judge", "fill", "calc", "essay"}
# Characters that only ever come from a broken glyph mapping; they must never
# reach the database.
JUNK_CHARS = re.compile("[\ue000-\uf8ff\ufffd]")


@dataclass
class TableStats:
    inserted: int = 0
    updated: int = 0
    skipped: int = 0

    def add(self, other: "TableStats") -> None:
        self.inserted += other.inserted
        self.updated += other.updated
        self.skipped += other.skipped


@dataclass
class ImportStats:
    notes: TableStats = field(default_factory=TableStats)
    flashcards: TableStats = field(default_factory=TableStats)
    questions: TableStats = field(default_factory=TableStats)
    warnings: list[str] = field(default_factory=list)


def normalize(text: str) -> str:
    """Normalise a business key: NFKC, lowercase, no whitespace, no punctuation."""
    cleaned = JUNK_CHARS.sub("", text or "")
    cleaned = unicodedata.normalize("NFKC", cleaned).lower()
    return re.sub(r"[\s\u3000.,;:!?()\[\]{}<>\"'`~!@#$%^&*_+=|\\/—-]+", "", cleaned)


def business_key(title: str, body: str, width: int = 120) -> tuple[str, str]:
    """Dedupe key: normalised title plus a fingerprint of the body head."""
    return normalize(title), normalize(body)[:width]


def clean_text(text: str) -> str:
    """Strip glyph junk and normalise line endings, keeping the original layout."""
    if not text:
        return ""
    return JUNK_CHARS.sub("", text.replace("\r\n", "\n").replace("\r", "\n")).strip()


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def content_hash(*parts: str) -> str:
    digest = hashlib.sha256()
    for part in parts:
        digest.update(normalize(part).encode("utf-8"))
        digest.update(b"\x1f")
    return digest.hexdigest()


def json_text(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def as_json_list(value) -> list:
    if isinstance(value, list):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, list) else [value]
        except json.JSONDecodeError:
            return [value]
    return []


def as_json_object(value) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


# --------------------------------------------------------------------- storage
class Importer:
    def __init__(self, connection: sqlite3.Connection, dry_run: bool) -> None:
        self.connection = connection
        self.dry_run = dry_run
        self.stats = ImportStats()
        self.subjects = {code: sid for sid, code in connection.execute("SELECT id, code FROM subjects")}
        if not self.subjects:
            raise SystemExit("zsb.db 里没有 subjects 记录，先启动一次 ZSB 让数据库完成初始化。")

    # ---- helpers ---------------------------------------------------------
    def subject_id(self, code: str) -> int | None:
        return self.subjects.get(code)

    def table_count(self, table: str) -> int:
        return int(self.connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])

    def counts(self) -> dict[str, int]:
        return {table: self.table_count(table) for table in ("knowledge_notes", "flashcards", "questions")}

    # ---- notes -----------------------------------------------------------
    def import_notes(self, rows: list[dict]) -> None:
        timestamp = now_iso()
        for row in rows:
            subject_id = self.subject_id(row.get("subject_code", ""))
            if subject_id is None:
                self.stats.warnings.append(f"未知科目 {row.get('subject_code')!r}，跳过笔记 {row.get('uid')}")
                self.stats.notes.skipped += 1
                continue
            body = clean_text(row.get("raw_text_md", ""))
            if not body:
                self.stats.notes.skipped += 1
                continue
            title = clean_text(row.get("title", "")) or Path(row.get("source_ref", "")).stem or "微信资料"
            uid = row.get("uid") or f"note-{content_hash(title, body)[:16]}"
            existing = self.find_note(uid, subject_id, title, body)
            if existing is None:
                self.insert_note(uid, subject_id, title, body, row, timestamp)
                self.stats.notes.inserted += 1
            elif len(body) > len(existing["raw_text_md"]) * COMPLETENESS_RATIO:
                self.update_note(existing["id"], title, body, row, timestamp)
                self.stats.notes.updated += 1
            else:
                self.stats.notes.skipped += 1

    def find_note(self, uid: str, subject_id: int, title: str, body: str):
        cursor = self.connection.execute(
            "SELECT id, uid, title, raw_text_md FROM knowledge_notes WHERE uid = ?", (uid,))
        found = cursor.fetchone()
        if found:
            return {"id": found[0], "uid": found[1], "title": found[2], "raw_text_md": found[3]}
        # Fallback key.  A title alone is not unique: one PDF often yields a dozen
        # notes that all carry the file name, so the body fingerprint pins it down.
        wanted = business_key(title, body)
        for row_id, row_uid, row_title, body in self.connection.execute(
                "SELECT id, uid, title, raw_text_md FROM knowledge_notes WHERE subject_id = ?", (subject_id,)):
            if business_key(row_title, body) == wanted:
                return {"id": row_id, "uid": row_uid, "title": row_title, "raw_text_md": body}
        return None

    def insert_note(self, uid, subject_id, title, body, row, timestamp) -> None:
        self.connection.execute(
            """INSERT INTO knowledge_notes
               (uid, subject_id, node_id, title, raw_text_md, annotations_json, mnemonic_text,
                confusable_pairs_json, source_ref, license, verification_status, created_at, updated_at,
                source_origin, needs_review)
               VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (uid, subject_id, title, body,
             json_text(as_json_object(row.get("annotations_json"))),
             clean_text(row.get("mnemonic_text", "")),
             json_text(as_json_list(row.get("confusable_pairs_json"))),
             clean_text(row.get("source_ref", "")),
             row.get("license") or DEFAULT_LICENSE, VERIFICATION, timestamp, timestamp,
             SOURCE_ORIGIN, 0))

    def update_note(self, row_id, title, body, row, timestamp) -> None:
        self.connection.execute(
            """UPDATE knowledge_notes
               SET title = ?, raw_text_md = ?, source_ref = ?, updated_at = ?,
                   verification_status = ?, source_origin = ?, needs_review = 0
               WHERE id = ?""",
            (title, body, clean_text(row.get("source_ref", "")), timestamp,
             VERIFICATION, SOURCE_ORIGIN, row_id))

    # ---- flashcards ------------------------------------------------------
    def import_flashcards(self, rows: list[dict]) -> None:
        timestamp = now_iso()
        for row in rows:
            subject_id = self.subject_id(row.get("subject_code", ""))
            if subject_id is None:
                self.stats.warnings.append(f"未知科目 {row.get('subject_code')!r}，跳过卡片 {row.get('uid')}")
                self.stats.flashcards.skipped += 1
                continue
            front = clean_text(row.get("front_md", ""))
            back = clean_text(row.get("back_md", ""))
            if not front:
                self.stats.flashcards.skipped += 1
                continue
            uid = row.get("uid") or f"card-{content_hash(front, back)[:16]}"
            existing = self.find_flashcard(uid, subject_id, front, back)
            if existing is None:
                self.insert_flashcard(uid, subject_id, front, back, row, timestamp)
                self.stats.flashcards.inserted += 1
            elif len(back) > len(existing["back_md"]) * COMPLETENESS_RATIO:
                self.update_flashcard(existing["id"], back, row, timestamp)
                self.stats.flashcards.updated += 1
            else:
                self.stats.flashcards.skipped += 1

    def find_flashcard(self, uid: str, subject_id: int, front: str, back: str):
        cursor = self.connection.execute(
            "SELECT id, uid, front_md, back_md FROM flashcards WHERE uid = ?", (uid,))
        found = cursor.fetchone()
        if found:
            return {"id": found[0], "uid": found[1], "front_md": found[2], "back_md": found[3]}
        wanted = business_key(front, back)
        for row_id, _uid, row_front, row_back in self.connection.execute(
                "SELECT id, uid, front_md, back_md FROM flashcards WHERE subject_id = ?", (subject_id,)):
            if business_key(row_front, row_back) == wanted:
                return {"id": row_id, "uid": _uid, "front_md": row_front, "back_md": row_back}
        return None

    def insert_flashcard(self, uid, subject_id, front, back, row, timestamp) -> None:
        tags = as_json_list(row.get("tags")) or ["zl_import"]
        self.connection.execute(
            """INSERT INTO flashcards
               (uid, user_id, subject_id, node_id, source_question_id, source_note_id, card_type,
                front_md, back_md, mnemonic_hint, source_ref, license, tags_json, created_at, updated_at,
                source_origin, needs_review)
               VALUES (?, 1, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)""",
            (uid, subject_id, clean_text(row.get("card_type", "")) or "pair", front, back,
             clean_text(row.get("mnemonic_hint", "")), clean_text(row.get("source_ref", "")),
             row.get("license") or DEFAULT_LICENSE, json_text(tags), timestamp, timestamp, SOURCE_ORIGIN))

    def update_flashcard(self, row_id, back, row, timestamp) -> None:
        self.connection.execute(
            """UPDATE flashcards
               SET back_md = ?, mnemonic_hint = ?, source_ref = ?, updated_at = ?,
                   source_origin = ?, needs_review = 0
               WHERE id = ?""",
            (back, clean_text(row.get("mnemonic_hint", "")), clean_text(row.get("source_ref", "")),
             timestamp, SOURCE_ORIGIN, row_id))

    # ---- questions -------------------------------------------------------
    def import_questions(self, rows: list[dict]) -> None:
        timestamp = now_iso()
        for row in rows:
            subject_id = self.subject_id(row.get("subject_code", ""))
            if subject_id is None:
                self.stats.warnings.append(f"未知科目 {row.get('subject_code')!r}，跳过题目 {row.get('uid')}")
                self.stats.questions.skipped += 1
                continue
            stem = clean_text(row.get("stem_md", ""))
            if not stem:
                self.stats.questions.skipped += 1
                continue
            q_type = clean_text(row.get("q_type", "")).lower()
            if q_type not in QUESTION_TYPES:
                q_type = "single"
            options = as_json_object(row.get("options_json"))
            answer = as_json_object(row.get("answer_json"))
            uid = row.get("uid") or f"question-{content_hash(stem, json_text(options), json_text(answer))[:16]}"
            digest = content_hash(stem, json_text(options), json_text(answer))
            existing = self.find_question(uid, subject_id, stem)
            if existing is None:
                self.insert_question(uid, subject_id, q_type, stem, options, answer, digest, row, timestamp)
                self.stats.questions.inserted += 1
            elif len(stem) > len(existing["stem_md"]) * COMPLETENESS_RATIO:
                self.update_question(existing["id"], q_type, stem, options, answer, digest, row, timestamp)
                self.stats.questions.updated += 1
            else:
                self.stats.questions.skipped += 1

    def find_question(self, uid: str, subject_id: int, stem: str):
        cursor = self.connection.execute(
            "SELECT id, uid, stem_md FROM questions WHERE uid = ?", (uid,))
        found = cursor.fetchone()
        if found:
            return {"id": found[0], "uid": found[1], "stem_md": found[2]}
        wanted = business_key(stem, "")
        for row_id, _uid, row_stem in self.connection.execute(
                "SELECT id, uid, stem_md FROM questions WHERE subject_id = ?", (subject_id,)):
            if business_key(row_stem, "") == wanted:
                return {"id": row_id, "uid": _uid, "stem_md": row_stem}
        return None

    def insert_question(self, uid, subject_id, q_type, stem, options, answer, digest, row, timestamp) -> None:
        self.connection.execute(
            """INSERT INTO questions
               (uid, subject_id, node_id, q_type, current_version, stem_md, options_json, answer_json,
                analysis_md, scoring_points_json, difficulty, source_ref, license, verification_status,
                content_hash, tags_json, created_at, updated_at, source_origin, needs_review)
               VALUES (?, ?, NULL, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)""",
            (uid, subject_id, q_type, stem, json_text(options) if options else None, json_text(answer),
             clean_text(row.get("analysis_md", "")),
             json_text(as_json_list(row.get("scoring_points_json"))),
             int(row.get("difficulty") or 3), clean_text(row.get("source_ref", "")),
             row.get("license") or DEFAULT_LICENSE, VERIFICATION, digest,
             json_text(as_json_list(row.get("tags")) or ["zl_import"]), timestamp, timestamp, SOURCE_ORIGIN))

    def update_question(self, row_id, q_type, stem, options, answer, digest, row, timestamp) -> None:
        self.connection.execute(
            """UPDATE questions
               SET q_type = ?, stem_md = ?, options_json = ?, answer_json = ?, analysis_md = ?,
                   content_hash = ?, source_ref = ?, updated_at = ?, verification_status = ?,
                   source_origin = ?, needs_review = 0
               WHERE id = ?""",
            (q_type, stem, json_text(options) if options else None, json_text(answer),
             clean_text(row.get("analysis_md", "")), digest, clean_text(row.get("source_ref", "")),
             timestamp, VERIFICATION, SOURCE_ORIGIN, row_id))


def backup_database(path: Path) -> Path:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = path.with_name(f"{path.name}.bak.{stamp}")
    shutil.copy2(path, target)
    return target


def load_bundle(path: Path) -> dict:
    try:
        bundle = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise SystemExit(f"不是合法的 JSON：{path}（{error}）")
    if bundle.get("schema_version") != "1.0":
        print(f"[WARN] 包的 schema_version 为 {bundle.get('schema_version')!r}，仍按 1.0 结构尝试导入。")
    return bundle


def print_report(stats: ImportStats, before: dict, after: dict, dry_run: bool) -> None:
    print("")
    print("=" * 62)
    print(f"ZSB 导入结果{'（dry-run：已回滚，数据库未改变）' if dry_run else ''}")
    print("=" * 62)
    print(f"{'表':<18}{'新增':>8}{'更新':>8}{'跳过':>8}{'导入前':>10}{'导入后':>10}")
    for label, table, stat in (("知识笔记", "knowledge_notes", stats.notes),
                               ("闪卡", "flashcards", stats.flashcards),
                               ("题库", "questions", stats.questions)):
        print(f"{label:<18}{stat.inserted:>8}{stat.updated:>8}{stat.skipped:>8}"
              f"{before.get(table, 0):>10}{after.get(table, 0):>10}")
    total = stats.notes.inserted + stats.flashcards.inserted + stats.questions.inserted
    print("-" * 62)
    print(f"合计新增 {total} 条；更新 {stats.notes.updated + stats.flashcards.updated + stats.questions.updated} 条；"
          f"跳过 {stats.notes.skipped + stats.flashcards.skipped + stats.questions.skipped} 条。")
    for warning in stats.warnings[:10]:
        print(f"[WARN] {warning}")
    if len(stats.warnings) > 10:
        print(f"[WARN] ……另有 {len(stats.warnings) - 10} 条同类警告")
    print("=" * 62)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="把 .zsb.json 共享包幂等导入 ZSB 桌面端 SQLite。")
    parser.add_argument("bundle", type=Path, help="要导入的 .zsb.json 文件")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help=f"目标数据库（默认 {DEFAULT_DB}）")
    parser.add_argument("--dry-run", action="store_true", help="完整执行导入再回滚，只打印统计")
    args = parser.parse_args(argv)

    if not args.bundle.exists():
        raise SystemExit(f"找不到共享包：{args.bundle}")
    if not args.db.exists():
        raise SystemExit(f"找不到数据库：{args.db}（先启动一次 ZSB 让它初始化）")

    bundle = load_bundle(args.bundle)
    notes = bundle.get("knowledge_notes") or []
    flashcards = bundle.get("flashcards") or []
    questions = bundle.get("questions") or []
    print(f"共享包：{args.bundle}")
    print(f"数据库：{args.db}")
    print(f"待导入：笔记 {len(notes)} / 闪卡 {len(flashcards)} / 题目 {len(questions)}")

    if not args.dry_run:
        backup = backup_database(args.db)
        print(f"已备份原库：{backup}")

    connection = sqlite3.connect(args.db, isolation_level=None)
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        before = {table: int(connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
                  for table in ("knowledge_notes", "flashcards", "questions")}
        importer = Importer(connection, args.dry_run)
        connection.execute("BEGIN IMMEDIATE")
        try:
            importer.import_notes(notes)
            importer.import_flashcards(flashcards)
            importer.import_questions(questions)
            after = {table: int(connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
                     for table in ("knowledge_notes", "flashcards", "questions")}
            if args.dry_run:
                connection.execute("ROLLBACK")
            else:
                connection.execute("COMMIT")
        except Exception:
            connection.execute("ROLLBACK")
            raise
    finally:
        connection.close()

    print_report(importer.stats, before, after, args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
