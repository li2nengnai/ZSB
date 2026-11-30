# 河北专升本学习助手（ZSB）架构设计文档

## 1. 项目定位与政策版本建模

面向河北省普通专升本考生的实用型学习与备考平台。首期聚焦**公共课 + 理工 3 类（软件技术/计算机相关专业）**，数据结构支持无痛扩展至河北全部 10 大类、各联考组及未来考试年度。

### 1.1 考试年度、联考组与科目解耦

> **重要说明**：2026 年 4 月 18 日考试时间已过，文档中的 **2026 年规则标为历史参考版本（`historical`）**。系统将**考试年度、联考组、考纲版本**与**科目**解耦，倒计时与模拟考规则读取用户当前选定年度的配置（如 `2027` 或自定义日期）。

- **已核实事实（2026 历史参考版本）**：河北普通专升本理工 3 四科总分 500 分，分科满分与考试时长如下；**理工 3 与理工 4 考试科目和时长完全相同，仅志愿填报分组不同**。
- **待核实项（标注 `unverified`）**：完整官方考试说明尚未取得，当前文档及内置种子数据中涉及的具体题型细分、主观题采分点、考纲章节权重均标记为 `unverified`，待对照官方考试说明持续校准。

| 类别 | 科目代码 | 科目名称 | 满分 | 考试时长 | 备注 |
| :--- | :--- | :--- | :---: | :---: | :--- |
| 公共课（200分） | `politics` | 政治 | 100 | 60 分钟 | 客观题 + 主观题（具体题型待核实） |
| 公共课（200分） | `english` | 英语 | 100 | 60 分钟 | 词汇/阅读/翻译/写作（具体题型待核实） |
| 专业综合（300分） | `math1` | 高等数学（一） | 150 | 90 分钟 | 理工 3 / 理工 4 共用科目 |
| 专业综合（300分） | `it_intro` | 信息技术概论 | 150 | 90 分钟 | 理工 3 / 理工 4 共用科目 |

### 1.2 内置样例数据合规要求

所有内置种子题目、考纲摘要与记忆卡片必须显式记录：
- `source_ref`：来源说明（如“自编样例”“2026 河北报考公告整理”）
- `license`：分发许可（如 `CC-BY-4.0`、`CC0-1.0`、`local-personal-only`）
- `verification_status`：`verified`（已核对官方）或 `unverified`（待核实）

---

## 2. 技术栈与类型单一来源

| 层级 | 选型 | 选型理由 |
| :--- | :--- | :--- |
| **前端** | React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui + Three.js（3D 知识图） | 生态成熟，KaTeX 公式、3D WebGL 立体图谱、2.5D 动效卡片、Canvas 草稿板、PWA 易集成 |
| **跨端软件外壳** | Tauri 2（M2 打包 Windows `.exe`；M3 经 GitHub Actions 构建 iOS 未签名 `.ipa`） | 轻量原生桌面/移动壳，共用一套 React 代码，数据持久化到本机应用目录；iOS 端使用 Tauri SQLite 插件本地存进度并与桌面端局域网同步 |
| **前端状态与请求** | Zustand + TanStack Query + React Router | 轻量、服务端状态缓存自动管理 |
| **后端** | FastAPI (Python 3.12+) + Pydantic v2 | 自动导出 OpenAPI 3.1 契约，PDF/Excel/FSRS 生态强 |
| **契约类型生成** | 主控维护 `backend/app/schemas/` -> `openapi.json` -> `openapi-typescript` | 单一类型源，防止多 Agent 并行开发产生前后端类型漂移 |
| **数据库与迁移** | SQLite + SQLAlchemy 2.0 (async) + Alembic | 单机零配置单文件存储，表结构预留 `user_id` |
| **记忆算法** | FSRS-5 | 复习留存率更优，配合事件日志实现幂等调度 |

---

## 3. 本地部署与安全边界（M1 必须落实）

单机免登录模式仍需落实明确的安全边界（当前为设计要求，M1 完工时逐项实测验证）：

