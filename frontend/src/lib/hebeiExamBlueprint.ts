/**
 * 河北专升本（理工 / 计算机类）500 分统一蓝图。
 *
 * 纯数据与查询函数：零 React / DOM / window 依赖，Windows 在线端与 iOS
 * 离线引擎共用同一份口径，供模考大厅预设卡片、500 分折算与分数线诊断复用。
 * 契约见 `docs/V011_STAGE_C_CONTRACT.md` §1 与 §3.2。
 */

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

/** 河北专升本理工类四科满分合计。 */
export const HEBEI_TOTAL_SCORE = 500;

/**
 * 四科满分 100 / 100 / 150 / 150，合计 500；考试总时长 300 分钟。
 * 顺序与模考大厅展示顺序一致：公共课在前，专业课在后。
 */
export const HEBEI_ZSB_BLUEPRINT: readonly BlueprintSubjectSpec[] = [
  {
    code: "politics",
    name: "政治",
    fullScore: 100,
    durationMin: 60,
    recommendedQuestions: 40,
    focusTip:
      "单选、多选先抢分，主观题按「原理 + 材料 + 结论」三段式作答；60 分钟务必留 10 分钟回看多选题。",
  },
  {
    code: "english",
    name: "英语",
    fullScore: 100,
    durationMin: 60,
    recommendedQuestions: 50,
    focusTip:
      "阅读理解分值最重，先做阅读再回头收语法与词汇；作文套用三段模板，确保 30 分钟内成文。",
  },
  {
    code: "math1",
    name: "高等数学（一）",
    fullScore: 150,
    durationMin: 90,
    recommendedQuestions: 20,
    focusTip:
      "选择填空控制在 35 分钟内，计算题先写关键步骤抢过程分；压轴题超时即弃，回头检查基础题。",
  },
  {
    code: "it_intro",
    name: "信息技术概论",
    fullScore: 150,
    durationMin: 90,
    recommendedQuestions: 45,
    focusTip:
      "概念题快速过，操作与网络计算题优先拿分；遇到陌生名词先排除法作答并标记，末尾统一复查。",
  },
];

/**
 * 一键开卷预设：一套 500 分全真四科 + 三套单科限时。
 * `maxQuestionsPerSection` 对齐后端 `ExamSessionCreateIn` 的 1..100 约束。
 */
export const MOCK_EXAM_PRESETS: readonly MockExamPreset[] = [
  {
    id: "full_500",
    title: "河北 500 分全真模考",
    subtitle: "政治 · 英语 · 高数一 · 信息技术概论四科净答题 300 分钟（不含场间与午休）",
    mode: "full_4_subjects",
    maxQuestionsPerSection: 30,
    badge: "全真 · 500 分",
  },
  {
    id: "math1_150_sprint",
    title: "高数一 150 分限时突破",
    subtitle: "90 分钟单科限时，专攻计算题过程分与压轴取舍",
    mode: "single_subject",
    subjectCode: "math1",
    maxQuestionsPerSection: 20,
    badge: "单科冲刺",
  },
  {
    id: "it_intro_150_sprint",
    title: "信息技术概论 150 分冲刺",
    subtitle: "90 分钟单科模考，覆盖操作、网络与信息安全高频考点",
    mode: "single_subject",
    subjectCode: "it_intro",
    maxQuestionsPerSection: 45,
    badge: "单科冲刺",
  },
  {
    id: "politics_100_quick",
    title: "政治 100 分速测",
    subtitle: "60 分钟单科速测，快速定位主观题背诵缺口",
    mode: "single_subject",
    subjectCode: "politics",
    maxQuestionsPerSection: 40,
    badge: "速测",
  },
];

/** 河北省控线与公办院校参考线（500 分制；省控线对齐 2026 河北理工 3 种子数据）。 */
export const HEBEI_SCORE_BENCHMARKS: readonly ScoreBenchmark[] = [
  {
    id: "provincial",
    label: "2026 理工 3 省控参考线（普通）",
    score: 303,
    description: "2026 年河北理工 3 普通考生省控线 303 分（原建档立卡 300 分）；2027 年公布后可自定义更新。",
  },
  {
    id: "public_safe",
    label: "公办保底冲刺线",
    score: 340,
    description: "达到此区间可冲击省内普通公办院校，是冲刺阶段的核心目标。",
  },
  {
    id: "public_target",
    label: "热门公办目标线",
    score: 390,
    description: "热门公办与计算机类强势院校的竞争区间，专业课需拉开差距。",
  },
];

/** 按科目代码取蓝图科目；未收录的代码返回 `undefined`。 */
export function getBlueprintSubject(code: string): BlueprintSubjectSpec | undefined {
  return HEBEI_ZSB_BLUEPRINT.find((subject) => subject.code === code);
}

/**
 * 500 分折算分所处的分数线档位。
 *
 * - `currentTier`：已达成档位中最高的一档；未达省控线为 `below_provincial`。
 * - `nextBenchmark`：下一档待冲击基准线，已超目标线时为 `null`。
 * - `pointsToNext`：距下一档的分数差；无下一档时为 `0`。
 */
export function getBenchmarkStatus(score500: number): {
  currentTier: ScoreBenchmark["id"] | "below_provincial";
  label: string;
  nextBenchmark: ScoreBenchmark | null;
  pointsToNext: number;
} {
  const score = Number.isFinite(score500)
    ? Math.min(Math.max(score500, 0), HEBEI_TOTAL_SCORE)
    : 0;

  let reached: ScoreBenchmark | null = null;
  for (const benchmark of HEBEI_SCORE_BENCHMARKS) {
    if (score >= benchmark.score) reached = benchmark;
  }

  const nextBenchmark = HEBEI_SCORE_BENCHMARKS.find((benchmark) => benchmark.score > score) ?? null;

  return {
    currentTier: reached ? reached.id : "below_provincial",
    label: reached ? reached.label : "未达省控线",
    nextBenchmark,
    pointsToNext: nextBenchmark ? Math.round((nextBenchmark.score - score) * 10) / 10 : 0,
  };
}
