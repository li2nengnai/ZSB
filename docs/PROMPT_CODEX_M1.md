# 派单给 Codex（Plus）：M1 后端核心逻辑 + 自动化验收测试

请先阅读以下文件（不要修改它们）：
- `docs/ARCHITECTURE.md`
- `docs/API_CONTRACT.md`
- `backend/app/config.py`、`backend/app/database.py`、`backend/app/security.py`
- `backend/app/models/*`、`backend/app/schemas/*`

## 你的独占写入目录
- `backend/app/services/`
- `backend/app/routers/`
- `backend/tests/`
（禁止修改 `models/`、`schemas/`、`security.py` 与 `frontend/`；最后只允许在 `backend/app/main.py` 注册你新增的 routers，以及提供一个启动时加载 `backend/seed_data/*.zsb.json` 与默认 `exam_profiles` 的初始化函数 `seed_if_empty`。）

## 必须实现的 M1 功能清单
1. **政策配置、科目与考纲路由**（`routers/policy.py`）：
   - `GET /api/v1/exam-profiles`、`PUT /api/v1/exam-profiles/{id}`
   - `GET /api/v1/subjects`、`GET /api/v1/subjects/{subject_id}/tree`、`POST /api/v1/subjects/{subject_id}/nodes`
   - 启动时若 `exam_profiles` 为空，自动内置两条配置：`2026 历史参考（理工3，2026-04-18，policy_status=historical）` 与 `2027 默认备考（理工3，policy_status=active，is_default=True）`，各含四科分值与时长（政治 100/60min、英语 100/60min、高数一 150/90min、信息技术概论 150/90min）。
2. **题库、版本快照、判分引擎与幂等刷题**（`services/grading.py`, `routers/questions.py`, `routers/practice.py`）：
   - `GET/POST/PUT/DELETE /api/v1/questions`：创建写 `QuestionVersion(v=1)`；`PUT` 修改核心内容递增 `current_version` 并写新快照。
   - `POST /api/v1/practice/session`：非 `memorize` 模式严格返回 `QuestionBlindOut`（响应 JSON 绝不含 `answer_json`/`analysis_md`/`scoring_points_json`）。
   - `POST /api/v1/practice/submit`：按 6 题型判分（`single`/`multiple`/`judge`/`fill`/`essay`/`calc`）；通过 `(user_id, client_submission_id)` 唯一约束实现幂等；仅 `wrong` 递增 `WrongBook.wrong_count`。
   - `POST /api/v1/practice/attempts/{attempt_id}/self-grade`：将 `pending_review` 更新为 `correct`/`partial`/`wrong`，仅 `wrong` 更新错题本。
3. **错题本与热力图**（`routers/wrong_book.py`, `services/analytics.py`）：
   - `GET/POST /api/v1/wrong-book`、`PATCH /api/v1/wrong-book/{id}`
   - `GET /api/v1/analytics/heatmap`：排除 `pending_review` 与 `memorize`；无有效作答节点返回 `status="no_data", mastery_rate=None`。
4. **FSRS-5 科学记忆卡片**（`services/fsrs.py`, `routers/flashcards.py`）：
   - `GET /api/v1/flashcards/due`（按用户 `timezone` + `day_rollover_hour` 计算今日；逾期卡按逾期时长优先入队，新卡限量不挤占逾期）。
   - `POST /api/v1/flashcards`、`POST /api/v1/flashcards/{card_id}/review`：同事务写 `FsrsReviewLog` + 更新 `FsrsState`，按 `client_review_id` 幂等。
5. **立体知识图谱、勾画整理稿与断点续学**（`routers/knowledge.py`）：
   - `GET /api/v1/knowledge/graph`（返回节点含热力图掌握度与 FSRS 遗忘预警级别 `none/normal/due_soon/overdue`，及边列表）、`POST/DELETE /api/v1/knowledge/edges`
   - `GET/POST/PUT/DELETE /api/v1/knowledge/notes`、`POST /api/v1/knowledge/notes/{id}/to-flashcards`（按 `uid` 幂等生成卡片）
   - `GET/PUT /api/v1/workspace/state`
6. **资料导入与 `.zsb.json` 共享包**（`services/importers.py`, `routers/packages.py`）：
   - `POST /api/v1/import/preview` + `POST /api/v1/import/confirm`：支持固定模板 `.md`/`.json`/`.xlsx`/纯文本 `.pdf`，校验上传体积上限（文本 10MB / PDF 20MB / 条目 <= 5000）及 Zip Bomb 防护；预览生成 `import_batch_id`，确认单事务原子写入、失败整批回滚。
   - `GET /api/v1/packages/export`（严禁导出个人笔记/错题/进度/FSRS 状态/凭据）、`POST /api/v1/packages/preview` + `POST /api/v1/packages/confirm`（按 `uid` 重建跨表关联，按 `uid`/`content_hash` 去重 `skip`）。

## 必须通过的 Pytest 验收（写在 `backend/tests/`）
1. `test_m1_practice_and_security.py`：
   - 四科 6 题型判分与自评；验证练习取题响应 JSON 绝对不含答案/解析/采分点。
   - 编辑题目后旧作答仍关联旧版本号快照。
   - `Host` 非法与跨源 `Origin` 写请求返回 403，响应含严格 CSP 头。
2. `test_m1_idempotency_and_restart.py`：
   - 相同 `client_submission_id` 重复提交错题 -> 仅 1 条 `AttemptLog`、`wrong_count == 1`。
   - 相同 `client_review_id` 重复提交 FSRS 评分 -> 仅 1 条 `FsrsReviewLog`、`due_at` 不重复推进。
   - 使用独立临时 SQLite 文件重建连接（模拟重启）后，错题本、FSRS 队列、热力图（含无作答节点 `no_data`）与 `workspace/state` 断点数据完全一致。
3. `test_m1_packages_and_import.py`：
   - 导出 `.zsb.json` 校验不含 `user_note_md`、`wrong_count`、`fsrs_state`、`workspace_state`。
   - 导入空库后科目、考纲树、题目、卡片、整理稿、图谱边跨表引用完整恢复；重复导入无重复；导入损坏包失败后原库记录数零变化。

完成后执行 `backend\.venv\Scripts\pytest.exe backend/tests -v` 与 `backend\.venv\Scripts\python.exe scripts/export_openapi.py` 并确认全部通过。
