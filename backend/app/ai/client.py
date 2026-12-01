import asyncio
from base64 import b64encode
from dataclasses import dataclass
from io import BytesIO
import json
import re
import socket
from time import perf_counter

from fastapi import Request
import httpx
from PIL import Image

from app.ai.credentials import resolve_keys
from app.ai.url_guard import is_public_ip, validate_base_url
from app.config import settings
from app.models import AiProvider
from app.schemas.ai import AiProviderTestOut
from app.security import AppError


class InvalidProviderResponse(ValueError):
    pass


def _reject_constant(value: str):
    raise InvalidProviderResponse(f"JSON 数字格式无效：{value}")


@dataclass(frozen=True)
class InputImage:
    mime: str
    data: bytes


class AiHttpClient(httpx.AsyncClient):
    def __init__(self, *, cooldowns: dict[tuple[int, int], float], **kwargs):
        super().__init__(**kwargs)
        self.cooldowns = cooldowns


async def get_client(request: Request):
    transport = getattr(request.app.state, "ai_transport", None)
    if not hasattr(request.app.state, "ai_pool_cooldowns"):
        request.app.state.ai_pool_cooldowns = {}
    async with AiHttpClient(
        cooldowns=request.app.state.ai_pool_cooldowns,
        transport=transport if transport is not None else _AiTransport(),
        timeout=settings.ai_request_timeout_sec, follow_redirects=False, trust_env=False,
    ) as client:
        yield client


class _AiTransport(httpx.AsyncBaseTransport):
    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        if host in ("localhost", "127.0.0.1"):
            addresses = ["127.0.0.1"]
        else:
            try:
                resolved = await asyncio.wait_for(
                    asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM),
                    timeout=settings.ai_request_timeout_sec,
                )
            except (OSError, TimeoutError):
                raise httpx.ConnectError("无法解析 AI 主机", request=request) from None
            addresses = list(dict.fromkeys(entry[4][0] for entry in resolved))
            if not addresses or not all(is_public_ip(address) for address in addresses):
                raise httpx.ConnectError("AI 主机未解析到公网地址", request=request)
        # Connect to the validated address while retaining the original HTTP Host and TLS name.
        async with httpx.AsyncHTTPTransport(trust_env=False) as transport:
            for address in addresses:
                pinned = httpx.Request(
                    request.method, request.url.copy_with(host=address), headers=request.headers,
                    stream=request.stream, extensions=request.extensions | {"sni_hostname": host},
                )
                try:
                    response = await transport.handle_async_request(pinned)
                except (httpx.ConnectError, httpx.ConnectTimeout):
                    continue
                await response.aread()
                return response
        raise httpx.ConnectError("无法连接 AI 主机", request=request)


def _object(content: str) -> dict:
    text = content.strip()
    fence = re.fullmatch(r"\x60\x60\x60(?:json)?\s*(.*?)\s*\x60\x60\x60", text, re.IGNORECASE | re.DOTALL)
    if fence:
        text = fence[1]
    try:
        try:
            value = json.loads(text, parse_constant=_reject_constant)
        except json.JSONDecodeError:
            repaired = re.sub(r'"(?:\\.|[^"\\])*"|(,)(?=\s*[}\]])',
                              lambda match: "" if match[1] else match[0], text)
            value = json.loads(repaired, parse_constant=_reject_constant)
    except (ValueError, RecursionError):
        raise InvalidProviderResponse("模型未返回合法 JSON 对象") from None
    if not isinstance(value, dict):
        raise InvalidProviderResponse("模型未返回 JSON 对象")
    return value


