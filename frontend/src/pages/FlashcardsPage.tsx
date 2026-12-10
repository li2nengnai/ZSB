import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Calculator,
  CheckCircle2,
  Eye,
  Lightbulb,
  Pencil,
  PenLine,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "@/api/endpoints";
import { markCloudSyncDirty } from "@/lib/autoCloudSync";
import type { Flashcard } from "@/api/types";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import {
  PROVENANCE_FILTER_OPTIONS,
  ProvenanceBadge,
  matchesProvenanceFilter,
  type ProvenanceFilterValue,
} from "@/components/ProvenanceBadge";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { ScratchpadCanvas } from "@/components/ScratchpadCanvas";
import type { CrystalPalette } from "@/lib/crystalThree";
import { inspectFlashcardForWrittenDrill } from "@/lib/subjectPedagogy";
import { detectHorizontalSwipe } from "@/lib/touchSwipe";
import { StickyActionDock } from "@/components/mobile";
import { EmptyState, ForecastBars, ScrollHeader } from "@/components/ink";
import { forecastDue } from "@/lib/flow/fsrsForecast";
import { previewIntervals } from "@/lib/offlineEngine/fsrs5";
import { SPRING } from "@/lib/motion";
import { triggerHaptic } from "@/lib/haptics";
import { useSpatialStore } from "@/stores/spatial";
import { useStudyFlow } from "@/stores/studyFlow";

function formatIntervalDays(days: number): string {
  if (!Number.isFinite(days) || days < 1) {
    return `${Math.max(1, Math.round(Math.max(0, days) * 1440))}分钟`;
  }
  if (days < 30) {
    return `${Math.round(days)}天`;
  }
  return `${Math.max(1, Math.round(days / 30))}月`;
}

const AMETHYST_PALETTE: CrystalPalette = {
  shellLight: 0xe2dcf0,
  shellDark: 0x312648,
  coreLight: 0x665292,
  coreDark: 0xbca8e8,
  edgeLight: 0x4d3d73,
  edgeDark: 0xd9ccf7,
  accentHexLight: "#665292",
  accentHexDark: "#BCA8E8",
};

