# ZSB Studio v0.12.0 — 同步闭环 + AI 主观题批改 + 河北历年真题年份专区（Stage-0 契约）

> **版本目标**：`v0.12.0`
> **覆盖范围**：
> - **方向 D**：电脑端本地后端默认支持局域网同步（`0.0.0.0:8000`）+ 一键全量同步闭环
> - **方向 E**：BuddyPool AI 主观题按采分点批改（高数计算/政治简答/英语作文润色）+ 信息技术概论联动 `ItLabPage`
> - **真题专区**：河北专升本历年真题/官方样题按年份标注（零 DB Schema 破坏，复用 `tags_json` + `source_label`）、按年份刷题筛选、文本真题一键按年份拆题导入
>
> **诚实标注红线**：河北省教育考试院官网历来仅公布《考试说明》及样题，不发布统考真题原卷。系统与数据包必须严格区分并标注 `样题:YYYY`（考试说明样题）与 `真题:YYYY`（公开真题/回忆整理版），严禁虚构来源。

---

## 1. Track A 契约（Codex — 核心纯引擎与单测，严禁碰 UI/CSS）

### 1.1 目标文件
1. `frontend/src/lib/aiSubjectiveGrader.ts`（纯 TypeScript，零 React/DOM/window 依赖）
2. `frontend/src/lib/pastPaperIndex.ts`（纯 TypeScript，零 React/DOM/window 依赖）
3. `scripts/verify_v012_engines.mjs`（Node ESM 自动化测试，退出码 `0` 表示全绿）

### 1.2 `aiSubjectiveGrader.ts` 必须导出

```ts
export type SubjectiveSubjectCode = "politics" | "english" | "math1" | "it_intro" | string;

export interface SubjectiveGradeInput {
  subjectCode: SubjectiveSubjectCode;
  subjectName: string;
  qType: string;               // essay | calc | fill | ...
  stem: string;
  userAnswer: string;
  referenceAnswer: string;
  scoringPoints?: Array<{ point: string; score: number }>;
  maxScore: number;
}

export interface SubjectivePointResult {
  point: string;
  hit: boolean;
  comment: string;
}

export interface SubjectiveGradeResult {
  scoreObtained: number;       // 0..maxScore，保留 1 位小数
  maxScore: number;
  verdict: "correct" | "partial" | "wrong";
  pointBreakdown: SubjectivePointResult[];
  feedbackMd: string;
  improvedAnswerMd: string;
  modelUsed: string;
}

export function buildSubjectiveGradePrompt(input: SubjectiveGradeInput): string;
export function parseSubjectiveGradeResponse(
  rawText: string,
  maxScore: number,
  modelUsed: string
): SubjectiveGradeResult;
export async function gradeSubjectiveAnswer(
  input: SubjectiveGradeInput
): Promise<SubjectiveGradeResult>;
```

**核心要求**：
- 调用 `@/lib/aiPool` 的 `chatCompletionWithFailover`（强制 `disable_thinking` / `enable_thinking: false` 路径，遵循 `aiStudyTutor.ts` 的相同模式）。
- `parseSubjectiveGradeResponse` 必须能稳健提取被 markdown 围栏或多余说明包裹的 JSON、修复常见未转义 LaTeX 反斜杠、clamp `scoreObtained` 到 `[0, maxScore]`，并在纯文本异常回退时不抛崩溃。
- `verdict` 兜底规则：若模型未给合法值，`scoreObtained >= maxScore * 0.85` → `"correct"`，`scoreObtained > 0` → `"partial"`，否则 `"wrong"`。
- 英语作文题（`subjectCode === "english"`）在 prompt 中要求额外给出语法/词汇/结构点评与高分范文润色写入 `improvedAnswerMd`。

### 1.3 `pastPaperIndex.ts` 必须导出

```ts
export type QuestionOriginType = "past_exam" | "official_sample" | "practice";

export interface PastPaperTaggedQuestion {
  id: number;
  subject_id: number;
  q_type: string;
  stem_md: string;
  tags_json?: string[] | null;
  source_label?: string | null;
}

export interface YearBucketSummary {
  year: number;
  pastExamCount: number;
  officialSampleCount: number;
  totalCount: number;
}

export interface ParsedPastPaperQuestion {
  q_type: "single" | "multiple" | "judge" | "fill" | "essay" | "calc";
  stem_md: string;
  options_json: Record<string, string> | null;
  answer_json: Record<string, unknown>;
  analysis_md: string;
  difficulty: number;
  tags_json: string[];
  source_label: string;
}

export function extractQuestionYear(
  tags?: readonly string[] | null,
  sourceLabel?: string | null
): number | null;

export function classifyQuestionOrigin(
  tags?: readonly string[] | null,
  sourceLabel?: string | null
): QuestionOriginType;

export function groupQuestionsByYear(
  questions: readonly PastPaperTaggedQuestion[]
): YearBucketSummary[];

export function filterQuestionsByYearAndOrigin<T extends PastPaperTaggedQuestion>(
  questions: readonly T[],
  year: number | null,
  origin?: QuestionOriginType | "all"
): T[];

export function parseRawPastPaperText(
  rawText: string,
  meta: {
    year: number;
    origin: "past_exam" | "official_sample";
    subjectCode: string;
    sourceNote?: string;
  }
): ParsedPastPaperQuestion[];
```

