#!/usr/bin/env python3
"""Validate the M4/M5 iOS unsigned-IPA CI pipeline, release publishing, and prerequisites.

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
        "contents: write",
        "actions/checkout@v4",
        "actions/setup-node@v4",
        "node-version: 20",
        "cache-dependency-path: frontend/package-lock.json",
        "dtolnay/rust-toolchain@stable",
        "aarch64-apple-ios",
        "tauri/custom-protocol",
        "tauri ios dev --host",
        "NSAllowsLocalNetworking",
        "NSLocalNetworkUsageDescription",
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
        "Generate update-manifest.json",
        "Publish GitHub Release for version tags",
        "dist/update-manifest.json",
        "update-manifest.json",
        "ipa_filename",
        "ipa_sha256",
        "ipa_size_bytes",
        "download_url",
        "release_url",
        "published_at",
        "startsWith(github.ref, 'refs/tags/v')",
        "GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
        "gh release view",
        "gh release upload",
        "gh release create",
        "--clobber",
        "ZSB-Studio-ios-unsigned.ipa.sha256",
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


DOCUMENT_TYPE_UTIS = (
    "com.adobe.pdf",
    "org.openxmlformats.wordprocessingml.document",
    "public.plain-text",
    "net.daringfireball.markdown",
    "public.json",
    "org.openxmlformats.spreadsheetml.sheet",
    "public.image",
)


def validate_ios_document_types(errors: list[str]) -> None:
    """M5: WeChat "open in other app" import needs iOS document type declarations."""
    text = read_text(WORKFLOW_REL, errors)
    if text is None:
        return

    before = len(errors)
    required = [
        "LSSupportsOpeningDocumentsInPlace",
        "UIFileSharingEnabled",
        "CFBundleDocumentTypes",
        "CFBundleTypeName",
        "LSHandlerRank",
        "LSItemContentTypes",
        "Alternate",
    ]
    missing = [token for token in required if token not in text]
    if missing:
        errors.append(
            f"{WORKFLOW_REL}: missing iOS document-type marker(s): "
            f"{', '.join(repr(t) for t in missing)}"
        )

    missing_utis = [uti for uti in DOCUMENT_TYPE_UTIS if uti not in text]
    if missing_utis:
        errors.append(
            f"{WORKFLOW_REL}: missing iOS document UTI(s): "
            f"{', '.join(repr(t) for t in missing_utis)}"
        )

    for flag in ("LSSupportsOpeningDocumentsInPlace", "UIFileSharingEnabled"):
        if not re.search(rf'"{flag}"\s*\]\s*=\s*True', text):
            errors.append(f"{WORKFLOW_REL}: {flag} must be enabled with True")

    expected = len(DOCUMENT_TYPE_UTIS)
    alternate_ranks = len(re.findall(r'"LSHandlerRank"\s*:\s*"Alternate"', text))
    type_names = len(re.findall(r'"CFBundleTypeName"\s*:', text))
    content_types = len(re.findall(r'"LSItemContentTypes"\s*:', text))
    if alternate_ranks < expected or type_names < expected or content_types < expected:
        errors.append(
            f"{WORKFLOW_REL}: CFBundleDocumentTypes must declare {expected} entries, found "
            f"CFBundleTypeName={type_names}, LSItemContentTypes={content_types}, "
            f"LSHandlerRank=Alternate {alternate_ranks}"
        )

    if len(errors) == before:
        print(
            f"[PASS] {WORKFLOW_REL}: document types, file sharing and "
            f"{expected} iOS UTIs are declared"
        )


def _step_block(text: str, name: str) -> str | None:
    """Return one YAML step block, from its '- name:' line to the next step."""
    marker = f"- name: {name}"
    start = text.find(marker)
    if start < 0:
        return None
    tail = text[start + len(marker):]
    match = re.search(r"(?m)^      - (?:name|uses):", tail)
    end = start + len(marker) + (match.start() if match else len(tail))
    return text[start:end]


def validate_release_pipeline(errors: list[str]) -> None:
    text = read_text(WORKFLOW_REL, errors)
    if text is None:
        return

    if not re.search(r"(?m)^permissions:\s*\n\s{2}contents:\s+write\s*$", text):
        errors.append(f"{WORKFLOW_REL}: permissions must grant contents: write")
    if re.search(r"(?m)^\s+contents:\s+read\s*$", text):
        errors.append(f"{WORKFLOW_REL}: stale contents: read permission remains")

    manifest_step = _step_block(text, "Generate update-manifest.json")
    publish_step = _step_block(text, "Publish GitHub Release for version tags")
    if manifest_step is None:
        errors.append(f"{WORKFLOW_REL}: missing 'Generate update-manifest.json' step")
    if publish_step is None:
        errors.append(f"{WORKFLOW_REL}: missing 'Publish GitHub Release for version tags' step")
    if manifest_step is None or publish_step is None:
        return

    manifest_at = text.find("- name: Generate update-manifest.json")
    publish_at = text.find("- name: Publish GitHub Release for version tags")
    if manifest_at > publish_at:
        errors.append(f"{WORKFLOW_REL}: update-manifest must be generated before publishing")

    manifest_keys = [
        "version",
        "tag",
        "published_at",
        "ipa_filename",
        "ipa_sha256",
        "ipa_size_bytes",
        "download_url",
        "release_url",
        "notes",
    ]
    missing_keys = [
        key
        for key in manifest_keys
        if not re.search(rf'(?m)^\s+"{re.escape(key)}":', manifest_step)
    ]
    if missing_keys:
        errors.append(
            f"{WORKFLOW_REL}: update-manifest step is missing key(s): {', '.join(missing_keys)}"
        )
    for token in (
        "json.dump",
        "dist/update-manifest.json",
        "ipa_size_bytes",
        "stat -f%z",
        "date -u",
        "/releases/download/",
        "/releases/tag/",
    ):
        if token not in manifest_step:
            errors.append(f"{WORKFLOW_REL}: update-manifest step is missing {token!r}")

    for token in (
        "if: startsWith(github.ref, 'refs/tags/v')",
        "GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
        "gh release view",
        "gh release upload",
        "--clobber",
        "gh release create",
        "ZSB-Studio-ios-unsigned.ipa",
        "ZSB-Studio-ios-unsigned.ipa.sha256",
        "dist/update-manifest.json",
    ):
        if token not in publish_step:
            errors.append(f"{WORKFLOW_REL}: release step is missing {token!r}")

    if "uses:" in publish_step:
        errors.append(f"{WORKFLOW_REL}: release step must use gh CLI, not a third-party action")
    for forbidden in (
        "softprops/action-gh-release",
        "actions/create-release",
        "actions/upload-release-asset",
    ):
        if forbidden in text:
            errors.append(f"{WORKFLOW_REL}: third-party release action is not allowed: {forbidden}")

    for windows_only in (
        "ZSB-Studio-windows-setup.exe",
        "windows-update-manifest.json",
        "windows-latest",
    ):
        if windows_only in text:
            errors.append(
                f"{WORKFLOW_REL}: iOS workflow must not touch Windows release assets: {windows_only}"
            )

    release_errors = [
        error
        for error in errors
        if error.startswith(WORKFLOW_REL)
        and ("release" in error or "update-manifest" in error or "permissions" in error)
    ]
    if not release_errors:
        print(f"[PASS] {WORKFLOW_REL}: update manifest + tag-driven GitHub Release gates found")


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

    print("Validating M4/M5 iOS CI prerequisites and release publishing...")
    validate_workflow(errors)
    validate_ios_document_types(errors)
    validate_release_pipeline(errors)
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
