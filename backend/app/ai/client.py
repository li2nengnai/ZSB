from base64 import b64encode
from dataclasses import dataclass
from io import BytesIO
import json
import re
from time import perf_counter

from fastapi import Request
import httpx
from PIL import Image

from app.ai.credentials import resolve
from app.ai.url_guard import validate_base_url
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


async def get_client(request: Request):
    transport = getattr(request.app.state, "ai_transport", None)
    async with httpx.AsyncClient(
        transport=transport, timeout=settings.ai_request_timeout_sec, follow_redirects=False, trust_env=False,
    ) as client:
        yield client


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
    def __init__(self, client: httpx.AsyncClient, provider: AiProvider, base: httpx.URL):
        self.client = client
        self.ollama = provider.provider_type == "ollama"
        path = base.path.rstrip("/")
        if self.ollama and not path.endswith("/api"):
            path += "/api"
        elif not self.ollama and not path:
            path = "/v1"
        self.base = base.copy_with(path=path)
        self.key = resolve(provider.credential_ref)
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
        if self.key and self.key in json.dumps(data, ensure_ascii=False):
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
    connection = ProviderClient(client, provider, base)
    response = AiProviderTestOut(provider_id=provider.id, ok=False)
    try:
        response.available_models = await connection.models()
        response.ok = True
        response.detail = "已连接 AI 渠道"
    except (httpx.HTTPError, InvalidProviderResponse):
        response.detail = "无法读取 AI 渠道模型列表"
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
