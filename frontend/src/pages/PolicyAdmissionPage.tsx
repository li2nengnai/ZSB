import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Award,
  BookMarked,
  Building2,
  CheckCircle2,
  ExternalLink,
  GitCompare,
  GraduationCap,
  Info,
  Plus,
  Search,
  ShieldCheck,
  Target,
  Trash2,
} from "lucide-react";
import { ApiClientError } from "@/api/client";
import { api } from "@/api/endpoints";
import type {
  AdmissionSchoolOut,
  CandidateCategory,
  PolicyVerificationStatus,
  SchoolType,
  ScoreLineType,
  TargetPriorityTier,
  TargetRiskLevel,
} from "@/api/types";
import { TickerNumber } from "@/components/ink";
import { ScoreRuler } from "@/components/policy/ScoreRuler";
import { summarizeExamHistory } from "@/lib/examRemediation";

type PolicyTab = "targets" | "schools" | "lines" | "majors";

const SCHOOL_TYPE_META: Record<SchoolType, { label: string; cls: string }> = {
  public: {
    label: "公办",
    cls: "bg-[var(--zsb-sage)]/15 border-[var(--zsb-sage)]/45 text-[var(--zsb-sage)]",
  },
  private: {
    label: "民办",
    cls: "bg-[var(--zsb-warm)]/15 border-[var(--zsb-warm)]/45 text-[var(--zsb-warm)]",
  },
  independent: {
    label: "独立学院",
    cls: "bg-[var(--zsb-iris)]/15 border-[var(--zsb-iris)]/45 text-[var(--zsb-iris)]",
  },
};

const LINE_TYPE_META: Record<ScoreLineType, { label: string; short: string; color: string }> = {
  provincial_control: { label: "省控线", short: "省控", color: "#4d6d53" },
  filing_min: { label: "投档线", short: "投档", color: "#a86424" },
  admission_min: { label: "录取最低分", short: "录取", color: "#b53b2e" },
};

const CATEGORY_LABEL: Record<CandidateCategory, string> = {
  ordinary: "普通考生",
  special_poor: "原建档立卡专项",
  retired_soldier: "退役大学生士兵",
  skill_competition: "技能拔尖人才",
};

const TIER_META: Record<TargetPriorityTier, { label: string; cls: string }> = {
  rush: {
    label: "冲刺",
    cls: "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/45 text-[var(--zsb-coral)]",
  },
  stable: {
    label: "稳妥",
    cls: "bg-[var(--zsb-warm)]/15 border-[var(--zsb-warm)]/45 text-[var(--zsb-warm)]",
  },
  safe: {
    label: "保底",
    cls: "bg-[var(--zsb-sage)]/15 border-[var(--zsb-sage)]/45 text-[var(--zsb-sage)]",
  },
};

const RISK_META: Record<TargetRiskLevel, { label: string; cls: string }> = {
  on_track: { label: "已达标", cls: "text-[var(--zsb-sage)]" },
  close: { label: "临近冲刺（≤20分）", cls: "text-[var(--zsb-warm)]" },
  gap: { label: "存在差距（>20分）", cls: "text-[var(--zsb-coral)]" },
  no_score: { label: "待模考/刷题评估", cls: "text-[var(--zsb-text-muted)]" },
};

const VERIFY_LABEL: Record<PolicyVerificationStatus, { label: string; verified: boolean }> = {
  verified: { label: "官方已核验", verified: true },
  sample_reference: { label: "参考样本", verified: false },
  unverified: { label: "待核实", verified: false },
};

function formatGap(val: number | null): string {
  if (val === null) return "—";
  const rounded = Math.round(val * 10) / 10;
  return rounded >= 0 ? `+${rounded} 分` : `${rounded} 分`;
}

function safeExternalUrl(url: string): string | null {
  const trimmed = url.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return trimmed;
  return null;
}

