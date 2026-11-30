# 分期开发路线图与多 Agent 协作规范

## 1. 分阶段里程碑（每阶段可独立运行验收）

### M1：核心学习闭环（MVP，零 AI 依赖）
目标：纯离线单机即可稳定刷题、FSRS 科学记忆、错题复盘、按固定模板导入资料，并通过 `.zsb.json` 与同学安全共享题库。

- **基础设施与安全边界**：
  - FastAPI + SQLite + Alembic + React/Vite/Tailwind/shadcn 脚手架 + 一键启动脚本。
  - 默认仅绑定 `127.0.0.1`、同源代理、`Host` 与写请求 `Origin/Referer` 校验、上传体积限制、安全 Markdown/KaTeX 渲染与 CSP。
  - 主控维护 `backend/app/schemas/` -> 自动生成前端 `schema.d.ts`。
- **政策解耦与内置样例**：
  - `exam_profiles` 独立管理考试年度与联考组（内置“2026 历史参考：理工 3”与“2027 默认模板”，倒计时读取用户选定年度）。
  - 4 科样例考纲树、样例真题与记忆卡（每条标注 `source_ref`、`license`、`verification_status`）。
- **刷题与判分引擎**：
  - 按 6 种题型（`single`/`multiple`/`judge`/`fill`/`essay`/`calc`）实现精确判分、漏选/部分对与主观题待评；支持题目版本不可变快照与 `client_submission_id` 幂等提交。
  - 练习模式取题响应物理剔除答案/解析；背题模式不污染错题与热力图。
- **FSRS 科学记忆**：
  - FSRS-5 调度算法 + 本地时区换日点 + 逾期优先队列 + `client_review_id` 事务级幂等事件日志。
- **错题本与热力图**：
  - 仅明确判错（`wrong`）自动累加错题次数；热力图排除 `pending_review`，无作答章节显示“暂无数据”。
- **立体知识图谱与多维助记工作台（纯离线版）**：
  - 双视图一键切换：3D WebGL 立体星系知识图（旋转/缩放/光流连线/FSRS 遗忘预警脉冲染色）+ 点击平滑飞入 2.5D 立体背诵卡片。
  - 手动荧光笔三级划重点（框选关键词 / 下划线重点句 / 括号核心段）、三级渐进遮罩背诵、易混定语配对表、首字口诀、本地 Web Speech API 语音听背（挖空停顿 3 秒）、一键批量转 FSRS 卡片。
- **断点续学与进度记忆**：
  - 持久化 `user_workspace_state`（各科刷题进度、立体图谱停留节点、遮罩层级、活跃考试年度），重启自动恢复上次学习现场。
- **资料导入与 `.zsb.json` 共享包**：
  - 固定模板 `.md`/`.json`/`.xlsx`/纯文本 `.pdf` 两阶段预览 + 单事务原子写入（不含 AI 解析）。
  - `.zsb.json` 按 `uid` 重建跨表关联、自动去重，严格排除个人笔记/学习进度/凭据。

**M1 实测验收标准（三条硬性门禁）**：
1. **断网四科闭环与防泄漏**：断网完成四科样例练习（覆盖单选/多选/判断/填空/主观题），检查提交前取题接口响应不含答案、解析或采分点；各题型判分与自评逻辑正确。
2. **幂等与重启一致性**：使用相同幂等 ID 重复提交一次错题作答和一次 FSRS 复习评分，分别仅记录 1 条日志、错题次数与复习日期仅推进 1 次；重启前后端后，错题本、FSRS 队列、热力图统计（无作答章节显示“暂无数据”）以及断点续学状态（刷题位置/知识图聚焦节点/背诵遮罩）完全一致。
3. **共享包完整性、去重、回滚与隐私边界**：导出 `.zsb.json` 验证不含任何个人笔记、学习记录或凭据；导入空库后科目、考纲树、题目、卡片及跨表引用完整恢复；对已有库重复导入无重复记录；导入损坏/非法包失败后原库数据零变化。

---

### M2：多渠道 AI 增强与 500 分全真模拟考
> **M2 开工前置门禁**：开工前细化并锁定两项设计——(1) 模拟考分科截止（60/60/90/90 分钟）、版本锁定、草稿保存与超时自动锁卷协议；(2) AI 凭据存储（系统 `keyring`/环境变量）、远程渠道白名单、截图上传授权边界及 Ollama 目标模型视觉/JSON 能力实测。

