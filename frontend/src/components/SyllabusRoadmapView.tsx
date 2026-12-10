import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, useInView, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Brain,
  CheckCircle2,
  Compass,
  FileText,
  Layers,
  Search,
  Sparkles,
  Target,
} from "lucide-react";
import type { GraphNode } from "@/api/types";
import { BottomSheet } from "@/components/mobile";
import { InkPressable } from "@/components/ink";
import { DUR, EASE } from "@/lib/motion";
import {
  getPedagogyModeMeta,
  getSpineSubject,
  type SpineChapter,
  type SpineSection,
} from "@/lib/subjectPedagogy";

interface SyllabusRoadmapViewProps {
  subjectId: number;
  subjectCode: string;
  nodes: GraphNode[];
  selectedNodeId: number | null;
  onOpenSectionStudy: (node: GraphNode | null, sectionUid: string) => void;
  onJumpPractice: (nodeId?: number | null) => void;
}

const STAGE_META: Record<
  SpineChapter["stage"],
  { pill: string; accentBorder: string; desc: string }
> = {
  foundation: {
    pill: "bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] border-[var(--zsb-accent)]/35",
    accentBorder: "border-l-[var(--zsb-accent)]",
    desc: "地基先行：先打通定义、语法、数制与基本概念，防止后续刷大题卡壳。",
  },
  core: {
    pill: "bg-[var(--zsb-warning-soft)] text-[var(--zsb-warning-strong)] border-[var(--zsb-warning)]/45",
    accentBorder: "border-l-[var(--zsb-warning)]",
    desc: "拉分主战场：占卷面 60%–75% 核心分值，配套笔试 SOP 与母题精练。",
  },
  sprint: {
    pill: "bg-[var(--zsb-iris)]/14 text-[var(--zsb-iris)] border-[var(--zsb-iris)]/35",
    accentBorder: "border-l-[var(--zsb-iris)]",
    desc: "保底抢分带：规则固定、投入产出比极高，考前锁死模板与审题套路。",
  },
};

