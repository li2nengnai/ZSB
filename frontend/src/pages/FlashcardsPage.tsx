import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Brain,
  CheckCircle2,
  Eye,
  Flame,
  Lightbulb,
  Network,
  Plus,
  RotateCw,
  Sparkles,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type { Flashcard } from "@/api/types";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { StudyFlowBar } from "@/components/StudyFlowBar";
import type { CrystalPalette } from "@/lib/crystalThree";
import { useSpatialStore } from "@/stores/spatial";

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
  const [revealed, setRevealed] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [reviewId, setReviewId] = useState<string>(newReviewId);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [pulseTick, setPulseTick] = useState(0);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [newHint, setNewHint] = useState("");
  const [newType, setNewType] = useState<Flashcard["card_type"]>("cloze");

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const { data: dueCards = [], isLoading } = useQuery({
    queryKey: ["due-flashcards", subjectId],
    queryFn: () => api.getDueFlashcards(subjectId),
  });

  const currentCard = dueCards[0] ?? null;
  const activeSubId = subjectId ?? currentCard?.subject_id ?? subjects[0]?.id;
  const activeSubName = subjects.find((s) => s.id === activeSubId)?.name ?? null;

  useEffect(() => {
    setRevealed(false);
    setShowHint(false);
    setReviewId(newReviewId());
    setTilt({ rx: 0, ry: 0 });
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
      triggerPulse("flip");
      setLastFeedback(
        `已记录 FSRS 评分：下次复习间隔 ${res.fsrs_state.scheduled_days} 天（当前状态：${res.fsrs_state.state}）`
      );
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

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
      <StudyFlowBar
        current="flashcards"
        subjectId={activeSubId}
        subjectName={activeSubName}
        hint="拖拽旋转左侧 3D 记忆晶堆 · 空格翻牌 · 1-4 评分"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左侧：3D 记忆晶雕遥测舱 + 学科镜头筛选 */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="zsb-facet-panel p-4 space-y-3.5">
            <CrystalSpecimenStage
              morphology="deck"
              palette={AMETHYST_PALETTE}
              pulseTick={pulseTick}
              alertRipple={dueCards.length > 0}
              caption="FSRS-5 紫晶叠堆 · 拖拽旋转"
              className="h-44 w-full"
            />

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 py-2 px-1.5">
                <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)]">待复习</div>
                <div className="font-mono-index text-[18px] font-bold text-[var(--zsb-iris)]">
                  {dueCards.length}
                </div>
              </div>
              <div className="rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 py-2 px-1.5">
                <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)]">当前状态</div>
                <div className="font-mono-index text-[13px] font-semibold text-[var(--zsb-ink)] mt-1">
                  {currentCard?.fsrs_state?.state ?? "idle"}
                </div>
              </div>
              <div className="rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 py-2 px-1.5">
                <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)]">已复习</div>
                <div className="font-mono-index text-[18px] font-bold text-[var(--zsb-ink)]">
                  {currentCard?.fsrs_state?.reps ?? 0}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">学科晶簇筛选</div>
              <div className="flex flex-wrap gap-1.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setSubjectId(undefined)}
                  className={`px-2.5 py-1 rounded-[6px] border transition ${
                    subjectId === undefined
                      ? "bg-[var(--zsb-iris)]/15 border-[var(--zsb-iris)]/55 text-[var(--zsb-ink)] font-semibold"
                      : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                  }`}
                >
                  全部 ({dueCards.length})
                </button>
                {subjects.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSubjectId(s.id)}
                    className={`px-2.5 py-1 rounded-[6px] border transition ${
                      subjectId === s.id
                        ? "bg-[var(--zsb-iris)]/15 border-[var(--zsb-iris)]/55 text-[var(--zsb-ink)] font-semibold"
                        : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                    }`}
                  >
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
              {showCreate ? "收起新建面板" : "铸造新 FSRS 记忆晶卡"}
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

          {isLoading ? (
            <div className="h-[380px] zsb-facet-panel animate-pulse" />
          ) : !currentCard ? (
            <div className="zsb-facet-panel p-12 text-center space-y-4">
              <div className="h-12 w-12 rounded-[10px] bg-[var(--zsb-iris)]/14 text-[var(--zsb-iris)] flex items-center justify-center mx-auto border border-[var(--zsb-iris)]/35">
                <Brain className="w-6 h-6" />
              </div>
              <h2 className="font-editorial text-[19px] font-bold text-[var(--zsb-ink)]">今日 FSRS 记忆晶卡已全部清空</h2>
              <p className="text-[12.5px] text-[var(--zsb-text-secondary)]">
                到期记忆节点已全部完成间隔调度，可跃迁至刷题或 3D 图谱继续强化。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => navigate(activeSubId ? `/practice?subject=${activeSubId}` : "/practice")}
                  className="px-4 py-2 zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-3.5 h-3.5" /> 去刷题巩固
                </button>
                <button
                  type="button"
                  onClick={() => navigate(activeSubId ? `/knowledge?subject=${activeSubId}` : "/knowledge")}
                  className="px-4 py-2 zsb-btn-soft text-[12px] inline-flex items-center gap-1.5"
                >
                  <Network className="w-3.5 h-3.5" /> 3D 图谱生成新卡
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* 3D 透视叠层晶卡舞台 */}
              <div
                className="relative py-3 zsb-3d-scene"
                onPointerMove={handleCardPointerMove}
                onPointerLeave={() => setTilt({ rx: 0, ry: 0 })}
              >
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

                <div
                  className="zsb-3d-card relative z-10 min-h-[360px]"
                  style={{
                    transform: `rotateX(${tilt.rx}deg) rotateY(${(revealed ? 180 : 0) + tilt.ry}deg)`,
                  }}
                >
                  {/* 正面晶面 */}
                  <div
                    className={`zsb-3d-face zsb-facet-panel p-6 md:p-9 min-h-[360px] flex flex-col justify-between overflow-hidden ${
                      revealed ? "pointer-events-none" : ""
                    }`}
                  >
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-[var(--zsb-border-strong)]" />
                    <div className="flex items-center justify-between text-[11.5px] pb-3 border-b border-[var(--zsb-border)]">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-[1px] bg-[var(--zsb-seal-red)]" />
                        <span className="font-mono-index uppercase font-semibold text-[var(--zsb-ink)]">
                          {currentCard.card_type}
                        </span>
                        {activeSubName && (
                          <span className="font-mono-index text-[var(--zsb-text-muted)]">· {activeSubName}</span>
                        )}
                      </div>
                      <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                        CARD #{currentCard.id} · 队列剩余 {dueCards.length}
                      </span>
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
                        onClick={flipCard}
                        className="w-full py-3.5 text-[13px] zsb-btn-ink flex items-center justify-center gap-2.5"
                      >
                        <Eye className="w-4 h-4" />
                        <span>3D 翻转晶卡查看答案与解析</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-white/15 dark:bg-black/20 text-[10px] font-mono">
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

                    <div className="text-[11px] text-[var(--zsb-text-muted)] text-center pt-2 font-mono-index">
                      选择回忆流畅度 · 快捷键 1 / 2 / 3 / 4
                    </div>
                  </div>
                </div>
              </div>

              {/* 4 档矿物晶色 FSRS 评分条 */}
              {revealed && (
                <div className="zsb-facet-panel p-4 space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        [1, "重来", "完全忘了", "#C93B57"],
                        [2, "困难", "勉强想起", "#C27A1E"],
                        [3, "良好", "正常想起", "#226655"],
                        [4, "简单", "脱口而出", "#665292"],
                      ] as const
                    ).map(([rating, title, sub, accent]) => (
                      <button
                        key={rating}
                        type="button"
                        disabled={reviewMutation.isPending}
                        onClick={() => reviewMutation.mutate({ cardId: currentCard.id, rating })}
                        className="group rounded-[8px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 hover:border-[var(--zsb-border-strong)] py-3 px-3 text-left transition disabled:opacity-50 flex items-center justify-between hover:-translate-y-0.5"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: accent, boxShadow: `0 0 8px ${accent}` }}
                          />
                          <div>
                            <div className="text-[13px] font-bold text-[var(--zsb-ink)]">{title}</div>
                            <div className="text-[10px] text-[var(--zsb-text-muted)]">{sub}</div>
                          </div>
                        </div>
                        <kbd className="zsb-keycap">{rating}</kbd>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                    <RotateCw className="w-3 h-3" />
                    FSRS-5 幂等事件保护已开启 · 评分同步脉冲至 3D 记忆晶堆
                  </div>
                </div>
              )}

              {/* 跨页跃迁快捷按钮 */}
              <div className="flex flex-wrap items-center justify-end gap-2 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => navigate(`/practice?subject=${currentCard.subject_id}`)}
                  className="px-3 py-1.5 zsb-btn-soft inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[var(--zsb-accent)]" /> 刷本科考题检验
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/knowledge?subject=${currentCard.subject_id}`)}
                  className="px-3 py-1.5 zsb-btn-soft inline-flex items-center gap-1.5"
                >
                  <Network className="w-3.5 h-3.5 text-[var(--zsb-accent)]" /> 3D 图谱定位
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/wrong-book?subject=${currentCard.subject_id}`)}
                  className="px-3 py-1.5 zsb-btn-soft inline-flex items-center gap-1.5"
                >
                  <Flame className="w-3.5 h-3.5 text-[var(--zsb-coral)]" /> 本科错题本
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
