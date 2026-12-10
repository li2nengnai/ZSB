import type { ExamReportOut, ExamSessionOut } from "@/api/types";

export type ReadinessTier = "exceeded" | "close" | "sprint" | "foundation";

export interface SubjectGapStat {
  sectionCode: string;
  subjectName: string;
  obtainedScore: number;
  maxScore: number;
  lostScore: number;
  pendingScore: number;
  accuracyPct: number;
  wrongCount: number;
  pendingCount: number;
  submitted: boolean;
}

export interface QTypeGapStat {
  qType: string;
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
  isFullFourSubjects: boolean;
  projectedScore500: number | null;
  targetScore: number;
  gapToTarget: number | null;
  readinessTier: ReadinessTier | null;
  overallAccuracyPct: number;
  subjectGaps: SubjectGapStat[];
  qTypeGaps: QTypeGapStat[];
  remediationItems: RemediationItem[];
  actionSteps: string[];
}

export interface ExamHistoryPoint {
  sessionId: number;
  paperTitle: string;
  mode: ExamSessionOut["mode"];
  dateLabel: string;
  isFullFourSubjects: boolean;
  projectedScore500: number | null;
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
  deltaFromPrev: number | null;
  targetScore: number;
  gapToTarget: number | null;
  weakestSubjectCode: string | null;
  points: ExamHistoryPoint[];
  subjectLatest: SubjectLatestScore[];
}

export interface RemediationFlashcardDraft {
  subject_id: number;
  front_md: string;
  back_md: string;
  source_question_id: number;
  tags: string[];
}

type ReportSection = ExamReportOut["sections"][number];
type SessionSection = ExamSessionOut["sections"][number];

const DEFAULT_TARGET_SCORE = 303;
const FULL_SUBJECT_CODES = ["politics", "english", "math1", "it_intro"];
const QUESTION_TYPE_NAMES: Record<string, string> = {
  single: "单选题",
  multiple: "多选题",
  judge: "判断题",
  fill: "填空题",
  essay: "问答题",
  calc: "计算题",
};

export function analyzeExamReport(
  report: ExamReportOut,
  targetScore = DEFAULT_TARGET_SCORE,
): ExamDiagnosisSummary {
  const qTypes = new Map<string, QTypeGapStat>();
  const remediationItems: RemediationItem[] = [];
  const subjectGaps = report.sections
    .map((section) => diagnoseSection(section, qTypes, remediationItems))
    .sort((a, b) => b.lostScore - a.lostScore);
  const submitted = subjectGaps.filter((subject) => subject.submitted);
  const scored = submitted.filter((subject) => subject.maxScore > 0);
  const obtained = scored.reduce((sum, subject) => sum + subject.obtainedScore, 0);
  const max = scored.reduce((sum, subject) => sum + subject.maxScore, 0);
  const ratio = scoreRatio(obtained, max);
  const isFullFourSubjects = FULL_SUBJECT_CODES.every((code) => submitted.some((subject) => subject.sectionCode === code));
  const projectedScore500 = isFullFourSubjects ? round1(ratio * 500) : null;
  const gapToTarget = projectedScore500 === null ? null : projectedScore500 - targetScore;
  const qTypeGaps = [...qTypes.values()]
    .map((gap) => ({ ...gap, lostScore: round1(gap.lostScore) }))
    .filter((gap) => gap.lostScore > 0)
    .sort((a, b) => b.lostScore - a.lostScore);
  remediationItems.sort((a, b) => b.lostScore - a.lostScore || a.questionId - b.questionId);

  return {
    sessionId: report.session_id,
    rawObtained: report.auto_graded_score,
    rawMax: report.total_max_score,
    pendingManualScore: report.pending_manual_score,
    submittedSectionCount: submitted.length,
    totalSectionCount: subjectGaps.length,
    isFullFourSubjects,
    projectedScore500,
    targetScore,
    gapToTarget,
    readinessTier: gapToTarget === null ? null : readinessTier(gapToTarget),
    overallAccuracyPct: Math.round(ratio * 100),
    subjectGaps,
    qTypeGaps,
    remediationItems,
    actionSteps: buildActionSteps(subjectGaps[0], qTypeGaps[0], report.pending_manual_score, submitted.length),
  };
}