export function SyllabusRoadmapView({
  subjectId,
  subjectCode,
  nodes,
  selectedNodeId,
  onOpenSectionStudy,
  onJumpPractice,
}: SyllabusRoadmapViewProps) {
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const routeRef = useRef<HTMLDivElement | null>(null);
  const routeInView = useInView(routeRef, { once: true, amount: 0.1 });
  const spine = getSpineSubject(subjectCode);
  const [stageFilter, setStageFilter] = useState<"all" | SpineChapter["stage"]>("all");
  const [query, setQuery] = useState("");
  const [sheetSection, setSheetSection] = useState<{ sec: SpineSection; dbNode: GraphNode | null } | null>(null);

  const nodeByUid = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) {
      map.set(n.uid, n);
    }
    return map;
  }, [nodes]);

  const titleByUid = useMemo(() => {
    const map = new Map<string, string>();
    if (!spine) return map;
    for (const ch of spine.chapters) {
      for (const s of ch.sections) {
        map.set(s.uid, s.title);
      }
    }
    return map;
  }, [spine]);

  const stats = useMemo(() => {
    let totalSections = 0;
    let totalNotes = 0;
    let totalQuestions = 0;
    let masteredCount = 0;
    if (spine) {
      for (const ch of spine.chapters) {
        for (const sec of ch.sections) {
          totalSections += 1;
          const gn = nodeByUid.get(sec.uid);
          if (gn) {
            totalNotes += gn.note_count;
            totalQuestions += gn.question_count;
            if (gn.mastery_status === "ok" && (gn.mastery_rate ?? 0) >= 0.75) {
              masteredCount += 1;
            }
          }
        }
      }
    }
    return { totalSections, totalNotes, totalQuestions, masteredCount };
  }, [spine, nodeByUid]);

  const filteredChapters = useMemo(() => {
    if (!spine) return [];
    const q = query.trim().toLowerCase();
    return spine.chapters
      .filter((ch) => stageFilter === "all" || ch.stage === stageFilter)
      .map((ch) => {
        if (!q) return ch;
        const matchedSections = ch.sections.filter(
          (sec) =>
            sec.title.toLowerCase().includes(q) ||
            sec.exam_focus.toLowerCase().includes(q) ||
            sec.keywords.some((kw) => kw.toLowerCase().includes(q)) ||
            ch.title.toLowerCase().includes(q)
        );
        return { ...ch, sections: matchedSections };
      })
      .filter((ch) => ch.sections.length > 0);
  }, [spine, stageFilter, query]);

  if (!spine) {
    return (
      <div className="zsb-facet-panel p-8 text-center text-[13px] text-[var(--zsb-text-secondary)]">
        正在载入科目考纲主线...
      </div>
    );
  }

  const renderSectionCard = (sec: SpineSection) => {
    const dbNode = nodeByUid.get(sec.uid) ?? null;
    const isSelected = Boolean(dbNode && dbNode.id === selectedNodeId);
    const modeMeta = getPedagogyModeMeta(sec.pedagogy_mode);
    const masteryPct =
      dbNode && dbNode.mastery_status === "ok"
        ? Math.round((dbNode.mastery_rate ?? 0) * 100)
        : null;

    return (
      <div
        key={sec.uid}
        className={`group rounded-[6px] border p-4 transition-colors duration-200 flex flex-col justify-between gap-3 ${
          isSelected
            ? "bg-[var(--zsb-accent-soft)]/55 border-[var(--zsb-accent)]"
            : "bg-[var(--zsb-surface)]/90 border-[var(--zsb-border)] hover:border-[var(--zsb-border-strong)]"
        }`}
      >
        <div className="space-y-2">
          {/* 顶部：Step 序号 + 笔试训练范式标签 + 分值定位 */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] font-mono-index font-semibold">
                Step {String(sec.step_order).padStart(2, "0")}
              </span>
              <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-surface-soft)] border border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] font-medium">
                {modeMeta.badge}
              </span>
            </div>
            <span className="font-mono-index font-semibold text-[var(--zsb-accent)]">
              {sec.score_label}
            </span>
          </div>

          {/* 考点标题与考纲笔试聚焦点 */}
          <div>
            <h4 className="text-[15px] font-semibold text-[var(--zsb-ink)] leading-snug">
              {sec.title}
            </h4>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--zsb-text-secondary)]">
              {sec.exam_focus}
            </p>
          </div>

          {/* 前置先修依赖提示 */}
          {sec.prereq_uids.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-[var(--zsb-text-muted)]">
              <Compass className="w-3 h-3 shrink-0 text-[var(--zsb-accent)]" />
              <span>先修：</span>
              {sec.prereq_uids.map((pUid) => {
                const pNode = nodeByUid.get(pUid) ?? null;
                const pTitle = titleByUid.get(pUid) ?? pUid;
                return (
                  <button
                    key={pUid}
                    type="button"
                    onClick={() => onOpenSectionStudy(pNode, pUid)}
                    className="cursor-pointer px-1.5 py-0.5 rounded-[4px] bg-[var(--zsb-surface-soft)] hover:text-[var(--zsb-ink)] border border-[var(--zsb-border)] transition-colors truncate max-w-[180px]"
                    title={`跳转先修考点：${pTitle}`}
                  >
                    {pTitle}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部：归位资源统计条 + 动作按钮 */}
        <div className="pt-2.5 border-t border-[var(--zsb-border)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] text-[var(--zsb-text-secondary)] font-mono-index">
            <span className="inline-flex items-center gap-1" title="本节结构化讲义数">
              <FileText className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
              讲义 {dbNode?.note_count ?? 0}
            </span>
            <span className="inline-flex items-center gap-1" title="本节归位笔试真题/母题数">
              <BookOpen className="w-3.5 h-3.5 text-[var(--zsb-warning)]" />
              题 {dbNode?.question_count ?? 0}
            </span>
            <span className="inline-flex items-center gap-1" title="本节待复习闪卡">
              <Brain className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
              待背 {dbNode?.due_card_count ?? 0}
            </span>
            {masteryPct !== null && (
              <span className="inline-flex items-center gap-1 text-[var(--zsb-success)] font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {masteryPct}%
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <InkPressable
              variant="soft"
              size="sm"
              onClick={() => onJumpPractice(dbNode?.id ?? null)}
            >
              刷本节题
              <ArrowUpRight className="w-3 h-3 opacity-75" />
            </InkPressable>
            <InkPressable
              variant="ink"
              size="sm"
              onClick={() => {
                if (typeof window !== "undefined" && window.innerWidth < 768) {
                  setSheetSection({ sec, dbNode });
                  return;
                }
                onOpenSectionStudy(dbNode, sec.uid);
              }}
            >
              笔试研习
              <ArrowRight className="w-3 h-3" />
            </InkPressable>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* 顶部：河北省教育考试院官方考纲蓝图与闭卷笔试总策略 */}
      <section className="zsb-facet-panel p-5 space-y-3.5 border-l-[3px] border-l-[var(--zsb-accent)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold border border-[var(--zsb-accent)]/35">
                官方考纲阶梯主线
              </span>
              <span className="font-mono-index text-[var(--zsb-text-muted)]">
                满分 {spine.exam_blueprint.full_score} 分 · 限时 {spine.exam_blueprint.duration_min} 分钟 ·{" "}
                {spine.exam_blueprint.exam_mode}
              </span>
            </div>
            <h2 className="font-editorial text-[19px] font-bold text-[var(--zsb-ink)]">
              {spine.subject_name} · 闭卷笔试题型结构与递进学习路线
            </h2>
          </div>

          <div className="grid grid-cols-3 divide-x divide-[var(--zsb-border)] rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 px-2 py-1.5 text-center text-[11px]">
            <div className="px-2.5">
              <div className="text-[var(--zsb-text-muted)]">考纲考点</div>
              <div className="font-mono-index text-[14px] font-bold text-[var(--zsb-ink)]">
                {spine.chapters.length}章/{stats.totalSections}节
              </div>
            </div>
            <div className="px-2.5">
              <div className="text-[var(--zsb-text-muted)]">归位讲义</div>
              <div className="font-mono-index text-[14px] font-bold text-[var(--zsb-accent)]">
                {stats.totalNotes}
              </div>
            </div>
            <div className="px-2.5">
              <div className="text-[var(--zsb-text-muted)]">配套题库</div>
              <div className="font-mono-index text-[14px] font-bold text-[var(--zsb-ink)]">
                {stats.totalQuestions}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[12.5px]">
          <div className="rounded-[5px] bg-[var(--zsb-surface-soft)]/80 border border-[var(--zsb-border)] px-3.5 py-2.5 flex items-start gap-2.5">
            <Target className="w-4 h-4 text-[var(--zsb-accent)] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-[var(--zsb-ink)]">卷面真实题型分值：</span>
              <span className="text-[var(--zsb-text-secondary)]">
                {spine.exam_blueprint.question_types_summary}
              </span>
            </div>
          </div>
          <div className="rounded-[5px] bg-[var(--zsb-warning-soft)]/40 border border-[var(--zsb-warning)]/35 px-3.5 py-2.5 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-[var(--zsb-warning)] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-[var(--zsb-ink)]">提分先后策略：</span>
              <span className="text-[var(--zsb-text-secondary)]">
                {spine.exam_blueprint.core_strategy}
              </span>
            </div>
          </div>
        </div>

        {/* 阶段筛选 + 搜索 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            {(
              [
                ["all", "全部阶梯"],
                ["foundation", "阶段一 · 先修基石"],
                ["core", "阶段二 · 高分核心"],
                ["sprint", "阶段三 · 技巧抢分"],
              ] as const
            ).map(([key, label]) => {
              const active = stageFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStageFilter(key)}
                  className={`cursor-pointer px-3 py-1.5 rounded-[5px] border text-[12px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] border-[var(--zsb-ink)] font-semibold"
                      : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="relative min-w-[220px] flex-1 sm:flex-none sm:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--zsb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索章节、公式、题型关键词..."
              className="w-full zsb-input pl-8 pr-3 py-1.5 text-[12px] rounded-[5px]"
            />
          </div>
        </div>
      </section>

      {/* 按先修顺序排列的章节与考点卡片（带 SVG 测绘路线连线） */}
      <div ref={routeRef} className="space-y-4">
        {filteredChapters.length === 0 ? (
          <div className="zsb-facet-panel p-10 text-center text-[13px] text-[var(--zsb-text-secondary)]">
            未找到匹配「{query}」的考纲章节，请尝试更换关键词或切换阶段。
          </div>
        ) : (
          filteredChapters.map((ch, chIdx) => {
            const stMeta = STAGE_META[ch.stage];
            const masteredInCh = ch.sections.filter((s) => {
              const gn = nodeByUid.get(s.uid);
              return gn && gn.mastery_status === "ok" && (gn.mastery_rate ?? 0) >= 0.75;
            }).length;
            const chState: "mastered" | "active" | "unstudied" =
              masteredInCh === ch.sections.length && ch.sections.length > 0
                ? "mastered"
                : masteredInCh > 0 || chIdx === 0
                  ? "active"
                  : "unstudied";

            return (
              <div key={ch.uid} className="space-y-2">
                {chIdx > 0 && (
                  <div className="pl-6 h-5 flex items-center" aria-hidden="true">
                    <svg width="24" height="20" viewBox="0 0 24 20" className="overflow-visible">
                      {chState === "mastered" ? (
                        <line
                          x1="12"
                          y1="0"
                          x2="12"
                          y2="20"
                          stroke="var(--zsb-accent)"
                          strokeWidth={2.25}
                          strokeLinecap="round"
                        />
                      ) : chState === "active" ? (
                        <motion.path
                          d="M12 0 L12 20"
                          stroke="var(--zsb-accent)"
                          strokeWidth={2.25}
                          strokeLinecap="round"
                          initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
                          animate={routeInView ? { pathLength: 1 } : undefined}
                          transition={
                            reduced
                              ? { duration: 0 }
                              : { duration: DUR.scene, ease: EASE.brush }
                          }
                        />
                      ) : (
                        <line
                          x1="12"
                          y1="0"
                          x2="12"
                          y2="20"
                          stroke="var(--zsb-border-strong)"
                          strokeWidth={1}
                          strokeDasharray="4 4"
                        />
                      )}
                    </svg>
                  </div>
                )}
                <section
                  className={`zsb-facet-panel p-5 space-y-3.5 border-l-[3px] ${stMeta.accentBorder}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[var(--zsb-border)]">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className={`px-2 py-0.5 rounded-[4px] border font-semibold ${stMeta.pill}`}>
                          {ch.stage_label}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-index text-[var(--zsb-text-muted)]">
                          <Layers className="w-3 h-3" />第 {ch.chapter_order} 章 · {ch.score_label}
                        </span>
                      </div>
                      <h3 className="font-editorial text-[17px] font-bold text-[var(--zsb-ink)]">
                        {ch.title}
                      </h3>
                      <p className="text-[12.5px] text-[var(--zsb-text-secondary)]">{ch.summary_md}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {ch.sections.map(renderSectionCard)}
                  </div>
                </section>
              </div>
            );
          })
        )}
      </div>

      {/* 手机端节点快捷抽屉（两档吸附 [0.5, 0.92]） */}
      <BottomSheet
        open={Boolean(sheetSection)}
        onClose={() => setSheetSection(null)}
        title={sheetSection?.sec.title}
        subtitle={sheetSection?.sec.score_label}
        snapPoints={[0.5, 0.92]}
      >
        {sheetSection && (
          <div className="space-y-4">
            <p className="zsb-t-reading text-[var(--zsb-text-secondary)]">
              {sheetSection.sec.exam_focus}
            </p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="zsb-paper p-2.5">
                <div className="zsb-t-meta text-[var(--zsb-text-muted)]">题数</div>
                <div className="font-mono-index text-[16px] font-bold text-[var(--zsb-ink)]">
                  {sheetSection.dbNode?.question_count ?? 0}
                </div>
              </div>
              <div className="zsb-paper p-2.5">
                <div className="zsb-t-meta text-[var(--zsb-text-muted)]">笔记</div>
                <div className="font-mono-index text-[16px] font-bold text-[var(--zsb-ink)]">
                  {sheetSection.dbNode?.note_count ?? 0}
                </div>
              </div>
              <div className="zsb-paper p-2.5">
                <div className="zsb-t-meta text-[var(--zsb-text-muted)]">到期卡</div>
                <div className="font-mono-index text-[16px] font-bold text-[var(--zsb-accent)]">
                  {sheetSection.dbNode?.due_card_count ?? 0}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <InkPressable
                variant="seal"
                size="md"
                onClick={() => {
                  const nodeId = sheetSection.dbNode?.id ?? null;
                  setSheetSection(null);
                  onJumpPractice(nodeId);
                }}
              >
                刷本节
              </InkPressable>
              <InkPressable
                variant="soft"
                size="md"
                onClick={() => {
                  setSheetSection(null);
                  navigate(`/flashcards?subject=${subjectId}`);
                }}
              >
                背本节
              </InkPressable>
              <InkPressable
                variant="ink"
                size="md"
                onClick={() => {
                  const target = sheetSection;
                  setSheetSection(null);
                  onOpenSectionStudy(target.dbNode, target.sec.uid);
                }}
              >
                看笔记
              </InkPressable>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