1. **回环地址隔离**：后端默认仅绑定 `127.0.0.1`（禁止默认 `0.0.0.0`），前端构建产物与 API 同源提供服务（开发期通过 Vite 同源代理）。
2. **Host 与来源校验**：后端中间件校验 `Host` 白名单（`127.0.0.1` / `localhost`），并对所有写请求（`POST`/`PUT`/`PATCH`/`DELETE`）校验 `Origin` / `Referer` 同源，防御 DNS Rebinding 与跨站本地请求攻击。
3. **外部导入防护**：所有上传文件视为不可信外部输入。强制限制文件体积（MD/JSON/Excel <= 10 MB，PDF <= 20 MB）、单次导入条目数（<= 5000 条）与解压/解析展开比例（防 Zip Bomb / 恶意 OOXML 实体扩展）。
4. **前端渲染安全**：
   - Markdown 渲染禁止原始 HTML（禁用 `rehype-raw`），仅允许安全协议链接（`http:`/`https:`），拦截 `javascript:`、`data:` 等协议。
   - KaTeX 启用严格模式：`trust: false`、`maxExpand: 1000`、`maxSize: 10`，禁用不可信宏。
   - 响应头配置严格 CSP（`default-src 'self'; img-src 'self' data: blob:;`），禁止渲染题目时自动加载任何外部网络图片、脚本或字体。
5. **后续公网演进说明**：数据表预留 `user_id` 仅为数据结构前提，**不等于公网就绪**。未来若上公网，必须单独规划并逐项验证：JWT/Session 认证、全端点对象级授权校验（防 IDOR）、多用户数据隔离测试、PostgreSQL 迁移演练与速率限制。

---

## 4. 目录结构规划

```text
Zsb/
├── docs/                       # 架构、API 契约、路线图与多 Agent 规范
├── backend/
│   ├── app/
│   │   ├── main.py             # 入口、安全中间件、全局异常处理、路由注册
│   │   ├── config.py           # 仅回环绑定配置、文件体积上限、时区默认值
│   │   ├── database.py         # SQLAlchemy 异步引擎与会话
│   │   ├── models/             # ORM 模型（主控锁定）
│   │   ├── schemas/            # Pydantic v2 契约模型（主控锁定）
│   │   ├── routers/            # API 路由（按模块拆分）
│   │   ├── services/           # 判分引擎、FSRS、热力图、导入导出、模拟考
│   │   └── ai/                 # [M2] 多渠道 AI 路由与凭据读取
│   ├── alembic/                # 数据库迁移脚本
│   ├── seed_data/              # 2026 历史参考考纲、四科样例（含出处/许可）
│   └── tests/                  # Pytest 单元、集成与安全边界测试
├── frontend/
│   ├── src/
│   │   ├── api/                # 由 openapi.json 生成的 schema.d.ts 与请求封装
│   │   ├── stores/             # Zustand 状态
│   │   ├── components/         # 安全 Markdown/KaTeX 渲染器、草稿板、公式弹窗
│   │   ├── pages/              # 各业务页面
│   │   └── utils/              # 本地计算工具（含 M3 信息技术演练器）
│   └── public/                 # PWA manifest 与本地静态资源
└── scripts/                    # 一键启动与 OpenAPI 类型生成脚本
```

---

## 5. 核心数据模型设计

所有用户行为表均包含 `user_id`（单机默认 `default_user`）。

### 5.1 政策配置、科目与考纲树
- `exam_profiles`：`id`, `uid`, `exam_year` (如 `2026`/`2027`), `joint_group` (如 `ligong3`/`ligong4`), `syllabus_version`, `exam_date`, `policy_status` (`historical`/`active`/`custom`), `subject_configs_json` (各科满分与时长映射), `is_default`
- `subjects`：`id`, `code` (`politics`/`english`/`math1`/`it_intro`), `name`, `category` (`common`/`professional`), `sort_order`
- `knowledge_nodes`：`id`, `uid` (稳定跨包引用键), `subject_id`, `parent_id`, `title`, `level`, `weight` (1-5), `verification_status`, `summary_md`, `sort_order`

