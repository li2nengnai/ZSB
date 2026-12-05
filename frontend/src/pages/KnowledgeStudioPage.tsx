import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUpRight,
  BookOpen,
  Brain,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Highlighter,
  Link2,
  Mic,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type {
  AnnotationKind,
  ConfusablePair,
  EdgeRelationType,
  GraphNode,
  KnowledgeEdge,
  KnowledgeNote,
  TextAnnotation,
} from "@/api/types";
import { KnowledgeGraph3D } from "@/components/KnowledgeGraph3D";
import { MagneticButton } from "@/components/MagneticButton";
import {
  PROVENANCE_FILTER_OPTIONS,
  ProvenanceBadge,
  matchesProvenanceFilter,
  type ProvenanceFilterValue,
} from "@/components/ProvenanceBadge";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { useWorkspaceStore } from "@/stores/workspace";

interface TextSegment {
  text: string;
  start: number;
  end: number;
  kinds: Set<AnnotationKind>;
  annId: string | null;
}

const RELATION_STYLE: Record<EdgeRelationType, { label: string; dot: string; chip: string }> = {
  contains: {
    label: "层级",
    dot: "#8C8276",
    chip: "bg-[#ECECE7] dark:bg-white/[0.08] text-[#5C5D63] dark:text-[#C5C6CC]",
  },
  contrasts: {
    label: "易混对比",
    dot: "#E2556E",
    chip: "bg-[#FCE8EC] dark:bg-[#3A1E24] text-[#B92E49] dark:text-[#FCA5B5]",
  },
  causes: {
    label: "因果推导",
    dot: "#DC9130",
    chip: "bg-[#FDF1DF] dark:bg-[#362818] text-[#9A5E14] dark:text-[#F6C884]",
  },
  mnemonic_group: {
    label: "口诀同组",
    dot: "#856AE8",
    chip: "bg-[#EFEBFF] dark:bg-[#292247] text-[#5E44C6] dark:text-[#C0B3FF]",
  },
  relates: {
    label: "交叉关联",
    dot: "#36A8CA",
    chip: "bg-[#E4F4F9] dark:bg-[#192F38] text-[#1D738E] dark:text-[#86DAEE]",
  },
};

const URGENCY_DOT: Record<GraphNode["urgency_level"], string> = {
  overdue: "#C95A4B",
  due_soon: "#C28238",
  normal: "#2A836E",
  none: "#367A85",
};

/** 将原文按 box/underline/bracket 勾画区间切分为可交互渲染片段 */
function buildAnnotatedSegments(raw: string, annotations: TextAnnotation[]): TextSegment[] {
  if (!raw) return [];
  const boundaries = new Set<number>([0, raw.length]);
  for (const a of annotations) {
    if (a.start >= 0 && a.end <= raw.length && a.start < a.end) {
      boundaries.add(a.start);
      boundaries.add(a.end);
    }
  }
  const pts = Array.from(boundaries).sort((a, b) => a - b);
  const segs: TextSegment[] = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const start = pts[i];
    const end = pts[i + 1];
    const kinds = new Set<AnnotationKind>();
    let annId: string | null = null;
    for (let idx = 0; idx < annotations.length; idx++) {
      const a = annotations[idx];
      if (a.start <= start && a.end >= end) {
        kinds.add(a.kind);
        if (!annId) annId = `${a.kind}-${a.start}-${a.end}`;
      }
    }
    segs.push({ text: raw.slice(start, end), start, end, kinds, annId });
  }
  return segs;
}

