import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Brain,
  CheckSquare,
  ChevronDown,
  Flame,
  Play,
  Printer,
  Save,
  Square,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type {
  KnowledgeNodeTree,
  MasteryStatus,
  WrongBookErrorTag,
  WrongBookSort,
} from "@/api/types";
import { AiTutorBox } from "@/components/AiTutorBox";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import {
  PROVENANCE_FILTER_OPTIONS,
  ProvenanceBadge,
  matchesProvenanceFilter,
  type ProvenanceFilterValue,
} from "@/components/ProvenanceBadge";
import { WrongBookPrintSheet, formatAnswerBrief } from "@/components/WrongBookPrintSheet";
import { WeakPatternRadarPanel } from "@/components/WeakPatternRadarPanel";
import { WrongFsrsReviewPanel } from "@/components/WrongFsrsReviewPanel";
import type { CrystalPalette } from "@/lib/crystalThree";
import { useSpatialStore } from "@/stores/spatial";

const ERROR_TAG_OPTIONS: Array<{ value: WrongBookErrorTag; label: string }> = [
  { value: "concept", label: "概念不清" },
  { value: "calculation", label: "计算失误" },
  { value: "reading", label: "审题偏差" },
  { value: "careless", label: "粗心大意" },
  { value: "other", label: "其他" },
];

const RUBY_PALETTE: CrystalPalette = {
  shellLight: 0xf4d2d9,
  shellDark: 0x4b2330,
  coreLight: 0xc93b57,
  coreDark: 0xf4607b,
  edgeLight: 0x9b364c,
  edgeDark: 0xffa6b8,
  accentHexLight: "#C93B57",
  accentHexDark: "#F4607B",
};

