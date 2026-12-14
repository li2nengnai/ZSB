import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import * as THREE from "three";
import {
  Brain,
  ClipboardCheck,
  FileUp,
  Flame,
  GraduationCap,
  Network,
  Play,
  Target,
} from "lucide-react";
import type { ExamProfile, SubjectSummary } from "@/api/types";
import {
  buildCrystalSculpture,
  createCirclePoints,
  getSketchColors,
  type BuiltCrystalSculpture,
  type CrystalMorphology,
  type CrystalPalette,
} from "@/lib/crystalThree";
import { routeToNodeId, useSpatialStore, type WorkbenchNodeId } from "@/stores/spatial";
import type { SpatialPaletteKey } from "@/lib/spatialModels";
import { computePortraitCameraFit, resolveLabelCollisions } from "@/lib/spatialMobileLayout";
import { useThemeStore } from "@/stores/theme";
import { createCloudTide } from "@/lib/cloudTide";
import { makeCodeFace, makeCodeStrokes } from "@/lib/crystalCodeFace";

interface WorkbenchNodeSpec {
  id: WorkbenchNodeId;
  code: string;
  shortTitle: string;
  dimSpec: string;
  annotation: string;
  kind: "core" | "subject" | "module";
  title: string;
  subtitle: string;
  route?: string;
  subjectCode?: string;
  morphology: CrystalMorphology;
  position: [number, number, number];
  scale: number;
  drawDelay: number;
  palette: CrystalPalette;
}

interface WorkbenchEdgeSpec {
  id: string;
  from: WorkbenchNodeId;
  to: WorkbenchNodeId;
  primary?: boolean;
}

function makeMineralPalette(
  shellLight: number,
  shellDark: number,
  coreLight: number,
  coreDark: number,
  accentHexLight: string,
  accentHexDark: string
): CrystalPalette {
  return {
    shellLight,
    shellDark,
    coreLight,
    coreDark,
    edgeLight: 0x2c221a,
    edgeDark: 0xe8e1d4,
    accentHexLight,
    accentHexDark,
  };
}

const CORE_PALETTE = makeMineralPalette(0xf6eee0, 0x2a2422, 0xb53b2e, 0xe8705e, "#B53B2E", "#E8705E");
const MATH_PALETTE = makeMineralPalette(0xe8f0ea, 0x1d2b28, 0x226655, 0x5ed6b7, "#226655", "#5ED6B7");
const IT_PALETTE = makeMineralPalette(0xe7eff4, 0x1b2731, 0x2b6e8a, 0x6ec9ea, "#2B6E8A", "#6EC9EA");
const POLITICS_PALETTE = makeMineralPalette(0xf4eae4, 0x2d2120, 0xa63a2d, 0xe06d5a, "#A63A2D", "#E06D5A");
const ENGLISH_PALETTE = makeMineralPalette(0xf4eee0, 0x2c261d, 0x8f5a2b, 0xe4b26b, "#8F5A2B", "#E4B26B");
const AMETHYST_PALETTE = makeMineralPalette(0xeeeaf4, 0x262233, 0x665292, 0xbca8e8, "#665292", "#BCA8E8");
const CRIMSON_PALETTE = makeMineralPalette(0xf6e9ec, 0x311e24, 0xc93b57, 0xf4607b, "#C93B57", "#F4607B");
const AMBER_PALETTE = makeMineralPalette(0xf5efe2, 0x2e271c, 0xc27a1e, 0xefa546, "#C27A1E", "#EFA546");
const TEAL_PALETTE = makeMineralPalette(0xe8f1ee, 0x1d2a29, 0x46736a, 0x8cc2b7, "#46736A", "#8CC2B7");

const PALETTE_BY_KEY: Record<SpatialPaletteKey, CrystalPalette> = {
  math: MATH_PALETTE,
  it: IT_PALETTE,
  politics: POLITICS_PALETTE,
  english: ENGLISH_PALETTE,
  amethyst: AMETHYST_PALETTE,
  crimson: CRIMSON_PALETTE,
  amber: AMBER_PALETTE,
  teal: TEAL_PALETTE,
};

interface BranchActionSpec {
  slot: number;
  label: string;
  targetNodeId: WorkbenchNodeId;
  route: string;
  colorLight: number;
  colorDark: number;
  accentCss: string;
  badgeText?: string;
  iconKey: "play" | "network" | "brain" | "flame" | "target" | "mock" | "wechat" | "policy";
}

// 4 条真三维螺旋/四面体扩散方向（同时在 X/Y/Z 三个维度立体散开，旋转 360° 具有强空间层次）
const BRANCH_3D_VECTORS: ReadonlyArray<[number, number, number]> = [
  [-2.95, 1.85, 1.95],
  [3.05, 1.65, -1.85],
  [-2.65, -1.85, -2.05],
  [2.85, -1.65, 2.1],
];

export const BUILTIN_WORKBENCH_NODES: WorkbenchNodeSpec[] = [
  {
    id: "core",
    code: "图〇",
    shortTitle: "主核",
    dimSpec: "Ø500 · 考期中枢",
    annotation: "单击触发 3D 分支扩散 · 全局指挥",
    kind: "core",
    title: "500分考期主核",
    subtitle: "全局指挥 · 倒计时",
    morphology: "core",
    position: [0, 0.35, 0],
    scale: 1.12,
    drawDelay: 0.0,
    palette: CORE_PALETTE,
  },
  // 内球层四科立体晶雕（甲部：四科考纲，具备明显前后 Z 轴景深）
  {
    id: "math1",
    code: "甲-01",
    shortTitle: "高数",
    dimSpec: "Ø150 · 专业综合",
    annotation: "双棱穿插 · 单击扩散四维备考分支",
    kind: "subject",
    subjectCode: "math1",
    title: "高等数学（一）",
    subtitle: "专业综合 · 150分",
    morphology: "octa",
    position: [-4.6, 2.15, 2.65],
    scale: 0.98,
    drawDelay: 0.12,
    palette: MATH_PALETTE,
  },
  {
    id: "it_intro",
    code: "甲-02",
    shortTitle: "信息",
    dimSpec: "Ø150 · 专业综合",
    annotation: "集成电路 · 单击扩散四维备考分支",
    kind: "subject",
    subjectCode: "it_intro",
    title: "信息技术概论",
    subtitle: "专业综合 · 150分",
    morphology: "icosa",
    position: [4.85, 2.25, -2.15],
    scale: 0.98,
    drawDelay: 0.18,
    palette: IT_PALETTE,
  },
  {
    id: "politics",
    code: "甲-03",
    shortTitle: "政治",
    dimSpec: "Ø100 · 公共必背",
    annotation: "简牍策论 · 单击扩散四维备考分支",
    kind: "subject",
    subjectCode: "politics",
    title: "政治",
    subtitle: "公共必背 · 100分",
    morphology: "obelisk",
    position: [-4.75, -1.95, -2.35],
    scale: 0.96,
    drawDelay: 0.24,
    palette: POLITICS_PALETTE,
  },
  {
    id: "english",
    code: "甲-04",
    shortTitle: "英语",
    dimSpec: "Ø100 · 公共必考",
    annotation: "对称双翼 · 单击扩散四维备考分支",
    kind: "subject",
    subjectCode: "english",
    title: "英语",
    subtitle: "公共必考 · 100分",
    morphology: "dodeca",
    position: [4.8, -1.85, 2.55],
    scale: 0.95,
    drawDelay: 0.3,
    palette: ENGLISH_PALETTE,
  },
  // 外球层七大功能晶雕（乙部：360° 立体星轨分布）
  {
    id: "practice",
    code: "乙-01",
    shortTitle: "刷题",
    dimSpec: "H:120 · 真题演算",
    annotation: "六棱笔柱 · 刷题实操",
    kind: "module",
    route: "/practice",
    title: "考场刷题",
    subtitle: "真题演练 · 草稿演算",
    morphology: "prism",
    position: [-8.3, 2.45, -1.45],
    scale: 0.94,
    drawDelay: 0.36,
    palette: MATH_PALETTE,
  },
  {
    id: "mock",
    code: "乙-02",
    shortTitle: "模考",
    dimSpec: "∠360° · 限时全真",
    annotation: "罗盘规矩 · 500分模考",
    kind: "module",
    route: "/mock-exam",
    title: "500分模考",
    subtitle: "全真限时 · 分项评估",
    morphology: "compass",
    position: [-0.45, 4.75, -3.65],
    scale: 0.94,
    drawDelay: 0.42,
    palette: POLITICS_PALETTE,
  },
  {
    id: "knowledge",
    code: "乙-03",
    shortTitle: "图谱",
    dimSpec: "N:拓扑 · 考纲星图",
    annotation: "群星测绘 · 知识脉络",
    kind: "module",
    route: "/knowledge",
    title: "3D 知识图谱",
    subtitle: "考纲脉络 · 晶簇星图",
    morphology: "cluster",
    position: [8.2, 2.35, 2.25],
    scale: 0.94,
    drawDelay: 0.48,
    palette: IT_PALETTE,
  },
  {
    id: "flashcards",
    code: "乙-04",
    shortTitle: "背卡",
    dimSpec: "Δt · FSRS 记忆",
    annotation: "层叠简牍 · 抗遗忘复诵",
    kind: "module",
    route: "/flashcards",
    title: "FSRS 背卡",
    subtitle: "抗遗忘 · 3D 翻牌",
    morphology: "deck",
    position: [0.45, -2.45, 5.15],
    scale: 0.94,
    drawDelay: 0.54,
    palette: AMETHYST_PALETTE,
  },
  {
    id: "wrong",
    code: "乙-05",
    shortTitle: "错题",
    dimSpec: "⚠ 剖裂 · 根因复盘",
    annotation: "双锥剖裂 · 朱砂定错",
    kind: "module",
    route: "/wrong-book",
    title: "错题攻克",
    subtitle: "薄弱晶簇 · 根因复盘",
    morphology: "fracture",
    position: [-7.35, -2.55, 3.85],
    scale: 0.94,
    drawDelay: 0.58,
    palette: CRIMSON_PALETTE,
  },
  {
    id: "ai",
    code: "乙-06",
    shortTitle: "AI",
    dimSpec: "↗ 中继 · 批改提效",
    annotation: "三轨标点 · 智能助研",
    kind: "module",
    route: "/ai-tools",
    title: "AI 工坊",
    subtitle: "截图录题 · 批改提效",
    morphology: "relay",
    position: [7.85, -2.35, -3.45],
    scale: 0.94,
    drawDelay: 0.62,
    palette: AMBER_PALETTE,
  },
  {
    id: "share",
    code: "乙-07",
    shortTitle: "导入",
    dimSpec: "Ø合匣 · 万能投放",
    annotation: "双台合匣 · 全格式资料直入",
    kind: "module",
    route: "/import-export",
    title: "万能导入",
    subtitle: "文档·PPT·截图·文字",
    morphology: "capsule",
    position: [5.45, 4.35, -5.05],
    scale: 0.9,
    drawDelay: 0.66,
    palette: TEAL_PALETTE,
  },
  // 外球层丙部四大器物标本（补全计划、演练、志愿与设置，构筑 16 节点完整测绘星图）
  {
    id: "plan",
    code: "丙-01",
    shortTitle: "计划",
    dimSpec: "ΔT · 番茄冲刺",
    annotation: "浑天沙漏 · 每日节奏与专注",
    kind: "module",
    route: "/plan",
    title: "计划与番茄",
    subtitle: "今日目标 · 专注计时",
    morphology: "sundial",
    position: [-5.65, 4.45, 4.35],
    scale: 0.88,
    drawDelay: 0.7,
    palette: POLITICS_PALETTE,
  },
  {
    id: "it_lab",
    code: "丙-02",
    shortTitle: "演练",
    dimSpec: "2³ · 进制子网",
    annotation: "算筹晶阵 · 交互演算沙盘",
    kind: "module",
    route: "/it-lab",
    title: "信息演练器",
    subtitle: "进制·补码·子网演算",
    morphology: "matrix",
    position: [8.45, -0.15, 4.65],
    scale: 0.86,
    drawDelay: 0.74,
    palette: IT_PALETTE,
  },
  {
    id: "policy",
    code: "丙-03",
    shortTitle: "志愿",
    dimSpec: "∠星盘 · 河北政策",
    annotation: "古法星盘 · 院校与分数线",
    kind: "module",
    route: "/policy",
    title: "河北政策志愿",
    subtitle: "理工3/4 · 招生对照",
    morphology: "astrolabe",
    position: [-8.55, -0.25, -4.55],
    scale: 0.86,
    drawDelay: 0.78,
    palette: ENGLISH_PALETTE,
  },
  {
    id: "settings",
    code: "丙-04",
    shortTitle: "设置",
    dimSpec: "⚙ 规矩 · 号池更新",
    annotation: "精密仪核 · 号池·同步·双端更新",
    kind: "module",
    route: "/settings",
    title: "设置中心",
    subtitle: "号池·同步·双端更新",
    morphology: "armillary",
    position: [-0.35, -4.65, -4.85],
    scale: 0.86,
    drawDelay: 0.82,
    palette: TEAL_PALETTE,
  },
];

const WORKBENCH_NODES = BUILTIN_WORKBENCH_NODES;
const WORKBENCH_EDGES: WorkbenchEdgeSpec[] = [
  // 主核连接四科与模考（核心统摄脉络）
  { id: "L-01", from: "core", to: "math1", primary: true },
  { id: "L-02", from: "core", to: "it_intro", primary: true },
  { id: "L-03", from: "core", to: "politics", primary: true },
  { id: "L-04", from: "core", to: "english", primary: true },
  { id: "L-05", from: "core", to: "mock", primary: true },
  // 四科连接业务闭环
  { id: "L-06", from: "math1", to: "practice", primary: true },
  { id: "L-07", from: "math1", to: "knowledge" },
  { id: "L-08", from: "it_intro", to: "knowledge", primary: true },
  { id: "L-09", from: "it_intro", to: "practice" },
  { id: "L-10", from: "politics", to: "wrong" },
  { id: "L-11", from: "politics", to: "flashcards" },
  { id: "L-12", from: "english", to: "flashcards", primary: true },
  { id: "L-13", from: "english", to: "ai" },
  // 学习闭环流向：刷题 -> 错题 -> 背卡 -> AI -> 图谱 -> 共享 -> 模考
  { id: "C-01", from: "practice", to: "wrong", primary: true },
  { id: "C-02", from: "wrong", to: "flashcards", primary: true },
  { id: "C-03", from: "flashcards", to: "ai" },
  { id: "C-04", from: "mock", to: "wrong" },
  { id: "C-05", from: "ai", to: "knowledge" },
  { id: "C-06", from: "share", to: "knowledge", primary: true },
  { id: "C-07", from: "share", to: "mock" },
  // 丙部器物星轨连线
  { id: "D-01", from: "core", to: "plan", primary: true },
  { id: "D-02", from: "plan", to: "practice" },
  { id: "D-03", from: "it_intro", to: "it_lab", primary: true },
  { id: "D-04", from: "mock", to: "policy" },
  { id: "D-05", from: "share", to: "settings" },
  { id: "D-06", from: "ai", to: "settings" },
];