export function KnowledgeStudioPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const { state, setGraphState, setStudyMaskLevel } = useWorkspaceStore();

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const [subjectId, setSubjectId] = useState<number>(
    Number(searchParams.get("subject")) || subjects[0]?.id || 0
  );

  // 默认主屏留给图谱，点击节点自动展开研习抽屉；同时支持一键切到「全文通读」直接看整体正文知识点
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [studioMode, setStudioMode] = useState<"graph" | "reader">("graph");
  const [editToolsOpen, setEditToolsOpen] = useState(false);

  useEffect(() => {
    const urlSub = Number(searchParams.get("subject"));
    if (urlSub && urlSub !== subjectId) {
      setSubjectId(urlSub);
      setSelectedNodeId(null);
    } else if (!subjectId && subjects.length > 0) {
      setSubjectId(urlSub || subjects[0].id);
    }
  }, [subjectId, subjects, searchParams]);

  const savedGraphState = state?.graph_camera_state_json?.[String(subjectId)];
  const [viewMode, setViewMode] = useState<"3d" | "2.5d">(savedGraphState?.view_mode ?? "3d");
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(
    savedGraphState?.focused_node_id ?? null
  );

  useEffect(() => {
    if (savedGraphState) {
      if (savedGraphState.view_mode) setViewMode(savedGraphState.view_mode);
      if (savedGraphState.focused_node_id !== undefined) {
        setSelectedNodeId(savedGraphState.focused_node_id ?? null);
      }
    }
  }, [subjectId]);

  const { data: graphData } = useQuery({
    queryKey: ["knowledge-graph", subjectId],
    queryFn: () => api.getKnowledgeGraph(subjectId),
    enabled: subjectId > 0,
  });

  const { data: rawNotes = [] } = useQuery({
    queryKey: ["knowledge-notes", subjectId, selectedNodeId],
    queryFn: () =>
      api.getKnowledgeNotes({
        subject_id: subjectId,
        node_id: selectedNodeId ?? undefined,
      }),
    enabled: subjectId > 0,
  });

  const [provenanceFilter, setProvenanceFilter] = useState<ProvenanceFilterValue>("all");
  const notes = useMemo(
    () =>
      provenanceFilter === "all"
        ? rawNotes
        : rawNotes.filter((n) => matchesProvenanceFilter(n, provenanceFilter)),
    [rawNotes, provenanceFilter]
  );

  const [activeNoteId, setActiveNoteId] = useState<number | null>(null);
  const activeNote: KnowledgeNote | null =
    notes.find((n) => n.id === activeNoteId) ?? notes[0] ?? null;

  const [tab, setTab] = useState<"study" | "pairs" | "editor" | "edges">("study");

  // 遮罩背诵层级（持久化到 workspace state）
  const persistedMask = activeNote ? state?.study_mask_state_json?.[activeNote.uid] ?? 1 : 1;
  const [maskLevel, setMaskLevel] = useState<number>(persistedMask);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (activeNote) {
      setMaskLevel(state?.study_mask_state_json?.[activeNote.uid] ?? 1);
      setRevealedIds(new Set());
    }
  }, [activeNote?.uid]);

  // 易混定语配对翻牌
  const [pairHideSide, setPairHideSide] = useState<"none" | "concept" | "attr">("concept");
  const [flippedPairs, setFlippedPairs] = useState<Set<number>>(new Set());

  // 主动回忆（费曼关键词命中检测）
  const [recallInput, setRecallInput] = useState("");

  // 本地 Web Speech API 听背
  const [speaking, setSpeaking] = useState(false);
  const speechStopRef = useRef(false);

  // 手动荧光笔编辑器状态
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editRaw, setEditRaw] = useState("");
  const [editAnns, setEditAnns] = useState<TextAnnotation[]>([]);
  const [editMnemonic, setEditMnemonic] = useState("");
  const [editPairs, setEditPairs] = useState<ConfusablePair[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  // Toast 自动消失
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // 新建关联边
  const [edgeTargetId, setEdgeTargetId] = useState<number>(0);
  const [edgeType, setEdgeType] = useState<KnowledgeEdge["relation_type"]>("contrasts");
  const [edgeLabel, setEdgeLabel] = useState("");

  const loadNoteIntoEditor = (note: KnowledgeNote | null) => {
    if (!note) {
      setEditId(null);
      setEditTitle("");
      setEditRaw("");
      setEditAnns([]);
      setEditMnemonic("");
      setEditPairs([]);
      return;
    }
    setEditId(note.id);
    setEditTitle(note.title);
    setEditRaw(note.raw_text_md);
    setEditAnns(note.annotations_json);
    setEditMnemonic(note.mnemonic_text);
    setEditPairs(note.confusable_pairs_json);
  };

  const handleSelectNode = (node: GraphNode) => {
    setSelectedNodeId(node.id);
    setInspectorOpen(true);
    setGraphState(subjectId, { focused_node_id: node.id, view_mode: viewMode });
  };

  const handleClearSelection = () => {
    setSelectedNodeId(null);
    setGraphState(subjectId, { focused_node_id: null, view_mode: viewMode });
  };

  const handleChangeView = (m: "3d" | "2.5d") => {
    setViewMode(m);
    setGraphState(subjectId, { focused_node_id: selectedNodeId, view_mode: m });
  };

  const handleMaskChange = (lv: number) => {
    setMaskLevel(lv);
    setRevealedIds(new Set());
    if (activeNote) setStudyMaskLevel(activeNote.uid, lv);
  };

  const saveNoteMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        subject_id: subjectId,
        node_id: selectedNodeId,
        title: editTitle.trim(),
        raw_text_md: editRaw,
        annotations_json: editAnns,
        mnemonic_text: editMnemonic.trim(),
        confusable_pairs_json: editPairs.filter((p) => p.attr.trim() && p.concept.trim()),
      };
      return editId ? api.updateKnowledgeNote(editId, payload) : api.createKnowledgeNote(payload);
    },
    onSuccess: (saved) => {
      setActiveNoteId(saved.id);
      setTab("study");
      setToast("整理稿已保存，可在立体图谱中随时复习");
      void qc.invalidateQueries({ queryKey: ["knowledge-notes"] });
      void qc.invalidateQueries({ queryKey: ["knowledge-graph"] });
    },
  });

  const toFlashcardsMutation = useMutation({
    mutationFn: (noteId: number) => api.noteToFlashcards(noteId),
    onSuccess: (res) => {
      setToast(`已批量生成 ${res.created_count} 张 FSRS 记忆卡片（去重跳过 ${res.skipped_count} 张）`);
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["knowledge-graph"] });
    },
  });

  const createEdgeMutation = useMutation({
    mutationFn: api.createKnowledgeEdge,
    onSuccess: () => {
      setEdgeLabel("");
      setToast("关联边已添加到立体知识图谱");
      void qc.invalidateQueries({ queryKey: ["knowledge-graph"] });
    },
  });

  const deleteEdgeMutation = useMutation({
    mutationFn: api.deleteKnowledgeEdge,
    onSuccess: () => {
      setToast("已移除该图谱连线");
      void qc.invalidateQueries({ queryKey: ["knowledge-graph"] });
    },
  });

  const ocrFileInputRef = useRef<HTMLInputElement | null>(null);
  const [ocrConfirmRemote, setOcrConfirmRemote] = useState(false);

  const ocrAnnotationMutation = useMutation({
    mutationFn: (file: File) => {
      const subCode = subjects.find((s) => s.id === subjectId)?.code ?? "politics";
      return api.ocrAnnotations(file, subCode, ocrConfirmRemote);
    },
    onSuccess: (res) => {
      setEditId(null);
      if (res.title) setEditTitle(res.title);
      setEditRaw(res.raw_text_md ?? "");
      setEditAnns(res.annotations_json ?? []);
      setEditMnemonic(res.mnemonic_text ?? "");
      setEditPairs(res.confusable_pairs_json ?? []);
      setToast(
        res.meta.degraded_offline
          ? "未配置视觉 AI 渠道，已载入离线占位草稿，可手动编辑"
          : `拍照识图完成：已回填 ${res.annotations_json?.length ?? 0} 处勾画，审校后点击保存即可入库`
      );
    },
    onError: (err: Error) => {
      setToast(`拍照识图失败：${err.message}`);
    },
  });

  /** 荧光笔划重点：把 textarea 选区标为 box / underline / bracket */
  const applyHighlight = (kind: AnnotationKind) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) {
      setToast("请先用鼠标在下方文本中拖动选中一段文字");
      return;
    }
    const text = editRaw.slice(start, end);
    setEditAnns((prev) => [...prev, { kind, start, end, text, label: "" }]);
    setToast(`已标注「${text.slice(0, 12)}${text.length > 12 ? "…" : ""}」`);
  };

  /** 本地 Web Speech API 语音听背（遇到框选关键词自动停顿 3 秒留时间默背） */
  const stopAudioStudy = () => {
    speechStopRef.current = true;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  };

  const startAudioStudy = async () => {
    if (!activeNote || typeof window === "undefined" || !("speechSynthesis" in window)) {
      setToast("当前浏览器不支持本地语音朗读（Web Speech API）");
      return;
    }
    stopAudioStudy();
    speechStopRef.current = false;
    setSpeaking(true);

    const segs = buildAnnotatedSegments(activeNote.raw_text_md, activeNote.annotations_json);
    const speakText = (txt: string) =>
      new Promise<void>((resolve) => {
        if (speechStopRef.current || !txt.trim()) return resolve();
        const u = new SpeechSynthesisUtterance(txt);
        u.lang = "zh-CN";
        u.rate = 1.05;
        u.onend = () => resolve();
        u.onerror = () => resolve();
        window.speechSynthesis.speak(u);
      });

    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

    for (const seg of segs) {
      if (speechStopRef.current) break;
      if (seg.kinds.has("box")) {
        await speakText("空，请默背");
        await sleep(3000);
        if (speechStopRef.current) break;
        await speakText(`答案是：${seg.text}`);
      } else {
        await speakText(seg.text);
      }
    }
    setSpeaking(false);
  };

  useEffect(() => () => stopAudioStudy(), []);

  const segments = useMemo(
    () => (activeNote ? buildAnnotatedSegments(activeNote.raw_text_md, activeNote.annotations_json) : []),
    [activeNote]
  );

  // 主动回忆关键词命中统计
  const boxKeywords = useMemo(() => {
    if (!activeNote) return [];
    const unique = new Set<string>();
    activeNote.annotations_json
      .filter((a) => a.kind === "box")
      .forEach((a) => unique.add(a.text.trim()));
    return Array.from(unique).filter(Boolean);
  }, [activeNote]);

  const recallStats = useMemo(() => {
    const normalized = recallInput.replace(/\s+/g, "").toLowerCase();
    const hit: string[] = [];
    const missed: string[] = [];
    for (const kw of boxKeywords) {
      if (normalized.includes(kw.replace(/\s+/g, "").toLowerCase())) hit.push(kw);
      else missed.push(kw);
    }
    return { hit, missed };
  }, [recallInput, boxKeywords]);

  const nodes = graphData?.nodes ?? [];
  const edges = graphData?.edges ?? [];
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;

  // Obsidian 风格双向链接（当前选中节点的父级、子级及语义关联节点）
  const linkedConnections = useMemo(() => {
    if (!selectedNode) return [];
    const list: Array<{ node: GraphNode; relation: EdgeRelationType; label?: string }> = [];
    const seen = new Set<string>();
    const pushLink = (node: GraphNode | undefined, relation: EdgeRelationType, label?: string) => {
      if (!node || node.id === selectedNode.id) return;
      const key = `${node.id}-${relation}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ node, relation, label });
    };

    if (selectedNode.parent_id) {
      pushLink(
        nodes.find((n) => n.id === selectedNode.parent_id),
        "contains",
        "上级章节"
      );
    }
    nodes
      .filter((n) => n.parent_id === selectedNode.id)
      .forEach((child) => pushLink(child, "contains", "下级考点"));

    edges.forEach((e) => {
      if (e.source_node_id === selectedNode.id) {
        pushLink(
          nodes.find((n) => n.id === e.target_node_id),
          e.relation_type,
          e.label || undefined
        );
      } else if (e.target_node_id === selectedNode.id) {
        pushLink(
          nodes.find((n) => n.id === e.source_node_id),
          e.relation_type,
          e.label || undefined
        );
      }
    });

    return list;
  }, [selectedNode, nodes, edges]);

  return (
    <div className="space-y-4">
      {/* 顶部极简科目胶囊 + 图谱/全文通读切换 + 新建笔记 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          {subjects.map((s) => {
            const active = subjectId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSubjectId(s.id);
                  setSelectedNodeId(null);
                }}
                className={`relative px-3.5 py-1.5 rounded-[1px] font-medium transition-colors ${
                  active
                    ? "text-[#1D2A28] dark:text-[#EDF2EF] font-semibold"
                    : "zsb-clay-pill"
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="studio-subject-pill"
                    transition={{ type: "spring", stiffness: 500, damping: 34 }}
                    className="absolute inset-0 z-0 rounded-[1px] bg-[var(--zsb-accent-soft)] border border-[var(--zsb-accent)]/55"
                  />
                )}
                <span className="relative z-10">{s.name}</span>
              </button>
            );
          })}

          <AnimatePresence>
            {selectedNode && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9, x: -6 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9, x: -6 }}
                transition={{ type: "spring", stiffness: 480, damping: 32 }}
                className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-[5px] bg-[#E8F5F1] dark:bg-[#192C27] border border-[#2A836E]/32 text-[#1F6A58] dark:text-[#5CD4B6] text-[11.5px] font-semibold"
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: URGENCY_DOT[selectedNode.urgency_level] }}
                />
                <span className="max-w-[180px] truncate">{selectedNode.title}</span>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  title="取消节点聚焦"
                  className="h-5 w-5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[1px] border border-[var(--zsb-border-strong)] bg-transparent p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setStudioMode("graph")}
              className={`px-3 py-1.5 rounded-[5px] font-medium transition ${
                studioMode === "graph"
                  ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                  : "text-[var(--zsb-text-secondary)]"
              }`}
            >
              3D 图谱
            </button>
            <button
              type="button"
              onClick={() => {
                setStudioMode("reader");
                setSelectedNodeId(null);
              }}
              className={`px-3 py-1.5 rounded-[5px] font-medium transition ${
                studioMode === "reader"
                  ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                  : "text-[var(--zsb-text-secondary)]"
              }`}
            >
              全文通读
            </button>
          </div>

          {studioMode === "graph" && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => setInspectorOpen((v) => !v)}
              className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] zsb-btn-soft"
            >
              {inspectorOpen ? (
                <>
                  <PanelRightClose className="w-3.5 h-3.5" />
                  收起笔记
                </>
              ) : (
                <>
                  <PanelRightOpen className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                  展开笔记
                </>
              )}
            </motion.button>
          )}

          <MagneticButton
            onClick={() => {
              loadNoteIntoEditor(null);
              setStudioMode("graph");
              setInspectorOpen(true);
              setEditToolsOpen(true);
              setTab("editor");
            }}
            className="px-3.5 py-1.5 text-[12px]"
          >
            <Plus className="w-3.5 h-3.5" />
            新建笔记
          </MagneticButton>
        </div>
      </div>

      {/* 模式 A：全文通读视图（不点节点也能直接浏览全部正文知识点） */}
      {studioMode === "reader" ? (
        <div className="space-y-4">
          {notes.length === 0 ? (
            <div className="zsb-facet-panel p-10 text-center text-[13px] text-[var(--zsb-text-secondary)]">
              当前科目暂无整理稿，可点击右上角「新建笔记」或从微信导入资料。
            </div>
          ) : (
            notes.map((note) => (
              <article key={note.id} className="zsb-facet-panel p-5 md:p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--zsb-border)]">
                  <h2 className="font-editorial text-[17px] font-bold text-[var(--zsb-ink)]">
                    {note.title}
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          note.node_id
                            ? `/practice?subject=${subjectId}&node=${note.node_id}`
                            : `/practice?subject=${subjectId}`
                        )
                      }
                      className="px-2.5 py-1 zsb-btn-soft text-[11.5px]"
                    >
                      {note.node_id ? "刷本考点题" : "去刷本科题"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveNoteId(note.id);
                        setStudioMode("graph");
                        setInspectorOpen(true);
                        setTab("study");
                      }}
                      className="px-2.5 py-1 zsb-btn-ink text-[11.5px]"
                    >
                      遮罩背诵
                    </button>
                  </div>
                </div>
                <SafeMarkdown content={note.raw_text_md} className="text-[14.5px] leading-relaxed" />
              </article>
            ))
          )}
        </div>
      ) : (
      /* 模式 B：3D 知识图谱 + 点击节点展开研习抽屉 */
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <motion.div
          layout
          transition={{ type: "spring", stiffness: 360, damping: 34 }}
          className={`${inspectorOpen ? "xl:col-span-7 xl:sticky xl:top-20" : "xl:col-span-12"} zsb-crystal-stage p-1.5`}
        >
          <KnowledgeGraph3D
            nodes={nodes}
            edges={edges}
            selectedNodeId={selectedNodeId}
            viewMode={viewMode}
            onChangeViewMode={handleChangeView}
            onSelectNode={handleSelectNode}
            onClearSelection={handleClearSelection}
            tall={!inspectorOpen}
          />
        </motion.div>

        {/* 右侧 5 列：手稿节点检视头 + 双向链接 + 4 维研习工作台 */}
        <AnimatePresence initial={false}>
          {inspectorOpen && (
            <motion.section
              key="studio-inspector"
              initial={{ opacity: 0, x: 18, scale: 0.985 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 18, scale: 0.985 }}
              transition={{ type: "spring", stiffness: 380, damping: 34 }}
              className="xl:col-span-5 zsb-facet-panel p-5 space-y-4"
            >
              {/* 选中节点检视头与 Obsidian 双向链接带 */}
              {selectedNode && (
                <motion.div
                  key={`node-head-${selectedNode.id}`}
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: "spring", stiffness: 460, damping: 34 }}
                  className="rounded-[1px] bg-[var(--zsb-surface-soft)]/50 border border-[var(--zsb-border-strong)] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] text-[#7E766D] dark:text-[#A8A096]">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: URGENCY_DOT[selectedNode.urgency_level] }}
                        />
                        <span>L{selectedNode.level} 考点 · 权重 {selectedNode.weight}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          {selectedNode.mastery_status === "no_data"
                            ? "暂无掌握记录"
                            : `掌握 ${Math.round((selectedNode.mastery_rate ?? 0) * 100)}%`}
                        </span>
                      </div>
                      <h2 className="mt-1 text-[16px] font-semibold tracking-[-0.015em] text-[#171615] dark:text-[#F7F4EF] leading-snug">
                        {selectedNode.title}
                      </h2>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/practice?subject=${subjectId}&node=${selectedNode.id}`)
                        }
                        title="只刷当前考点的专项题"
                        className="h-7 px-2.5 rounded-[5px] zsb-btn-ink text-[11px] inline-flex items-center gap-1"
                      >
                        <BookOpen className="w-3 h-3" />
                        刷本考点
                        <ArrowUpRight className="w-3 h-3 opacity-80" />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/flashcards?subject=${subjectId}`)}
                        title="前往本科目 FSRS 背卡"
                        className="h-7 px-2 rounded-[5px] zsb-btn-soft text-[11px] inline-flex items-center gap-1"
                      >
                        <Brain className="w-3 h-3 text-[var(--zsb-iris)]" />
                        背卡
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/wrong-book?subject=${subjectId}`)}
                        title="查看本科目错题"
                        className="h-7 px-2 rounded-[5px] zsb-btn-soft text-[11px]"
                      >
                        错题
                      </button>
                    </div>
                  </div>

                  {selectedNode.summary_md && (
                    <p className="text-[12.5px] leading-relaxed text-[#676058] dark:text-[#A8A096]">
                      {selectedNode.summary_md}
                    </p>
                  )}

                  {/* 双向链接直达（Obsidian Backlinks 灵魂体验：点击直飞 3D 镜头！） */}
                  {linkedConnections.length > 0 && (
                    <div className="pt-2 border-t border-[rgba(48,38,28,0.07)] dark:border-white/[0.07] space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[#857D74]">
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Network className="w-3 h-3 text-[#2D8B74] dark:text-[#5CD6B6]" />
                          双向图谱链接 ({linkedConnections.length})
                        </span>
                        <span>点击飞入节点</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {linkedConnections.slice(0, 8).map((conn) => {
                          const st = RELATION_STYLE[conn.relation];
                          return (
                            <motion.button
                              key={`${conn.node.id}-${conn.relation}`}
                              type="button"
                              whileHover={{ y: -1 }}
                              whileTap={{ scale: 0.95 }}
                              onClick={() => handleSelectNode(conn.node)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full zsb-clay-pill text-[11px]"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: st.dot }}
                              />
                              <span className="max-w-[140px] truncate font-medium">
                                {conn.node.title}
                              </span>
                              <span className="text-[10px] opacity-65">
                                {conn.label || st.label}
                              </span>
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </motion.div>
              )}

              {/* 精简标签栏：日常只露「阅读背诵 + 易混速配」，编辑与连线收进「编辑模式」开关 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--zsb-border)]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative isolate inline-flex flex-wrap rounded-[5px] bg-[var(--zsb-surface-soft)] p-1 gap-0.5 border border-[var(--zsb-border)]">
                    {(
                      (editToolsOpen
                        ? [
                            ["study", "阅读背诵"],
                            ["pairs", "易混速配"],
                            ["editor", "编辑重点"],
                            ["edges", "图谱连线"],
                          ]
                        : [
                            ["study", "阅读背诵"],
                            ["pairs", "易混速配"],
                          ]) as ReadonlyArray<readonly ["study" | "pairs" | "editor" | "edges", string]>
                    ).map(([t, label]) => {
                      const active = tab === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            if (t === "editor" && activeNote && editId !== activeNote.id) {
                              loadNoteIntoEditor(activeNote);
                            }
                            setTab(t);
                          }}
                          className={`relative px-3 py-1.5 rounded-[4px] text-[11.5px] font-semibold transition-colors ${
                            active
                              ? "text-[var(--zsb-ink)]"
                              : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                          }`}
                        >
                          {active && (
                            <motion.div
                              layoutId="studio-tab-pill"
                              transition={{ type: "spring", stiffness: 520, damping: 35 }}
                              className="absolute inset-0 z-0 rounded-[4px] bg-[var(--zsb-surface)] shadow-xs"
                            />
                          )}
                          <span className="relative z-10">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !editToolsOpen;
                      setEditToolsOpen(next);
                      if (!next && (tab === "editor" || tab === "edges")) setTab("study");
                    }}
                    className={`px-2.5 py-1.5 rounded-[5px] text-[11.5px] border transition ${
                      editToolsOpen
                        ? "border-[var(--zsb-accent)] text-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] font-semibold"
                        : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                    }`}
                  >
                    {editToolsOpen ? "退出编辑" : "编辑模式"}
                  </button>
                </div>

                {tab !== "edges" && (
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <select
                      value={provenanceFilter}
                      onChange={(e) => setProvenanceFilter(e.target.value as ProvenanceFilterValue)}
                      className="zsb-input rounded-[5px] px-2.5 py-1.5 text-[11.5px]"
                      title="按来源筛选笔记"
                    >
                      {PROVENANCE_FILTER_OPTIONS.filter((o) => o.value !== "needs_review").map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {notes.length > 0 && (
                      <select
                        value={activeNote?.id ?? ""}
                        onChange={(e) => {
                          const next = notes.find((n) => n.id === Number(e.target.value)) ?? null;
                          setActiveNoteId(next?.id ?? null);
                          if (tab === "editor") loadNoteIntoEditor(next);
                        }}
                        className="zsb-input rounded-[5px] px-3 py-1.5 text-[11.5px] font-medium flex-1 sm:flex-none sm:max-w-[300px] min-w-[180px] truncate"
                      >
                        {notes.map((n) => (
                          <option key={n.id} value={n.id}>
                            整理稿：{n.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>

              {/* 内容区（丝滑标签切换动画） */}
              <AnimatePresence mode="wait">
                {/* TAB 1: 三级渐进遮罩背诵 + 语音听背 + 主动回忆 */}
                {tab === "study" && (
                  <motion.div
                    key="tab-study"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  >
                    {!activeNote ? (
                      <div className="py-12 px-4 text-center space-y-3">
                        <div className="mx-auto h-11 w-11 rounded-[6px] bg-[#ECECE7] dark:bg-white/[0.06] flex items-center justify-center text-[#8A8B92]">
                          <Highlighter className="w-5 h-5" />
                        </div>
                        <p className="text-[13px] text-[#676058] dark:text-[#A8A096] leading-relaxed">
                          当前节点暂无勾画整理稿。点击右上角「新建勾画整理稿」，把政治或专业课重点粘贴进来划重点。
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {/* 控制条：遮罩级别 + 语音听背 + 一键转 FSRS */}
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="relative isolate inline-flex flex-wrap items-center rounded-[5px] bg-[#ECECE7] dark:bg-[#1E2025] p-0.5 gap-0.5">
                              {(
                                [
                                  [0, "Lv0 全显"],
                                  [1, "Lv1 遮词"],
                                  [2, "Lv2 遮句"],
                                  [3, "Lv3 盲背"],
                                ] as const
                              ).map(([lv, label]) => {
                                const active = maskLevel === lv;
                                return (
                                  <button
                                    key={lv}
                                    type="button"
                                    onClick={() => handleMaskChange(lv)}
                                    className={`relative px-2.5 py-1 rounded-[4px] text-[11px] font-semibold transition-colors ${
                                      active
                                        ? "text-[#1D2A28] dark:text-[#EDF2EF]"
                                        : "text-[#536360] dark:text-[#95A5A0]"
                                    }`}
                                  >
                                    {active && (
                                      <motion.div
                                        layoutId="studio-mask-pill"
                                        transition={{ type: "spring", stiffness: 520, damping: 35 }}
                                        className="absolute inset-0 z-0 rounded-[4px] bg-[#FCFBF8] dark:bg-[#263135] border border-[#2A836E]/40 dark:border-[#5CD4B6]/40 shadow-xs"
                                      />
                                    )}
                                    <span className="relative z-10">{label}</span>
                                  </button>
                                );
                              })}
                            </div>

                            {revealedIds.size > 0 && (
                              <button
                                type="button"
                                onClick={() => setRevealedIds(new Set())}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full zsb-clay-pill text-[11px]"
                              >
                                <RotateCcw className="w-3 h-3" />
                                重新遮罩
                              </button>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <motion.button
                              type="button"
                              whileTap={{ scale: 0.95 }}
                              onClick={speaking ? stopAudioStudy : () => void startAudioStudy()}
                              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold transition-all ${
                                speaking
                                  ? "bg-[#D94B64] text-white shadow-[0_6px_16px_rgba(217,75,100,0.34)]"
                                  : "bg-[#E5F5ED] dark:bg-[#193026] text-[#1D734F] dark:text-[#7CE0B5] border border-[#C6E8D7] dark:border-emerald-500/25 hover:brightness-97"
                              }`}
                            >
                              {speaking ? (
                                <>
                                  <span className="inline-flex items-end gap-0.5 h-3 mr-0.5">
                                    <span className="w-0.5 h-full bg-white rounded-full zsb-wave-bar" />
                                    <span className="w-0.5 h-full bg-white rounded-full zsb-wave-bar [animation-delay:150ms]" />
                                    <span className="w-0.5 h-full bg-white rounded-full zsb-wave-bar [animation-delay:300ms]" />
                                  </span>
                                  <VolumeX className="w-3.5 h-3.5" />
                                  停止听背
                                </>
                              ) : (
                                <>
                                  <Volume2 className="w-3.5 h-3.5" />
                                  语音听背（挖空停 3 秒）
                                </>
                              )}
                            </motion.button>

                            <motion.button
                              type="button"
                              whileTap={{ scale: 0.95 }}
                              disabled={toFlashcardsMutation.isPending}
                              onClick={() => toFlashcardsMutation.mutate(activeNote.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11.5px] zsb-btn-ink disabled:opacity-50"
                            >
                              <Brain className="w-3.5 h-3.5" />
                              一键转 FSRS 卡片
                            </motion.button>
                          </div>
                        </div>

                        {/* 速记口诀温润琥珀卡 */}
                        {activeNote.mnemonic_text && (
                          <div className="rounded-[1px] bg-[#FDF4E4]/45 dark:bg-[#2F2418]/55 border border-[#C6904B]/45 dark:border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-[13px] text-[#7D4D12] dark:text-[#F5CC8B]">
                            <Sparkles className="w-4 h-4 text-[#D18626] shrink-0 mt-0.5" />
                            <span className="leading-relaxed">
                              <strong className="font-semibold text-[#9A5E14] dark:text-[#F7D7A2]">
                                速记口诀：
                              </strong>
                              {activeNote.mnemonic_text}
                            </span>
                          </div>
                        )}

                        {/* 实体暖白考卷纸感勾画阅读区 */}
                        <div className="rounded-[1px] zsb-paper-grid border border-[var(--zsb-border-strong)] p-5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[rgba(48,38,28,0.08)] dark:border-white/[0.08]">
                            <h3 className="text-[16px] font-semibold text-[#171615] dark:text-[#F7F4EF]">
                              {activeNote.title}
                            </h3>
                            <ProvenanceBadge
                              sourceOrigin={activeNote.source_origin}
                              needsReview={activeNote.needs_review}
                            />
                          </div>

                          {maskLevel === 3 && !revealedIds.has("blind-all") ? (
                            <motion.button
                              type="button"
                              whileHover={{ scale: 1.01 }}
                              whileTap={{ scale: 0.985 }}
                              onClick={() => setRevealedIds(new Set(["blind-all"]))}
                              className="w-full py-12 px-4 rounded-[6px] border border-dashed border-[#2D8B74]/40 dark:border-[#5CD6B6]/35 bg-[#EAF5F1]/60 dark:bg-[#1B2B27]/55 text-[#24705E] dark:text-[#5CD6B6] text-[13px] font-medium hover:bg-[#EAF5F1] transition-colors"
                            >
                              盲背模式：先在心里或下方复述全部核心要点，点击翻开核对全文
                            </motion.button>
                          ) : (
                            <div className="text-[14.5px] leading-9 text-[#2E2A26] dark:text-[#E7E1D9] whitespace-pre-wrap">
                              {segments.map((seg, idx) => {
                                const isBox = seg.kinds.has("box");
                                const isUnder = seg.kinds.has("underline");
                                const isBracket = seg.kinds.has("bracket");
                                const masked =
                                  ((maskLevel >= 1 && isBox) || (maskLevel >= 2 && isUnder)) &&
                                  !(seg.annId && revealedIds.has(seg.annId));

                                if (masked && seg.annId) {
                                  const aid = seg.annId;
                                  return (
                                    <motion.button
                                      key={idx}
                                      type="button"
                                      whileHover={{ scale: 1.04 }}
                                      whileTap={{ scale: 0.94 }}
                                      onClick={() => setRevealedIds((prev) => new Set(prev).add(aid))}
                                      title="点击翻开核对"
                                      className={`inline-block mx-0.5 px-2.5 py-0.5 rounded-[9px] text-[12px] align-baseline transition-colors select-none ${
                                        isBox
                                          ? "bg-[#E9C182]/45 dark:bg-amber-500/28 border border-[#D18626]/65 text-transparent hover:bg-[#E9C182]/70"
                                          : "bg-[#8CD4B5]/35 dark:bg-emerald-500/24 border border-[#2D9A6B]/55 text-transparent hover:bg-[#8CD4B5]/55"
                                      }`}
                                    >
                                      {seg.text}
                                    </motion.button>
                                  );
                                }

                                return (
                                  <span
                                    key={idx}
                                    className={`${
                                      isBox
                                        ? "px-1.5 py-0.5 mx-0.5 rounded-[7px] border border-[#D18626]/70 bg-[#FDF0D8] dark:bg-amber-500/20 text-[#864E0C] dark:text-[#F6CC8C] font-semibold"
                                        : ""
                                    } ${
                                      isUnder
                                        ? "underline decoration-[#2D9A6B] decoration-2 underline-offset-4 bg-[#E5F5ED]/65 dark:bg-emerald-500/12"
                                        : ""
                                    } ${
                                      isBracket
                                        ? "bg-[#EFEBFF]/75 dark:bg-[#292247]/55 border-l-2 border-[#7565E8] pl-1.5"
                                        : ""
                                    }`}
                                  >
                                    {seg.text}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* 主动回忆（费曼复述关键词命中检验） */}
                        {boxKeywords.length > 0 && (
                          <div className="rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border-strong)] p-4 space-y-3">
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="font-semibold text-[#161618] dark:text-[#F2F2EE] flex items-center gap-1.5">
                                <Mic className="w-3.5 h-3.5 text-[#2D8B74] dark:text-[#5CD6B6]" />
                                主动回忆自测（实时检测漏背关键词）
                              </span>
                              <span className="text-[#2D9A6B] dark:text-[#7CE0B5] font-semibold tabular-nums">
                                命中 {recallStats.hit.length} / {boxKeywords.length}
                              </span>
                            </div>

                            {/* 命中率弹簧进度条 */}
                            <div className="h-1.5 w-full rounded-full bg-[#E1DAD0] dark:bg-white/[0.08] overflow-hidden">
                              <motion.div
                                className="h-full rounded-full bg-[#2D9A6B] dark:bg-[#49C590]"
                                initial={false}
                                animate={{
                                  width: `${Math.round((recallStats.hit.length / Math.max(boxKeywords.length, 1)) * 100)}%`,
                                }}
                                transition={{ type: "spring", stiffness: 280, damping: 28 }}
                              />
                            </div>

                            <textarea
                              rows={3}
                              value={recallInput}
                              onChange={(e) => setRecallInput(e.target.value)}
                              placeholder="不看原文，在这里默写本考点核心要点..."
                              className="w-full zsb-input p-3 text-[13px] leading-relaxed"
                            />

                            {recallInput.trim() && (
                              <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                                {recallStats.hit.map((kw) => (
                                  <span
                                    key={kw}
                                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E5F5ED] dark:bg-[#193026] text-[#1D734F] dark:text-[#7CE0B5] font-medium"
                                  >
                                    <CheckCircle2 className="w-3 h-3" /> {kw}
                                  </span>
                                ))}
                                {recallStats.missed.map((kw) => (
                                  <span
                                    key={kw}
                                    className="px-2.5 py-0.5 rounded-full bg-[#FCE8EC] dark:bg-[#3A1E24] text-[#B92E49] dark:text-[#FCA5B5] font-medium"
                                  >
                                    漏背：{kw}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </motion.div>
                )}

                {/* TAB 2: 易混定语 / 关键词速配翻牌 */}
                {tab === "pairs" && (
                  <motion.div
                    key="tab-pairs"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  >
                    {!activeNote || activeNote.confusable_pairs_json.length === 0 ? (
                      <div className="py-12 text-center text-[13px] text-[#7E766D] dark:text-[#A8A096]">
                        当前整理稿暂无易混定语配对。可在「荧光笔划重点」添加（例：最鲜明品格 ↔ 人民性）。
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                          <div className="relative isolate inline-flex rounded-[5px] bg-[#ECECE7] dark:bg-[#1E2025] p-0.5 gap-0.5">
                            {(
                              [
                                ["concept", "看定语猜概念"],
                                ["attr", "看概念猜定语"],
                                ["none", "全部显示"],
                              ] as const
                            ).map(([m, label]) => {
                              const active = pairHideSide === m;
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => {
                                    setPairHideSide(m);
                                    setFlippedPairs(new Set());
                                  }}
                                  className={`relative z-10 px-3 py-1 rounded-[5px] font-semibold transition-colors ${
                                    active
                                      ? "text-[#1D2A28] dark:text-[#EDF2EF]"
                                      : "text-[#536360] dark:text-[#95A5A0]"
                                  }`}
                                >
                                  {active && (
                                    <motion.div
                                      layoutId="studio-pair-mode"
                                      transition={{ type: "spring", stiffness: 520, damping: 35 }}
                                      className="absolute inset-0 -z-10 rounded-[5px] bg-[#FCFBF8] dark:bg-[#263135] border border-[#2A836E]/40 shadow-xs"
                                    />
                                  )}
                                  {label}
                                </button>
                              );
                            })}
                          </div>

                          {flippedPairs.size > 0 && (
                            <button
                              type="button"
                              onClick={() => setFlippedPairs(new Set())}
                              className="px-2.5 py-1 rounded-full zsb-clay-pill text-[11px]"
                            >
                              重置翻牌
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {activeNote.confusable_pairs_json.map((pair, idx) => {
                            const flipped = flippedPairs.has(idx);
                            const hideAttr = pairHideSide === "attr" && !flipped;
                            const hideConcept = pairHideSide === "concept" && !flipped;
                            return (
                              <motion.button
                                key={idx}
                                type="button"
                                whileHover={{ y: -2 }}
                                whileTap={{ scale: 0.97 }}
                                transition={{ type: "spring", stiffness: 460, damping: 30 }}
                                onClick={() =>
                                  setFlippedPairs((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(idx)) next.delete(idx);
                                    else next.add(idx);
                                    return next;
                                  })
                                }
                                className={`text-left rounded-[1px] p-4 flex items-center justify-between gap-3 border transition-all ${
                                  flipped
                                    ? "bg-[var(--zsb-accent-soft)]/65 border-[var(--zsb-accent)]/55"
                                    : "bg-transparent border-[var(--zsb-border)] hover:border-[var(--zsb-border-strong)]"
                                }`}
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="text-[10.5px] text-[#8A8B92] mb-0.5">关键定语</div>
                                  <div className="text-[13.5px] font-semibold text-[#161618] dark:text-[#F2F2EE]">
                                    {hideAttr ? "点击翻开" : pair.attr}
                                  </div>
                                </div>
                                <span className="text-[#C8C9CE] dark:text-white/25 font-medium">↔</span>
                                <div className="flex-1 min-w-0 text-right">
                                  <div className="text-[10.5px] text-[#8A8B92] mb-0.5">对应概念</div>
                                  <div className="text-[13.5px] font-semibold text-[#2D8B74] dark:text-[#5CD6B6]">
                                    {hideConcept ? (
                                      <span className="inline-flex items-center gap-1 text-[#857D74] font-medium text-[12px]">
                                        <EyeOff className="w-3.5 h-3.5" /> 翻牌
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1">
                                        <Eye className="w-3.5 h-3.5 text-[#2D9A6B]" /> {pair.concept}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </motion.button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </motion.div>
                )}

                {/* TAB 3: 手动荧光笔三级划重点编辑器（离线可用） */}
                {tab === "editor" && (
                  <motion.div
                    key="tab-editor"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                    className="space-y-3.5"
                  >
                    {/* M2 拍照勾画识图快捷入口 */}
                    <div className="rounded-[6px] p-3 bg-[#F7F5F0]/90 dark:bg-[#192124]/90 border border-[rgba(29,42,40,0.12)] dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 text-[12px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <Camera className="w-4 h-4 text-[#2A836E] dark:text-[#5CD4B6] shrink-0" />
                        <span className="font-medium text-[#1D2A28] dark:text-[#EDF2EF]">
                          拍照识别书页勾画
                        </span>
                        <label className="inline-flex items-center gap-1 text-[11px] text-[#536360] dark:text-[#95A5A0]">
                          <input
                            type="checkbox"
                            checked={ocrConfirmRemote}
                            onChange={(e) => setOcrConfirmRemote(e.target.checked)}
                            className="accent-[#C28238]"
                          />
                          允许远程识图
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={ocrFileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              if (f.size > 8 * 1024 * 1024) {
                                setToast("图片超过 8MB 限制，请压缩后重试");
                              } else {
                                ocrAnnotationMutation.mutate(f);
                              }
                            }
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          disabled={ocrAnnotationMutation.isPending}
                          onClick={() => ocrFileInputRef.current?.click()}
                          className="px-2.5 py-1 text-[11.5px] zsb-btn-ink inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Camera className="w-3 h-3" />
                          {ocrAnnotationMutation.isPending ? "识图中..." : "上传书页照片"}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate("/ai-tools")}
                          className="px-2.5 py-1 text-[11.5px] zsb-btn-soft"
                        >
                          AI 渠道设置
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="整理稿标题（例如：1. 马克思主义哲学的鲜明特征）"
                      className="w-full zsb-input px-3.5 py-2.5 text-[13.5px] font-medium"
                    />

                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                      <span className="flex items-center gap-1 text-[#7E766D] font-medium mr-1">
                        <Highlighter className="w-3.5 h-3.5 text-[#D18626]" />
                        拖选标注：
                      </span>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.94 }}
                        onClick={() => applyHighlight("box")}
                        className="px-3 py-1.5 rounded-full bg-[#FDF1DF] dark:bg-[#362818] text-[#9A5E14] dark:text-[#F6C884] font-semibold hover:brightness-97 transition"
                      >
                        □ 框选词 (Lv1)
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.94 }}
                        onClick={() => applyHighlight("underline")}
                        className="px-3 py-1.5 rounded-full bg-[#E5F5ED] dark:bg-[#193026] text-[#1D734F] dark:text-[#7CE0B5] font-semibold hover:brightness-97 transition"
                      >
                        ＿ 重点句 (Lv2)
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.94 }}
                        onClick={() => applyHighlight("bracket")}
                        className="px-3 py-1.5 rounded-full bg-[#EFEBFF] dark:bg-[#292247] text-[#5E44C6] dark:text-[#C0B3FF] font-semibold hover:brightness-97 transition"
                      >
                        ( ) 核心段
                      </motion.button>
                    </div>

                    <textarea
                      ref={textareaRef}
                      rows={7}
                      value={editRaw}
                      onChange={(e) => setEditRaw(e.target.value)}
                      placeholder="粘贴教材/讲义原文，然后用鼠标拖选重点词句点击上方荧光笔按钮..."
                      className="w-full zsb-input p-3.5 text-[13.5px] leading-relaxed"
                    />

                    {editAnns.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        <AnimatePresence>
                          {editAnns.map((a, i) => (
                            <motion.span
                              key={`${a.start}-${a.end}-${i}`}
                              initial={{ opacity: 0, scale: 0.88 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.84 }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] bg-[#ECECE7] dark:bg-white/[0.08] text-[11.5px] text-[#242529] dark:text-[#EAEBE7]"
                            >
                              <span className="text-[10px] uppercase font-semibold text-[#2D8B74] dark:text-[#5CD6B6]">
                                {a.kind}
                              </span>
                              <span className="max-w-[150px] truncate">{a.text}</span>
                              <button
                                type="button"
                                onClick={() => setEditAnns((prev) => prev.filter((_, idx) => idx !== i))}
                                className="text-[#D94B64] hover:brightness-110 font-bold"
                              >
                                ×
                              </button>
                            </motion.span>
                          ))}
                        </AnimatePresence>
                      </div>
                    )}

                    <input
                      type="text"
                      value={editMnemonic}
                      onChange={(e) => setEditMnemonic(e.target.value)}
                      placeholder="首字口诀 / 谐音助记（例：实科人发 —— 实践、科学、人民、发展）"
                      className="w-full zsb-input px-3.5 py-2.5 text-[12.5px]"
                    />

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium text-[#7E766D]">易混定语 / 概念配对表</span>
                        <button
                          type="button"
                          onClick={() => setEditPairs((p) => [...p, { attr: "", concept: "", note: "" }])}
                          className="font-semibold text-[#2D8B74] dark:text-[#5CD6B6] hover:underline"
                        >
                          + 新增配对
                        </button>
                      </div>
                      {editPairs.map((pair, idx) => (
                        <div key={idx} className="flex gap-2">
                          <input
                            type="text"
                            value={pair.attr}
                            onChange={(e) =>
                              setEditPairs((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, attr: e.target.value } : x))
                              )
                            }
                            placeholder="定语（如：最鲜明品格）"
                            className="flex-1 zsb-input px-3 py-2 text-[12px]"
                          />
                          <input
                            type="text"
                            value={pair.concept}
                            onChange={(e) =>
                              setEditPairs((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, concept: e.target.value } : x))
                              )
                            }
                            placeholder="概念（如：人民性）"
                            className="flex-1 zsb-input px-3 py-2 text-[12px]"
                          />
                          <button
                            type="button"
                            onClick={() => setEditPairs((prev) => prev.filter((_, i) => i !== idx))}
                            className="px-2 text-[#D94B64] hover:brightness-110"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={!editTitle.trim() || !editRaw.trim() || saveNoteMutation.isPending}
                        onClick={() => saveNoteMutation.mutate()}
                        className="inline-flex items-center gap-1.5 px-5 py-2.5 text-[12px] zsb-btn-ink disabled:opacity-45"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {editId ? "更新整理稿" : "保存整理稿"}
                      </button>
                    </div>
                  </motion.div>
                )}

                {/* TAB 4: 图谱关联边管理（Obsidian 双向连线工坊） */}
                {tab === "edges" && (
                  <motion.div
                    key="tab-edges"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                    className="space-y-4"
                  >
                    <div className="rounded-[6px] bg-[#F3F3EF] dark:bg-white/[0.04] border border-[rgba(22,22,24,0.09)] dark:border-white/[0.07] p-4 space-y-3">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-semibold text-[#171615] dark:text-[#F7F4EF]">
                          新建图谱语义连线
                        </span>
                        <span className="text-[11px] text-[#7E766D] truncate max-w-[190px]">
                          起点：{selectedNode ? selectedNode.title : "请先在左侧点选节点"}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={edgeType}
                          onChange={(e) => setEdgeType(e.target.value as KnowledgeEdge["relation_type"])}
                          className="zsb-input !rounded-full px-3 py-2 text-[12px]"
                        >
                          <option value="contrasts">易混对比</option>
                          <option value="causes">因果推导</option>
                          <option value="mnemonic_group">口诀同组</option>
                          <option value="relates">交叉关联</option>
                        </select>
                        <select
                          value={edgeTargetId}
                          onChange={(e) => setEdgeTargetId(Number(e.target.value))}
                          className="zsb-input !rounded-full px-3 py-2 text-[12px]"
                        >
                          <option value={0}>选择目标知识点...</option>
                          {nodes
                            .filter((n) => n.id !== selectedNodeId)
                            .map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.title}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={edgeLabel}
                          onChange={(e) => setEdgeLabel(e.target.value)}
                          placeholder="关系说明（可选，例如：易混时间线）"
                          className="flex-1 zsb-input !rounded-full px-3.5 py-2 text-[12px]"
                        />
                        <button
                          type="button"
                          disabled={!selectedNodeId || !edgeTargetId || createEdgeMutation.isPending}
                          onClick={() => {
                            if (!selectedNodeId || !edgeTargetId) return;
                            createEdgeMutation.mutate({
                              subject_id: subjectId,
                              source_node_id: selectedNodeId,
                              target_node_id: edgeTargetId,
                              relation_type: edgeType,
                              label: edgeLabel.trim(),
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-[12px] zsb-btn-ink disabled:opacity-40 shrink-0"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          添加连线
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 max-h-[360px] overflow-y-auto pr-0.5">
                      {edges.length === 0 ? (
                        <div className="py-8 text-center text-[12.5px] text-[#857D74]">
                          当前科目尚未添加自定义语义连线。
                        </div>
                      ) : (
                        edges.map((edge) => {
                          const srcNode = nodes.find((n) => n.id === edge.source_node_id);
                          const tgtNode = nodes.find((n) => n.id === edge.target_node_id);
                          const st = RELATION_STYLE[edge.relation_type];
                          return (
                            <div
                              key={edge.id}
                              className="flex items-center justify-between gap-2 rounded-[1px] bg-[var(--zsb-surface-soft)]/40 border border-[var(--zsb-border)] px-3.5 py-2.5 text-[12px]"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => srcNode && handleSelectNode(srcNode)}
                                  className="font-semibold text-[#161618] dark:text-[#F2F2EE] hover:text-[#2D8B74] dark:hover:text-[#5CD6B6] transition-colors truncate max-w-[120px]"
                                >
                                  {srcNode?.title ?? edge.source_node_id}
                                </button>
                                <span className={`px-2 py-0.5 rounded-[4px] text-[10.5px] font-semibold ${st.chip}`}>
                                  {st.label}
                                  {edge.label ? ` · ${edge.label}` : ""}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => tgtNode && handleSelectNode(tgtNode)}
                                  className="font-semibold text-[#161618] dark:text-[#F2F2EE] hover:text-[#2D8B74] dark:hover:text-[#5CD6B6] transition-colors truncate max-w-[120px]"
                                >
                                  {tgtNode?.title ?? edge.target_node_id}
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => deleteEdgeMutation.mutate(edge.id)}
                                title="删除此连线"
                                className="h-7 w-7 rounded-full hover:bg-[#FCE8EC] dark:hover:bg-[#3A1E24] text-[#978F86] hover:text-[#D94B64] flex items-center justify-center shrink-0 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.section>
          )}
        </AnimatePresence>
      </div>
      )}

      {/* 底部居中自动淡隐灵动提示胶囊 */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 500, damping: 34 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-[6px] bg-[#21423B] dark:bg-[#5CD4B6] text-[#F6FAF8] dark:text-[#0E1917] text-[12.5px] font-medium shadow-[0_14px_34px_-8px_rgba(26,53,47,0.45)] flex items-center gap-2.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#7EE3CA] dark:text-[#0E1917] shrink-0" />
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-65 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
