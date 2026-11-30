# ZSB API 契约与数据交换规范（v2.0 · M1 + M2 已锁定）

## 0. 全局协议与错误处理规范

- 路由前缀：`/api/v1`。
- **媒体类型约定**：
  - 业务接口返回 `application/json; charset=utf-8`。
  - 文件导出/打印接口明确声明非 JSON 媒体类型：`.zsb.json` 共享包使用 `application/json` + `Content-Disposition: attachment; filename="..."`；M3 错题打印导出使用 `text/html; charset=utf-8` 或 `application/pdf`。
- **统一错误响应格式**：
  - 业务/认证/冲突错误（400/403/404/409/413/500）：`{ "code": "ERR_CODE", "detail": "人类可读错误说明" }`。
  - 请求参数校验错误（FastAPI 默认 422）：保留标准数组结构 `{ "detail": [{ "loc": [...], "msg": "...", "type": "..." }] }`，并在 OpenAPI Schema 中显式声明。
- **类型同步机制**：主控 Agent 维护 `backend/app/schemas/`，前端通过 `openapi.json` 自动生成 `frontend/src/api/schema.d.ts`，禁止手写分叉类型。

---

## 1. 政策配置、科目与考纲（M1）

- `GET /api/v1/exam-profiles`：获取考试年度/联考组配置列表（含 `2026 历史参考` 与用户自定义年度）。
- `PUT /api/v1/exam-profiles/{id}`：切换当前生效年度或自定义考试日期。
- `GET /api/v1/subjects`：获取科目列表（含总题数、错题数、今日待复习卡片数、章节掌握度摘要）。
- `GET /api/v1/subjects/{subject_id}/tree`：获取考纲树及每节点热力图统计（无有效作答节点返回 `status: "no_data", mastery_rate: null`）。
- `POST /api/v1/subjects/{subject_id}/nodes`：新增自定义考纲节点。

---

## 2. 题库、判分规则与幂等刷题（M1）

### 2.1 按题型定义的答案结构与判分规则

| `q_type` | `user_answer` 结构 | `answer_json` 标准结构 | 判分结果（`grading_status`） |
| :--- | :--- | :--- | :--- |
| `single` | `{"selected": "A"}` | `{"correct": "A"}` | 精确匹配 -> `correct` / `wrong` |
| `multiple` | `{"selected": ["A", "C"]}` | `{"correct": ["A", "C"]}` | 全等 -> `correct`；真子集（漏选无错选）-> `partial`；含错选/空选 -> `wrong` |
| `judge` | `{"value": true}` | `{"correct": true}` | 布尔精确匹配 -> `correct` / `wrong` |
| `fill` | `{"blanks": ["x^2", "2"]}` | `{"blanks": [{"acceptable": ["x^2", "x²"], "case_sensitive": false}]}` | 标准化后全对 -> `correct`；部分空对 -> `partial`；全错 -> `wrong` |
| `essay` / `calc` | `{"text": "..."}` | `{"reference_md": "...", "scoring_points": [...]}` | 提交时固定返回 `pending_review`（不自动判错），需通过自评接口确认 |

### 2.2 答案与解析返回时机

| 模式 | 取题响应是否包含答案/解析/采分点 | 提交后是否返回 | 是否计入错题与热力图 |
| :--- | :---: | :---: | :---: |
| `practice` / `chapter` / `random` / `sprint` | **严禁包含** | 是 | 是（仅 `wrong` 计入错题；`pending_review` 不计入） |
| `memorize`（背题模式） | 允许包含（需显式传 `mode=memorize`） | 不适用 | 否（仅支持手动点“加入错题本”） |
| `exam`（M2 模拟考） | **严禁包含** | 仅整卷/该科交卷后返回 | 交卷后计入 |

### 2.3 刷题与题库接口

