#!/usr/bin/env python3
"""Validate the M7 AI pool one-click presets and the sanitized backend env sample.

Checks:
  * ``frontend/src/lib/aiPoolPresets.ts`` exports the contract types
    (``AiPoolPresetKind`` / ``AiPoolPreset`` / ``AI_POOL_PRESETS`` /
    ``getAiPoolPresetById``) and contains the seven expected presets.
  * Every preset id is unique, every base URL uses a legal protocol/host
    combination, and the preset metadata matches the locked M7 contract.
  * ``backend/.env.example`` documents the AI pool environment variables with
    placeholders only.
  * Neither file contains a real-looking API key or token pattern.

This validator intentionally uses only the Python standard library.
"""

from __future__ import annotations

import re
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
PRESETS_REL = "frontend/src/lib/aiPoolPresets.ts"
ENV_EXAMPLE_REL = "backend/.env.example"

PRESET_KINDS = (
    "local_proxy",
    "workbuddy",
    "buddypool",
    "openai_compat",
    "gemini",
    "ollama",
)
PROTOCOLS = ("openai_compat", "gemini", "ollama")

PRESET_FIELDS = (
    "id",
    "label",
    "preset",
    "protocol",
    "base_url",
    "default_models",
    "requires_key",
    "supports_vision",
    "description",
    "placeholder_key",
)

# id, preset kind, protocol, base_url, requires_key
EXPECTED_PRESETS = (
    ("local-cliproxy", "local_proxy", "openai_compat", "http://127.0.0.1:8317/v1", True),
    ("local-oneapi", "local_proxy", "openai_compat", "http://127.0.0.1:3000/v1", True),
    ("workbuddy", "workbuddy", "openai_compat", "https://api.workbuddy.cn/v1", True),
    ("buddypool", "buddypool", "openai_compat", "https://api.buddypool.ai/v1", True),
    ("openai-compat", "openai_compat", "openai_compat", "https://api.openai.com/v1", True),
    ("gemini", "gemini", "gemini", "https://generativelanguage.googleapis.com/v1beta", True),
    ("ollama", "ollama", "ollama", "http://127.0.0.1:11434", False),
)

SECRET_PATTERNS = (
    ("OpenAI-style sk- key", re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9]{20,}(?![A-Za-z0-9])")),
    (
        "OpenAI project key",
        re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])"),
    ),
    ("Google API key", re.compile(r"AIza[A-Za-z0-9_-]{20,}")),
    ("Anthropic key", re.compile(r"sk-ant-[A-Za-z0-9_-]{20,}")),
    ("GitHub token", re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}")),
    ("AWS access key", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    (
        "JWT",
        re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"),
    ),
)

