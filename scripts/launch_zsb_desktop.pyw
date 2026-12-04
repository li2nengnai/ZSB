#!/usr/bin/env python3
"""Windowless launcher for ZSB Studio Desktop: ensures local FastAPI backend is up, then starts zsb-studio.exe."""
from __future__ import annotations

import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
HEALTH_URL = "http://127.0.0.1:8000/api/v1/health"


def backend_healthy(timeout: float = 0.5) -> bool:
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def start_backend() -> None:
    venv_scripts = BACKEND_DIR / ".venv" / "Scripts"
    py = venv_scripts / "pythonw.exe"
    if not py.is_file():
        py = venv_scripts / "python.exe"
    if not py.is_file():
        return

    log_dir = Path(os.environ.get("APPDATA", str(ROOT))) / "Zsb"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = (log_dir / "backend.log").open("ab")

    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    env = os.environ.copy()
    env.setdefault("ZSB_HOST", "0.0.0.0")
    env.setdefault("ZSB_LAN_ENABLED", "1")
    appdata_db = log_dir / "zsb.db"
    if appdata_db.is_file():
        env.setdefault("ZSB_DB_PATH", str(appdata_db))
    subprocess.Popen(
        [str(py), "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"],
        cwd=str(BACKEND_DIR),
        env=env,
        stdout=log_file,
        stderr=log_file,
        creationflags=flags,
        close_fds=True,
    )

    deadline = time.monotonic() + 8.0
    while time.monotonic() < deadline:
        if backend_healthy(0.4):
            return
        time.sleep(0.15)


def launch_desktop() -> None:
    exe = Path(os.environ.get("LOCALAPPDATA", "")) / "ZSB Studio" / "zsb-studio.exe"
    if not exe.is_file():
        exe = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "ZSB Studio" / "zsb-studio.exe"
    if exe.is_file():
        subprocess.Popen([str(exe)], cwd=str(exe.parent), close_fds=True)


def main() -> int:
    if not backend_healthy():
        start_backend()
    launch_desktop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
