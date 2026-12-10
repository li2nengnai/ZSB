#!/usr/bin/env python3
"""Static mobile UI/UX quality gate scanner for ZSB Studio (v0.20.0).

Usage:
    python scripts/check_mobile_ui_gates.py --summary
    python scripts/check_mobile_ui_gates.py --json
    python scripts/check_mobile_ui_gates.py --strict
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "frontend" / "src"

RE_TINY_TEXT = re.compile(r"text-\[(?:9|10|10\.5|11|11\.5)px\]")
RE_LEGACY_VH = re.compile(r"\b(?:100vh|h-screen|min-h-screen)\b")
RE_SHORTCUT_LEAK = re.compile(r"(?:Ctrl\s*\+\s*[KV]|Ctrl\s+K|\bESC\b)")
RE_SMALL_HEIGHT = re.compile(r"(?<![a-zA-Z0-9:-])(?:h-\[(?:2[0-9]|3[0-4])px\]|h-[678]\b)")
RE_DESKTOP_GUARD = re.compile(r"hidden\s+(?:sm|md|lg|xl):|zsb-keycap")


def scan_file(path: Path) -> dict[str, int]:
    text = path.read_text(encoding="utf-8", errors="ignore")
    counts = {
        "tiny_text": 0,
        "legacy_vh": 0,
        "desktop_shortcuts": 0,
        "small_tap_height": 0,
        "ink_small_touch": 0,
    }
    is_ink_component = "components/ink/" in path.as_posix()
    in_print = False
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("//") or stripped.startswith("*") or stripped.startswith("/*"):
            continue
        if "@media print" in stripped:
            in_print = True
        if in_print:
            continue
        if RE_TINY_TEXT.search(line):
            counts["tiny_text"] += 1
        if RE_LEGACY_VH.search(line) and "100dvh" not in line:
            counts["legacy_vh"] += 1
        if RE_SHORTCUT_LEAK.search(line) and not RE_DESKTOP_GUARD.search(line):
            if "title=" not in line and "aria-" not in line and "placeholder=" not in line:
                counts["desktop_shortcuts"] += 1
        if RE_SMALL_HEIGHT.search(line) and ("<button" in line or "button" in line.lower() or "onClick" in line):
            counts["small_tap_height"] += 1
        if (
            is_ink_component
            and 'size="sm"' in line
            and "gate-ignore: touch" not in line
            and "min-h-[44px]" not in line
            and "md:" not in line
        ):
            counts["ink_small_touch"] += 1
    return counts


def run_scan() -> dict:
    per_file: dict[str, dict[str, int]] = {}
    totals = {
        "tiny_text": 0,
        "legacy_vh": 0,
        "desktop_shortcuts": 0,
        "small_tap_height": 0,
        "ink_small_touch": 0,
    }
    for path in sorted(SRC_DIR.rglob("*")):
        if path.suffix not in {".tsx", ".css"}:
            continue
        rel = path.relative_to(ROOT).as_posix()
        c = scan_file(path)
        if any(c.values()):
            per_file[rel] = c
            for k, v in c.items():
                totals[k] += v
    return {"totals": totals, "files": per_file}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="Output JSON report")
    parser.add_argument("--summary", action="store_true", help="Output compact summary table")
    parser.add_argument("--strict", action="store_true", help="Exit non-zero if legacy_vh > 0")
    args = parser.parse_args(argv)

    report = run_scan()
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        t = report["totals"]
        print(
            f"Mobile UI Gates | tiny_text={t['tiny_text']} | legacy_vh={t['legacy_vh']} | "
            f"desktop_shortcuts={t['desktop_shortcuts']} | small_tap_height={t['small_tap_height']} | "
            f"ink_small_touch={t['ink_small_touch']}"
        )
        ranked = sorted(
            report["files"].items(),
            key=lambda kv: sum(kv[1].values()),
            reverse=True,
        )[:10]
        for rel, c in ranked:
            print(
                f"  {rel:<52} tiny={c['tiny_text']:>2} vh={c['legacy_vh']:>2} "
                f"kbd={c['desktop_shortcuts']:>2} tap={c['small_tap_height']:>2} ink={c['ink_small_touch']:>2}"
            )

    if args.strict and (report["totals"]["legacy_vh"] > 0 or report["totals"]["ink_small_touch"] > 0):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
