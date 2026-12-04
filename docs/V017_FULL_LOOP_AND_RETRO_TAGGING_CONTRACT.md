# ZSB Studio v0.17.0 Stage-0 契约：旧题回填 + 2020–2021 真题扩充 + 模考题型复盘 + 今日提分闭环 + 全入口自动打标

> **状态**: Stage-0 锁定（三方并行开发唯一事实源）
> **基线**: `v0.16.0` (`429ec0a`)
> **架构铁律**:
> 1. **零新增数据库表**，继续复用 `questions.tags_json` 的 `"题型:<pattern>"` 与 `"真题:<paper_key>"`。
> 2. **零新增顶层导航**，所有新 UI 增量嵌入现有 `DashboardPage`、`MockExamPage` 与导入工作台。
> 3. **双端同源**：Windows FastAPI 后端与 iOS 离线引擎 (`frontend/src/lib/offlineEngine/index.ts`) 输出完全一致。

---

## 1. Track A（Codex）契约：回填脚本 + 模考题型复盘引擎 + 全入口自动打标 + 自动化测试

### 1.1 旧题库批量回填 `题型:` 标签脚本 (`scripts/backfill_pattern_tags.py`)
- CLI 参数：
  - `--db <path>`：目标 SQLite 数据库路径，默认 `%APPDATA%\Zsb\zsb.db`（Windows）或 `backend/zsb.db`。
  - `--dry-run`：仅统计与打印回填前后覆盖率，不写库。
- 匹配策略（复用 `backend/app/services/pattern_tagging.py`，可按需扩展辅助函数）：
  1. 扫描 `questions` 表（联查 `subjects.code` 及 `knowledge_nodes.uid` / `knowledge_nodes.title`）。
  2. 已包含合法 `"题型:<pattern>"`（存在于 `frontend/src/data/patternTaxonomy.json`）的题目直接跳过（幂等）。
  3. 对缺少合法 `"题型:"` 标签的题目：
     - 先调用 `enrich_question_tags`（传入 `tags + [node_title]`, `stem_md`, `analysis_md`）尝试关键词匹配。
     - 若仍未命中且该题 `node_uid` 精确命中 `patternTaxonomy.json` 中某章节（或章节 `node_title` 包含匹配），优先在该章节的 `patterns` 列表中做匹配；若该章节仅有 1 个 `pattern`，可直接归入该 `pattern`；否则跳过不强行乱标，宁缺毋滥。
  4. 写回 `questions.tags_json`（JSON 数组字符串，去重保序），打印汇总：总题数、原有覆盖数、本次新增打标数、最终覆盖率及分科目统计。

### 1.2 真题模考深度复盘按「专门题型」拆解（后端 + 离线引擎双端对齐）
- **Schema 扩展 (`backend/app/schemas/exam.py` & `frontend/src/api/types.ts`)**：
  新增 `ExamPatternBreakdownOut`：
  ```python
  class ExamPatternBreakdownOut(BaseModel):
      pattern: str
      subject_code: str
      total_count: int = Field(ge=1)
      wrong_count: int = Field(ge=0)
      earned_score: float = Field(ge=0)
      max_score: float = Field(ge=0)
      loss_score: float = Field(ge=0)
      accuracy_pct: float = Field(ge=0, le=100)
  ```
  在 `ExamReportOut` 增加：
  ```python
  pattern_breakdown: list[ExamPatternBreakdownOut] = Field(default_factory=list)
  ```
- **计算规则（后端 `backend/app/services/exams.py` 与离线引擎 `frontend/src/lib/offlineEngine/index.ts` 完全一致）**：
  - 遍历本次模考 `report.sections` 下的每道题及其 `Question.tags_json`。
  - 提取所有 `"题型:<pattern>"` 标签；若某题无 `"题型:"` 标签则跳过（不生成“未知题型”噪音，除非所有题都无标签则 `pattern_breakdown` 为空数组）。
  - 按 `(subject_code, pattern)` 聚合：`total_count`、`wrong_count`（`grading_status in ("wrong", "partial")` 或 `score_obtained < max_score` 计入错/失分题）、`earned_score`、`max_score`、`loss_score = round(max(0, max_score - earned_score), 2)`、`accuracy_pct = round((earned_score / max_score) * 100, 1)`（`max_score == 0` 时为 `0.0`）。
  - 排序：按 `loss_score` 降序 -> `wrong_count` 降序 -> `pattern` 升序。

### 1.3 纯文本真题导入 & 微信万能导入接入自动打标
- **`frontend/src/lib/pastPaperIndex.ts` (`parseRawPastPaperText`)**：
  - 导入 `enrichQuestionTags`（来自 `frontend/src/lib/patternTagging.ts`）。
  - 对解析出的每道题，根据 `meta.year` + `meta.subjectCode` 构造标准 `paperKey`（当 `meta.origin === "past_exam"` 时，如 `math1 -> "${year}河北高数一"`、`english -> "${year}河北英语"`、`politics -> "${year}河北政治"`、`it_intro -> "${year}河北信息"`，若 `sourceNote` 存在且本身以年份开头则兼容保留），调用 `enrichQuestionTags` 自动补齐 `"题型:<pattern>"` 与 `"真题:<paper_key>"`（保留原有 `${label}:${meta.year}` 兼容旧筛选器）。
