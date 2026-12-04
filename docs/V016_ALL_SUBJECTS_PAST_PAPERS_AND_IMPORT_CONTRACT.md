# ZSB Studio v0.16.0 Stage-0 契约：全四科历年真题与专门题型扩充 + AI 真题拆题自动打标

> **状态**: Stage-0 锁定（三方并行开发唯一事实源）
> **基线**: `v0.15.0` (`d1a36a0`)
> **架构铁律**:
> 1. **零新增数据库表**，沿用 `questions.tags_json` 的 `"题型:<pattern>"` 与 `"真题:<paper_key>"` 约定。
> 2. **零新增顶层导航**，在现有 `ImportExportPage`（AI 拆题入库页）增量扩展历年真题卷名与自动题型打标预览。
> 3. **双端同源**：Windows FastAPI 后端 (`POST /api/v1/ai/parse-doc`) 与前端 AI 号池 (`parseDocViaPool`) 在参数、标签规范化与输出结构上完全对齐。

---

## 1. Track A（Codex）契约：AI 拆题自动打标（后端 + AI 号池 + 单测）

### 1.1 后端 `POST /api/v1/ai/parse-doc` (`backend/app/routers/ai.py`)

**新增可选 Form 字段（完全向后兼容）：**
- `paper_key: str | None = Form(None)`：用户填写的真题卷名（如 `2025河北高数一` 或 `真题:2025河北高数一`）。后端清洗为标准标签 `"真题:<clean_key>"`（去除首尾空白、去重前缀 `"真题:"`、最长 64 字符；空串视为 `None`）。
- `auto_tag_patterns: bool = Form(True)`：是否启用专门题型自动匹配与规范化。

**题型字典加载与后处理模块（新增 `backend/app/services/pattern_tagging.py`）：**
- 从 `frontend/src/data/patternTaxonomy.json`（按仓库相对路径加载，兼容从 `backend/` 或仓库根运行；若文件缺失降级为空列表）读取指定 `subject_code` 的全部合法 `patterns: list[str]`。
- 提供纯函数 `load_subject_patterns(subject_code: str) -> list[str]`。
- 提供纯函数 `normalize_paper_tag(paper_key: str | None) -> str | None`：
  - `None` 或全空白 -> `None`
  - 去掉前导 `"真题:"` 或 `"真题："` 后非空 -> 返回 `f"真题:{clean[:64]}"`
- 提供纯函数 `enrich_question_tags(tags: list[str], *, subject_code: str, stem_md: str = "", analysis_md: str = "", paper_key: str | None = None, auto_tag_patterns: bool = True) -> list[str]`：
  1. 去重保序清洗原始 `tags`（忽略空字符串）。
  2. 若 `paper_key` 有效，确保 `normalize_paper_tag(paper_key)` 存在于结果 `tags` 中（不重复添加）。
  3. 若 `auto_tag_patterns=True` 且该科目存在合法 `patterns`：
     - 将已存在的 `"题型：xxx"`（全角冒号）规范为 `"题型:xxx"`。
     - 若模型输出的某个 `"题型:<val>"` 在合法 `patterns` 中，直接保留。
     - 若模型输出了非标准 `"题型:<val>"` 或完全未输出 `"题型:"` 标签，执行**确定性关键词匹配**：基于 `tags` + `stem_md` + `analysis_md` 与合法 `patterns` 做子串/字符重叠度匹配（阈值 >= 2 个有效中文/英文词元命中），命中最高分则补齐 `"题型:<matched_pattern>"`；若已有合法 `"题型:"` 标签则不覆盖。
  4. 返回去重保序的 `list[str]`。