- `GET /api/v1/questions`：题库管理分页查询（管理端接口，返回完整字段含 `current_version`）。
- `POST /api/v1/questions` / `PUT /api/v1/questions/{id}` / `DELETE /api/v1/questions/{id}`：题目增删改（`PUT` 修改核心内容时自动递增 `current_version` 并落盘 `question_versions` 快照）。
- `POST /api/v1/practice/session`：生成练习队列（非 `memorize` 模式响应使用 `QuestionBlindOut` Schema，物理剔除答案、解析与采分点字段）。
- `POST /api/v1/practice/submit`：提交单题作答（幂等）。
  - 请求：`{ "client_submission_id": "uuid", "question_id": 1, "question_version": 1, "mode": "practice", "user_answer": { "selected": "A" }, "time_spent_sec": 35 }`
  - 响应：`{ "attempt_id": 10, "duplicate": false, "question_version": 1, "grading_status": "wrong", "score_obtained": 0, "max_score": 2, "correct_answer": {...}, "analysis_md": "...", "scoring_points": [...], "wrong_book_updated": true }`
- `POST /api/v1/practice/attempts/{attempt_id}/self-grade`：主观题/计算题自评接口（将 `pending_review` 更新为 `correct` / `partial` / `wrong`，仅确认为 `wrong` 时更新错题本）。

---

## 3. 错题本与热力图（M1）

- `GET /api/v1/wrong-book`：获取错题列表（支持 `subject_id`, `node_id`, `mastery_status` 过滤）。
- `POST /api/v1/wrong-book`：手动将某题加入错题本（如背题模式收藏难记题）。
- `PATCH /api/v1/wrong-book/{id}`：更新个人笔记 `user_note_md` 或掌握状态（`unmastered`/`reviewing`/`mastered`）。
- `GET /api/v1/analytics/heatmap`：按科目返回考纲树热力图，每节点含 `attempt_count`, `mastery_rate` (`float | null`), `status` (`"ok" | "no_data"`)。

---

## 4. FSRS 科学记忆卡片（M1）

- `GET /api/v1/flashcards/due`：获取当日待复习卡片队列（按用户时区与换日点计算；逾期卡优先，再排到期卡与限量新卡）。
- `POST /api/v1/flashcards`：创建卡片（支持绑定 `source_question_id`）。
- `POST /api/v1/flashcards/{card_id}/review`：幂等提交 FSRS 评分。
  - 请求：`{ "client_review_id": "uuid", "rating": 1 | 2 | 3 | 4 }`
  - 响应：`{ "review_log_id": 5, "duplicate": false, "fsrs_state": { "state": "review", "due_at": "...", "scheduled_days": 4, "stability": 3.2, "difficulty": 5.1, "reps": 2, "lapses": 0 } }`

---

## 4.5 立体知识图谱、勾画整理与断点续学（M1）

- `GET /api/v1/knowledge/graph`：按科目获取立体知识图谱数据（返回 `nodes` 含 FSRS 遗忘预警级别/热力图掌握度、以及 `edges` 关联边）。
- `POST /api/v1/knowledge/edges` / `DELETE /api/v1/knowledge/edges/{id}`：维护知识点关联边。
- `GET/POST/PUT/DELETE /api/v1/knowledge/notes`：管理知识点勾画整理稿（支持离线手动荧光笔标注 `box`/`underline`/`bracket`、易混配对表、口诀）。
- `POST /api/v1/knowledge/notes/{id}/to-flashcards`：将整理稿中的框选关键词、下划线重点句与易混配对一键批量生成 FSRS 记忆卡片（幂等去重）。
- `GET /api/v1/workspace/state` / `PUT /api/v1/workspace/state`：读取与持久化用户断点续学状态（上次页面、各科刷题游标、3D 图谱聚焦节点、背诵遮罩层级）。

---

## 5. 资料导入与 `.zsb.json` 可验证数据交换协议（M1）

### 5.1 两阶段预览与事务导入

1. `POST /api/v1/import/preview`：`multipart/form-data` 上传文件（M1 支持固定模板 `.md`、`.json`、`.xlsx`、纯文本模板 `.pdf`；**无 `use_ai_parse`，AI 解析归 M2**）。
   - 校验文件体积、格式与字段合法性；生成服务端缓存的 `import_batch_id`（TTL 30 分钟），返回解析预览、警告与去重预判结果。
