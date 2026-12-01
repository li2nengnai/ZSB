#!/usr/bin/env python3
"""Build the Web Bundle OTA release asset and its versioned manifest."""

import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile


BUNDLE = "ZSB-Studio-web-ota.zip"
MANIFEST = "ota-manifest.json"
SEMVER = re.compile(
    r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
)


def valid_version(version: str) -> bool:
    match = SEMVER.fullmatch(version)
    return len(version) <= 128 and match is not None and not any(
        part.isdigit() and len(part) > 1 and part.startswith("0")
        for part in (match[1] or "").split(".")
    )


def build_bundle(dist: Path, output: Path, version: str, tag: str, minimum: str, repo: str) -> None:
    if not valid_version(version) or not valid_version(minimum) or tag != f"v{version}":
        raise ValueError("Invalid OTA release version, tag or minimum native version")
    if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Expected --repo in owner/repository form")
    if output.resolve().is_relative_to(dist.resolve()):
        raise ValueError("OTA output directory must be outside the input dist directory")
    index = dist / "index.html"
    if not index.is_file() or index.stat().st_size == 0:
        raise ValueError(f"Expected a nonempty {index}")

    files = []
    total_bytes = 0
    for file in sorted(dist.rglob("*")):
        relative = file.relative_to(dist)
        if file.is_symlink() or any(
            ".." in part or part.endswith((".", " ")) or any(c in part for c in "\\:")
            or any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in part)
            for part in relative.parts
        ):
            raise ValueError(f"Unsupported OTA asset path: {relative}")
        if file.is_file():
            files.append((file, relative.as_posix()))
            total_bytes += file.stat().st_size
    if len(files) > 500 or total_bytes > 80 * 1024 * 1024:
        raise ValueError("OTA assets exceed the 500-file or 80 MiB extraction limit")

    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as directory:
        bundle_path = Path(directory) / BUNDLE
        with ZipFile(bundle_path, "w", compression=ZIP_DEFLATED) as archive:
            for file, relative in files:
                archive.write(file, relative)
        size = bundle_path.stat().st_size
        if size > 60 * 1024 * 1024:
            raise ValueError("OTA bundle exceeds the 60 MiB download limit")
        with bundle_path.open("rb") as bundle:
            digest = hashlib.file_digest(bundle, "sha256").hexdigest()
        manifest = {
            "schema_version": 1,
            "version": version,
            "tag": tag,
            "min_native_version": minimum,
            "bundle_filename": BUNDLE,
            "bundle_sha256": digest,
            "bundle_size_bytes": size,
            "download_url": f"https://github.com/{repo}/releases/download/{quote(tag, safe='')}/{BUNDLE}",
            "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        manifest_path = Path(directory) / MANIFEST
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        bundle_path.replace(output / BUNDLE)
        manifest_path.replace(output / MANIFEST)
    print(f"Built {output / BUNDLE} ({size} bytes) and {output / MANIFEST}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--min-native-version", default="0.8.0")
    parser.add_argument("--repo", required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        build_bundle(args.dist, args.out_dir, args.version, args.tag, args.min_native_version, args.repo)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