**Prompt 增强 (`backend/app/ai/prompts.py`)：**
- `parse_doc` 调用 `prompts.build("parse_doc", ...)` 时，若传入 `allowed_patterns: list[str]`（非空），在输入上下文中注入 `allowed_patterns`，并在指令中要求：每道题在 `tags` 中至少标注一个 `"题型:<pattern>"`（必须从 `allowed_patterns` 中选择最贴合的一项）；若传入 `paper_tag`，同时要求标注该真题标签。
- 无论模型是否完全遵守，后端在构建 `document_package` 前**必须**对 `output.questions_preview` 中每道 `draft` 调用 `enrich_question_tags(...)` 兜底规范化，确保 `output.questions_preview` 与 `importers.preview()` 写入临时批次的 `tags` 一致。

### 1.2 前端 AI 号池对齐 (`frontend/src/lib/aiPoolTasks.ts` & `frontend/src/api/endpoints.ts`)

- 新增纯函数工具 `frontend/src/lib/patternTagging.ts`（直接静态 import `frontend/src/data/patternTaxonomy.json`）：
  - `getSubjectPatterns(subjectCode: string): string[]`
  - `normalizePaperTag(paperKey?: string | null): string | null`
  - `enrichQuestionTags(tags: string[], options: { subjectCode: string; stemMd?: string; analysisMd?: string; paperKey?: string | null; autoTagPatterns?: boolean }): string[]`
  - 逻辑与后端 `pattern_tagging.py` 保持一致。
- 扩展 `parseDocViaPool(file: File, subjectCode: string, options?: { paperKey?: string | null; autoTagPatterns?: boolean }): Promise<AiParseDocOut>`：
  - 将 `allowed_patterns` 注入 prompt；对返回的每道 `questionDraft` 调用 `enrichQuestionTags` 规范化 `tags`。
- 扩展 `frontend/src/api/endpoints.ts` 中的 `api.parseDocWithAi`（在线 + `poolAiApi` 双通道）：
  ```ts
  parseDocWithAi: (
    file: File,
    subjectCode = "math1",
    confirmRemoteUpload = false,
    options?: { paperKey?: string | null; autoTagPatterns?: boolean },
  ) => Promise<AiParseDocOut>
  ```
  - 在线通道：当 `options?.paperKey` 非空时追加 `fd.append("paper_key", options.paperKey)`；追加 `fd.append("auto_tag_patterns", String(options?.autoTagPatterns ?? true))`。
  - 号池通道：透传 `options` 给 `parseDocViaPool`。

### 1.3 Track A 验收测试
- 新增 `backend/tests/test_v016_past_paper_import.py`，覆盖：
  1. `normalize_paper_tag`（空串、普通卷名、重复前缀、全角冒号）。
  2. `enrich_question_tags`（保留合法 `题型:`、修正全角冒号、无标签时根据题干/解析确定性补齐合法 `题型:`、自动附带 `真题:<paper_key>` 且不重复）。
  3. `POST /api/v1/ai/parse-doc` 端到端 Mock AI 测试：传入 `paper_key="2025河北高数一"` + `auto_tag_patterns=true`，验证返回的 `questions_preview` 与后续 `POST /api/v1/import/commit` 入库后的 `questions.tags_json` 均含 `"真题:2025河北高数一"` 与合法 `"题型:<pattern>"`，且能被 `GET /api/v1/exams/past-papers` 立即检出。
- 运行 `pytest backend/tests/test_v016_past_paper_import.py` 与全量 `pytest` 全部通过。

---

## 2. Track B（DSH）契约：英语 / 政治 / 信息技术三科历年真题与专门题型种子包 + 校验脚本

### 2.1 产出文件清单（3 个种子包 + 1 个校验脚本）
1. `data/seeds/v016_english_patterns_and_past_papers.zsb.json`
2. `data/seeds/v016_politics_patterns_and_past_papers.zsb.json`
3. `data/seeds/v016_it_intro_patterns_and_past_papers.zsb.json`
4. `scripts/validate_v016_contract.py`

> **注意**：`frontend/src/data/patternTaxonomy.json` 已包含 `english`（16 个题型）、`politics`（20 个题型）、`it_intro`（24 个题型），**禁止随意改动已有 `node_uid` 或删除已有题型**；所有新题的 `"题型:<pattern>"` 必须 100% 严格命中 `frontend/src/data/patternTaxonomy.json` 中对应科目的 `patterns` 列表。

