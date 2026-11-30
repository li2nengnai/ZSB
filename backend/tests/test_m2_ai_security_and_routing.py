from io import BytesIO
import json
import sqlite3

import httpx
import keyring
from PIL import Image
import pytest

from app.config import settings
from conftest import API, add_question, result, subject_id, submit

AI = f"{API}/ai"
REMOTE = "https://api.openai.com/v1"
LOCAL = "http://127.0.0.1:11434"
UPLOADS = ("ocr_question", "ocr_annotations", "parse_doc")
TASKS = (*UPLOADS, "explain_wrong", "generate_variants", "grade_politics", "grade_english")
DRAFT = {"q_type": "single", "stem_md": "AI 文档测试题", "answer_json": {"correct": "A"},
         "options_json": {"A": "正确", "B": "错误"}}


def provider(client, name, base_url=REMOTE, **fields):
    return result(client.post(f"{AI}/providers", json={"name": name, "base_url": base_url, **fields}), 201)


def routes(client, tasks, primary, fallback=None, allow=False, model=None):
    return result(client.put(f"{AI}/routes", json={"routes": [
        {"task_type": task, "primary_provider_id": primary, "fallback_provider_id": fallback,
         "model_override": model, "allow_remote_upload": allow}
        for task in tasks
    ]}))


def image_bytes(format="PNG"):
    with BytesIO() as buffer:
        Image.new("RGB", (64, 64), "blue").save(buffer, format=format)
        return buffer.getvalue()


def upload(client, task, confirm=False):
    document = task == "parse_doc"
    file = ("study.txt", b"Study question", "text/plain") if document else ("page.png", image_bytes(), "image/png")
    return client.post(f"{AI}/{task.replace('_', '-')}", files={"file": file},
                       data={"confirm_remote_upload": str(confirm).lower()})


def set_transport(client, handler):
    client.app.state.ai_transport = httpx.MockTransport(handler)


@pytest.mark.parametrize("base_url", [
    "http://api.openai.com", "https://example.org", "https://10.0.0.1",
    "https://172.16.0.1", "https://192.168.0.1", "https://169.254.169.254",
])
def test_provider_url_policy(client, monkeypatch, base_url):
    invalid_host = httpx.URL(base_url).host
    if invalid_host[0].isdigit():
        monkeypatch.setattr(settings, "ai_allowed_remote_hosts", (*settings.ai_allowed_remote_hosts, invalid_host))
    assert result(client.post(f"{AI}/providers", json={"name": "bad", "base_url": base_url}), 403)[
        "code"] == "ERR_AI_HOST_NOT_ALLOWED"
    item = provider(client, "local", LOCAL, provider_type="ollama")
    assert item["is_remote"] is False
    assert result(client.put(f"{AI}/providers/{item['id']}", json={"base_url": base_url}), 403)[
        "code"] == "ERR_AI_HOST_NOT_ALLOWED"


def test_provider_credentials_are_only_references(open_app, monkeypatch):
    secrets = {}
    monkeypatch.setattr(keyring, "set_password", lambda service, name, value: secrets.__setitem__((service, name), value))
    monkeypatch.setattr(keyring, "get_password", lambda service, name: secrets.get((service, name)))
    with open_app() as (client, path):
        first, second = "test-only-credential-first", "test-only-credential-second"
        item = provider(client, "Special model", api_key=first)
        url = f"{AI}/providers/{item['id']}"
        key = item["credential_ref"].removeprefix("keyring:")
        assert item["has_credential"] is True and key.startswith("provider_")
        assert secrets[("zsb_studio", key)] == first
        assert "api_key" not in item and first not in json.dumps(item)
        updated = result(client.put(url, json={"api_key": second}))
        assert updated["credential_ref"] == item["credential_ref"]
        assert secrets[("zsb_studio", key)] == second
        listed = client.get(f"{AI}/providers")
        assert result(listed) == [updated]
        assert all(value not in listed.text for value in (first, second, "api_key"))
        with sqlite3.connect(path) as db:
            rows = db.execute("SELECT * FROM ai_providers").fetchall()
            assert all(value not in str(rows) for value in (first, second))
            assert rows[0].count(updated["credential_ref"]) == 1
        invalid = client.put(url, json={"api_key": "x" * 513})
        assert invalid.status_code == 422 and "x" * 513 not in invalid.text

        def models(request):
            assert request.headers["Authorization"] == f"Bearer {second}"
            return httpx.Response(200, json={"data": [{"id": second}]})

        set_transport(client, models)
        response = client.post(f"{url}/test")
        assert second not in response.text
        assert result(response)["ok"] is False
        routes(client, ("explain_wrong",), item["id"])
        assert client.delete(url).status_code == 204
        assert result(client.get(f"{AI}/providers")) == []
        assert all(route["primary_provider_id"] is None for route in result(client.get(f"{AI}/routes")))


def test_keyring_unavailable_rolls_back_provider(client, monkeypatch):
    def unavailable(service, name, value):
        raise RuntimeError("test credential service is unavailable")

    monkeypatch.setattr(keyring, "set_password", unavailable)
    response = client.post(f"{AI}/providers", json={"name": "test", "base_url": REMOTE, "api_key": "test-only-key"})
    assert result(response, 400)["code"] == "ERR_KEYRING_UNAVAILABLE"
    assert result(client.get(f"{AI}/providers")) == []