function CrystalHeatTile({
  node,
  subjectId,
  onJumpGraph,
}: {
  node: KnowledgeNodeTree;
  subjectId?: number;
  onJumpGraph: (subId: number) => void;
}) {
  const rate = node.mastery_rate !== null ? Math.round(node.mastery_rate * 100) : null;
  const dotColor =
    node.status === "no_data" || rate === null
      ? "#989286"
      : rate >= 80
      ? "#22845B"
      : rate >= 50
      ? "#C27A1E"
      : "#C93B57";

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => subjectId && onJumpGraph(subjectId)}
        title="点击跃迁至 3D 知识图谱对应学科"
        className="w-full text-left rounded-[1px] border border-[var(--zsb-border)] bg-transparent hover:border-[var(--zsb-border-strong)] p-3 transition relative overflow-hidden"
      >
        <span
          className="absolute inset-y-0 left-0 w-[3px]"
          style={{ backgroundColor: dotColor }}
          aria-hidden="true"
        />
        <div className="flex items-center justify-between gap-2 text-[12.5px] font-semibold pl-1.5">
          <span className="truncate text-[var(--zsb-ink)] flex items-center gap-1.5">
            <span
              className="w-2 h-2 rotate-45 shrink-0"
              style={{ backgroundColor: dotColor, boxShadow: rate !== null && rate < 50 ? `0 0 8px ${dotColor}` : "none" }}
            />
            {node.title}
          </span>
          <span className="shrink-0 font-mono-index text-[11.5px]" style={{ color: dotColor }}>
            {node.status === "no_data" || rate === null ? "待测" : `${rate}%`}
          </span>
        </div>
        <div className="mt-1 pl-1.5 text-[10.5px] text-[var(--zsb-text-muted)] font-mono-index">
          有效作答 {node.attempt_count} 次 · 考纲权重 {node.weight}
        </div>
      </button>

      {node.children?.length > 0 && (
        <div className="pl-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2 border-l border-[var(--zsb-border)]">
          {node.children.map((child) => (
            <CrystalHeatTile
              key={child.id}
              node={child}
              subjectId={subjectId}
              onJumpGraph={onJumpGraph}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function WrongBookPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);

  const [subjectId, setSubjectId] = useState<number | undefined>(() => {
    const raw = searchParams.get("subject");
    return raw ? Number(raw) : undefined;
  });
  const [activeTab, setActiveTab] = useState<"weak" | "due" | "list">(() => {
    const tab = searchParams.get("tab");
    if (tab === "due" || tab === "list" || tab === "weak") return tab;
    return "weak";
  });
  const [statusFilter, setStatusFilter] = useState<MasteryStatus | "">("");
  const [errorTagFilter, setErrorTagFilter] = useState<WrongBookErrorTag | "">("");
  const [provenanceFilter, setProvenanceFilter] = useState<ProvenanceFilterValue>("all");
  const [sortBy, setSortBy] = useState<WrongBookSort>("last_wrong_at");
  const [showMobileHeatmap, setShowMobileHeatmap] = useState(false);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [pulseTick, setPulseTick] = useState(0);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [printOpen, setPrintOpen] = useState(false);

  useEffect(() => {
    const raw = searchParams.get("subject");
    if (raw) setSubjectId(Number(raw));
    const tab = searchParams.get("tab");
    if (tab === "due" || tab === "list" || tab === "weak") setActiveTab(tab);
  }, [searchParams]);

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const activeHeatmapSubject = subjectId ?? subjects[0]?.id;

  const { data: heatmap = [] } = useQuery({
    queryKey: ["heatmap", activeHeatmapSubject],
    queryFn: () => api.getHeatmap(activeHeatmapSubject),
    enabled: Boolean(activeHeatmapSubject),
  });

  const { data: rawItems = [], isLoading } = useQuery({
    queryKey: ["wrong-book", subjectId, statusFilter, errorTagFilter, sortBy],
    queryFn: () =>
      api.getWrongBook({
        subject_id: subjectId,
        mastery_status: statusFilter || undefined,
        error_tag: errorTagFilter || undefined,
        sort_by: sortBy,
      }),
  });

  const items = useMemo(
    () =>
      provenanceFilter === "all"
        ? rawItems
        : rawItems.filter((item) => matchesProvenanceFilter(item.question, provenanceFilter)),
    [rawItems, provenanceFilter]
  );

  const verifyAiMutation = useMutation({
    mutationFn: (qId: number) => api.verifyQuestionAi(qId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
    },
  });

  const subjectMap = useMemo(
    () => new Map(subjects.map((s) => [s.id, s.name])),
    [subjects]
  );

  const visibleSelectedSet = useMemo(() => {
    const valid = new Set(items.map((i) => i.id));
    return new Set(selectedIds.filter((id) => valid.has(id)));
  }, [items, selectedIds]);

  const printItems = useMemo(() => {
    if (visibleSelectedSet.size === 0) return items;
    return items.filter((item) => visibleSelectedSet.has(item.id));
  }, [items, visibleSelectedSet]);

  const toggleSelectItem = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (items.length === 0) return;
    if (visibleSelectedSet.size === items.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((item) => item.id));
    }
  };

  const defaultPaperTitle = useMemo(() => {
    const scopeName = subjectId ? subjectMap.get(subjectId) ?? "专项科目" : "全部科目";
    return `河北专升本错题重测卷 · ${scopeName}`;
  }, [subjectId, subjectMap]);

  const patchMutation = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: number;
      body: { mastery_status?: MasteryStatus; user_note_md?: string; error_tag?: WrongBookErrorTag | null };
    }) => api.patchWrongBook(id, body),
    onSuccess: (_res, vars) => {
      setPulseTick((n) => n + 1);
      triggerPulse(vars.body.mastery_status === "mastered" ? "correct" : "wrong");
      setToast("错题状态与避坑笔记已保存");
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

  const toCardMutation = useMutation({
    mutationFn: (item: (typeof items)[number]) =>
      api.createFlashcard({
        subject_id: item.question.subject_id,
        node_id: item.question.node_id,
        source_question_id: item.question_id,
        card_type: "basic",
        front_md: item.question.stem_md,
        back_md: item.question.analysis_md || formatAnswerBrief(item.question.answer_json),
        mnemonic_hint: item.user_note_md || undefined,
      }),
    onSuccess: () => {
      setPulseTick((n) => n + 1);
      triggerPulse("flip");
      setToast("已铸造为 FSRS 3D 记忆晶卡，可随时切至背卡复习");
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

  return (
    <div className="space-y-4">
      {/* 顶部模式切换：薄弱题型雷达 / 今日到期错题 (FSRS) / 全部错题本 */}
      <div className="zsb-facet-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { key: "weak", label: "薄弱题型雷达" },
              { key: "due", label: "今日到期错题 (FSRS)" },
              { key: "list", label: `全部错题本 (${items.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`cursor-pointer rounded-[6px] border px-3.5 py-1.5 text-[12.5px] font-medium transition ${
                activeTab === t.key
                  ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)] text-[var(--zsb-on-solid)]"
                  : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab !== "list" && (
          <div className="zsb-chip-scroll flex items-center gap-2 sm:flex-wrap sm:overflow-visible text-[13px] sm:text-[12px] w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setSubjectId(undefined)}
              className={`snap-start shrink-0 cursor-pointer min-h-[42px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-[6px] border whitespace-nowrap transition ${
                subjectId === undefined
                  ? "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/55 text-[var(--zsb-ink)] font-semibold"
                  : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
              }`}
            >
              全部科目
            </button>
            {subjects.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSubjectId(s.id)}
                className={`snap-start shrink-0 cursor-pointer min-h-[42px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-[6px] border whitespace-nowrap transition ${
                  subjectId === s.id
                    ? "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/55 text-[var(--zsb-ink)] font-semibold"
                    : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                }`}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeTab === "weak" && (
        <WeakPatternRadarPanel
          subjectId={subjectId}
          onSwitchToDue={() => setActiveTab("due")}
        />
      )}

      {activeTab === "due" && <WrongFsrsReviewPanel subjectId={subjectId} />}

      {activeTab === "list" && (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <aside className="lg:col-span-4 zsb-facet-panel p-4 space-y-3">
          <div className="hidden lg:block">
            <CrystalSpecimenStage
              morphology="fracture"
              palette={RUBY_PALETTE}
              pulseTick={pulseTick}
              alertRipple={items.length > 0}
              caption={items.length > 0 ? `薄弱预警 · ${items.length} 条待攻克` : "0 条错题"}
              className="h-40 w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="zsb-chip-scroll flex items-center gap-2 sm:flex-wrap sm:overflow-visible text-[13px] sm:text-[12px]">
              <button
                type="button"
                onClick={() => setSubjectId(undefined)}
                className={`snap-start shrink-0 min-h-[42px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-[6px] sm:rounded-[1px] border whitespace-nowrap transition ${
                  subjectId === undefined
                    ? "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/55 text-[var(--zsb-ink)] font-semibold"
                    : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                }`}
              >
                全部科目
              </button>
              {subjects.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSubjectId(s.id)}
                  className={`snap-start shrink-0 min-h-[42px] sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-[6px] sm:rounded-[1px] border whitespace-nowrap transition ${
                    subjectId === s.id
                      ? "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/55 text-[var(--zsb-ink)] font-semibold"
                      : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                  }`}
                >
                  {s.name}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as MasteryStatus | "")}
                className="zsb-input px-2 py-1.5 text-[12px]"
              >
                <option value="">全部状态</option>
                <option value="unmastered">未掌握</option>
                <option value="reviewing">复习中</option>
                <option value="mastered">已掌握</option>
              </select>

              <select
                value={errorTagFilter}
                onChange={(e) => setErrorTagFilter(e.target.value as WrongBookErrorTag | "")}
                className="zsb-input px-2 py-1.5 text-[12px]"
              >
                <option value="">全部错因</option>
                {ERROR_TAG_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as WrongBookSort)}
                className="zsb-input px-2 py-1.5 text-[12px]"
              >
                <option value="last_wrong_at">最近出错</option>
                <option value="wrong_count">错题次数</option>
              </select>
            </div>
            <select
              value={provenanceFilter}
              onChange={(e) => setProvenanceFilter(e.target.value as ProvenanceFilterValue)}
              className="zsb-input w-full px-2 py-1.5 text-[12px]"
              title="按内容来源筛选错题"
            >
              {PROVENANCE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  来源：{opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              onClick={() =>
                navigate(
                  activeHeatmapSubject
                    ? `/practice?subject=${activeHeatmapSubject}&only_wrong=1`
                    : "/practice?only_wrong=1"
                )
              }
              className="py-2 px-3 text-[12px] zsb-btn-ink inline-flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" /> 专项重练
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => setPrintOpen(true)}
              className="py-2 px-3 text-[12px] zsb-btn-soft inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
            >
              <Printer className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
              {visibleSelectedSet.size > 0 ? `打印 (${visibleSelectedSet.size})` : "打印试卷"}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowMobileHeatmap((v) => !v)}
            className="lg:hidden w-full py-1.5 text-[11.5px] text-[var(--zsb-text-secondary)] inline-flex items-center justify-center gap-1"
          >
            <span>{showMobileHeatmap ? "收起考纲热力图" : "查看考纲热力图"}</span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMobileHeatmap ? "rotate-180" : ""}`} />
          </button>
        </aside>

        <section
          className={`${
            showMobileHeatmap ? "block" : "hidden lg:block"
          } lg:col-span-8 zsb-facet-panel p-5 space-y-4`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-editorial font-bold text-[16.5px] text-[var(--zsb-ink)] flex items-center gap-2">
              <Flame className="w-4 h-4 text-[var(--zsb-coral)]" />
              考纲薄弱晶簇热力矩阵
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-index text-[var(--zsb-text-secondary)]">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rotate-45 bg-[var(--zsb-text-muted)]" /> 待测</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rotate-45 bg-[var(--zsb-danger)]" /> &lt;50%</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rotate-45 bg-[var(--zsb-warning)]" /> 50–79%</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rotate-45 bg-[var(--zsb-success)]" /> ≥80%</span>
            </div>
          </div>

          {heatmap.length === 0 ? (
            <div className="text-[12px] text-[var(--zsb-text-muted)] py-6 text-center">当前科目暂无考纲晶簇节点。</div>
          ) : (
            <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
              {heatmap.map((root) => (
                <CrystalHeatTile
                  key={root.id}
                  node={root}
                  subjectId={activeHeatmapSubject}
                  onJumpGraph={(sid) => navigate(`/knowledge?subject=${sid}`)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {toast && (
        <div className="zsb-facet-panel px-4 py-2.5 border-l-2 border-l-[var(--zsb-accent)] text-[var(--zsb-accent)] text-[12px] font-medium">
          {toast}
        </div>
      )}

      {/* 下方：错题精密晶面剖解台 */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="font-editorial font-bold text-[17px] text-[var(--zsb-ink)]">
            错题剖解档案
            <span className="font-mono-index text-[12.5px] text-[var(--zsb-text-muted)] font-normal ml-2">
              {items.length} 条记录
            </span>
          </h2>

          {items.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="px-2.5 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1.5"
              >
                {visibleSelectedSet.size === items.length ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-[var(--zsb-text-muted)]" />
                )}
                <span>
                  {visibleSelectedSet.size === items.length
                    ? "取消全选"
                    : visibleSelectedSet.size > 0
                    ? `已选 ${visibleSelectedSet.size}/${items.length} · 全选`
                    : "勾选组卷"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="px-3 py-1.5 zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>
                  {visibleSelectedSet.size > 0
                    ? `打印试卷 (${visibleSelectedSet.size} 题)`
                    : "打印 PDF 试卷"}
                </span>
              </button>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="h-40 zsb-facet-panel animate-pulse" />
        ) : items.length === 0 ? (
          <div className="zsb-facet-panel p-12 text-center space-y-3">
            <div className="text-[13.5px] text-[var(--zsb-text-secondary)]">
              当前筛选条件下暂无错题。刷题判错或手动点「入错题」的题目会自动聚合至此。
            </div>
            <button
              type="button"
              onClick={() => navigate(activeHeatmapSubject ? `/practice?subject=${activeHeatmapSubject}` : "/practice")}
              className="px-4 py-2 zsb-btn-ink text-[12px]"
            >
              前往考场晶面测绘台刷题
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => {
              const draft = noteDrafts[item.id] ?? item.user_note_md;
              return (
                <article
                  key={item.id}
                  className="zsb-facet-panel p-5 space-y-3.5 relative overflow-hidden"
                >
                  <span
                    className="absolute inset-y-0 left-0 w-[3px] bg-[var(--zsb-coral)]"
                    aria-hidden="true"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] pl-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none pr-0.5">
                        <input
                          type="checkbox"
                          checked={visibleSelectedSet.has(item.id)}
                          onChange={() => toggleSelectItem(item.id)}
                          aria-label={`勾选错题 #${item.question_id} 加入打印试卷`}
                          className="w-3.5 h-3.5 accent-[var(--zsb-accent)]"
                        />
                      </label>
                      <span className="px-2.5 py-0.5 rounded-[4px] bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/35 text-[var(--zsb-coral)] font-mono-index font-bold">
                        错 {item.wrong_count} 次
                      </span>
                      <span className="text-[var(--zsb-text-muted)] font-mono-index text-[11px]">
                        QUESTION #{item.question_id}
                      </span>
                      <ProvenanceBadge
                        sourceOrigin={item.question.source_origin}
                        needsReview={item.question.needs_review}
                        compact
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.question.needs_review && (
                        <button
                          type="button"
                          disabled={verifyAiMutation.isPending}
                          onClick={() => verifyAiMutation.mutate(item.question.id)}
                          className="px-2.5 py-1 zsb-btn-ink text-[11px] inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          确认无误
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toCardMutation.mutate(item)}
                        className="px-2.5 py-1 zsb-btn-soft text-[11px] inline-flex items-center gap-1"
                      >
                        <Brain className="w-3 h-3 text-[var(--zsb-iris)]" /> 存为背卡
                      </button>
                      <select
                        value={item.error_tag ?? ""}
                        onChange={(e) =>
                          patchMutation.mutate({
                            id: item.id,
                            body: {
                              error_tag: (e.target.value || null) as WrongBookErrorTag | null,
                            },
                          })
                        }
                        className="zsb-input px-2 py-1 text-[11.5px]"
                        title="标注错因"
                      >
                        <option value="">标错因</option>
                        {ERROR_TAG_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={item.mastery_status}
                        onChange={(e) =>
                          patchMutation.mutate({
                            id: item.id,
                            body: { mastery_status: e.target.value as MasteryStatus },
                          })
                        }
                        className="zsb-input px-2 py-1 font-medium text-[11.5px]"
                      >
                        <option value="unmastered">未掌握</option>
                        <option value="reviewing">复习中</option>
                        <option value="mastered">已掌握</option>
                      </select>
                    </div>
                  </div>

                  <div className="pl-1">
                    <SafeMarkdown content={item.question.stem_md} className="text-sm md:text-[15px]" />
                  </div>

                  <div className="ml-1 rounded-[1px] border border-dashed border-[var(--zsb-border-strong)] bg-transparent p-3.5 text-[12.5px] space-y-1.5">
                    <div className="text-[var(--zsb-accent)] font-bold">
                      标准答案：{formatAnswerBrief(item.question.answer_json)}
                    </div>
                    {item.question.analysis_md && (
                      <SafeMarkdown content={item.question.analysis_md} className="text-[12.5px]" />
                    )}
                    <AiTutorBox
                      subjectId={item.question.subject_id}
                      subjectName={subjectMap.get(item.question.subject_id) ?? "专升本"}
                      stem={item.question.stem_md}
                      options={
                        item.question.options_json && !Array.isArray(item.question.options_json)
                          ? (item.question.options_json as Record<string, string>)
                          : undefined
                      }
                      correctAnswer={formatAnswerBrief(item.question.answer_json)}
                      originalAnalysis={item.question.analysis_md ?? undefined}
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pl-1">
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) =>
                        setNoteDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="记录个人错因与避坑标注（仅本机保存，绝不随共享包导出）..."
                      className="flex-1 zsb-input px-3.5 py-2 text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchMutation.mutate({
                          id: item.id,
                          body: { user_note_md: draft },
                        })
                      }
                      disabled={patchMutation.isPending}
                      className="px-4 py-2 text-[12px] zsb-btn-ink inline-flex items-center justify-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      保存标注
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      </>
      )}

      <WrongBookPrintSheet
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        items={printItems}
        subjectMap={subjectMap}
        defaultTitle={defaultPaperTitle}
      />
    </div>
  );
}