### 5.2 题库、题目版本与幂等作答
- `questions`：`id`, `uid` (稳定跨包引用键), `subject_id`, `node_id`, `q_type` (`single`/`multiple`/`judge`/`fill`/`essay`/`calc`), `current_version` (整数，从 1 递增), `stem_md`, `options_json`, `answer_json`, `analysis_md`, `scoring_points_json`, `difficulty` (1-5), `source_ref`, `license`, `verification_status`, `content_hash`, `tags_json`, `created_at`, `updated_at`
- `question_versions`：`id`, `question_id`, `version`, `snapshot_json`（保存该版本的题干、选项、标准答案、解析、采分点不可变快照）, `created_at`
  - 规则：编辑 `questions` 任一内容/答案字段时，`current_version + 1` 并写入新的 `question_versions` 快照；历史作答永远按当时 `question_version` 解释。
- `attempt_logs`：`id`, `user_id`, `client_submission_id` (UUID，唯一约束 `(user_id, client_submission_id)`), `question_id`, `question_version`, `mode` (`practice`/`exam`/`review`/`sprint`), `exam_session_id`, `user_answer_json`, `grading_status` (`correct`/`partial`/`wrong`/`pending_review`), `score_obtained`, `max_score`, `time_spent_sec`, `created_at`
- `wrong_book`：`id`, `user_id`, `question_id`, `wrong_count`, `mastery_status` (`unmastered`/`reviewing`/`mastered`), `user_note_md`, `last_wrong_at`, `updated_at`
  - 规则：仅当 `grading_status == "wrong"` 时递增 `wrong_count` 并写入/置为 `unmastered`；`partial` 与 `pending_review` 不自动加错题次数。

### 5.3 FSRS 科学记忆卡片（状态 + 幂等事件日志）
- `flashcards`：`id`, `uid` (稳定跨包引用键), `user_id`, `subject_id`, `node_id`, `card_type` (`basic`/`cloze`/`mnemonic`/`vocab`), `front_md`, `back_md`, `mnemonic_hint`, `source_question_id`, `source_ref`, `license`, `tags_json`
- `fsrs_states`：`id`, `user_id`, `card_id`, `stability`, `difficulty`, `elapsed_days`, `scheduled_days`, `reps`, `lapses`, `state` (`new`/`learning`/`review`/`relearning`), `due_at`, `last_review_at`
- `fsrs_review_logs`：`id`, `user_id`, `client_review_id` (UUID，唯一约束 `(user_id, client_review_id)`), `card_id`, `rating` (1-4), `prev_state_json`, `next_state_json`, `reviewed_at`
  - 规则：每次复习提交在同一数据库事务内写入 `fsrs_review_logs` 并更新 `fsrs_states`；相同 `client_review_id` 重试直接返回已有结果，不重复推进 `due_at`。

### 5.4 立体知识图谱、勾画整理与断点续学记忆（M1 纯离线基础 + M2 AI 识图增强）
- `knowledge_notes`：`id`, `uid`, `subject_id`, `node_id`, `title`, `raw_text_md`, `annotations_json`（三级勾画区间与文本：`box` 框选关键词、`underline` 下划线重点句、`bracket` 括号核心段）, `mnemonic_text`（首字口诀/谐音）, `confusable_pairs_json`（易混定语-概念配对数组，如 `[{"attr":"最鲜明品格","concept":"人民性"}]`）, `source_ref`, `license`, `verification_status`, `updated_at`
- `knowledge_edges`：`id`, `uid`, `subject_id`, `source_node_id`, `target_node_id`, `relation_type` (`contains`/`contrasts`/`causes`/`mnemonic_group`), `label`
  - 立体图谱双视图：3D WebGL 立体星系知识图（旋转/缩放/连线光流/按 FSRS 遗忘预警脉冲染色）+ 点击节点平滑飞入聚焦 2.5D 立体背诵卡片。
  - 多维助记：三级渐进遮罩（Lv1 框选词 -> Lv2 重点句 -> Lv3 盲背）、易混定语配对表、首字口诀、本地 Web Speech API 听背（挖空停顿 3 秒）、主动回忆关键词命中校验、一键转 FSRS 卡片。
