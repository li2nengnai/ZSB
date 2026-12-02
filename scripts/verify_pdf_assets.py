#!/usr/bin/env python3
"""Static verifier for the offline Chinese PDF CMap assets.

ZSB renders imported PDF textbooks offline, so the Simplified-Chinese CMaps
must ship inside ``frontend/public/pdf-cmaps/`` and therefore inside every
Web Bundle OTA payload.  Two things can silently break:

* a core CMap goes missing -> pdf.js falls back to a broken glyph table and
  Chinese PDF text renders as tofu / blanks offline;
* the directory grows unchecked -> every OTA bundle carries hundreds of files
  and blows past the 500-entry bundle limit.

This script checks presence, the core CMap set (Simplified Chinese plus the
Japan1 / CNS1 / Korea1 UCS2 fallbacks that cover embedded Latin and CJK runs
pulled out of mixed-language PDFs), the ``.bcmap``-only file set and the size /
count budget.  Standard library only.

Usage:
    python scripts/verify_pdf_assets.py

Exit status is 0 only when every check passes.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CMAP_DIR = ROOT / "frontend/public/pdf-cmaps"

# pdf.js needs the GB1 / GBK / UTF-16 tables for Simplified Chinese text and the
# Japan1 / CNS1 / Korea1 UCS2 tables for the shared CJK fallback ranges; without
# them mixed-language PDFs extract as blank glyphs.
CORE_CMAPS = (
    "Adobe-GB1-UCS2.bcmap",
    "GBK-EUC-H.bcmap",
    "UniGB-UCS2-H.bcmap",
    "UniGB-UTF16-H.bcmap",
    "Adobe-Japan1-UCS2.bcmap",
    "Adobe-CNS1-UCS2.bcmap",
    "Adobe-Korea1-UCS2.bcmap",
)

# Budget: the OTA bundle caps out at 500 entries, and the launcher downloads the
# whole bundle on first launch, so keep this directory small.
MAX_FILES = 60
MAX_TOTAL_BYTES = 1024 * 1024  # 1 MB
CMAP_SUFFIX = ".bcmap"


class Report:
    def __init__(self) -> None:
        self.results: list[tuple[bool, str, str]] = []

    def check(self, ok: bool, label: str, detail: str = "") -> None:
        self.results.append((bool(ok), label, detail if not ok else ""))

    def render(self) -> int:
        failed = sum(1 for ok, _, _ in self.results if not ok)
        for ok, label, detail in self.results:
            status = "PASS" if ok else "FAIL"
            dots = "." * max(1, 58 - len(label))
            suffix = "" if ok else f" {detail}"
            print(f"[{status}] {label} {dots}{suffix}")
        total = len(self.results)
        print("-" * 68)
        if failed:
            print(f"RESULT: FAIL - {failed}/{total} check(s) failed")
            return 1
        print(f"RESULT: PASS - {total}/{total} checks passed")
        return 0


def verify(cmap_dir: Path = CMAP_DIR) -> int:
    report = Report()
    print("=== offline Chinese PDF CMap assets ===")

    exists = cmap_dir.is_dir()
    report.check(exists, "frontend/public/pdf-cmaps/ directory exists", f"missing {cmap_dir}")
    if not exists:
        return report.render()

    files = sorted(path for path in cmap_dir.iterdir() if path.is_file())
    names = {path.name for path in files}

    missing = [name for name in CORE_CMAPS if name not in names]
    report.check(
        not missing,
        f"all {len(CORE_CMAPS)} core CMaps present",
        f"missing {missing!r}",
    )

    empty = [path.name for path in files if path.stat().st_size == 0]
    report.check(not empty, "no zero-byte CMap file", f"empty {empty!r}")

    stray = [path.name for path in files if path.suffix != CMAP_SUFFIX]
    report.check(
        not stray,
        f"only {CMAP_SUFFIX} files in the directory",
        f"unexpected {stray!r}",
    )

    count = len(files)
    report.check(
        count <= MAX_FILES,
        f"file count {count} <= {MAX_FILES} (OTA bundle entry budget)",
        f"found {count} file(s), OTA bundle is capped at 500 entries",
    )

    total_bytes = sum(path.stat().st_size for path in files)
    report.check(
        total_bytes <= MAX_TOTAL_BYTES,
        f"total size {total_bytes / 1024:.1f} KiB <= {MAX_TOTAL_BYTES // 1024} KiB",
        f"found {total_bytes} bytes ({total_bytes / 1024:.1f} KiB)",
    )

    code = report.render()
    print()
    try:
        print(f"directory : {cmap_dir.relative_to(ROOT)}")
    except ValueError:
        print(f"directory : {cmap_dir}")
    print(f"files     : {count} ({total_bytes / 1024:.1f} KiB)")
    print(f"core CMaps: {', '.join(CORE_CMAPS)}")
    return code


def main(argv: list[str]) -> int:
    if len(argv) > 1 and argv[1] in {"-h", "--help"}:
        print("Usage: python scripts/verify_pdf_assets.py [cmap-dir]")
        return 0
    if len(argv) > 1:
        return verify(Path(argv[1]).expanduser().resolve())
    return verify()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