@pytest.mark.parametrize("task", UPLOADS)
def test_upload_auth_applies_to_remote_primary_and_fallback(client, task):
    remote = provider(client, "Remote", models_json=["remote-model"])["id"]
    local = provider(client, "Local", LOCAL, provider_type="ollama", models_json=["local-model"])["id"]
    seen = []

    def offline(request):
        seen.append(request.url.host)
        if request.url.host == "127.0.0.1":
            raise httpx.ConnectError("test offline", request=request)
        output = {
            "ocr_question": {"draft": DRAFT},
            "ocr_annotations": {"title": "书页", "raw_text_md": "原文"},
            "parse_doc": {"questions_preview": []},
        }
        return completion(request, output[task])

    set_transport(client, offline)
    defaults = result(client.get(f"{AI}/routes"))
    assert {route["task_type"] for route in defaults} == set(TASKS)
    assert all(not route["allow_remote_upload"] for route in defaults)
    routes(client, (task,), remote)
    assert result(upload(client, task, True), 403)["code"] == "ERR_REMOTE_UPLOAD_NOT_ALLOWED"
    routes(client, (task,), remote, allow=True)
    assert result(upload(client, task), 403)["code"] == "ERR_REMOTE_UPLOAD_NOT_ALLOWED"
    assert seen == []
    routes(client, (task,), local, remote)
    assert result(upload(client, task, True), 503)["code"] == "ERR_AI_OFFLINE_DEGRADED"
    assert seen == ["127.0.0.1"]
    routes(client, (task,), local, remote, allow=True)
    assert result(upload(client, task), 503)["code"] == "ERR_AI_OFFLINE_DEGRADED"
    assert seen == ["127.0.0.1", "127.0.0.1"]
    allowed = result(upload(client, task, True))
    assert allowed["meta"]["provider_name"] == "Remote"
    assert allowed["meta"]["used_fallback"] is True
    assert seen[-2:] == ["127.0.0.1", "api.openai.com"]


@pytest.mark.parametrize("task", ("ocr-question", "ocr-annotations"))
def test_image_upload_limit_and_mime(client, task):
    upload_url = f"{AI}/{task}"
    response = client.post(upload_url, files={"file": ("large.png", b"x" * (8 * 1024 * 1024 + 1), "image/png")})
    assert result(response, 413)["code"] == "ERR_FILE_TOO_LARGE"
    assert result(client.post(upload_url, files={"file": ("text.txt", b"text", "text/plain")}), 400)[
        "code"] == "ERR_INVALID_FILE_TYPE"


@pytest.mark.parametrize("filename,mime,limit", [
    ("large.txt", "text/plain", 10), ("large.pdf", "application/pdf", 20),
])
def test_document_upload_limit(client, filename, mime, limit):
    response = client.post(f"{AI}/parse-doc", files={"file": (filename, b"x" * (limit * 1024 * 1024 + 1), mime)})
    assert result(response, 413)["code"] == "ERR_FILE_TOO_LARGE"


def test_offline_ai_leaves_practice_and_fsrs_available(client):
    question = add_question(client, subject_id(client))
    unconfigured = client.post(f"{AI}/explain-wrong", json={"question_id": question["id"]})
    assert result(unconfigured, 503)["code"] == "ERR_AI_OFFLINE_DEGRADED"
    local = provider(client, "Local", LOCAL, provider_type="ollama", models_json=["local-model"])["id"]
    remote = provider(client, "Remote", models_json=["remote-model"])["id"]
    routes(client, ("explain_wrong",), local, remote)

    hosts = []

    def offline(request):
        hosts.append(request.url.host)
        raise httpx.ReadTimeout("test offline", request=request)

    set_transport(client, offline)
    response = client.post(f"{AI}/explain-wrong", json={"question_id": question["id"]})
    assert result(response, 503)["code"] == "ERR_AI_OFFLINE_DEGRADED"
    assert hosts == ["127.0.0.1", "api.openai.com"]
    assert submit(client, question, "practice-offline", {"selected": "A"})["grading_status"] == "correct"
    assert isinstance(result(client.get(f"{API}/flashcards/due")), list)


def completion(request, output, *, fenced=False):
    message = json.dumps(output, ensure_ascii=False)
    if fenced:
        fence = chr(96) * 3
        message = f"{fence}json\n{message[:-1]},}}\n{fence}"
    if request.url.path == "/api/chat":
        return httpx.Response(200, json={"message": {"content": message}})
    return httpx.Response(200, json={"choices": [{"message": {"content": message}}]})


