import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import * as THREE from "three";
import { ArrowRight, Brain, Flame, Network, Play } from "lucide-react";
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
import { useThemeStore } from "@/stores/theme";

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

const NEUTRAL_PALETTE: CrystalPalette = {
  shellLight: 0xefe8d8,
  shellDark: 0x131618,
  coreLight: 0x2c221a,
  coreDark: 0xe8e1d4,
  edgeLight: 0x2c221a,
  edgeDark: 0xe8e1d4,
  accentHexLight: "#2C221A",
  accentHexDark: "#E8E1D4",
};

const WORKBENCH_NODES: WorkbenchNodeSpec[] = [
  {
    id: "core",
    code: "图〇",
    shortTitle: "主核",
    dimSpec: "Ø500 · 考期中枢",
    annotation: "统摄四科 · 倒计时准绳",
    kind: "core",
    title: "500分考期主核",
    subtitle: "全局指挥 · 倒计时",
    morphology: "core",
    position: [0, 0.35, 0],
    scale: 1.08,
    drawDelay: 0.0,
    palette: NEUTRAL_PALETTE,
  },
  // 内环四科石膏体（甲部：四科考纲）
  {
    id: "math1",
    code: "甲-01",
    shortTitle: "高数",
    dimSpec: "Ø150 · 专业综合",
    annotation: "双棱穿插 · 极限微积分",
    kind: "subject",
    subjectCode: "math1",
    title: "高等数学（一）",
    subtitle: "专业综合 · 150分",
    morphology: "octa",
    position: [-4.85, 2.05, 1.35],
    scale: 0.96,
    drawDelay: 0.14,
    palette: NEUTRAL_PALETTE,
  },
  {
    id: "it_intro",
    code: "甲-02",
    shortTitle: "信息",
    dimSpec: "Ø150 · 专业综合",
    annotation: "对偶多面 · 信息系统论",
    kind: "subject",
    subjectCode: "it_intro",
    title: "信息技术概论",
    subtitle: "专业综合 · 150分",
    morphology: "icosa",
    position: [4.95, 2.0, 1.25],
    scale: 0.96,
    drawDelay: 0.2,
    palette: NEUTRAL_PALETTE,
  },
  {
    id: "politics",
    code: "甲-03",
    shortTitle: "政治",
    dimSpec: "Ø100 · 公共必背",
    annotation: "方尖圭表 · 纲要脉络",
    kind: "subject",
    subjectCode: "politics",
    title: "政治",
    subtitle: "公共必背 · 100分",
    morphology: "obelisk",
    position: [-4.95, -1.85, 1.35],
    scale: 0.94,
    drawDelay: 0.26,
    palette: NEUTRAL_PALETTE,
  },
  {
    id: "english",
    code: "甲-04",
    shortTitle: "英语",
    dimSpec: "Ø100 · 公共必考",
    annotation: "对称双翼 · 词法句构",
    kind: "subject",
    subjectCode: "english",
    title: "英语",
    subtitle: "公共必考 · 100分",
    morphology: "dodeca",
    position: [5.0, -1.9, 1.1],
    scale: 0.92,
    drawDelay: 0.32,
    palette: NEUTRAL_PALETTE,
  },
  // 外环七大功能模块（乙部：研习闭环）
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
    position: [-8.1, 2.25, 1.45],
    scale: 0.94,
    drawDelay: 0.4,
    palette: NEUTRAL_PALETTE,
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
    position: [-0.6, 4.45, -1.85],
    scale: 0.92,
    drawDelay: 0.45,
    palette: NEUTRAL_PALETTE,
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
    position: [8.15, 2.15, 1.25],
    scale: 0.94,
    drawDelay: 0.5,
    palette: NEUTRAL_PALETTE,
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
    position: [0.55, -2.1, 4.05],
    scale: 0.92,
    drawDelay: 0.55,
    palette: NEUTRAL_PALETTE,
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
    position: [-7.1, -2.25, 3.3],
    scale: 0.92,
    drawDelay: 0.6,
    palette: NEUTRAL_PALETTE,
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
    position: [7.55, -2.15, -0.35],
    scale: 0.92,
    drawDelay: 0.64,
    palette: NEUTRAL_PALETTE,
  },
  {
    id: "share",
    code: "乙-07",
    shortTitle: "共享",
    dimSpec: "Ø合匣 · 资料流转",
    annotation: "双台合匣 · 题包互通",
    kind: "module",
    route: "/import-export",
    title: "资料共享",
    subtitle: "晶体胶囊 · 导入导出",
    morphology: "capsule",
    position: [5.45, 4.55, -3.1],
    scale: 0.88,
    drawDelay: 0.68,
    palette: NEUTRAL_PALETTE,
  },
];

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
];