// Rest positions for the wide ASCII map. Stagger the front and rear
// instruments in projection so a caption sits below its own silhouette.
// Keep the original anchors for custom nodes and in line mode.
const instrumentLayout: Partial<Record<WorkbenchNodeId, [number, number, number]>> = {
  plan: [-7.62, 5.44, 4.35],
  practice: [-9.37, 2.42, -1.45],
  policy: [-5.76, 4.87, -4.55],
  politics: [-4.04, -3.22, -2.35],
  wrong: [-4.67, -2.82, 3.85],
  settings: [-1.31, -7.14, -4.85],
  flashcards: [1.72, -2.10, 5.15],
  ai: [9.44, -2.7, -3.45],
  share: [7.61, 5.09, -5.05],
};

// At portrait scale the rear ring projects onto the front row. Separate
// the cards from settings, and leave both sides of the dial open for taps.
const compactInstrumentLayout: typeof instrumentLayout = {
  plan: [-5.06, 5.22, 4.35],
  practice: [-7.72, 2.45, -1.45],
  flashcards: [1.94, -2.43, 5.15],
  settings: [-2.38, -4.94, -4.85],
  knowledge: [7.38, 1.87, 2.25],
  it_lab: [7.04, .09, 4.65],
  ai: [7.98, -3.77, -3.45],
};

interface SpatialUniverse3DProps {
  subjects: SubjectSummary[];
  activeProfile?: ExamProfile;
  dueCount: number;
}

