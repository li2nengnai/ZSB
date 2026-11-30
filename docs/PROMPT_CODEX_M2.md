# 派单给 Codex（Plus · High 推理档）：M2 后端核心引擎（500 分全真模拟考 + 多渠道 AI 路由安全边界）+ Pytest 验收

> 遵循根目录 `AGENTS.md`：本任务涉及锁卷状态机、版本快照、凭据安全边界与事务幂等，请使用 **Codex High 推理模式**单次严谨交付。

## 必读上下文（严禁修改！）
- `docs/ARCHITECTURE.md`（§5.6、§5.7）
- `docs/API_CONTRACT.md`（v2.0 §6、§7）
- `backend/app/config.py`、`backend/app/security.py`、`backend/app/database.py`
- `backend/app/models/exam.py`、`backend/app/models/ai.py`、`backend/app/models/question.py`
- `backend/app/schemas/exam.py`、`backend/app/schemas/ai.py`
- `backend/app/services/grading.py`、`backend/app/services/importers.py`

## 你的独占写入目录
- `backend/app/ai/`（新建：`credentials.py`、`url_guard.py`、`client.py`、`router_engine.py`、`prompts.py`）
- `backend/app/services/exam_engine.py`（新建）
- `backend/app/routers/exams.py`（替换阶段零的 501 契约占位实现）
- `backend/app/routers/ai.py`（替换阶段零的 501 契约占位实现）
- `backend/tests/test_m2_mock_exam.py`、`backend/tests/test_m2_ai_security_and_routing.py`（新建）

> **冲突红线**：禁止修改 `backend/app/models/`、`backend/app/schemas/`、`backend/app/config.py`、`backend/app/security.py`、`backend/app/main.py`、`frontend/` 与现有 M1 路由/测试（确保 M1 32 条测试 100% 不回归）。

---

## 任务 1：500 分制全真模拟考引擎（`services/exam_engine.py` + `routers/exams.py`）
严格实现 `docs/API_CONTRACT.md` §7 的 9 个端点与以下硬规则：
1. **组卷版本锁定（`POST /api/v1/exams/papers/generate`）**：
   - 从 `exam_profile.subject_configs_json` 读取分科满分与时长（默认 2027 理工 3：`politics` 100/60min、`english` 100/60min、`math1` 150/90min、`it_intro` 150/90min）。
   - `full_4_subjects` 覆盖四科，`single_subject` 校验 `subject_code` 非空且存在。
   - 按各科现有题库抽题（最多 `max_questions_per_section` 题），将总分按题数均匀分配并保证最后一道题补齐浮点误差使分科总分精确等于 `section.total_score`；每题固化 `(order, question_id, question_version=q.current_version, score)`。
2. **盲卷防泄漏与版本快照读取**：
   - `start` 返回 `ExamQuestionBlindOut`（严格从 `QuestionVersion(question_id, question_version).snapshot_json` 还原题干与选项，绝不返回 `answer_json` / `analysis_md` / `scoring_points`）。
   - 重复调用 `start` 对进行中的科目保持幂等（不重置 `started_at`/`deadline_at`），并返回已保存的 `draft_answers` 与最新 `remaining_sec`。
3. **草稿保存与超时自动锁卷**：
   - 每次访问 `get_session`、`save_draft`、`submit`、`report` 先执行 `_reconcile_timeouts()`：若 `status == "in_progress"` 且 `utc_now() > deadline_at`，自动用已保存的 `draft_answers` 判分并置为 `auto_locked`，写入幂等 `AttemptLog(mode="exam", exam_session_id=session.id, client_submission_id=f"exam:{session.id}:{section_code}:{qid}")`；`save_draft` 遇到已提交或已自动锁卷时返回 `auto_locked=True`（不再覆盖答案）。
4. **幂等交卷与错题/主观题口径**：
   - 复用 `services/grading.py` 按锁定版本的 `QuestionVersion.snapshot_json` 判分；`essay`/`calc` 固定 `pending_review` 且 `score_obtained=0`，分值累计到 `pending_manual_score`；仅 `wrong` 递增 `WrongBook.wrong_count`。
   - 相同 `client_submit_id` 或已锁/已交卷重复提交返回 `duplicate=True`，绝不重复写 `AttemptLog` 或重复递增 `WrongBook`。
   - 所有科目均为 `submitted`/`auto_locked` 时，自动置 `session.status = "submitted"` 并汇总全卷 `auto_graded_score` 与 `pending_manual_score`。
5. **成绩单实时聚合（`GET /api/v1/exams/sessions/{id}/report`）**：
   - 对已提交/自动锁卷科目：读取关联 `AttemptLog` 最新状态（这样用户调用 M1 `POST /api/v1/practice/attempts/{attempt_id}/self-grade` 自评主观题后，刷新 `report` 会实时把分数从 `pending_manual_score` 转移至 `auto_graded_score`！）。
   - 对未交卷科目：`items=[]`，防止提前通过成绩单接口套取答案。

---

## 任务 2：多渠道 AI 路由与安全边界（`backend/app/ai/` + `routers/ai.py`）
严格实现 `docs/API_CONTRACT.md` §6 的 14 个端点与以下硬规则：
1. **凭据存储（`ai/credentials.py`）**：
   - 支持 `env:VAR_NAME`（从 `os.environ` 读取）、`keyring:KEY_NAME`（延迟导入 `keyring`，使用 service `"zsb_studio"`；若 `keyring` 不可用抛出 `AppError(400, "ERR_KEYRING_UNAVAILABLE", ...)`）、以及空串（本地 Ollama）。
   - 创建/更新 Provider 时若传入 `api_key`：自动写入 `keyring` 并生成 `credential_ref="keyring:provider_{slug}"`，**绝不将 `api_key` 写入 SQLite、日志或任何响应**。