- `user_workspace_state`：`id`, `user_id`（唯一约束）, `active_profile_id`, `last_route`, `practice_cursors_json`（各科刷题断点位置）, `graph_camera_state_json`（立体知识图上次聚焦节点与视角）, `study_mask_state_json`（各整理稿当前背诵遮罩层级）, `updated_at`
  - 规则：软件每次启动自动读取 `user_workspace_state` 恢复进度，并提供“继续上次学习”入口，确保绝不每次打开重置。

### 5.5 统计边界明确定义
- **FSRS 队列规则**：“今日”按用户配置的本地时区与换日点计算（默认 `Asia/Shanghai`、`04:00` 换日）。逾期卡（`due_at < today_cutoff`）按逾期时长降序优先入队，新卡受每日新卡上限控制，不挤占逾期复习。
- **错题本规则**：独立管理题目的重做与掌握标记（`unmastered`/`reviewing`/`mastered`），不直接篡改 FSRS 卡片调度。
- **热力图规则**：按考纲节点聚合有效已判分作答（仅统计 `correct`/`partial`/`wrong`，排除 `pending_review` 与背题浏览）；节点无有效作答时返回 `status: "no_data"`、`mastery_rate: null`（前端显示“暂无数据”，不按 0% 处理）。

### 5.6 M2 模拟考模型（M2 开工前锁定细节）
- `exam_papers`：`id`, `title`, `exam_profile_id`, `mode` (`single_subject`/`full_4_subjects`), `sections_json`（每科独立 `duration_min`、`total_score`、锁定题目 `question_id + question_version + score`）
- `exam_sessions`：`id`, `user_id`, `paper_id`, `status` (`in_progress`/`submitted`/`expired`), `section_states_json`（每科独立开始/截止/提交时间戳与草稿答案，支持刷新恢复与超时自动锁卷）, `auto_graded_score`, `pending_manual_score`, `submitted_at`

### 5.7 M2 多渠道 AI 配置与凭据安全（M2 开工前锁定细节）
- `ai_providers`：`id`, `name`, `base_url`（远程强制 `https://` 且受白名单校验；本地允许 `http://127.0.0.1` / `localhost`）, `provider_type` (`openai_compat`/`ollama`), `credential_ref`（**禁止在数据库存明文或混淆 Key**，改为系统凭据库 `keyring` 键名或环境变量名 `env:BUDDYPOOL_API_KEY`）, `is_remote`, `models_json`, `priority`, `enabled`
- `ai_task_routes`：`task_type`, `primary_provider_id`, `fallback_provider_id`, `model_override`, `allow_remote_upload`（截图/文档上传远程渠道必须显式授权；主备切换严格遵守同一授权边界，禁止未授权时从本地回退至远程）
- 说明：读取接口、日志与导出永不返回 API Key；Ollama 的 OpenAI 兼容接口仅覆盖部分协议能力，视觉与严格 JSON 输出需在 M2 开工前按目标模型实测验证。

### 5.8 M3 计划、专注与政策参考模型（M3 开工前锁定细节）
- `study_plans`：`id`, `user_id`, `exam_profile_id`, `target_scores_json`, `daily_question_goal`, `daily_card_goal`, `timezone`, `day_rollover_hour`
- `focus_sessions`：`id`, `user_id`, `subject_id`, `duration_min`, `mode`, `completed_at`
- `hebei_admission_records`：`id`, `exam_year`, `student_category` (`regular`/`veteran`/`poverty` 等), `joint_group` (`ligong3`/`ligong4` 等), `school_name`, `school_type` (`public`/`private`), `major_name`, `control_line`（省控制线）, `dispatch_line`（投档线）, `admission_min_score`（录取最低分）, `plan_count`, `mapped_junior_majors_json`, `official_source_url`