- **`frontend/src/lib/wechatImport/parser.ts` 或 `commit.ts`**：
  - 对微信万能投放解析出的每道题目草稿，调用 `enrichQuestionTags` 自动匹配 `"题型:<pattern>"`（`autoTagPatterns: true`），确保用户从微信/网页粘贴过来的题目入库即自动进入薄弱题型雷达。

### 1.4 Track A 验收测试
- 新增 `backend/tests/test_v017_exam_pattern_and_backfill.py`：
  1. 模考交卷后 `GET /api/v1/exams/sessions/{id}/report` 返回准确 `pattern_breakdown` 且按 `loss_score` 降序。
  2. `scripts/backfill_pattern_tags.py` 在临时 SQLite 库上验证 `--dry-run` 不写库、正式运行回填成功、二次运行幂等（新增 0）。
- 新增 `scripts/verify_v017_offline_and_parsers.mjs`：
  1. 验证离线引擎 `getExamReport()` 返回 `pattern_breakdown`。
  2. 验证 `parseRawPastPaperText()` 与 `parseWechatTextToDraft()` 对样例题目自动附带合法 `"题型:<pattern>"`（及 `"真题:..."`）。

---

## 2. Track B（DSH）契约：四科 2020–2021 历年真题模拟卷种子包（8 套真题）+ 校验脚本

### 2.1 产出文件清单（5 个文件）
1. `data/seeds/v017_math1_2020_2021_past_papers.zsb.json`（>= 30 题：`真题:2021河北高数一` >= 15 题 + `真题:2020河北高数一` >= 15 题）
2. `data/seeds/v017_english_2020_2021_past_papers.zsb.json`（>= 30 题：`真题:2021河北英语` >= 15 题 + `真题:2020河北英语` >= 15 题）
3. `data/seeds/v017_politics_2020_2021_past_papers.zsb.json`（>= 30 题：`真题:2021河北政治` >= 15 题 + `真题:2020河北政治` >= 15 题）
4. `data/seeds/v017_it_intro_2020_2021_past_papers.zsb.json`（>= 30 题：`真题:2021河北信息` >= 15 题 + `真题:2020河北信息` >= 15 题）
5. `scripts/validate_v017_contract.py`

### 2.2 硬规则
- 每道题必须同时包含：
  - 对应的 `"真题:<paper_key>"`（8 套卷名严格按上述清单）
  - 至少 1 个合法 `"题型:<pattern>"`（100% 严格命中 `frontend/src/data/patternTaxonomy.json`）
- `uid` 命名规范：`q-v017-<subject>-<year>-<01..NN>`，跨 `v015` + `v016` + `v017` 全局唯一。
- **`knowledge_nodes` 层级硬铁律**：每个 `.zsb.json` 必须先列出该科目全部 `level: 1` 父节点（`parent_uid: null`），再列出所用到的 `level: 2` 子节点并填写精确 `parent_uid`（完全复用 `v015_math1_patterns_and_past_papers.zsb.json` 和 `v016_*` 的节点定义，严禁造新 `node_uid` 或把 `level: 2` 节点的 `parent_uid` 设为 `null`）。
- 题目 `q_type`、`options_json`、`answer_json`、`scoring_points_json` 格式与 `v015` / `v016` 完全一致。
- `scripts/validate_v017_contract.py` 校验上述全部项并返回退出码 `0`。

---

## 3. Track C（Antigravity 主控）契约：UI 闭环、导库、回填与 v0.17.0 发布

待 Track A 与 Track B 交付验收通过后，由 Antigravity 执行：
1. 新增 `frontend/src/components/TodayBoostLoopPanel.tsx` 并接入 `DashboardPage.tsx`：
   - 聚合展示今日三步提分闭环（① 到期 FSRS 错题复习 -> ② Top 2 薄弱题型专项突破 -> ③ 到期遗忘曲线背卡），提供一键「开始今日提分」智能顺位跳转与进度展示。
2. 升级 `frontend/src/pages/MockExamPage.tsx` 交卷报告区：
   - 新增「专门题型失分热力复盘」卡片，展示 `report.pattern_breakdown` 每项失分/满分、正确率进度条与一键「专项突破」按钮；同时展示同科目历史模考得分趋势条。
3. 运行 `python scripts/backfill_pattern_tags.py` 给本机 `%APPDATA%\Zsb\zsb.db` 原有老题批量补打 `题型:` 标签。
4. 导入 4 个 `v017_*_2020_2021_past_papers.zsb.json` 至本机生产库（四科集齐 2020–2024 共 20 套真题卷）。
5. 升级版本至 `0.17.0`，全量校验通过后提交推送 `main` + `v0.17.0`，热推本机 Windows 桌面端。
