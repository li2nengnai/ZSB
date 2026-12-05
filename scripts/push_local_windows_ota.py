#!/usr/bin/env python3
"""Directly push built frontend/dist into the local Windows ZSB Studio OTA directory.

Avoids rebuilding the Rust/NSIS .exe installer during rapid frontend self-testing.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP_ID = "studio.zsb.hebei"


def read_app_version() -> str:
    text = (ROOT / "frontend" / "src" / "lib" / "appVersion.ts").read_text(encoding="utf-8")
    match = re.search(r'APP_VERSION\s*=\s*"([^"]+)"', text)
    if not match:
        raise RuntimeError("Cannot read APP_VERSION from frontend/src/lib/appVersion.ts")
    return match.group(1)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=ROOT / "frontend" / "dist")
    parser.add_argument("--version", help="Override OTA version (default: APP_VERSION)")
    parser.add_argument("--force", action="store_true", help="Initialize OTA state even if first migration from builtin")
    parser.add_argument("--no-restart", action="store_true", help="Do not restart zsb-studio.exe")
    args = parser.parse_args(argv)

    if sys.platform != "win32":
        raise RuntimeError("This helper is for local Windows desktop only.")

    dist = args.dist.resolve()
    if not (dist / "index.html").is_file():
        raise RuntimeError(f"Missing built frontend at {dist}; run `npm --prefix frontend run build` first.")

    version = args.version or read_app_version()
    appdata = os.environ.get("APPDATA")
    if not appdata:
        raise RuntimeError("APPDATA environment variable is not set.")

    ota_root = Path(appdata) / APP_ID / "ota"
    state_file = ota_root / "state.json"
    if not state_file.is_file() and not args.force:
        raise RuntimeError(
            f"{state_file} does not exist yet. First switch to OTA in-app or pass --force to initialize."
        )

    subprocess.run(
        ["taskkill", "/IM", "zsb-studio.exe", "/F"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )

    releases_dir = ota_root / "releases"
    releases_dir.mkdir(parents=True, exist_ok=True)
    target = releases_dir / version
    tmp = releases_dir / f".tmp-{version}-{int(time.time())}"
    shutil.copytree(dist, tmp)
    if target.exists():
        shutil.rmtree(target)
    tmp.rename(target)

    state = {
        "confirmed_version": version,
        "pending_version": None,
        "boot_attempts": 0,
        "bad_versions": [],
        "updated_at": str(int(time.time())),
    }
    tmp_state = ota_root / "state.json.tmp"
    tmp_state.write_text(json.dumps(state), encoding="utf-8")
    os.replace(tmp_state, state_file)
    print(f"[PUSHED] Local Windows OTA -> v{version} ({target})")

    launcher = ROOT / "scripts" / "launch_zsb_desktop.pyw"
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    if not pythonw.is_file():
        pythonw = ROOT / "backend" / ".venv" / "Scripts" / "pythonw.exe"
    exe = Path(os.environ.get("LOCALAPPDATA", "")) / "ZSB Studio" / "zsb-studio.exe"
    if not args.no_restart and exe.is_file():
        if launcher.is_file() and pythonw.is_file():
            subprocess.Popen([str(pythonw), str(launcher)], close_fds=True)
            print(f"[LAUNCHED] {exe} (with local backend)")
        else:
            subprocess.Popen([str(exe)], close_fds=True)
            print(f"[LAUNCHED] {exe}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