### 2.2 每个种子包的题量与真题卷结构（硬指标）

每个科目包至少 **80 题**（三科合计 >= 240 题），分为两部分：
1. **3 套河北专升本历年真题模拟卷（每套 >= 15 题，共 >= 45 题）**：
   - `english`：`真题:2024河北英语`、`真题:2023河北英语`、`真题:2022河北英语`（每套 >= 15 题，覆盖词汇短语、时态从句、阅读理解、翻译/写作等）
   - `politics`：`真题:2024河北政治`、`真题:2023河北政治`、`真题:2022河北政治`（每套 >= 15 题，覆盖马哲、毛中特、习思想、时政，含单选/多选/判断/简答或材料分析）
   - `it_intro`：`真题:2024河北信息`、`真题:2023河北信息`、`真题:2022河北信息`（每套 >= 15 题，覆盖进制补码、硬件OS、网络子网、SQL范式、复杂度与数据结构）
2. **专门题型专项巩固题（每科 >= 35 题）**：
   - 覆盖该科目在 `patternTaxonomy.json` 中的**全部** `patterns`（每个 pattern 在整包内累计至少 **3 题**，确保薄弱题型专项刷题有足够题量）。
3. **标签硬规则**：
   - 每道题的 `tags` **必须**包含至少 1 个 `"题型:<pattern>"`（严格匹配 `patternTaxonomy.json` 对应科目）。
   - 真题卷题目**必须**额外包含对应的 `"真题:<paper_key>"`（如 `"真题:2024河北英语"`）。
   - `uid` 必须全局唯一且格式统一，如 `q-v016-english-2024-01`、`q-v016-english-drill-01`。

### 2.3 `knowledge_nodes` 层级硬铁律（v0.15 踩坑防复发！）

`importers.apply_package()` 会严格校验 `level == 2` 节点的 `parent_uid` 必须指向同包或库中存在的 `level == 1` 父节点。因此，**每个 `.zsb.json` 的 `knowledge_nodes` 数组必须先列出所有 `level: 1` 父节点（`parent_uid: null`），再列出所有 `level: 2` 子节点并填写精确 `parent_uid`**，精确映射如下：

- **`english`**：
  - `node-english-ch1` (`level: 1`, `parent_uid: null`, `核心词汇`) -> `node-english-ch1-s1`, `node-english-ch1-s2`
  - `node-english-ch2` (`level: 1`, `parent_uid: null`, `语法结构`) -> `node-english-ch2-s1`, `node-english-ch2-s2`
  - `node-english-ch3` (`level: 1`, `parent_uid: null`, `阅读理解`) -> `node-english-ch3-s1`, `node-english-ch3-s2`
  - `node-english-ch4` (`level: 1`, `parent_uid: null`, `翻译与写作`) -> `node-english-ch4-s1`, `node-english-ch4-s2`
- **`politics`**：
  - `node-politics-ch1` (`level: 1`, `parent_uid: null`, `马克思主义哲学`) -> `node-politics-ch1-s1`, `node-politics-ch1-s2`, `node-politics-ch1-s3`, `node-politics-ch1-s4`
  - `node-politics-ch2` (`level: 1`, `parent_uid: null`, `毛泽东思想和中国特色社会主义理论体系概论`) -> `node-politics-ch2-s1`, `node-politics-ch2-s2`
  - `node-politics-ch3` (`level: 1`, `parent_uid: null`, `习近平新时代中国特色社会主义思想`) -> `node-politics-ch3-s1`, `node-politics-ch3-s2`
  - `node-politics-ch4` (`level: 1`, `parent_uid: null`, `时事政治与形势政策`) -> `node-politics-ch4-s1`, `node-politics-ch4-s2`