2. `POST /api/v1/import/confirm`：请求仅传 `{ "import_batch_id": "uuid", "duplicate_policy": "skip" }`。
   - 后端直接使用预览阶段已校验的数据，在**单个数据库事务**内原子写入；任一记录违反约束时整批回滚，返回 `400/422` 与错误位置，原库零变化。

### 5.2 M1 固定导入模板约定
- **JSON**：直接遵循下方 `.zsb.json` 协议。
- **Excel (`.xlsx`)**：固定工作表 `questions`（必填列：`subject_code, node_path, q_type, stem_md, options_json_or_abcd, answer, analysis_md, difficulty, source_ref, license`）与可选工作表 `flashcards`。
- **Markdown (`.md`)**：文件头 YAML 指定 `subject_code, source_ref, license`，题目以 `---` 分隔，固定标记 `[类型]`、`[章节]`、`[题干]`、`[选项]`、`[答案]`、`[解析]`。
- **PDF (`.pdf`)**：M1 仅支持可提取文本层的标准格式试卷（按固定正则匹配题号、`A.`~`D.`、`答案：`、`解析：`），扫描图片型 PDF 明确提示在 M2 使用 AI 识图录题。

### 5.3 `.zsb.json` 共享包协议（v1.0）

- `GET /api/v1/packages/export`：参数 `subject_codes`、`include_questions`、`include_flashcards`、`include_notes_content`（仅导出公共知识点整理稿 `knowledge_notes` 与图谱边 `knowledge_edges`，**严禁导出个人错题笔记、学习进度、`user_workspace_state`、FSRS 状态、AI 凭据**）。返回 `.zsb.json` 下载流。
- `POST /api/v1/packages/preview` + `POST /api/v1/packages/confirm`：与 5.1 相同的两阶段事务导入流程。
- **跨表引用与重建规则**：全部使用稳定业务键 `uid`（不依赖自增 `id`）：
  - `knowledge_nodes` 通过 `subject_code` + `parent_uid` 重建树；
  - `questions` 通过 `subject_code` + `node_uid` 关联章节；
  - `flashcards` 通过 `subject_code` + `node_uid` 及可选 `source_question_uid` 重建与题目的关联。
- **去重依据**：优先按 `uid` 精确匹配；若导入源无 `uid`，按 `(subject_code, content_hash)` 判定重复，默认策略 `skip`。

```json
{
  "schema_version": "1.0",
  "exported_at": "2026-11-28T16:00:00+08:00",
  "meta": {
    "title": "河北理工3-高数一精选共享包",
    "exam_year_ref": 2026,
    "joint_group": "ligong3",
    "license": "CC-BY-4.0",
    "source_ref": "自编样例"
  },
  "subjects": [
    { "code": "math1", "name": "高等数学（一）", "category": "professional" }
  ],
  "knowledge_nodes": [
    {
      "uid": "node-math1-ch1",
      "subject_code": "math1",
      "parent_uid": null,
      "title": "函数、极限与连续",
      "level": 1,
      "weight": 5,
      "verification_status": "unverified",
      "sort_order": 1
    }
  ],
  "questions": [
    {
      "uid": "q-math1-0001",
      "subject_code": "math1",
      "node_uid": "node-math1-ch1",
      "q_type": "single",
      "stem_md": "求极限 $\\lim_{x \\to 0} \\frac{\\sin x}{x}$ 的值为（ ）。",
      "options_json": { "A": "0", "B": "1", "C": "2", "D": "不存在" },
      "answer_json": { "correct": "B" },
      "analysis_md": "第一重要极限：$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$。",
      "scoring_points_json": [],
      "difficulty": 1,
      "source_ref": "自编样例",
      "license": "CC-BY-4.0",
      "verification_status": "verified",
      "tags": ["重要极限"]
    }
  ],
  "flashcards": [
    {
      "uid": "card-math1-0001",
      "subject_code": "math1",
      "node_uid": "node-math1-ch1",
      "source_question_uid": "q-math1-0001",
      "card_type": "cloze",
      "front_md": "第一重要极限：$\\lim_{x \\to 0} \\frac{\\sin x}{x} = {{c1::1}}$",
      "back_md": "注意 $x \\to 0$ 且分子分母同阶。",
      "mnemonic_hint": "零比零，正弦比自变量等于一",
      "source_ref": "自编样例",
      "license": "CC-BY-4.0",
      "tags": ["极限公式"]
    }
  ]
}
```