export function PolicyAdmissionPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = (searchParams.get("tab") as PolicyTab | null) ?? "targets";
  const [activeTab, setActiveTab] = useState<PolicyTab>(
    ["targets", "schools", "lines", "majors"].includes(initialTab) ? initialTab : "targets"
  );
  const [toast, setToast] = useState<string | null>(null);

  // 专业对照筛选
  const [majorQuery, setMajorQuery] = useState("");
  const [majorGroup, setMajorGroup] = useState("ligong3");

  // 院校库筛选
  const [schoolQuery, setSchoolQuery] = useState("");
  const [schoolType, setSchoolType] = useState<SchoolType | "">("");
  const [schoolCity, setSchoolCity] = useState("");
  const [schoolGroup, setSchoolGroup] = useState("");

  // 三类分数线筛选
  const [lineYear, setLineYear] = useState<number | undefined>(undefined);
  const [lineGroup, setLineGroup] = useState("ligong3");
  const [lineCategory, setLineCategory] = useState<CandidateCategory | "">("ordinary");
  const [lineType, setLineType] = useState<ScoreLineType | "">("");
  const [lineSchoolId, setLineSchoolId] = useState<number | undefined>(undefined);

  // 新增官方分数线表单
  const [showAddLine, setShowAddLine] = useState(false);
  const [newLineYear, setNewLineYear] = useState(2026);
  const [newLineType, setNewLineType] = useState<ScoreLineType>("admission_min");
  const [newLineCategory, setNewLineCategory] = useState<CandidateCategory>("ordinary");
  const [newLineSchoolId, setNewLineSchoolId] = useState<number | "">("");
  const [newLineMajor, setNewLineMajor] = useState("计算机科学与技术");
  const [newLineScore, setNewLineScore] = useState("330");
  const [newLinePlanCount, setNewLinePlanCount] = useState("");
  const [newLineSource, setNewLineSource] = useState("河北省教育考试院官方公告（本机核验录入）");
  const [newLineNote, setNewLineNote] = useState("");

  // 新增志愿目标表单（支持理工 3 / 理工 4，窄屏默认收起）
  const [showAddTarget, setShowAddTarget] = useState(false);
  const [targetJointGroup, setTargetJointGroup] = useState<"ligong3" | "ligong4">("ligong3");
  const [targetSchoolId, setTargetSchoolId] = useState<number | "">("");
  const [targetSchoolName, setTargetSchoolName] = useState("");
  const [targetMajor, setTargetMajor] = useState("计算机科学与技术");
  const [targetCategory, setTargetCategory] = useState<CandidateCategory>("ordinary");
  const [targetScore, setTargetScore] = useState("303");
  const [targetTier, setTargetTier] = useState<TargetPriorityTier>("stable");
  const [targetNote, setTargetNote] = useState("");

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t === "targets" || t === "schools" || t === "lines" || t === "majors") {
      setActiveTab(t);
    }
  }, [searchParams]);

  const switchTab = (next: PolicyTab) => {
    setActiveTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", next);
    setSearchParams(nextParams, { replace: true });
  };

  // 数据查询
  const { data: targetOverview, error: targetError, isLoading: targetLoading } = useQuery({
    queryKey: ["admission-targets"],
    queryFn: api.getAdmissionTargets,
    retry: false,
  });

  const { data: examSessions = [] } = useQuery({
    queryKey: ["exam-sessions"],
    queryFn: api.listExamSessions,
    staleTime: 60_000,
    retry: false,
  });

  const primaryTargetScore = useMemo(() => {
    const first = targetOverview?.targets?.[0];
    const v = first?.target_score ?? Number(targetScore);
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 303;
  }, [targetOverview, targetScore]);

  const latestFullMockScore = useMemo(
    () => summarizeExamHistory(examSessions, primaryTargetScore).latestProjected500,
    [examSessions, primaryTargetScore],
  );

  const { data: allSchools = [], error: allSchoolsError } = useQuery({
    queryKey: ["admission-schools-all"],
    queryFn: () => api.getAdmissionSchools(),
    retry: false,
  });

  const { data: schools = [], isLoading: schoolsLoading } = useQuery({
    queryKey: ["admission-schools", schoolQuery, schoolType, schoolCity, schoolGroup],
    queryFn: () =>
      api.getAdmissionSchools({
        q: schoolQuery || undefined,
        school_type: schoolType || undefined,
        city: schoolCity || undefined,
        joint_group: schoolGroup || undefined,
      }),
    retry: false,
    enabled: activeTab === "schools",
  });

  const { data: scoreLines = [], isLoading: linesLoading } = useQuery({
    queryKey: ["admission-score-lines", lineYear, lineGroup, lineCategory, lineType, lineSchoolId],
    queryFn: () =>
      api.getScoreLines({
        year: lineYear,
        joint_group: lineGroup || undefined,
        candidate_category: lineCategory || undefined,
        line_type: lineType || undefined,
        school_id: lineSchoolId,
      }),
    retry: false,
    enabled: activeTab === "lines",
  });

  const { data: majors = [], isLoading: majorsLoading } = useQuery({
    queryKey: ["admission-majors", majorQuery, majorGroup],
    queryFn: () =>
      api.getAdmissionMajors({
        q: majorQuery || undefined,
        joint_group: majorGroup || undefined,
      }),
    retry: false,
    enabled: activeTab === "majors",
  });

  const backendPending = useMemo(() => {
    const errs = [targetError, allSchoolsError];
    return errs.some((e) => e instanceof ApiClientError && e.status === 404);
  }, [targetError, allSchoolsError]);

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of allSchools) {
      if (s.city) set.add(s.city);
    }
    return Array.from(set);
  }, [allSchools]);

  // 变更操作
  const createTargetMutation = useMutation({
    mutationFn: api.createAdmissionTarget,
    onSuccess: () => {
      setToast("志愿目标已加入追踪清单");
      setTargetSchoolName("");
      setTargetSchoolId("");
      setTargetNote("");
      void qc.invalidateQueries({ queryKey: ["admission-targets"] });
    },
    onError: (err) => setToast(err instanceof Error ? `添加失败：${err.message}` : "添加失败"),
  });

  const deleteTargetMutation = useMutation({
    mutationFn: api.deleteAdmissionTarget,
    onSuccess: () => {
      setToast("已移除志愿目标");
      void qc.invalidateQueries({ queryKey: ["admission-targets"] });
    },
  });

  const createLineMutation = useMutation({
    mutationFn: api.createScoreLine,
    onSuccess: () => {
      setToast("已在本机归档官方核验分数线");
      setShowAddLine(false);
      setNewLineNote("");
      void qc.invalidateQueries({ queryKey: ["admission-score-lines"] });
      void qc.invalidateQueries({ queryKey: ["admission-schools"] });
      void qc.invalidateQueries({ queryKey: ["admission-targets"] });
    },
    onError: (err) => setToast(err instanceof Error ? `录入失败：${err.message}` : "录入失败"),
  });

  const prefillTargetFromSchool = (school: AdmissionSchoolOut) => {
    const refLine =
      school.latest_lines.find((l) => l.line_type === "admission_min") ??
      school.latest_lines.find((l) => l.line_type === "filing_min");
    setTargetSchoolId(school.id);
    setTargetSchoolName(school.name);
    setTargetMajor(refLine?.undergrad_major || school.majors_json[0] || "计算机科学与技术");
    if (refLine) setTargetScore(String(Math.round(refLine.score)));
    setTargetTier(school.school_type === "public" ? "rush" : school.school_type === "independent" ? "stable" : "safe");
    switchTab("targets");
    setToast(`已预填「${school.name}」，确认目标分后点击添加即可追踪差距`);
  };

  const inspectSchoolLines = (school: AdmissionSchoolOut) => {
    setLineSchoolId(school.id);
    setLineType("");
    switchTab("lines");
  };

  // 年度三类分数线对比图数据聚合（纯 SVG）
  const yearCompareRows = useMemo(() => {
    const byYear = new Map<
      number,
      { year: number; control: number | null; filing: number | null; admission: number | null }
    >();
    for (const r of scoreLines) {
      const entry = byYear.get(r.year) ?? { year: r.year, control: null, filing: null, admission: null };
      if (r.line_type === "provincial_control") {
        entry.control = entry.control === null ? r.score : Math.max(entry.control, r.score);
      } else if (r.line_type === "filing_min") {
        entry.filing = entry.filing === null ? r.score : Math.max(entry.filing, r.score);
      } else if (r.line_type === "admission_min") {
        entry.admission = entry.admission === null ? r.score : Math.max(entry.admission, r.score);
      }
      byYear.set(r.year, entry);
    }
    return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
  }, [scoreLines]);

  const effectiveScore = targetOverview?.effective_current_score ?? null;

  return (
    <div className="space-y-4">

      {backendPending && (
        <div className="zsb-facet-panel px-4 py-2.5 border-l-2 border-l-[var(--zsb-warm)] text-[12px] text-[var(--zsb-ink-soft)]">
          后端政策接口（`/api/v1/admission/*`）待合并或重启服务：合并后将自动加载河北专业对照、院校库与三类分数线数据。
        </div>
      )}

      {toast && (
        <div className="zsb-facet-panel px-4 py-2.5 border-l-2 border-l-[var(--zsb-accent)] text-[var(--zsb-accent)] text-[12px] font-medium flex items-center justify-between gap-2">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-[11px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
          >
            收起
          </button>
        </div>
      )}

      {/* 顶部标题 + 三类分数线口径说明 + 页签 */}
      <section className="zsb-facet-panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-editorial font-bold text-[20px] text-[var(--zsb-ink)] flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-[var(--zsb-accent)]" />
              河北专升本政策与志愿参考
            </h1>
            <p className="text-[12px] text-[var(--zsb-text-secondary)] flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-[1px]" style={{ backgroundColor: LINE_TYPE_META.provincial_control.color }} />
                <strong>省控线</strong>（联考大类上线门槛）
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-[1px]" style={{ backgroundColor: LINE_TYPE_META.filing_min.color }} />
                <strong>投档线</strong>（平行志愿院校投档最低分）
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-[1px]" style={{ backgroundColor: LINE_TYPE_META.admission_min.color }} />
                <strong>录取最低分</strong>（最终录取最低分）
              </span>
            </p>
          </div>

          <div className="zsb-chip-scroll flex items-center gap-2 sm:flex-wrap sm:overflow-visible -mx-1 px-1 py-0.5">
            {(
              [
                { id: "targets", label: "志愿目标与差距", icon: Target },
                { id: "schools", label: "公办/民办院校库", icon: Building2 },
                { id: "lines", label: "三类分数线对比", icon: GitCompare },
                { id: "majors", label: "专业对照表", icon: BookMarked },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`snap-start shrink-0 min-h-[44px] sm:min-h-0 px-3.5 sm:px-3 py-2 sm:py-1.5 text-[13px] sm:text-[12px] whitespace-nowrap inline-flex items-center gap-1.5 transition cursor-pointer ${
                    active ? "zsb-btn-ink" : "zsb-btn-soft"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-3 py-2 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[11.5px] text-[var(--zsb-text-secondary)] flex items-start gap-2">
          <Info className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0 mt-0.5" />
          <span>
            口径提示：标注「参考样本」的记录仅用于离线趋势演示与志愿梯队演练，正式填报前请以河北省教育考试院及目标院校当年官方公告为准；你也可在「三类分数线对比」中录入官方核验分数线留档。
          </span>
        </div>
      </section>

      {/* ==================== TAB 1: 志愿目标与目标分差距追踪 ==================== */}
      {activeTab === "targets" && (
        <div className="space-y-5">
          {/* 当前能力基准分概览 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="zsb-facet-panel p-4 space-y-1">
              <div className="text-[11.5px] text-[var(--zsb-text-secondary)]">当前有效基准分（500分制）</div>
              <div className="font-mono-index text-[24px] font-bold text-[var(--zsb-accent)]">
                {effectiveScore !== null ? `${effectiveScore.toFixed(1)} 分` : "待评估"}
              </div>
              <div className="text-[11px] text-[var(--zsb-text-muted)]">
                {targetOverview?.score_basis === "mock_exam"
                  ? "依据：最近 500 分全真模考实测"
                  : targetOverview?.score_basis === "practice_estimate"
                  ? "依据：四科练习掌握率加权折算"
                  : "完成一次 500 分模考或练习后自动生成"}
              </div>
            </div>

            <div className="zsb-facet-panel p-4 space-y-1">
              <div className="text-[11.5px] text-[var(--zsb-text-secondary)]">最近全真模考 / 练习折算</div>
              <div className="font-mono-index text-[18px] font-bold text-[var(--zsb-ink)]">
                模考 {targetOverview?.latest_mock_score !== null && targetOverview?.latest_mock_score !== undefined
                  ? `${targetOverview.latest_mock_score.toFixed(1)}`
                  : "—"}
                <span className="text-[12px] font-normal text-[var(--zsb-text-muted)]">
                  {" "}
                  / 折算{" "}
                  {targetOverview?.estimated_practice_score !== null &&
                  targetOverview?.estimated_practice_score !== undefined
                    ? `${targetOverview.estimated_practice_score.toFixed(1)}`
                    : "—"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate("/mock-exam")}
                className="text-[11.5px] text-[var(--zsb-accent)] hover:underline inline-flex items-center gap-1 pt-0.5 cursor-pointer"
              >
                去考一场 500 分全真模考 <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="zsb-facet-panel p-4 space-y-1">
              <div className="text-[11.5px] text-[var(--zsb-text-secondary)]">我的志愿梯队（冲 / 稳 / 保）</div>
              <div className="font-mono-index text-[20px] font-bold text-[var(--zsb-ink)]">
                {targetOverview?.targets.filter((t) => t.priority_tier === "rush").length ?? 0}
                <span className="text-[var(--zsb-text-muted)] font-normal"> / </span>
                {targetOverview?.targets.filter((t) => t.priority_tier === "stable").length ?? 0}
                <span className="text-[var(--zsb-text-muted)] font-normal"> / </span>
                {targetOverview?.targets.filter((t) => t.priority_tier === "safe").length ?? 0}
              </div>
              <button
                type="button"
                onClick={() => switchTab("schools")}
                className="text-[11.5px] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:underline inline-flex items-center gap-1 pt-0.5 cursor-pointer"
              >
                从院校库挑校加入 <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          <ScoreRuler
            provincialLine={303}
            targetScore={primaryTargetScore}
            latestFullMockScore={latestFullMockScore}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* 左侧：目标清单与差距卡 */}
            <section className="lg:col-span-7 space-y-3">
              <h2 className="font-editorial font-bold text-[16.5px] text-[var(--zsb-ink)]">
                志愿目标差距追踪清单
              </h2>

              {targetLoading ? (
                <div className="h-36 zsb-skeleton" />
              ) : !targetOverview || targetOverview.targets.length === 0 ? (
                <div className="zsb-facet-panel p-8 text-center space-y-2.5">
                  <div className="text-[13px] text-[var(--zsb-text-secondary)]">
                    尚未设定冲/稳/保志愿目标。可在下方或右侧表单快速新增，或在「公办/民办院校库」点击一键加入。
                  </div>
                  <button
                    type="button"
                    onClick={() => switchTab("schools")}
                    className="px-3.5 py-1.5 zsb-btn-ink text-[12px]"
                  >
                    浏览河北院校库
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {targetOverview.targets.map((t) => {
                    const tier = TIER_META[t.priority_tier] ?? TIER_META.stable;
                    const risk = RISK_META[t.risk_level] ?? RISK_META.no_score;
                    return (
                      <article
                        key={t.id}
                        className="zsb-paper p-4 space-y-3 transition-shadow hover:shadow-[var(--zsb-shadow-2)]"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`px-2 py-0.5 text-[10.5px] font-semibold border rounded-[2px] ${tier.cls}`}>
                                {tier.label}
                              </span>
                              <h3 className="font-editorial font-bold text-[15.5px] text-[var(--zsb-ink)]">
                                {t.school_name}
                              </h3>
                              <span className="text-[12.5px] text-[var(--zsb-text-secondary)]">
                                · {t.undergrad_major}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                              {t.joint_group} · {CATEGORY_LABEL[t.candidate_category]}
                              {t.reference_year ? ` · 参考 ${t.reference_year} 年三线` : ""}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className={`font-mono-index text-[11.5px] font-semibold ${risk.cls}`}>
                              {risk.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => deleteTargetMutation.mutate(t.id)}
                              title="删除该志愿目标"
                              className="p-1.5 text-[var(--zsb-text-muted)] hover:text-[var(--zsb-coral)] transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11.5px] font-mono-index">
                          <div className="p-2 rounded-[3px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)]">我的目标分</div>
                            <div className="font-bold text-[14px] text-[var(--zsb-ink)]">
                              <TickerNumber value={t.target_score} />
                            </div>
                          </div>
                          <div className="p-2 rounded-[3px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)]">距目标分差</div>
                            <div
                              className={`font-bold text-[14px] ${
                                t.gap_to_target !== null && t.gap_to_target >= 0
                                  ? "text-[var(--zsb-sage)]"
                                  : "text-[var(--zsb-coral)]"
                              }`}
                            >
                              {t.gap_to_target === null ? (
                                formatGap(t.gap_to_target)
                              ) : (
                                <TickerNumber
                                  value={Math.abs(t.gap_to_target)}
                                  decimals={1}
                                  prefix={t.gap_to_target >= 0 ? "+" : "−"}
                                />
                              )}
                            </div>
                          </div>
                          <div className="p-2 rounded-[3px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)]">最新投档 / 录取</div>
                            <div className="font-bold text-[13px] text-[var(--zsb-ink)]">
                              {t.latest_filing_min ?? "—"} / {t.latest_admission_min ?? "—"}
                            </div>
                          </div>
                          <div className="p-2 rounded-[3px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)]">最新省控线</div>
                            <div className="font-bold text-[13px] text-[var(--zsb-ink)]">
                              {t.latest_provincial_control ?? "—"}
                            </div>
                          </div>
                        </div>

                        {t.note && (
                          <div className="text-[11.5px] text-[var(--zsb-text-secondary)] border-l-2 border-[var(--zsb-border-strong)] pl-2.5">
                            {t.note}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 右侧：新增志愿目标（手机端默认收起按钮，减少首屏表单压力） */}
            <section className="lg:col-span-5 zsb-facet-panel p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)] flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[var(--zsb-accent)]" />
                  新增冲 / 稳 / 保志愿目标
                </h2>
                <button
                  type="button"
                  onClick={() => setShowAddTarget((v) => !v)}
                  className="lg:hidden px-2.5 py-1 zsb-btn-soft text-[11.5px]"
                >
                  {showAddTarget ? "收起表单" : "展开添加"}
                </button>
              </div>

              <div className={`${showAddTarget ? "block" : "hidden lg:block"} space-y-2.5 text-[12px]`}>
                <label className="block space-y-1">
                  <span className="text-[var(--zsb-text-secondary)]">联考大类（理工3 / 理工4）</span>
                  <select
                    value={targetJointGroup}
                    onChange={(e) => setTargetJointGroup(e.target.value as "ligong3" | "ligong4")}
                    className="w-full zsb-input px-2.5 py-1.5"
                  >
                    <option value="ligong3">理工 3（计算机 / 软件 / 物联网等）</option>
                    <option value="ligong4">理工 4（电子信息 / 自动化 / 通信等）</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--zsb-text-secondary)]">从院校库快选（可选）</span>
                  <select
                    value={targetSchoolId}
                    onChange={(e) => {
                      const val = e.target.value ? Number(e.target.value) : "";
                      setTargetSchoolId(val);
                      const found = allSchools.find((s) => s.id === val);
                      if (found) {
                        setTargetSchoolName(found.name);
                        if (found.majors_json[0]) setTargetMajor(found.majors_json[0]);
                      }
                    }}
                    className="w-full zsb-input px-2.5 py-1.5"
                  >
                    <option value="">手动输入目标院校...</option>
                    {allSchools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}（{SCHOOL_TYPE_META[s.school_type]?.label ?? s.school_type} · {s.city}）
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[var(--zsb-text-secondary)]">目标院校名称 *</span>
                  <input
                    type="text"
                    value={targetSchoolName}
                    onChange={(e) => setTargetSchoolName(e.target.value)}
                    placeholder="如：河北科技大学"
                    className="w-full zsb-input px-3 py-1.5"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[var(--zsb-text-secondary)]">目标本科专业 *</span>
                  <input
                    type="text"
                    value={targetMajor}
                    onChange={(e) => setTargetMajor(e.target.value)}
                    placeholder="如：计算机科学与技术"
                    className="w-full zsb-input px-3 py-1.5"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">目标分（500分制）</span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      step={0.5}
                      value={targetScore}
                      onChange={(e) => setTargetScore(e.target.value)}
                      className="w-full zsb-input px-3 py-1.5 font-mono-index"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">志愿档位</span>
                    <select
                      value={targetTier}
                      onChange={(e) => setTargetTier(e.target.value as TargetPriorityTier)}
                      className="w-full zsb-input px-2.5 py-1.5"
                    >
                      <option value="rush">冲刺院校</option>
                      <option value="stable">稳妥院校</option>
                      <option value="safe">保底院校</option>
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[var(--zsb-text-secondary)]">考生类别</span>
                  <select
                    value={targetCategory}
                    onChange={(e) => setTargetCategory(e.target.value as CandidateCategory)}
                    className="w-full zsb-input px-2.5 py-1.5"
                  >
                    {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[var(--zsb-text-secondary)]">备注（可选）</span>
                  <input
                    type="text"
                    value={targetNote}
                    onChange={(e) => setTargetNote(e.target.value)}
                    placeholder="如：主攻高数拿 120+ 冲刺该校"
                    className="w-full zsb-input px-3 py-1.5"
                  />
                </label>

                <button
                  type="button"
                  disabled={!targetSchoolName.trim() || !targetMajor.trim() || createTargetMutation.isPending}
                  onClick={() =>
                    createTargetMutation.mutate({
                      school_id: targetSchoolId === "" ? null : targetSchoolId,
                      school_name: targetSchoolName.trim(),
                      undergrad_major: targetMajor.trim(),
                      joint_group: targetJointGroup,
                      candidate_category: targetCategory,
                      target_score: Math.max(0, Math.min(500, Number(targetScore) || 300)),
                      priority_tier: targetTier,
                      note: targetNote.trim(),
                    })
                  }
                  className="w-full py-2 px-4 zsb-btn-ink text-[12.5px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Award className="w-3.5 h-3.5" /> 加入志愿差距追踪
                </button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 公办 / 民办院校库 ==================== */}
      {activeTab === "schools" && (
        <div className="space-y-4">
          <section className="zsb-facet-panel p-4 flex flex-wrap items-center gap-2.5 text-[12px]">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[var(--zsb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={schoolQuery}
                onChange={(e) => setSchoolQuery(e.target.value)}
                placeholder="检索院校名称、招生本科专业..."
                className="w-full zsb-input pl-8 pr-3 py-1.5"
              />
            </div>

            <select
              value={schoolType}
              onChange={(e) => setSchoolType(e.target.value as SchoolType | "")}
              className="zsb-input px-2.5 py-1.5"
              aria-label="筛选办学性质"
            >
              <option value="">全部办学性质</option>
              <option value="public">公办本科</option>
              <option value="independent">独立学院</option>
              <option value="private">民办本科</option>
            </select>

            <select
              value={schoolCity}
              onChange={(e) => setSchoolCity(e.target.value)}
              className="zsb-input px-2.5 py-1.5"
              aria-label="筛选城市"
            >
              <option value="">全部城市</option>
              {cityOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={schoolGroup}
              onChange={(e) => setSchoolGroup(e.target.value)}
              className="zsb-input px-2.5 py-1.5 font-mono-index"
              aria-label="筛选联考组"
            >
              <option value="">全部联考组</option>
              <option value="ligong3">ligong3（理工3）</option>
              <option value="ligong4">ligong4（理工4）</option>
              <option value="jingguan1">jingguan1（经管）</option>
            </select>
          </section>

          {schoolsLoading ? (
            <div className="h-44 zsb-skeleton" />
          ) : schools.length === 0 ? (
            <div className="zsb-facet-panel p-10 text-center text-[12.5px] text-[var(--zsb-text-muted)]">
              当前筛选条件下暂无匹配院校。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {schools.map((school) => {
                const typeMeta = SCHOOL_TYPE_META[school.school_type] ?? SCHOOL_TYPE_META.public;
                const safeUrl = safeExternalUrl(school.official_url);
                const verifyMeta = VERIFY_LABEL[school.verification_status] ?? VERIFY_LABEL.sample_reference;

                return (
                  <article key={school.id} className="zsb-facet-panel p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)]">
                            {school.name}
                          </h3>
                          <span className={`px-2 py-0.5 text-[10.5px] font-semibold border rounded-[2px] ${typeMeta.cls}`}>
                            {typeMeta.label}
                          </span>
                          <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                            {school.city}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] mt-0.5">
                          院校代码 {school.school_code || "—"} · 学费{" "}
                          {school.tuition_min
                            ? `¥${school.tuition_min}${school.tuition_max && school.tuition_max !== school.tuition_min ? `~${school.tuition_max}` : ""}/年`
                            : "详见简章"}
                        </div>
                      </div>

                      <span className="text-[10.5px] font-mono-index px-2 py-0.5 border border-[var(--zsb-border)] rounded-[2px] text-[var(--zsb-text-muted)]">
                        {verifyMeta.label}
                      </span>
                    </div>

                    {school.majors_json.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {school.majors_json.slice(0, 6).map((m) => (
                          <span
                            key={m}
                            className="px-2 py-0.5 text-[11px] rounded-[2px] bg-[var(--zsb-surface-soft)] border border-[var(--zsb-border)] text-[var(--zsb-ink-soft)]"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    )}

                    {school.latest_lines.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[11px] font-mono-index">
                        {school.latest_lines.slice(0, 4).map((l, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)]"
                          >
                            {l.year} {LINE_TYPE_META[l.line_type]?.short} {l.score}分（{l.undergrad_major}）
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--zsb-border)]">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => prefillTargetFromSchool(school)}
                          className="px-2.5 py-1 zsb-btn-ink text-[11.5px]"
                        >
                          设为志愿目标
                        </button>
                        <button
                          type="button"
                          onClick={() => inspectSchoolLines(school)}
                          className="px-2.5 py-1 zsb-btn-soft text-[11.5px]"
                        >
                          对比历年三线
                        </button>
                      </div>

                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-accent)] inline-flex items-center gap-1"
                        >
                          招生官网 <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: 三类分数线对比与官方核验补录 ==================== */}
      {activeTab === "lines" && (
        <div className="space-y-4">
          <section className="zsb-facet-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <select
                value={lineYear ?? ""}
                onChange={(e) => setLineYear(e.target.value ? Number(e.target.value) : undefined)}
                className="zsb-input px-2.5 py-1.5 font-mono-index"
                aria-label="筛选年度"
              >
                <option value="">全部年度</option>
                <option value="2026">2026 年</option>
                <option value="2025">2025 年</option>
                <option value="2024">2024 年</option>
              </select>

              <select
                value={lineGroup}
                onChange={(e) => setLineGroup(e.target.value)}
                className="zsb-input px-2.5 py-1.5 font-mono-index"
                aria-label="筛选联考组"
              >
                <option value="">全部联考组</option>
                <option value="ligong3">ligong3（理工3）</option>
                <option value="ligong4">ligong4（理工4）</option>
                <option value="jingguan1">jingguan1（经管）</option>
              </select>

              <select
                value={lineCategory}
                onChange={(e) => setLineCategory(e.target.value as CandidateCategory | "")}
                className="zsb-input px-2.5 py-1.5"
                aria-label="筛选考生类别"
              >
                <option value="">全部考生类别</option>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>

              <select
                value={lineType}
                onChange={(e) => setLineType(e.target.value as ScoreLineType | "")}
                className="zsb-input px-2.5 py-1.5"
                aria-label="筛选分数线口径"
              >
                <option value="">全部三类口径</option>
                <option value="provincial_control">仅看省控线</option>
                <option value="filing_min">仅看投档线</option>
                <option value="admission_min">仅看录取最低分</option>
              </select>

              <select
                value={lineSchoolId ?? ""}
                onChange={(e) => setLineSchoolId(e.target.value ? Number(e.target.value) : undefined)}
                className="zsb-input px-2.5 py-1.5 max-w-[200px]"
                aria-label="筛选院校"
              >
                <option value="">全部院校（含全省省控）</option>
                {allSchools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowAddLine((v) => !v)}
                className="ml-auto px-3 py-1.5 zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                {showAddLine ? "收起录入" : "录入官方核验线"}
              </button>
            </div>

            {showAddLine && (
              <div className="p-4 rounded-[4px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)] space-y-3 text-[12px]">
                <div className="font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[var(--zsb-sage)]" />
                  本机录入官方核验分数线（严格执行三线口径约束）
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">年度</span>
                    <input
                      type="number"
                      min={2020}
                      max={2035}
                      value={newLineYear}
                      onChange={(e) => setNewLineYear(Number(e.target.value) || 2026)}
                      className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">分数线口径</span>
                    <select
                      value={newLineType}
                      onChange={(e) => {
                        const v = e.target.value as ScoreLineType;
                        setNewLineType(v);
                        if (v === "provincial_control") setNewLineSchoolId("");
                      }}
                      className="w-full zsb-input px-2.5 py-1.5"
                    >
                      <option value="provincial_control">省控线（不选院校）</option>
                      <option value="filing_min">投档线（必选院校）</option>
                      <option value="admission_min">录取最低分（必选院校）</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">考生类别</span>
                    <select
                      value={newLineCategory}
                      onChange={(e) => setNewLineCategory(e.target.value as CandidateCategory)}
                      className="w-full zsb-input px-2.5 py-1.5"
                    >
                      {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">
                      对应院校{newLineType === "provincial_control" ? "（省控线留空）" : " *"}
                    </span>
                    <select
                      disabled={newLineType === "provincial_control"}
                      value={newLineSchoolId}
                      onChange={(e) => setNewLineSchoolId(e.target.value ? Number(e.target.value) : "")}
                      className="w-full zsb-input px-2.5 py-1.5 disabled:opacity-45"
                    >
                      <option value="">请选择院校...</option>
                      {allSchools.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[var(--zsb-text-secondary)]">专业名称</span>
                    <input
                      type="text"
                      value={newLineMajor}
                      onChange={(e) => setNewLineMajor(e.target.value)}
                      className="w-full zsb-input px-2.5 py-1.5"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[var(--zsb-text-secondary)]">分数 *</span>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        step={0.5}
                        value={newLineScore}
                        onChange={(e) => setNewLineScore(e.target.value)}
                        className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[var(--zsb-text-secondary)]">计划数</span>
                      <input
                        type="number"
                        min={0}
                        value={newLinePlanCount}
                        onChange={(e) => setNewLinePlanCount(e.target.value)}
                        placeholder="选填"
                        className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newLineSource}
                    onChange={(e) => setNewLineSource(e.target.value)}
                    placeholder="官方来源说明（必填）..."
                    className="flex-1 zsb-input px-3 py-1.5"
                  />
                  <input
                    type="text"
                    value={newLineNote}
                    onChange={(e) => setNewLineNote(e.target.value)}
                    placeholder="备注（如一志愿/征集口径）..."
                    className="sm:w-56 zsb-input px-3 py-1.5"
                  />
                  <button
                    type="button"
                    disabled={
                      createLineMutation.isPending ||
                      !newLineSource.trim() ||
                      (newLineType !== "provincial_control" && newLineSchoolId === "")
                    }
                    onClick={() =>
                      createLineMutation.mutate({
                        year: newLineYear,
                        joint_group: lineGroup || "ligong3",
                        undergrad_major:
                          newLineType === "provincial_control" ? "联考组通用" : newLineMajor.trim(),
                        school_id: newLineType === "provincial_control" ? null : Number(newLineSchoolId),
                        candidate_category: newLineCategory,
                        line_type: newLineType,
                        score: Number(newLineScore) || 0,
                        full_score: 500,
                        plan_count: newLinePlanCount ? Number(newLinePlanCount) : null,
                        source_ref: newLineSource.trim(),
                        verification_status: "verified",
                        note: newLineNote.trim(),
                      })
                    }
                    className="px-4 py-1.5 zsb-btn-ink text-[12px] disabled:opacity-45"
                  >
                    保存官方线
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 纯 SVG 年度三类分数线对比图 */}
          {yearCompareRows.length > 0 && (
            <section className="zsb-facet-panel p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-editorial font-bold text-[15.5px] text-[var(--zsb-ink)]">
                  年度三类分数线梯度对比（500 分制）
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-index text-[var(--zsb-text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5" style={{ backgroundColor: LINE_TYPE_META.provincial_control.color }} />
                    省控线
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5" style={{ backgroundColor: LINE_TYPE_META.filing_min.color }} />
                    投档最高参考
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5" style={{ backgroundColor: LINE_TYPE_META.admission_min.color }} />
                    录取最低分参考
                  </span>
                  {effectiveScore !== null && (
                    <span className="text-[var(--zsb-accent)] font-bold">
                      --- 当前基准分 {effectiveScore.toFixed(1)}
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <svg
                  viewBox={`0 0 ${Math.max(360, yearCompareRows.length * 140 + 40)} 190`}
                  className="w-full h-48 min-w-[320px]"
                  role="img"
                  aria-label="历年三类分数线对比图"
                >
                  {[100, 200, 300, 400, 500].map((mark) => {
                    const y = 158 - (mark / 500) * 136;
                    return (
                      <g key={mark}>
                        <line
                          x1="36"
                          y1={y}
                          x2={Math.max(350, yearCompareRows.length * 140 + 28)}
                          y2={y}
                          stroke="var(--zsb-border)"
                          strokeDasharray="2 4"
                        />
                        <text
                          x="28"
                          y={y + 3}
                          textAnchor="end"
                          fontSize="9.5"
                          fill="var(--zsb-text-muted)"
                          className="font-mono-index"
                        >
                          {mark}
                        </text>
                      </g>
                    );
                  })}

                  {effectiveScore !== null && (
                    <line
                      x1="36"
                      y1={158 - (Math.min(500, effectiveScore) / 500) * 136}
                      x2={Math.max(350, yearCompareRows.length * 140 + 28)}
                      y2={158 - (Math.min(500, effectiveScore) / 500) * 136}
                      stroke="var(--zsb-accent)"
                      strokeWidth="1.5"
                      strokeDasharray="5 3"
                    />
                  )}

                  {yearCompareRows.map((row, idx) => {
                    const baseX = 62 + idx * 138;
                    const bars = [
                      { val: row.control, color: LINE_TYPE_META.provincial_control.color, dx: 0, lbl: "省控" },
                      { val: row.filing, color: LINE_TYPE_META.filing_min.color, dx: 30, lbl: "投档" },
                      { val: row.admission, color: LINE_TYPE_META.admission_min.color, dx: 60, lbl: "录取" },
                    ];
                    return (
                      <g key={row.year}>
                        {bars.map((b) => {
                          if (b.val === null) return null;
                          const h = Math.max(4, (b.val / 500) * 136);
                          const y = 158 - h;
                          return (
                            <g key={b.lbl}>
                              <title>{`${row.year} ${b.lbl}: ${b.val}分`}</title>
                              <rect x={baseX + b.dx} y={y} width="22" height={h} rx="1" fill={b.color} />
                              <text
                                x={baseX + b.dx + 11}
                                y={y - 4}
                                textAnchor="middle"
                                fontSize="9"
                                fill="var(--zsb-text-secondary)"
                                className="font-mono-index"
                              >
                                {Math.round(b.val)}
                              </text>
                            </g>
                          );
                        })}
                        <text
                          x={baseX + 41}
                          y="176"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="600"
                          fill="var(--zsb-ink)"
                          className="font-mono-index"
                        >
                          {row.year}年
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>
          )}

          {/* 分数线明细表 */}
          <section className="zsb-facet-panel overflow-hidden">
            {linesLoading ? (
              <div className="h-44 zsb-skeleton" />
            ) : scoreLines.length === 0 ? (
              <div className="p-10 text-center text-[12.5px] text-[var(--zsb-text-muted)]">
                当前筛选下暂无分数线记录，可调整筛选或点击右上角「录入官方核验线」。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-[var(--zsb-clay)]/55 text-[var(--zsb-ink)] font-mono-index text-[11px]">
                    <tr>
                      <th className="py-2.5 px-3">年度</th>
                      <th className="py-2.5 px-3">口径</th>
                      <th className="py-2.5 px-3">院校与专业</th>
                      <th className="py-2.5 px-3">考生类别</th>
                      <th className="py-2.5 px-3">分数</th>
                      <th className="py-2.5 px-3">核验与来源</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--zsb-border)]">
                    {scoreLines.map((row) => {
                      const lt = LINE_TYPE_META[row.line_type];
                      const vm = VERIFY_LABEL[row.verification_status] ?? VERIFY_LABEL.sample_reference;
                      return (
                        <tr key={row.id} className="hover:bg-[var(--zsb-surface-soft)]/70">
                          <td className="py-2.5 px-3 font-mono-index font-semibold whitespace-nowrap">
                            {row.year}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className="px-2 py-0.5 text-[10.5px] font-semibold text-[var(--zsb-on-solid)] rounded-[2px]"
                              style={{ backgroundColor: lt.color }}
                            >
                              {lt.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[var(--zsb-ink)]">
                              {row.school_name ?? "河北省全省联考组"}
                            </div>
                            <div className="text-[11px] text-[var(--zsb-text-muted)]">
                              {row.undergrad_major || row.joint_group}
                              {row.plan_count !== null ? ` · 计划 ${row.plan_count} 人` : ""}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-[var(--zsb-text-secondary)]">
                            {CATEGORY_LABEL[row.candidate_category]}
                          </td>
                          <td className="py-2.5 px-3 font-mono-index font-bold text-[14px] text-[var(--zsb-ink)] whitespace-nowrap">
                            {row.score}
                            <span className="text-[10.5px] font-normal text-[var(--zsb-text-muted)]">
                              /{row.full_score}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 max-w-[260px]">
                            <div className="flex items-center gap-1 text-[11px]">
                              {vm.verified && <CheckCircle2 className="w-3 h-3 text-[var(--zsb-sage)] shrink-0" />}
                              <span
                                className={
                                  vm.verified
                                    ? "text-[var(--zsb-sage)] font-semibold"
                                    : "text-[var(--zsb-text-muted)]"
                                }
                              >
                                {vm.label}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)] truncate" title={row.source_ref}>
                              {row.source_ref}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 4: 专业对照表查询 ==================== */}
      {activeTab === "majors" && (
        <div className="space-y-4">
          <section className="zsb-facet-panel p-4 flex flex-wrap items-center gap-2.5 text-[12px]">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[var(--zsb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={majorQuery}
                onChange={(e) => setMajorQuery(e.target.value)}
                placeholder="输入专科专业名称、代码（如 510201）或本科专业名..."
                className="w-full zsb-input pl-8 pr-3 py-1.5"
              />
            </div>

            <select
              value={majorGroup}
              onChange={(e) => setMajorGroup(e.target.value)}
              className="zsb-input px-2.5 py-1.5 font-mono-index"
              aria-label="筛选联考组"
            >
              <option value="">全部联考组</option>
              <option value="ligong3">ligong3（理工3）</option>
              <option value="ligong4">ligong4（理工4）</option>
              <option value="jingguan1">jingguan1（经管）</option>
            </select>
          </section>

          {majorsLoading ? (
            <div className="h-44 zsb-skeleton" />
          ) : majors.length === 0 ? (
            <div className="zsb-facet-panel p-10 text-center text-[12.5px] text-[var(--zsb-text-muted)]">
              未找到匹配的专业对照记录，请更换关键词或切换联考组。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {majors.map((m) => (
                <article key={m.id} className="zsb-facet-panel p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="px-2 py-0.5 text-[11px] font-mono-index font-bold bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] rounded-[2px]">
                      {m.joint_group}
                    </span>
                    <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                      {m.policy_year} 口径 · {VERIFY_LABEL[m.verification_status]?.label ?? "参考样本"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[14px]">
                    <span className="font-semibold text-[var(--zsb-ink)]">
                      {m.junior_major_name}
                      {m.junior_major_code && (
                        <span className="font-mono-index text-[11.5px] text-[var(--zsb-text-muted)] ml-1">
                          ({m.junior_major_code})
                        </span>
                      )}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0" />
                    <span className="font-editorial font-bold text-[var(--zsb-accent)]">
                      {m.undergrad_major_name}
                    </span>
                  </div>

                  {m.exam_subjects_json.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {m.exam_subjects_json.map((sub) => (
                        <span
                          key={sub}
                          className="px-2 py-0.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)]"
                        >
                          {sub}
                        </span>
                      ))}
                    </div>
                  )}

                  {m.note && <div className="text-[11.5px] text-[var(--zsb-text-muted)]">{m.note}</div>}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
