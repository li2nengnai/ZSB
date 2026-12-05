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


def resolve_python() -> tuple[Path | None, Path | None]:
    """Prefer the base Python from pyvenv.cfg + venv site-packages so workspace sandbox ACLs
    (e.g. Low Mandatory Level on .venv/Scripts/pythonw.exe) cannot demote the desktop launcher."""
    venv_dir = BACKEND_DIR / ".venv"
    site_packages = venv_dir / "Lib" / "site-packages"
    cfg = venv_dir / "pyvenv.cfg"
    if cfg.is_file() and site_packages.is_dir():
        for line in cfg.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.lower().startswith("home"):
                home = Path(line.split("=", 1)[1].strip())
                for name in ("pythonw.exe", "python.exe"):
                    candidate = home / name
                    if candidate.is_file():
                        return candidate, site_packages
    venv_scripts = venv_dir / "Scripts"
    for name in ("pythonw.exe", "python.exe"):
        candidate = venv_scripts / name
        if candidate.is_file():
            return candidate, None
    return None, None


def start_backend() -> None:
    py, site_packages = resolve_python()
    if py is None:
        return

    log_dir = Path(os.environ.get("APPDATA", str(ROOT))) / "Zsb"
    try:
        log_dir.mkdir(parents=True, exist_ok=True)
        log_file: object = (log_dir / "backend.log").open("ab")
    except OSError:
        log_file = subprocess.DEVNULL

    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    env = os.environ.copy()
    if site_packages is not None:
        existing_pp = env.get("PYTHONPATH", "")
        parts = [str(site_packages), str(BACKEND_DIR)]
        if existing_pp:
            parts.append(existing_pp)
        env["PYTHONPATH"] = os.pathsep.join(parts)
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
    try:
        if not backend_healthy():
            start_backend()
    except Exception:
        pass
    launch_desktop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
