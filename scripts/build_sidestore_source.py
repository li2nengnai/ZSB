#!/usr/bin/env python3
"""Generate a SideStore / AltStore Source v2 manifest for the unsigned iOS IPA.

The generated JSON is meant to be uploaded next to ``ZSB-Studio-ios-unsigned.ipa``
on the matching GitHub Release, using the fixed asset name
``sidestore-source.json`` so the stable subscription URL stays:

    https://github.com/<repo>/releases/latest/download/sidestore-source.json

The app's bundle identifier is never hard-coded: it is read from
``frontend/src-tauri/tauri.conf.json`` so a rename in the Tauri config cannot
silently desynchronise the source from the IPA SideStore installs.

Usage (offline / local checks use ``--ipa-size`` instead of a real IPA):

    python scripts/build_sidestore_source.py \
        --version 0.9.0 --tag v0.9.0 --ipa-size 12345678 \
        --output dist/sidestore-source.json

    python scripts/build_sidestore_source.py \
        --version 0.9.0 --tag v0.9.0 \
        --ipa-path dist/ZSB-Studio-ios-unsigned.ipa

This script only uses the Python standard library so it also runs on the
minimal macOS CI image without extra packages.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
TAURI_CONFIG_REL = "frontend/src-tauri/tauri.conf.json"
DEFAULT_OUTPUT_REL = "dist/sidestore-source.json"
DEFAULT_REPO = "li2nengnai/ZSB"

SOURCE_IDENTIFIER = "com.zsb.studio.source"
APP_NAME = "ZSB Studio"
DEVELOPER_NAME = "ZSB Studio"
APP_SUBTITLE = "河北专升本备考工作台"
TINT_COLOR = "#B53B2E"
CATEGORY = "education"
MIN_OS_VERSION = "14.0"
IPA_FILENAME = "ZSB-Studio-ios-unsigned.ipa"

DEFAULT_NOTES = (
    "ZSB Studio 河北专升本备考工作台：题库练习、知识图谱、闪卡记忆与 AI 解析，"
    "纯本地运行、数据不出设备。安装后可继续享受 Web OTA 免重装热更新；"
    "免费 Apple ID 签名 7 天后，请在 SideStore 内一键续签。"
)

SEMVER_RE = re.compile(
    r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$"
)
TAG_RE = re.compile(r"^v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$")


class BuildError(RuntimeError):
    """A user-facing build failure (bad CLI input or unreadable Tauri config)."""


def configure_stdio() -> None:
    """Keep Chinese output from crashing on legacy Windows consoles."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        except (AttributeError, ValueError):
            pass


