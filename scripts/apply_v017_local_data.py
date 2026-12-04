"""一键将 v0.17.0 四科 2020-2021 真题包导入本机生产库并执行老题题型标签回填（幂等）。"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

V017_SEEDS = (
    "data/seeds/v017_math1_2020_2021_past_papers.zsb.json",
    "data/seeds/v017_english_2020_2021_past_papers.zsb.json",
    "data/seeds/v017_politics_2020_2021_past_papers.zsb.json",
    "data/seeds/v017_it_intro_2020_2021_past_papers.zsb.json",
)


def default_db_path() -> Path:
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidate = Path(appdata) / "Zsb" / "zsb.db"
        if candidate.exists():
            return candidate
    return ROOT / "backend" / "zsb.db"


async def import_seeds(db_path: Path) -> None:
    os.environ["ZSB_DB_PATH"] = str(db_path)
    from sqlalchemy import func, select
    from app.database import AsyncSessionLocal
    from app.models import Question
    from app.services import importers
    from app.services.packages import parse_package

    async with AsyncSessionLocal() as db:
        for rel in V017_SEEDS:
            pkg = parse_package(json.loads((ROOT / rel).read_text(encoding="utf-8")))
            inserted, skipped = await importers.apply_package(db, pkg, persist=True)
            print(f"[IMPORT] {rel}: +{inserted['questions']} 题 (跳过重复 {skipped['questions']} 题)")
        await db.commit()
        total = await db.scalar(select(func.count(Question.id)))
        print(f"[DB] 导入后总题量: {total}")


def main() -> None:
    parser = argparse.ArgumentParser(description="导入 v0.17.0 真题包并回填旧题题型标签")
    parser.add_argument("--db", type=Path, default=default_db_path())
    args = parser.parse_args()

    asyncio.run(import_seeds(args.db))

    from scripts.backfill_pattern_tags import backfill, print_coverage

    print("\n[BACKFILL] 开始给旧题补打专门题型标签...")
    stats = backfill(args.db, dry_run=False)
    print_coverage("All", *(sum(c[i] for c in stats.values()) for i in range(3)))
    for subject, counts in sorted(stats.items()):
        print_coverage(subject, *counts)


if __name__ == "__main__":
    main()
