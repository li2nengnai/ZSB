# ZSB Studio v0.11.0 Stage C — 500 分全真计时模考、错题回炉与考前冲刺闭环（Stage-0 契约）

> **版本目标**：`v0.11.0`（承接 Stage A `v0.10.0` 双端隔离/AI 精讲 与 Stage B 四科 577 题 / 1,026 闪卡扩充）
> **核心原则**：
> 1. **零破坏性、在线/离线双通**：不改 SQLite/ORM 表结构，不破坏现有 `/api/v1/exams/*` 与 `/api/v1/sprint/overview` 契约；所有诊断、折算、回炉与冲刺聚合均基于现有 `ExamSessionOut` / `ExamReportOut` / `AdmissionTargetOverviewOut` 在前端纯引擎层完成，Windows 在线后端与 iOS 离线引擎 100% 同步生效。
> 2. **双端隔离铁律**：继续保持 `scripts/validate_platform_isolation.py` 0 违规。

---

## 1. 河北专升本 500 分统一口径

| 科目代码 (`section_code`) | 科目名称 | 满分 (`full_score`) | 考试时长 (`duration_min`) |
| :--- | :--- | :---: | :---: |
| `politics` | 政治 | 100 | 60 |
| `english` | 英语 | 100 | 60 |
| `math1` | 高等数学（一） | 150 | 90 |
| `it_intro` | 信息技术概论 | 150 | 90 |
| **合计** | **河北专升本理工/计算机类** | **500** | **300** |

基准参考线（`HEBEI_SCORE_BENCHMARKS`）：
- `provincial`：省控参考线 `240` 分
- `public_safe`：公办保底冲刺线 `340` 分
- `public_target`：热门公办目标线 `390` 分

---

## 2. Track A 契约（Codex — 核心算法引擎与单测，严禁碰 UI/CSS）

### 2.1 目标文件
1. `frontend/src/lib/examRemediation.ts`（纯 TypeScript，**零 React/DOM/window 依赖**，可直接在 Node ESM 下通过 `tsx` 或编译后运行单测）
2. `scripts/verify_v011_stage_c.mjs`（自动化验收脚本，退出码 `0` 表示全部通过）

### 2.2 必须导出的类型与函数签名