**核心要求**：
- 年份识别支持标准标签 `真题:2024`、`样题:2025`，也兼容 `2024年`、`河北专升本2023` 等自然文本（范围 `2015..2030`）。
- `groupQuestionsByYear` 按 `year` 降序返回。
- `parseRawPastPaperText` 能把常见编号格式（`1.` / `1、` / `(1)`）+ 选项 `A.`~`D.` + `答案：...` + `解析：...` 准确拆成结构化题目，并自动打上 `真题:YYYY` 或 `样题:YYYY` 标签与 `source_label`。

---

## 2. Track B 契约（DSH — 河北专升本年份标注题库包 + Stage 校验脚本）

### 2.1 目标文件
1. `data/seeds/hebei_past_papers_labeled.zsb.json`（标准 `.zsb.json` schema，覆盖 2022–2025 年四科，供导入 `zsb.db`）
2. `scripts/validate_v012_contract.py`（Python 3 校验脚本）

### 2.2 `hebei_past_papers_labeled.zsb.json` 规范
- 顶层结构遵循 ZSB 标准导出包格式：
  `{ "schema_version": "1.0", "package_name": "河北专升本历年真题与考试说明样题（2022-2025年份标注版）", "questions": [...] }`
- 每题必须包含：
  - `uid`: 唯一稳定 ID（如 `zsb-past-2024-math1-01`）
  - `subject_code`: `"politics" | "english" | "math1" | "it_intro"`
  - `q_type`: `"single" | "multiple" | "judge" | "fill" | "essay" | "calc"`
  - `stem_md`: 清晰无乱码题干（高数公式使用合法 LaTeX `$...$`）
  - `options_json`: 选择题为 `{"A": "...", "B": "...", "C": "...", "D": "..."}`，非选择题为 `null`
  - `answer_json`: 对齐系统判分格式（`single`: `{"correct": "A"}`, `multiple`: `{"correct": ["A","B"]}`, `judge`: `{"correct": true}`, `fill`: `{"blanks": [{"acceptable": ["..."]}]}`, `essay`/`calc`: `{"reference_md": "..."}`）
  - `analysis_md`: 详细解析
  - `difficulty`: `1..5`
  - `tags_json`: **必须**包含 `真题:2022` / `真题:2023` / `真题:2024` 或 `样题:2025`，以及来源说明标签（如 `"回忆整理版"` 或 `"考试说明样题"`）
  - `source_label`: 明确标注年份与来源，如 `"2024年河北专升本真题（公开回忆整理版）"` 或 `"2025年河北省教育考试院《考试说明》样题"`
- **体量要求**：至少 **80 题**（四科均衡：每科至少 20 题，覆盖 2022、2023、2024、2025 四个年份，且每科包含至少 2 道主观题 `essay` 或 `calc` 用于联动 AI 主观题批改）。

### 2.3 `scripts/validate_v012_contract.py` 校验项
1. 检查 `frontend/src/lib/aiSubjectiveGrader.ts`、`frontend/src/lib/pastPaperIndex.ts`、`scripts/verify_v012_engines.mjs`、`data/seeds/hebei_past_papers_labeled.zsb.json` 存在。
2. 校验两个 TS 引擎文件不含 React/DOM/window/document 依赖，且导出规定函数。
3. 校验 `hebei_past_papers_labeled.zsb.json` 题目总数 ≥ 80、覆盖 4 科、覆盖 ≥ 3 个年份、每题都含合法 `真题:20XX` 或 `样题:20XX` 标签与非空 `source_label`、`answer_json` 结构合法。
4. 调用 `scripts/validate_platform_isolation.py` 确保双端隔离 0 违规。

---

## 3. Track C 契约（Antigravity — 主控集成、后端局域网修复、导库与发布）

1. **方向 D**：修复 `scripts/launch_zsb_desktop.pyw` 使用 `--host 0.0.0.0 --port 8000` 并开启 `ZSB_LAN_ENABLED=1`，确保电脑端启动后 iOS 端局域网扫码/配对码一键直连同步；同时提供全量导出包供离线兜底。
2. **方向 E**：
   - `MockExamPage.tsx`（报告页主观题自评区）与 `PracticePage.tsx`（主观题解析区）接入 `gradeSubjectiveAnswer`：「AI 按采分点判分 / 英语作文批改」，支持一键采用 AI 建议分。
   - `PracticePage.tsx` 的 `it_intro` 题目卡片增加「进制/子网演练器」快捷跳转按钮。
3. **历年真题年份专区**：
   - `PracticePage.tsx` 接入 `pastPaperIndex.ts`：筛选区新增「年份 / 真题来源」筛选条与题卡年份徽章。
   - `ImportExportPage.tsx` 新增「历年真题粘贴一键按年份拆题导入」卡片（调用 `parseRawPastPaperText` + `api.importPackage`）。
4. **导库与热推 `v0.12.0`**：
   - 将 `data/seeds/hebei_past_papers_labeled.zsb.json` 幂等导入 `C:\Users\Administrator\AppData\Roaming\Zsb\zsb.db`，生成桌面同步包，升版 `v0.12.0` 推送 Web OTA 并立即执行 `python scripts/push_local_windows_ota.py` 升级本地电脑端。