---

## 6. 多渠道 AI 路由与智能功能（M2，已锁定 Schema 与安全边界）

### 6.1 凭据安全、URL 白名单与授权边界硬规则
1. **零明文凭据**：SQLite `ai_providers` 仅存储 `credential_ref`（`env:VAR_NAME`、`keyring:KEY_NAME` 或空串）。写入接口若附带一次性 `api_key`，仅写入系统凭据库 `keyring`（缺失 `keyring` 时返回 `400 ERR_KEYRING_UNAVAILABLE` 并提示改用 `env:`）。所有响应、日志、`.zsb.json` 导出**物理不含任何密钥**。
2. **URL 安全校验**：
   - 本地渠道（`is_remote=false`）：仅允许 `http://127.0.0.1[:port]` / `http://localhost[:port]`（如 Ollama `http://127.0.0.1:11434`）。
   - 远程渠道（`is_remote=true`）：强制 `https://`，禁止内网/回环/云元数据 IP（SSRF 防护），且域名必须命中 `settings.ai_allowed_remote_hosts` 白名单（否则返回 `403 ERR_AI_HOST_NOT_ALLOWED`）。
3. **远程上传显式授权与主备不越界**：
   - `ocr_question` / `ocr_annotations` / `parse_doc`（涉及图片/文档外发）调用 `is_remote=true` 渠道前，必须满足 `route.allow_remote_upload == true`（否则返回 `403 ERR_REMOTE_UPLOAD_NOT_ALLOWED`）。
   - **主备切换同边界原则**：若主渠道为本地（`is_remote=false`）且调用失败，**严禁**在 `allow_remote_upload == false` 时自动回退到远程备用渠道。
4. **无网络自动离线降级**：所有可用渠道不可达或未配置时，统一返回 `503 ERR_AI_OFFLINE_DEGRADED`（含明确离线提示），绝不影响任何 M1 离线功能。
5. **图片上传限制**：`ocr-question` / `ocr-annotations` 限制 `<= 8 MB`（`413 ERR_FILE_TOO_LARGE`），MIME 仅允许 `image/png`、`image/jpeg`、`image/webp`。

### 6.2 AI 路由端点（Schema 见 `backend/app/schemas/ai.py`）
- `GET /api/v1/ai/providers`、`POST /api/v1/ai/providers`、`PUT /api/v1/ai/providers/{id}`、`DELETE /api/v1/ai/providers/{id}`：渠道 CRUD（响应为 `AiProviderOut`，含 `has_credential: bool`，不含 `api_key`）。
- `POST /api/v1/ai/providers/{id}/test`：连通性、延迟、`vision_supported` 与 `json_mode_supported` 实测并更新 `capabilities_json`。
- `GET /api/v1/ai/routes`、`PUT /api/v1/ai/routes`：7 类任务（`ocr_question`/`ocr_annotations`/`parse_doc`/`explain_wrong`/`generate_variants`/`grade_politics`/`grade_english`）主备渠道与 `allow_remote_upload` 配置。
- `POST /api/v1/ai/ocr-question`（multipart `file`, `subject_code`, `confirm_remote_upload`）：截图/拍照识别为结构化题目草稿 `AiOcrQuestionOut`。
- `POST /api/v1/ai/ocr-annotations`（multipart `file`, `subject_code`, `confirm_remote_upload`）：识别纸质书页手绘方框/下划线/括号，返回全文、`annotations_json`（偏移严格合法 `0 <= start < end <= len`）、口诀与 `confusable_pairs_json`。
- `POST /api/v1/ai/parse-doc`（multipart `file`, `subject_code`, `confirm_remote_upload`）：非标准文档/扫描 PDF AI 拆题，同时创建与 M1 `import/confirm` 兼容的 `import_batch_id` 预览批。
- `POST /api/v1/ai/explain-wrong`、`POST /api/v1/ai/generate-variants`、`POST /api/v1/ai/grade-politics`、`POST /api/v1/ai/grade-english`。