def load_tauri_identity(path: Path) -> dict[str, str]:
    """Read the Tauri identifier (and fallback version) from tauri.conf.json."""
    if not path.is_file():
        raise BuildError(f"Tauri config not found: {path}")
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError) as exc:
        raise BuildError(f"Cannot read {path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise BuildError(f"{path} is not valid JSON: {exc}") from exc

    if not isinstance(config, dict):
        raise BuildError(f"{path}: root value must be a JSON object")

    identifier = config.get("identifier")
    if not isinstance(identifier, str) or not identifier.strip():
        raise BuildError(f"{path}: 'identifier' is missing or is not a non-empty string")

    version = config.get("version")
    version_text = version.strip() if isinstance(version, str) else ""
    print(f"[info] bundle identifier from tauri.conf.json: {identifier}")
    return {"identifier": identifier.strip(), "version": version_text}


def resolve_version(cli_version: str | None, cli_tag: str | None, tauri_version: str) -> str:
    """Pick the release version and normalise it to SemVer."""
    tag_version = None
    if cli_tag:
        match = TAG_RE.fullmatch(cli_tag.strip())
        if match is None:
            raise BuildError(
                f"--tag {cli_tag!r} is not a valid release tag (expected vX.Y.Z)"
            )
        tag_version = match.group(1)

    candidates = [value for value in (cli_version, tag_version) if value]
    if cli_version and tag_version and cli_version.strip() != tag_version:
        raise BuildError(
            f"--version {cli_version!r} does not match --tag {cli_tag!r} "
            f"(tag implies {tag_version!r})"
        )

    version = candidates[0].strip() if candidates else tauri_version
    if not version:
        raise BuildError(
            "release version is unknown: pass --version X.Y.Z (or --tag vX.Y.Z)"
        )
    if SEMVER_RE.fullmatch(version) is None:
        raise BuildError(f"release version {version!r} is not valid SemVer (expected X.Y.Z)")
    return version


def resolve_tag(cli_tag: str | None, version: str) -> str:
    """Normalise the GitHub tag to ``vX.Y.Z`` and keep it aligned with the version."""
    tag = (cli_tag or f"v{version}").strip()
    match = TAG_RE.fullmatch(tag)
    if match is None:
        raise BuildError(f"--tag {tag!r} is not a valid release tag (expected vX.Y.Z)")
    if match.group(1) != version:
        raise BuildError(f"--tag {tag!r} does not match version {version!r}")
    return f"v{version}"


def resolve_ipa_size(ipa_path: str | None, ipa_size: int | None) -> int:
    """Return the exact IPA byte count from the file, else the offline override."""
    if ipa_path:
        path = Path(ipa_path)
        if not path.is_file():
            raise BuildError(f"--ipa-path does not point to a file: {path}")
        size = path.stat().st_size
        if ipa_size is not None and ipa_size != size:
            raise BuildError(
                f"--ipa-size {ipa_size} does not match the real IPA size {size} bytes"
            )
        if size <= 0:
            raise BuildError(f"IPA file is empty: {path}")
        print(f"[info] IPA size from file: {size} bytes ({path})")
        return size
    if ipa_size is None:
        raise BuildError("pass either --ipa-path <file> or --ipa-size <bytes>")
    if ipa_size <= 0:
        raise BuildError(f"--ipa-size must be a positive integer, got {ipa_size}")
    print(f"[info] IPA size from --ipa-size: {ipa_size} bytes (offline mode)")
    return ipa_size


def resolve_repo(repo: str) -> str:
    """Validate the ``owner/name`` GitHub repository slug."""
    repo = repo.strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise BuildError(f"--repo {repo!r} is not a GitHub 'owner/name' slug")
    return repo


def resolve_notes(notes: str | None) -> str:
    """Collapse CLI whitespace so the manifest stays single-line and readable."""
    text = notes if notes and notes.strip() else DEFAULT_NOTES
    return " ".join(text.split())


def iso_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def build_source(
    *,
    version: str,
    tag: str,
    repo: str,
    bundle_identifier: str,
    ipa_size: int,
    notes: str,
    released_at: str,
) -> dict:
    """Assemble the AltStore / SideStore Source v2 document."""
    repository_url = f"https://github.com/{repo}"
    icon_url = (
        f"https://raw.githubusercontent.com/{repo}/main/"
        "frontend/src-tauri/icons/icon.png"
    )
    download_url = (
        f"{repository_url}/releases/download/{tag}/{IPA_FILENAME}"
    )

    return {
        "name": APP_NAME,
        "identifier": SOURCE_IDENTIFIER,
        "subtitle": APP_SUBTITLE,
        "description": (
            "ZSB Studio 的官方 SideStore / AltStore 软件源。"
            "提供 ZSB Studio iOS 未签名 IPA 的版本更新与一键订阅安装。"
            "IPA 需使用免费 Apple ID 自签，签名 7 天后请续签。"
        ),
        "iconURL": icon_url,
        "website": repository_url,
        "apps": [
            {
                "name": APP_NAME,
                "bundleIdentifier": bundle_identifier,
                "developerName": DEVELOPER_NAME,
                "localizedDescription": notes,
                "iconURL": icon_url,
                "tintColor": TINT_COLOR,
                "category": CATEGORY,
                "versions": [
                    {
                        "version": version,
                        "date": released_at,
                        "localizedDescription": notes,
                        "downloadURL": download_url,
                        "size": ipa_size,
                        "minOSVersion": MIN_OS_VERSION,
                    }
                ],
            }
        ],
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build a SideStore / AltStore Source v2 JSON for the unsigned iOS IPA."
    )
    parser.add_argument("--version", help="release version, e.g. 0.9.0 (defaults to the tag/tauri version)")
    parser.add_argument("--tag", help="GitHub release tag, e.g. v0.9.0")
    parser.add_argument("--ipa-path", help="path to the built ZSB-Studio-ios-unsigned.ipa")
    parser.add_argument(
        "--ipa-size",
        type=int,
        help="IPA byte size for offline tests (used when --ipa-path is absent)",
    )
    parser.add_argument(
        "--output",
        default=DEFAULT_OUTPUT_REL,
        help=f"output JSON path (default: {DEFAULT_OUTPUT_REL})",
    )
    parser.add_argument(
        "--repo",
        default=DEFAULT_REPO,
        help=f"GitHub repository slug (default: {DEFAULT_REPO})",
    )
    parser.add_argument("--notes", help="release notes used as localizedDescription")
    parser.add_argument(
        "--tauri-config",
        default=str(ROOT / TAURI_CONFIG_REL),
        help=f"Tauri config to read the bundle identifier from (default: {TAURI_CONFIG_REL})",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    args = parse_args(argv)

    try:
        identity = load_tauri_identity(Path(args.tauri_config))
        version = resolve_version(args.version, args.tag, identity["version"])
        tag = resolve_tag(args.tag, version)
        repo = resolve_repo(args.repo)
        ipa_size = resolve_ipa_size(args.ipa_path, args.ipa_size)
        notes = resolve_notes(args.notes)
        released_at = iso_now()

        source = build_source(
            version=version,
            tag=tag,
            repo=repo,
            bundle_identifier=identity["identifier"],
            ipa_size=ipa_size,
            notes=notes,
            released_at=released_at,
        )

        output_path = Path(args.output)
        if not output_path.is_absolute():
            output_path = Path.cwd() / output_path
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(
            json.dumps(source, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    except (BuildError, OSError) as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        return 1

    latest_url = f"https://github.com/{repo}/releases/latest/download/sidestore-source.json"
    print(f"[PASS] wrote SideStore source: {output_path}")
    print(f"  - app: {APP_NAME} ({identity['identifier']})")
    print(f"  - version: {version} (tag {tag})")
    print(f"  - downloadURL: {source['apps'][0]['versions'][0]['downloadURL']}")
    print(f"  - size: {ipa_size} bytes")
    print(f"  - stable subscription: {latest_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