function newReviewId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `rev-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function renderClozeFront(md: string, revealed: boolean): string {
  if (revealed) {
    return md.replace(/\{\{c\d+::(.*?)\}\}/g, "**【$1】**");
  }
  return md.replace(/\{\{c\d+::(.*?)\}\}/g, " `______` ");
}

export function FlashcardsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);

  const [subjectId, setSubjectId] = useState<number | undefined>(
    searchParams.get("subject") ? Number(searchParams.get("subject")) : undefined
  );
  const [provenanceFilter, setProvenanceFilter] = useState<ProvenanceFilterValue>("all");
  const targetCardIds = useMemo(() => {
    const raw = searchParams.get("card_ids");
    if (!raw) return null;
    const ids = raw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    return ids.length ? new Set(ids) : null;
  }, [searchParams]);
  const [revealed, setRevealed] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [reviewId, setReviewId] = useState<string>(newReviewId);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [sessionReviewedCount, setSessionReviewedCount] = useState(0);
  const fromPractice = searchParams.get("from") === "practice";
  const [showCreate, setShowCreate] = useState(false);
  const [editingCard, setEditingCard] = useState(false);
  const [editFront, setEditFront] = useState("");
  const [editBack, setEditBack] = useState("");
  const [editHint, setEditHint] = useState("");
  const [pulseTick, setPulseTick] = useState(0);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const touchStartRef = useRef<{ x: number; y: number; ts: number } | null>(null);

  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [newHint, setNewHint] = useState("");
  const [newType, setNewType] = useState<Flashcard["card_type"]>("cloze");

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const { data: rawDueCards = [], isLoading } = useQuery({
    queryKey: ["due-flashcards", subjectId, targetCardIds ? [...targetCardIds].join(",") : ""],
    queryFn: async () => {
      if (targetCardIds) {
        const all = await api.listFlashcards({ subject_id: subjectId });
        return all.filter((c) => targetCardIds.has(c.id));
      }
      return api.getDueFlashcards(subjectId);
    },
  });

  const dueCards = useMemo(
    () =>
      provenanceFilter === "all"
        ? rawDueCards
        : rawDueCards.filter((c) => matchesProvenanceFilter(c, provenanceFilter)),
    [rawDueCards, provenanceFilter]
  );

  // 到期背卡统一口径：仅统计已学过且到期的复习卡（state !== "new"），新卡单独标注
  const dueReviewCount = useMemo(
    () => dueCards.filter((c) => c.fsrs_state && c.fsrs_state.state !== "new").length,
    [dueCards]
  );
  const newCardCount = dueCards.length - dueReviewCount;
  const totalSubjectDue = useMemo(
    () => subjects.reduce((acc, s) => acc + s.due_card_count, 0),
    [subjects]
  );

  const currentCard = dueCards[0] ?? null;
  const activeSubId = subjectId ?? currentCard?.subject_id ?? subjects[0]?.id;
  const activeSubjectObj = subjects.find((s) => s.id === activeSubId) ?? null;
  const activeSubName = activeSubjectObj?.name ?? null;
  const activeSubCode = activeSubjectObj?.code;

  // v0.19 笔试靶向自测模式状态
  const [drillMode, setDrillMode] = useState<"written" | "quick">("written");
  const [spellInput, setSpellInput] = useState("");
  const [spellChecked, setSpellChecked] = useState(false);
  const [showMathPad, setShowMathPad] = useState(false);
  const [itDraftAnswer, setItDraftAnswer] = useState("");
  const [checkedRubricIdx, setCheckedRubricIdx] = useState<Set<number>>(new Set());

  const cardDrillSpec = useMemo(
    () =>
      currentCard
        ? inspectFlashcardForWrittenDrill(
            activeSubCode,
            currentCard.front_md,
            currentCard.back_md
          )
        : { englishTargetWord: null, politicsRubricPoints: [], isItTrueFalse: false },
    [currentCard, activeSubCode]
  );

  const recommendedRating = useMemo<1 | 2 | 3 | 4 | null>(() => {
    if (
      drillMode !== "written" ||
      activeSubCode !== "politics" ||
      cardDrillSpec.politicsRubricPoints.length === 0 ||
      checkedRubricIdx.size === 0
    ) {
      return null;
    }
    const ratio = checkedRubricIdx.size / cardDrillSpec.politicsRubricPoints.length;
    if (ratio >= 0.99) return 3;
    if (ratio >= 0.5) return 2;
    return 1;
  }, [drillMode, activeSubCode, cardDrillSpec.politicsRubricPoints.length, checkedRubricIdx]);

  useEffect(() => {
    setRevealed(false);
    setShowHint(false);
    setEditingCard(false);
    setReviewId(newReviewId());
    setTilt({ rx: 0, ry: 0 });
    setSpellInput("");
    setSpellChecked(false);
    setItDraftAnswer("");
    setCheckedRubricIdx(new Set());
  }, [currentCard?.id]);

  const flipCard = () => {
    setRevealed(true);
    setPulseTick((n) => n + 1);
    triggerPulse("flip");
  };

  const reviewMutation = useMutation({
    mutationFn: ({ cardId, rating }: { cardId: number; rating: 1 | 2 | 3 | 4 }) =>
      api.reviewFlashcard(cardId, { client_review_id: reviewId, rating }),
    onSuccess: (res) => {
      setPulseTick((n) => n + 1);
      setSessionReviewedCount((n) => n + 1);
      triggerPulse("flip");
      useStudyFlow.getState().progress("due_cards", 1);
      markCloudSyncDirty(1);
      setLastFeedback(
        `已记录 FSRS 评分：下次复习间隔 ${res.fsrs_state.scheduled_days} 天（当前状态：${res.fsrs_state.state}）`
      );
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["all-flashcards-forecast"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ cardId, body }: { cardId: number; body: { front_md?: string; back_md?: string; mnemonic_hint?: string | null } }) =>
      api.updateFlashcard(cardId, body),
    onSuccess: () => {
      setEditingCard(false);
      setLastFeedback("背卡内容已更新");
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (cardId: number) => api.deleteFlashcard(cardId),
    onSuccess: () => {
      setLastFeedback("已删除该背卡");
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

  const openEditCurrent = () => {
    if (!currentCard) return;
    setEditFront(currentCard.front_md);
    setEditBack(currentCard.back_md);
    setEditHint(currentCard.mnemonic_hint ?? "");
    setEditingCard(true);
  };

  const { data: allCardsForForecast = [] } = useQuery({
    queryKey: ["all-flashcards-forecast", subjectId],
    queryFn: () => api.listFlashcards({ subject_id: subjectId }),
    staleTime: 60_000,
    retry: false,
  });

  const forecastBuckets = useMemo(
    () => forecastDue(allCardsForForecast, new Date(), 4),
    [allCardsForForecast],
  );

  const previewMap = useMemo(() => {
    if (!currentCard) return null;
    const raw = previewIntervals(currentCard.fsrs_state ?? null, new Date());
    return {
      1: formatIntervalDays(raw[1]),
      2: formatIntervalDays(raw[2]),
      3: formatIntervalDays(raw[3]),
      4: formatIntervalDays(raw[4]),
    } as Record<1 | 2 | 3 | 4, string>;
  }, [currentCard]);

  const [swipeDragX, setSwipeDragX] = useState(0);

  const handleCardTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    if (t) {
      touchStartRef.current = { x: t.clientX, y: t.clientY, ts: Date.now() };
      setSwipeDragX(0);
    }
  };

  const handleCardTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || !revealed || reviewMutation.isPending) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) * 1.15) {
      setSwipeDragX(Math.max(-160, Math.min(160, dx)));
    }
  };

  const handleCardTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const currentDrag = swipeDragX;
    setSwipeDragX(0);
    if (!touchStartRef.current || !currentCard || reviewMutation.isPending) return;
    const t = e.changedTouches[0];
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!t) return;

    const rawDx = t.clientX - start.x;
    if (revealed && Math.abs(rawDx) > 96) {
      if (rawDx > 0) {
        triggerHaptic("success");
        reviewMutation.mutate({ cardId: currentCard.id, rating: 3 });
      } else {
        triggerHaptic("error");
        reviewMutation.mutate({ cardId: currentCard.id, rating: 1 });
      }
      return;
    }

    if (Math.abs(currentDrag) > 20) return;

    const dir = detectHorizontalSwipe({
      startX: start.x,
      startY: start.y,
      endX: t.clientX,
      endY: t.clientY,
      elapsedMs: Date.now() - start.ts,
    });
    if (dir === "none") return;
    if (!revealed) {
      flipCard();
    } else if (dir === "left") {
      triggerHaptic("error");
      reviewMutation.mutate({ cardId: currentCard.id, rating: 1 });
    } else {
      triggerHaptic("success");
      reviewMutation.mutate({ cardId: currentCard.id, rating: 3 });
    }
  };

  const createMutation = useMutation({
    mutationFn: api.createFlashcard,
    onSuccess: () => {
      setNewFront("");
      setNewBack("");
      setNewHint("");
      setShowCreate(false);
      setPulseTick((n) => n + 1);
      triggerPulse("flip");
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !currentCard) return;
      if (e.code === "Space" && !revealed) {
        e.preventDefault();
        flipCard();
      } else if (revealed && !reviewMutation.isPending && ["1", "2", "3", "4"].includes(e.key)) {
        reviewMutation.mutate({ cardId: currentCard.id, rating: Number(e.key) as 1 | 2 | 3 | 4 });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentCard, revealed, reviewMutation]);

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ rx: -ny * 7, ry: nx * 9 });
  };

  return (
    <div className="space-y-4">
      {/* 移动端紧凑状态条（收起顶部大块 3D 晶堆，确保首屏直达背卡） */}
      <div className="lg:hidden zsb-facet-panel p-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <select
            value={subjectId ?? ""}
            onChange={(e) => setSubjectId(e.target.value ? Number(e.target.value) : undefined)}
            className="zsb-input px-2.5 py-1.5 text-[13px] max-w-[140px]"
          >
            <option value="">全部 ({totalSubjectDue})</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.due_card_count})
              </option>
            ))}
          </select>
          <select
            value={provenanceFilter}
            onChange={(e) => setProvenanceFilter(e.target.value as ProvenanceFilterValue)}
            className="zsb-input px-2 py-1.5 text-[12px] max-w-[105px]"
            title="按来源筛选背卡"
          >
            {PROVENANCE_FILTER_OPTIONS.filter((o) => o.value !== "needs_review").map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <span className="font-mono-index text-[12px] text-[var(--zsb-iris)] font-semibold shrink-0">
            到期 {dueReviewCount}{newCardCount > 0 ? ` · 新卡 ${newCardCount}` : ""}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="px-3 py-1.5 text-[12px] zsb-btn-ink inline-flex items-center gap-1 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {showCreate ? "收起" : "新建"}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 桌面端左侧：3D 记忆晶堆 + 学科筛选 */}
        <aside className="hidden lg:block lg:col-span-4 space-y-4">
          <div className="zsb-facet-panel p-4 space-y-3.5">
            <CrystalSpecimenStage
              morphology="deck"
              palette={AMETHYST_PALETTE}
              pulseTick={pulseTick}
              alertRipple={dueCards.length > 0}
              caption="FSRS-5 紫晶叠堆 · 拖拽旋转"
              className="h-44 w-full"
            />

            <select
              value={provenanceFilter}
              onChange={(e) => setProvenanceFilter(e.target.value as ProvenanceFilterValue)}
              className="zsb-input w-full px-2.5 py-1.5 text-[12px]"
              title="按内容来源筛选背卡"
            >
              {PROVENANCE_FILTER_OPTIONS.filter((o) => o.value !== "needs_review").map((opt) => (
                <option key={opt.value} value={opt.value}>
                  来源：{opt.label}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-3 divide-x divide-dashed divide-[var(--zsb-border-strong)] border-y border-[var(--zsb-border-strong)] text-center py-2">
              <div className="px-1.5">
                <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)]">到期复习</div>
                <div className="font-mono-index text-[18px] font-bold text-[var(--zsb-accent)]">
                  {dueReviewCount}
                </div>
                {newCardCount > 0 && (
                  <div className="text-[9.5px] font-mono-index text-[var(--zsb-text-muted)]">
                    新卡 {newCardCount}
                  </div>
                )}
              </div>
              <div className="px-1.5">
                <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)]">当前状态</div>
                <div className="font-mono-index text-[13px] font-semibold text-[var(--zsb-ink)] mt-1">
                  {currentCard?.fsrs_state?.state ?? "idle"}
                </div>
              </div>
              <div className="px-1.5">
                <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)]">本轮已背</div>
                <div className="font-mono-index text-[18px] font-bold text-[var(--zsb-ink)]">
                  {sessionReviewedCount}
                </div>
              </div>
            </div>
            {currentCard && (
              <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)] px-0.5">
                <span>本卡历史复习：{currentCard.fsrs_state?.reps ?? 0} 次</span>
                <span>遗忘：{currentCard.fsrs_state?.lapses ?? 0} 次</span>
              </div>
            )}
            {(fromPractice || targetCardIds) && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {fromPractice && (
                  <button
                    type="button"
                    onClick={() => navigate(-1)}
                    className="flex-1 py-1.5 px-2.5 text-[11.5px] zsb-btn-soft font-medium"
                  >
                    ← 返回刚才的练习
                  </button>
                )}
                {targetCardIds && (
                  <button
                    type="button"
                    onClick={() => navigate(subjectId ? `/flashcards?subject=${subjectId}` : "/flashcards", { replace: true })}
                    className="flex-1 py-1.5 px-2.5 text-[11.5px] zsb-btn-soft font-medium"
                  >
                    查看全部待复习
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">学科晶簇筛选</div>
              <div className="flex flex-wrap gap-1.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setSubjectId(undefined)}
                  className={`px-2.5 py-1 rounded-[1px] border font-mono-index transition inline-flex items-center gap-1.5 ${
                    subjectId === undefined
                      ? "bg-[var(--zsb-accent)]/8 border-[var(--zsb-accent)]/65 text-[var(--zsb-ink)] font-semibold"
                      : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:border-[var(--zsb-ink)]/55 hover:text-[var(--zsb-ink)]"
                  }`}
                >
                  {subjectId === undefined && <span className="w-1.5 h-1.5 rounded-full bg-[var(--zsb-seal-red)]" />}
                  全部 ({totalSubjectDue})
                </button>
                {subjects.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSubjectId(s.id)}
                    className={`px-2.5 py-1 rounded-[1px] border font-mono-index transition inline-flex items-center gap-1.5 ${
                      subjectId === s.id
                        ? "bg-[var(--zsb-accent)]/8 border-[var(--zsb-accent)]/65 text-[var(--zsb-ink)] font-semibold"
                        : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:border-[var(--zsb-ink)]/55 hover:text-[var(--zsb-ink)]"
                    }`}
                  >
                    {subjectId === s.id && <span className="w-1.5 h-1.5 rounded-full bg-[var(--zsb-seal-red)]" />}
                    {s.name} · {s.due_card_count}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="w-full py-2 text-[12px] zsb-btn-ink inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              {showCreate ? "收起新建面板" : "新建背卡"}
            </button>
          </div>

          {lastFeedback && (
            <div className="zsb-facet-panel px-3.5 py-2.5 border-l-2 border-l-[var(--zsb-accent)] text-[11.5px] text-[var(--zsb-accent)] font-medium flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{lastFeedback}</span>
            </div>
          )}
        </aside>

        {/* 右侧：真 3D 透视倾斜 + 180° 空间翻转晶卡舞台 */}
        <section className="lg:col-span-8 space-y-4">
          {showCreate && (
            <div className="zsb-facet-panel p-5 space-y-3.5">
              <h3 className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--zsb-iris)]" />
                新建 FSRS 记忆晶卡
              </h3>
              <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                {(
                  [
                    ["cloze", "挖空卡（{{c1::关键词}}）"],
                    ["basic", "问答卡"],
                    ["mnemonic", "口诀卡"],
                    ["vocab", "英语词汇卡"],
                    ["pair", "易混配对卡"],
                  ] as const
                ).map(([t, label]) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setNewType(t)}
                    className={`min-h-[36px] sm:min-h-0 px-3 py-1 rounded-[4px] border transition ${
                      newType === t
                        ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-transparent font-semibold"
                        : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                value={newFront}
                onChange={(e) => setNewFront(e.target.value)}
                placeholder="正面内容（支持 Markdown / LaTeX；挖空示例：人民至上是马克思主义的 {{c1::政治立场}}）"
                className="w-full zsb-input p-3 text-[13px]"
              />
              <textarea
                rows={3}
                value={newBack}
                onChange={(e) => setNewBack(e.target.value)}
                placeholder="背面完整答案与解析"
                className="w-full zsb-input p-3 text-[13px]"
              />
              <input
                type="text"
                value={newHint}
                onChange={(e) => setNewHint(e.target.value)}
                placeholder="可选口诀 / 助记提示"
                className="w-full zsb-input px-3.5 py-2 text-[12px]"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-1.5 text-[12px] zsb-btn-soft">
                  取消
                </button>
                <button
                  type="button"
                  disabled={!newFront.trim() || !newBack.trim() || !(subjectId ?? subjects[0]?.id)}
                  onClick={() =>
                    createMutation.mutate({
                      subject_id: subjectId ?? subjects[0].id,
                      card_type: newType,
                      front_md: newFront.trim(),
                      back_md: newBack.trim(),
                      mnemonic_hint: newHint.trim(),
                    })
                  }
                  className="px-5 py-1.5 text-[12px] zsb-btn-ink disabled:opacity-40"
                >
                  保存晶卡
                </button>
              </div>
            </div>
          )}

          <ScrollHeader title="背卡" subtitle={`今日待背 ${dueCards.length} 张`} />
          <ForecastBars buckets={forecastBuckets} />

          {isLoading ? (
            <div className="h-[380px] zsb-skeleton" />
          ) : !currentCard ? (
            <div className="zsb-paper p-6">
              <EmptyState
                glyph="seal"
                title="今日 FSRS 记忆晶卡已全部清空"
                hint="到期记忆节点已全部完成间隔调度，可跃迁至刷题或 3D 图谱继续强化。"
                action={{
                  label: "去刷题巩固",
                  onClick: () => navigate(activeSubId ? `/practice?subject=${activeSubId}` : "/practice"),
                }}
              />
            </div>
          ) : (
            <div className="space-y-4">
              {/* v0.19 复习范式切换条：四科笔试靶向自测 vs 极速纯翻牌 + 三步用法速览 */}
              <div className="zsb-facet-panel px-4 py-3 space-y-2 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <PenLine className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0" />
                    <span className="font-semibold text-[var(--zsb-ink)]">
                      {activeSubCode === "english"
                        ? "英语笔试模式：先手打英文词形/拼写再翻牌"
                        : activeSubCode === "math1"
                          ? "高数笔试模式：先在草稿纸默推公式再核对"
                          : activeSubCode === "it_intro"
                            ? "信息笔试模式：先判正误/填参数再核对"
                            : activeSubCode === "politics"
                              ? "政治笔试模式：先默想关键词，翻牌后逐条勾选采分点"
                              : "闭卷笔试靶向复习"}
                    </span>
                  </div>
                  <div className="inline-flex rounded-[5px] bg-[var(--zsb-surface-soft)] p-0.5 border border-[var(--zsb-border)] text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setDrillMode("written")}
                      className={`cursor-pointer min-h-[40px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-[5px] sm:rounded-[4px] font-semibold transition ${
                        drillMode === "written"
                          ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]"
                          : "text-[var(--zsb-text-secondary)]"
                      }`}
                    >
                      笔试靶向自测
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrillMode("quick")}
                      className={`cursor-pointer min-h-[40px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-[5px] sm:rounded-[4px] font-semibold transition ${
                        drillMode === "quick"
                          ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]"
                          : "text-[var(--zsb-text-secondary)]"
                      }`}
                    >
                      极速纯翻牌
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--zsb-text-muted)] pt-1 border-t border-[var(--zsb-border)]">
                  <span>① 正面闭卷作答/默写</span>
                  <span>→</span>
                  <span>② 点「翻开核对」或按空格看解析</span>
                  <span>→</span>
                  <span>③ 按 1~4 给 FSRS 间隔评级（系统自动排下次复习）</span>
                </div>
              </div>

              {drillMode === "written" && !revealed && activeSubCode === "politics" && (
                <div className="zsb-facet-panel px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--zsb-text-secondary)]">
                  <span>政治主观/帽词卡：先在脑中列出 2~3 个核心关键词，再翻牌逐条勾选踩中采分点。</span>
                  <button
                    type="button"
                    onClick={flipCard}
                    className="cursor-pointer px-3 py-1 rounded-[5px] zsb-btn-ink text-[11.5px] shrink-0"
                  >
                    翻牌核对采分点
                  </button>
                </div>
              )}

              {/* 翻牌前四科专属笔试输入/草稿区 */}
              {drillMode === "written" && !revealed && activeSubCode === "english" && (
                <div className="zsb-facet-panel p-3.5 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={spellInput}
                    onChange={(e) => setSpellInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        setSpellChecked(true);
                        flipCard();
                      }
                    }}
                    placeholder={
                      cardDrillSpec.englishTargetWord
                        ? "输入挖空处英文词形/短语，按 Enter 核对拼写并翻牌..."
                        : "默写核心英文表达，按 Enter 翻牌对照..."
                    }
                    className="flex-1 min-w-[200px] zsb-input px-3 py-2 text-[13px] font-mono rounded-[5px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSpellChecked(true);
                      flipCard();
                    }}
                    className="cursor-pointer px-3.5 py-2 rounded-[5px] zsb-btn-ink text-[12px]"
                  >
                    核对拼写并翻牌
                  </button>
                </div>
              )}

              {drillMode === "written" && !revealed && activeSubCode === "math1" && (
                <div className="zsb-facet-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--zsb-text-secondary)] inline-flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                      高数忌“光看眼熟”：建议先默写上下限、正负号与积分常数再翻牌
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMathPad((v) => !v)}
                      className="cursor-pointer px-2.5 py-1 rounded-[4px] zsb-btn-soft text-[11.5px]"
                    >
                      {showMathPad ? "收起演算板" : "展开手写演算板"}
                    </button>
                  </div>
                  {showMathPad && <ScratchpadCanvas />}
                </div>
              )}

              {drillMode === "written" && !revealed && activeSubCode === "it_intro" && (
                <div className="zsb-facet-panel p-3.5 flex flex-wrap items-center justify-between gap-2">
                  {cardDrillSpec.isItTrueFalse ? (
                    <>
                      <span className="text-[12px] text-[var(--zsb-text-secondary)]">
                        闭卷先做决断，防止看答案后产生“我本来就知道”错觉：
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setItDraftAnswer("正确");
                            flipCard();
                          }}
                          className="cursor-pointer px-3 py-1.5 rounded-[5px] zsb-btn-soft text-[12px] font-semibold"
                        >
                          判：正确
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setItDraftAnswer("错误");
                            flipCard();
                          }}
                          className="cursor-pointer px-3 py-1.5 rounded-[5px] zsb-btn-soft text-[12px] font-semibold"
                        >
                          判：错误
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <input
                        type="text"
                        value={itDraftAnswer}
                        onChange={(e) => setItDraftAnswer(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") flipCard();
                        }}
                        placeholder="先输入笔算数值 / 参数关键词，按 Enter 翻牌核对..."
                        className="flex-1 min-w-[200px] zsb-input px-3 py-1.5 text-[12.5px] font-mono rounded-[5px]"
                      />
                      <button
                        type="button"
                        onClick={flipCard}
                        className="cursor-pointer px-3.5 py-1.5 rounded-[5px] zsb-btn-ink text-[12px]"
                      >
                        核对答案
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* 3D 透视叠层背卡舞台（支持触屏左右滑手势翻牌/评分） */}
              <div
                className="relative py-2 zsb-3d-scene"
                onPointerMove={handleCardPointerMove}
                onPointerLeave={() => setTilt({ rx: 0, ry: 0 })}
                onTouchStart={handleCardTouchStart}
                onTouchMove={handleCardTouchMove}
                onTouchEnd={handleCardTouchEnd}
              >
                {/* 手机滑动评分色罩与角标反馈 */}
                {revealed && Math.abs(swipeDragX) > 20 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-2 z-20 rounded-[12px] flex items-start justify-between p-4"
                    style={{
                      backgroundColor:
                        swipeDragX > 0
                          ? "color-mix(in srgb, var(--zsb-success) 12%, transparent)"
                          : "color-mix(in srgb, var(--zsb-danger) 12%, transparent)",
                    }}
                  >
                    <span
                      className={`px-2.5 py-1 rounded-[6px] border font-editorial font-bold text-[14px] ${
                        swipeDragX > 0
                          ? "border-[var(--zsb-success)] text-[var(--zsb-success)] bg-[var(--zsb-surface)]/90"
                          : "opacity-0"
                      }`}
                    >
                      记得
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-[6px] border font-editorial font-bold text-[14px] ${
                        swipeDragX < 0
                          ? "border-[var(--zsb-danger)] text-[var(--zsb-danger)] bg-[var(--zsb-surface)]/90"
                          : "opacity-0"
                      }`}
                    >
                      忘了
                    </span>
                  </div>
                )}
                {/* 底层空间景深叠板 */}
                {dueCards.length > 2 && (
                  <div
                    className="pointer-events-none absolute inset-x-8 top-6 bottom-0 rounded-[12px] border border-[var(--zsb-iris)]/20 bg-[var(--zsb-surface)]/35 backdrop-blur-sm"
                    style={{ transform: "translateZ(-40px) scale(0.95)" }}
                  />
                )}
                {dueCards.length > 1 && (
                  <div
                    className="pointer-events-none absolute inset-x-4 top-4.5 bottom-1 rounded-[12px] border border-[var(--zsb-iris)]/30 bg-[var(--zsb-surface)]/55 backdrop-blur-sm"
                    style={{ transform: "translateZ(-20px) scale(0.975)" }}
                  />
                )}

                <motion.div
                  className="zsb-3d-card relative z-10 min-h-[360px]"
                  animate={{
                    rotateX: tilt.rx,
                    rotateY: (revealed ? 180 : 0) + tilt.ry,
                    x: swipeDragX,
                    rotate: swipeDragX * 0.04,
                  }}
                  transition={SPRING.card}
                  style={{ transformStyle: "preserve-3d" }}
                >
                  {/* 正面晶面 */}
                  <div
                    className={`zsb-3d-face zsb-facet-panel p-6 md:p-9 min-h-[360px] flex flex-col justify-between overflow-hidden ${
                      revealed ? "pointer-events-none" : ""
                    }`}
                  >
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-[var(--zsb-border-strong)]" />
                    <div className="flex items-center justify-between text-[11.5px] pb-3 border-b border-[var(--zsb-border)]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2 h-2 rounded-[1px] bg-[var(--zsb-seal-red)]" />
                        <span className="font-mono-index uppercase font-semibold text-[var(--zsb-ink)]">
                          {currentCard.card_type}
                        </span>
                        <ProvenanceBadge
                          sourceOrigin={currentCard.source_origin}
                          needsReview={currentCard.needs_review}
                          compact
                        />
                        {activeSubName && (
                          <span className="font-mono-index text-[var(--zsb-text-muted)]">· {activeSubName}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                          剩余 {dueCards.length}
                        </span>
                        <button
                          type="button"
                          onClick={openEditCurrent}
                          aria-label="编辑此卡"
                          className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-2 sm:p-1.5 rounded-[6px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                          title="编辑此卡"
                        >
                          <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="删除此卡"
                          onClick={() => {
                            if (window.confirm("确定删除这张背卡吗？")) {
                              deleteMutation.mutate(currentCard.id);
                            }
                          }}
                          className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-2 sm:p-1.5 rounded-[6px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-coral)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                          title="删除此卡"
                        >
                          <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="my-6 text-lg md:text-[21px] font-medium text-[var(--zsb-ink)] leading-relaxed">
                      <SafeMarkdown
                        content={
                          currentCard.card_type === "cloze"
                            ? renderClozeFront(currentCard.front_md, false)
                            : currentCard.front_md
                        }
                      />
                    </div>

                    <div className="space-y-3">
                      {currentCard.mnemonic_hint && (
                        <div>
                          {!showHint ? (
                            <button
                              type="button"
                              onClick={() => setShowHint(true)}
                              className="inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-0 py-1.5 sm:py-0 text-[12px] font-medium text-[var(--zsb-warm)] hover:underline"
                            >
                              <Lightbulb className="w-3.5 h-3.5" /> 展开助记口诀线索
                            </button>
                          ) : (
                            <div className="rounded-[8px] border border-[var(--zsb-warm)]/35 bg-[var(--zsb-warm)]/10 px-4 py-2.5 text-[12px] text-[var(--zsb-ink)] flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5 text-[var(--zsb-warm)] shrink-0" />
                              <span>口诀：{currentCard.mnemonic_hint}</span>
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic("tap");
                          flipCard();
                        }}
                        className="hidden md:flex w-full min-h-[48px] py-3.5 text-[14px] sm:text-[13px] zsb-btn-ink items-center justify-center gap-2.5 active:scale-[0.98]"
                      >
                        <Eye className="w-4 h-4" />
                        <span>翻转晶卡查看答案与解析</span>
                        <kbd className="zsb-keycap hidden md:inline-flex">
                          Space
                        </kbd>
                      </button>
                    </div>
                  </div>

                  {/* 背面晶面 */}
                  <div
                    className={`zsb-3d-face-back absolute inset-0 zsb-facet-panel p-6 md:p-9 min-h-[360px] flex flex-col justify-between overflow-hidden ${
                      revealed ? "zsb-foil-sheen" : "pointer-events-none"
                    }`}
                  >
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-[var(--zsb-seal-red)]/65" />
                    <div className="space-y-4 overflow-y-auto">
                      <div className="flex items-center justify-between text-[11px] font-mono-index pb-2.5 border-b border-[var(--zsb-border)]">
                        <span className="font-bold uppercase tracking-wider text-[var(--zsb-accent)]">
                          答案解析折射面
                        </span>
                        <span className="text-[var(--zsb-text-muted)]">FSRS-5 记忆强化</span>
                      </div>
                      {currentCard.card_type === "cloze" && (
                        <div className="text-[15px] font-medium pb-3 border-b border-[var(--zsb-border)]">
                          <SafeMarkdown content={renderClozeFront(currentCard.front_md, true)} />
                        </div>
                      )}
                      <SafeMarkdown content={currentCard.back_md} className="text-sm md:text-[15px]" />
                      {currentCard.mnemonic_hint && (
                        <div className="rounded-[8px] border border-[var(--zsb-warm)]/35 bg-[var(--zsb-warm)]/10 px-3.5 py-2 text-[12px]">
                          口诀：{currentCard.mnemonic_hint}
                        </div>
                      )}
                    </div>

                    <div className="text-[12px] text-[var(--zsb-text-muted)] text-center pt-2 font-mono-index">
                      <span className="hidden md:inline">选择回忆流畅度 · 快捷键 1 / 2 / 3 / 4</span>
                      <span className="md:hidden">左滑忘了 · 右滑记得 · 或点下方评分</span>
                    </div>
                  </div>
                </motion.div>
              </div>

              {/* 卡片编辑面板 */}
              {editingCard && (
                <div className="zsb-facet-panel p-4 space-y-3">
                  <div className="text-[13px] font-bold text-[var(--zsb-ink)]">编辑当前背卡</div>
                  <textarea
                    rows={3}
                    value={editFront}
                    onChange={(e) => setEditFront(e.target.value)}
                    className="w-full zsb-input p-2.5 text-[13px]"
                    placeholder="正面内容"
                  />
                  <textarea
                    rows={3}
                    value={editBack}
                    onChange={(e) => setEditBack(e.target.value)}
                    className="w-full zsb-input p-2.5 text-[13px]"
                    placeholder="背面解析"
                  />
                  <input
                    type="text"
                    value={editHint}
                    onChange={(e) => setEditHint(e.target.value)}
                    className="w-full zsb-input px-3 py-2 text-[12px]"
                    placeholder="助记口诀（可选）"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingCard(false)}
                      className="px-3.5 py-1.5 text-[12px] zsb-btn-soft"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={updateMutation.isPending || !editFront.trim() || !editBack.trim()}
                      onClick={() =>
                        updateMutation.mutate({
                          cardId: currentCard.id,
                          body: {
                            front_md: editFront.trim(),
                            back_md: editBack.trim(),
                            mnemonic_hint: editHint.trim() || null,
                          },
                        })
                      }
                      className="px-4 py-1.5 text-[12px] zsb-btn-ink disabled:opacity-45"
                    >
                      保存修改
                    </button>
                  </div>
                </div>
              )}

              {/* 4 档 FSRS-5 评分条（含英语拼写结果 / 信息预判回显 / 政治采分点勾选推荐） */}
              {revealed && (
                <div className="zsb-facet-panel p-4 space-y-3">
                  {drillMode === "written" &&
                    activeSubCode === "english" &&
                    spellChecked &&
                    spellInput.trim() && (
                      <div
                        className={`rounded-[5px] px-3 py-2 text-[12px] ${
                          cardDrillSpec.englishTargetWord &&
                          spellInput.trim().toLowerCase() ===
                            cardDrillSpec.englishTargetWord.toLowerCase()
                            ? "bg-[var(--zsb-success-soft)] text-[var(--zsb-success-strong)]"
                            : "bg-[var(--zsb-warning-soft)] text-[var(--zsb-warning-strong)]"
                        }`}
                      >
                        你的拼写：<strong className="font-mono">{spellInput.trim()}</strong>
                        {cardDrillSpec.englishTargetWord && (
                          <>
                            {" "}
                            · 标准词形：
                            <strong className="font-mono">
                              {cardDrillSpec.englishTargetWord}
                            </strong>
                          </>
                        )}
                      </div>
                    )}

                  {drillMode === "written" &&
                    activeSubCode === "it_intro" &&
                    itDraftAnswer.trim() && (
                      <div className="rounded-[5px] bg-[var(--zsb-surface-soft)] border border-[var(--zsb-border)] px-3 py-2 text-[12px] text-[var(--zsb-ink)]">
                        翻牌前你的作答：<strong className="font-mono">{itDraftAnswer}</strong>
                        （请与上方标准答案比对后选择 FSRS 档位）
                      </div>
                    )}

                  {drillMode === "written" &&
                    activeSubCode === "politics" &&
                    cardDrillSpec.politicsRubricPoints.length > 0 && (
                      <div className="rounded-[5px] bg-[var(--zsb-surface-soft)]/80 border border-[var(--zsb-border)] p-3 space-y-2">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="font-semibold text-[var(--zsb-ink)]">
                            勾选你刚才完整背出的主观采分点（自动校准评分档位）：
                          </span>
                          <span className="font-mono-index text-[var(--zsb-accent)] font-semibold">
                            已中 {checkedRubricIdx.size}/{cardDrillSpec.politicsRubricPoints.length}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {cardDrillSpec.politicsRubricPoints.map((pt, idx) => {
                            const checked = checkedRubricIdx.has(idx);
                            return (
                              <label
                                key={idx}
                                className="cursor-pointer flex items-start gap-2 text-[12px] text-[var(--zsb-ink)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setCheckedRubricIdx((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(idx)) next.delete(idx);
                                      else next.add(idx);
                                      return next;
                                    })
                                  }
                                  className="mt-0.5 accent-[var(--zsb-accent)]"
                                />
                                <span>{pt}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        [1, "忘了", "完全忘了", "#C93B57"],
                        [2, "模糊", "勉强想起", "#C27A1E"],
                        [3, "记得", "正常想起", "#226655"],
                        [4, "简单", "脱口而出", "#665292"],
                      ] as const
                    ).map(([rating, title, sub, accent]) => {
                      const nextHint =
                        previewMap?.[rating] ??
                        currentCard.interval_preview?.[String(rating) as "1" | "2" | "3" | "4"] ??
                        sub;
                      const isRecommended = recommendedRating === rating;
                      return (
                        <button
                          key={rating}
                          type="button"
                          disabled={reviewMutation.isPending}
                          onClick={() => {
                            triggerHaptic(rating === 1 ? "error" : rating >= 3 ? "success" : "select");
                            reviewMutation.mutate({ cardId: currentCard.id, rating });
                          }}
                          className={`cursor-pointer group rounded-[6px] border py-3 px-3 text-left transition disabled:opacity-50 flex items-center justify-between hover:-translate-y-0.5 ${
                            isRecommended
                              ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]/60 ring-1 ring-[var(--zsb-accent)]"
                              : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70 hover:border-[var(--zsb-border-strong)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: accent }}
                            />
                            <div className="min-w-0">
                              <div className="text-[13px] font-bold text-[var(--zsb-ink)]">
                                {title} · <span className="font-mono-index text-[12px] text-[var(--zsb-accent)]">{nextHint}</span>
                              </div>
                            </div>
                          </div>
                          <kbd className="hidden sm:inline-flex zsb-keycap">{rating}</kbd>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                    <RotateCw className="w-3 h-3" />
                    <span className="hidden sm:inline">快捷键 Space 翻牌 · 1-4 评分</span>
                    <span className="sm:hidden">左滑重来 · 右滑良好</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 手机端背卡拇指停靠栏：未翻面一键翻牌，翻面后 4 档 FSRS 拇指盲操 */}
      {currentCard && (
        <StickyActionDock aboveTabBar>
          {!revealed ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic("tap");
                flipCard();
              }}
              className="w-full min-h-[46px] rounded-[8px] zsb-btn-ink text-[14px] font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              <Eye className="w-4 h-4" />
              <span>翻转查看答案</span>
            </button>
          ) : (
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  [1, "忘了", "#C93B57"],
                  [2, "模糊", "#C27A1E"],
                  [3, "记得", "#226655"],
                  [4, "简单", "#665292"],
                ] as const
              ).map(([rating, title, accent]) => {
                const nextHint =
                  previewMap?.[rating] ??
                  currentCard.interval_preview?.[String(rating) as "1" | "2" | "3" | "4"] ??
                  "";
                return (
                  <button
                    key={rating}
                    type="button"
                    disabled={reviewMutation.isPending}
                    onClick={() => {
                      triggerHaptic(rating === 1 ? "error" : rating >= 3 ? "success" : "select");
                      reviewMutation.mutate({ cardId: currentCard.id, rating });
                    }}
                    className="min-h-[46px] px-1.5 py-1 rounded-[8px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)] flex flex-col items-center justify-center leading-tight active:scale-95 disabled:opacity-50"
                  >
                    <span className="text-[13px] font-bold" style={{ color: accent }}>
                      {title}
                    </span>
                    {nextHint && (
                      <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)] truncate max-w-full">
                        {nextHint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </StickyActionDock>
      )}
    </div>
  );
}