ENV_REQUIRED_TOKENS = (
    "ZSB_AI_EXTRA_ALLOWED_HOSTS",
    "ZSB_AI_ALLOW_CUSTOM_HTTPS_HOSTS",
    "ZSB_AI_POOL_COOLDOWN_SEC",
    "ZSB_POOL_KEYS",
    "ZSB_POOL_KEYS=sk-your-key-1,sk-your-key-2",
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


def _scan_balanced(text: str, start: int, open_ch: str, close_ch: str) -> int:
    """Return the index just past the matching close char, or -1.

    Handles double/single/backtick strings plus line and block comments, which
    is enough for the small TypeScript subset used by aiPoolPresets.ts.
    """
    depth = 0
    index = 0 if start == 0 else start
    quote = ""
    i = index
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
            i += 1
            continue
        if ch in ('"', "'", "`"):
            quote = ch
            i += 1
            continue
        if ch == "/" and i + 1 < len(text):
            nxt = text[i + 1]
            if nxt == "/":
                newline = text.find("\n", i + 2)
                i = len(text) if newline < 0 else newline + 1
                continue
            if nxt == "*":
                end = text.find("*/", i + 2)
                i = len(text) if end < 0 else end + 2
                continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return -1


def _split_top_level_objects(array_body: str) -> list[str]:
    objects: list[str] = []
    i = 0
    while i < len(array_body):
        ch = array_body[i]
        if ch == "{":
            end = _scan_balanced(array_body, i, "{", "}")
            if end < 0:
                raise ValueError("unbalanced object literal")
            objects.append(array_body[i:end])
            i = end
            continue
        if ch in ('"', "'", "`"):
            quote = ch
            i += 1
            while i < len(array_body):
                if array_body[i] == "\\":
                    i += 2
                    continue
                if array_body[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        i += 1
    return objects


def _extract_string(obj: str, field: str) -> str | None:
    match = re.search(
        rf'\b{re.escape(field)}\s*:\s*"((?:[^"\\]|\\.)*)"',
        obj,
    )
    if match is None:
        return None
    return bytes(match.group(1), "utf-8").decode("unicode_escape") if "\\" in match.group(1) else match.group(1)


def _extract_bool(obj: str, field: str) -> bool | None:
    match = re.search(rf"\b{re.escape(field)}\s*:\s*(true|false)\b", obj)
    if match is None:
        return None
    return match.group(1) == "true"


def _extract_string_array(obj: str, field: str) -> list[str] | None:
    match = re.search(rf"\b{re.escape(field)}\s*:\s*\[", obj)
    if match is None:
        return None
    start = match.end() - 1
    end = _scan_balanced(obj, start, "[", "]")
    if end < 0:
        return None
    return re.findall(r'"((?:[^"\\]|\\.)*)"', obj[start:end])


def validate_url(url: str, label: str, errors: list[str]) -> None:
    try:
        parts = urlsplit(url)
    except ValueError as exc:
        errors.append(f"{label}: cannot parse base_url {url!r} ({exc})")
        return
    if parts.scheme not in ("http", "https"):
        errors.append(f"{label}: base_url must start with http:// or https://, got {url!r}")
        return
    if not parts.hostname:
        errors.append(f"{label}: base_url is missing a host: {url!r}")
        return
    if parts.username or parts.password:
        errors.append(f"{label}: base_url must not contain userinfo: {url!r}")
    if parts.query or parts.fragment:
        errors.append(f"{label}: base_url must not contain query/fragment: {url!r}")
    if any(ch.isspace() or ord(ch) < 0x20 for ch in url):
        errors.append(f"{label}: base_url contains whitespace/control characters: {url!r}")
    if parts.scheme == "http" and parts.hostname not in ("127.0.0.1", "localhost"):
        errors.append(
            f"{label}: plain http:// is only allowed for 127.0.0.1/localhost, got {url!r}"
        )
    if parts.scheme == "https" and parts.hostname in ("127.0.0.1", "localhost"):
        errors.append(f"{label}: https:// must use a public host, got {url!r}")


def validate_exports(text: str, errors: list[str]) -> None:
    required_patterns = (
        (r"export\s+type\s+AiPoolPresetKind\s*=", "AiPoolPresetKind type export"),
        (r"export\s+interface\s+AiPoolPreset\s*\{", "AiPoolPreset interface export"),
        (
            r"export\s+const\s+AI_POOL_PRESETS\s*:\s*readonly\s+AiPoolPreset\[\]\s*=",
            "AI_POOL_PRESETS readonly export",
        ),
        (
            r"export\s+function\s+getAiPoolPresetById\s*\(\s*id\s*:\s*string\s*\)"
            r"\s*:\s*AiPoolPreset\s*\|\s*undefined",
            "getAiPoolPresetById signature",
        ),
    )
    for pattern, description in required_patterns:
        if not re.search(pattern, text):
            errors.append(f"{PRESETS_REL}: missing {description}")

    kind_match = re.search(r"export\s+type\s+AiPoolPresetKind\s*=([\s\S]*?);", text)
    if kind_match:
        kinds = set(re.findall(r'"([a-z_]+)"', kind_match.group(1)))
        if kinds != set(PRESET_KINDS):
            errors.append(
                f"{PRESETS_REL}: AiPoolPresetKind must be exactly "
                f"{sorted(PRESET_KINDS)}, got {sorted(kinds)}"
            )

    interface_match = re.search(r"export\s+interface\s+AiPoolPreset\s*\{", text)
    if interface_match:
        end = _scan_balanced(text, interface_match.end() - 1, "{", "}")
        if end < 0:
            errors.append(f"{PRESETS_REL}: AiPoolPreset interface is not balanced")
        else:
            body = text[interface_match.end() : end - 1]
            missing_fields = [
                field for field in PRESET_FIELDS if not re.search(rf"\b{field}\s*:", body)
            ]
            if missing_fields:
                errors.append(
                    f"{PRESETS_REL}: AiPoolPreset interface is missing field(s): "
                    f"{', '.join(missing_fields)}"
                )
            for protocol in PROTOCOLS:
                if f'"{protocol}"' not in body:
                    errors.append(
                        f"{PRESETS_REL}: AiPoolPreset.protocol must include {protocol!r}"
                    )


def validate_presets(text: str, errors: list[str]) -> None:
    match = re.search(
        r"export\s+const\s+AI_POOL_PRESETS\s*:\s*readonly\s+AiPoolPreset\[\]\s*=\s*\[",
        text,
    )
    if match is None:
        return  # validate_exports already reported the missing export

    start = match.end() - 1
    end = _scan_balanced(text, start, "[", "]")
    if end < 0:
        errors.append(f"{PRESETS_REL}: AI_POOL_PRESETS array is not balanced")
        return

    try:
        objects = _split_top_level_objects(text[start + 1 : end - 1])
    except ValueError as exc:
        errors.append(f"{PRESETS_REL}: {exc}")
        return

    if len(objects) != len(EXPECTED_PRESETS):
        errors.append(
            f"{PRESETS_REL}: expected {len(EXPECTED_PRESETS)} presets, found {len(objects)}"
        )

    parsed: list[dict[str, object]] = []
    for index, obj in enumerate(objects, start=1):
        label = f"{PRESETS_REL}: preset #{index}"
        missing = []
        for field in PRESET_FIELDS:
            if field in ("default_models",):
                value = _extract_string_array(obj, field)
            elif field in ("requires_key", "supports_vision"):
                value = _extract_bool(obj, field)
            else:
                value = _extract_string(obj, field)
            if value is None:
                missing.append(field)
        if missing:
            errors.append(f"{label}: missing or invalid field(s): {', '.join(missing)}")
            continue

        preset_id = str(_extract_string(obj, "id"))
        preset_kind = str(_extract_string(obj, "preset"))
        protocol = str(_extract_string(obj, "protocol"))
        base_url = str(_extract_string(obj, "base_url"))
        requires_key = _extract_bool(obj, "requires_key")
        placeholder = str(_extract_string(obj, "placeholder_key") or "")
        models = _extract_string_array(obj, "default_models") or []

        label = f"{PRESETS_REL}: preset {preset_id!r}"
        if preset_kind not in PRESET_KINDS:
            errors.append(f"{label}: unknown preset kind {preset_kind!r}")
        if protocol not in PROTOCOLS:
            errors.append(f"{label}: unknown protocol {protocol!r}")
        if not models:
            errors.append(f"{label}: default_models must not be empty")
        if not placeholder:
            if requires_key:
                errors.append(f"{label}: placeholder_key is required when requires_key=true")
        elif placeholder != "sk-***":
            errors.append(f"{label}: placeholder_key must be 'sk-***', got {placeholder!r}")

        validate_url(base_url, label, errors)
        parsed.append(
            {
                "id": preset_id,
                "preset": preset_kind,
                "protocol": protocol,
                "base_url": base_url,
                "requires_key": requires_key,
            }
        )

    ids = [str(item["id"]) for item in parsed]
    duplicates = [preset_id for preset_id, count in Counter(ids).items() if count > 1]
    if duplicates:
        errors.append(f"{PRESETS_REL}: duplicate preset id(s): {', '.join(sorted(duplicates))}")

    expected_ids = [item[0] for item in EXPECTED_PRESETS]
    if ids != expected_ids:
        missing = [preset_id for preset_id in expected_ids if preset_id not in ids]
        extra = [preset_id for preset_id in ids if preset_id not in expected_ids]
        detail = []
        if missing:
            detail.append(f"missing={missing}")
        if extra:
            detail.append(f"unexpected={extra}")
        if not missing and not extra:
            detail.append(f"order must be {expected_ids}")
        errors.append(f"{PRESETS_REL}: preset id list mismatch ({'; '.join(detail)})")

    expected_by_id = {item[0]: item for item in EXPECTED_PRESETS}
    for item in parsed:
        preset_id = str(item["id"])
        expected = expected_by_id.get(preset_id)
        if expected is None:
            continue
        _, kind, protocol, base_url, requires_key = expected
        if item["preset"] != kind:
            errors.append(
                f"{PRESETS_REL}: preset {preset_id!r} must use kind {kind!r}, "
                f"got {item['preset']!r}"
            )
        if item["protocol"] != protocol:
            errors.append(
                f"{PRESETS_REL}: preset {preset_id!r} must use protocol {protocol!r}, "
                f"got {item['protocol']!r}"
            )
        if item["base_url"] != base_url:
            errors.append(
                f"{PRESETS_REL}: preset {preset_id!r} must use base_url {base_url!r}, "
                f"got {item['base_url']!r}"
            )
        if item["requires_key"] is not requires_key:
            errors.append(
                f"{PRESETS_REL}: preset {preset_id!r} requires_key must be "
                f"{str(requires_key).lower()}"
            )

    if len(objects) == len(EXPECTED_PRESETS) and not any(
        error.startswith(f"{PRESETS_REL}: preset") for error in errors
    ):
        print(
            f"[PASS] {PRESETS_REL}: 7 presets with unique ids, legal URLs and "
            "matching protocol/kind metadata"
        )


def validate_env_example(text: str, errors: list[str]) -> None:
    before = len(errors)
    missing = [token for token in ENV_REQUIRED_TOKENS if token not in text]
    if missing:
        errors.append(
            f"{ENV_EXAMPLE_REL}: missing required variable/example text: "
            f"{', '.join(repr(token) for token in missing)}"
        )
    for token in ("逗号", "换行", "429"):
        if token not in text:
            errors.append(f"{ENV_EXAMPLE_REL}: usage comment should mention {token!r}")

    for line_number, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if stripped.startswith("#") or not stripped:
            continue
        match = re.match(r"ZSB_POOL_KEYS\s*=\s*(.*)$", stripped)
        if match:
            values = [value.strip() for value in match.group(1).split(",") if value.strip()]
            bad = [value for value in values if not value.startswith("sk-your-key")]
            if bad:
                errors.append(
                    f"{ENV_EXAMPLE_REL}:{line_number}: only placeholder keys belong in "
                    f"the example, got {bad!r}"
                )

    if len(errors) == before:
        print(
            f"[PASS] {ENV_EXAMPLE_REL}: AI pool whitelist/cooldown/multi-key "
            "variables documented with placeholders"
        )


def validate_no_secrets(rel_path: str, text: str, errors: list[str]) -> None:
    found: list[str] = []
    for label, pattern in SECRET_PATTERNS:
        for match in pattern.finditer(text):
            found.append(f"{label} at offset {match.start()}")
    if found:
        errors.append(f"{rel_path}: real-looking secret pattern(s) found: {', '.join(found)}")
    else:
        print(f"[PASS] {rel_path}: no hard-coded API key/token patterns")


def main() -> int:
    errors: list[str] = []

    print("Validating M7 AI pool presets and sanitized backend env sample...")
    presets_text = read_text(PRESETS_REL, errors)
    env_text = read_text(ENV_EXAMPLE_REL, errors)

    if presets_text is not None:
        validate_exports(presets_text, errors)
        validate_presets(presets_text, errors)
        validate_no_secrets(PRESETS_REL, presets_text, errors)
    if env_text is not None:
        validate_env_example(env_text, errors)
        validate_no_secrets(ENV_EXAMPLE_REL, env_text, errors)

    print("-" * 64)
    if errors:
        print("[FAIL] AI pool preset validation failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    print("[PASS] AI pool preset validation passed")
    print(f"  - presets: {PRESETS_REL}")
    print(f"  - env sample: {ENV_EXAMPLE_REL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
