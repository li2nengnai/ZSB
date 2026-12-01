#!/usr/bin/env python3
"""Validate the M3-C iOS unsigned-IPA CI pipeline and its prerequisites.

This validator intentionally uses only the Python standard library.  It does
not require PyYAML, so it also works in the project's minimal CI images.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_REL = ".github/workflows/build-ios-ipa.yml"
TAURI_CONFIG_REL = "frontend/src-tauri/tauri.conf.json"
LIB_RS_REL = "frontend/src-tauri/src/lib.rs"
DOC_REL = "docs/IOS_SIDELOAD_AND_SYNC.md"

IDENTIFIER_RE = re.compile(
    r"^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$"
)
IOS_VERSION_RE = re.compile(r"^\d+(?:\.\d+){0,2}$")


def read_text(rel_path: str, errors: list[str]) -> str | None:
    path = ROOT / rel_path
    if not path.is_file():
        errors.append(f"{rel_path}: file is missing")
        return None
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        errors.append(f"{rel_path}: cannot read UTF-8 text ({exc})")
        return None


def require_tokens(
    label: str,
    text: str,
    tokens: list[str],
    errors: list[str],
) -> None:
    missing = [token for token in tokens if token not in text]
    if missing:
        errors.append(f"{label}: missing required text: {', '.join(repr(t) for t in missing)}")
    else:
        print(f"[PASS] {label}: all required markers found")


def validate_workflow(errors: list[str]) -> None:
    text = read_text(WORKFLOW_REL, errors)
    if text is None:
        return

    if "\t" in text:
        errors.append(f"{WORKFLOW_REL}: contains a literal tab; YAML indentation must use spaces")

    required = [
        "macos-latest",
        "workflow_dispatch",
        "version_tag",
        "v*.*.*",
        "runs-on: macos-latest",
        "permissions:",
        "contents: read",
        "actions/checkout@v4",
        "actions/setup-node@v4",
        "node-version: 20",
        "cache-dependency-path: frontend/package-lock.json",
        "dtolnay/rust-toolchain@stable",
        "aarch64-apple-ios",
        "tauri/custom-protocol",
        "npm ci",
        "npm run build",
        "npx tauri ios init --ci",
        "xcodebuild",
        "-configuration",
        "-sdk iphoneos",
        "CODE_SIGNING_ALLOWED=NO",
        "CODE_SIGNING_REQUIRED=NO",
        "Payload",
        ".ipa",
        "shasum -a 256",
        "actions/upload-artifact@v4",
        "retention-days: 30",
    ]
    require_tokens(WORKFLOW_REL, text, required, errors)

    structure_markers = [
        (r"(?m)^on:\s*$", "top-level on: block"),
        (r"(?m)^permissions:\s*$", "top-level permissions: block"),
        (r"(?m)^jobs:\s*$", "top-level jobs: block"),
        (r"(?m)^\s{2}workflow_dispatch:\s*$", "workflow_dispatch trigger"),
        (r"(?m)^\s{2}push:\s*$", "push trigger"),
        (r"(?m)^\s{4}tags:\s*$", "tag filter"),
        (r"(?m)^\s{2}build-ios-ipa:\s*$", "build-ios-ipa job"),
    ]
    for pattern, description in structure_markers:
        if not re.search(pattern, text):
            errors.append(f"{WORKFLOW_REL}: cannot find {description}")


def validate_tauri_config(errors: list[str]) -> None:
    text = read_text(TAURI_CONFIG_REL, errors)
    if text is None:
        return

    try:
        config = json.loads(text)
    except json.JSONDecodeError as exc:
        errors.append(f"{TAURI_CONFIG_REL}: invalid JSON ({exc})")
        return

    if not isinstance(config, dict):
        errors.append(f"{TAURI_CONFIG_REL}: root value must be a JSON object")
        return

    identifier = config.get("identifier")
    if not isinstance(identifier, str) or not identifier:
        errors.append(f"{TAURI_CONFIG_REL}: identifier is missing or is not a string")
    elif len(identifier) > 255 or not IDENTIFIER_RE.fullmatch(identifier):
        errors.append(
            f"{TAURI_CONFIG_REL}: identifier {identifier!r} is not a valid reverse-DNS bundle id"
        )

    bundle = config.get("bundle")
    if not isinstance(bundle, dict):
        errors.append(f"{TAURI_CONFIG_REL}: bundle object is missing")
    else:
        ios = bundle.get("iOS")
        if not isinstance(ios, dict):
            errors.append(f"{TAURI_CONFIG_REL}: bundle.iOS object is missing")
        else:
            minimum = ios.get("minimumSystemVersion")
            if not isinstance(minimum, str) or not IOS_VERSION_RE.fullmatch(minimum):
                errors.append(
                    f"{TAURI_CONFIG_REL}: bundle.iOS.minimumSystemVersion is missing or invalid"
                )

    if not any(err.startswith(TAURI_CONFIG_REL) for err in errors):
        print(f"[PASS] {TAURI_CONFIG_REL}: identifier and iOS minimum version are valid")


def validate_lib_rs(errors: list[str]) -> None:
    text = read_text(LIB_RS_REL, errors)
    if text is None:
        return

    required = [
        "#[cfg_attr(mobile, tauri::mobile_entry_point)]",
        "#[cfg(not(mobile))]",
    ]
    missing = [token for token in required if token not in text]
    if missing:
        errors.append(f"{LIB_RS_REL}: missing mobile/desktop cfg marker(s): {', '.join(missing)}")
    else:
        print(f"[PASS] {LIB_RS_REL}: mobile entry point and desktop cfg gate found")


def validate_docs(errors: list[str]) -> None:
    text = read_text(DOC_REL, errors)
    if text is None:
        return

    required = [
        "AltStore",
        "SideStore",
        "Sideloadly",
        "配对码",
        "一键增量",
        "ZSB_HOST=0.0.0.0",
        "8000",
        "7 天",
        "续签",
        "API Key",
        "局域网",
        "隐私",
    ]
    missing = [token for token in required if token not in text]
    if missing:
        errors.append(f"{DOC_REL}: missing required documentation text: {', '.join(missing)}")
    elif len(text) < 1000:
        errors.append(f"{DOC_REL}: document is unexpectedly short ({len(text)} characters)")
    else:
        print(f"[PASS] {DOC_REL}: sideload and LAN-sync guide is complete")


def main() -> int:
    errors: list[str] = []

    print("Validating M3-C iOS CI prerequisites...")
    validate_workflow(errors)
    validate_tauri_config(errors)
    validate_lib_rs(errors)
    validate_docs(errors)

    print("-" * 64)
    if errors:
        print("[FAIL] iOS CI validation failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    print("[PASS] iOS CI validation passed")
    print(f"  - workflow: {WORKFLOW_REL}")
    print(f"  - Tauri config: {TAURI_CONFIG_REL}")
    print(f"  - Rust mobile entry: {LIB_RS_REL}")
    print(f"  - guide: {DOC_REL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
