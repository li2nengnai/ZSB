import asyncio
import json
import socket

import httpx
import pytest

from app.ai import router_engine
from app.ai.client import _AiTransport
from app.ai.credentials import resolve_keys
from app.config import settings
from conftest import result
from test_m2_ai_security_and_routing import AI, completion, provider, routes, set_transport


def grade(client):
    return client.post(f"{AI}/grade-english", json={
        "prompt_text": "Write a book review", "essay_text": "My review", "max_score": 20,
    })


def test_pool_rotates_keys_and_restores_primary_after_cooldown(client, monkeypatch):
    first, second = "fixture-pool-key-one", "fixture-pool-key-two"
    monkeypatch.setenv("ZSB_POOL_TEST_KEYS", f" {first},\n{second}\r\n{first},")
    assert resolve_keys("env:ZSB_POOL_TEST_KEYS") == [first, second]
    primary = provider(client, "Primary", "https://api.pool-provider.net", models_json=["pool-model"],
                       credential_ref="env:ZSB_POOL_TEST_KEYS")
    routes(client, ("grade_english",), primary["id"])
    clock = [100.0]
    monkeypatch.setattr(router_engine, "perf_counter", lambda: clock[0])
    monkeypatch.setattr(settings, "ai_pool_cooldown_sec", 5)
    statuses = iter((429, 200, 200, 200))
    used = []

    def dispatch(request):
        used.append(request.headers["Authorization"])
        status = next(statuses)
        if status == 429:
            return httpx.Response(status, json={"error": first})
        return completion(request, {"estimated_score": 12, "max_score": 20, "feedback_md": "Good"})

    set_transport(client, dispatch)
    assert result(grade(client))["meta"]["used_fallback"] is True
    assert result(grade(client))["meta"]["used_fallback"] is True
    clock[0] += 5
    response = grade(client)
    assert result(response)["meta"]["used_fallback"] is False
    assert used == [f"Bearer {key}" for key in (first, second, second, first)]
    assert first not in response.text and second not in response.text


def test_pool_prioritizes_explicit_routes_and_retries_without_json_mode(client):
    preferred = provider(client, "Other with priority", "https://one.pool-provider.net",
                         priority=1, models_json=["other"])
    provider(client, "Other with lower priority", "https://two.pool-provider.net", priority=2, models_json=["other"])
    provider(client, "Disabled", "https://off.pool-provider.net", priority=1, enabled=False, models_json=["off"])
    primary = provider(client, "Primary", "https://prime.pool-provider.net", priority=40, models_json=["primary"])
    fallback = provider(client, "Fallback", "https://backup.pool-provider.net", priority=50, models_json=["fallback"])
    routes(client, ("grade_english",), primary["id"], fallback["id"])
    used = []

    def dispatch(request):
        model = json.loads(request.content)["model"]
        use_json = "response_format" in json.loads(request.content)
        used.append((request.url.host, use_json))
        if model == "primary":
            return httpx.Response(502)
        if model == "fallback":
            raise httpx.ReadTimeout("fixture", request=request)
        if use_json:
            return httpx.Response(422)
        return completion(request, {"estimated_score": 10, "max_score": 20, "feedback_md": "OK"})

    set_transport(client, dispatch)
    assert result(grade(client))["meta"]["provider_name"] == preferred["name"]
    assert used == [
        ("prime.pool-provider.net", True), ("backup.pool-provider.net", True),
        ("one.pool-provider.net", True), ("one.pool-provider.net", False),
    ]


def test_pool_probes_earliest_slot_when_all_are_cooling_and_redacts_errors(client, monkeypatch):
    first, second = "fixture-rare-secret-first", "fixture-rare-secret-second"
    monkeypatch.setenv("ZSB_POOL_TEST_KEYS", f"{first},{second}")
    primary = provider(client, "Primary", models_json=["model"], credential_ref="env:ZSB_POOL_TEST_KEYS")
    routes(client, ("grade_english",), primary["id"])
    clock = [100.0]
    monkeypatch.setattr(router_engine, "perf_counter", lambda: clock[0])
    used = []

    def dispatch(request):
        key = request.headers["Authorization"].removeprefix("Bearer ")
        used.append(key)
        clock[0] += 1
        if len(used) <= 2:
            return httpx.Response(429, json={"error": key})
        return completion(request, {"estimated_score": 12, "max_score": 20, "feedback_md": second})

    set_transport(client, dispatch)
    exhausted = grade(client)
    assert result(exhausted, 503)["code"] == "ERR_AI_OFFLINE_DEGRADED"
    response = grade(client)
    assert result(response, 502)["code"] == "ERR_AI_INVALID_RESPONSE"
    assert used == [first, second, first]
    assert all(key not in exhausted.text and key not in response.text for key in (first, second))


def test_public_https_toggle_and_explicit_hosts(client, monkeypatch):
    host = "provisioned.pool-provider.net"
    assert provider(client, "Custom", f"https://{host}")["is_remote"] is True
    monkeypatch.setattr(settings, "ai_allow_custom_https_hosts", False)
    assert result(client.post(f"{AI}/providers", json={"name": "Custom", "base_url": f"https://{host}"}), 403)[
        "code"] == "ERR_AI_HOST_NOT_ALLOWED"
    monkeypatch.setattr(settings, "ai_extra_allowed_hosts", f" {host}, private.internal, 10.1.2.3")
    assert provider(client, "Allowlisted", f"https://{host}")["is_remote"] is True
    for base in ("https://private.internal", "https://private.local", "https://10.1.2.3", "https://[::1]"):
        assert result(client.post(f"{AI}/providers", json={"name": base, "base_url": base}), 403)[
            "code"] == "ERR_AI_HOST_NOT_ALLOWED"


def test_transport_pins_public_dns_and_rejects_nonpublic_answers(monkeypatch):
    async def verify():
        answers = ["8.8.8.8"]
        opened = []

        async def resolve(host, port, *, type):
            assert (host, type) == ("api.pool-provider.net", socket.SOCK_STREAM)
            return [(socket.AF_INET, type, 0, "", (answer, 0)) for answer in answers]

        async def send(self, request):
            opened.append((request.url.host, request.headers["Host"], request.extensions["sni_hostname"]))
            return httpx.Response(200, content=b"ok")

        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
        monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
        async with httpx.AsyncClient(transport=_AiTransport()) as http:
            endpoint = "https://api.pool-provider.net/v1/models"
            assert (await http.get(endpoint)).content == b"ok"
            answers.append("10.1.2.3")
            with pytest.raises(httpx.ConnectError, match="未解析到公网地址"):
                await http.get(endpoint)
        assert opened == [("8.8.8.8", "api.pool-provider.net", "api.pool-provider.net")]

    asyncio.run(verify())