export function SpatialUniverse3D({ subjects, activeProfile, dueCount }: SpatialUniverse3DProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const starMapStyle = useThemeStore((s) => s.starMapStyle);
  const isDark = useThemeStore((s) => s.mode === "dark");

  const {
    focusedNodeId,
    divingNodeId,
    autoRotate,
    resetCameraTick,
    pulseEvent,
    setFocusedNodeId,
    setDivingNodeId,
    toggleBriefing,
  } = useSpatialStore();

  const isHome = location.pathname === "/" || location.pathname === "";
  const isKnowledgePage = location.pathname.startsWith("/knowledge");
  const activeRouteNode = routeToNodeId(location.pathname);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelElsRef = useRef<Map<WorkbenchNodeId, HTMLButtonElement>>(new Map());
  const labelSizesRef = useRef<Map<WorkbenchNodeId, { w: number; h: number }>>(new Map());
  const edgeLabelElsRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  const branchElsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const diveTimerRef = useRef<number | null>(null);

  const [graphicsUnavailable, setGraphicsUnavailable] = useState(false);
  const [hoveredId, setHoveredId] = useState<WorkbenchNodeId | null>(null);
  const labelHoveredRef = useRef<WorkbenchNodeId | null>(null);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 680 || window.innerHeight < 520 : false
  );

  useEffect(() => {
    const syncCompact = () => {
      setIsCompactViewport(window.innerWidth < 680 || window.innerHeight < 520);
    };
    window.addEventListener("resize", syncCompact);
    return () => window.removeEventListener("resize", syncCompact);
  }, []);

  const subjectByCode = useMemo(() => {
    const map = new Map<string, SubjectSummary>();
    subjects.forEach((s) => map.set(s.code, s));
    return map;
  }, [subjects]);

  const totalQuestions = useMemo(
    () => subjects.reduce((acc, s) => acc + s.question_count, 0),
    [subjects]
  );
  const totalWrong = useMemo(
    () => subjects.reduce((acc, s) => acc + s.wrong_count, 0),
    [subjects]
  );

  const countdownDays = useMemo(() => {
    if (!activeProfile || activeProfile.policy_status === "historical" || !activeProfile.exam_date) {
      return null;
    }
    const target = new Date(`${activeProfile.exam_date}T09:00:00+08:00`);
    return Math.ceil((target.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  }, [activeProfile]);

  // 触发镜头俯冲放大后平滑切入路由
  const diveIntoRoute = useCallback(
    (nodeId: WorkbenchNodeId, targetRoute: string) => {
      if (diveTimerRef.current) window.clearTimeout(diveTimerRef.current);
      setFocusedNodeId(nodeId);
      setDivingNodeId(nodeId);
      diveTimerRef.current = window.setTimeout(() => {
        navigate(targetRoute);
        window.setTimeout(() => {
          setDivingNodeId(null);
        }, 180);
      }, 420);
    },
    [navigate, setDivingNodeId, setFocusedNodeId]
  );

  const universeConfig = useSpatialStore((s) => s.universeConfig);

  const layout = starMapStyle === "original" ? null :
    isCompactViewport ? compactInstrumentLayout : instrumentLayout;
  const activeNodes = useMemo<WorkbenchNodeSpec[]>(() => {
    const hidden = new Set(universeConfig.hiddenNodeIds);
    const builtins = WORKBENCH_NODES.filter((n) => n.id === "core" || !hidden.has(n.id));
    const customs: WorkbenchNodeSpec[] = universeConfig.customNodes.map((c, idx) => ({
      id: c.id,
      code: `C-${String(idx + 1).padStart(2, "0")}`,
      shortTitle: c.shortTitle,
      dimSpec: "CUSTOM",
      annotation: c.subtitle || c.route,
      kind: "module",
      title: c.title,
      subtitle: c.subtitle || `自定义节点 · ${c.route}`,
      route: c.route,
      morphology: c.morphology,
      position: c.position,
      scale: 0.92,
      drawDelay: 0.25 + (idx % 6) * 0.04,
      palette: PALETTE_BY_KEY[c.paletteKey] ?? TEAL_PALETTE,
    }));
    if (layout) {
      return [...builtins.map(n => ({ ...n, position: layout[n.id] ?? n.position })), ...customs];
    }
    return [...builtins, ...customs];
  }, [universeConfig, layout]);

  const activeNodeById = useMemo(
    () => new Map<WorkbenchNodeId, WorkbenchNodeSpec>(activeNodes.map((n) => [n.id, n])),
    [activeNodes]
  );

  const activeEdges = useMemo<WorkbenchEdgeSpec[]>(() => {
    const base = WORKBENCH_EDGES.filter((e) => activeNodeById.has(e.from) && activeNodeById.has(e.to));
    const customEdges: WorkbenchEdgeSpec[] = universeConfig.customNodes.map((c, idx) => ({
      id: `C-${String(idx + 1).padStart(2, "0")}`,
      from: "core",
      to: c.id,
    }));
    return [...base, ...customEdges];
  }, [activeNodeById, universeConfig.customNodes]);

  const activeAdjacency = useMemo(() => {
    const map = new Map<WorkbenchNodeId, Set<WorkbenchNodeId>>();
    for (const n of activeNodes) map.set(n.id, new Set());
    for (const e of activeEdges) {
      map.get(e.from)?.add(e.to);
      map.get(e.to)?.add(e.from);
    }
    return map;
  }, [activeNodes, activeEdges]);

  const focusedSpec = focusedNodeId ? activeNodeById.get(focusedNodeId) : null;
  const focusedSubject =
    focusedSpec?.kind === "subject" && focusedSpec.subjectCode
      ? subjectByCode.get(focusedSpec.subjectCode)
      : undefined;

  const activeBranches = useMemo<BranchActionSpec[]>(() => {
    if (!focusedSpec) return [];
    if (focusedSpec.kind === "subject") {
      const qs = focusedSubject ? `?subject=${focusedSubject.id}` : "";
      return [
        {
          slot: 0,
          label: "考场刷题",
          targetNodeId: "practice",
          route: `/practice${qs}`,
          colorLight: 0x226655,
          colorDark: 0x5ed6b7,
          accentCss: "#226655",
          badgeText: focusedSubject ? `${focusedSubject.question_count}题` : undefined,
          iconKey: "play",
        },
        {
          slot: 1,
          label: "3D 图谱",
          targetNodeId: "knowledge",
          route: `/knowledge${qs}`,
          colorLight: 0x2b6e8a,
          colorDark: 0x6ec9ea,
          accentCss: "#2B6E8A",
          iconKey: "network",
        },
        {
          slot: 2,
          label: "FSRS 背卡",
          targetNodeId: "flashcards",
          route: `/flashcards${qs}`,
          colorLight: 0x665292,
          colorDark: 0xbca8e8,
          accentCss: "#665292",
          badgeText: focusedSubject && focusedSubject.due_card_count > 0 ? `${focusedSubject.due_card_count}` : undefined,
          iconKey: "brain",
        },
        {
          slot: 3,
          label: "错题攻克",
          targetNodeId: "wrong",
          route: `/wrong-book${qs}`,
          colorLight: 0xc93b57,
          colorDark: 0xf4607b,
          accentCss: "#C93B57",
          badgeText: focusedSubject && focusedSubject.wrong_count > 0 ? `${focusedSubject.wrong_count}` : undefined,
          iconKey: "flame",
        },
      ];
    }
    if (focusedSpec.kind === "core") {
      return [
        {
          slot: 0,
          label: "30天冲刺",
          targetNodeId: "core",
          route: "/plan",
          colorLight: 0xa63a2d,
          colorDark: 0xe06d5a,
          accentCss: "#A63A2D",
          iconKey: "target",
        },
        {
          slot: 1,
          label: "500分模考",
          targetNodeId: "mock",
          route: "/mock-exam",
          colorLight: 0xb84933,
          colorDark: 0xf08c75,
          accentCss: "#B84933",
          iconKey: "mock",
        },
        {
          slot: 2,
          label: "微信导入",
          targetNodeId: "share",
          route: "/import-export?tab=wechat",
          colorLight: 0x226655,
          colorDark: 0x5ed6b7,
          accentCss: "#226655",
          iconKey: "wechat",
        },
        {
          slot: 3,
          label: "河北志愿",
          targetNodeId: "core",
          route: "/policy",
          colorLight: 0x8f5a2b,
          colorDark: 0xe4b26b,
          accentCss: "#8F5A2B",
          iconKey: "policy",
        },
      ];
    }
    return [];
  }, [focusedSpec, focusedSubject]);

  const handleNodeInteract = useCallback(
    (nodeId: WorkbenchNodeId, isDoubleClick = false) => {
      const spec = activeNodeById.get(nodeId);
      if (!spec) return;

      if (spec.kind === "core") {
        if (isDoubleClick) {
          toggleBriefing();
          return;
        }
        setFocusedNodeId(focusedNodeId === "core" ? null : "core");
        return;
      }

      if (spec.kind === "module" && spec.route) {
        diveIntoRoute(nodeId, spec.route);
        return;
      }

      if (spec.kind === "subject") {
        const sub = spec.subjectCode ? subjectByCode.get(spec.subjectCode) : undefined;
        if (isDoubleClick) {
          diveIntoRoute(nodeId, sub ? `/practice?subject=${sub.id}` : "/practice");
          return;
        }
        setFocusedNodeId(focusedNodeId === nodeId ? null : nodeId);
      }
    },
    [diveIntoRoute, focusedNodeId, setFocusedNodeId, subjectByCode, toggleBriefing]
  );

  // 缓存标签尺寸（仅在视口或题数变化时测量，杜绝动画循环内每帧触发 720 次 DOM 强制重排）
  useEffect(() => {
    const measure = () => {
      labelElsRef.current.forEach((el, id) => {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w > 0 && h > 0) {
          labelSizesRef.current.set(id, { w, h });
        }
      });
    };
    const raf = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
    };
  }, [isCompactViewport, subjects, dueCount, totalWrong, countdownDays]);

  const liveRef = useRef({
    isDark,
    starMapStyle,
    isHome,
    isKnowledgePage,
    isCompactViewport,
    activeRouteNode,
    focusedNodeId,
    divingNodeId,
    hoveredId,
    autoRotate,
    pulseEvent,
    totalWrong,
    dueCount,
    activeBranches,
    handleNodeInteract,
    diveIntoRoute,
    setFocusedNodeId,
  });
  liveRef.current = {
    isDark,
    starMapStyle,
    isHome,
    isKnowledgePage,
    isCompactViewport,
    activeRouteNode,
    focusedNodeId,
    divingNodeId,
    hoveredId,
    autoRotate,
    pulseEvent,
    totalWrong,
    dueCount,
    activeBranches,
    handleNodeInteract,
    diveIntoRoute,
    setFocusedNodeId,
  };

  // 重置相机信号
  const camResetRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (resetCameraTick > 0) {
      camResetRef.current?.();
      wakeLoopRef.current?.();
    }
  }, [resetCameraTick]);

  // 路由、主题、聚焦或脉冲变化时唤醒 3D 循环（子页落位后将自动休眠零耗电）
  useEffect(() => {
    wakeLoopRef.current?.();
  }, [isHome, isKnowledgePage, isDark, starMapStyle, divingNodeId, focusedNodeId, hoveredId, pulseEvent, totalWrong, dueCount, activeBranches, isCompactViewport]);

  // 离开首页时清理首页聚焦态
  useEffect(() => {
    if (!isHome) {
      setHoveredId(null);
    }
  }, [isHome]);

  // 清理 dive 定时器
  useEffect(() => {
    return () => {
      if (diveTimerRef.current) window.clearTimeout(diveTimerRef.current);
    };
  }, []);

  // 主持久化 Three.js「文物素描 × 考古测绘手稿」真 3D 线图引擎
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const initW = container.clientWidth || window.innerWidth;
    const initH = container.clientHeight || window.innerHeight;
    const initColors = getSketchColors(liveRef.current.isDark);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(initColors.paper, liveRef.current.isDark ? 0.011 : 0.0075);
    scene.fog = fog;

    const initialPortraitFit = computePortraitCameraFit({ width: initW, height: initH }, 22.0, 42);
    const camera = new THREE.PerspectiveCamera(initialPortraitFit.fovDeg, initW / initH, 0.1, 220);
    // Keep the same context attributes, but never let a disabled WebGL
    // context take down the workbench or its subject navigation.
    const canvas = document.createElement("canvas");
    let renderer: THREE.WebGLRenderer;
    try {
      const context = canvas.getContext("webgl2", {
        antialias: true, alpha: true, powerPreference: "high-performance",
      });
      if (!context) {
        setGraphicsUnavailable(true);
        return;
      }
      renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
    } catch {
      setGraphicsUnavailable(true);
      return;
    }
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, initialPortraitFit.maxDpr));
    container.innerHTML = "";
    container.appendChild(renderer.domElement);
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let tide: ReturnType<typeof createCloudTide> | null = null;
    let tideFailed = false;
    const removeTide = () => {
      if (!tide) return;
      tide.dispose();
      tide = null;
      for (const edge of edgeRuntimes) edge.line.visible = true;
    };

    // 1. 底部测绘坐标网格 × 同心经纬圆 × 72 分度刻度（无反光纯墨线）
    const stageGroup = new THREE.Group();
    stageGroup.position.y = -4.65;
    const stageGeos: THREE.BufferGeometry[] = [];
    const stageMats: THREE.Material[] = [];
    const stageDrawTargets: Array<{ geo: THREE.BufferGeometry; total: number }> = [];

    const stageLineMat = new THREE.LineBasicMaterial({
      color: initColors.guide,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const stageDashMat = new THREE.LineDashedMaterial({
      color: initColors.guide,
      dashSize: 0.24,
      gapSize: 0.18,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const stageTickMat = new THREE.LineBasicMaterial({
      color: initColors.inkMuted,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    stageMats.push(stageLineMat, stageDashMat, stageTickMat);

    // 3 层同心测绘轨道圆
    [4.4, 8.8, 13.2].forEach((r, idx) => {
      const g = new THREE.BufferGeometry().setFromPoints(createCirclePoints(r, 128, "xz"));
      const isDashed = idx !== 1;
      const line = new THREE.Line(g, isDashed ? stageDashMat : stageLineMat);
      if (isDashed) line.computeLineDistances();
      stageGeos.push(g);
      stageDrawTargets.push({ geo: g, total: g.attributes.position.count });
      stageGroup.add(line);
    });

    // 外环 72 道精密测绘分度线
    const tickVerts: number[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const isMajor = i % 6 === 0;
      const isMid = i % 3 === 0;
      const rIn = isMajor ? 12.42 : isMid ? 12.68 : 12.92;
      const rOut = 13.2;
      tickVerts.push(Math.cos(a) * rIn, 0, Math.sin(a) * rIn, Math.cos(a) * rOut, 0, Math.sin(a) * rOut);
    }
    const tickGeo = new THREE.BufferGeometry();
    tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(tickVerts, 3));
    stageGeos.push(tickGeo);
    stageDrawTargets.push({ geo: tickGeo, total: tickGeo.attributes.position.count });
    stageGroup.add(new THREE.LineSegments(tickGeo, stageTickMat));

    // 细密建筑测绘十字准星阵列 + 经纬主轴
    const gridVerts: number[] = [];
    const crossSize = 0.14;
    for (let gx = -12; gx <= 12; gx += 4) {
      for (let gz = -12; gz <= 12; gz += 4) {
        if (Math.hypot(gx, gz) > 12.8) continue;
        gridVerts.push(gx - crossSize, 0, gz, gx + crossSize, 0, gz);
        gridVerts.push(gx, 0, gz - crossSize, gx, 0, gz + crossSize);
      }
    }
    // 4 条子午经纬轴线
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI;
      gridVerts.push(Math.cos(a) * -13.6, 0, Math.sin(a) * -13.6, Math.cos(a) * 13.6, 0, Math.sin(a) * 13.6);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute("position", new THREE.Float32BufferAttribute(gridVerts, 3));
    stageGeos.push(gridGeo);
    stageDrawTargets.push({ geo: gridGeo, total: gridGeo.attributes.position.count });
    stageGroup.add(new THREE.LineSegments(gridGeo, stageLineMat));

    scene.add(stageGroup);

    // 2. 构建 16 座「石膏几何体 × 考古线图」节点（含实时 3D 弹簧物理状态，支持与知识图谱一致的节点弹性拖拽）
    interface NodeRuntime {
      spec: WorkbenchNodeSpec;
      homePos: THREE.Vector3;
      basePos: THREE.Vector3;
      vel: THREE.Vector3;
      pinned: boolean;
      sculpture: BuiltCrystalSculpture;
      curScale: number;
      curOpacity: number;
      curHover: number;
      spinSeed: number;
      smoothPushX: number;
      smoothPushY: number;
      lastOrderY: number;
      lastDomX: number;
      lastDomY: number;
      hasDomPos: boolean;
    }

    const nodeRuntimes: NodeRuntime[] = [];
    const runtimeById = new Map<WorkbenchNodeId, NodeRuntime>();
    const hitMeshes: THREE.Object3D[] = [];
    const runtimeByHit = new Map<THREE.Object3D, NodeRuntime>();

    activeNodes.forEach((spec, idx) => {
      const sculpture = buildCrystalSculpture(
        spec.morphology,
        spec.palette,
        liveRef.current.isDark,
        spec.id === "wrong"
      );
      const homePos = new THREE.Vector3(
        spec.position[0] * initialPortraitFit.orbitScaleX,
        spec.position[1] * initialPortraitFit.orbitScaleY,
        spec.position[2] * initialPortraitFit.orbitScaleX
      );
      const basePos = homePos.clone();
      sculpture.root.position.copy(basePos);
      sculpture.root.scale.setScalar(spec.scale);
      sculpture.setDrawProgress(0);
      scene.add(sculpture.root);

      const rt: NodeRuntime = {
        spec,
        homePos,
        basePos,
        vel: new THREE.Vector3(),
        pinned: false,
        sculpture,
        curScale: spec.scale,
        curOpacity: 1,
        curHover: spec.id === "core" ? 0.35 : 0,
        spinSeed: idx * 1.13 + 0.4,
        smoothPushX: 0,
        smoothPushY: 0,
        lastOrderY: idx,
        lastDomX: 0,
        lastDomY: 0,
        hasDomPos: false,
      };
      nodeRuntimes.push(rt);
      runtimeById.set(spec.id, rt);
      hitMeshes.push(sculpture.hitMesh);
      runtimeByHit.set(sculpture.hitMesh, rt);
    });

    // Five reading areas shared by the projected links and auxiliary type.
    // Allocate once. These are visual clearances, never hit or layout boxes.
    const typeWindows = nodeRuntimes.flatMap(({ spec, sculpture }) => {
      if (spec.kind !== "core" && spec.kind !== "subject") return [];
      const [wide, tall] = spec.morphology === "core" ? [1.73, 1.73]
        : spec.morphology === "octa" ? [.97, 1.34]
        : spec.morphology === "dodeca" ? [1.48, 1.06]
        : spec.morphology === "obelisk" ? [.99, 1.35] : [1.19, 1.23];
      return [{ root: sculpture.root, wide, tall, x: 0, y: 0, rx: 0, ry: 0 }];
    });

    // 3. 构建 20 条「工程制图细引线 + 线性指向箭头」（支持节点拖拽时零 GC 实时弯曲跟随）
    const EDGE_SEGMENTS = 40;
    interface EdgeRuntime {
      spec: WorkbenchEdgeSpec;
      fromRt: NodeRuntime;
      toRt: NodeRuntime;
      restLen: number;
      curve: THREE.QuadraticBezierCurve3;
      midPoint: THREE.Vector3;
      line: THREE.Line;
      lineGeo: THREE.BufferGeometry;
      lineTotal: number;
      lineMat: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
      arrowGeo: THREE.BufferGeometry;
      arrowMat: THREE.LineBasicMaterial;
      arrowMesh: THREE.LineSegments;
    }

    const edgeRuntimes: EdgeRuntime[] = [];
    const edgeGeos: THREE.BufferGeometry[] = [];
    const edgeMats: THREE.Material[] = [];

    const edgeDirTmp = new THREE.Vector3();
    const edgeStartTmp = new THREE.Vector3();
    const edgeEndTmp = new THREE.Vector3();
    const edgeCtrlTmp = new THREE.Vector3();
    const edgeTipTmp = new THREE.Vector3();
    const edgeTanTmp = new THREE.Vector3();
    const edgeUpRefTmp = new THREE.Vector3();
    const edgeSideTmp = new THREE.Vector3();
    const edgeTailTmp = new THREE.Vector3();
    const edgeWingLTmp = new THREE.Vector3();
    const edgeWingRTmp = new THREE.Vector3();

    const updateEdgeGeometry = (er: EdgeRuntime) => {
      edgeDirTmp.subVectors(er.toRt.basePos, er.fromRt.basePos);
      const len = edgeDirTmp.length() || 0.001;
      edgeDirTmp.multiplyScalar(1 / len);
      const retreat = Math.min(1.55, len * 0.22);
      edgeStartTmp.copy(er.fromRt.basePos).addScaledVector(edgeDirTmp, retreat);
      edgeEndTmp.copy(er.toRt.basePos).addScaledVector(edgeDirTmp, -retreat);
      edgeCtrlTmp.addVectors(edgeStartTmp, edgeEndTmp).multiplyScalar(0.5);
      edgeCtrlTmp.y += er.spec.primary ? 0.72 : 0.42;

      er.curve.v0.copy(edgeStartTmp);
      er.curve.v1.copy(edgeCtrlTmp);
      er.curve.v2.copy(edgeEndTmp);

      const posAttr = er.lineGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let s = 0; s <= EDGE_SEGMENTS; s++) {
        const u = s / EDGE_SEGMENTS;
        const inv = 1 - u;
        const p0 = inv * inv;
        const p1 = 2 * inv * u;
        const p2 = u * u;
        arr[s * 3] = p0 * edgeStartTmp.x + p1 * edgeCtrlTmp.x + p2 * edgeEndTmp.x;
        arr[s * 3 + 1] = p0 * edgeStartTmp.y + p1 * edgeCtrlTmp.y + p2 * edgeEndTmp.y;
        arr[s * 3 + 2] = p0 * edgeStartTmp.z + p1 * edgeCtrlTmp.z + p2 * edgeEndTmp.z;
      }
      posAttr.needsUpdate = true;
      if (!er.spec.primary) er.line.computeLineDistances();

      er.midPoint.set(
        0.25 * edgeStartTmp.x + 0.5 * edgeCtrlTmp.x + 0.25 * edgeEndTmp.x,
        0.25 * edgeStartTmp.y + 0.5 * edgeCtrlTmp.y + 0.25 * edgeEndTmp.y,
        0.25 * edgeStartTmp.z + 0.5 * edgeCtrlTmp.z + 0.25 * edgeEndTmp.z
      );

      // 末端制图双翼细箭头（在曲线 t = 0.88 处指向目标节点）
      const tTip = 0.88;
      const invTip = 1 - tTip;
      edgeTipTmp.set(
        invTip * invTip * edgeStartTmp.x + 2 * invTip * tTip * edgeCtrlTmp.x + tTip * tTip * edgeEndTmp.x,
        invTip * invTip * edgeStartTmp.y + 2 * invTip * tTip * edgeCtrlTmp.y + tTip * tTip * edgeEndTmp.y,
        invTip * invTip * edgeStartTmp.z + 2 * invTip * tTip * edgeCtrlTmp.z + tTip * tTip * edgeEndTmp.z
      );
      edgeTanTmp
        .set(
          2 * invTip * (edgeCtrlTmp.x - edgeStartTmp.x) + 2 * tTip * (edgeEndTmp.x - edgeCtrlTmp.x),
          2 * invTip * (edgeCtrlTmp.y - edgeStartTmp.y) + 2 * tTip * (edgeEndTmp.y - edgeCtrlTmp.y),
          2 * invTip * (edgeCtrlTmp.z - edgeStartTmp.z) + 2 * tTip * (edgeEndTmp.z - edgeCtrlTmp.z)
        )
        .normalize();
      edgeUpRefTmp.set(Math.abs(edgeTanTmp.y) > 0.9 ? 1 : 0, Math.abs(edgeTanTmp.y) > 0.9 ? 0 : 1, 0);
      edgeSideTmp.crossVectors(edgeTanTmp, edgeUpRefTmp).normalize();
      const arrowLen = er.spec.primary ? 0.28 : 0.22;
      const arrowWidth = er.spec.primary ? 0.11 : 0.085;
      edgeTailTmp.copy(edgeTipTmp).addScaledVector(edgeTanTmp, -arrowLen);
      edgeWingLTmp.copy(edgeTailTmp).addScaledVector(edgeSideTmp, arrowWidth);
      edgeWingRTmp.copy(edgeTailTmp).addScaledVector(edgeSideTmp, -arrowWidth);

      const arrowAttr = er.arrowGeo.getAttribute("position") as THREE.BufferAttribute;
      const aArr = arrowAttr.array as Float32Array;
      aArr[0] = edgeWingLTmp.x;
      aArr[1] = edgeWingLTmp.y;
      aArr[2] = edgeWingLTmp.z;
      aArr[3] = edgeTipTmp.x;
      aArr[4] = edgeTipTmp.y;
      aArr[5] = edgeTipTmp.z;
      aArr[6] = edgeWingRTmp.x;
      aArr[7] = edgeWingRTmp.y;
      aArr[8] = edgeWingRTmp.z;
      aArr[9] = edgeTipTmp.x;
      aArr[10] = edgeTipTmp.y;
      aArr[11] = edgeTipTmp.z;
      arrowAttr.needsUpdate = true;
    };

    activeEdges.forEach((spec) => {
      const fromRt = runtimeById.get(spec.from);
      const toRt = runtimeById.get(spec.to);
      if (!fromRt || !toRt) return;
      const restLen = fromRt.homePos.distanceTo(toRt.homePos);
      const curve = new THREE.QuadraticBezierCurve3(
        fromRt.basePos.clone(),
        fromRt.basePos.clone().add(toRt.basePos).multiplyScalar(0.5),
        toRt.basePos.clone()
      );
      const linePositions = new Float32Array((EDGE_SEGMENTS + 1) * 3);
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));

      const lineMat = spec.primary
        ? new THREE.LineBasicMaterial({
            color: initColors.inkMuted,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          })
        : new THREE.LineDashedMaterial({
            color: initColors.guide,
            dashSize: 0.22,
            gapSize: 0.16,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
          });
      const line = new THREE.Line(lineGeo, lineMat);
      lineGeo.setDrawRange(0, 0);
      scene.add(line);

      const arrowPositions = new Float32Array(4 * 3);
      const arrowGeo = new THREE.BufferGeometry();
      arrowGeo.setAttribute("position", new THREE.BufferAttribute(arrowPositions, 3));
      const arrowMat = new THREE.LineBasicMaterial({
        color: initColors.inkMuted,
        transparent: true,
        opacity: spec.primary ? 0.48 : 0.28,
        depthWrite: false,
      });
      const arrowMesh = new THREE.LineSegments(arrowGeo, arrowMat);
      arrowMesh.visible = false;
      scene.add(arrowMesh);

      const er: EdgeRuntime = {
        spec,
        fromRt,
        toRt,
        restLen,
        curve,
        midPoint: new THREE.Vector3(),
        line,
        lineGeo,
        lineTotal: EDGE_SEGMENTS + 1,
        lineMat,
        arrowGeo,
        arrowMat,
        arrowMesh,
      };
      updateEdgeGeometry(er);

      edgeGeos.push(lineGeo, arrowGeo);
      edgeMats.push(lineMat, arrowMat);
      edgeRuntimes.push(er);
    });

    // 3.5 真 3D 径向分支扩散系统（点击学科晶簇或主核，4 颗立体卫星晶簇沿 3D 空间弹簧扩散展开）
    interface Branch3DSlot {
      slot: number;
      dirVec: THREE.Vector3;
      satGroup: THREE.Group;
      satMesh: THREE.Mesh;
      satMat: THREE.MeshBasicMaterial;
      satEdgeMat: THREE.LineBasicMaterial;
      satRingMat: THREE.LineBasicMaterial;
      satLines: THREE.Line[];
      codeSat: ReturnType<typeof makeCodeFace>;
      codePulse: ReturnType<typeof makeCodeFace>;
      codeStrokes: ReturnType<typeof makeCodeStrokes>;
      hitMesh: THREE.Mesh;
      arcGeo: THREE.BufferGeometry;
      arcMat: THREE.LineBasicMaterial;
      arcLine: THREE.Line;
      pulseMesh: THREE.Mesh;
      pulseMat: THREE.MeshBasicMaterial;
      worldPos: THREE.Vector3;
    }

    const branchRootGroup = new THREE.Group();
    branchRootGroup.visible = false;
    scene.add(branchRootGroup);

    const branchGeos: THREE.BufferGeometry[] = [];
    const branchMats: THREE.Material[] = [];
    const branchHitMeshes: THREE.Object3D[] = [];
    const branchSlotByHit = new Map<THREE.Object3D, number>();
    const branchSlots: Branch3DSlot[] = [];
    const sharedSatGeo = new THREE.OctahedronGeometry(0.42, 0);
    const sharedSatEdgeGeo = new THREE.EdgesGeometry(sharedSatGeo, 12);
    const sharedSatRingGeo = new THREE.BufferGeometry().setFromPoints(createCirclePoints(0.64, 40, "xy"));
    const sharedSatHitGeo = new THREE.SphereGeometry(0.92, 8, 8);
    const sharedPulseGeo = new THREE.OctahedronGeometry(0.095, 0);
    branchGeos.push(sharedSatGeo, sharedSatEdgeGeo, sharedSatRingGeo, sharedSatHitGeo, sharedPulseGeo);

    const ARC_SEGMENTS = 24;
    BRANCH_3D_VECTORS.forEach((vec, slot) => {
      const satGroup = new THREE.Group();
      const satMat = new THREE.MeshBasicMaterial({
        color: initColors.paper,
        polygonOffset: true,
        polygonOffsetFactor: 2.0,
        polygonOffsetUnits: 2.0,
        side: THREE.FrontSide,
      });
      const satMesh = new THREE.Mesh(sharedSatGeo, satMat);
      satMesh.renderOrder = 1;
      satGroup.add(satMesh);

      const satEdgeMat = new THREE.LineBasicMaterial({
        color: initColors.ink,
        transparent: true,
        opacity: 0.9,
      });
      const satEdges = new THREE.LineSegments(sharedSatEdgeGeo, satEdgeMat);
      satEdges.renderOrder = 3;
      satMesh.add(satEdges);

      const satRingMat = new THREE.LineBasicMaterial({
        color: initColors.cinnabar,
        transparent: true,
        opacity: 0.55,
      });
      const satRing = new THREE.Line(sharedSatRingGeo, satRingMat);
      satRing.rotation.x = Math.PI / 2.6;
      satGroup.add(satRing);

      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitMesh = new THREE.Mesh(sharedSatHitGeo, hitMat);
      satGroup.add(hitMesh);

      branchRootGroup.add(satGroup);
      branchHitMeshes.push(hitMesh);
      branchSlotByHit.set(hitMesh, slot);

      const arcPositions = new Float32Array((ARC_SEGMENTS + 1) * 3);
      const arcGeo = new THREE.BufferGeometry();
      arcGeo.setAttribute("position", new THREE.BufferAttribute(arcPositions, 3));
      const arcMat = new THREE.LineBasicMaterial({
        color: initColors.cinnabar,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const arcLine = new THREE.Line(arcGeo, arcMat);
      branchRootGroup.add(arcLine);

      const pulseMat = new THREE.MeshBasicMaterial({
        color: initColors.cinnabar,
        transparent: true,
        opacity: 0.95,
      });
      const pulseMesh = new THREE.Mesh(sharedPulseGeo, pulseMat);
      branchRootGroup.add(pulseMesh);

      branchGeos.push(arcGeo);
      branchMats.push(satMat, satEdgeMat, satRingMat, hitMat, arcMat, pulseMat);
      branchSlots.push({
        slot,
        dirVec: new THREE.Vector3(...vec),
        satGroup,
        satMesh,
        satMat,
        satEdgeMat,
        satRingMat,
        satLines: [satEdges, satRing],
        codeSat: null,
        codePulse: null,
        codeStrokes: null,
        hitMesh,
        arcGeo,
        arcMat,
        arcLine,
        pulseMesh,
        pulseMat,
        worldPos: new THREE.Vector3(),
      });
    });

    let branchExpand = 0;
    let branchAnchorId: WorkbenchNodeId | null = null;
    const branchOriginTmp = new THREE.Vector3();
    const branchCtrlTmp = new THREE.Vector3();
    const branchPtTmp = new THREE.Vector3();
    const subpageOffsetTmp = new THREE.Vector3(0, -0.35, 0);

    // 4. 轨道相机与视口自适应焦距控制（兼顾竖屏手机通透视野与桌面宽屏）
    const getAdaptiveRadius = (w: number, h: number) => {
      const fit = computePortraitCameraFit({ width: w, height: h }, 22.0, 42);
      if (fit.isPortrait) {
        return Math.min(44.0, Math.max(28.0, fit.cameraZ));
      }
      const aspect = Math.max(0.45, w / Math.max(1, h));
      const base = 22.0;
      const factor = aspect < 1.56 ? 1.56 / aspect : 1;
      return Math.min(34.5, Math.max(21.5, base * Math.pow(factor, 0.72)));
    };
    const getAdaptiveTargetY = (w: number, h: number) =>
      w / Math.max(1, h) < 0.78 ? -0.65 : 0.25;
    const defaultTarget = new THREE.Vector3(0, getAdaptiveTargetY(initW, initH), 0);
    const defaultTheta = 0.03;
    const defaultPhi = 1.27;
    let defaultRadius = getAdaptiveRadius(initW, initH);

    const camState = {
      target: defaultTarget.clone(),
      goalTarget: defaultTarget.clone(),
      theta: defaultTheta,
      goalTheta: defaultTheta,
      phi: defaultPhi,
      goalPhi: defaultPhi,
      radius: defaultRadius,
      goalRadius: defaultRadius,
    };

    camResetRef.current = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      defaultRadius = getAdaptiveRadius(w, h);
      defaultTarget.set(0, getAdaptiveTargetY(w, h), 0);
      camState.goalTarget.copy(defaultTarget);
      camState.goalTheta = defaultTheta;
      camState.goalPhi = defaultPhi;
      camState.goalRadius = defaultRadius;
    };

    // 指针交互（与 3D 知识图谱完全一致：左键拖节点 3D 弹性牵引 + 拖空白 360° 自由旋转 + 右键/中键/Shift+左键/双指平移 + 滚轮/捏合缩放 + 点击拾取 + 双击空白复位）
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const activePointers = new Map<number, { x: number; y: number }>();
    let draggingOrbit = false;
    let draggingPan = false;
    let draggedNode: NodeRuntime | null = null;
    const dragPlane = new THREE.Plane();
    const dragIntersect = new THREE.Vector3();
    const camDirTmp = new THREE.Vector3();
    let simAlpha = 0;
    const physDiffTmp = new THREE.Vector3();

    const stepNodePhysics = () => {
      if (simAlpha < 0.0015 && !draggedNode) return;
      const activeAlpha = Math.max(simAlpha, draggedNode ? 0.52 : 0);
      const anchorK = draggedNode ? 0.012 : 0.028;

      // 1. 柔和锚点归位弹簧 + 节点间防穿模轻排斥
      for (let i = 0; i < nodeRuntimes.length; i++) {
        const a = nodeRuntimes[i];
        if (!a.pinned) {
          a.vel.x += (a.homePos.x - a.basePos.x) * anchorK * activeAlpha;
          a.vel.y += (a.homePos.y - a.basePos.y) * anchorK * activeAlpha;
          a.vel.z += (a.homePos.z - a.basePos.z) * anchorK * activeAlpha;
        }
        for (let j = i + 1; j < nodeRuntimes.length; j++) {
          const b = nodeRuntimes[j];
          physDiffTmp.subVectors(a.basePos, b.basePos);
          const distSq = physDiffTmp.lengthSq();
          if (distSq > 0.0001 && distSq < 6.76) {
            const dist = Math.sqrt(distSq);
            const push = ((2.6 - dist) * 0.065 * activeAlpha) / dist;
            physDiffTmp.multiplyScalar(push);
            if (!a.pinned) a.vel.add(physDiffTmp);
            if (!b.pinned) b.vel.sub(physDiffTmp);
          }
        }
      }

      // 2. 连线弹簧牵引（拖一个节点时，相邻节点和整片星团弹性跟随）
      for (const er of edgeRuntimes) {
        const a = er.fromRt;
        const b = er.toRt;
        physDiffTmp.subVectors(b.basePos, a.basePos);
        const dist = physDiffTmp.length() || 0.001;
        const stiffness = er.spec.primary ? 0.056 : 0.036;
        const pull = (dist - er.restLen) * stiffness * activeAlpha;
        physDiffTmp.multiplyScalar(pull / dist);
        if (!a.pinned) a.vel.add(physDiffTmp);
        if (!b.pinned) b.vel.sub(physDiffTmp);
      }

      // 3. 速度阻尼积分
      let maxDisplacement = 0;
      for (const rt of nodeRuntimes) {
        if (rt.pinned) {
          rt.vel.set(0, 0, 0);
          continue;
        }
        rt.vel.multiplyScalar(0.84);
        const speed = rt.vel.length();
        if (speed > 0.65) rt.vel.multiplyScalar(0.65 / speed);
        rt.basePos.add(rt.vel);
        const dHome = rt.basePos.distanceToSquared(rt.homePos);
        if (dHome > maxDisplacement) maxDisplacement = dHome;
      }

      // 4. 实时刷新所有连线曲线与双翼箭头
      for (const er of edgeRuntimes) {
        updateEdgeGeometry(er);
      }

      if (!draggedNode) {
        simAlpha = maxDisplacement > 0.0004 ? Math.max(simAlpha * 0.985, 0.18) : simAlpha * 0.94;
        if (simAlpha < 0.0015 && maxDisplacement <= 0.0004) {
          for (const rt of nodeRuntimes) {
            rt.basePos.copy(rt.homePos);
            rt.vel.set(0, 0, 0);
          }
          for (const er of edgeRuntimes) {
            updateEdgeGeometry(er);
          }
          simAlpha = 0;
        }
      }
    };

    let panButton = -1;
    let pinching = false;
    let lastPinchDist = 0;
    let lastPinchMid = { x: 0, y: 0 };
    let pointerDownPos = { x: 0, y: 0 };
    let lastPointer = { x: 0, y: 0 };
    let movedDist = 0;
    let velTheta = 0;
    let velPhi = 0;
    let lastClickNode: WorkbenchNodeId | null = null;
    let lastClickTs = 0;
    let lastEmptyTapTs = 0;
    const panRightTmp = new THREE.Vector3();
    const panUpTmp = new THREE.Vector3();

    const applyPanDelta = (dx: number, dy: number) => {
      const scale = camState.goalRadius * 0.0018;
      camera.matrixWorld.extractBasis(panRightTmp, panUpTmp, new THREE.Vector3());
      camState.goalTarget.addScaledVector(panRightTmp, -dx * scale);
      camState.goalTarget.addScaledVector(panUpTmp, dy * scale);
      camState.goalTarget.x = Math.max(-18, Math.min(18, camState.goalTarget.x));
      camState.goalTarget.y = Math.max(-12, Math.min(12, camState.goalTarget.y));
      camState.goalTarget.z = Math.max(-18, Math.min(18, camState.goalTarget.z));
    };

    const getPinchDistance = () => {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const getPinchMidpoint = () => {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return { x: 0, y: 0 };
      return { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
    };

    const pickBranchSlot = (clientX: number, clientY: number): number | null => {
      if (!branchRootGroup.visible || branchExpand < 0.25) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(branchHitMeshes, false);
      if (hits.length === 0) return null;
      const slot = branchSlotByHit.get(hits[0].object);
      return slot !== undefined ? slot : null;
    };

    const pickNode = (clientX: number, clientY: number): NodeRuntime | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length === 0) return null;
      return runtimeByHit.get(hits[0].object) ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!liveRef.current.isHome || liveRef.current.divingNodeId) return;
      wakeLoopRef.current?.();
      if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
        draggingPan = true;
        draggingOrbit = false;
        draggedNode = null;
        panButton = e.button;
        movedDist = 0;
        velTheta = 0;
        velPhi = 0;
        pointerDownPos = { x: e.clientX, y: e.clientY };
        lastPointer = { x: e.clientX, y: e.clientY };
        renderer.domElement.style.cursor = "move";
        return;
      }
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size >= 2) {
        pinching = true;
        draggingOrbit = false;
        draggingPan = false;
        if (draggedNode) {
          draggedNode.pinned = false;
          draggedNode = null;
        }
        lastPinchDist = getPinchDistance();
        lastPinchMid = getPinchMidpoint();
        movedDist = 999;
        velTheta = 0;
        velPhi = 0;
        return;
      }

      // 与 3D 知识图谱一致：左键点中节点即进入 3D 弹性节点拖拽（未拖动则松手按正常点击处理）
      if (pickBranchSlot(e.clientX, e.clientY) === null) {
        const picked = pickNode(e.clientX, e.clientY);
        if (picked && picked.curOpacity > 0.12) {
          draggedNode = picked;
          picked.pinned = true;
          draggingOrbit = false;
          draggingPan = false;
          pinching = false;
          movedDist = 0;
          velTheta = 0;
          velPhi = 0;
          pointerDownPos = { x: e.clientX, y: e.clientY };
          lastPointer = { x: e.clientX, y: e.clientY };
          camera.getWorldDirection(camDirTmp);
          dragPlane.setFromNormalAndCoplanarPoint(camDirTmp.negate(), picked.basePos);
          renderer.domElement.style.cursor = "grabbing";
          return;
        }
      }

      draggingOrbit = true;
      draggingPan = false;
      draggedNode = null;
      pinching = false;
      movedDist = 0;
      velTheta = 0;
      velPhi = 0;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      lastPointer = { x: e.clientX, y: e.clientY };
      renderer.domElement.style.cursor = "grabbing";
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!liveRef.current.isHome) return;
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (pinching && activePointers.size >= 2) {
        const nextDist = getPinchDistance();
        const nextMid = getPinchMidpoint();
        if (lastPinchDist > 0 && nextDist > 0) {
          const delta = lastPinchDist - nextDist;
          camState.goalRadius = Math.max(7.5, Math.min(46, camState.goalRadius + delta * 0.055));
        }
        applyPanDelta(nextMid.x - lastPinchMid.x, nextMid.y - lastPinchMid.y);
        lastPinchDist = nextDist;
        lastPinchMid = nextMid;
        return;
      }
      if (draggedNode) {
        const dx = e.clientX - lastPointer.x;
        const dy = e.clientY - lastPointer.y;
        lastPointer = { x: e.clientX, y: e.clientY };
        movedDist += Math.hypot(dx, dy);
        if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) {
          const rect = renderer.domElement.getBoundingClientRect();
          pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, camera);
          if (raycaster.ray.intersectPlane(dragPlane, dragIntersect)) {
            draggedNode.basePos.lerp(dragIntersect, 0.55);
            simAlpha = Math.max(simAlpha, 0.52);
          }
        }
        return;
      }
      if (draggingPan) {
        const dx = e.clientX - lastPointer.x;
        const dy = e.clientY - lastPointer.y;
        lastPointer = { x: e.clientX, y: e.clientY };
        movedDist += Math.hypot(dx, dy);
        applyPanDelta(dx, dy);
        return;
      }
      if (draggingOrbit) {
        const dx = e.clientX - lastPointer.x;
        const dy = e.clientY - lastPointer.y;
        lastPointer = { x: e.clientX, y: e.clientY };
        movedDist += Math.hypot(dx, dy);
        const dTheta = -dx * 0.0062;
        const dPhi = -dy * 0.0054;
        camState.goalTheta += dTheta;
        camState.goalPhi = Math.max(0.16, Math.min(Math.PI - 0.16, camState.goalPhi + dPhi));
        velTheta = velTheta * 0.45 + dTheta * 0.55;
        velPhi = velPhi * 0.45 + dPhi * 0.55;
        return;
      }
      if (e.pointerType === "touch") return;
      if (labelHoveredRef.current) {
        renderer.domElement.style.cursor = "pointer";
        return;
      }
      if (pickBranchSlot(e.clientX, e.clientY) !== null) {
        renderer.domElement.style.cursor = "pointer";
        return;
      }
      const picked = pickNode(e.clientX, e.clientY);
      const nextId = picked ? picked.spec.id : null;
      if (nextId !== liveRef.current.hoveredId) {
        setHoveredId(nextId);
      }
      renderer.domElement.style.cursor = nextId ? "pointer" : "grab";
    };

    const onPointerUp = (e: PointerEvent) => {
      if (draggedNode || draggingPan || draggingOrbit || pinching) wakeLoopRef.current?.();
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) {
        pinching = false;
        lastPinchDist = 0;
      }
      if (draggedNode) {
        const released = draggedNode;
        released.pinned = false;
        draggedNode = null;
        renderer.domElement.style.cursor = "grab";
        const totalMove = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        if (totalMove < 6 && movedDist < 8) {
          const now = performance.now();
          const isDbl = lastClickNode === released.spec.id && now - lastClickTs < 380;
          lastClickNode = released.spec.id;
          lastClickTs = now;
          liveRef.current.handleNodeInteract(released.spec.id, isDbl);
        } else {
          simAlpha = Math.max(simAlpha, 0.42);
        }
        return;
      }
      if (draggingPan) {
        const wasRightClick = panButton === 2;
        draggingPan = false;
        panButton = -1;
        renderer.domElement.style.cursor = "grab";
        if (wasRightClick && movedDist < 6) {
          camResetRef.current?.();
          velTheta = 0;
          velPhi = 0;
        }
        return;
      }
      if (!draggingOrbit) return;
      draggingOrbit = false;
      renderer.domElement.style.cursor = "grab";
      if (!liveRef.current.isHome || liveRef.current.divingNodeId) return;
      const totalMove = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (totalMove < 8 && movedDist < 10) {
        velTheta = 0;
        velPhi = 0;
        const branchSlot = pickBranchSlot(e.clientX, e.clientY);
        if (branchSlot !== null) {
          const action = liveRef.current.activeBranches[branchSlot];
          if (action) {
            liveRef.current.diveIntoRoute(action.targetNodeId, action.route);
            return;
          }
        }
        const picked = pickNode(e.clientX, e.clientY);
        if (picked) {
          const now = performance.now();
          const isDbl = lastClickNode === picked.spec.id && now - lastClickTs < 380;
          lastClickNode = picked.spec.id;
          lastClickTs = now;
          liveRef.current.handleNodeInteract(picked.spec.id, isDbl);
        } else {
          const now = performance.now();
          if (now - lastEmptyTapTs < 360) {
            camResetRef.current?.();
            liveRef.current.setFocusedNodeId(null);
            lastEmptyTapTs = 0;
          } else {
            lastEmptyTapTs = now;
            liveRef.current.setFocusedNodeId(null);
          }
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (liveRef.current.isHome) {
        e.preventDefault();
      }
    };

    const onKeyOrbit = (e: KeyboardEvent) => {
      if (!liveRef.current.isHome || liveRef.current.divingNodeId) return;
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key.startsWith("Arrow")) wakeLoopRef.current?.();
      if (e.key === "ArrowLeft") {
        camState.goalTheta -= 0.18;
      } else if (e.key === "ArrowRight") {
        camState.goalTheta += 0.18;
      } else if (e.key === "ArrowUp") {
        camState.goalPhi = Math.max(0.16, camState.goalPhi - 0.12);
      } else if (e.key === "ArrowDown") {
        camState.goalPhi = Math.min(Math.PI - 0.16, camState.goalPhi + 0.12);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!liveRef.current.isHome || liveRef.current.divingNodeId) return;
      e.preventDefault();
      wakeLoopRef.current?.();
      camState.goalRadius = Math.max(7.5, Math.min(46, camState.goalRadius + e.deltaY * 0.014));
    };

    const domEl = renderer.domElement;
    domEl.style.width = "100%";
    domEl.style.height = "100%";
    domEl.style.display = "block";
    domEl.style.touchAction = "none";
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setGraphicsUnavailable(true);
    };
    domEl.addEventListener("webglcontextlost", onContextLost);
    domEl.addEventListener("contextmenu", onContextMenu);
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyOrbit);
    domEl.addEventListener("wheel", onWheel, { passive: false });

    const onResize = () => {
      const w = Math.max(container.clientWidth, window.innerWidth);
      const h = Math.max(container.clientHeight, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      defaultRadius = getAdaptiveRadius(w, h);
      if (liveRef.current.isHome && !liveRef.current.focusedNodeId && !liveRef.current.divingNodeId) {
        camState.goalRadius = defaultRadius;
      }
      wakeLoopRef.current?.();
    };
    window.addEventListener("resize", onResize);
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    // 动画主循环：含 2.1 秒执笔落墨开场动画 + 静谧微旋 + 子页自动休眠零 GPU 占用
    const initiallyStill = motionQuery.matches || liveRef.current.starMapStyle === "still";
    let lastDark = liveRef.current.isDark;
    let lastFocusKey = "";
    let lastPulseTs = 0;
    let pulseEnergy = 0;
    let introDone = initiallyStill;
    let rafId = 0;
    let subpageSettleFrames = 0;
    let disposed = false;
    const clock = new THREE.Clock();
    const projVec = new THREE.Vector3();

    let settleUntil = 0;
    const wakeLoop = () => {
      if (disposed || document.hidden) return;
      subpageSettleFrames = 0;
      settleUntil = performance.now() + 1450;
      if (!rafId) {
        clock.getDelta();
        rafId = requestAnimationFrame(animate);
      }
    };
    wakeLoopRef.current = wakeLoop;
    motionQuery.addEventListener?.("change", wakeLoop);

    // The desktop task panel can be collapsed or dragged. Its measured
    // rectangle is only a label obstacle, never part of the 3-D hit map.
    let dock: HTMLElement | null = null;
    let dockRect: DOMRect | null = null;
    let controls: HTMLElement | null = null;
    let controlsTop = Infinity;
    let nextDockRead = 0;
    const refreshDock = () => {
      nextDockRead = 0;
      wakeLoop();
    };
    window.addEventListener("zsb-dock-placement", refreshDock);
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        wakeLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    if (initiallyStill) {
      nodeRuntimes.forEach((rt) => rt.sculpture.setDrawProgress(1));
      stageDrawTargets.forEach((st) => st.geo.setDrawRange(0, st.total));
      edgeRuntimes.forEach((er) => {
        er.lineGeo.setDrawRange(0, er.lineTotal);
        er.arrowMesh.visible = true;
      });
    }

    const easeOutCubic = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

    const animate = () => {
      rafId = 0;
      if (disposed || document.hidden) return;
      const live = liveRef.current;

      // 在 /knowledge 页时彻底休眠，把 100% WebGL 算力让给 KnowledgeGraph3D
      const showTide = live.starMapStyle !== "original" && live.isHome && !live.divingNodeId;
      if (!showTide) removeTide();
      const prefersReducedMotion = motionQuery.matches || live.starMapStyle === "still";
      const codePhase = prefersReducedMotion ? 0 : (performance.now() / 64000) % 1;
      for (const rt of nodeRuntimes) rt.sculpture.setCodeSurface(showTide, codePhase);
      if (!showTide) {
        for (const bs of branchSlots) {
          bs.codeStrokes?.show(false);
          bs.satMesh.material = bs.satMat;
          bs.pulseMesh.material = bs.pulseMat;
        }
      }
      if (live.isKnowledgePage) return;

      // 进入常规子页落位 16 帧后休眠，保留清晰静态底影，零后台 GPU 消耗
      const shouldSleepAfterFrame = !live.isHome && !live.divingNodeId && subpageSettleFrames >= 16;
      // In still/reduced mode let the springs and navigation finish, then
      // stop submitting even unchanged frames. Input and React updates wake it.
      const stillSettled = prefersReducedMotion && live.isHome && introDone && !live.divingNodeId &&
        !draggingOrbit && !draggingPan && !draggedNode && !pinching && simAlpha <= .002 &&
        Math.abs(velTheta) <= .00025 && Math.abs(velPhi) <= .00025 &&
        Math.abs(camState.goalTheta - camState.theta) < .0001 &&
        Math.abs(camState.goalPhi - camState.phi) < .0001 &&
        Math.abs(camState.goalRadius - camState.radius) < .001 &&
        camState.target.distanceToSquared(camState.goalTarget) < .000001 &&
        performance.now() > settleUntil;
      if (!shouldSleepAfterFrame && !stillSettled) {
        rafId = requestAnimationFrame(animate);
      }
      if (!live.isHome && !live.divingNodeId) {
        subpageSettleFrames += 1;
      } else {
        subpageSettleFrames = 0;
      }

      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const colors = getSketchColors(live.isDark);

      // 首次加载「落笔」开场描线动画（约 2.1 秒：主核 -> 四科 -> 七模块 -> 坐标网与引线）
      if (!introDone) {
        for (const rt of nodeRuntimes) {
          const p = easeOutCubic((t - rt.spec.drawDelay) / 0.95);
          rt.sculpture.setDrawProgress(p);
        }
        const stageP = easeOutCubic((t - 0.15) / 1.45);
        for (const st of stageDrawTargets) {
          const cnt = Math.round(st.total * stageP);
          st.geo.setDrawRange(0, cnt - (cnt % 2));
        }
        const edgeP = easeOutCubic((t - 0.85) / 1.15);
        for (const er of edgeRuntimes) {
          er.lineGeo.setDrawRange(0, Math.round(er.lineTotal * edgeP));
          er.arrowMesh.visible = edgeP > 0.86;
        }
        if (t >= 2.2) {
          introDone = true;
          nodeRuntimes.forEach((rt) => rt.sculpture.setDrawProgress(1));
          stageDrawTargets.forEach((st) => st.geo.setDrawRange(0, st.total));
          edgeRuntimes.forEach((er) => {
            er.lineGeo.setDrawRange(0, er.lineTotal);
            er.arrowMesh.visible = true;
          });
        }
      }

      // 明暗主题即时同步（宣纸褐墨 <-> 青黑粉白银）
      if (live.isDark !== lastDark) {
        lastDark = live.isDark;
        fog.color.setHex(colors.paper);
        fog.density = live.isDark ? 0.011 : 0.0075;
        for (const rt of nodeRuntimes) {
          rt.sculpture.setTheme(live.isDark);
        }
        stageLineMat.color.setHex(colors.guide);
        stageDashMat.color.setHex(colors.guide);
        stageTickMat.color.setHex(colors.inkMuted);
        for (const er of edgeRuntimes) {
          er.lineMat.color.setHex(er.spec.primary ? colors.inkMuted : colors.guide);
          er.arrowMat.color.setHex(colors.inkMuted);
        }
        for (const bs of branchSlots) {
          bs.satMat.color.setHex(colors.paper);
          bs.satEdgeMat.color.setHex(colors.ink);
        }
      }

      // 捕获子页事件微弱响应
      if (live.pulseEvent && live.pulseEvent.ts !== lastPulseTs) {
        lastPulseTs = live.pulseEvent.ts;
        pulseEnergy = 1.0;
      }
      if (pulseEnergy > 0.001) {
        pulseEnergy = Math.max(0, pulseEnergy - dt * 1.6);
      }

      // 相机目标状态编排
      const focusKey = `${live.isHome ? "H" : "S"}:${live.divingNodeId ?? ""}:${live.focusedNodeId ?? ""}:${live.activeRouteNode ?? ""}`;
      if (focusKey !== lastFocusKey) {
        lastFocusKey = focusKey;
        if (live.divingNodeId) {
          const targetRt = runtimeById.get(live.divingNodeId);
          if (targetRt) {
            camState.goalTarget.copy(targetRt.basePos);
            camState.goalRadius = 3.2;
            camState.goalPhi = 1.32;
          }
        } else if (!live.isHome && live.activeRouteNode) {
          const targetRt = runtimeById.get(live.activeRouteNode);
          if (targetRt) {
            camState.goalTarget.copy(targetRt.basePos).add(subpageOffsetTmp);
            camState.goalRadius = 6.6;
            camState.goalPhi = 1.36;
          }
        } else if (live.isHome && live.focusedNodeId) {
          const targetRt = runtimeById.get(live.focusedNodeId);
          if (targetRt) {
            camState.goalTarget.copy(targetRt.basePos);
            camState.goalRadius = live.isCompactViewport ? 14.8 : targetRt.spec.kind === "core" ? 13.8 : 11.4;
            camState.goalPhi = 1.24;
          }
        } else if (live.isHome) {
          camState.goalTarget.copy(defaultTarget);
          camState.goalRadius = defaultRadius;
          camState.goalPhi = defaultPhi;
        }
      }

      // 3D 节点实时弹性拖拽弹簧仿真
      if (live.isHome && !live.divingNodeId) {
        stepNodePhysics();
      }

      // 自由 360° 甩动惯性阻尼 + 永不回弹的缓慢巡航微旋
      if (!draggingOrbit && !draggingPan && !draggedNode && !pinching && !live.divingNodeId) {
        if (Math.abs(velTheta) > 0.00025 || Math.abs(velPhi) > 0.00025) {
          camState.goalTheta += velTheta;
          camState.goalPhi = Math.max(0.16, Math.min(Math.PI - 0.16, camState.goalPhi + velPhi));
          const damp = Math.exp(-dt * 4.8);
          velTheta *= damp;
          velPhi *= damp;
        } else if (!prefersReducedMotion) {
          if (live.isHome && live.autoRotate) {
            camState.goalTheta += dt * (live.focusedNodeId ? .042 : .055);
          } else if (!live.isHome) {
            camState.goalTheta += dt * 0.025;
          }
        }
      }

      // 阻尼平滑插值相机
      const lerpAmt = live.divingNodeId ? Math.min(1, dt * 8.5) : draggingOrbit ? Math.min(1, dt * 14.0) : Math.min(1, dt * 6.2);
      camState.target.lerp(camState.goalTarget, lerpAmt);
      camState.theta += (camState.goalTheta - camState.theta) * lerpAmt;
      camState.phi += (camState.goalPhi - camState.phi) * lerpAmt;
      camState.radius += (camState.goalRadius - camState.radius) * lerpAmt;

      const sinPhi = Math.sin(camState.phi);
      camera.position.set(
        camState.target.x + camState.radius * sinPhi * Math.sin(camState.theta),
        camState.target.y + camState.radius * Math.cos(camState.phi),
        camState.target.z + camState.radius * sinPhi * Math.cos(camState.theta)
      );
      camera.lookAt(camState.target);
      // 投影前强制同步相机世界矩阵，彻底消除 2D 文字相对 3D 晶雕晚一帧的漂移与颤动
      camera.updateMatrixWorld();

      const spotlightId = live.isHome
        ? live.divingNodeId ?? live.hoveredId ?? live.focusedNodeId
        : live.activeRouteNode;
      const spotlightNeighbors = spotlightId ? activeAdjacency.get(spotlightId) : null;

      const width = renderer.domElement.clientWidth || window.innerWidth;
      const height = renderer.domElement.clientHeight || window.innerHeight;

      // 更新 12 座石膏几何体极慢静谧自转与悬停测绘线描线生长
      for (const rt of nodeRuntimes) {
        const isSelf = spotlightId === rt.spec.id;
        const isNeighbor = Boolean(spotlightNeighbors?.has(rt.spec.id));
        const isDivingTarget = live.divingNodeId === rt.spec.id;

        // 极轻微悬浮呼吸（古朴稳重）
        const bobY = prefersReducedMotion ? 0 : Math.sin(t * 0.8 + rt.spinSeed) * 0.075;
        rt.sculpture.root.position.set(rt.basePos.x, rt.basePos.y + bobY, rt.basePos.z);

        // 极慢自转（悬停略微加快以便审视背面虚棱逻辑）
        if (!prefersReducedMotion) {
          const spinBoost = isSelf && pulseEnergy > 0 ? 1 + pulseEnergy * 2.4 : 1;
          rt.sculpture.crystalPivot.rotation.y += dt * (isSelf ? 0.24 : 0.095) * spinBoost;
          rt.sculpture.coreGroup.rotation.y -= dt * 0.16 * spinBoost;
          if (rt.sculpture.accentRing) {
            rt.sculpture.accentRing.rotation.z += dt * 0.09 * spinBoost;
          }
        }

        // 测绘尺寸标线正对相机平面，始终清晰可读
        rt.sculpture.draftingGroup.lookAt(camera.position.x, rt.sculpture.root.position.y, camera.position.z);

        const targetScale =
          rt.spec.scale *
          (isDivingTarget ? 1.35 : isSelf ? 1.08 + pulseEnergy * 0.08 : isNeighbor ? 1.02 : spotlightId ? 0.94 : 1);
        const targetOpacity = !live.isHome
          ? isSelf
            ? 0.82
            : 0.18
          : spotlightId
          ? isSelf
            ? 1
            : isNeighbor
            ? 0.78
            : 0.24
          : 1;
        const targetHover = isSelf ? 1 : rt.spec.id === "core" && !spotlightId ? 0.35 : 0;

        rt.curScale += (targetScale - rt.curScale) * Math.min(1, dt * 7);
        rt.curOpacity += (targetOpacity - rt.curOpacity) * Math.min(1, dt * 7);
        rt.curHover += (targetHover - rt.curHover) * Math.min(1, dt * 6.5);

        rt.sculpture.root.scale.setScalar(rt.curScale);
        rt.sculpture.setHoverProgress(rt.curHover);
      }

      if (showTide) {
        for (const face of typeWindows) {
          projVec.copy(face.root.position).applyMatrix4(camera.matrixWorldInverse);
          const unit = projVec.z < -.1
            ? -.5 * height * camera.projectionMatrix.elements[5] * face.root.scale.x / projVec.z : 0;
          projVec.applyMatrix4(camera.projectionMatrix);
          face.x = (projVec.x + 1) * width * .5;
          face.y = (1 - projVec.y) * height * .5;
          face.rx = face.wide * unit;
          face.ry = face.tall * unit;
        }
      }
      for (const rt of nodeRuntimes) {
        const isSelf = spotlightId === rt.spec.id;
        const isAlert =
          (rt.spec.id === "wrong" && live.totalWrong > 0) ||
          (rt.spec.id === "flashcards" && live.dueCount > 0);
        let alpha = rt.curOpacity;
        if (showTide && !isSelf && rt.spec.kind === "module") {
          // A distant cluster crossing the dial must not cover its graduations.
          // Keep the module label and pick sphere active at full strength.
          projVec.copy(rt.sculpture.root.position).project(camera);
          const x = (projVec.x + 1) * width * .5, y = (1 - projVec.y) * height * .5;
          let clearance = 1;
          for (const face of typeWindows) {
            if (!face.rx) continue;
            const dx = (x - face.x) / face.rx, dy = (y - face.y) / face.ry;
            clearance = Math.min(clearance, THREE.MathUtils.smoothstep(dx*dx + dy*dy, .46, 1.78));
          }
          alpha *= .13 + .87 * clearance;
        }
        rt.sculpture.setVisualState(alpha, isSelf, isAlert);
      }

      // 投影 12 个节点图纸标签 + 有状态阻尼 2D 防重叠（消除旋转时瞬时换位与字形重绘颤动）
      interface ProjectedLabel {
        rt: NodeRuntime;
        el: HTMLButtonElement;
        rawX: number;
        rawY: number;
        x: number;
        y: number;
        w: number;
        h: number;
        padX: number;
        maxY: number;
        depth: number;
        opacity: number;
        isHot: boolean;
      }
      const projectedLabels: ProjectedLabel[] = [];
      const compact = live.isCompactViewport;
      const topBound = compact ? 74 : 62;
      // Measure the optional exam-date row and safe-area inset together
      // with the mobile actions. Their total height varies by profile.
      if (showTide && performance.now() >= nextDockRead) {
        if (!controls?.isConnected) controls = document.querySelector<HTMLElement>("[data-zsb-today-controls]");
        const bar = controls?.getBoundingClientRect();
        controlsTop = bar?.width ? bar.top : Infinity;
        if (!compact) {
          if (!dock?.isConnected) dock = document.querySelector<HTMLElement>("[data-zsb-today-dock]");
          dockRect = dock?.getBoundingClientRect() ?? null;
        }
        nextDockRead = performance.now() + 150;
      }
      const bottomPad = Math.max(compact ? 142 : 58, showTide ? height - controlsTop + 8 : 0);

      for (const rt of nodeRuntimes) {
        const labelEl = labelElsRef.current.get(rt.spec.id);
        if (!labelEl) continue;
        if (!live.isHome || live.divingNodeId) {
          labelEl.style.opacity = "0";
          labelEl.style.pointerEvents = "none";
          continue;
        }
        // 使用稳定的 basePos 作为文字锚点（脱离 bobY 呼吸微振），防止文字上下高频微颤
        projVec.copy(rt.basePos);
        const offset = rt.spec.morphology === "core" ? (compact ? 1.85 : 2.05)
          : showTide && rt.spec.kind === "module" ? (compact ? 1.01 : .94)
          : compact ? 1.38 : 1.5;
        projVec.y -= offset;
        projVec.project(camera);
        if (projVec.z > 1) {
          labelEl.style.opacity = "0";
          labelEl.style.pointerEvents = "none";
          continue;
        }
        const cachedSize = labelSizesRef.current.get(rt.spec.id);
        const lw = cachedSize?.w ?? (compact ? 56 : 144);
        const lh = cachedSize?.h ?? (compact ? 22 : 30);
        const padX = lw / 2 + (compact ? 8 : 14);
        const rawX = (projVec.x * 0.5 + 0.5) * width;
        const rawY = (-projVec.y * 0.5 + 0.5) * height;
        // Keep a displaced desktop label under the pointer while the user
        // reads or clicks it. Pinning its original anchor can put it back
        // behind the panel on mouse-enter.
        const hold = showTide && !compact && !live.focusedNodeId &&
          labelHoveredRef.current === rt.spec.id && rt.hasDomPos;
        if (hold) rt.smoothPushX = rt.smoothPushY = 0;
        const sx = Math.max(padX, Math.min(width - padX, hold ? rt.lastDomX + lw / 2 : rawX));
        const maxY = Math.max(topBound, height - bottomPad - lh);
        const sy = Math.max(topBound, Math.min(maxY, hold ? rt.lastDomY : rawY));
        const isHot = live.hoveredId === rt.spec.id || live.focusedNodeId === rt.spec.id;
        projectedLabels.push({
          rt,
          el: labelEl,
          rawX: sx,
          rawY: sy,
          x: sx,
          y: sy,
          w: lw,
          h: lh,
          padX,
          maxY,
          depth: projVec.z,
          opacity: Math.max(0.22, rt.curOpacity),
          isHot,
        });
      }

      // Let the existing solver steer neighbouring captions away from the
      // five instrument faces. These are projection-only reservations: they
      // never change hit targets, the physics, the camera or entry order.
      const labelBoxes = projectedLabels.map((item) => ({
          id: item.rt.spec.id,
          x: item.x,
          y: item.y + item.h * 0.5,
          width: item.w,
          height: item.h,
          priority: item.isHot
            ? 120
            : item.rt.spec.kind === "core"
            ? 100
            : item.rt.spec.kind === "subject"
            ? 80
            : 50,
          pinned: item.isHot && (!showTide || compact || !!live.focusedNodeId || labelHoveredRef.current === item.rt.spec.id),
        }));
      if (showTide && !live.focusedNodeId) {
        for (const { rt } of projectedLabels) {
          if (rt.spec.kind !== "core" && rt.spec.kind !== "subject") continue;
          projVec.copy(rt.basePos).applyMatrix4(camera.matrixWorldInverse);
          if (projVec.z >= -.01) continue;
          const unit = -.5*height*camera.projectionMatrix.elements[5]*rt.curScale/projVec.z;
          const core = rt.spec.kind === "core";
          const wide = rt.spec.morphology === "dodeca";
          projVec.applyMatrix4(camera.projectionMatrix);
          labelBoxes.push({
            id: "plate:" + rt.spec.id,
            x: (projVec.x+1)*width*.5, y: (1-projVec.y)*height*.5,
            width: unit*(core ? 2.72 : wide ? 2.04 : 1.46),
            height: unit*(core ? 2.68 : wide ? 1.21 : 1.8),
            priority: 140, pinned: true,
          });
        }
      }
      if (showTide && !compact && !live.focusedNodeId) {
        if (dockRect?.width) {
          const left = Math.max(14, dockRect.left), right = Math.min(width - 14, dockRect.right);
          const top = Math.max(topBound, dockRect.top), bottom = Math.min(height - bottomPad, dockRect.bottom);
          if (right > left && bottom > top) labelBoxes.push({
            id: "dock:daily", x: (left + right) / 2, y: (top + bottom) / 2,
            width: right - left, height: bottom - top, priority: 150, pinned: true,
          });
        }
      }
      const resolvedBoxes = resolveLabelCollisions(
        labelBoxes,
        {
          minX: compact ? 8 : 14,
          maxX: width - (compact ? 8 : 14),
          minY: topBound,
          maxY: Math.max(topBound + 40, height - bottomPad),
        },
        {
          gapPx: compact ? 6 : 8,
          maxIterations: 14,
        }
      );
      const resolvedById = new Map(resolvedBoxes.map((b) => [b.id, b]));
      for (const item of projectedLabels) {
        const res = resolvedById.get(item.rt.spec.id);
        if (!res) continue;
        item.x = res.x;
        item.y = res.y - item.h * 0.5;
        if (!res.visible) {
          item.opacity = 0;
        }
      }

      const isFastOrbit = draggingOrbit || draggingPan || Boolean(draggedNode) || Math.abs(velTheta) > 0.0025 || Math.abs(velPhi) > 0.0025;
      const isMoving =
        draggingOrbit ||
        draggingPan ||
        Boolean(draggedNode) ||
        simAlpha > 0.002 ||
        Math.abs(velTheta) > 0.00035 ||
        Math.abs(velPhi) > 0.00035 ||
        live.autoRotate;
      const pushLerp = Math.min(1, dt * (isFastOrbit ? 8.5 : 12));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const idleDeadbandPx = compact ? 0.4 : 0.3;
      for (const item of projectedLabels) {
        const targetPushX = item.x - item.rawX;
        const targetPushY = item.y - item.rawY;
        item.rt.smoothPushX += (targetPushX - item.rt.smoothPushX) * pushLerp;
        item.rt.smoothPushY += (targetPushY - item.rt.smoothPushY) * pushLerp;
        item.x = Math.max(item.padX, Math.min(width - item.padX, item.rawX + item.rt.smoothPushX));
        item.y = Math.max(topBound, Math.min(item.maxY, item.rawY + item.rt.smoothPushY));
      }
      // During a fast orbit the interpolated captions can still cross even
      // when their destinations are clear. Separate only colliding frames;
      // keep the original spring targets so the correction cannot accumulate.
      if (compact && showTide && !live.focusedNodeId) {
        let touching = false;
        for (let i = 0; i < projectedLabels.length; i++) {
          const item = projectedLabels[i], box = labelBoxes[i];
          box.x = item.x;
          box.y = item.y + item.h * .5;
          for (let j = 0; j < i && !touching; j++) {
            const other = labelBoxes[j];
            touching = Math.abs(box.x - other.x) < (box.width + other.width) * .5 + 1 &&
              Math.abs(box.y - other.y) < (box.height + other.height) * .5 + 1;
          }
        }
        if (touching) {
          const placed = resolveLabelCollisions(labelBoxes, {
            minX: 8, maxX: width - 8, minY: topBound, maxY: Math.max(topBound + 40, height - bottomPad),
          }, { gapPx: 2, maxIterations: 3 });
          for (let i = 0; i < projectedLabels.length; i++) {
            if (!placed[i].visible) continue;
            const item = projectedLabels[i];
            item.x = placed[i].x;
            item.y = placed[i].y - item.h * .5;
          }
        }
      }
      for (const item of projectedLabels) {
        const finalX = item.x, finalY = item.y;
        item.rt.lastOrderY = finalY;
        // 运动态按物理像素精度逐帧丝滑跟随（iPhone 3x 屏 0.33px 步进，消除 2px 阶梯顿挫）；静止态保留极小防抖死区
        const targetLeft = Math.round((finalX - item.w * 0.5) * dpr) / dpr;
        const targetTop = Math.round(finalY * dpr) / dpr;
        const movedEnough =
          !item.rt.hasDomPos ||
          (isMoving && (targetLeft !== item.rt.lastDomX || targetTop !== item.rt.lastDomY)) ||
          Math.abs(targetLeft - item.rt.lastDomX) >= idleDeadbandPx ||
          Math.abs(targetTop - item.rt.lastDomY) >= idleDeadbandPx;
        if (movedEnough) {
          item.rt.lastDomX = targetLeft;
          item.rt.lastDomY = targetTop;
          item.rt.hasDomPos = true;
          item.el.style.transform = `translate3d(${targetLeft}px, ${targetTop}px, 0)`;
        }
        item.el.style.opacity = item.opacity.toFixed(2);
        item.el.style.zIndex = String(item.isHot ? 30 : Math.round((1 - item.depth) * 20) + 5);
        item.el.style.pointerEvents = "auto";
      }

      // 更新真 3D 径向分支扩散动画（卫星晶簇 + 3D 弧形光纤 + 脉冲粒子 + 随相机同步旋转的 3D 投影胶囊）
      const wantBranches = live.isHome && !live.divingNodeId && live.activeBranches.length > 0 && live.focusedNodeId;
      if (wantBranches && live.focusedNodeId !== branchAnchorId) {
        branchAnchorId = live.focusedNodeId;
        branchExpand = 0.02;
      }
      const targetExpand = wantBranches ? 1 : 0;
      branchExpand += (targetExpand - branchExpand) * Math.min(1, dt * 7.8);

      const anchorRt = branchAnchorId ? runtimeById.get(branchAnchorId) : null;
      if (anchorRt && branchExpand > 0.02) {
        branchRootGroup.visible = true;
        branchOriginTmp.copy(anchorRt.sculpture.root.position);
        const radiusScale = live.isCompactViewport ? 0.92 : 1.08;
        const eased = 1 - Math.pow(1 - Math.min(1, branchExpand), 3);

        for (let i = 0; i < branchSlots.length; i++) {
          const bs = branchSlots[i];
          const action = live.activeBranches[i];
          const btnEl = branchElsRef.current.get(i);
          if (!action) {
            bs.satGroup.visible = false;
            bs.arcLine.visible = false;
            bs.pulseMesh.visible = false;
            if (btnEl) {
              btnEl.style.opacity = "0";
              btnEl.style.pointerEvents = "none";
            }
            continue;
          }

          bs.satGroup.visible = true;
          bs.arcLine.visible = true;
          bs.pulseMesh.visible = eased > 0.25;

          const accentHex = live.isDark ? action.colorDark : action.colorLight;
          bs.satMat.color.setHex(colors.paper);
          bs.satMat.visible = eased > 0.15;
          bs.satEdgeMat.color.setHex(accentHex);
          bs.satEdgeMat.opacity = 0.92 * eased;
          bs.satRingMat.color.setHex(accentHex);
          bs.satRingMat.opacity = 0.56 * eased;
          bs.arcMat.color.setHex(accentHex);
          bs.arcMat.opacity = 0.78 * eased;
          bs.pulseMat.color.setHex(accentHex);
          bs.pulseMat.opacity = 0.95 * eased;
          if (showTide) {
            bs.codeSat ??= makeCodeFace(bs.satGroup);
            bs.codePulse ??= makeCodeFace(bs.pulseMesh);
            bs.codeStrokes ??= makeCodeStrokes(bs.satLines, bs.satGroup, [bs.satMesh], 6.25);
            if (bs.codeSat) {
              bs.codeSat.theme(colors.paper, colors.ink, colors.inkMuted, accentHex);
              bs.codeSat.state(codePhase, eased, true);
              bs.satMesh.material = bs.codeSat.material;
            }
            if (bs.codePulse) {
              bs.codePulse.theme(colors.paper, accentHex, colors.inkMuted, accentHex);
              bs.codePulse.state(codePhase, eased, true);
              bs.pulseMesh.material = bs.codePulse.material;
            }
            bs.codeStrokes?.theme(accentHex);
            bs.codeStrokes?.state(eased);
            bs.codeStrokes?.show(true);
          }

          // 卫星位置沿 3D 螺旋矢量随 eased 弹性向外扩散，并带微弱轨道浮动
          const orbitAngle = prefersReducedMotion ? 0 : t * 0.22 + i * 0.35;
          const cosA = Math.cos(orbitAngle * 0.25);
          const sinA = Math.sin(orbitAngle * 0.25);
          const rx = bs.dirVec.x * cosA - bs.dirVec.z * sinA;
          const rz = bs.dirVec.x * sinA + bs.dirVec.z * cosA;
          const ry = bs.dirVec.y + (prefersReducedMotion ? 0 : Math.sin(t * 1.4 + i * 1.6) * 0.14);

          bs.worldPos.set(
            branchOriginTmp.x + rx * radiusScale * eased,
            branchOriginTmp.y + ry * radiusScale * eased,
            branchOriginTmp.z + rz * radiusScale * eased
          );
          bs.satGroup.position.copy(bs.worldPos);
          bs.satGroup.scale.setScalar(0.35 + 0.65 * eased);
          if (!prefersReducedMotion) {
            bs.satMesh.rotation.y += dt * 0.85;
            bs.satMesh.rotation.x += dt * 0.35;
          }

          // 动态刷新 3D 二次贝塞尔分支光纤弧线（零 GC，直接写 Float32Array）
          branchCtrlTmp
            .copy(branchOriginTmp)
            .add(bs.worldPos)
            .multiplyScalar(0.5);
          branchCtrlTmp.y += 0.78 * eased;

          const posAttr = bs.arcGeo.getAttribute("position") as THREE.BufferAttribute;
          const arr = posAttr.array as Float32Array;
          for (let s = 0; s <= ARC_SEGMENTS; s++) {
            const u = s / ARC_SEGMENTS;
            const inv = 1 - u;
            const p0 = inv * inv;
            const p1 = 2 * inv * u;
            const p2 = u * u;
            arr[s * 3] = p0 * branchOriginTmp.x + p1 * branchCtrlTmp.x + p2 * bs.worldPos.x;
            arr[s * 3 + 1] = p0 * branchOriginTmp.y + p1 * branchCtrlTmp.y + p2 * bs.worldPos.y;
            arr[s * 3 + 2] = p0 * branchOriginTmp.z + p1 * branchCtrlTmp.z + p2 * bs.worldPos.z;
          }
          posAttr.needsUpdate = true;

          // 沿 3D 光纤向外流动的脉冲微晶
          const uPulse = (t * 0.65 + i * 0.25) % 1;
          const invP = 1 - uPulse;
          branchPtTmp.set(
            invP * invP * branchOriginTmp.x + 2 * invP * uPulse * branchCtrlTmp.x + uPulse * uPulse * bs.worldPos.x,
            invP * invP * branchOriginTmp.y + 2 * invP * uPulse * branchCtrlTmp.y + uPulse * uPulse * bs.worldPos.y,
            invP * invP * branchOriginTmp.z + 2 * invP * uPulse * branchCtrlTmp.z + uPulse * uPulse * bs.worldPos.z
          );
          bs.pulseMesh.position.copy(branchPtTmp);

          if (btnEl) {
            projVec.copy(bs.worldPos);
            projVec.y -= 0.78;
            projVec.project(camera);
            if (projVec.z < 1 && eased > 0.2) {
              const sx = Math.round(Math.max(46, Math.min(width - 46, (projVec.x * 0.5 + 0.5) * width)));
              const sy = Math.round(Math.max(76, Math.min(height - 76, (-projVec.y * 0.5 + 0.5) * height)));
              btnEl.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, 0)`;
              btnEl.style.opacity = String(Math.min(1, eased * 1.15));
              btnEl.style.pointerEvents = "auto";
              btnEl.style.zIndex = String(Math.round((1 - projVec.z) * 20) + 32);
            } else {
              btnEl.style.opacity = "0";
              btnEl.style.pointerEvents = "none";
            }
          }
        }
      } else {
        branchRootGroup.visible = false;
        if (!wantBranches) branchAnchorId = null;
        for (let i = 0; i < branchSlots.length; i++) {
          const btnEl = branchElsRef.current.get(i);
          if (btnEl) {
            btnEl.style.opacity = "0";
            btnEl.style.pointerEvents = "none";
          }
        }
      }

      // 更新 20 条学习闭环引线、箭头与悬停中点编号
      for (const er of edgeRuntimes) {
        const connected = spotlightId
          ? er.spec.from === spotlightId || er.spec.to === spotlightId
          : false;
        const targetLineOp = !live.isHome
          ? connected
            ? 0.25
            : 0.04
          : spotlightId
          ? connected
            ? 0.85
            : 0.06
          : er.spec.primary
          ? 0.34
          : 0.18;
        er.lineMat.opacity += (targetLineOp - er.lineMat.opacity) * Math.min(1, dt * 8);
        er.lineMat.color.setHex(connected ? colors.ink : er.spec.primary ? colors.inkMuted : colors.guide);

        const targetArrowOp = !live.isHome
          ? 0
          : spotlightId
          ? connected
            ? 0.92
            : 0.05
          : er.spec.primary
          ? 0.45
          : 0.22;
        er.arrowMat.opacity += (targetArrowOp - er.arrowMat.opacity) * Math.min(1, dt * 8);
        er.arrowMat.color.setHex(connected ? colors.cinnabar : colors.inkMuted);

        // 仅当悬停/聚焦某节点时，在相连的闭环引线中点浮现极简逻辑编号（如 C-01）
        const edgeTag = edgeLabelElsRef.current.get(er.spec.id);
        if (edgeTag) {
          if (live.isHome && !live.divingNodeId && spotlightId && connected) {
            projVec.copy(er.midPoint).project(camera);
            if (projVec.z < 1) {
              const sx = Math.round((projVec.x * 0.5 + 0.5) * width);
              const sy = Math.round((-projVec.y * 0.5 + 0.5) * height);
              edgeTag.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
              edgeTag.style.opacity = "0.9";
            } else {
              edgeTag.style.opacity = "0";
            }
          } else {
            edgeTag.style.opacity = "0";
          }
        }
      }

      // 字符模型和引线共享原场景的相机、射线命中及标签避让。
      if (showTide && !tideFailed) {
        try {
          if (!tide) {
            tide = createCloudTide(container, renderer.domElement);
            for (const edge of edgeRuntimes) edge.line.visible = false;
          }
          tide.draw(width, height, live.isDark, camera, edgeRuntimes, typeWindows, spotlightId, projVec, t,
            prefersReducedMotion, isFastOrbit || pinching);
        } catch (error) {
          removeTide();
          tideFailed = true;
          console.warn("字符云海不可用，已保留原版星图", error);
        }
      }
      renderer.render(scene, camera);
    };

    wakeLoop();

    return () => {
      disposed = true;
      wakeLoopRef.current = null;
      motionQuery.removeEventListener?.("change", wakeLoop);
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("zsb-dock-placement", refreshDock);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      ro.disconnect();
      window.removeEventListener("resize", onResize);
      domEl.removeEventListener("webglcontextlost", onContextLost);
      domEl.removeEventListener("contextmenu", onContextMenu);
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyOrbit);
      domEl.removeEventListener("wheel", onWheel);
      nodeRuntimes.forEach((rt) => rt.sculpture.dispose());
      branchGeos.forEach((g) => g.dispose());
      for (const bs of branchSlots) {
        bs.codeStrokes?.dispose();
        bs.codeSat?.dispose();
        bs.codePulse?.dispose();
      }
      branchMats.forEach((m) => m.dispose());
      edgeGeos.forEach((g) => g.dispose());
      edgeMats.forEach((m) => m.dispose());
      stageGeos.forEach((g) => g.dispose());
      stageMats.forEach((m) => m.dispose());
      removeTide();
      renderer.dispose();
    };
  }, [activeNodes, activeEdges, activeAdjacency, graphicsUnavailable]);

  if (graphicsUnavailable) {
    if (!isHome) return null;
    return (
      <section aria-label="星图目录" data-full-static=""
        className="fixed z-0 inset-x-4 top-[calc(70px+env(safe-area-inset-top))] bottom-[calc(184px+env(safe-area-inset-bottom))] md:left-[354px] md:right-8 md:bottom-20 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-2xl">
          <h2 className="font-editorial text-lg text-[var(--zsb-ink)]">星图目录</h2>
          <p className="mb-3 mt-1 text-xs text-[var(--zsb-text-secondary)]">3D 暂不可用，可从目录进入各个工作台。</p>
          <div className="grid grid-cols-2 gap-x-4 lg:grid-cols-3">
            {activeNodes.map(spec => (
              <button key={spec.id} type="button" onClick={() => handleNodeInteract(spec.id)}
                className="min-h-12 border-t border-[var(--zsb-border)] text-left text-sm text-[var(--zsb-ink)] hover:text-[var(--zsb-accent)]">
                {spec.title}
              </button>
            ))}
          </div>
        </div>
      </section>
    );
  }

  // 实时节点角标数据
  const getNodeBadge = (spec: WorkbenchNodeSpec): { text: string; alert?: boolean } | null => {
    if (spec.id === "core") {
      return countdownDays !== null && countdownDays >= 0
        ? { text: `余 ${countdownDays} 日`, alert: countdownDays <= 30 }
        : { text: `题 ${totalQuestions}` };
    }
    if (spec.kind === "subject" && spec.subjectCode) {
      const sub = subjectByCode.get(spec.subjectCode);
      if (!sub) return null;
      const mr = sub.mastery_rate ?? 0;
      return {
        text: `${mr > 0 ? `${Math.round(mr)}%` : "待测"} · ${sub.question_count}题`,
        alert: sub.wrong_count > 0,
      };
    }
    if (spec.id === "flashcards") {
      return { text: dueCount > 0 ? `${dueCount} 到期` : "已清", alert: dueCount > 0 };
    }
    if (spec.id === "wrong") {
      return { text: totalWrong > 0 ? `${totalWrong} 题` : "0 错", alert: totalWrong > 0 };
    }
    if (spec.id === "practice") {
      return { text: `${totalQuestions} 题` };
    }
    if (spec.id === "mock") {
      return { text: "500分" };
    }
    return null;
  };

  const renderBranchIcon = (iconKey: BranchActionSpec["iconKey"]) => {
    switch (iconKey) {
      case "play":
        return <Play className="w-3 h-3 shrink-0" />;
      case "network":
        return <Network className="w-3 h-3 shrink-0" />;
      case "brain":
        return <Brain className="w-3 h-3 shrink-0" />;
      case "flame":
        return <Flame className="w-3 h-3 shrink-0 text-[var(--zsb-seal-red)]" />;
      case "target":
        return <Target className="w-3 h-3 shrink-0" />;
      case "mock":
        return <ClipboardCheck className="w-3 h-3 shrink-0" />;
      case "wechat":
        return <FileUp className="w-3 h-3 shrink-0" />;
      case "policy":
        return <GraduationCap className="w-3 h-3 shrink-0" />;
    }
  };

  return (
    <div
      className={`fixed inset-0 z-0 overflow-hidden transition-opacity duration-500 ${
        isKnowledgePage ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
    >
      {/* 持久化 Three.js 真 3D 文物素描线图画布（手机端非首页完全淡隐防重影，桌面端保留测绘线图纵深） */}
      <div
        ref={containerRef}
        className={`w-full h-full transition-opacity duration-300 ${
          isHome
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0 md:opacity-25 dark:md:opacity-35"
        }`}
      />

      {/* 子页轻柔宣纸/青黑前景遮罩（保留底层测绘线图纵深，保障文字高对比度） */}
      {!isHome && !isKnowledgePage && (
        <div
          className="pointer-events-none absolute inset-0 bg-[var(--zsb-canvas)]/76 dark:bg-[var(--zsb-canvas)]/78 transition-opacity duration-500"
          aria-hidden="true"
        />
      )}

      {/* 首页手稿边角图框与比例尺图例（考古测绘仪式感，不遮挡操作区） */}
      {isHome && (
        <div className="pointer-events-none absolute inset-0 select-none" aria-hidden="true">
          {/* 左下角测绘比例尺 */}
          <div className="hidden md:flex flex-col gap-1 fixed left-6 bottom-16 text-[10px] font-mono-index text-[var(--zsb-text-muted)] opacity-75">
            <div className="flex items-center gap-1.5 tracking-wider">
              <span className="inline-block w-1.5 h-1.5 bg-[var(--zsb-seal-red)]" />
              <span>图录比例 1:500 · 河北理工 3</span>
            </div>
            <div className="flex items-end">
              <span className="w-8 h-1.5 border border-[var(--zsb-ink)]/55 bg-[var(--zsb-ink)]/55" />
              <span className="w-8 h-1.5 border-y border-r border-[var(--zsb-ink)]/55" />
              <span className="w-8 h-1.5 border-y border-r border-[var(--zsb-ink)]/55 bg-[var(--zsb-ink)]/55" />
              <span className="w-8 h-1.5 border-y border-r border-[var(--zsb-ink)]/55" />
            </div>
            <div className="flex justify-between w-32 text-[9px] leading-none">
              <span>0</span>
              <span>50</span>
              <span>100</span>
              <span>150</span>
            </div>
          </div>
          {/* 右下角手稿注记落款 */}
          <div className="hidden md:block fixed right-6 bottom-16 text-right font-mono-index text-[10px] text-[var(--zsb-text-muted)] opacity-70 leading-relaxed">
            <div>左键拖节点弹性牵引 · 拖空白 360° 旋转 · 右键/Shift 平移 · 滚轮缩放</div>
            <div>单击学科或主核触发 3D 分支扩散 · 点击卫星晶簇直达</div>
          </div>
        </div>
      )}

      {/* 首页 20 条学习闭环引线的中点逻辑编号（悬停节点时浮现） */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {activeEdges.map((edge) => (
          <span
            key={edge.id}
            ref={(el) => {
              if (el) edgeLabelElsRef.current.set(edge.id, el);
              else edgeLabelElsRef.current.delete(edge.id);
            }}
            style={{ opacity: 0 }}
            className="absolute top-0 left-0 px-1 py-0.5 text-[9.5px] font-mono-index leading-none bg-[var(--zsb-canvas)]/92 border border-[var(--zsb-border-strong)] text-[var(--zsb-seal-red)] transition-opacity duration-150"
          >
            {edge.id}
          </span>
        ))}
      </div>

      {/* 首页 12 座石膏体图纸签注（引线 + 考古编号 + 标题 + 悬停手写注解） */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {activeNodes.map((spec) => {
          const badge = getNodeBadge(spec);
          const isHot = hoveredId === spec.id || focusedNodeId === spec.id;
          const hasAlert = Boolean(badge?.alert);

          return (
            <button
              key={spec.id}
              type="button"
              {...(isHome && spec.kind === "subject" ? {
                "data-zsb-subject": spec.id,
                "aria-haspopup": "dialog" as const,
                "aria-expanded": focusedNodeId === spec.id,
              } : {})}
              ref={(el) => {
                if (el) labelElsRef.current.set(spec.id, el);
                else labelElsRef.current.delete(spec.id);
              }}
              onMouseEnter={() => {
                labelHoveredRef.current = spec.id;
                setHoveredId(spec.id);
              }}
              onMouseLeave={() => {
                if (labelHoveredRef.current === spec.id) labelHoveredRef.current = null;
                setHoveredId((cur) => (cur === spec.id ? null : cur));
              }}
              onClick={() => handleNodeInteract(spec.id, false)}
              onDoubleClick={() => handleNodeInteract(spec.id, true)}
              style={{ opacity: 0, backfaceVisibility: "hidden" }}
              className="group absolute top-0 left-0 will-change-transform select-none text-left transition-[opacity] duration-200 focus:outline-none cursor-pointer"
            >
              {/* 顶部极细测绘引线短须（连接石膏体与签注） */}
              <span
                className={`block mx-auto w-px transition-colors duration-200 ${
                  isCompactViewport ? "h-1" : "h-2.5"
                } ${
                  isHot || hasAlert ? "bg-[var(--zsb-seal-red)]" : "bg-[var(--zsb-ink)]/35"
                }`}
                aria-hidden="true"
              />

              {/* 图纸签注主体：手机端精简短标防遮挡 3D 模型，桌面端保留完整图录签注 */}
              <span
                className={`relative inline-flex items-center transition-colors duration-200 ${
                  isCompactViewport
                    ? "gap-1 min-h-[28px] px-2 py-1 rounded-[4px]"
                    : "gap-1.5 min-h-[30px] px-2 py-1"
                } ${
                  isHot
                    ? "bg-[var(--zsb-surface)] border border-[var(--zsb-ink)] text-[var(--zsb-ink)]"
                    : isCompactViewport
                    ? "bg-[var(--zsb-canvas)]/78 border border-[var(--zsb-border-strong)]/65 hover:border-[var(--zsb-ink)]"
                    : "bg-[var(--zsb-canvas)]/88 border border-[var(--zsb-border-strong)]/80 hover:border-[var(--zsb-ink)]"
                }`}
              >
                {/* 四角微型规矩角标（悬停亮出） */}
                {isHot && (
                  <>
                    <span className="pointer-events-none absolute -top-0.5 -left-0.5 w-1.5 h-1.5 border-t border-l border-[var(--zsb-seal-red)]" />
                    <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 border-b border-r border-[var(--zsb-seal-red)]" />
                  </>
                )}

                {/* 图录编号（仅桌面宽屏展示，手机端隐藏避免挡模型） */}
                {!isCompactViewport && (
                  <span
                    className={`font-mono-index text-[10px] px-1 py-0.5 leading-none border-r border-[var(--zsb-border)] pr-1.5 ${
                      isHot || spec.id === "wrong" || hasAlert
                        ? "text-[var(--zsb-seal-red)] font-semibold"
                        : "text-[var(--zsb-text-muted)]"
                    }`}
                  >
                    {spec.code}
                  </span>
                )}

                {isCompactViewport && (spec.id === "core" || hasAlert) && (
                  <span
                    className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
                      hasAlert ? "bg-[var(--zsb-seal-red)]" : "bg-[var(--zsb-accent)]"
                    }`}
                  />
                )}

                <span
                  className={`font-editorial whitespace-nowrap leading-none ${
                    isCompactViewport
                      ? spec.kind === "core"
                        ? "text-[12.5px] font-bold"
                        : "text-[12px] font-semibold"
                      : spec.kind === "core"
                      ? "text-[13.5px] font-bold"
                      : spec.kind === "subject"
                      ? "text-[12.5px] font-semibold"
                      : "text-[12px] font-medium"
                  } text-[var(--zsb-ink)]`}
                >
                  {isCompactViewport ? spec.shortTitle : spec.title}
                </span>

                {badge && (!isCompactViewport || badge.alert) && (
                  <span
                    className={`font-mono-index leading-none whitespace-nowrap ${
                      isCompactViewport ? "text-[9px] px-0.5" : "text-[10px] px-1 py-0.5"
                    } ${
                      badge.alert
                        ? "border border-[var(--zsb-seal-red)]/60 text-[var(--zsb-seal-red)] font-semibold"
                        : "text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    {isCompactViewport
                      ? spec.id === "flashcards"
                        ? dueCount
                        : spec.id === "wrong"
                        ? totalWrong
                        : "!"
                      : badge.text}
                  </span>
                )}
              </span>

              {/* 悬停/聚焦展开：测绘尺寸 + 手写注解（手机端仅聚焦时显示紧凑单行） */}
              {isHot && !isCompactViewport && (
                <span className="block mt-1 px-1.5 py-0.5 bg-[var(--zsb-canvas)]/92 border-l-2 border-[var(--zsb-seal-red)] text-[10.5px] text-[var(--zsb-text-secondary)] whitespace-nowrap leading-snug">
                  <span className="font-mono-index text-[var(--zsb-ink)] mr-1.5">{spec.dimSpec}</span>
                  <span className="font-editorial">{spec.annotation}</span>
                </span>
              )}
            </button>
          );
        })}

        {/* 真 3D 扩散卫星分支标签（随 3D 卫星晶簇 360° 同步空间旋转） */}
        {[0, 1, 2, 3].map((slot) => {
          const action = activeBranches[slot];
          return (
            <button
              key={`branch-3d-${slot}`}
              type="button"
              ref={(el) => {
                if (el) branchElsRef.current.set(slot, el);
                else branchElsRef.current.delete(slot);
              }}
              onClick={() => {
                if (action) diveIntoRoute(action.targetNodeId, action.route);
              }}
              style={{ opacity: 0, pointerEvents: "none" }}
              className="absolute top-0 left-0 will-change-transform select-none cursor-pointer transition-opacity duration-150 focus:outline-none"
            >
              {action && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] bg-[var(--zsb-surface)]/95 border border-[var(--zsb-ink)]/70 shadow-sm hover:border-[var(--zsb-seal-red)] text-[11px] font-medium text-[var(--zsb-ink)] whitespace-nowrap">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: action.accentCss }}
                  />
                  {renderBranchIcon(action.iconKey)}
                  <span>{action.label}</span>
                  {action.badgeText && (
                    <span className="font-mono-index text-[10px] px-1 py-0.2 rounded bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)]">
                      {action.badgeText}
                    </span>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