2. **URL 白名单与 SSRF 防护（`ai/url_guard.py`）**：
   - 解析 `base_url`：判定 `is_remote`：仅 `127.0.0.1` / `localhost` 视为本地（允许 `http://`）；其余全部为远程（强制 `https://`、拒绝私网/链路本地 IP 如 `10.*` / `172.16-31.*` / `192.168.*` / `169.254.*`、且主机名必须在 `settings.ai_allowed_remote_hosts` 中，否则 `403 ERR_AI_HOST_NOT_ALLOWED`）。
3. **严格授权边界路由引擎（`ai/router_engine.py`）**：
   - 初始化默认 7 条 `AiTaskRoute`（`ocr_question`/`ocr_annotations`/`parse_doc` 默认 `allow_remote_upload=False`）。
   - 执行图像/文档任务时：若候选渠道 `is_remote=True` 且 `not (route.allow_remote_upload and confirm_remote_upload)`，拒绝该渠道；若没有任何符合授权边界的渠道可用，直接返回 `403 ERR_REMOTE_UPLOAD_NOT_ALLOWED`。
   - **禁止跨边界回退**：本地主渠道失败时，若 `allow_remote_upload=False`，**严禁**回退到远程备用渠道。
   - **无网络离线降级**：所有合规渠道网络不可达/超时/未配置时，抛出 `AppError(503, "ERR_AI_OFFLINE_DEGRADED", ...)`。
   - 支持依赖注入可替换的 `httpx.AsyncClient`（或 Transport），便于 Pytest 100% 离线确定性 mock 测试（包括 OpenAI `/v1/chat/completions` 与 Ollama `/api/chat` + `/api/tags` 适配、严格 JSON 提取与容错修复）。
4. **7 项智能提效端点**：
   - `ocr-question` / `ocr-annotations`：校验图片大小 `<= settings.max_upload_bytes_image`（8MB，超限 `413 ERR_FILE_TOO_LARGE`）与 MIME 白名单（`image/png`, `image/jpeg`, `image/webp`）；`ocr-annotations` 校验并修正返回偏移确保 `0 <= start < end <= len(raw_text_md)`。
   - `parse-doc`：校验文档大小（文本 `<= 10MB` / PDF `<= 20MB`），将 AI 提取的题目通过 `services/importers.py` 兼容结构缓存成 `import_batch_id`，用户可直接复用 M1 `POST /api/v1/import/confirm` 单事务入库！
   - `explain-wrong`、`generate-variants`、`grade-politics`、`grade-english`：结合本地题库题目/采分点组装中文提示词，返回对应 Schema。

---

## 必须通过的 Pytest 验收（`backend/tests/`）
1. `test_m2_mock_exam.py`：
   - 生成 4 科 500 分试卷并开考 -> 验证 `start` 响应物理不含 `answer_json`/`analysis_md`/`scoring_points`。
   - 修改题库中已入卷题目的题干与答案 -> 验证模拟考仍按锁定 `question_version` 展示旧题干并按旧答案判分。
   - 保存草稿 -> 模拟刷新重新拉取 session -> 恢复 `draft_answers` 与 `remaining_sec`。
   - 相同 `client_submit_id` 重复交卷 -> `duplicate=True`、`AttemptLog` 仅 1 条、`wrong_count` 仅加 1。
   - 模拟超时（将 `deadline_at` 置为过去）-> 自动锁卷（`auto_locked`），后续草稿写入被拒/不覆盖。
   - 主观题交卷计入 `pending_manual_score` -> 调用 M1 `self-grade` 后刷新 `report`，分值准确转入 `auto_graded_score`。
   - 未交卷科目在 `report` 中 `items == []` 防泄漏。
2. `test_m2_ai_security_and_routing.py`：
   - 远程 `http://`、内网 SSRF IP、非白名单域名均返回 `403 ERR_AI_HOST_NOT_ALLOWED`。
   - 创建 Provider 后数据库字段与 GET 响应中绝不出现明文 `api_key`。
   - `ocr-question` / `ocr-annotations` / `parse-doc` 在 `allow_remote_upload=False` 时拒绝远程渠道，且本地 Ollama 主渠道离线时**严禁**跨边界回退到远程备用渠道（验证 mock transport 未收到任何远程请求！）。
   - 超 8MB 或非图片 MIME 上传返回 `413`/`400`。
   - 全渠道离线时返回 `503 ERR_AI_OFFLINE_DEGRADED`，且 M1 刷题/FSRS 接口不受影响。
   - Mock OpenAI 兼容渠道 + Ollama 渠道正常完成 `test`、`ocr-question`、`ocr-annotations`（偏移合法）、`parse-doc`（可接 M1 `import/confirm` 入库）、`explain-wrong`、`generate-variants`、`grade-politics`、`grade-english`。

完成后执行：
```powershell
backend\.venv\Scripts\pytest.exe backend/tests -v
backend\.venv\Scripts\python.exe scripts/export_openapi.py
```
确认 **M1 32 条 + M2 全部新增用例 100% PASS**。