```ts
import type { ExamReportOut, ExamSessionOut } from "@/api/types";

export type ReadinessTier = "exceeded" | "close" | "sprint" | "foundation";

export interface SubjectGapStat {
  sectionCode: string;
  subjectName: string;
  obtainedScore: number;
  maxScore: number;
  lostScore: number;
  pendingScore: number;
  accuracyPct: number;       // 0..100 整数
  wrongCount: number;
  pendingCount: number;
  submitted: boolean;
}

export interface QTypeGapStat {
  qType: string;             // single | multiple | judge | fill | essay | calc
  totalCount: number;
  wrongCount: number;
  lostScore: number;
}

export interface RemediationItem {
  questionId: number;
  sectionCode: string;
  subjectName: string;
  qType: string;
  gradingStatus: "wrong" | "partial";
  scoreObtained: number;
  maxScore: number;
  lostScore: number;
  stemMd: string;
  optionsJson: Record<string, string> | null;
  userAnswer: Record<string, unknown> | null;
  correctAnswer: Record<string, unknown> | null;
  analysisMd: string | null;
}

export interface ExamDiagnosisSummary {
  sessionId: number;
  rawObtained: number;
  rawMax: number;
  pendingManualScore: number;
  submittedSectionCount: number;
  totalSectionCount: number;
  projectedScore500: number;     // 0..500，保留 1 位小数
  targetScore: number;           // 默认 340，可由调用方传入目标院校分数线
  gapToTarget: number;           // projectedScore500 - targetScore（正数表示超出）
  readinessTier: ReadinessTier;  // >= target: exceeded; >= target-30: close; >= target-80: sprint; else foundation
  subjectGaps: SubjectGapStat[]; // 按 lostScore 降序
  qTypeGaps: QTypeGapStat[];     // 仅含 lostScore > 0 的题型，按 lostScore 降序
  remediationItems: RemediationItem[]; // grading_status === "wrong" || "partial"，按 lostScore 降序
  actionSteps: string[];         // 1~3 条高可执行度提分处方（中文）
}

export interface ExamHistoryPoint {
  sessionId: number;
  paperTitle: string;
  mode: ExamSessionOut["mode"];
  dateLabel: string;             // MM-DD
  projectedScore500: number;
  accuracyPct: number;
  submittedSections: number;
}

export interface SubjectLatestScore {
  sectionCode: string;
  subjectName: string;
  latestScore: number | null;
  maxScore: number;
  accuracyPct: number | null;
}

export interface ExamHistoryTrend {
  totalCompletedSessions: number;
  latestProjected500: number | null;
  deltaFromPrev: number | null;  // 最近两场折算分差值（最新 - 上一场）
  targetScore: number;
  gapToTarget: number | null;
  weakestSubjectCode: string | null; // 已有成绩科目中得分率最低的科目代码
  points: ExamHistoryPoint[];        // 最多保留最近 12 场，按时间升序
  subjectLatest: SubjectLatestScore[];
}

export interface RemediationFlashcardDraft {
  subject_id: number;
  front_md: string;
  back_md: string;
  source_question_id: number;
  tags: string[];
}

export function analyzeExamReport(
  report: ExamReportOut,
  targetScore?: number
): ExamDiagnosisSummary;

export function summarizeExamHistory(
  sessions: ExamSessionOut[],
  targetScore?: number
): ExamHistoryTrend;

export function buildRemediationFlashcardDrafts(
  items: RemediationItem[],
  subjectIdByCode: Record<string, number>,
  maxCards?: number
): RemediationFlashcardDraft[];
```

### 2.3 核心业务边界
1. **`projectedScore500` 计算规则**：
   - 仅统计已交卷分科（`status === "submitted" || status === "auto_locked"` 且 `max_score > 0`）。
   - 若无任何已交卷分科：`projectedScore500 = 0`。
   - 若已交卷分科的 `max_score` 总和 `submittedMax > 0`：`projectedScore500 = round1((submittedObtained / submittedMax) * 500)`，并 clamp 到 `[0, 500]`。
2. **`remediationItems`**：仅收集 `grading_status === "wrong" || grading_status === "partial"` 的题目，`lostScore = max(0, round1(max_score - score_obtained))`，按 `lostScore` 降序排序（同分按 `questionId` 升序稳定排序）。
3. **`buildRemediationFlashcardDrafts`**：
   - 按 `questionId` 去重，跳过在 `subjectIdByCode` 中找不到 `subject_id` 的条目。
   - `maxCards` 默认 `15`。
   - `front_md` 包含科目与题干摘要（安全截断 `<= 400` 字符），`back_md` 包含标准答案与解析摘要（安全截断 `<= 800` 字符），`tags` 固定包含 `["模考错题回炉", item.sectionCode]`。
4. **`summarizeExamHistory`**：
   - 忽略完全未交卷的会话（即所有分科均未 `submitted`/`auto_locked`）。
   - `weakestSubjectCode` 从 `subjectLatest` 中选取 `accuracyPct !== null` 且最低的科目。

---

## 3. Track B 契约（DSH — 河北专升本 500 分蓝图配置与 Stage C 校验脚本）

### 3.1 目标文件
1. `frontend/src/lib/hebeiExamBlueprint.ts`（纯 TypeScript 数据与查询函数，零 React/DOM 依赖）
2. `scripts/validate_stage_c_contract.py`（Python 3 静态契约 + 回归校验脚本）

### 3.2 `hebeiExamBlueprint.ts` 必须导出

