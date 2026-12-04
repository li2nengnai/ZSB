"""Backfill specialized question tags in an existing ZSB SQLite database."""

import argparse
import json
import os
import sqlite3
import sys
from collections import defaultdict
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.services.pattern_tagging import backfill_question_tags, load_subject_patterns  # noqa: E402


def default_db() -> Path:
    if appdata := os.environ.get("APPDATA"):
        desktop_db = Path(appdata) / "Zsb" / "zsb.db"
        if desktop_db.is_file():
            return desktop_db
    return ROOT / "backend" / "zsb.db"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=default_db(), help="Path to an existing ZSB database")
    parser.add_argument("--dry-run", action="store_true", help="Preview coverage without writing")
    args = parser.parse_args()
    try:
        stats = backfill(args.db, dry_run=args.dry_run)
    except sqlite3.Error as error:
        parser.exit(1, f"{args.db}: {error}\n")
    if args.dry_run:
        print("Dry run (no changes written)")
    print_coverage("All", *(sum(counts[index] for counts in stats.values()) for index in range(3)))
    for subject, counts in sorted(stats.items()):
        print_coverage(subject, *counts)


def backfill(path: Path, *, dry_run: bool) -> dict[str, list[int]]:
    stats: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])
    mode = "ro" if dry_run else "rw"
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode={mode}", uri=True)) as db, db:
        legal_tags = {}
        updates = []
        for question_id, raw_tags, code, stem, analysis, node_uid, node_title in db.execute("""
            SELECT q.id, q.tags_json, s.code, q.stem_md, q.analysis_md, n.uid, n.title
            FROM questions AS q
            JOIN subjects AS s ON s.id = q.subject_id
            LEFT JOIN knowledge_nodes AS n ON n.id = q.node_id
        """):
            if code not in legal_tags:
                legal_tags[code] = {f"题型:{pattern}" for pattern in load_subject_patterns(code)}
            counts = stats[code]
            counts[0] += 1
            tags = json.loads(raw_tags) or []
            if not legal_tags[code].isdisjoint(tags):
                counts[1] += 1
                continue
            result = backfill_question_tags(
                tags, subject_code=code, stem_md=stem, analysis_md=analysis,
                node_uid=node_uid or "", node_title=node_title or "",
            )
            if not legal_tags[code].isdisjoint(result):
                counts[2] += 1
                if not dry_run:
                    updates.append((json.dumps(result, ensure_ascii=False), question_id))
        if updates:
            db.executemany("UPDATE questions SET tags_json = ? WHERE id = ?", updates)
    return stats


def print_coverage(subject: str, total: int, existing: int, added: int) -> None:
    final = existing + added
    before = existing / total if total else 0
    after = final / total if total else 0
    print(f"{subject}: total={total} existing={existing} added={added} "
          f"coverage={existing}/{total} ({before:.1%}) -> {final}/{total} ({after:.1%})")


if __name__ == "__main__":
    main()