class ProviderClient:
    def __init__(self, client: httpx.AsyncClient, provider: AiProvider, base: httpx.URL,
                 key: str, known_keys: list[str]):
        self.client = client
        self.ollama = provider.provider_type == "ollama"
        path = base.path.rstrip("/")
        if self.ollama and not path.endswith("/api"):
            path += "/api"
        elif not self.ollama and not path:
            path = "/v1"
        self.base = base.copy_with(path=path)
        self.key = key
        self.known_keys = known_keys
        self.headers = {"Authorization": f"Bearer {self.key}"} if self.key else {}

    async def _request(self, method: str, path: str, **kwargs):
        if self.key and not (self.key.isascii() and self.key.isprintable()):
            raise InvalidProviderResponse("AI 凭据格式无效")
        response = await self.client.request(method, self.base.copy_with(path=f"{self.base.path}/{path}"),
                                             headers=self.headers, follow_redirects=False, **kwargs)
        response.raise_for_status()
        try:
            data = response.json(parse_constant=_reject_constant)
        except (ValueError, RecursionError):
            raise InvalidProviderResponse("AI 渠道响应必须为 JSON") from None
        self._check_response(data)
        return data

    def _check_response(self, data) -> None:
        text = json.dumps(data, ensure_ascii=False)
        if any(key and json.dumps(key, ensure_ascii=False)[1:-1] in text for key in self.known_keys):
            raise InvalidProviderResponse("AI 渠道响应包含凭据")

    async def models(self) -> list[str]:
        result = await self._request("GET", "tags" if self.ollama else "models")
        try:
            values = result["models" if self.ollama else "data"]
            models = [(item.get("name") or item["model"]) if self.ollama else item["id"] for item in values]
            if not isinstance(values, list) or not all(isinstance(model, str) for model in models):
                raise TypeError
            return models
        except (AttributeError, KeyError, TypeError):
            raise InvalidProviderResponse("AI 渠道模型列表格式无效") from None

    async def chat(self, model: str, prompt: str, images: tuple[InputImage, ...] = (),
                   *, json_mode: bool = True) -> dict:
        message = {"role": "user", "content": prompt}
        payload = {"model": model, "messages": [message], "stream": False}
        if self.ollama:
            if images:
                message["images"] = [b64encode(img.data).decode("ascii") for img in images]
            if json_mode:
                payload["format"] = "json"
        else:
            if images:
                message["content"] = [{"type": "text", "text": prompt}] + [
                    {"type": "image_url", "image_url": {
                        "url": f"data:{img.mime};base64,{b64encode(img.data).decode('ascii')}",
                    }}
                    for img in images
                ]
            if json_mode:
                payload["response_format"] = {"type": "json_object"}
        result = await self._request("POST", "chat" if self.ollama else "chat/completions", json=payload)
        try:
            content = result["message"]["content"] if self.ollama else result["choices"][0]["message"]["content"]
            if not isinstance(content, str):
                raise TypeError
        except (IndexError, KeyError, TypeError):
            raise InvalidProviderResponse("AI 渠道缺少消息正文") from None
        data = _object(content)
        self._check_response(data)
        return data


async def probe(client: httpx.AsyncClient, provider: AiProvider) -> AiProviderTestOut:
    start = perf_counter()
    base, _ = validate_base_url(provider.base_url)
    keys = resolve_keys(provider.credential_ref)
    response = AiProviderTestOut(provider_id=provider.id, ok=False)
    response.detail = "无法读取 AI 渠道模型列表"
    for key in keys or [""]:
        connection = ProviderClient(client, provider, base, key, keys)
        try:
            response.available_models = await connection.models()
        except (httpx.HTTPError, InvalidProviderResponse):
            continue
        response.ok = True
        response.detail = "已连接 AI 渠道"
        break
    response.latency_ms = round((perf_counter() - start) * 1000)
    models = provider.models_json or response.available_models
    if response.ok and models:
        model = models[0]
        try:
            result = await connection.chat(model, '返回 JSON 对象 {"ok":true}。')
            response.json_mode_supported = result.get("ok") is True
        except (httpx.HTTPError, InvalidProviderResponse):
            pass
        buffer = BytesIO()
        Image.new("RGB", (64, 64), "blue").save(buffer, format="PNG")
        try:
            result = await connection.chat(
                model, '读取图片的主要颜色，只返回 JSON 对象，color 给出英文颜色名称。',
                (InputImage("image/png", buffer.getvalue()),), json_mode=response.json_mode_supported,
            )
            response.vision_supported = str(result.get("color", "")).lower() == "blue"
        except (httpx.HTTPError, InvalidProviderResponse):
            pass
    return response
