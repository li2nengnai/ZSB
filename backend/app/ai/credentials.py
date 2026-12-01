import os
import re

from app.security import AppError

SERVICE = "zsb_studio"
REFERENCE = re.compile(r"(?:env:[A-Za-z_][A-Za-z0-9_]*|keyring:[A-Za-z0-9_.-]+)")


def validate_reference(reference: str) -> None:
    if reference and not REFERENCE.fullmatch(reference):
        raise AppError(400, "ERR_AI_CREDENTIAL_REF", "凭据引用须使用 env:VAR_NAME 或 keyring:KEY_NAME")


def resolve(reference: str) -> str:
    return next(iter(resolve_keys(reference)), "")


def resolve_keys(reference: str) -> list[str]:
    if not reference:
        return []
    kind, name = reference.split(":", 1)
    value = os.environ.get(name, "") if kind == "env" else _keyring("get_password", name) or ""
    return list(dict.fromkeys(key for part in re.split(r"[,\r\n]+", value) if (key := part.strip())))


def store(provider_id: int, name: str, api_key: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "channel"
    key = f"provider_{slug}_{provider_id}"
    _keyring("set_password", key, api_key)
    return f"keyring:{key}"


def _keyring(method: str, *args: str):
    try:
        import keyring

        return getattr(keyring, method)(SERVICE, *args)
    except Exception:
        raise AppError(400, "ERR_KEYRING_UNAVAILABLE", "系统凭据库不可用，请使用 env: 凭据引用") from None