export function summarizeExamHistory(
  sessions: ExamSessionOut[],
  targetScore = DEFAULT_TARGET_SCORE,
): ExamHistoryTrend {
  const completed = sessions.flatMap((session) => {
    const sections = session.sections.filter(isSubmitted);
    if (!sections.length) return [];
    const date = session.submitted_at ?? latestSectionDate(sections, session.created_at);
    return [{ session, sections, date, timestamp: Date.parse(date) }];
  }).sort((a, b) => a.timestamp - b.timestamp || a.session.id - b.session.id);

  const subjects = new Map<string, SubjectLatestScore>();
  const points = completed.map(({ session, sections, date }): ExamHistoryPoint => {
    for (const section of session.sections) {
      const scored = isSubmitted(section) && section.total_score > 0;
      if (scored || !subjects.has(section.section_code)) {
        subjects.set(section.section_code, {
          sectionCode: section.section_code,
          subjectName: section.subject_name,
          latestScore: scored ? section.auto_graded_score : null,
          maxScore: section.total_score,
          accuracyPct: scored ? Math.round(scoreRatio(section.auto_graded_score, section.total_score) * 100) : null,
        });
      }
    }

    const scored = sections.filter((section) => section.total_score > 0);
    const obtained = scored.reduce((sum, section) => sum + section.auto_graded_score, 0);
    const max = scored.reduce((sum, section) => sum + section.total_score, 0);
    const ratio = scoreRatio(obtained, max);
    const isFullFourSubjects = session.mode === "full_4_subjects"
      && session.sections.length >= 4 && sections.length >= 4;
    return {
      sessionId: session.id,
      paperTitle: session.paper_title,
      mode: session.mode,
      dateLabel: date.slice(5, 10),
      isFullFourSubjects,
      projectedScore500: isFullFourSubjects ? round1(ratio * 500) : null,
      accuracyPct: Math.round(ratio * 100),
      submittedSections: sections.length,
    };
  });

  const projections = points.flatMap(({ projectedScore500 }) => projectedScore500 === null ? [] : [projectedScore500]);
  const latestProjected500 = projections.at(-1) ?? null;
  const previous = projections.at(-2);
  const subjectLatest = [...subjects.values()];
  return {
    totalCompletedSessions: completed.length,
    latestProjected500,
    deltaFromPrev: latestProjected500 !== null && previous !== undefined
      ? round1(latestProjected500 - previous)
      : null,
    targetScore,
    gapToTarget: latestProjected500 === null ? null : latestProjected500 - targetScore,
    weakestSubjectCode: weakestSubject(subjectLatest),
    points: points.slice(-12),
    subjectLatest,
  };
}

export function buildRemediationFlashcardDrafts(
  items: RemediationItem[],
  subjectIdByCode: Record<string, number>,
  maxCards = 15,
): RemediationFlashcardDraft[] {
  const limit = Math.floor(maxCards);
  if (!(limit > 0)) return [];

  const drafts: RemediationFlashcardDraft[] = [];
  const seen = new Set<number>();
  for (const item of items) {
    if (seen.has(item.questionId) || !Object.hasOwn(subjectIdByCode, item.sectionCode)) continue;

    const subject = truncateMarkdown(item.subjectName, 100);
    const answer = truncateMarkdown(formatAnswer(item.correctAnswer), 400);
    drafts.push({
      subject_id: subjectIdByCode[item.sectionCode],
      front_md: truncateMarkdown(`【${subject}】\n\n${item.stemMd.trim()}`, 400),
      back_md: truncateMarkdown(`标准答案：${answer}\n\n解析：${item.analysisMd?.trim() || "暂无解析"}`, 800),
      source_question_id: item.questionId,
      tags: ["模考错题回炉", item.sectionCode],
    });
    seen.add(item.questionId);
    if (drafts.length === limit) break;
  }
  return drafts;
}

function isSubmitted(section: { status: ReportSection["status"] }): boolean {
  return section.status === "submitted" || section.status === "auto_locked";
}

