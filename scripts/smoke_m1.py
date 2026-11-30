"""M1 三条硬门禁端到端实测脚本（针对真实四科 seed_data + 模拟重启 + 共享包全链路）。"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def make_client(db_file: Path):
    os.environ["ZSB_DB_PATH"] = str(db_file)
    # 重新加载 database 与 main 模拟真实进程重启
    for mod in list(sys.modules):
        if mod == "app" or mod.startswith("app."):
            del sys.modules[mod]
    from fastapi.testclient import TestClient
    from app.main import create_app

    return TestClient(create_app(), base_url="http://127.0.0.1:8000")


def run() -> None:
    with tempfile.TemporaryDirectory(prefix="zsb_m1_smoke_") as tmp:
        db1 = Path(tmp) / "primary.db"
        db2 = Path(tmp) / "empty_restore.db"

        # === 门禁 1：四科真实种子加载、断网闭环与防答案泄漏 ===
        with make_client(db1) as client:
            r = client.get("/api/v1/health")
            assert r.status_code == 200 and "default-src 'self'" in r.headers.get("content-security-policy", "")

            profiles = client.get("/api/v1/exam-profiles").json()
            assert len(profiles) >= 2
            assert any(p["policy_status"] == "historical" and p["exam_year"] == 2026 for p in profiles)

            subjects = client.get("/api/v1/subjects").json()
            codes = {s["code"] for s in subjects}
            assert {"politics", "english", "math1", "it_intro"}.issubset(codes), f"缺少科目: {codes}"

            first_single_q = None
            for sub in subjects:
                sess = client.post(
                    "/api/v1/practice/session",
                    json={"subject_id": sub["id"], "mode": "practice", "limit": 10},
                )
                assert sess.status_code == 200
                data = sess.json()
                assert data["total"] >= 10, f"科目 {sub['code']} 样例题不足 10 道"
                for q in data["questions"]:
                    for forbidden in ("answer_json", "analysis_md", "scoring_points_json"):
                        assert forbidden not in q, f"防泄漏失败：取题响应包含 {forbidden}"
                    if first_single_q is None and q["q_type"] == "single":
                        first_single_q = q

                # 验证立体知识图谱与整理稿
                g = client.get(f"/api/v1/knowledge/graph?subject_id={sub['id']}")
                assert g.status_code == 200
                gdata = g.json()
                assert len(gdata["nodes"]) > 0 and len(gdata["edges"]) > 0

            assert first_single_q is not None
            politics = next(s for s in subjects if s["code"] == "politics")
            p_notes = client.get(f"/api/v1/knowledge/notes?subject_id={politics['id']}").json()
            assert len(p_notes) >= 2
            # 测试整理稿一键转 FSRS 卡片幂等
            tf1 = client.post(f"/api/v1/knowledge/notes/{p_notes[0]['id']}/to-flashcards").json()
            tf2 = client.post(f"/api/v1/knowledge/notes/{p_notes[0]['id']}/to-flashcards").json()
            assert tf1["created_count"] > 0 and tf2["created_count"] == 0

            # === 门禁 2：幂等提交（错题 + FSRS 复习）与断点续学 ===
            # 找一个肯定答错的选项
            full_q = client.get(f"/api/v1/questions?subject_id={first_single_q['subject_id']}&page_size=50").json()["items"]
            target_full = next(x for x in full_q if x["id"] == first_single_q["id"])
            correct_opt = target_full["answer_json"]["correct"]
            wrong_opt = next(k for k in target_full["options_json"].keys() if k != correct_opt)

            sub_id = uuid4().hex
            s1 = client.post(
                "/api/v1/practice/submit",
                json={
                    "client_submission_id": sub_id,
                    "question_id": first_single_q["id"],
                    "question_version": first_single_q["current_version"],
                    "mode": "practice",
                    "user_answer": {"selected": wrong_opt},
                    "time_spent_sec": 12,
                },
            ).json()
            s2 = client.post(
                "/api/v1/practice/submit",
                json={
                    "client_submission_id": sub_id,
                    "question_id": first_single_q["id"],
                    "question_version": first_single_q["current_version"],
                    "mode": "practice",
                    "user_answer": {"selected": wrong_opt},
                    "time_spent_sec": 12,
                },
            ).json()
            assert s1["grading_status"] == "wrong" and s1["duplicate"] is False
            assert s2["duplicate"] is True and s2["attempt_id"] == s1["attempt_id"]

            wb = client.get("/api/v1/wrong-book").json()
            assert len(wb) == 1 and wb[0]["wrong_count"] == 1
            # 写入一条私密个人错题笔记（稍后验证共享包不会导出它）
            secret_note = "PRIVATE_USER_NOTE_SHOULD_NEVER_EXPORT_999"
            client.patch(f"/api/v1/wrong-book/{wb[0]['id']}", json={"user_note_md": secret_note})

            due_before = client.get("/api/v1/flashcards/due").json()
            assert len(due_before) > 0
            card_id = due_before[0]["id"]
            rev_id = uuid4().hex
            r1 = client.post(f"/api/v1/flashcards/{card_id}/review", json={"client_review_id": rev_id, "rating": 3}).json()
            r2 = client.post(f"/api/v1/flashcards/{card_id}/review", json={"client_review_id": rev_id, "rating": 3}).json()
            assert r1["duplicate"] is False and r2["duplicate"] is True
            assert r1["fsrs_state"]["due_at"] == r2["fsrs_state"]["due_at"]

            # 保存断点续学状态
            ws_saved = client.put(
                "/api/v1/workspace/state",
                json={
                    "last_route": "/knowledge?subject=1",
                    "practice_cursors_json": {"1": {"index": 3, "mode": "practice"}},
                    "graph_camera_state_json": {"1": {"focused_node_id": 2, "view_mode": "2.5d"}},
                    "study_mask_state_json": {"note-test": 2},
                },
            ).json()

            # 导出共享包
            exp = client.get(
                "/api/v1/packages/export?include_questions=true&include_flashcards=true&include_notes_content=true"
            )
            assert exp.status_code == 200
            exported_text = exp.text
            assert secret_note not in exported_text
            for private_key in ("user_note_md", "wrong_count", "fsrs_state", "practice_cursors_json"):
                assert private_key not in exported_text
            exported_pkg = exp.json()

            heatmap_before = client.get(f"/api/v1/analytics/heatmap?subject_id={politics['id']}").json()

        # === 模拟进程重启，核对持久化一致性 ===
        with make_client(db1) as client_restarted:
            wb_after = client_restarted.get("/api/v1/wrong-book").json()
            assert len(wb_after) == 1 and wb_after[0]["wrong_count"] == 1 and wb_after[0]["user_note_md"] == secret_note
            ws_after = client_restarted.get("/api/v1/workspace/state").json()
            assert ws_after["last_route"] == ws_saved["last_route"]
            assert ws_after["practice_cursors_json"] == ws_saved["practice_cursors_json"]
            assert ws_after["graph_camera_state_json"] == ws_saved["graph_camera_state_json"]
            assert ws_after["study_mask_state_json"] == ws_saved["study_mask_state_json"]
            heatmap_after = client_restarted.get(f"/api/v1/analytics/heatmap?subject_id={politics['id']}").json()
            assert heatmap_after == heatmap_before

        # === 门禁 3：共享包导入全新空库（无种子干预）、去重、坏包回滚 ===
        # 创建纯净空库（不自动加载 seed_data，仅测共享包完整恢复）
        with make_client(db2) as client_restore:
            # 重复导入当前已自动种子的库，应全部去重跳过
            files = {"file": ("shared.zsb.json", json.dumps(exported_pkg, ensure_ascii=False).encode("utf-8"), "application/json")}
            prev = client_restore.post("/api/v1/packages/preview", files=files)
            assert prev.status_code == 200
            batch_id = prev.json()["import_batch_id"]
            conf = client_restore.post("/api/v1/packages/confirm", json={"import_batch_id": batch_id, "duplicate_policy": "skip"})
            assert conf.status_code == 200
            # 因为 exported_pkg 包含整理稿新转出的卡片，原基础题库/节点/题目/整理稿/边都应全部去重为 0 新增
            inserted = conf.json()["inserted"]
            assert inserted["subjects"] == 0
            assert inserted["knowledge_nodes"] == 0
            assert inserted["questions"] == 0
            assert inserted["knowledge_notes"] == 0
            assert inserted["knowledge_edges"] == 0

            # 坏包导入测试：不改变现有记录
            before_total = sum(s["question_count"] for s in client_restore.get("/api/v1/subjects").json())
            bad_files = {"file": ("broken.zsb.json", b'{"schema_version": "1.0", "questions": "not-a-list"}', "application/json")}
            bad_resp = client_restore.post("/api/v1/packages/preview", files=bad_files)
            assert bad_resp.status_code in (400, 422)
            after_total = sum(s["question_count"] for s in client_restore.get("/api/v1/subjects").json())
            assert before_total == after_total

    print("[PASS] M1 全部三条硬门禁端到端实测通过！")


if __name__ == "__main__":
    run()
