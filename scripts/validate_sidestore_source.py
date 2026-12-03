#!/usr/bin/env python3
"""Validate the SideStore / AltStore Source v2 manifest produced for ZSB Studio.

Checks performed (all failures are collected, not short-circuited):

* the document is a JSON object with every required Source v2 field;
* the source uses the contract identity (``com.zsb.studio.source``, "ZSB Studio");
* ``apps[0].bundleIdentifier`` equals the identifier in
  ``frontend/src-tauri/tauri.conf.json`` (never a hard-coded copy);
* every ``downloadURL`` is a credential-free HTTPS URL that points at
  ``<repo>/releases/download/<tag>/ZSB-Studio-ios-unsigned.ipa`` and its tag
  matches the declared SemVer version;
* ``size`` is a positive integer, ``version`` is SemVer, ``date`` is an
  ISO-8601 timestamp, ``minOSVersion`` is an iOS version string;
* icon/website URLs are HTTPS.

Usage:
    python scripts/validate_sidestore_source.py --source dist/sidestore-source.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE_REL = "dist/sidestore-source.json"
TAURI_CONFIG_REL = "frontend/src-tauri/tauri.conf.json"

SOURCE_IDENTIFIER = "com.zsb.studio.source"
APP_NAME = "ZSB Studio"
DEVELOPER_NAME = "ZSB Studio"
TINT_COLOR = "#B53B2E"
CATEGORY = "education"
MIN_OS_VERSION = "14.0"
IPA_FILENAME = "ZSB-Studio-ios-unsigned.ipa"

SEMVER_RE = re.compile(
    r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$"
)
IOS_VERSION_RE = re.compile(r"^[0-9]+(?:\.[0-9]+){0,2}$")
HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
DOWNLOAD_PATH_RE = re.compile(
    rf"/releases/download/(?P<tag>[^/]+)/{re.escape(IPA_FILENAME)}$"
)

TOP_LEVEL_KEYS = ("name", "identifier", "subtitle", "description", "iconURL", "website", "apps")
APP_KEYS = (
    "name",
    "bundleIdentifier",
    "developerName",
    "localizedDescription",
    "iconURL",
    "tintColor",
    "category",
    "versions",
)
VERSION_KEYS = ("version", "date", "localizedDescription", "downloadURL", "size", "minOSVersion")


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        except (AttributeError, ValueError):
            pass


def load_json(path: Path, label: str, errors: list[str]) -> object | None:
    if not path.is_file():
        errors.append(f"{label}: file is missing ({path})")
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError) as exc:
        errors.append(f"{label}: cannot read UTF-8 text ({exc})")
    except json.JSONDecodeError as exc:
        errors.append(f"{label}: invalid JSON ({exc})")
    return None


def non_empty_string(obj: dict, key: str, label: str, errors: list[str]) -> str | None:
    if key not in obj:
        return None  # reported once by the required-field check
    value = obj[key]
    if not isinstance(value, str) or not value.strip():
        errors.append(f"{label}.{key}: must be a non-empty string")
        return None
    return value


def validate_https_url(
    value: str,
    label: str,
    errors: list[str],
    *,
    forbid_query: bool = False,
) -> None:
    try:
        parts = urlsplit(value)
    except ValueError as exc:
        errors.append(f"{label}: invalid URL ({exc})")
        return
    if parts.scheme != "https":
        errors.append(f"{label}: must use https:// (got {parts.scheme or 'no scheme'!r})")
    if not parts.hostname:
        errors.append(f"{label}: must include a host")
    if parts.username or parts.password:
        errors.append(f"{label}: must not embed credentials")
    if forbid_query and (parts.query or parts.fragment):
        errors.append(f"{label}: must not contain a query string or fragment")


def validate_iso_date(value: str, label: str, errors: list[str]) -> None:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        errors.append(f"{label}: must be an ISO-8601 timestamp (got {value!r})")
        return
    if parsed.tzinfo is None:
        errors.append(f"{label}: ISO-8601 timestamp must include a timezone (e.g. trailing Z)")


def validate_source(source: object, bundle_identifier: str | None) -> list[str]:
    errors: list[str] = []

    if not isinstance(source, dict):
        return ["source: root value must be a JSON object"]

    for key in TOP_LEVEL_KEYS:
        if key not in source:
            errors.append(f"source: missing required top-level field {key!r}")

    for key in (
        "name",
        "identifier",
        "subtitle",
        "description",
        "iconURL",
        "website",
    ):
        non_empty_string(source, key, "source", errors)

    if source.get("name") not in (None, APP_NAME):
        errors.append(f"source.name: must be {APP_NAME!r} (got {source.get('name')!r})")
    if source.get("identifier") not in (None, SOURCE_IDENTIFIER):
        errors.append(
            f"source.identifier: must be {SOURCE_IDENTIFIER!r} (got {source.get('identifier')!r})"
        )

    for key in ("iconURL", "website"):
        value = source.get(key)
        if isinstance(value, str) and value.strip():
            validate_https_url(value, f"source.{key}", errors)

    apps = source.get("apps")
    if not isinstance(apps, list) or not apps:
        errors.append("source.apps: must be a non-empty array")
        return errors
    if len(apps) != 1:
        errors.append(f"source.apps: must contain exactly one app for this source (got {len(apps)})")

    app = apps[0]
    if not isinstance(app, dict):
        errors.append("source.apps[0]: must be a JSON object")
        return errors

    for key in APP_KEYS:
        if key not in app:
            errors.append(f"source.apps[0]: missing required field {key!r}")

    for key in (
        "name",
        "bundleIdentifier",
        "developerName",
        "localizedDescription",
        "iconURL",
        "tintColor",
        "category",
    ):
        non_empty_string(app, key, "source.apps[0]", errors)

    if app.get("name") not in (None, APP_NAME):
        errors.append(f"source.apps[0].name: must be {APP_NAME!r}")
    if app.get("developerName") not in (None, DEVELOPER_NAME):
        errors.append(f"source.apps[0].developerName: must be {DEVELOPER_NAME!r}")
    if app.get("tintColor") not in (None, TINT_COLOR):
        errors.append(f"source.apps[0].tintColor: must be {TINT_COLOR!r}")
    elif isinstance(app.get("tintColor"), str) and HEX_COLOR_RE.fullmatch(app["tintColor"]) is None:
        errors.append("source.apps[0].tintColor: must be a #RRGGBB hex colour")
    if app.get("category") not in (None, CATEGORY):
        errors.append(f"source.apps[0].category: must be {CATEGORY!r}")

    app_identifier = app.get("bundleIdentifier")
    if isinstance(app_identifier, str) and app_identifier.strip() and bundle_identifier:
        if app_identifier != bundle_identifier:
            errors.append(
                "source.apps[0].bundleIdentifier: must match "
                f"{TAURI_CONFIG_REL} identifier {bundle_identifier!r} (got {app_identifier!r})"
            )

    app_icon = app.get("iconURL")
    if isinstance(app_icon, str) and app_icon.strip():
        validate_https_url(app_icon, "source.apps[0].iconURL", errors)

    versions = app.get("versions")
    if not isinstance(versions, list) or not versions:
        errors.append("source.apps[0].versions: must be a non-empty array")
        return errors

    for index, entry in enumerate(versions):
        label = f"source.apps[0].versions[{index}]"
        if not isinstance(entry, dict):
            errors.append(f"{label}: must be a JSON object")
            continue
        for key in VERSION_KEYS:
            if key not in entry:
                errors.append(f"{label}: missing required field {key!r}")

        for key in ("version", "date", "localizedDescription", "downloadURL", "minOSVersion"):
            non_empty_string(entry, key, label, errors)

        version = entry.get("version")
        if isinstance(version, str) and version.strip():
            if SEMVER_RE.fullmatch(version) is None:
                errors.append(f"{label}.version: must be SemVer X.Y.Z (got {version!r})")

        date = entry.get("date")
        if isinstance(date, str) and date.strip():
            validate_iso_date(date, f"{label}.date", errors)

        download_url = entry.get("downloadURL")
        if isinstance(download_url, str) and download_url.strip():
            validate_https_url(download_url, f"{label}.downloadURL", errors, forbid_query=True)
            path = urlsplit(download_url).path
            match = DOWNLOAD_PATH_RE.search(path)
            if match is None:
                errors.append(
                    f"{label}.downloadURL: must point at /releases/download/<tag>/{IPA_FILENAME}"
                )
            elif isinstance(version, str) and version.strip():
                url_tag = match.group("tag")
                if url_tag.lstrip("v") != version:
                    errors.append(
                        f"{label}.downloadURL: release tag {url_tag!r} does not match "
                        f"version {version!r}"
                    )

        size = entry.get("size")
        if isinstance(size, bool) or not isinstance(size, int):
            errors.append(f"{label}.size: must be an integer byte count")
        elif size <= 0:
            errors.append(f"{label}.size: must be greater than 0 (got {size})")

        min_os = entry.get("minOSVersion")
        if isinstance(min_os, str) and min_os.strip():
            if IOS_VERSION_RE.fullmatch(min_os) is None:
                errors.append(f"{label}.minOSVersion: must be an iOS version like 14.0")
            elif min_os != MIN_OS_VERSION:
                errors.append(
                    f"{label}.minOSVersion: must be {MIN_OS_VERSION!r} (got {min_os!r})"
                )

    return errors


def read_bundle_identifier(config_path: Path, errors: list[str]) -> str | None:
    config = load_json(config_path, TAURI_CONFIG_REL, errors)
    if config is None:
        return None
    if not isinstance(config, dict):
        errors.append(f"{TAURI_CONFIG_REL}: root value must be a JSON object")
        return None
    identifier = config.get("identifier")
    if not isinstance(identifier, str) or not identifier.strip():
        errors.append(f"{TAURI_CONFIG_REL}: 'identifier' is missing or is not a non-empty string")
        return None
    return identifier.strip()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Validate a SideStore / AltStore Source v2 manifest for ZSB Studio."
    )
    parser.add_argument(
        "--source",
        default=DEFAULT_SOURCE_REL,
        help=f"source JSON to validate (default: {DEFAULT_SOURCE_REL})",
    )
    parser.add_argument(
        "--tauri-config",
        default=str(ROOT / TAURI_CONFIG_REL),
        help=f"Tauri config holding the expected bundle identifier (default: {TAURI_CONFIG_REL})",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    args = parse_args(argv)

    errors: list[str] = []
    source_path = Path(args.source)
    if not source_path.is_absolute():
        source_path = Path.cwd() / source_path
    config_path = Path(args.tauri_config)
    if not config_path.is_absolute():
        config_path = Path.cwd() / config_path

    print(f"Validating SideStore source: {source_path}")
    bundle_identifier = read_bundle_identifier(config_path, errors)
    source = load_json(source_path, "source", errors)
    if source is not None:
        errors.extend(validate_source(source, bundle_identifier))

    print("-" * 64)
    if errors:
        print("[FAIL] SideStore source validation failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    app = source["apps"][0]  # type: ignore[index]
    latest = app["versions"][0]
    print("[PASS] SideStore source is valid")
    print(f"  - identifier: {source['identifier']}")  # type: ignore[index]
    print(f"  - bundleIdentifier: {app['bundleIdentifier']}")
    print(f"  - version: {latest['version']} (size {latest['size']} bytes)")
    print(f"  - downloadURL: {latest['downloadURL']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
