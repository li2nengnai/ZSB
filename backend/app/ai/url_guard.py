from ipaddress import IPv6Address, ip_address
import re

import httpx

from app.config import settings
from app.security import AppError

LOCAL_HOSTS = {"127.0.0.1", "localhost"}
RESERVED_SUFFIXES = (".localhost", ".local", ".internal", ".test", ".invalid", ".example", ".onion", ".home.arpa")
DOCUMENTATION_HOSTS = {"example.com", "example.net", "example.org"}
HOST_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


def is_public_ip(host: str) -> bool:
    address = ip_address(host)
    if isinstance(address, IPv6Address) and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    return address.is_global and not address.is_multicast and not address.is_reserved


def validate_base_url(base_url: str) -> tuple[httpx.URL, bool]:
    try:
        url = httpx.URL(base_url)
    except httpx.InvalidURL:
        raise _not_allowed() from None
    if not url.host or url.userinfo or "@" in base_url.split("://", 1)[-1].split("/", 1)[0] \
            or "?" in base_url or "#" in base_url or any(c.isspace() or ord(c) < 32 for c in base_url):
        raise _not_allowed()

    host = url.raw_host.decode("ascii")
    if host in LOCAL_HOSTS and url.scheme == "http":
        return url, False
    if url.scheme != "https":
        raise _not_allowed()
    if host in LOCAL_HOSTS:
        return url, False

    canonical = host.removesuffix(".")
    allowed = {name.strip().lower().removesuffix(".") for name in
               (*settings.ai_allowed_remote_hosts, *settings.ai_extra_allowed_hosts.split(","))}
    if not settings.ai_allow_custom_https_hosts and canonical not in allowed:
        raise _not_allowed()
    try:
        public = is_public_ip(host)
    except ValueError:
        labels = canonical.split(".")
        public = (len(labels) > 1 and all(HOST_LABEL.fullmatch(part) for part in labels)
                  and not labels[-1].isdigit() and not canonical.endswith(RESERVED_SUFFIXES)
                  and (".".join(labels[-2:]) not in DOCUMENTATION_HOSTS or canonical in allowed))
    if not public:
        raise _not_allowed()
    return url, True


def _not_allowed() -> AppError:
    return AppError(403, "ERR_AI_HOST_NOT_ALLOWED", "AI 渠道须使用本地回环地址或允许的公网 HTTPS 主机")
