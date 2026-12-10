#!/usr/bin/env python3
"""Static motion quality gate scanner for ZSB Studio (v0.21.0).

Rules:
  M1: animate-bounce / animate-ping forbidden everywhere
  M2: animate-pulse only allowed in frontend/src/components/mobile/PageSkeleton.tsx
  M3: stiffness:/damping: numeric literals in .tsx (ratchet vs baseline, whitelist excluded)
  M4: framer duration: numeric literal > 0.5 (ratchet vs baseline, whitelist excluded)
  M5: index.css prefers-reduced-motion global fallback must exist
  M6: transition-all occurrences must not exceed baseline

Usage:
  python scripts/check_motion_gates.py
  python scripts/check_motion_gates.py --write-baseline
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "frontend" / "src"
BASELINE_PATH = ROOT / "scripts" / "motion_gates_baseline.json"

M2_ALLOW = {"frontend/src/components/mobile/PageSkeleton.tsx"}
M3_ALLOW_BASENAMES = {
    "motion.ts",
    "SpatialUniverse3D.tsx",
    "KnowledgeGraph3D.tsx",
    "CrystalSpecimenStage.tsx",
    "MagneticButton.tsx",
}
M4_ALLOW_BASENAMES = M3_ALLOW_BASENAMES | {"ExamCeremony.tsx", "EmptyState.tsx"}

RE_M1 = re.compile(r"\b(?:animate-bounce|animate-ping)\b")
RE_M2 = re.compile(r"\banimate-pulse\b")
RE_M3 = re.compile(r"\b(?:stiffness|damping)\s*:\s*\d+(?:\.\d+)?\b")
RE_M4 = re.compile(r"\bduration\s*:\s*(\d+(?:\.\d+)?)\b")
RE_M6 = re.compile(r"\btransition-all\b")


def scan() -> dict:
    findings: dict[str, list[str]] = {
        "M1": [],
        "M2": [],
        "M3": [],
        "M4": [],
        "M5": [],
        "M6": [],
    }

    for path in sorted(SRC_DIR.rglob("*")):
        if path.suffix not in {".tsx", ".ts", ".css"}:
            continue
        rel = path.relative_to(ROOT).as_posix()
        name = path.name
        text = path.read_text(encoding="utf-8", errors="ignore")

        for lineno, line in enumerate(text.splitlines(), start=1):
            stripped = line.strip()
            if stripped.startswith("//") or stripped.startswith("*") or stripped.startswith("/*"):
                continue

            if RE_M1.search(line):
                findings["M1"].append(f"{rel}:{lineno} {RE_M1.search(line).group(0)}")

            if RE_M2.search(line) and rel not in M2_ALLOW:
                findings["M2"].append(f"{rel}:{lineno} animate-pulse")

            if path.suffix == ".tsx" and name not in M3_ALLOW_BASENAMES:
                if RE_M3.search(line):
                    findings["M3"].append(f"{rel}:{lineno} spring literal")

            if path.suffix in {".tsx", ".ts"} and name not in M4_ALLOW_BASENAMES:
                for m in RE_M4.finditer(line):
                    val = float(m.group(1))
                    if val > 0.5 and val < 50:
                        findings["M4"].append(f"{rel}:{lineno} duration:{val}")

            if RE_M6.search(line):
                findings["M6"].append(f"{rel}:{lineno} transition-all")

    css_path = SRC_DIR / "index.css"
    css_text = css_path.read_text(encoding="utf-8", errors="ignore") if css_path.exists() else ""
    has_rm = "@media (prefers-reduced-motion: reduce)" in css_text
    has_global_fallback = (
        "animation-duration: 1ms !important" in css_text
        and "transition-duration: 1ms !important" in css_text
    )
    if not (has_rm and has_global_fallback):
        findings["M5"].append("frontend/src/index.css missing prefers-reduced-motion global fallback")

    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-baseline", action="store_true", help="Write current M3/M4/M6 counts to baseline")
    args = parser.parse_args(argv)

    findings = scan()
    counts = {k: len(v) for k, v in findings.items()}

    if args.write_baseline:
        baseline = {"M3": counts["M3"], "M4": counts["M4"], "M6": counts["M6"]}
        BASELINE_PATH.write_text(json.dumps(baseline, indent=2) + "\n", encoding="utf-8")
        print(f"[INFO] Wrote baseline to {BASELINE_PATH.relative_to(ROOT).as_posix()}: {baseline}")
        return 0

    baseline = {"M3": 0, "M4": 0, "M6": 0}
    if BASELINE_PATH.exists():
        baseline = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))

    failed = False

    for rule in ("M1", "M2", "M5"):
        if findings[rule]:
            failed = True
            for item in findings[rule]:
                print(f"[FAIL] {rule} {item}")
        else:
            print(f"[PASS] {rule} 0 violations")

    for rule in ("M3", "M4", "M6"):
        cur = counts[rule]
        base = int(baseline.get(rule, 0))
        if cur > base:
            failed = True
            print(f"[FAIL] {rule} count {cur} > baseline {base}")
            for item in findings[rule]:
                print(f"  [FAIL] {rule} {item}")
        elif cur < base:
            print(f"[PASS] {rule} count {cur} < baseline {base} (can tighten baseline)")
        else:
            print(f"[PASS] {rule} count {cur} <= baseline {base}")

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