- **`it_intro`**：
  - `node-it-ch1` (`level: 1`, `parent_uid: null`, `数制与编码`) -> `node-it-ch1-s1`, `node-it-ch1-s2`, `node-it-ch1-s3`
  - `node-it-ch2` (`level: 1`, `parent_uid: null`, `计算机硬件与操作系统`) -> `node-it-ch2-s1`, `node-it-ch2-s2`
  - `node-it-ch3` (`level: 1`, `parent_uid: null`, `计算机网络与子网划分`) -> `node-it-ch3-s1`, `node-it-ch3-s2`
  - `node-it-ch4` (`level: 1`, `parent_uid: null`, `数据库与SQL`) -> `node-it-ch4-s1`, `node-it-ch4-s2`
  - `node-it-ch5` (`level: 1`, `parent_uid: null`, `算法与数据结构基础`) -> `node-it-ch5-s1`, `node-it-ch5-s2`, `node-it-ch5-s3`

### 2.4 题目 `q_type` 与 `answer_json` 格式规范
参考 `data/seeds/v015_math1_patterns_and_past_papers.zsb.json` 与 `scripts/validate_seed.py`：
- `single`：`options_json: {"A": "...", "B": "...", "C": "...", "D": "..."}`，`answer_json: {"correct": "A"}`
- `multiple`：`options_json: {"A": "...", ...}`，`answer_json: {"correct": ["A", "C"]}`
- `judge`：`options_json: null`，`answer_json: {"correct": true}`（或 `false`）
- `fill`：`options_json: null`，`answer_json: {"blanks": [{"acceptable": ["答案1", "等价写法"]}]}`
- `short_answer` / `essay` / `calculation`：`options_json: null`，`answer_json: {"reference_md": "...", "scoring_points": [{"keyword": "...", "score": 2}]}`，`scoring_points_json: [{"keyword": "...", "score": 2}]`

### 2.5 `scripts/validate_v016_contract.py` 校验项
脚本退出码为 `0` 方算通过，必须校验：
1. 3 个 `.zsb.json` 存在、UTF-8 可解析、通过 `scripts/validate_seed.py` 等价结构校验。
2. 每个包中 `knowledge_nodes` 的 `level: 2` 节点都具备合法 `parent_uid` 且父节点在同包内存在且为 `level: 1`。
3. 全部 `uid` 跨 3 个包全局唯一，不与 `v015_math1_patterns_and_past_papers.zsb.json` 冲突。
4. 每科 >= 80 题，3 套历年真题每套 >= 15 题（共 9 套真题卷）。
5. 每道题的 `"题型:<pattern>"` 100% 命中 `frontend/src/data/patternTaxonomy.json`，且三科每个 pattern 在对应包内覆盖 >= 3 题。
6. 所有题目的 `q_type` 与 `answer_json` / `options_json` 严格合规。

---

## 3. Track C（Antigravity 主控）契约：UI 接线、导库与 v0.16.0 发布

待 Track A 与 Track B 交付验收通过后，由 Antigravity 执行：
1. 在 `frontend/src/pages/ImportExportPage.tsx` 的 AI 拆题卡片中增加：
   - 可选输入框：**真题卷名**（placeholder 如 `可选，如 2025河北高数一`）
   - 开关：**自动匹配专门题型标签**（默认开启）
   - 拆题预览列表中展示每题的 `题型:` 与 `真题:` 标签徽章（复用 `--zsb-*` 令牌）。
2. 将 3 个 `v016_*.zsb.json` 种子包导入本机生产库 `%APPDATA%\Zsb\zsb.db` 并核对新增题数。
3. 升级版本至 `0.16.0`，跑全量校验门禁（`validate_v016_contract.py`、`validate_seed.py`、`pytest`、`npm run build`、`validate_platform_isolation.py`）。
4. `git add -f data/seeds/v016_*.zsb.json` 提交推送 `main` + `v0.16.0`，等待 OTA / IPA CI 全绿并热推本机 Windows 桌面端。