- **多渠道 AI 路由引擎**：buddypool 主用 + Ollama 备用 + 严格授权边界切换 + 无网络自动离线降级。
- **AI 学习提效**：`Ctrl+V` 截图/拍照一键录题、AI 非标准文档解析（`parse-doc`）、错题追问讲解与变式题生成、政治采分点自测与英语作文批改。
- **AI 拍照识别书页勾画**：拍照/粘贴带方框、下划线、括号的纸质书页 -> 多模态 AI 提取全文与三级重点 -> 审校界面手动微调 -> 一键生成口诀、易混配对表、立体知识图与 FSRS 卡片。
- **Windows 原生桌面软件（Tauri 2）**：打包独立 `.exe` 安装包，内置随应用启停的本地服务，数据持久化到本机用户目录（`%APPDATA%/Zsb`）。
- **500 分制全真模拟考**：分科独立计时、刷新恢复、幂等交卷、区分已判得分与待评分值的成绩单。
- **高数做题辅助**：轻量化 Canvas 草稿板 + 高数一高频公式速查弹窗。

---

### M3：备考提效与河北政策工具
> **M3 开工前置门禁**：开工前细化河北历年分数线数据口径（明确区分省控线、投档线、录取最低分与考生类别/联考组/官方来源）。若后续推进公网部署，须另立公网安全专项（对象级授权、租户隔离、PostgreSQL 迁移验证）。

- **河北政策与志愿参考**：专业对照表查询、公办/民办院校库、三类分数线对比与目标分差距追踪。
- **每日学习计划与倒计时**：基于用户选定 `exam_profile` 的考试日期自动拆解每日刷题与背诵任务。
- **番茄钟与专注统计**：按科目统计时长、正确率趋势与可导出打卡卡片。
- **信息技术交互演练器**：进制转换、原反补码、子网划分、布尔运算实时出题与分步演示。
- **错题导出可打印 PDF 试卷**：勾选错题生成带公式排版的打印卷与独立答案页。
- **考前 30 天冲刺急救模式**：过滤已掌握内容，聚焦高频错题与高权重薄弱考点。
- **iOS 原生软件（`.ipa`）与局域网同步**：配置 GitHub Actions `macos-latest` 自动构建 Tauri 2 未签名 `.ipa`（供自签安装），iOS 端采用 Tauri SQLite 插件本地存进度，支持通过配对码与电脑端局域网一键增量同步。

---

## 2. 多 Agent 并行开发分工与模型选型规范

> **模型选型硬规则**：具体到每个 Agent 在不同任务下使用的模型与推理档位，统一遵循根目录 [AGENTS.md](../AGENTS.md) 中的《多 Agent 协作与模型选型矩阵》（例如：UI/UX 与 3D 动效必须使用高审美档位并先执行 `ui-ux-pro-max`；后端事务/测试使用 Codex 高推理档；种子数据交由 DSH 配合 `validate_seed.py` 校验）。

### 2.1 阶段零（主控 Agent 串行锁定）
并行启动前，由主控 Agent 先完成并锁定：
1. `backend/app/models/` 与 `backend/app/schemas/`（数据表、判分与导出契约）
2. `backend/app/main.py` 安全中间件与全局异常规范
3. 导出 `openapi.json` 并生成 `frontend/src/api/schema.d.ts`

### 2.2 并行 Agent 角色与独占目录

| Agent 角色 | 独占写入目录 | 职责 |
| :--- | :--- | :--- |
| **Backend-Core Agent** | `backend/app/routers/{exam_profiles,subjects,questions,practice,wrong_book,flashcards,import_export}.py`、`backend/app/services/` | 判分引擎、版本快照、FSRS-5 幂等调度、热力图、固定模板与 `.zsb.json` 事务导入导出 |
| **Seed-Data Agent** | `backend/seed_data/` | 2026 历史参考考纲、四科样例题与记忆卡（含出处、许可、核实状态） |
| **Frontend-Core Agent** | `frontend/src/pages/{Dashboard,Practice,Flashcards,WrongBook,KnowledgeGraph,ImportExport}/`、`frontend/src/components/` | 安全 Markdown/KaTeX 渲染、3D/2.5D 立体知识图谱与多维背诵工作台、刷题/背题页、FSRS 复习、热力图、断点续学恢复、导入导出 UI |
| **QA-Verify Agent** | `backend/tests/` | 编写 Pytest（含幂等、断网防泄漏、事务回滚、安全头/Origin 校验）并执行 M1 三条实测验收 |
| **Backend-AI / Ext Agents（M2/M3）** | `backend/app/ai/`、`backend/app/routers/{ai,exams,policy,plan}.py`、`frontend/src/pages/{MockExam,AiTools,Policy,PlanFocus,ItLab,Sprint}/` | M2/M3 阶段按独立目录并行开发 |

### 2.3 冲突防线规则
1. 子 Agent **禁止修改** `docs/API_CONTRACT.md`、`backend/app/models/`、`backend/app/schemas/`；需变更契约时回报主控统一更新并重新生成前端类型。
2. `backend/app/main.py` 路由注册与 `frontend/src/App.tsx` 菜单聚合由主控在集成阶段统一合并。
3. 阶段收口必须一次性跑通 `pytest` + `npm run build` + M1 三条实测验收项。
