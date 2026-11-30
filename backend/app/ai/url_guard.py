from ipaddress import ip_address

import httpx

from app.config import settings
from app.security import AppError


def validate_base_url(base_url: str) -> tuple[httpx.URL, bool]:
    try:
        url = httpx.URL(base_url)
    except httpx.InvalidURL:
        raise _not_allowed() from None
    if not url.host or url.userinfo or url.query or url.fragment:
        raise _not_allowed()

    host = url.raw_host.decode("ascii")
    if host in ("127.0.0.1", "localhost") and url.scheme == "http":
        return url, False
    if url.scheme != "https" or host not in settings.ai_allowed_remote_hosts:
        raise _not_allowed()
    try:
        address = ip_address(host)
    except ValueError:
        return url, True
    if not address.is_global or address.is_multicast:
        raise _not_allowed()
    return url, True


def _not_allowed() -> AppError:
    return AppError(403, "ERR_AI_HOST_NOT_ALLOWED", "AI 渠道须使用本地 HTTP 或白名单内的 HTTPS 主机")
