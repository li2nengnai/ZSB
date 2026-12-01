#!/usr/bin/env python3
"""Validate the M6 Windows desktop NSIS CI pipeline and local build script.

This validator intentionally uses only the Python standard library, so it also
works in minimal CI images without PyYAML.  It performs structural/text checks
against the workflow, the PowerShell helper, the Tauri bundle config, and the
release-asset isolation contract shared with the iOS pipeline.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]

WINDOWS_WORKFLOW_REL = ".github/workflows/build-windows-desktop.yml"
IOS_WORKFLOW_REL = ".github/workflows/build-ios-ipa.yml"
LOCAL_SCRIPT_REL = "scripts/build_windows_desktop.ps1"
TAURI_CONFIG_REL = "frontend/src-tauri/tauri.conf.json"
IOS_VALIDATOR_REL = "scripts/validate_ios_ci.py"

EXE_FILENAME = "ZSB-Studio-windows-setup.exe"
EXE_REL = f"dist/{EXE_FILENAME}"
CHECKSUM_REL = f"{EXE_REL}.sha256"
WINDOWS_MANIFEST_FILENAME = "windows-update-manifest.json"
WINDOWS_MANIFEST_REL = f"dist/{WINDOWS_MANIFEST_FILENAME}"
IOS_MANIFEST_REL = "dist/update-manifest.json"

MANIFEST_KEYS = (
    "version",
    "tag",
    "platform",
    "published_at",
    "exe_filename",
    "exe_sha256",
    "exe_size_bytes",
    "download_url",
    "release_url",
    "notes",
)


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
    before = len(errors)
    missing = [token for token in tokens if token not in text]
    if missing:
        errors.append(f"{label}: missing required text: {', '.join(repr(t) for t in missing)}")
    if len(errors) == before:
        print(f"[PASS] {label}: all required markers found")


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


def _block_scalar_items(block: str, key: str) -> list[str]:
    """Read the items of a `key: |` block scalar at any indentation."""
    lines = block.splitlines()
    for index, line in enumerate(lines):
        if not re.match(rf"^\s*{re.escape(key)}:\s*\|\s*$", line):
            continue
        base_indent = len(line) - len(line.lstrip())
        items: list[str] = []
        for following in lines[index + 1:]:
            if not following.strip():
                continue
            indent = len(following) - len(following.lstrip())
            if indent <= base_indent:
                break
            items.append(following.strip())
        return items
    return []


def _require_step_order(text: str, markers: list[tuple[str, str]], errors: list[str]) -> None:
    positions: list[tuple[str, int]] = []
    for label, marker in markers:
        position = text.find(marker)
        if position < 0:
            errors.append(f"{WINDOWS_WORKFLOW_REL}: missing step marker {marker!r} ({label})")
            return
        positions.append((label, position))
    for (previous_label, previous_at), (label, at) in zip(positions, positions[1:]):
        if at < previous_at:
            errors.append(
                f"{WINDOWS_WORKFLOW_REL}: step order is wrong: "
                f"{label!r} must come after {previous_label!r}"
            )
            return
    print("[PASS] " + WINDOWS_WORKFLOW_REL + ": build step order is valid")


def validate_workflow(errors: list[str]) -> None:
    text = read_text(WINDOWS_WORKFLOW_REL, errors)
    if text is None:
        return

    if "\t" in text:
        errors.append(f"{WINDOWS_WORKFLOW_REL}: contains a literal tab; YAML indentation must use spaces")

    required = [
        "windows-latest",
        "workflow_dispatch",
        "permissions:",
        "contents: write",
        "actions/checkout@v4",
        "actions/setup-node@v4",
        "node-version: 20",
        "cache-dependency-path: frontend/package-lock.json",
        "dtolnay/rust-toolchain@stable",
        "npm --prefix frontend ci",
        "npm --prefix frontend run build",
        "npm --prefix frontend run tauri build -- --bundles nsis",
        "nsis",
        EXE_FILENAME,
        WINDOWS_MANIFEST_FILENAME,
        "softprops/action-gh-release@v2",
        "actions/upload-artifact@v4",
        "retention-days: 30",
        "if-no-files-found: error",
        "startsWith(github.ref, 'refs/tags/v')",
        "secrets.GITHUB_TOKEN",
        "does not match frontend/src-tauri/tauri.conf.json version",
        "json.dump",
        "exe_size_bytes",
        "download_url",
        "release_url",
        "published_at",
        "platform",
        "notes",
    ]
    require_tokens(WINDOWS_WORKFLOW_REL, text, required, errors)

    structure_markers = [
        (r"(?m)^on:\s*$", "top-level on: block"),
        (r"(?m)^permissions:\s*$", "top-level permissions: block"),
        (r"(?m)^\s{2}contents:\s+write\s*$", "contents: write permission"),
        (r"(?m)^jobs:\s*$", "top-level jobs: block"),
        (r"(?m)^\s{2}workflow_dispatch:\s*$", "workflow_dispatch trigger"),
        (r"(?m)^\s{2}push:\s*$", "push trigger"),
        (r"(?m)^\s{4}tags:\s*$", "tag filter"),
        (r'(?m)^\s{6}-\s+"v\*"\s*$', "v* tag filter"),
        (r"(?m)^\s{2}build-windows-desktop:\s*$", "build-windows-desktop job"),
        (r"(?m)^\s{4}runs-on:\s+windows-latest\s*$", "windows-latest runner"),
    ]
    for pattern, description in structure_markers:
        if not re.search(pattern, text):
            errors.append(f"{WINDOWS_WORKFLOW_REL}: cannot find {description}")

    if re.search(r"(?m)^\s+contents:\s+read\s*$", text):
        errors.append(f"{WINDOWS_WORKFLOW_REL}: stale contents: read permission remains")

    if not re.search(r"Get-FileHash[^\n]*-Algorithm\s+SHA256", text):
        errors.append(f"{WINDOWS_WORKFLOW_REL}: missing a SHA256 Get-FileHash computation")

    _require_step_order(
        text,
        [
            ("checkout", "actions/checkout@v4"),
            ("node setup", "actions/setup-node@v4"),
            ("rust toolchain", "dtolnay/rust-toolchain@stable"),
            ("npm ci", "npm --prefix frontend ci"),
            ("frontend build", "npm --prefix frontend run build"),
            ("tauri nsis build", "npm --prefix frontend run tauri build -- --bundles nsis"),
            ("installer normalization", "Normalize installer as dist/ZSB-Studio-windows-setup.exe"),
            ("checksum", "Generate SHA-256 checksum"),
            ("manifest", "Generate windows-update-manifest.json"),
            ("artifact upload", "Upload Windows installer artifacts"),
            ("release publish", "Publish Windows assets to the tag release"),
        ],
        errors,
    )


def validate_manifest_step(errors: list[str]) -> None:
    text = read_text(WINDOWS_WORKFLOW_REL, errors)
    if text is None:
        return

    step = _step_block(text, "Generate windows-update-manifest.json")
    if step is None:
        errors.append(f"{WINDOWS_WORKFLOW_REL}: missing 'Generate windows-update-manifest.json' step")
        return

    before = len(errors)
    missing_keys = [
        key for key in MANIFEST_KEYS
        if not re.search(rf'(?m)^\s+"{re.escape(key)}":', step)
    ]
    if missing_keys:
        errors.append(
            f"{WINDOWS_WORKFLOW_REL}: windows manifest step is missing key(s): "
            f"{', '.join(missing_keys)}"
        )

    for token in (
        '"platform": "windows"',
        '"exe_filename": exe_filename',
        "exe_sha256",
        "exe_size_bytes",
        "json.dump",
        WINDOWS_MANIFEST_REL,
        "releases/download/",
        "releases/tag/",
        "datetime.now(timezone.utc)",
        "re.fullmatch",
        "[0-9a-f]{64}",
    ):
        if token not in step:
            errors.append(f"{WINDOWS_WORKFLOW_REL}: windows manifest step is missing {token!r}")

    if len(errors) == before:
        print(f"[PASS] {WINDOWS_WORKFLOW_REL}: windows-update-manifest.json structure is complete")


def validate_artifact_and_release_steps(errors: list[str]) -> None:
    text = read_text(WINDOWS_WORKFLOW_REL, errors)
    if text is None:
        return

    expected_files = [EXE_REL, CHECKSUM_REL, WINDOWS_MANIFEST_REL]

    upload_step = _step_block(text, "Upload Windows installer artifacts")
    if upload_step is None:
        errors.append(f"{WINDOWS_WORKFLOW_REL}: missing 'Upload Windows installer artifacts' step")
    else:
        uploaded = _block_scalar_items(upload_step, "path")
        if sorted(uploaded) != sorted(expected_files):
            errors.append(
                f"{WINDOWS_WORKFLOW_REL}: artifact upload must contain exactly "
                f"{expected_files}, found {uploaded}"
            )
        elif len(set(uploaded)) != 3:
            errors.append(f"{WINDOWS_WORKFLOW_REL}: artifact upload contains duplicate paths")
        else:
            print(f"[PASS] {WINDOWS_WORKFLOW_REL}: workflow artifact uploads the 3 Windows assets")

    release_step = _step_block(text, "Publish Windows assets to the tag release")
    if release_step is None:
        errors.append(f"{WINDOWS_WORKFLOW_REL}: missing 'Publish Windows assets to the tag release' step")
        return

    required = [
        "softprops/action-gh-release@v2",
        "tag_name: ${{ github.ref_name }}",
        "if: startsWith(github.ref, 'refs/tags/v')",
        "GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
        "overwrite_files: true",
        "fail_on_unmatched_files: true",
    ]
    missing = [token for token in required if token not in release_step]
    if missing:
        errors.append(
            f"{WINDOWS_WORKFLOW_REL}: release step is missing: "
            f"{', '.join(repr(token) for token in missing)}"
        )

    released = _block_scalar_items(release_step, "files")
    if sorted(released) != sorted(expected_files):
        errors.append(
            f"{WINDOWS_WORKFLOW_REL}: release step must upload exactly "
            f"{expected_files}, found {released}"
        )
    elif len(set(released)) != 3:
        errors.append(f"{WINDOWS_WORKFLOW_REL}: release step contains duplicate asset paths")
    else:
        print(f"[PASS] {WINDOWS_WORKFLOW_REL}: tag release uploads the 3 Windows assets")


def validate_ios_manifest_isolation(errors: list[str]) -> None:
    """The Windows pipeline must never touch the iOS update-manifest.json."""
    text = read_text(WINDOWS_WORKFLOW_REL, errors)
    if text is None:
        return

    before = len(errors)
    if IOS_MANIFEST_REL in text:
        errors.append(f"{WINDOWS_WORKFLOW_REL}: must not reference {IOS_MANIFEST_REL}")

    for line_number, line in enumerate(text.splitlines(), start=1):
        scrubbed = line.replace(WINDOWS_MANIFEST_FILENAME, "")
        if "update-manifest.json" in scrubbed:
            errors.append(
                f"{WINDOWS_WORKFLOW_REL}:{line_number}: must not reference the iOS "
                f"update-manifest.json (only {WINDOWS_MANIFEST_FILENAME} is allowed)"
            )

    release_step = _step_block(text, "Publish Windows assets to the tag release") or ""
    released = _block_scalar_items(release_step, "files")
    if any(Path(item).name == "update-manifest.json" for item in released):
        errors.append(f"{WINDOWS_WORKFLOW_REL}: release assets must not include update-manifest.json")

    if len(errors) == before:
        print(f"[PASS] {WINDOWS_WORKFLOW_REL}: iOS update-manifest.json is never overwritten")


def validate_local_script(errors: list[str]) -> None:
    text = read_text(LOCAL_SCRIPT_REL, errors)
    if text is None:
        return

    before = len(errors)
    required = [
        "param(",
        "[switch]$SkipDesktopCopy",
        "Assert-CommandExists -Name \"node\"",
        "Assert-CommandExists -Name \"npm\"",
        "Assert-CommandExists -Name \"cargo\"",
        "npm --prefix frontend run build",
        "npm --prefix frontend run tauri build -- --bundles nsis",
        "frontend/src-tauri/target/release/bundle/nsis",
        "*-setup.exe",
        EXE_FILENAME,
        "Get-FileHash -LiteralPath $TargetPath -Algorithm SHA256",
        "$TargetPath.sha256",
        "[Environment]::GetFolderPath('Desktop')",
        "Copy-Item -LiteralPath $TargetPath -Destination $desktopTarget -Force",
        "$desktopHash -ne $hash",
    ]
    require_tokens(LOCAL_SCRIPT_REL, text, required, errors)

    if not re.search(r"(?m)^\s*if\s*\(\s*\$SkipDesktopCopy\s*\)", text):
        errors.append(f"{LOCAL_SCRIPT_REL}: must skip the desktop copy when -SkipDesktopCopy is set")
    if not re.search(r"(?m)^\s*else\s*\{", text):
        errors.append(f"{LOCAL_SCRIPT_REL}: desktop copy must run by default")
    if not re.search(r"Set-Content\s+-LiteralPath\s+\$ChecksumPath", text):
        errors.append(f"{LOCAL_SCRIPT_REL}: must write the SHA-256 checksum file")
    if len(errors) == before:
        print(f"[PASS] {LOCAL_SCRIPT_REL}: build, checksum and desktop-copy gates found")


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

    bundle = config.get("bundle")
    if not isinstance(bundle, dict):
        errors.append(f"{TAURI_CONFIG_REL}: bundle object is missing")
        return

    if bundle.get("active") is not True:
        errors.append(f"{TAURI_CONFIG_REL}: bundle.active must be true")

    targets = bundle.get("targets")
    if not isinstance(targets, list):
        errors.append(f"{TAURI_CONFIG_REL}: bundle.targets must be a list")
        return
    normalized = [str(target).lower() for target in targets]
    if "nsis" not in normalized:
        errors.append(f"{TAURI_CONFIG_REL}: bundle.targets must include 'nsis', found {targets}")
        return

    print(f"[PASS] {TAURI_CONFIG_REL}: bundle.targets includes nsis")


def validate_ios_parity(errors: list[str]) -> None:
    ios_text = read_text(IOS_WORKFLOW_REL, errors)
    if ios_text is not None:
        leaked = [
            token for token in (EXE_FILENAME, WINDOWS_MANIFEST_FILENAME)
            if token in ios_text
        ]
        if leaked:
            errors.append(
                f"{IOS_WORKFLOW_REL}: must not publish Windows assets: {', '.join(leaked)}"
            )
        if IOS_MANIFEST_REL not in ios_text:
            errors.append(f"{IOS_WORKFLOW_REL}: iOS update-manifest.json publishing must stay intact")
        if not any(
            error.startswith(IOS_WORKFLOW_REL) for error in errors
        ):
            print(f"[PASS] {IOS_WORKFLOW_REL}: iOS-only release assets are unchanged")

    validator_path = ROOT / IOS_VALIDATOR_REL
    if not validator_path.is_file():
        errors.append(f"{IOS_VALIDATOR_REL}: file is missing")
        return

    try:
        completed = subprocess.run(
            [sys.executable, str(validator_path)],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        errors.append(f"{IOS_VALIDATOR_REL}: could not run ({exc})")
        return

    if completed.returncode != 0:
        output = (completed.stdout or "").strip()
        stderr = (completed.stderr or "").strip()
        errors.append(
            f"{IOS_VALIDATOR_REL}: exited with code {completed.returncode}; "
            f"stdout={output!r}; stderr={stderr!r}"
        )
    else:
        print(f"[PASS] {IOS_VALIDATOR_REL}: iOS CI validation passed (100%)")


def main() -> int:
    errors: list[str] = []

    print("Validating M6 Windows desktop CI prerequisites and release publishing...")
    validate_workflow(errors)
    validate_manifest_step(errors)
    validate_artifact_and_release_steps(errors)
    validate_ios_manifest_isolation(errors)
    validate_local_script(errors)
    validate_tauri_config(errors)
    validate_ios_parity(errors)

    print("-" * 64)
    if errors:
        print("[FAIL] Windows CI validation failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    print("[PASS] Windows CI validation passed")
    print(f"  - workflow: {WINDOWS_WORKFLOW_REL}")
    print(f"  - local build: {LOCAL_SCRIPT_REL}")
    print(f"  - Tauri config: {TAURI_CONFIG_REL}")
    print(f"  - iOS parity: {IOS_VALIDATOR_REL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