```ts
export type HebeiSubjectCode = "politics" | "english" | "math1" | "it_intro";

export interface BlueprintSubjectSpec {
  code: HebeiSubjectCode;
  name: string;
  fullScore: number;
  durationMin: number;
  recommendedQuestions: number;
  focusTip: string;
}

export interface MockExamPreset {
  id: string;
  title: string;
  subtitle: string;
  mode: "full_4_subjects" | "single_subject";
  subjectCode?: HebeiSubjectCode;
  maxQuestionsPerSection: number;
  badge: string;
}

export interface ScoreBenchmark {
  id: "provincial" | "public_safe" | "public_target";
  label: string;
  score: number;
  description: string;
}

export const HEBEI_TOTAL_SCORE = 500;
export const HEBEI_ZSB_BLUEPRINT: readonly BlueprintSubjectSpec[];
export const MOCK_EXAM_PRESETS: readonly MockExamPreset[];
export const HEBEI_SCORE_BENCHMARKS: readonly ScoreBenchmark[];

export function getBlueprintSubject(code: string): BlueprintSubjectSpec | undefined;
export function getBenchmarkStatus(score500: number): {
  currentTier: ScoreBenchmark["id"] | "below_provincial";
  label: string;
  nextBenchmark: ScoreBenchmark | null;
  pointsToNext: number;
};
```

### 3.3 `scripts/validate_stage_c_contract.py` 校验项
1. 检查 `frontend/src/lib/examRemediation.ts`、`frontend/src/lib/hebeiExamBlueprint.ts`、`scripts/verify_v011_stage_c.mjs` 存在。
2. 校验 `hebeiExamBlueprint.ts` 中 4 科 `fullScore` 之和严格等于 `500`（`politics: 100, english: 100, math1: 150, it_intro: 150`）。
3. 校验 `examRemediation.ts` 不含 React/DOM/window/document 依赖，且导出 `analyzeExamReport`、`summarizeExamHistory`、`buildRemediationFlashcardDrafts`。
4. 调用 `scripts/validate_platform_isolation.py` 确保双端隔离 0 违规。
5. 全部通过返回退出码 `0`，失败输出明确项并返回非 `0`。

---

## 4. Track C 契约（Antigravity — 主控 UI/UX 与全量合流）

1. **`frontend/src/pages/MockExamPage.tsx`**：
   - 大厅顶部加入「河北 500 分一键蓝图预设卡片组」（点击直接填入并可一键开卷）与「历史模考 500 分走势摘要条」（读取 `sessionsQuery` + `summarizeExamHistory`）。
   - 考场主作答区接入 `bindHorizontalSwipe`（`touchSwipe.ts`），支持触屏左右滑动切题。
   - 报告页升级为「500 分考后诊断与错题回炉工作台」：
     - 500 分折算分 + 目标线/省控线差距卡（自动联动 `api.getAdmissionTargetOverview()`）
     - 按题型失分统计条 + 1~3 条提分处方
     - 「一键将本次错题转为 FSRS 急救闪卡」按钮（调用 `buildRemediationFlashcardDrafts` + `api.createFlashcard`）
     - 每道错题卡片下方内置「展开 AI 深度精讲与变式题」开关，复用 Stage A 的 `AiTutorBox`。
2. **`frontend/src/pages/PlanFocusPage.tsx`（冲刺 Tab）**：
   - 接入 `api.listExamSessions` + `summarizeExamHistory`，在冲刺页顶部展示「最近模考 500 分折算走势 / 最弱科目 / 距目标线分差」卡片，提供「直达最弱科目限时模考」与「开启 500 分全真模考」按钮。
3. **版本与双端同步**：
   - 升版 `v0.11.0`，推送 tag 触发 iOS Web OTA 自动发布；
   - 执行 `python scripts/push_local_windows_ota.py` 立即将本地电脑端升级至 `v0.11.0` 并保持本地后端运行。