---

## 7. 500 分制全真模拟考（M2，已锁定 Schema 与锁卷协议）

### 7.1 分科限时、版本锁定与超时自动锁卷协议
1. **组卷版本锁定**：`POST /api/v1/exams/papers/generate` 根据选定 `exam_profile`（默认 2027 理工 3：政治 100 分/60 分钟、英语 100 分/60 分钟、高数一 150 分/90 分钟、信息技术概论 150 分/90 分钟）抽取题目，**固化每题 `(question_id, question_version, score)`** 到 `ExamPaper.sections_json`。此后编辑题库不影响已生成试卷的题干与标准答案。
2. **交卷前严格盲卷**：`GET /api/v1/exams/sessions/{id}`、`POST /api/v1/exams/sessions/{id}/sections/{section_code}/start` 严格使用 `ExamQuestionBlindOut`，物理剔除答案、解析与采分点。
3. **分科独立计时与刷新恢复**：每科首次调用 `start` 写入服务端 `started_at` 与 `deadline_at = started_at + duration_min`；实时调用 `PUT .../draft` 持久化 `draft_answers`；页面刷新后通过 `GET /api/v1/exams/sessions/{id}` 与 `start`（幂等返回进行中科目的题目与已存草稿）无缝恢复剩余秒数与作答。
4. **超时自动锁卷**：当服务端检测到 `now > deadline_at`（在 `get_session`/`draft`/`submit` 任一入口触发），自动以已保存的 `draft_answers` 执行判分、置该科为 `auto_locked` 并落盘 `AttemptLog(mode="exam", exam_session_id=session.id)`（幂等键 `exam:{session_id}:{section_code}:{question_id}`），不再接受后续草稿修改。
5. **幂等交卷与成绩口径**：`POST .../submit` 携带 `client_submit_id`；同科重复提交返回 `duplicate: true` 且不重复记日志或递增错题；仅明确 `wrong` 写入 `wrong_book`，主观题 `essay`/`calc` 记 `pending_review` 并计入 `pending_manual_score`；成绩单 `GET .../report` 严格区分 `auto_graded_score` 与 `pending_manual_score`，未交卷科目 `items=[]` 防泄漏。

### 7.2 模拟考端点（Schema 见 `backend/app/schemas/exam.py`）
- `GET /api/v1/exams/papers`、`POST /api/v1/exams/papers/generate`
- `GET /api/v1/exams/sessions`、`POST /api/v1/exams/sessions`、`GET /api/v1/exams/sessions/{id}`
- `POST /api/v1/exams/sessions/{id}/sections/{section_code}/start`
- `PUT /api/v1/exams/sessions/{id}/sections/{section_code}/draft`
- `POST /api/v1/exams/sessions/{id}/sections/{section_code}/submit`
- `GET /api/v1/exams/sessions/{id}/report`

---

## 8. 计划、番茄钟、政策与打印导出（M3，开工前锁定详细 Schema）

- `GET/PUT /api/v1/plan`、`GET /api/v1/plan/today`（读取当前 `exam_profile` 的考试日期）。
- `POST /api/v1/focus/sessions`、`GET /api/v1/focus/stats`。
- `GET /api/v1/policy/admissions`：按年度、考生类别、联考组查询省控线、投档线、录取最低分与官方来源。
- `POST /api/v1/export/wrong-paper`：返回 `text/html` 或 `application/pdf` 可打印错题卷与独立答案页。
- `POST /api/v1/sync/lan/pull` & `POST /api/v1/sync/lan/push`：M3 桌面端与 iOS 端（Tauri `.ipa`）局域网增量进度同步协议（仅在用户手动开启局域网同步配对码时临时开放）。