@pytest.mark.parametrize("provider_type", ["openai_compat", "ollama"])
def test_all_ai_tasks_and_document_import(client, monkeypatch, provider_type):
    ollama = provider_type == "ollama"
    if not ollama:
        monkeypatch.setenv("ZSB_TEST_AI_KEY", "test-only-provider-token")
    item = provider(
        client, "AI test", LOCAL if ollama else REMOTE,
        provider_type=provider_type, credential_ref="" if ollama else "env:ZSB_TEST_AI_KEY",
    )
    routes(client, TASKS, item["id"], allow=True, model="tested-model")
    question = add_question(client, subject_id(client, "politics"), q_type="essay", stem_md="政治题目",
                            options_json=None, answer_json={"reference_md": "参照答案"},
                            scoring_points_json=[{"keyword": "采分点内容", "score": 5}])
    probe_path = "/api/tags" if ollama else "/v1/models"
    chat_path = "/api/chat" if ollama else "/v1/chat/completions"
    seen_scans = []

    def dispatch(request):
        if not ollama:
            assert request.headers["Authorization"] == "Bearer test-only-provider-token"
        if request.url.path == probe_path:
            return httpx.Response(200, json=(
                {"models": [{"name": "tested-model"}]} if ollama else {"data": [{"id": "tested-model"}]}
            ))
        assert request.url.path == chat_path
        body = json.loads(request.content)
        assert body["model"] == "tested-model" and body["stream"] is False
        assert body.get("format") == "json" if ollama else body["response_format"] == {"type": "json_object"}
        message = body["messages"][0]
        content = message["content"]
        has_images = bool(message.get("images")) if ollama else isinstance(content, list)
        prompt = content if isinstance(content, str) else content[0]["text"]
        if "主要颜色" in prompt:
            assert has_images
            output = {"color": "blue"}
        elif '"ok":true' in prompt:
            output = {"ok": True}
        elif "识别图中的题目" in prompt:
            assert has_images
            output = {"draft": DRAFT}
        elif "手绘标记" in prompt:
            assert has_images
            output = {"title": "测试页", "raw_text_md": "甲乙丙丁", "annotations_json": [
                {"kind": "underline", "start": -1, "end": 999, "text": "乙丙"},
                {"kind": "box", "start": 3, "end": 123, "text": "不存在"},
                {"kind": "bracket", "start": 999, "end": 1000, "text": "不存在"},
            ]}
        elif "按原文顺序" in prompt:
            if has_images:
                seen_scans.append(True)
                assert "见扫描图片" in prompt
            else:
                assert "Study question" in prompt
            output = {"questions_preview": [DRAFT]}
        elif "解释错误和追问" in prompt:
            assert "政治题目" in prompt and "我的追问" in prompt
            output = {"explanation_md": "解释", "key_steps": ["第一步"]}
        elif "生成同类变式" in prompt:
            assert '"count": 1' in prompt
            output = {"variants": [DRAFT]}
        elif "逐条核对作答" in prompt:
            assert "采分点内容" in prompt and "参照答案" in prompt
            output = {"total_awarded": 4, "max_score": 5, "point_hits": [
                {"keyword": "采分点内容", "max_score": 5, "awarded_score": 4, "matched": True},
            ]}
        else:
            assert "essay" in prompt
            output = {"estimated_score": 17, "max_score": 20, "feedback_md": "作文反馈"}
        return completion(request, output, fenced="识别图中的题目" in prompt)

    set_transport(client, dispatch)
    tested = result(client.post(f"{AI}/providers/{item['id']}/test"))
    assert tested["ok"] and tested["vision_supported"] and tested["json_mode_supported"]
    assert tested["available_models"] == ["tested-model"]
    assert result(client.get(f"{AI}/providers"))[0]["capabilities_json"] == {
        "vision_supported": True, "json_mode_supported": True,
    }
    assert result(upload(client, "ocr_question", True))["draft"]["stem_md"] == DRAFT["stem_md"]
    annotations = result(upload(client, "ocr_annotations", True))
    assert [(mark["start"], mark["end"], mark["text"]) for mark in annotations["annotations_json"]] == [
        (1, 3, "乙丙"), (3, 4, "丁"),
    ]
    parsed = result(upload(client, "parse_doc", True))
    assert parsed["questions_preview"][0]["stem_md"] == DRAFT["stem_md"]
    assert result(client.post(f"{API}/import/confirm", json={"import_batch_id": parsed["import_batch_id"]}))[
        "inserted"]["questions"] == 1
    scan = result(client.post(f"{AI}/parse-doc", files={"file": ("scan.pdf", image_bytes("PDF"), "application/pdf")},
                              data={"confirm_remote_upload": "true"}))
    assert scan["import_batch_id"] and seen_scans == [True]
    assert result(client.post(f"{AI}/explain-wrong", json={
        "question_id": question["id"], "follow_up_question": "我的追问",
    }))["explanation_md"] == "解释"
    assert result(client.post(f"{AI}/generate-variants", json={
        "question_id": question["id"], "count": 1,
    }))["variants"][0]["subject_code"] == "politics"
    assert result(client.post(f"{AI}/grade-politics", json={
        "question_id": question["id"], "user_answer_text": "我的作答",
    }))["point_hits"][0]["awarded_score"] == 4
    assert result(client.post(f"{AI}/grade-english", json={
        "prompt_text": "essay prompt", "essay_text": "My essay.",
    }))["estimated_score"] == 17