const NODE_BY_ID = new Map<WorkbenchNodeId, WorkbenchNodeSpec>(WORKBENCH_NODES.map((n) => [n.id, n]));

const ADJACENCY = new Map<WorkbenchNodeId, Set<WorkbenchNodeId>>();
for (const n of WORKBENCH_NODES) ADJACENCY.set(n.id, new Set());
for (const e of WORKBENCH_EDGES) {
  ADJACENCY.get(e.from)?.add(e.to);
  ADJACENCY.get(e.to)?.add(e.from);
}

interface SpatialUniverse3DProps {
  subjects: SubjectSummary[];
  activeProfile?: ExamProfile;
  dueCount: number;
}

export function SpatialUniverse3D({ subjects, activeProfile, dueCount }: SpatialUniverse3DProps) {
  const location = useLocation();
  const navigate = useNavigate();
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
  const edgeLabelElsRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  const subjectRingRef = useRef<HTMLDivElement | null>(null);
  const diveTimerRef = useRef<number | null>(null);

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

  const handleNodeInteract = useCallback(
    (nodeId: WorkbenchNodeId, isDoubleClick = false) => {
      const spec = NODE_BY_ID.get(nodeId);
      if (!spec) return;

      if (spec.kind === "core") {
        setFocusedNodeId(focusedNodeId === "core" ? null : "core");
        toggleBriefing();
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

  const liveRef = useRef({
    isDark,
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
    handleNodeInteract,
    setFocusedNodeId,
  });
  liveRef.current = {
    isDark,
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
    handleNodeInteract,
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
  }, [isHome, isKnowledgePage, isDark, divingNodeId, focusedNodeId, pulseEvent]);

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

    const camera = new THREE.PerspectiveCamera(42, initW / initH, 0.1, 220);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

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

    // 2. 构建 12 座「石膏几何体 × 考古线图」节点
    interface NodeRuntime {
      spec: WorkbenchNodeSpec;
      basePos: THREE.Vector3;
      sculpture: BuiltCrystalSculpture;
      curScale: number;
      curOpacity: number;
      curHover: number;
      spinSeed: number;
    }

    const nodeRuntimes: NodeRuntime[] = [];
    const runtimeById = new Map<WorkbenchNodeId, NodeRuntime>();
    const hitMeshes: THREE.Object3D[] = [];
    const runtimeByHit = new Map<THREE.Object3D, NodeRuntime>();

    WORKBENCH_NODES.forEach((spec, idx) => {
      const sculpture = buildCrystalSculpture(
        spec.morphology,
        spec.palette,
        liveRef.current.isDark,
        spec.id === "wrong"
      );
      const basePos = new THREE.Vector3(...spec.position);
      sculpture.root.position.copy(basePos);
      sculpture.root.scale.setScalar(spec.scale);
      sculpture.setDrawProgress(0);
      scene.add(sculpture.root);

      const rt: NodeRuntime = {
        spec,
        basePos,
        sculpture,
        curScale: spec.scale,
        curOpacity: 1,
        curHover: spec.id === "core" ? 0.35 : 0,
        spinSeed: idx * 1.13 + 0.4,
      };
      nodeRuntimes.push(rt);
      runtimeById.set(spec.id, rt);
      hitMeshes.push(sculpture.hitMesh);
      runtimeByHit.set(sculpture.hitMesh, rt);
    });

    // 3. 构建 20 条「工程制图细引线 + 线性指向箭头」（表达学习闭环逻辑）
    interface EdgeRuntime {
      spec: WorkbenchEdgeSpec;
      curve: THREE.QuadraticBezierCurve3;
      midPoint: THREE.Vector3;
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

    WORKBENCH_EDGES.forEach((spec) => {
      const fromRt = runtimeById.get(spec.from)!;
      const toRt = runtimeById.get(spec.to)!;
      const dirFull = toRt.basePos.clone().sub(fromRt.basePos);
      const len = dirFull.length();
      const unit = dirFull.clone().normalize();
      // 起止点略微退离石膏体中心，模拟制图引线从轮廓外起笔
      const pStart = fromRt.basePos.clone().addScaledVector(unit, Math.min(1.55, len * 0.22));
      const pEnd = toRt.basePos.clone().addScaledVector(unit, -Math.min(1.55, len * 0.22));
      const mid = pStart.clone().add(pEnd).multiplyScalar(0.5);
      mid.y += spec.primary ? 0.72 : 0.42;

      const curve = new THREE.QuadraticBezierCurve3(pStart, mid, pEnd);
      const pts = curve.getPoints(40);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);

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
      if (!spec.primary) line.computeLineDistances();
      lineGeo.setDrawRange(0, 0);
      scene.add(line);

      // 末端制图双翼细箭头（在曲线 t = 0.88 处指向目标节点）
      const tipPos = curve.getPoint(0.88);
      const tangent = curve.getTangent(0.88).normalize();
      const upRef = Math.abs(tangent.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const side = new THREE.Vector3().crossVectors(tangent, upRef).normalize();
      const arrowLen = spec.primary ? 0.28 : 0.22;
      const arrowWidth = spec.primary ? 0.11 : 0.085;
      const tailCenter = tipPos.clone().addScaledVector(tangent, -arrowLen);
      const wingL = tailCenter.clone().addScaledVector(side, arrowWidth);
      const wingR = tailCenter.clone().addScaledVector(side, -arrowWidth);
      const arrowGeo = new THREE.BufferGeometry().setFromPoints([wingL, tipPos, wingR, tipPos]);
      const arrowMat = new THREE.LineBasicMaterial({
        color: initColors.inkMuted,
        transparent: true,
        opacity: spec.primary ? 0.48 : 0.28,
        depthWrite: false,
      });
      const arrowMesh = new THREE.LineSegments(arrowGeo, arrowMat);
      arrowMesh.visible = false;
      scene.add(arrowMesh);

      edgeGeos.push(lineGeo, arrowGeo);
      edgeMats.push(lineMat, arrowMat);
      edgeRuntimes.push({
        spec,
        curve,
        midPoint: curve.getPoint(0.5),
        lineGeo,
        lineTotal: pts.length,
        lineMat,
        arrowGeo,
        arrowMat,
        arrowMesh,
      });
    });

    // 4. 轨道相机与视口自适应焦距控制（兼顾竖屏手机通透视野与桌面宽屏）
    const getAdaptiveRadius = (w: number, h: number) => {
      const aspect = Math.max(0.45, w / Math.max(1, h));
      const base = 22.0;
      const factor = aspect < 1.56 ? 1.56 / aspect : 1;
      const maxR = aspect < 0.78 ? 41.0 : 34.5;
      return Math.min(maxR, Math.max(21.5, base * Math.pow(factor, 0.72)));
    };
    const defaultTarget = new THREE.Vector3(0, 0.25, 0);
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
      camState.goalTarget.copy(defaultTarget);
      camState.goalTheta = defaultTheta;
      camState.goalPhi = defaultPhi;
      camState.goalRadius = defaultRadius;
    };

    // 指针交互（单指轨道拖拽 + 双指捏合缩放 + 点击拾取 + 双击直入）
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const activePointers = new Map<number, { x: number; y: number }>();
    let draggingOrbit = false;
    let pinching = false;
    let lastPinchDist = 0;
    let pointerDownPos = { x: 0, y: 0 };
    let lastPointer = { x: 0, y: 0 };
    let movedDist = 0;
    let lastClickNode: WorkbenchNodeId | null = null;
    let lastClickTs = 0;

    const getPinchDistance = () => {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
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
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size >= 2) {
        pinching = true;
        draggingOrbit = false;
        lastPinchDist = getPinchDistance();
        movedDist = 999;
        return;
      }
      draggingOrbit = true;
      pinching = false;
      movedDist = 0;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      lastPointer = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!liveRef.current.isHome) return;
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (pinching && activePointers.size >= 2) {
        const nextDist = getPinchDistance();
        if (lastPinchDist > 0 && nextDist > 0) {
          const delta = lastPinchDist - nextDist;
          camState.goalRadius = Math.max(9.0, Math.min(44, camState.goalRadius + delta * 0.055));
        }
        lastPinchDist = nextDist;
        return;
      }
      if (draggingOrbit) {
        const dx = e.clientX - lastPointer.x;
        const dy = e.clientY - lastPointer.y;
        lastPointer = { x: e.clientX, y: e.clientY };
        movedDist += Math.hypot(dx, dy);
        camState.goalTheta -= dx * 0.0052;
        camState.goalPhi = Math.max(0.42, Math.min(2.15, camState.goalPhi - dy * 0.0046));
        return;
      }
      if (e.pointerType === "touch") return;
      if (labelHoveredRef.current) {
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
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) {
        pinching = false;
        lastPinchDist = 0;
      }
      if (!draggingOrbit) return;
      draggingOrbit = false;
      if (!liveRef.current.isHome || liveRef.current.divingNodeId) return;
      const totalMove = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (totalMove < 8 && movedDist < 10) {
        const picked = pickNode(e.clientX, e.clientY);
        if (picked) {
          const now = performance.now();
          const isDbl = lastClickNode === picked.spec.id && now - lastClickTs < 380;
          lastClickNode = picked.spec.id;
          lastClickTs = now;
          liveRef.current.handleNodeInteract(picked.spec.id, isDbl);
        } else {
          liveRef.current.setFocusedNodeId(null);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!liveRef.current.isHome || liveRef.current.divingNodeId) return;
      e.preventDefault();
      camState.goalRadius = Math.max(9.0, Math.min(44, camState.goalRadius + e.deltaY * 0.012));
    };

    const domEl = renderer.domElement;
    domEl.style.width = "100%";
    domEl.style.height = "100%";
    domEl.style.display = "block";
    domEl.style.touchAction = "none";
    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    domEl.addEventListener("webglcontextlost", onContextLost);
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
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
    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let lastDark = liveRef.current.isDark;
    let lastFocusKey = "";
    let lastPulseTs = 0;
    let pulseEnergy = 0;
    let introDone = prefersReducedMotion;
    let rafId = 0;
    let subpageSettleFrames = 0;
    let disposed = false;
    const clock = new THREE.Clock();
    const projVec = new THREE.Vector3();

    const wakeLoop = () => {
      if (disposed || document.hidden) return;
      subpageSettleFrames = 0;
      if (!rafId) {
        clock.getDelta();
        rafId = requestAnimationFrame(animate);
      }
    };
    wakeLoopRef.current = wakeLoop;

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

    if (prefersReducedMotion) {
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
      if (live.isKnowledgePage) return;

      // 进入常规子页落位 16 帧后休眠，保留清晰静态底影，零后台 GPU 消耗
      const shouldSleepAfterFrame = !live.isHome && !live.divingNodeId && subpageSettleFrames >= 16;
      if (!shouldSleepAfterFrame) {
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
            camState.goalTarget.copy(targetRt.basePos).add(new THREE.Vector3(0, -0.35, 0));
            camState.goalRadius = 6.6;
            camState.goalPhi = 1.36;
          }
        } else if (live.isHome && live.focusedNodeId) {
          const targetRt = runtimeById.get(live.focusedNodeId);
          if (targetRt) {
            camState.goalTarget.copy(targetRt.basePos);
            camState.goalRadius = targetRt.spec.kind === "core" ? 13.5 : 10.6;
            const angle = Math.atan2(targetRt.basePos.x, targetRt.basePos.z);
            camState.goalTheta = angle * 0.55;
            camState.goalPhi = 1.24;
          }
        } else if (live.isHome) {
          camState.goalTarget.copy(defaultTarget);
          camState.goalRadius = defaultRadius;
          camState.goalTheta = defaultTheta;
          camState.goalPhi = defaultPhi;
        }
      }

      // 克制静谧的正面微呼吸视角（支持用户 360° 自由拖拽）
      if (!draggingOrbit && !live.divingNodeId && !prefersReducedMotion) {
        if (live.isHome && live.autoRotate && !live.focusedNodeId) {
          camState.goalTheta = defaultTheta + Math.sin(t * 0.16) * 0.22;
        } else if (!live.isHome) {
          camState.goalTheta += dt * 0.025;
        }
      }

      // 阻尼平滑插值相机
      const lerpAmt = live.divingNodeId ? Math.min(1, dt * 8.5) : Math.min(1, dt * 5.0);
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

      const spotlightId = live.isHome
        ? live.divingNodeId ?? live.hoveredId ?? live.focusedNodeId
        : live.activeRouteNode;
      const spotlightNeighbors = spotlightId ? ADJACENCY.get(spotlightId) : null;

      const width = renderer.domElement.clientWidth || window.innerWidth;
      const height = renderer.domElement.clientHeight || window.innerHeight;

      // 更新 12 座石膏几何体极慢静谧自转与悬停测绘线描线生长
      for (const rt of nodeRuntimes) {
        const isSelf = spotlightId === rt.spec.id;
        const isNeighbor = Boolean(spotlightNeighbors?.has(rt.spec.id));
        const isDivingTarget = live.divingNodeId === rt.spec.id;
        const isAlert =
          (rt.spec.id === "wrong" && live.totalWrong > 0) ||
          (rt.spec.id === "flashcards" && live.dueCount > 0);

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
        rt.sculpture.setVisualState(rt.curOpacity, isSelf, isAlert);
      }

      // 投影 12 个节点图纸标签 + 轻量级 2D 防重叠碰撞排斥
      interface ProjectedLabel {
        el: HTMLButtonElement;
        x: number;
        y: number;
        w: number;
        h: number;
        depth: number;
        opacity: number;
        isHot: boolean;
      }
      const projectedLabels: ProjectedLabel[] = [];

      for (const rt of nodeRuntimes) {
        const labelEl = labelElsRef.current.get(rt.spec.id);
        if (!labelEl) continue;
        if (!live.isHome || live.divingNodeId) {
          labelEl.style.opacity = "0";
          labelEl.style.pointerEvents = "none";
          continue;
        }
        const compact = live.isCompactViewport;
        projVec.copy(rt.sculpture.root.position);
        projVec.y -= rt.spec.morphology === "core" ? (compact ? 1.85 : 2.05) : compact ? 1.38 : 1.5;
        projVec.project(camera);
        if (projVec.z > 1) {
          labelEl.style.opacity = "0";
          labelEl.style.pointerEvents = "none";
          continue;
        }
        const lw = labelEl.offsetWidth || (compact ? 56 : 144);
        const lh = labelEl.offsetHeight || (compact ? 22 : 30);
        const padX = lw / 2 + (compact ? 8 : 14);
        const topBound = compact ? 74 : 62;
        const bottomPad = compact ? 74 : 58;
        const rawX = (projVec.x * 0.5 + 0.5) * width;
        const rawY = (-projVec.y * 0.5 + 0.5) * height;
        const sx = Math.max(padX, Math.min(width - padX, rawX));
        const maxY = Math.max(topBound, height - bottomPad - lh);
        const sy = Math.max(topBound, Math.min(maxY, rawY));
        const isHot = live.hoveredId === rt.spec.id || live.focusedNodeId === rt.spec.id;
        projectedLabels.push({
          el: labelEl,
          x: sx,
          y: sy,
          w: lw,
          h: lh,
          depth: projVec.z,
          opacity: Math.max(0.22, rt.curOpacity),
          isHot,
        });
      }

      const compactGapX = live.isCompactViewport ? 4 : 8;
      const compactGapY = live.isCompactViewport ? 4 : 6;
      const topLimit = live.isCompactViewport ? 74 : 62;
      const bottomMargin = live.isCompactViewport ? 74 : 58;
      for (let iter = 0; iter < 12; iter++) {
        let moved = false;
        for (let i = 0; i < projectedLabels.length; i++) {
          for (let j = i + 1; j < projectedLabels.length; j++) {
            const a = projectedLabels[i];
            const b = projectedLabels[j];
            const overlapX = (a.w + b.w) * 0.5 + compactGapX - Math.abs(a.x - b.x);
            const overlapY = (a.h + b.h) * 0.5 + compactGapY - Math.abs((a.y + a.h * 0.5) - (b.y + b.h * 0.5));
            if (overlapX > 0 && overlapY > 0) {
              moved = true;
              const pushY = overlapY * 0.54;
              const aMaxY = Math.max(topLimit, height - bottomMargin - a.h);
              const bMaxY = Math.max(topLimit, height - bottomMargin - b.h);
              if (a.y <= b.y) {
                a.y = Math.max(topLimit, a.y - pushY);
                b.y = Math.min(bMaxY, b.y + pushY);
              } else {
                b.y = Math.max(topLimit, b.y - pushY);
                a.y = Math.min(aMaxY, a.y + pushY);
              }
              if (live.isCompactViewport && overlapX < overlapY * 1.4) {
                const pushX = overlapX * 0.25;
                if (a.x <= b.x) {
                  a.x = Math.max(a.w / 2 + 8, a.x - pushX);
                  b.x = Math.min(width - b.w / 2 - 8, b.x + pushX);
                } else {
                  b.x = Math.max(b.w / 2 + 8, b.x - pushX);
                  a.x = Math.min(width - a.w / 2 - 8, a.x + pushX);
                }
              }
            }
          }
        }
        if (!moved) break;
      }

      for (const item of projectedLabels) {
        const depthScale = item.isHot ? 1.03 : Math.max(0.92, Math.min(1.02, 1.14 - item.depth * 0.18));
        item.el.style.transform = `translate3d(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px, 0) translate(-50%, 0) scale(${depthScale.toFixed(3)})`;
        item.el.style.opacity = String(item.opacity);
        item.el.style.zIndex = String(item.isHot ? 30 : Math.round((1 - item.depth) * 20) + 5);
        item.el.style.pointerEvents = "auto";
      }

      // 投影聚焦学科的操作菜单
      const ringEl = subjectRingRef.current;
      if (ringEl) {
        const focusedRt =
          live.isHome && live.focusedNodeId && !live.divingNodeId
            ? runtimeById.get(live.focusedNodeId)
            : null;
        if (focusedRt && focusedRt.spec.kind === "subject") {
          projVec.copy(focusedRt.sculpture.root.position);
          projVec.y += 1.75;
          projVec.project(camera);
          if (projVec.z < 1) {
            const sx = (projVec.x * 0.5 + 0.5) * width;
            const sy = (-projVec.y * 0.5 + 0.5) * height;
            ringEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
            ringEl.style.opacity = "1";
            ringEl.style.pointerEvents = "auto";
          } else {
            ringEl.style.opacity = "0";
            ringEl.style.pointerEvents = "none";
          }
        } else {
          ringEl.style.opacity = "0";
          ringEl.style.pointerEvents = "none";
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
              const sx = (projVec.x * 0.5 + 0.5) * width;
              const sy = (-projVec.y * 0.5 + 0.5) * height;
              edgeTag.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
              edgeTag.style.opacity = "0.9";
            } else {
              edgeTag.style.opacity = "0";
            }
          } else {
            edgeTag.style.opacity = "0";
          }
        }
      }

      renderer.render(scene, camera);
    };

    wakeLoop();

    return () => {
      disposed = true;
      wakeLoopRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      ro.disconnect();
      window.removeEventListener("resize", onResize);
      domEl.removeEventListener("webglcontextlost", onContextLost);
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      domEl.removeEventListener("wheel", onWheel);
      nodeRuntimes.forEach((rt) => rt.sculpture.dispose());
      edgeGeos.forEach((g) => g.dispose());
      edgeMats.forEach((m) => m.dispose());
      stageGeos.forEach((g) => g.dispose());
      stageMats.forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, []);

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

  const focusedSpec = focusedNodeId ? NODE_BY_ID.get(focusedNodeId) : null;
  const focusedSubject =
    focusedSpec?.kind === "subject" && focusedSpec.subjectCode
      ? subjectByCode.get(focusedSpec.subjectCode)
      : undefined;

  return (
    <div
      className={`fixed inset-0 z-0 overflow-hidden transition-opacity duration-500 ${
        isKnowledgePage ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
    >
      {/* 持久化 Three.js 真 3D 文物素描线图画布（子页移除实时 blur 滤镜并自动休眠） */}
      <div
        ref={containerRef}
        className={`w-full h-full transition-opacity duration-300 ${
          isHome
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-25 dark:opacity-35"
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
            <div>实棱：可见轮廓 · 虚棱：隐面透视</div>
            <div>悬停节点显尺寸 · 单击聚焦或进入</div>
          </div>
        </div>
      )}

      {/* 首页 20 条学习闭环引线的中点逻辑编号（悬停节点时浮现） */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {WORKBENCH_EDGES.map((edge) => (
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
        {WORKBENCH_NODES.map((spec) => {
          const badge = getNodeBadge(spec);
          const isHot = hoveredId === spec.id || focusedNodeId === spec.id;
          const hasAlert = Boolean(badge?.alert);

          return (
            <button
              key={spec.id}
              type="button"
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
              style={{ opacity: 0 }}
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
                    ? "gap-1 min-h-[21px] px-1.5 py-0.5"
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
                        ? "text-[11px] font-bold"
                        : "text-[10.5px] font-semibold"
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

        {/* 学科石膏体聚焦时展开的操作条（直达刷题/图谱/背卡/错题） */}
        <div
          ref={subjectRingRef}
          style={{ opacity: 0, pointerEvents: "none" }}
          className="absolute top-0 left-0 will-change-transform transition-opacity duration-200 z-20 max-w-[calc(100vw-24px)]"
        >
          {focusedSpec?.kind === "subject" && (
            <div className="zsb-facet-panel px-2 py-1.5 flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  diveIntoRoute(
                    "practice",
                    focusedSubject ? `/practice?subject=${focusedSubject.id}` : "/practice"
                  )
                }
                className="px-2.5 py-1.5 zsb-btn-ink text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Play className="w-3 h-3" /> 刷题
              </button>
              <button
                type="button"
                onClick={() =>
                  diveIntoRoute(
                    "knowledge",
                    focusedSubject ? `/knowledge?subject=${focusedSubject.id}` : "/knowledge"
                  )
                }
                className="px-2.5 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Network className="w-3 h-3" /> 图谱
              </button>
              <button
                type="button"
                onClick={() =>
                  diveIntoRoute(
                    "flashcards",
                    focusedSubject ? `/flashcards?subject=${focusedSubject.id}` : "/flashcards"
                  )
                }
                className="px-2.5 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Brain className="w-3 h-3" />
                背卡 {focusedSubject?.due_card_count ?? 0}
              </button>
              <button
                type="button"
                onClick={() =>
                  diveIntoRoute(
                    "wrong",
                    focusedSubject ? `/wrong-book?subject=${focusedSubject.id}` : "/wrong-book"
                  )
                }
                className="px-2.5 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Flame className="w-3 h-3 text-[var(--zsb-seal-red)]" />
                错题 {focusedSubject?.wrong_count ?? 0}
              </button>
              <ArrowRight className="w-3 h-3 text-[var(--zsb-text-muted)] ml-0.5 hidden sm:block" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
