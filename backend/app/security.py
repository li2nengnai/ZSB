from ipaddress import ip_address, ip_network
from urllib.parse import urlparse
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.config import settings

WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
SYNC_PREFIX = "/api/v1/sync"
SYNC_PEER_PATHS = {f"{SYNC_PREFIX}/{path}" for path in ("pair/claim", "ping", "changes", "push")}
SYNC_LOCAL_PATHS = {f"{SYNC_PREFIX}/{path}" for path in ("status", "pair/start", "pair/stop")}
RFC1918 = tuple(ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))

CSP_HEADER = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'"
)


class AppError(Exception):
    def __init__(self, status_code: int, code: str, detail: str) -> None:
        self.status_code = status_code
        self.code = code
        self.detail = detail
        super().__init__(detail)


def _apply_security_headers(response):
    response.headers.setdefault("Content-Security-Policy", CSP_HEADER)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    return response


def _address(host: str):
    try:
        return ip_address(host)
    except ValueError:
        return None


def is_lan_ipv4(host: str) -> bool:
    address = _address(host)
    return address is not None and address.is_private and any(address in net for net in RFC1918)


def _loopback(host: str) -> bool:
    address = _address(host)
    return address is not None and address.is_loopback


def _host_port(authority: str, scheme: str) -> tuple[str, int] | None:
    try:
        parsed = urlparse(f"//{authority}")
        if parsed.netloc == authority and parsed.hostname and parsed.username is None:
            port = parsed.port
            return parsed.hostname, port if port is not None else (443 if scheme == "https" else 80)
    except ValueError:
        pass
    return None


def _allowed_source(source: str, request: Request, peer: bool, *, referer: bool = False) -> bool:
    if not referer and source.rstrip("/") in settings.allowed_origins:
        return True
    try:
        parsed = urlparse(source)
    except ValueError:
        return False
    if referer and f"{parsed.scheme}://{parsed.netloc}" in settings.allowed_origins:
        return True
    if not peer or parsed.scheme != request.url.scheme:
        return False
    if not referer and (parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        return False
    host = _host_port(request.headers["host"], parsed.scheme)
    return host is not None and is_lan_ipv4(host[0]) and host == _host_port(parsed.netloc, parsed.scheme)


class LocalSecurityMiddleware(BaseHTTPMiddleware):
    """单机回环安全边界：Host 白名单、写请求同源 Origin/Referer 校验、严格 CSP"""

    async def dispatch(self, request: Request, call_next):
        authority = request.headers.get("host", "")
        path = request.scope["path"]
        peer = path in SYNC_PEER_PATHS
        client = request.client.host if request.client else ""
        host_header = authority.split(":")[0].lower()
        if peer:
            host = _host_port(authority, request.url.scheme)
            host_header = host[0] if host else authority
            host_ok = host is not None and (
                host_header in ("localhost", "testserver") or _loopback(host_header) or is_lan_ipv4(host_header)
            )
            host_ok = host_ok and (
                client in ("", "testclient") or _loopback(client) or is_lan_ipv4(client)
            )
        else:
            local_client = client == "testclient" or _loopback(client)
            allowed_host = host_header in settings.allowed_hosts or host_header == "testserver"
            if path in SYNC_LOCAL_PATHS or path.startswith(f"{SYNC_PREFIX}/devices/"):
                host = _host_port(authority, request.url.scheme)
                host_ok = allowed_host and local_client and host is not None and (
                    host[0] in ("localhost", "testserver") or _loopback(host[0])
                )
            else:
                # A LAN client can send a loopback Host header when the server listens on all interfaces.
                host_ok = (allowed_host or not host_header) and (local_client or not client)
        if not host_ok:
            return _apply_security_headers(
                JSONResponse(
                    status_code=403,
                    content={"code": "ERR_INVALID_HOST", "detail": f"禁止访问的主机头: {host_header}"},
                )
            )

        if peer or request.method in WRITE_METHODS:
            origin = request.headers.get("origin")
            referer = request.headers.get("referer")
            if origin:
                if not _allowed_source(origin, request, peer):
                    return _apply_security_headers(
                        JSONResponse(
                            status_code=403,
                            content={"code": "ERR_INVALID_ORIGIN", "detail": "拒绝跨源写请求"},
                        )
                    )
            elif referer and request.method in WRITE_METHODS:
                if not _allowed_source(referer, request, peer, referer=True):
                    return _apply_security_headers(
                        JSONResponse(
                            status_code=403,
                            content={"code": "ERR_INVALID_REFERER", "detail": "拒绝非法来源写请求"},
                        )
                    )

        response = await call_next(request)
        return _apply_security_headers(response)