function scoreRatio(obtained: number, max: number): number {
  return max > 0 ? Math.min(1, Math.max(0, obtained / max)) : 0;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function readinessTier(gap: number): ReadinessTier {
  if (gap >= 0) return "exceeded";
  if (gap >= -30) return "close";
  if (gap >= -80) return "sprint";
  return "foundation";
}

function diagnoseSection(
  section: ReportSection,
  qTypes: Map<string, QTypeGapStat>,
  remediationItems: RemediationItem[],
): SubjectGapStat {
  const submitted = isSubmitted(section);
  const maxScore = section.max_score;
  const obtainedScore = submitted ? section.auto_graded_score : 0;
  const pendingScore = submitted ? section.pending_manual_score : 0;
  let wrongCount = 0;
  let pendingCount = 0;

  for (const item of submitted ? section.items ?? [] : []) {
    const qType = item.q_type;
    const gap = qTypes.get(qType) ?? { qType, totalCount: 0, wrongCount: 0, lostScore: 0 };
    gap.totalCount += 1;
    qTypes.set(qType, gap);

    const gradingStatus = item.grading_status;
    if (gradingStatus === "pending_review") pendingCount += 1;
    if (gradingStatus !== "wrong" && gradingStatus !== "partial") continue;

    const lostScore = Math.max(0, round1(item.max_score - item.score_obtained));
    wrongCount += 1;
    gap.wrongCount += 1;
    gap.lostScore += lostScore;
    remediationItems.push({
      questionId: item.question_id,
      sectionCode: section.section_code,
      subjectName: section.subject_name,
      qType,
      gradingStatus,
      scoreObtained: item.score_obtained,
      maxScore: item.max_score,
      lostScore,
      stemMd: item.stem_md,
      optionsJson: item.options_json ?? null,
      userAnswer: item.user_answer ?? null,
      correctAnswer: item.correct_answer,
      analysisMd: item.analysis_md,
    });
  }

  return {
    sectionCode: section.section_code,
    subjectName: section.subject_name,
    obtainedScore,
    maxScore,
    lostScore: submitted ? Math.max(0, round1(maxScore - obtainedScore - pendingScore)) : 0,
    pendingScore,
    accuracyPct: Math.round(scoreRatio(obtainedScore, maxScore) * 100),
    wrongCount,
    pendingCount,
    submitted,
  };
}

function buildActionSteps(
  subject: SubjectGapStat | undefined,
  qType: QTypeGapStat | undefined,
  pendingScore: number,
  submittedCount: number,
): string[] {
  const steps: string[] = [];
  if (subject && subject.lostScore > 0) {
    steps.push(`先订正${subject.subjectName}的失分题，写下错因，再闭卷重做一遍。`);
  }
  if (qType) {
    steps.push(`限时练习 5 道${QUESTION_TYPE_NAMES[qType.qType] ?? qType.qType}，逐题核对易错步骤。`);
  }
  if (pendingScore > 0) steps.push("按评分要点自评待阅主观题，记下遗漏的得分点。");
  if (steps.length) return steps;
  return [submittedCount > 0
    ? "用同等时限做一套新卷，留出最后 5 分钟复查。"
    : "先完成并交卷一科，再根据错题安排复习。"];
}

function latestSectionDate(sections: SessionSection[], createdAt: string): string {
  return sections.reduce((latest, section) => {
    const date = section.submitted_at;
    return date && Date.parse(date) > Date.parse(latest) ? date : latest;
  }, createdAt);
}

function weakestSubject(subjects: SubjectLatestScore[]): string | null {
  let code: string | null = null;
  let lowestAccuracy = Infinity;
  for (const subject of subjects) {
    if (subject.accuracyPct !== null && subject.accuracyPct < lowestAccuracy) {
      code = subject.sectionCode;
      lowestAccuracy = subject.accuracyPct;
    }
  }
  return code;
}

function formatAnswer(answer: Record<string, unknown> | null): string {
  if (!answer) return "暂无标准答案";
  const correct = answer.correct;
  if (typeof correct === "boolean") return correct ? "正确（√）" : "错误（×）";
  if (typeof correct === "string") return correct;
  if (Array.isArray(correct)) return correct.join("、");
  if (typeof answer.reference_md === "string") return answer.reference_md.trim();
  return JSON.stringify(answer);
}

function truncateMarkdown(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return value.slice(0, maxLength - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…";
}
