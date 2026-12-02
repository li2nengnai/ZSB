#!/usr/bin/env python3
"""Download, SHA-256 verify, and atomically overwrite ZSB Desktop & iOS installers on Desktop.

Usage:
    python scripts/sync_desktop_release.py
    python scripts/sync_desktop_release.py --tag v0.8.9
    python scripts/sync_desktop_release.py --desktop "C:\\Users\\Administrator\\Desktop"
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import plistlib
import sys
import urllib.request
import zipfile
from pathlib import Path

REPO_SLUG = "li2nengnai/ZSB"
DEFAULT_DESKTOP = Path(r"C:\Users\Administrator\Desktop")
ASSETS = (
    ("windows", "ZSB-Studio-windows-setup.exe"),
    ("ios", "ZSB-Studio-ios-unsigned.ipa"),
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().lower()


def parse_digest(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    raw = value.strip().lower()
    if raw.startswith("sha256:"):
        raw = raw[7:]
    return raw if len(raw) == 64 and all(c in "0123456789abcdef" for c in raw) else None


def fetch_release(tag: str | None) -> dict:
    url = (
        f"https://api.github.com/repos/{REPO_SLUG}/releases/tags/{tag}"
        if tag
        else f"https://api.github.com/repos/{REPO_SLUG}/releases/latest"
    )
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/vnd.github+json", "User-Agent": "ZSB-Release-Sync/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def verify_ipa_version(ipa_path: Path, expected_version: str) -> None:
    with zipfile.ZipFile(ipa_path) as archive:
        plist_names = [n for n in archive.namelist() if n.endswith(".app/Info.plist")]
        if not plist_names:
            raise RuntimeError(f"IPA 缺少 .app/Info.plist: {ipa_path}")
        info = plistlib.loads(archive.read(plist_names[0]))
        actual = str(info.get("CFBundleShortVersionString", "")).strip()
        if actual != expected_version:
            raise RuntimeError(f"IPA 版本不匹配：期望 {expected_version}，实际 {actual}")


def download_asset(url: str, dest: Path, expected_sha: str | None, expected_size: int | None) -> tuple[int, str]:
    tmp = dest.with_name(dest.name + ".downloading")
    req = urllib.request.Request(url, headers={"User-Agent": "ZSB-Release-Sync/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=180) as resp, tmp.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
        size = tmp.stat().st_size
        if expected_size and size != expected_size:
            raise RuntimeError(f"体积不匹配：期望 {expected_size}，实际 {size}")
        actual_sha = sha256_file(tmp)
        if expected_sha and actual_sha != expected_sha:
            raise RuntimeError(f"SHA-256 不匹配：期望 {expected_sha}，实际 {actual_sha}")
        os.replace(tmp, dest)
        return size, actual_sha
    except Exception:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", help="指定 Release tag（默认 latest）")
    parser.add_argument("--desktop", type=Path, default=DEFAULT_DESKTOP, help="桌面目录路径")
    parser.add_argument("--only", choices=("all", "windows", "ios"), default="all")
    args = parser.parse_args(argv)

    release = fetch_release(args.tag)
    tag = str(release.get("tag_name") or "").strip()
    version = tag.lstrip("vV")
    assets = {a.get("name"): a for a in release.get("assets", []) if isinstance(a, dict)}
    args.desktop.mkdir(parents=True, exist_ok=True)
    print(f"同步 Release {tag} -> {args.desktop}")

    missing = []
    for platform, filename in ASSETS:
        if args.only != "all" and args.only != platform:
            continue
        meta = assets.get(filename)
        if not meta or not meta.get("browser_download_url"):
            missing.append(filename)
            continue
        dest = args.desktop / filename
        expected_sha = parse_digest(meta.get("digest"))
        expected_size = meta.get("size") if isinstance(meta.get("size"), int) else None
        if dest.exists() and expected_sha and sha256_file(dest) == expected_sha:
            if platform == "ios":
                verify_ipa_version(dest, version)
            print(f"  [UP-TO-DATE] {filename} ({dest.stat().st_size:,} B, sha256={expected_sha[:16]}...)")
            continue
        size, actual_sha = download_asset(meta["browser_download_url"], dest, expected_sha, expected_size)
        if platform == "ios":
            verify_ipa_version(dest, version)
        print(f"  [UPDATED]    {filename} ({size:,} B, sha256={actual_sha[:16]}...)")

    if missing:
        print(f"[ERROR] Release {tag} 缺少产物：{', '.join(missing)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
