import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { AnimatePresence, motion } from "framer-motion";
import {
  Box,
  ChevronDown,
  Compass,
  Crosshair,
  Focus,
  Gem,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Orbit,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { EdgeRelationType, GraphNode, KnowledgeEdge } from "@/api/types";
import { PrismCard } from "@/components/PrismCard";
import { useThemeStore } from "@/stores/theme";

interface KnowledgeGraph3DProps {
  nodes: GraphNode[];
  edges: KnowledgeEdge[];
  selectedNodeId: number | null;
  viewMode: "3d" | "2.5d";
  onChangeViewMode: (mode: "3d" | "2.5d") => void;
  onSelectNode: (node: GraphNode) => void;
  onClearSelection?: () => void;
  tall?: boolean;
}

type UrgencyKey = GraphNode["urgency_level"];
type LocalDepth = "all" | 1 | 2;
type NodeMaterialStyle = "crystal" | "ceramic";

interface GraphSettings {
  nodeStyle: NodeMaterialStyle;
  showLabels: boolean;
  showArrows: boolean;
  showFlow: boolean;
  showStageGrid: boolean;
  showOrphans: boolean;
  autoRotate: boolean;
  nodeScale: number;
  linkOpacity: number;
  labelFadeDist: number;
  centerForce: number;
  repelForce: number;
  linkDistance: number;
}

const DEFAULT_SETTINGS: GraphSettings = {
  nodeStyle: "crystal",
  showLabels: true,
  showArrows: true,
  showFlow: true,
  showStageGrid: true,
  showOrphans: true,
  autoRotate: true,
  nodeScale: 1.0,
  linkOpacity: 0.72,
  labelFadeDist: 21,
  centerForce: 0.24,
  repelForce: 4.4,
  linkDistance: 4.1,
};

/** 矿物晶雕配色体系：低饱和柔和外壳色 + 宝石晶核色 + 精密棱线色（彻底告别廉价饱和塑料色） */
const URGENCY_META: Record<
  UrgencyKey,
  {
    label: string;
    shellLight: number;
    shellDark: number;
    coreLight: number;
    coreDark: number;
    edgeLight: number;
    edgeDark: number;
    dot: string;
    badge: string;
  }
> = {
  overdue: {
    label: "遗忘预警",
    shellLight: 0xf4d2d9,
    shellDark: 0x4b2330,
    coreLight: 0xc93b57,
    coreDark: 0xf4607b,
    edgeLight: 0x9b364c,
    edgeDark: 0xffa6b8,
    dot: "#DC4A66",
    badge: "bg-[#FCE8EC] dark:bg-[#3A1E24] text-[#B92E49] dark:text-[#FCA5B5]",
  },
  due_soon: {
    label: "近期到期",
    shellLight: 0xf4e3c6,
    shellDark: 0x47351e,
    coreLight: 0xc27a1e,
    coreDark: 0xefa546,
    edgeLight: 0x8f5f22,
    edgeDark: 0xf8cf92,
    dot: "#D48828",
    badge: "bg-[#FDF1DF] dark:bg-[#362818] text-[#9A5E14] dark:text-[#F6C884]",
  },
  normal: {
    label: "记忆稳固",
    shellLight: 0xd1eadf,
    shellDark: 0x1d3b31,
    coreLight: 0x22845b,
    coreDark: 0x3bc48c,
    edgeLight: 0x256b4e,
    edgeDark: 0x94ecc6,
    dot: "#2B9367",
    badge: "bg-[#E5F5ED] dark:bg-[#193026] text-[#1D734F] dark:text-[#7CE0B5]",
  },
  none: {
    label: "新考点",
    shellLight: 0xe3eae8,
    shellDark: 0x263132,
    coreLight: 0x4b7f7d,
    coreDark: 0x73ccc8,
    edgeLight: 0x356462,
    edgeDark: 0xb6e7e5,
    dot: "#3F7F7D",
    badge: "bg-[#EBF4F4] dark:bg-[#1E2E30] text-[#326664] dark:text-[#73CCC8]",
  },
};

const RELATION_META: Record<
  EdgeRelationType,
  { label: string; hexLight: number; hexDark: number; dot: string }
> = {
  contains: { label: "考纲层级", hexLight: 0x94969e, hexDark: 0x5c5e66, dot: "#8A8B92" },
  contrasts: { label: "易混对比", hexLight: 0xc8524a, hexDark: 0xf0857e, dot: "#C8524A" },
  causes: { label: "因果推导", hexLight: 0x8e7442, hexDark: 0xd4b678, dot: "#8E7442" },
  mnemonic_group: { label: "口诀同组", hexLight: 0x6d7b57, hexDark: 0xa8ba8c, dot: "#6D7B57" },
  relates: { label: "交叉关联", hexLight: 0x2d8b74, hexDark: 0x5cd6b6, dot: "#2D8B74" },
};

interface SimLink {
  id: string;
  sourceId: number;
  targetId: number;
  relationType: EdgeRelationType;
  label: string;
  isHierarchy: boolean;
}

interface SimBody {
  id: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseRadius: number;
  degree: number;
  pinned: boolean;
}

/**
 * 程序化工作室柔光箱 + 棱镜环境贴图（100% 离线零外链，彻底消除 WebGL 廉价塑料高光点）：
 * - 顶面柔光暖棚 + 左侧午后暖窗光条 + 右侧蓝紫棱镜光板 + 底部冰青补光反射面
 * - 通过 PMREMGenerator 预滤为物理级镜面反射环境，令多面晶雕呈现博物馆级切面光泽
 */
function createStudioEnvMap(renderer: THREE.WebGLRenderer, isDark: boolean): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(isDark ? 0x111216 : 0xf7f7f4);

  const panels: Array<{
    size: [number, number];
    pos: [number, number, number];
    color: number;
    mult: number;
  }> = isDark
    ? [
        { size: [22, 22], pos: [0, 15, 0], color: 0xe8ecff, mult: 2.0 },
        { size: [12, 22], pos: [-15, 5, 9], color: 0xffe4c4, mult: 2.2 },
        { size: [14, 20], pos: [15, 6, 8], color: 0x7a88ff, mult: 2.8 },
        { size: [16, 12], pos: [5, -11, -14], color: 0x5ad8ee, mult: 2.4 },
        { size: [14, 8], pos: [0, 7, 16], color: 0xffffff, mult: 1.4 },
      ]
    : [
        { size: [24, 24], pos: [0, 15, 0], color: 0xfffaf2, mult: 2.1 },
        { size: [12, 22], pos: [-15, 6, 10], color: 0xfff1dc, mult: 2.5 },
        { size: [14, 20], pos: [15, 6, 7], color: 0x8694ff, mult: 2.6 },
        { size: [16, 12], pos: [6, -10, -14], color: 0x76e2f2, mult: 2.1 },
        { size: [14, 8], pos: [0, 6, 16], color: 0xffffff, mult: 1.7 },
      ];

  const disposables: Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }> = [];
  for (const p of panels) {
    const geo = new THREE.PlaneGeometry(p.size[0], p.size[1]);
    const c = new THREE.Color(p.color).multiplyScalar(p.mult);
    const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    disposables.push({ geo, mat });
  }

  const rt = pmrem.fromScene(envScene, 0.032);
  disposables.forEach((d) => {
    d.geo.dispose();
    d.mat.dispose();
  });
  pmrem.dispose();
  return rt;
}

/** 构造真 3D 球面层级辐射扩散坐标（黄金角球面主干 + 3D 锥面分支放射，立体纵深分明） */
function buildInitialPositions(nodes: GraphNode[]): Map<number, THREE.Vector3> {
  const map = new Map<number, THREE.Vector3>();
  const roots = nodes.filter((n) => !n.parent_id || !nodes.some((p) => p.id === n.parent_id));
  const childrenMap = new Map<number, GraphNode[]>();

  for (const n of nodes) {
    if (n.parent_id) {
      const list = childrenMap.get(n.parent_id) ?? [];
      list.push(n);
      childrenMap.set(n.parent_id, list);
    }
  }

  const rootCount = Math.max(roots.length, 1);
  const rootRadius = rootCount === 1 ? 0 : 6.6;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // 在给定法向周边的 3D 球冠/锥面做立体分支扩散
  const placeBranchRing3D = (
    parentPos: THREE.Vector3,
    outwardDir: THREE.Vector3,
    items: GraphNode[],
    baseDist: number,
    coneSpread: number,
    depth: number
  ) => {
    const dir = outwardDir.lengthSq() > 0.001 ? outwardDir.clone().normalize() : new THREE.Vector3(0, 1, 0);
    const refUp = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const tangentA = new THREE.Vector3().crossVectors(dir, refUp).normalize();
    const tangentB = new THREE.Vector3().crossVectors(dir, tangentA).normalize();

    items.forEach((child, idx) => {
      const frac = items.length === 1 ? 0.5 : idx / items.length;
      const azimuth = frac * Math.PI * 2 + depth * 0.75;
      // 交错高低仰角，确保子分支真正沿 3D 立体球冠散开而非共面
      const elev = coneSpread * (0.62 + 0.38 * ((idx % 3) / 2));
      const sinE = Math.sin(elev);
      const cosE = Math.cos(elev);
      const branchDir = new THREE.Vector3()
        .addScaledVector(dir, cosE)
        .addScaledVector(tangentA, Math.cos(azimuth) * sinE)
        .addScaledVector(tangentB, Math.sin(azimuth) * sinE)
        .normalize();

      const dist = baseDist + (idx % 2) * 0.72;
      const pos = parentPos.clone().addScaledVector(branchDir, dist);
      map.set(child.id, pos);

      const nextKids = childrenMap.get(child.id) ?? [];
      if (nextKids.length > 0 && depth < 4) {
        placeBranchRing3D(pos, branchDir, nextKids, Math.max(2.3, baseDist * 0.68), Math.min(1.12, coneSpread + 0.12), depth + 1);
      }
    });
  };

  roots.forEach((root, idx) => {
    let rootPos: THREE.Vector3;
    let outDir: THREE.Vector3;
    if (rootCount === 1) {
      rootPos = new THREE.Vector3(0, 0, 0);
      outDir = new THREE.Vector3(0, 1, 0);
    } else {
      // Fibonacci 3D 球面均匀分布，避免所有主节点挤在单一水平面上
      const yNorm = 1 - ((idx + 0.5) / rootCount) * 2;
      const ringR = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const theta = goldenAngle * idx;
      outDir = new THREE.Vector3(Math.cos(theta) * ringR, yNorm * 0.72, Math.sin(theta) * ringR).normalize();
      rootPos = outDir.clone().multiplyScalar(rootRadius);
    }
    map.set(root.id, rootPos);

    const kids = childrenMap.get(root.id) ?? [];
    if (kids.length > 0) {
      if (rootCount === 1) {
        // 单根学科图谱：子节点直接按 3D Fibonacci 球面全向扩散
        kids.forEach((kid, kIdx) => {
          const yNorm = 1 - ((kIdx + 0.5) / Math.max(kids.length, 1)) * 2;
          const r = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
          const th = goldenAngle * kIdx;
          const kDir = new THREE.Vector3(Math.cos(th) * r, yNorm * 0.82, Math.sin(th) * r).normalize();
          const kPos = kDir.clone().multiplyScalar(4.4 + (kIdx % 2) * 0.85);
          map.set(kid.id, kPos);
          const gKids = childrenMap.get(kid.id) ?? [];
          if (gKids.length > 0) {
            placeBranchRing3D(kPos, kDir, gKids, 2.75, 0.92, 2);
          }
        });
      } else {
        placeBranchRing3D(rootPos, outDir, kids, 3.85, 0.88, 1);
      }
    }
  });

  nodes.forEach((n, idx) => {
    if (!map.has(n.id)) {
      const yNorm = 1 - ((idx + 0.5) / Math.max(nodes.length, 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const th = goldenAngle * idx;
      map.set(n.id, new THREE.Vector3(Math.cos(th) * r * 5.6, yNorm * 4.2, Math.sin(th) * r * 5.6));
    }
  });

  return map;
}

/** 极柔和光学氛围背光贴图 */
function createGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,0.72)");
  grad.addColorStop(0.28, "rgba(255,255,255,0.34)");
  grad.addColorStop(0.62, "rgba(255,255,255,0.08)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** 创建精细星盘虚线轨道几何 */
function createDashedCircleGeometry(radius: number, segments = 72): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

/** 计算节点 BFS N-跳邻域 */
function computeNeighborhood(
  centerId: number | null,
  depth: 1 | 2,
  adjacency: Map<number, Set<number>>
): Set<number> {
  const visited = new Set<number>();
  if (centerId === null) return visited;
  visited.add(centerId);
  let frontier = [centerId];
  for (let d = 0; d < depth; d++) {
    const next: number[] = [];
    for (const id of frontier) {
      const neighbors = adjacency.get(id);
      if (!neighbors) continue;
      for (const nb of neighbors) {
        if (!visited.has(nb)) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    frontier = next;
  }
  return visited;
}

/** iOS 风格紧凑切换开关 */
function MiniSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between py-1 text-[12px] text-[#3A342E] dark:text-[#D9D1C7] hover:text-[#171615] dark:hover:text-white transition-colors"
    >
      <span>{label}</span>
      <span
        className={`relative inline-flex h-[18px] w-[32px] items-center rounded-full transition-colors ${
          checked ? "bg-[#2D8B74] dark:bg-[#5CD6B6]" : "bg-[#DDDDD8] dark:bg-[#2E3038]"
        }`}
      >
        <motion.span
          layout
          transition={{ type: "spring", stiffness: 560, damping: 34 }}
          className={`inline-block h-[14px] w-[14px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.25)] ${
            checked ? "ml-[16px]" : "ml-[2px]"
          }`}
        />
      </span>
    </button>
  );
}

/**
 * Obsidian × 博物馆级多面晶雕 3D 知识图谱引擎：
 * - 程序化工作室柔光箱 + 棱镜 PMREM 环境反射，彻底告别塑料球高光
 * - 按层级定制建筑多面晶雕形态（八面钻晶 / 二十面晶雕 / 十二面矿晶）+ 悬浮反向自转宝石晶核 + 精密金属棱边
 * - 聚焦展开瑞士天文星盘细环与四向钻标 + 虚线经纬轨，取代笨重黑圈
 * - 实时 3D 力导向弹簧仿真（可拖拽节点弹性牵引相邻星团）+ 邻域聚光灯 + 边界裁切光导曲边与流光棱镖
 */
export function KnowledgeGraph3D({
  nodes,
  edges,
  selectedNodeId,
  viewMode,
  onChangeViewMode,
  onSelectNode,
  onClearSelection,
  tall = false,
}: KnowledgeGraph3DProps) {
  const isDark = useThemeStore((s) => s.mode === "dark");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const labelElsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [settings, setSettings] = useState<GraphSettings>(DEFAULT_SETTINGS);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openSection, setOpenSection] = useState<"filters" | "display" | "forces">("display");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [localDepth, setLocalDepth] = useState<LocalDepth>("all");
  const [fullscreen, setFullscreen] = useState(false);
  const [enabledUrgencies, setEnabledUrgencies] = useState<Set<UrgencyKey>>(
    () => new Set<UrgencyKey>(["overdue", "due_soon", "normal", "none"])
  );
  const [enabledRelations, setEnabledRelations] = useState<Set<EdgeRelationType>>(
    () => new Set<EdgeRelationType>(["contains", "contrasts", "causes", "mnemonic_group", "relates"])
  );

  const camApiRef = useRef<{
    fitAll: () => void;
    zoomBy: (delta: number) => void;
    flyToNode: (id: number) => void;
    reheat: (amount?: number) => void;
  } | null>(null);

  const { allLinks, adjacency, degreeMap, nodeById } = useMemo(() => {
    const idSet = new Set(nodes.map((n) => n.id));
    const mapById = new Map<number, GraphNode>();
    const adj = new Map<number, Set<number>>();
    const deg = new Map<number, number>();
    const links: SimLink[] = [];

    for (const n of nodes) {
      mapById.set(n.id, n);
      adj.set(n.id, new Set());
      deg.set(n.id, 0);
    }

    const addEdge = (
      id: string,
      sourceId: number,
      targetId: number,
      relationType: EdgeRelationType,
      label: string,
      isHierarchy: boolean
    ) => {
      if (!idSet.has(sourceId) || !idSet.has(targetId) || sourceId === targetId) return;
      links.push({ id, sourceId, targetId, relationType, label, isHierarchy });
      adj.get(sourceId)?.add(targetId);
      adj.get(targetId)?.add(sourceId);
      deg.set(sourceId, (deg.get(sourceId) ?? 0) + 1);
      deg.set(targetId, (deg.get(targetId) ?? 0) + 1);
    };

    for (const n of nodes) {
      if (n.parent_id && idSet.has(n.parent_id)) {
        addEdge(`hier-${n.parent_id}-${n.id}`, n.parent_id, n.id, "contains", "", true);
      }
    }
    for (const e of edges) {
      addEdge(`edge-${e.id}`, e.source_node_id, e.target_node_id, e.relation_type, e.label, false);
    }

    return { allLinks: links, adjacency: adj, degreeMap: deg, nodeById: mapById };
  }, [nodes, edges]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<number>();
    const matched = new Set<number>();
    for (const n of nodes) {
      if (n.title.toLowerCase().includes(q) || n.summary_md.toLowerCase().includes(q)) {
        matched.add(n.id);
      }
    }
    return matched;
  }, [nodes, searchQuery]);

  const searchDropdownNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return nodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.summary_md.toLowerCase().includes(q))
      .slice(0, 6);
  }, [nodes, searchQuery]);

  const liveRef = useRef({
    selectedNodeId,
    hoveredId,
    isDark,
    settings,
    searchQuery,
    searchMatches,
    localDepth,
    enabledUrgencies,
    enabledRelations,
    onSelectNode,
  });
  liveRef.current = {
    selectedNodeId,
    hoveredId,
    isDark,
    settings,
    searchQuery,
    searchMatches,
    localDepth,
    enabledUrgencies,
    enabledRelations,
    onSelectNode,
  };

  useEffect(() => {
    if (selectedNodeId !== null) {
      camApiRef.current?.flyToNode(selectedNodeId);
    }
  }, [selectedNodeId]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const updateSetting = useCallback(
    <K extends keyof GraphSettings>(key: K, val: GraphSettings[K], shouldReheat = false) => {
      setSettings((prev) => ({ ...prev, [key]: val }));
      if (shouldReheat) camApiRef.current?.reheat(0.55);
    },
    []
  );

  const toggleUrgency = (u: UrgencyKey) => {
    setEnabledUrgencies((prev) => {
      const next = new Set(prev);
      if (next.has(u) && next.size > 1) next.delete(u);
      else next.add(u);
      return next;
    });
  };

  const toggleRelation = (r: EdgeRelationType) => {
    setEnabledRelations((prev) => {
      const next = new Set(prev);
      if (next.has(r) && next.size > 1) next.delete(r);
      else next.add(r);
      return next;
    });
  };

  const cycleLocalDepth = () => {
    setLocalDepth((prev) => (prev === "all" ? 1 : prev === 1 ? 2 : "all"));
  };

  // 核心 WebGL 3D 晶雕力导向图谱引擎
  useEffect(() => {
    if (viewMode !== "3d" || !containerRef.current || nodes.length === 0) return;
    const container = containerRef.current;
    const initW = container.clientWidth || 720;
    const initH = container.clientHeight || 560;

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(liveRef.current.isDark ? 0x131211 : 0xf4efe7, liveRef.current.isDark ? 0.016 : 0.01);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(45, initW / initH, 0.1, 220);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // 预生成明/暗双态工作室柔光棚 PMREM 反射贴图（零闪烁即时换肤）
    const envLightRT = createStudioEnvMap(renderer, false);
    const envDarkRT = createStudioEnvMap(renderer, true);
    scene.environment = liveRef.current.isDark ? envDarkRT.texture : envLightRT.texture;

    // 雕塑级三点柔光照明（大面积漫射 + 蓝紫侧逆光，杜绝刺眼塑料反光点）
    const hemiLight = new THREE.HemisphereLight(0xfff9f0, 0xb8aec2, 1.05);
    scene.add(hemiLight);
    const keyLight = new THREE.DirectionalLight(0xfff4e4, 1.15);
    keyLight.position.set(14, 22, 12);
    scene.add(keyLight);
    const prismLight = new THREE.DirectionalLight(0x7c8aff, 0.85);
    prismLight.position.set(-16, 8, -10);
    scene.add(prismLight);

    // 1. 精密建筑极坐标星盘底座
    const stageGroup = new THREE.Group();
    stageGroup.position.y = -6.8;
    const stageMats: THREE.LineBasicMaterial[] = [];
    const stageGeos: THREE.BufferGeometry[] = [];
    [4.6, 9.2, 13.8].forEach((r, idx) => {
      const pts: THREE.Vector3[] = [];
      const segs = 96;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      const m = new THREE.LineBasicMaterial({
        color: 0x8b8175,
        transparent: true,
        opacity: idx === 1 ? 0.13 : 0.075,
      });
      stageGeos.push(g);
      stageMats.push(m);
      stageGroup.add(new THREE.Line(g, m));
    });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(Math.cos(a) * -14, 0, Math.sin(a) * -14),
        new THREE.Vector3(Math.cos(a) * 14, 0, Math.sin(a) * 14),
      ]);
      const m = new THREE.LineBasicMaterial({ color: 0x8b8175, transparent: true, opacity: 0.06 });
      stageGeos.push(g);
      stageMats.push(m);
      stageGroup.add(new THREE.Line(g, m));
    }
    scene.add(stageGroup);

    // 2. 极轻漂浮氛围微尘
    const dustCount = 160;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 56;
      dustPositions[i * 3 + 1] = (Math.random() - 0.5) * 32;
      dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 56;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xa09588,
      size: 0.085,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const dustField = new THREE.Points(dustGeo, dustMat);
    scene.add(dustField);

    // 3. 初始化 3D 力导向物理节点
    const seedPositions = buildInitialPositions(nodes);
    const bodies: SimBody[] = [];
    const bodyById = new Map<number, SimBody>();
    for (const n of nodes) {
      const deg = degreeMap.get(n.id) ?? 0;
      const baseRadius =
        (n.level === 1 ? 0.52 : n.level === 2 ? 0.38 : 0.32) +
        Math.min(deg, 8) * 0.036 +
        Math.min(n.weight, 10) * 0.018;
      const body: SimBody = {
        id: n.id,
        pos: (seedPositions.get(n.id) ?? new THREE.Vector3()).clone(),
        vel: new THREE.Vector3(),
        baseRadius,
        degree: deg,
        pinned: false,
      };
      bodies.push(body);
      bodyById.set(n.id, body);
    }

    // 共享建筑晶雕几何体（按知识层级区隔形态：八面钻晶 / 二十面晶雕 / 十二面矿晶）
    const octShellGeo = new THREE.OctahedronGeometry(1.08, 0);
    const icoShellGeo = new THREE.IcosahedronGeometry(0.98, 0);
    const dodShellGeo = new THREE.DodecahedronGeometry(0.92, 0);

    const octEdgesGeo = new THREE.EdgesGeometry(octShellGeo);
    const icoEdgesGeo = new THREE.EdgesGeometry(icoShellGeo);
    const dodEdgesGeo = new THREE.EdgesGeometry(dodShellGeo);

    const innerDiamondGeo = new THREE.OctahedronGeometry(0.44, 0);
    const hitGeo = new THREE.SphereGeometry(1.75, 10, 10);

    // 天文星盘细环 + 四向钻标 + 虚线经纬轨 + 六角遗忘预警波纹
    const astrolabeRingGeo = new THREE.TorusGeometry(1.68, 0.013, 12, 96);
    const cardinalPipGeo = new THREE.OctahedronGeometry(0.058, 0);
    const dashedOrbitGeo = createDashedCircleGeometry(2.06, 72);
    const hexRippleGeo = new THREE.RingGeometry(1.36, 1.4, 6);

    // 纤细四棱晶镖箭头 + 彗星流光菱针
    const dartArrowGeo = new THREE.ConeGeometry(0.054, 0.19, 4);
    const sparkGeo = new THREE.OctahedronGeometry(1, 0);
    const glowTex = createGlowTexture();

    interface NodeVisual {
      node: GraphNode;
      body: SimBody;
      group: THREE.Group;
      crystalPivot: THREE.Group;
      shellMesh: THREE.Mesh;
      shellMat: THREE.MeshPhysicalMaterial;
      wireMat: THREE.LineBasicMaterial;
      coreMesh: THREE.Mesh;
      coreMat: THREE.MeshStandardMaterial;
      hitMesh: THREE.Mesh;
      glow: THREE.Sprite;
      glowMat: THREE.SpriteMaterial;
      astrolabeGroup: THREE.Group;
      astrolabeMat: THREE.MeshStandardMaterial;
      pipMat: THREE.MeshBasicMaterial;
      dashedOrbit: THREE.Line;
      dashedOrbitMat: THREE.LineDashedMaterial;
      overdueRing: THREE.Mesh | null;
      overdueRingMat: THREE.MeshBasicMaterial | null;
      curOpacity: number;
      curScale: number;
      curAstrolabe: number;
      spinSeed: number;
    }

    const nodeVisuals: NodeVisual[] = [];
    const visualById = new Map<number, NodeVisual>();
    const hitMeshes: THREE.Object3D[] = [];
    const visualByHit = new Map<THREE.Object3D, NodeVisual>();

    for (const node of nodes) {
      const body = bodyById.get(node.id)!;
      const group = new THREE.Group();
      group.position.copy(body.pos);

      const meta = URGENCY_META[node.urgency_level];
      const dark = liveRef.current.isDark;

      const shellGeo =
        node.level === 1 ? octShellGeo : node.level === 2 ? icoShellGeo : dodShellGeo;
      const edgeGeo =
        node.level === 1 ? octEdgesGeo : node.level === 2 ? icoEdgesGeo : dodEdgesGeo;

      // 柔和光学氛围背光（底层克制烘托，不糊切面）
      const glowMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: dark ? meta.coreDark : meta.coreLight,
        transparent: true,
        blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
        opacity: dark ? 0.28 : 0.14,
      });
      const glow = new THREE.Sprite(glowMat);
      glow.scale.setScalar(3.3);
      glow.renderOrder = 0;
      group.add(glow);

      // 悬浮多面晶雕旋转骨架
      const crystalPivot = new THREE.Group();
      group.add(crystalPivot);

      // Layer 1：悬浮在晶雕内部的发光宝石钻核（反向自转，呈现通透纵深）
      const coreMat = new THREE.MeshStandardMaterial({
        color: dark ? meta.coreDark : meta.coreLight,
        emissive: dark ? meta.coreDark : meta.coreLight,
        emissiveIntensity: dark ? 0.85 : 0.45,
        roughness: 0.18,
        metalness: 0.42,
        flatShading: true,
        transparent: true,
        opacity: 1,
      });
      const coreMesh = new THREE.Mesh(innerDiamondGeo, coreMat);
      coreMesh.renderOrder = 1;
      crystalPivot.add(coreMesh);

      // Layer 2：半透虹彩多面矿晶外壳（flatShading + PMREM 柔光棚折射 + 虹彩镀膜，零塑料高光点！）
      const shellMat = new THREE.MeshPhysicalMaterial({
        color: dark ? meta.shellDark : meta.shellLight,
        emissive: dark ? meta.coreDark : meta.coreLight,
        emissiveIntensity: 0.06,
        roughness: 0.16,
        metalness: 0.1,
        iridescence: 0.92,
        iridescenceIOR: 1.42,
        iridescenceThicknessRange: [190, 480],
        envMapIntensity: 1.75,
        flatShading: true,
        transparent: true,
        opacity: 0.62,
        side: THREE.FrontSide,
        depthWrite: false,
      });
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      shellMesh.renderOrder = 2;
      crystalPivot.add(shellMesh);

      // Layer 3：精密金属/矿物棱边线框（赋予每道切面珠宝级清晰锐度）
      const wireMat = new THREE.LineBasicMaterial({
        color: dark ? meta.edgeDark : meta.edgeLight,
        transparent: true,
        opacity: dark ? 0.65 : 0.48,
      });
      const wireMesh = new THREE.LineSegments(edgeGeo, wireMat);
      wireMesh.scale.setScalar(1.004);
      wireMesh.renderOrder = 3;
      crystalPivot.add(wireMesh);

      // 宽容不可见交互检测球体
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      group.add(hitMesh);
      hitMeshes.push(hitMesh);

      // Layer 4：瑞士精密天文星盘环（选中/悬停时轻盈绽放，取代粗黑圈）
      const astrolabeGroup = new THREE.Group();
      astrolabeGroup.rotation.x = Math.PI / 2.5;
      astrolabeGroup.scale.setScalar(0.001);
      group.add(astrolabeGroup);

      const astrolabeMat = new THREE.MeshStandardMaterial({
        color: dark ? 0xe7dfd4 : 0x453f38,
        metalness: 0.82,
        roughness: 0.24,
        envMapIntensity: 1.6,
        transparent: true,
        opacity: 0,
      });
      const primaryRing = new THREE.Mesh(astrolabeRingGeo, astrolabeMat);
      primaryRing.renderOrder = 4;
      astrolabeGroup.add(primaryRing);

      // 四向精密钻标刻点
      const pipMat = new THREE.MeshBasicMaterial({
        color: dark ? meta.coreDark : meta.coreLight,
        transparent: true,
        opacity: 0,
      });
      const pipOffsets: Array<[number, number, number]> = [
        [1.68, 0, 0],
        [-1.68, 0, 0],
        [0, 1.68, 0],
        [0, -1.68, 0],
      ];
      pipOffsets.forEach(([px, py, pz]) => {
        const pip = new THREE.Mesh(cardinalPipGeo, pipMat);
        pip.position.set(px, py, pz);
        pip.renderOrder = 4;
        astrolabeGroup.add(pip);
      });

      // 外圈斜倾虚线星轨
      const dashedOrbitMat = new THREE.LineDashedMaterial({
        color: dark ? meta.edgeDark : meta.coreLight,
        dashSize: 0.24,
        gapSize: 0.16,
        transparent: true,
        opacity: 0,
      });
      const dashedOrbit = new THREE.Line(dashedOrbitGeo, dashedOrbitMat);
      dashedOrbit.computeLineDistances();
      dashedOrbit.rotation.x = -Math.PI / 3.1;
      dashedOrbit.rotation.y = 0.55;
      dashedOrbit.scale.setScalar(0.001);
      dashedOrbit.renderOrder = 4;
      group.add(dashedOrbit);

      // 遗忘预警专属细六角星纹呼吸环
      let overdueRing: THREE.Mesh | null = null;
      let overdueRingMat: THREE.MeshBasicMaterial | null = null;
      if (node.urgency_level === "overdue") {
        overdueRingMat = new THREE.MeshBasicMaterial({
          color: dark ? meta.coreDark : meta.coreLight,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.36,
          depthWrite: false,
        });
        overdueRing = new THREE.Mesh(hexRippleGeo, overdueRingMat);
        group.add(overdueRing);
      }

      group.scale.setScalar(body.baseRadius);
      scene.add(group);

      const vis: NodeVisual = {
        node,
        body,
        group,
        crystalPivot,
        shellMesh,
        shellMat,
        wireMat,
        coreMesh,
        coreMat,
        hitMesh,
        glow,
        glowMat,
        astrolabeGroup,
        astrolabeMat,
        pipMat,
        dashedOrbit,
        dashedOrbitMat,
        overdueRing,
        overdueRingMat,
        curOpacity: 1,
        curScale: body.baseRadius,
        curAstrolabe: 0,
        spinSeed: (node.id % 11) * 0.57,
      };
      nodeVisuals.push(vis);
      visualById.set(node.id, vis);
      visualByHit.set(hitMesh, vis);
    }

    // 4. 边界裁切纤细曲边 + 四棱晶镖箭头 + 彗星流光菱针
    const CURVE_SEGMENTS = 24;
    interface EdgeVisual {
      link: SimLink;
      source: SimBody;
      target: SimBody;
      line: THREE.Line;
      geo: THREE.BufferGeometry;
      posAttr: Float32Array;
      mat: THREE.LineBasicMaterial;
      arrow: THREE.Mesh;
      arrowMat: THREE.MeshBasicMaterial;
      spark: THREE.Mesh;
      sparkMat: THREE.MeshBasicMaterial;
      curveSign: number;
      flowOffset: number;
      flowSpeed: number;
      curOpacity: number;
    }

    const edgeVisuals: EdgeVisual[] = [];
    allLinks.forEach((link, idx) => {
      const source = bodyById.get(link.sourceId);
      const target = bodyById.get(link.targetId);
      if (!source || !target) return;

      const posAttr = new Float32Array((CURVE_SEGMENTS + 1) * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(posAttr, 3));

      const relMeta = RELATION_META[link.relationType];
      const initHex = liveRef.current.isDark ? relMeta.hexDark : relMeta.hexLight;

      const mat = new THREE.LineBasicMaterial({
        color: initHex,
        transparent: true,
        opacity: link.isHierarchy ? 0.34 : 0.64,
      });
      const line = new THREE.Line(geo, mat);
      scene.add(line);

      const arrowMat = new THREE.MeshBasicMaterial({
        color: initHex,
        transparent: true,
        opacity: link.isHierarchy ? 0.35 : 0.82,
      });
      const arrow = new THREE.Mesh(dartArrowGeo, arrowMat);
      scene.add(arrow);

      const sparkMat = new THREE.MeshBasicMaterial({
        color: initHex,
        transparent: true,
        opacity: 0.88,
      });
      const spark = new THREE.Mesh(sparkGeo, sparkMat);
      scene.add(spark);

      edgeVisuals.push({
        link,
        source,
        target,
        line,
        geo,
        posAttr,
        mat,
        arrow,
        arrowMat,
        spark,
        sparkMat,
        curveSign: idx % 2 === 0 ? 1 : -1,
        flowOffset: (idx * 0.21) % 1,
        flowSpeed: 0.22 + (idx % 4) * 0.04,
        curOpacity: 0.45,
      });
    });

    // 5. 物理仿真步进
    let simAlpha = 0.85;
    const tmpDiff = new THREE.Vector3();
    const tmpClipA = new THREE.Vector3();
    const tmpClipB = new THREE.Vector3();
    const tmpMid = new THREE.Vector3();
    const tmpCtrl = new THREE.Vector3();
    const tmpTangent = new THREE.Vector3();
    const tmpPt = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);

    const stepPhysics = () => {
      if (simAlpha < 0.0025) return;
      const cfg = liveRef.current.settings;
      const repel = cfg.repelForce;
      const linkDist = cfg.linkDistance;
      const centerK = cfg.centerForce * 0.028;

      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        if (a.pinned) continue;
        a.vel.x += -a.pos.x * centerK * simAlpha;
        a.vel.y += -a.pos.y * centerK * 1.45 * simAlpha;
        a.vel.z += -a.pos.z * centerK * simAlpha;

        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          tmpDiff.subVectors(a.pos, b.pos);
          const distSq = tmpDiff.lengthSq() + 0.42;
          const dist = Math.sqrt(distSq);
          const force = (repel * 0.095 * simAlpha) / distSq;
          tmpDiff.multiplyScalar(force / dist);
          if (!a.pinned) a.vel.add(tmpDiff);
          if (!b.pinned) b.vel.sub(tmpDiff);
        }
      }

      for (const ev of edgeVisuals) {
        const a = ev.source;
        const b = ev.target;
        tmpDiff.subVectors(b.pos, a.pos);
        const dist = tmpDiff.length() || 0.001;
        const targetDist = ev.link.isHierarchy ? linkDist * 0.88 : linkDist * 1.16;
        const stiffness = ev.link.isHierarchy ? 0.042 : 0.026;
        const pull = (dist - targetDist) * stiffness * simAlpha;
        tmpDiff.multiplyScalar(pull / dist);
        if (!a.pinned) a.vel.add(tmpDiff);
        if (!b.pinned) b.vel.sub(tmpDiff);
      }

      for (const b of bodies) {
        if (b.pinned) {
          b.vel.set(0, 0, 0);
          continue;
        }
        b.vel.multiplyScalar(0.84);
        const speed = b.vel.length();
        if (speed > 0.65) b.vel.multiplyScalar(0.65 / speed);
        b.pos.add(b.vel);
      }

      simAlpha *= 0.986;
    };

    // 6. 惯性阻尼轨道相机 + 右键平移 + 3D 节点实时弹性拖拽
    const targetLookAt = new THREE.Vector3(0, 0, 0);
    const desiredLookAt = new THREE.Vector3(0, 0, 0);
    let theta = 0.68;
    let phi = 1.14;
    let velTheta = 0;
    let velPhi = 0;
    let radiusDist = 18.5;
    let desiredRadius = 18.5;

    let interactionMode: "none" | "orbit" | "pan" | "drag-node" = "none";
    let draggedVisual: NodeVisual | null = null;
    const dragPlane = new THREE.Plane();
    const dragIntersect = new THREE.Vector3();
    let pointerDownX = 0;
    let pointerDownY = 0;
    let lastX = 0;
    let lastY = 0;
    let dragMoved = false;

    const initialSel = liveRef.current.selectedNodeId;
    if (initialSel && bodyById.has(initialSel)) {
      desiredLookAt.copy(bodyById.get(initialSel)!.pos);
      desiredRadius = 10.5;
    }

    camApiRef.current = {
      fitAll: () => {
        desiredLookAt.set(0, 0, 0);
        desiredRadius = 18.5;
        velTheta = 0;
        velPhi = 0;
      },
      zoomBy: (delta: number) => {
        desiredRadius = Math.max(5.0, Math.min(34, desiredRadius + delta));
      },
      flyToNode: (id: number) => {
        const b = bodyById.get(id);
        if (!b) return;
        desiredLookAt.copy(b.pos);
        desiredRadius = Math.min(desiredRadius, 10.2);
      },
      reheat: (amount = 0.85) => {
        simAlpha = Math.max(simAlpha, amount);
      },
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const updatePointer = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const activePointers = new Map<number, { x: number; y: number }>();
    let pinching = false;
    let lastPinchDist = 0;
    const getPinchDist = () => {
      const pts = Array.from(activePointers.values());
      return pts.length >= 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onPointerDown = (e: PointerEvent) => {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size >= 2) {
        pinching = true;
        interactionMode = "none";
        lastPinchDist = getPinchDist();
        dragMoved = true;
        return;
      }
      updatePointer(e.clientX, e.clientY);
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      dragMoved = false;

      if (e.button === 2 || e.shiftKey) {
        interactionMode = "pan";
        renderer.domElement.style.cursor = "move";
        return;
      }

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const vis = visualByHit.get(hits[0].object);
        if (vis && vis.curOpacity > 0.12) {
          interactionMode = "drag-node";
          draggedVisual = vis;
          vis.body.pinned = true;
          const camDir = new THREE.Vector3();
          camera.getWorldDirection(camDir);
          dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), vis.body.pos);
          renderer.domElement.style.cursor = "grabbing";
          return;
        }
      }

      interactionMode = "orbit";
      velTheta = 0;
      velPhi = 0;
      renderer.domElement.style.cursor = "grabbing";
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (pinching && activePointers.size >= 2) {
        const nextDist = getPinchDist();
        if (lastPinchDist > 0 && nextDist > 0) {
          desiredRadius = Math.max(5.0, Math.min(34, desiredRadius + (lastPinchDist - nextDist) * 0.045));
        }
        lastPinchDist = nextDist;
        return;
      }
      updatePointer(e.clientX, e.clientY);
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 4) {
        dragMoved = true;
      }

      if (interactionMode === "orbit") {
        const dT = -dx * 0.0068;
        const dP = -dy * 0.0068;
        theta += dT;
        phi = Math.max(0.16, Math.min(Math.PI - 0.16, phi + dP));
        velTheta = dT * 0.84;
        velPhi = dP * 0.84;
        lastX = e.clientX;
        lastY = e.clientY;
      } else if (interactionMode === "pan") {
        const panScale = radiusDist * 0.00145;
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
        desiredLookAt.addScaledVector(right, -dx * panScale);
        desiredLookAt.addScaledVector(up, dy * panScale);
        lastX = e.clientX;
        lastY = e.clientY;
      } else if (interactionMode === "drag-node" && draggedVisual) {
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(dragPlane, dragIntersect)) {
          draggedVisual.body.pos.lerp(dragIntersect, 0.55);
          simAlpha = Math.max(simAlpha, 0.42);
        }
        lastX = e.clientX;
        lastY = e.clientY;
      } else {
        if (e.pointerType === "touch") return;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(hitMeshes, false);
        const hitVis = hits.length > 0 ? visualByHit.get(hits[0].object) : undefined;
        if (hitVis && hitVis.curOpacity > 0.12) {
          setHoveredId((prev) => (prev === hitVis.node.id ? prev : hitVis.node.id));
          renderer.domElement.style.cursor = "pointer";
        } else {
          setHoveredId((prev) => (prev === null ? prev : null));
          renderer.domElement.style.cursor = "grab";
        }
      }
    };

    const onPointerUp = (e?: PointerEvent) => {
      if (e) activePointers.delete(e.pointerId);
      if (activePointers.size < 2) {
        pinching = false;
        lastPinchDist = 0;
      }
      if (interactionMode === "drag-node" && draggedVisual) {
        const clickedNode = draggedVisual.node;
        const wasClick = !dragMoved;
        draggedVisual.body.pinned = false;
        draggedVisual = null;
        if (wasClick) {
          const b = bodyById.get(clickedNode.id);
          if (b) {
            desiredLookAt.copy(b.pos);
            desiredRadius = Math.min(desiredRadius, 9.8);
          }
          liveRef.current.onSelectNode(clickedNode);
        } else {
          simAlpha = Math.max(simAlpha, 0.35);
        }
      }
      interactionMode = "none";
      renderer.domElement.style.cursor = "grab";
    };

    const onDoubleClick = () => {
      camApiRef.current?.fitAll();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      desiredRadius = Math.max(5.0, Math.min(34, desiredRadius + e.deltaY * 0.011));
    };

    renderer.domElement.style.touchAction = "none";
    renderer.domElement.addEventListener("contextmenu", onContextMenu);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("dblclick", onDoubleClick);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // 7. 60fps 主渲染与材质插值循环
    let rafId = 0;
    const clock = new THREE.Clock();
    const projVec = new THREE.Vector3();
    const colTmp = new THREE.Color();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const live = liveRef.current;
      const cfg = live.settings;
      const dark = live.isDark;
      const isCeramicMode = cfg.nodeStyle === "ceramic";

      stepPhysics();

      if (interactionMode === "none") {
        if (cfg.autoRotate) theta += 0.001;
        theta += velTheta;
        phi = Math.max(0.2, Math.min(Math.PI - 0.2, phi + velPhi));
        velTheta *= 0.91;
        velPhi *= 0.91;
      }

      targetLookAt.lerp(desiredLookAt, 0.085);
      radiusDist += (desiredRadius - radiusDist) * 0.085;

      camera.position.set(
        targetLookAt.x + radiusDist * Math.sin(phi) * Math.cos(theta),
        targetLookAt.y + radiusDist * Math.cos(phi),
        targetLookAt.z + radiusDist * Math.sin(phi) * Math.sin(theta)
      );
      camera.lookAt(targetLookAt);

      // 实时同步明暗双态工作室环境贴图与照明（零重建闪烁）
      scene.environment = dark ? envDarkRT.texture : envLightRT.texture;
      fog.color.setHex(dark ? 0x131211 : 0xf4efe7);
      fog.density = dark ? 0.0155 : 0.0095;
      hemiLight.intensity = dark ? 0.85 : 1.15;
      keyLight.intensity = dark ? 1.15 : 1.2;
      prismLight.intensity = dark ? 1.1 : 0.8;

      stageGroup.visible = cfg.showStageGrid;
      stageMats.forEach((m, i) => {
        m.color.setHex(dark ? 0x8c8276 : 0x7c7062);
        m.opacity = i < 3 ? (dark ? 0.13 : 0.12) : dark ? 0.06 : 0.055;
      });
      dustMat.color.setHex(dark ? 0x9aa4c2 : 0xb5a38e);
      dustMat.opacity = dark ? 0.3 : 0.24;
      dustField.rotation.y = t * 0.01;

      const activeFocusId = live.hoveredId ?? live.selectedNodeId;
      const hasSearch = live.searchQuery.trim().length > 0;
      const localHop: 1 | 2 = live.localDepth === 2 ? 2 : 1;
      const focusNeighborhood =
        activeFocusId !== null ? computeNeighborhood(activeFocusId, localHop, adjacency) : null;
      const hardLocalFilter =
        live.localDepth !== "all" && live.selectedNodeId !== null
          ? computeNeighborhood(live.selectedNodeId, live.localDepth, adjacency)
          : null;

      const w = container.clientWidth || 720;
      const h = container.clientHeight || 560;

      // 更新每个晶雕节点 3D 状态 + 60fps 直接 DOM 投影标签
      for (const vis of nodeVisuals) {
        const { node, body } = vis;
        const meta = URGENCY_META[node.urgency_level];

        const isSelected = node.id === live.selectedNodeId;
        const isHovered = node.id === live.hoveredId;
        const isSearchHit = hasSearch && live.searchMatches.has(node.id);
        const passUrgency = live.enabledUrgencies.has(node.urgency_level);
        const passOrphan = cfg.showOrphans || body.degree > 0;
        const passLocal = !hardLocalFilter || hardLocalFilter.has(node.id);
        const isVisibleNode = passUrgency && passOrphan && passLocal;

        let targetOpacity = 1;
        let targetScaleMult = 1;
        let inSpotlight = true;

        if (!isVisibleNode) {
          targetOpacity = 0.0;
          targetScaleMult = 0.01;
          inSpotlight = false;
        } else if (hasSearch) {
          if (isSearchHit || isHovered || isSelected) {
            targetOpacity = 1;
            targetScaleMult = isSearchHit ? 1.24 : 1.15;
            inSpotlight = true;
          } else {
            targetOpacity = 0.13;
            targetScaleMult = 0.84;
            inSpotlight = false;
          }
        } else if (focusNeighborhood) {
          if (isHovered || isSelected) {
            targetOpacity = 1;
            targetScaleMult = 1.24;
            inSpotlight = true;
          } else if (focusNeighborhood.has(node.id)) {
            targetOpacity = 0.96;
            targetScaleMult = 1.07;
            inSpotlight = true;
          } else {
            targetOpacity = 0.14;
            targetScaleMult = 0.84;
            inSpotlight = false;
          }
        }

        const targetScale = body.baseRadius * cfg.nodeScale * targetScaleMult;
        vis.curOpacity += (targetOpacity - vis.curOpacity) * 0.14;
        vis.curScale += (targetScale - vis.curScale) * 0.14;

        const wantAstrolabe = isVisibleNode && (isSelected || isHovered || isSearchHit) ? 1 : 0;
        vis.curAstrolabe += (wantAstrolabe - vis.curAstrolabe) * 0.14;

        // 优雅悬浮律动 + 双层反向自转（晶壳缓旋，内钻核反旋）
        const floatY =
          interactionMode === "drag-node" && draggedVisual === vis
            ? 0
            : Math.sin(t * 1.1 + vis.spinSeed) * 0.055;
        vis.group.position.set(body.pos.x, body.pos.y + floatY, body.pos.z);
        vis.group.scale.setScalar(Math.max(0.001, vis.curScale));
        vis.group.visible = vis.curOpacity > 0.02;

        const spinBoost = isSelected || isHovered ? 2.1 : 1.0;
        vis.crystalPivot.rotation.y = t * 0.24 * spinBoost + vis.spinSeed;
        vis.crystalPivot.rotation.x = Math.sin(t * 0.32 + vis.spinSeed) * 0.18;
        vis.coreMesh.rotation.y = -t * 0.72 * spinBoost;
        vis.coreMesh.rotation.z = t * 0.48;

        // 动态切换「晶体棱雕」vs「素瓷星核」高级材质
        const shellHex = isCeramicMode
          ? dark
            ? 0x2a2725
            : 0xf7f2ea
          : dark
          ? meta.shellDark
          : meta.shellLight;
        const coreHex = dark ? meta.coreDark : meta.coreLight;
        const edgeHex = dark ? meta.edgeDark : meta.edgeLight;

        colTmp.setHex(shellHex);
        vis.shellMat.color.copy(colTmp);
        vis.shellMat.emissive.setHex(coreHex);
        vis.shellMat.roughness = isCeramicMode ? 0.74 : 0.14;
        vis.shellMat.metalness = isCeramicMode ? 0.04 : 0.12;
        vis.shellMat.iridescence = isCeramicMode ? 0.12 : 0.92;
        vis.shellMat.envMapIntensity = isCeramicMode ? 0.95 : 1.85;
        vis.shellMat.depthWrite = isCeramicMode;
        vis.shellMat.opacity = vis.curOpacity * (isCeramicMode ? 0.94 : isSelected || isHovered ? 0.68 : 0.58);
        vis.shellMat.emissiveIntensity =
          isCeramicMode
            ? isSelected || isHovered
              ? 0.16
              : 0.04
            : isSelected || isHovered
            ? dark
              ? 0.22
              : 0.12
            : 0.04;

        // 内部悬浮钻核
        vis.coreMesh.visible = !isCeramicMode;
        vis.coreMat.color.setHex(coreHex);
        vis.coreMat.emissive.setHex(coreHex);
        vis.coreMat.opacity = vis.curOpacity;
        vis.coreMat.emissiveIntensity =
          isSelected || isHovered || isSearchHit
            ? dark
              ? 1.15
              : 0.65
            : inSpotlight
            ? dark
              ? 0.68
              : 0.38
            : 0.12;

        // 精密棱边线框
        vis.wireMat.color.setHex(isSelected ? (dark ? 0xffffff : 0x171615) : edgeHex);
        vis.wireMat.opacity =
          vis.curOpacity *
          (isSelected || isHovered
            ? dark
              ? 0.92
              : 0.78
            : isCeramicMode
            ? dark
              ? 0.55
              : 0.58
            : dark
            ? 0.62
            : 0.45);

        // 克制柔和背光（不淹没切面锐度）
        vis.glowMat.color.setHex(coreHex);
        vis.glowMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        vis.glowMat.opacity =
          vis.curOpacity *
          (isSelected || isHovered || isSearchHit
            ? dark
              ? 0.52
              : 0.24
            : dark
            ? 0.22
            : 0.1);
        vis.glow.scale.setScalar(isSelected || isHovered ? 3.8 : 2.8);

        // 天文星盘细环 + 虚线经纬轨展开
        if (vis.curAstrolabe > 0.02) {
          vis.astrolabeGroup.visible = true;
          vis.dashedOrbit.visible = true;
          vis.astrolabeGroup.scale.setScalar(vis.curAstrolabe);
          vis.dashedOrbit.scale.setScalar(vis.curAstrolabe);
          vis.astrolabeGroup.rotation.z = t * 0.36 + vis.spinSeed;
          vis.dashedOrbit.rotation.z = -t * 0.28;
          vis.astrolabeMat.color.setHex(dark ? 0xe9e1d5 : 0x423b34);
          vis.astrolabeMat.opacity = vis.curAstrolabe * (isSelected ? 0.88 : 0.62);
          vis.pipMat.color.setHex(coreHex);
          vis.pipMat.opacity = vis.curAstrolabe * 0.95;
          vis.dashedOrbitMat.color.setHex(edgeHex);
          vis.dashedOrbitMat.opacity = vis.curAstrolabe * (dark ? 0.6 : 0.48);
        } else {
          vis.astrolabeGroup.visible = false;
          vis.dashedOrbit.visible = false;
        }

        // 遗忘预警六角细纹慢波纹
        if (vis.overdueRing && vis.overdueRingMat) {
          const wave = (t * 0.48 + (node.id % 5) * 0.2) % 1;
          vis.overdueRing.quaternion.copy(camera.quaternion);
          vis.overdueRing.rotation.z += t * 0.2;
          vis.overdueRing.scale.setScalar(1 + wave * 1.35);
          vis.overdueRingMat.color.setHex(coreHex);
          vis.overdueRingMat.opacity = (1 - wave) * 0.36 * vis.curOpacity;
        }

        // 60fps 直接 DOM 更新 2D 投影标签
        const lblEl = labelElsRef.current.get(node.id);
        if (lblEl) {
          if (!cfg.showLabels || !isVisibleNode || vis.curOpacity < 0.04) {
            lblEl.style.opacity = "0";
            lblEl.style.visibility = "hidden";
          } else {
            projVec.set(
              body.pos.x,
              body.pos.y + floatY + vis.curScale * 1.68 + 0.16,
              body.pos.z
            );
            const distToCam = camera.position.distanceTo(vis.group.position);
            projVec.project(camera);
            const inFront = projVec.z >= -1 && projVec.z <= 1;
            const sx = (projVec.x * 0.5 + 0.5) * w;
            const sy = (-projVec.y * 0.5 + 0.5) * h;

            if (!inFront || sx < -90 || sx > w + 90 || sy < -40 || sy > h + 40) {
              lblEl.style.opacity = "0";
              lblEl.style.visibility = "hidden";
            } else {
              let lblOpacity = 1;
              if (isSelected || isHovered || isSearchHit) {
                lblOpacity = 1;
              } else if (focusNeighborhood) {
                lblOpacity = focusNeighborhood.has(node.id) ? 0.98 : 0.36;
              } else if (hasSearch) {
                lblOpacity = 0.36;
              } else {
                const levelBonus = node.level === 1 ? 6.5 : body.degree >= 3 ? 3 : 0;
                const threshold = cfg.labelFadeDist + levelBonus;
                lblOpacity = THREE.MathUtils.clamp((threshold - distToCam) / 14 + 0.78, 0.82, 1);
              }

              const padX = Math.min(w * 0.22, w < 520 ? 74 : 102);
              const clampedX = THREE.MathUtils.clamp(sx, padX, w - padX);
              const clampedY = THREE.MathUtils.clamp(sy, 60, h - 56);
              const depthScale =
                isSelected || isHovered
                  ? 1.04
                  : THREE.MathUtils.clamp(1.04 - distToCam * 0.005, 0.9, 1.02);
              lblEl.style.visibility = "visible";
              lblEl.style.opacity = lblOpacity.toFixed(3);
              lblEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%) scale(${depthScale.toFixed(3)})`;
              lblEl.style.zIndex = isSelected ? "30" : isHovered ? "25" : inSpotlight ? "12" : "4";
            }
          }
        }
      }

      // 更新全部动态曲边（端点精准裁切在晶雕外缘，绝不戳入球体留下丑点！）
      for (const ev of edgeVisuals) {
        const { link, source, target } = ev;
        const srcVis = visualById.get(source.id);
        const tgtVis = visualById.get(target.id);
        const relEnabled = live.enabledRelations.has(link.relationType);
        const endpointsVisible =
          relEnabled && (srcVis?.curOpacity ?? 0) > 0.04 && (tgtVis?.curOpacity ?? 0) > 0.04;

        let targetOp = 0;
        let edgeHighlighted = false;

        if (endpointsVisible) {
          const touchesFocus =
            activeFocusId !== null && (source.id === activeFocusId || target.id === activeFocusId);
          const insideNeighborhood =
            focusNeighborhood !== null &&
            focusNeighborhood.has(source.id) &&
            focusNeighborhood.has(target.id);

          if (hasSearch) {
            const hit = live.searchMatches.has(source.id) || live.searchMatches.has(target.id);
            targetOp = hit ? cfg.linkOpacity : 0.05;
            edgeHighlighted = hit;
          } else if (focusNeighborhood) {
            if (touchesFocus) {
              targetOp = Math.min(1, cfg.linkOpacity + 0.25);
              edgeHighlighted = true;
            } else if (insideNeighborhood) {
              targetOp = cfg.linkOpacity * 0.58;
            } else {
              targetOp = 0.055;
            }
          } else {
            targetOp = (link.isHierarchy ? 0.36 : 0.72) * cfg.linkOpacity;
          }
        }

        ev.curOpacity += (targetOp - ev.curOpacity) * 0.14;
        const visible = ev.curOpacity > 0.015;
        ev.line.visible = visible;

        if (!visible) {
          ev.arrow.visible = false;
          ev.spark.visible = false;
          continue;
        }

        const relMeta = RELATION_META[link.relationType];
        const edgeHex = dark ? relMeta.hexDark : relMeta.hexLight;
        ev.mat.color.setHex(edgeHex);
        ev.mat.opacity = ev.curOpacity;

        // 边界裁切：起点与终点停在多面晶雕外缘，线条优雅悬接
        const rawA = source.pos;
        const rawB = target.pos;
        tmpDiff.subVectors(rawB, rawA);
        const fullDist = tmpDiff.length() || 0.001;
        const rA = (srcVis?.curScale ?? 0.45) * 1.24;
        const rB = (tgtVis?.curScale ?? 0.45) * 1.24;

        if (fullDist > rA + rB + 0.25) {
          tmpClipA.copy(rawA).addScaledVector(tmpDiff, rA / fullDist);
          tmpClipB.copy(rawB).addScaledVector(tmpDiff, -rB / fullDist);
        } else {
          tmpClipA.copy(rawA);
          tmpClipB.copy(rawB);
        }

        tmpMid.addVectors(tmpClipA, tmpClipB).multiplyScalar(0.5);
        const span = tmpClipA.distanceTo(tmpClipB);
        const arch = Math.min(1.45, span * 0.13) * ev.curveSign;
        tmpCtrl.set(tmpMid.x, tmpMid.y + arch, tmpMid.z);

        for (let i = 0; i <= CURVE_SEGMENTS; i++) {
          const u = i / CURVE_SEGMENTS;
          const inv = 1 - u;
          ev.posAttr[i * 3] = inv * inv * tmpClipA.x + 2 * inv * u * tmpCtrl.x + u * u * tmpClipB.x;
          ev.posAttr[i * 3 + 1] = inv * inv * tmpClipA.y + 2 * inv * u * tmpCtrl.y + u * u * tmpClipB.y;
          ev.posAttr[i * 3 + 2] = inv * inv * tmpClipA.z + 2 * inv * u * tmpCtrl.z + u * u * tmpClipB.z;
        }
        ev.geo.attributes.position.needsUpdate = true;

        // 纤细四棱晶镖方向箭头
        const showThisArrow = cfg.showArrows && (!link.isHierarchy || edgeHighlighted) && span > 0.6;
        ev.arrow.visible = showThisArrow;
        if (showThisArrow) {
          const u = 0.84;
          const inv = 1 - u;
          tmpPt.set(
            inv * inv * tmpClipA.x + 2 * inv * u * tmpCtrl.x + u * u * tmpClipB.x,
            inv * inv * tmpClipA.y + 2 * inv * u * tmpCtrl.y + u * u * tmpClipB.y,
            inv * inv * tmpClipA.z + 2 * inv * u * tmpCtrl.z + u * u * tmpClipB.z
          );
          tmpTangent.set(
            2 * inv * (tmpCtrl.x - tmpClipA.x) + 2 * u * (tmpClipB.x - tmpCtrl.x),
            2 * inv * (tmpCtrl.y - tmpClipA.y) + 2 * u * (tmpClipB.y - tmpCtrl.y),
            2 * inv * (tmpCtrl.z - tmpClipA.z) + 2 * u * (tmpClipB.z - tmpCtrl.z)
          ).normalize();
          ev.arrow.position.copy(tmpPt);
          ev.arrow.quaternion.setFromUnitVectors(upVec, tmpTangent);
          ev.arrow.scale.setScalar(edgeHighlighted ? 1.15 : 0.88);
          ev.arrowMat.color.setHex(edgeHex);
          ev.arrowMat.opacity = Math.min(0.95, ev.curOpacity * 1.15);
        }

        // 纤长彗星流光菱针（仅在语义连线或聚焦高光边上流动，彻底告别灰色土球！）
        const showThisSpark = cfg.showFlow && (edgeHighlighted || !link.isHierarchy) && span > 0.8;
        ev.spark.visible = showThisSpark;
        if (showThisSpark) {
          const u = (t * (edgeHighlighted ? ev.flowSpeed * 1.6 : ev.flowSpeed) + ev.flowOffset) % 1;
          const inv = 1 - u;
          ev.spark.position.set(
            inv * inv * tmpClipA.x + 2 * inv * u * tmpCtrl.x + u * u * tmpClipB.x,
            inv * inv * tmpClipA.y + 2 * inv * u * tmpCtrl.y + u * u * tmpClipB.y,
            inv * inv * tmpClipA.z + 2 * inv * u * tmpCtrl.z + u * u * tmpClipB.z
          );
          tmpTangent.set(
            2 * inv * (tmpCtrl.x - tmpClipA.x) + 2 * u * (tmpClipB.x - tmpCtrl.x),
            2 * inv * (tmpCtrl.y - tmpClipA.y) + 2 * u * (tmpClipB.y - tmpCtrl.y),
            2 * inv * (tmpCtrl.z - tmpClipA.z) + 2 * u * (tmpClipB.z - tmpCtrl.z)
          ).normalize();
          ev.spark.quaternion.setFromUnitVectors(upVec, tmpTangent);
          const s = edgeHighlighted ? 1.2 : 0.92;
          ev.spark.scale.set(0.028 * s, 0.155 * s, 0.028 * s);
          ev.sparkMat.color.setHex(
            link.isHierarchy ? (dark ? 0xdfb06e : 0xa47034) : edgeHighlighted && dark ? 0xffffff : edgeHex
          );
          ev.sparkMat.opacity = Math.min(0.96, ev.curOpacity * 1.25);
        }
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("contextmenu", onContextMenu);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("dblclick", onDoubleClick);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      renderer.domElement.removeEventListener("wheel", onWheel);

      envLightRT.dispose();
      envDarkRT.dispose();
      octShellGeo.dispose();
      icoShellGeo.dispose();
      dodShellGeo.dispose();
      octEdgesGeo.dispose();
      icoEdgesGeo.dispose();
      dodEdgesGeo.dispose();
      innerDiamondGeo.dispose();
      hitGeo.dispose();
      astrolabeRingGeo.dispose();
      cardinalPipGeo.dispose();
      dashedOrbitGeo.dispose();
      hexRippleGeo.dispose();
      dartArrowGeo.dispose();
      sparkGeo.dispose();
      stageGeos.forEach((g) => g.dispose());
      stageMats.forEach((m) => m.dispose());
      dustGeo.dispose();
      dustMat.dispose();
      edgeVisuals.forEach((ev) => {
        ev.geo.dispose();
        ev.mat.dispose();
        ev.arrowMat.dispose();
        ev.sparkMat.dispose();
      });
      nodeVisuals.forEach((v) => {
        v.shellMat.dispose();
        v.wireMat.dispose();
        v.coreMat.dispose();
        v.glowMat.dispose();
        v.astrolabeMat.dispose();
        v.pipMat.dispose();
        v.dashedOrbitMat.dispose();
        v.overdueRingMat?.dispose();
      });
      glowTex.dispose();
      renderer.dispose();
      camApiRef.current = null;
    };
  }, [viewMode, nodes, edges, allLinks, adjacency, degreeMap]);

  const hoveredNode = hoveredId !== null ? nodeById.get(hoveredId) ?? null : null;

  const filtered25DNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((n) => {
      if (!enabledUrgencies.has(n.urgency_level)) return false;
      if (!settings.showOrphans && (degreeMap.get(n.id) ?? 0) === 0) return false;
      if (q && !n.title.toLowerCase().includes(q) && !n.summary_md.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [nodes, enabledUrgencies, settings.showOrphans, degreeMap, searchQuery]);

  const shellClass = fullscreen
    ? "fixed inset-3 md:inset-5 z-50 zsb-card overflow-hidden flex flex-col"
    : "zsb-card overflow-hidden flex flex-col";

  const canvasHeightClass = fullscreen
    ? "flex-1 min-h-0"
    : tall
    ? "h-[640px]"
    : "h-[580px]";

  return (
    <>
      {fullscreen && (
        <div
          onClick={() => setFullscreen(false)}
          className="fixed inset-0 z-40 bg-[#171411]/55 dark:bg-black/75 transition-opacity"
        />
      )}

      <div className={shellClass}>
        {nodes.length === 0 ? (
          <div className="h-[460px] flex flex-col items-center justify-center text-[#857D74] gap-2.5">
            <Compass className="w-8 h-8 opacity-45" />
            <p className="text-sm">当前科目暂无考纲节点，请先导入种子包或新建章节。</p>
          </div>
        ) : viewMode === "3d" ? (
          <div
            className={`relative w-full select-none overflow-hidden transition-colors duration-300 zsb-graph-dot-bg ${canvasHeightClass}`}
            style={{
              backgroundColor: isDark ? "#151310" : "#ebe3d3",
              backgroundImage: isDark
                ? "radial-gradient(ellipse 64% 52% at 78% 14%, rgba(217,107,89,0.08), transparent 58%), radial-gradient(ellipse 52% 44% at 16% 88%, rgba(238,228,210,0.03), transparent 58%), radial-gradient(rgba(238,228,210,0.075) 1px, transparent 1px)"
                : "radial-gradient(ellipse 64% 52% at 82% 10%, rgba(166,58,45,0.05), transparent 56%), radial-gradient(ellipse 52% 44% at 14% 88%, rgba(42,34,24,0.03), transparent 58%), radial-gradient(rgba(42,34,24,0.09) 1px, transparent 1px)",
              backgroundSize: "100% 100%, 100% 100%, 26px 26px",
            }}
          >
            <div ref={containerRef} className="w-full h-full" />

            {/* 60fps 零重渲染直接 DOM 投影标签层 */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {nodes.map((node) => {
                const isSelected = node.id === selectedNodeId;
                const isHovered = node.id === hoveredId;
                const isHit = searchMatches.has(node.id);
                const meta = URGENCY_META[node.urgency_level];
                return (
                  <div
                    key={node.id}
                    ref={(el) => {
                      if (el) labelElsRef.current.set(node.id, el);
                      else labelElsRef.current.delete(node.id);
                    }}
                    style={{ opacity: 0, visibility: "hidden", willChange: "transform, opacity" }}
                    className={`absolute top-0 left-0 inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-[4px] text-[11px] whitespace-nowrap transition-[background-color,color,border-color,box-shadow] duration-150 ${
                      isSelected || isHovered
                        ? "max-w-[260px]"
                        : "max-w-[132px] sm:max-w-[186px]"
                    } ${
                      isSelected
                        ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] font-semibold shadow-[0_6px_18px_rgba(16,14,12,0.34)]"
                        : isHovered || isHit
                        ? "bg-[var(--zsb-surface)] text-[var(--zsb-accent)] font-semibold border border-[var(--zsb-accent)]/60 shadow-[0_4px_14px_rgba(16,14,12,0.16)]"
                        : isDark
                        ? "bg-[#221e1a]/95 text-[#f3ede0] border border-[#eee4d2]/25 shadow-[0_3px_10px_rgba(0,0,0,0.52)]"
                        : "bg-[#f8f3e8]/96 text-[#221c16] border border-[#2a2218]/24 shadow-[0_3px_10px_rgba(32,24,16,0.10)]"
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-[1px] shrink-0"
                      style={{ backgroundColor: meta.dot }}
                    />
                    <span className="truncate">{node.title}</span>
                  </div>
                );
              })}
            </div>

            {/* 顶部悬浮栏：单行不折行，防止遮挡上方 3D 节点 */}
            <div className="absolute top-2.5 left-2.5 right-2.5 flex flex-nowrap items-center justify-between gap-1.5 pointer-events-none z-30">
              <div className="flex flex-nowrap items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar pointer-events-auto">
                {/* 节点检索胶囊 */}
                <div className="relative shrink-0">
                  <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-full zsb-popover text-[12px] w-36 sm:w-44">
                    <Search className="w-3.5 h-3.5 text-[#857D74] shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onFocus={() => setSearchFocused(true)}
                      onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && searchDropdownNodes[0]) {
                          onSelectNode(searchDropdownNodes[0]);
                          camApiRef.current?.flyToNode(searchDropdownNodes[0].id);
                          setSearchFocused(false);
                        } else if (e.key === "Escape") {
                          setSearchQuery("");
                        }
                      }}
                      placeholder="检索节点或定位…"
                      className="flex-1 min-w-0 bg-transparent text-[#171615] dark:text-[#F7F4EF] placeholder:text-[#978F86] focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="text-[#857D74] hover:text-[#171615] dark:hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <AnimatePresence>
                    {searchFocused && searchDropdownNodes.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: -4, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.97 }}
                        transition={{ type: "spring", stiffness: 520, damping: 34 }}
                        className="absolute top-11 left-0 w-64 zsb-popover rounded-[18px] p-1.5 space-y-0.5 z-40"
                      >
                        {searchDropdownNodes.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              onSelectNode(n);
                              camApiRef.current?.flyToNode(n.id);
                              setSearchFocused(false);
                            }}
                            className="w-full text-left px-3 py-1.5 rounded-full hover:bg-white/90 dark:hover:bg-white/[0.08] flex items-center justify-between gap-2 text-[12px]"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: URGENCY_META[n.urgency_level].dot }}
                              />
                              <span className="truncate text-[#171615] dark:text-[#F7F4EF] font-medium">
                                {n.title}
                              </span>
                            </span>
                            <span className="text-[10.5px] text-[#857D74] tabular-nums shrink-0">
                              关联 {degreeMap.get(n.id) ?? 0}
                            </span>
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* 3D 星图 / 2.5D 卡片 切换 */}
                <div className="inline-flex h-9 shrink-0 items-center rounded-full zsb-popover p-1">
                  {(
                    [
                      ["3d", "3D", Box],
                      ["2.5d", "卡片", Layers],
                    ] as const
                  ).map(([m, label, Icon]) => {
                    const active = viewMode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChangeViewMode(m)}
                        className={`relative z-10 h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                          active ? "text-[var(--zsb-ink)]" : "text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                        }`}
                      >
                        {active && (
                          <motion.div
                            layoutId="graph-view-pill"
                            transition={{ type: "spring", stiffness: 520, damping: 35 }}
                            className="absolute inset-0 -z-10 rounded-full bg-white dark:bg-[#35312E] shadow-[0_2px_6px_rgba(42,33,24,0.12)]"
                          />
                        )}
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>

                <span className="hidden 2xl:inline-flex h-9 shrink-0 items-center px-2.5 rounded-full zsb-popover text-[11px] font-medium text-[var(--zsb-text-secondary)] tabular-nums whitespace-nowrap">
                  {nodes.length} 节点 · {allLinks.length} 关联
                </span>
              </div>

              {/* 右上控制按钮簇 */}
              <div className="flex flex-nowrap items-center gap-1 shrink-0 pointer-events-auto">
                {/* 质感快切：晶体棱雕 vs 素瓷星核 */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  onClick={() =>
                    updateSetting("nodeStyle", settings.nodeStyle === "crystal" ? "ceramic" : "crystal")
                  }
                  title="切换节点材质：线框晶雕 / 建筑素瓷"
                  className="h-9 px-2.5 rounded-full zsb-popover inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--zsb-ink)] shrink-0"
                >
                  <Gem className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                  <span className="hidden xl:inline">
                    {settings.nodeStyle === "crystal" ? "晶雕" : "素瓷"}
                  </span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  onClick={cycleLocalDepth}
                  title="切换全局图谱 / 局部 1 跳 / 局部 2 跳"
                  className={`h-9 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-all ${
                    localDepth !== "all"
                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] shadow-[0_4px_14px_rgba(23,22,21,0.28)]"
                      : "zsb-popover text-[var(--zsb-ink-soft)]"
                  }`}
                >
                  <Focus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {localDepth === "all" ? "全局" : localDepth === 1 ? "1跳" : "2跳"}
                  </span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => updateSetting("autoRotate", !settings.autoRotate)}
                  title={settings.autoRotate ? "暂停星轨缓转" : "开启星轨缓转"}
                  className={`h-9 w-9 shrink-0 rounded-full flex items-center justify-center zsb-popover ${
                    settings.autoRotate ? "text-[var(--zsb-accent)]" : "text-[var(--zsb-text-muted)]"
                  }`}
                >
                  <Orbit className={`w-4 h-4 ${settings.autoRotate ? "animate-[spin_14s_linear_infinite]" : ""}`} />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => setDrawerOpen((v) => !v)}
                  title="图谱控制面板（筛选 · 显示 · 物理力场）"
                  className={`h-9 px-2.5 shrink-0 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-medium transition-all ${
                    drawerOpen
                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] shadow-[0_4px_14px_rgba(16,17,20,0.34)]"
                      : "zsb-popover text-[var(--zsb-ink)]"
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">控制</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => setFullscreen((v) => !v)}
                  title={fullscreen ? "退出沉浸全屏 (Esc)" : "沉浸全屏查看图谱"}
                  className="h-9 w-9 shrink-0 rounded-full zsb-popover flex items-center justify-center text-[var(--zsb-ink)]"
                >
                  {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </motion.button>
              </div>
            </div>

            {/* Obsidian 悬浮折叠设置抽屉 */}
            <AnimatePresence>
              {drawerOpen && (
                <motion.aside
                  initial={{ opacity: 0, x: 18, scale: 0.96 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  exit={{ opacity: 0, x: 14, scale: 0.96 }}
                  transition={{ type: "spring", stiffness: 460, damping: 34 }}
                  className="absolute top-15 right-3.5 w-[276px] max-h-[calc(100%-5.2rem)] overflow-y-auto zsb-popover rounded-[22px] p-3.5 space-y-2.5 z-40"
                >
                  <div className="flex items-center justify-between pb-1.5 border-b border-[rgba(48,38,28,0.08)] dark:border-white/[0.08]">
                    <span className="text-[12px] font-semibold text-[#171615] dark:text-[#F7F4EF]">
                      图谱物理与显示参数
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSettings(DEFAULT_SETTINGS);
                        setEnabledUrgencies(new Set(["overdue", "due_soon", "normal", "none"]));
                        setEnabledRelations(
                          new Set(["contains", "contrasts", "causes", "mnemonic_group", "relates"])
                        );
                        setLocalDepth("all");
                        camApiRef.current?.reheat(0.85);
                        camApiRef.current?.fitAll();
                      }}
                      className="text-[11px] font-medium text-[var(--zsb-accent)] hover:underline"
                    >
                      重置默认
                    </button>
                  </div>

                  {/* Section 1: Filters */}
                  <div className="rounded-[6px] bg-[#F3F3EF] dark:bg-white/[0.04] p-2.5">
                    <button
                      type="button"
                      onClick={() => setOpenSection(openSection === "filters" ? "display" : "filters")}
                      className="w-full flex items-center justify-between text-[11.5px] font-semibold text-[#2E2A26] dark:text-[#E7E1D9]"
                    >
                      <span>筛选 · Filters</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          openSection === "filters" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {openSection === "filters" && (
                      <div className="mt-2.5 space-y-2.5">
                        <div className="space-y-1">
                          <div className="text-[10.5px] text-[#857D74]">记忆状态</div>
                          <div className="flex flex-wrap gap-1">
                            {(Object.keys(URGENCY_META) as UrgencyKey[]).map((u) => {
                              const on = enabledUrgencies.has(u);
                              return (
                                <button
                                  key={u}
                                  type="button"
                                  onClick={() => toggleUrgency(u)}
                                  className={`px-2 py-1 rounded-full text-[11px] inline-flex items-center gap-1 transition-all ${
                                    on
                                      ? "bg-white dark:bg-[#35312E] text-[#171615] dark:text-[#F7F4EF] shadow-xs font-medium"
                                      : "opacity-45 text-[#7E766D]"
                                  }`}
                                >
                                  <span
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: URGENCY_META[u].dot }}
                                  />
                                  {URGENCY_META[u].label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="text-[10.5px] text-[#857D74]">关联类型</div>
                          <div className="flex flex-wrap gap-1">
                            {(Object.keys(RELATION_META) as EdgeRelationType[]).map((r) => {
                              const on = enabledRelations.has(r);
                              return (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => toggleRelation(r)}
                                  className={`px-2 py-1 rounded-full text-[11px] inline-flex items-center gap-1 transition-all ${
                                    on
                                      ? "bg-white dark:bg-[#35312E] text-[#171615] dark:text-[#F7F4EF] shadow-xs font-medium"
                                      : "opacity-45 text-[#7E766D]"
                                  }`}
                                >
                                  <span
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: RELATION_META[r].dot }}
                                  />
                                  {RELATION_META[r].label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <MiniSwitch
                          label="显示孤立节点 (Orphans)"
                          checked={settings.showOrphans}
                          onChange={(v) => updateSetting("showOrphans", v)}
                        />
                      </div>
                    )}
                  </div>

                  {/* Section 2: Display */}
                  <div className="rounded-[6px] bg-[#F3F3EF] dark:bg-white/[0.04] p-2.5">
                    <button
                      type="button"
                      onClick={() => setOpenSection(openSection === "display" ? "forces" : "display")}
                      className="w-full flex items-center justify-between text-[11.5px] font-semibold text-[#2E2A26] dark:text-[#E7E1D9]"
                    >
                      <span>显示 · Display</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          openSection === "display" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {openSection === "display" && (
                      <div className="mt-2 space-y-2">
                        {/* 节点材质形态切换 */}
                        <div className="grid grid-cols-2 rounded-[5px] bg-[#E5E5DF] dark:bg-[#1E2025] p-0.5 text-[11px] font-medium">
                          {(
                            [
                              ["crystal", "虹彩晶雕"],
                              ["ceramic", "素瓷雕塑"],
                            ] as const
                          ).map(([st, label]) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => updateSetting("nodeStyle", st)}
                              className={`py-1 rounded-full transition-all ${
                                settings.nodeStyle === st
                                  ? "bg-white dark:bg-[#35312E] text-[#171615] dark:text-[#F7F4EF] shadow-xs font-semibold"
                                  : "text-[#7E766D]"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        <MiniSwitch
                          label="节点名称标签"
                          checked={settings.showLabels}
                          onChange={(v) => updateSetting("showLabels", v)}
                        />
                        <MiniSwitch
                          label="有向晶镖箭头"
                          checked={settings.showArrows}
                          onChange={(v) => updateSetting("showArrows", v)}
                        />
                        <MiniSwitch
                          label="彗星流光脉动"
                          checked={settings.showFlow}
                          onChange={(v) => updateSetting("showFlow", v)}
                        />
                        <MiniSwitch
                          label="空间星轨坐标盘"
                          checked={settings.showStageGrid}
                          onChange={(v) => updateSetting("showStageGrid", v)}
                        />

                        <div className="pt-1 space-y-2">
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11px] text-[#676058] dark:text-[#A8A096]">
                              <span>节点尺寸</span>
                              <span className="tabular-nums">{settings.nodeScale.toFixed(2)}x</span>
                            </div>
                            <input
                              type="range"
                              min={0.65}
                              max={1.55}
                              step={0.05}
                              value={settings.nodeScale}
                              onChange={(e) => updateSetting("nodeScale", Number(e.target.value))}
                              className="zsb-slider"
                            />
                          </label>

                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11px] text-[#676058] dark:text-[#A8A096]">
                              <span>连线强度</span>
                              <span className="tabular-nums">{Math.round(settings.linkOpacity * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0.25}
                              max={1}
                              step={0.05}
                              value={settings.linkOpacity}
                              onChange={(e) => updateSetting("linkOpacity", Number(e.target.value))}
                              className="zsb-slider"
                            />
                          </label>

                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11px] text-[#676058] dark:text-[#A8A096]">
                              <span>标签淡隐距离</span>
                              <span className="tabular-nums">{settings.labelFadeDist}</span>
                            </div>
                            <input
                              type="range"
                              min={10}
                              max={32}
                              step={1}
                              value={settings.labelFadeDist}
                              onChange={(e) => updateSetting("labelFadeDist", Number(e.target.value))}
                              className="zsb-slider"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Section 3: Forces */}
                  <div className="rounded-[6px] bg-[#F3F3EF] dark:bg-white/[0.04] p-2.5">
                    <button
                      type="button"
                      onClick={() => setOpenSection(openSection === "forces" ? "filters" : "forces")}
                      className="w-full flex items-center justify-between text-[11.5px] font-semibold text-[#2E2A26] dark:text-[#E7E1D9]"
                    >
                      <span>物理力场 · Forces</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          openSection === "forces" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {openSection === "forces" && (
                      <div className="mt-2.5 space-y-2.5">
                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-[#676058] dark:text-[#A8A096]">
                            <span>节点斥力 (Repel)</span>
                            <span className="tabular-nums">{settings.repelForce.toFixed(1)}</span>
                          </div>
                          <input
                            type="range"
                            min={1.5}
                            max={9.0}
                            step={0.3}
                            value={settings.repelForce}
                            onChange={(e) => updateSetting("repelForce", Number(e.target.value), true)}
                            className="zsb-slider"
                          />
                        </label>

                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-[#676058] dark:text-[#A8A096]">
                            <span>弹性链距 (Link)</span>
                            <span className="tabular-nums">{settings.linkDistance.toFixed(1)}</span>
                          </div>
                          <input
                            type="range"
                            min={2.2}
                            max={7.5}
                            step={0.2}
                            value={settings.linkDistance}
                            onChange={(e) => updateSetting("linkDistance", Number(e.target.value), true)}
                            className="zsb-slider"
                          />
                        </label>

                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-[#676058] dark:text-[#A8A096]">
                            <span>中心向心力 (Center)</span>
                            <span className="tabular-nums">{settings.centerForce.toFixed(2)}</span>
                          </div>
                          <input
                            type="range"
                            min={0.05}
                            max={0.75}
                            step={0.05}
                            value={settings.centerForce}
                            onChange={(e) => updateSetting("centerForce", Number(e.target.value), true)}
                            className="zsb-slider"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => camApiRef.current?.reheat(0.95)}
                          className="w-full py-1.5 text-[11.5px] zsb-btn-ink inline-flex items-center justify-center gap-1.5"
                        >
                          <RefreshCw className="w-3 h-3" />
                          重新舒展物理布局
                        </button>
                      </div>
                    )}
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>

            {/* 悬停节点快捷检视浮卡 */}
            <AnimatePresence>
              {hoveredNode && (
                <motion.div
                  key={hoveredNode.id}
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.96 }}
                  transition={{ type: "spring", stiffness: 520, damping: 34 }}
                  className="pointer-events-none absolute bottom-14 left-1/2 -translate-x-1/2 z-30 zsb-popover rounded-full px-4 py-2 flex items-center gap-3 max-w-[90%]"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: URGENCY_META[hoveredNode.urgency_level].dot }}
                  />
                  <span className="text-[12.5px] font-semibold text-[#171615] dark:text-[#F7F4EF] truncate max-w-[180px]">
                    {hoveredNode.title}
                  </span>
                  <span className="h-3 w-px bg-[rgba(48,38,28,0.12)] dark:bg-white/15" />
                  <span className="text-[11px] text-[#676058] dark:text-[#A8A096] tabular-nums whitespace-nowrap">
                    {hoveredNode.mastery_status === "no_data"
                      ? "暂无掌握数据"
                      : `掌握 ${Math.round((hoveredNode.mastery_rate ?? 0) * 100)}%`}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-[var(--zsb-accent)] font-medium tabular-nums whitespace-nowrap">
                    关联 {degreeMap.get(hoveredNode.id) ?? 0} · 题 {hoveredNode.question_count} · 稿 {hoveredNode.note_count}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 底部图例与相机精密控制胶囊（单行不折行，手机端图例横向滚动） */}
            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-nowrap items-center justify-between gap-1.5 pointer-events-none z-30">
              <div className="pointer-events-auto flex flex-nowrap items-center gap-1 px-2 py-1 rounded-full zsb-popover text-[11px] overflow-x-auto no-scrollbar whitespace-nowrap shrink min-w-0">
                {(Object.keys(URGENCY_META) as UrgencyKey[]).map((u) => {
                  const on = enabledUrgencies.has(u);
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => toggleUrgency(u)}
                      className={`shrink-0 inline-flex items-center gap-1.5 min-h-[28px] px-2 py-0.5 rounded-full transition-all ${
                        on
                          ? "text-[var(--zsb-ink)] hover:bg-black/[0.04] dark:hover:bg-white/10"
                          : "opacity-35 line-through text-[var(--zsb-text-muted)]"
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: URGENCY_META[u].dot }}
                      />
                      <span>{URGENCY_META[u].label}</span>
                    </button>
                  );
                })}
                <span className="hidden xl:inline text-[var(--zsb-text-muted)] pl-1 border-l border-[var(--zsb-border)]">
                  八面主章 · 二十面考点 · 拖拽可弹性牵引
                </span>
              </div>

              <div className="pointer-events-auto inline-flex shrink-0 items-center gap-0.5 p-1 rounded-full zsb-popover">
                <button
                  type="button"
                  onClick={() => camApiRef.current?.zoomBy(-3.2)}
                  title="放大"
                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-full hover:bg-white dark:hover:bg-white/10 flex items-center justify-center text-[var(--zsb-ink)] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => camApiRef.current?.zoomBy(3.2)}
                  title="缩小"
                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-full hover:bg-white dark:hover:bg-white/10 flex items-center justify-center text-[var(--zsb-ink)] transition-colors"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="h-4 w-px bg-[var(--zsb-border)] mx-0.5" />
                <button
                  type="button"
                  onClick={() => camApiRef.current?.reheat(0.85)}
                  title="重新舒展物理力场"
                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-full hover:bg-white dark:hover:bg-white/10 flex items-center justify-center text-[var(--zsb-ink)] transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    camApiRef.current?.fitAll();
                    if (localDepth !== "all") setLocalDepth("all");
                    onClearSelection?.();
                  }}
                  title="全景视角"
                  className="h-9 w-9 sm:h-7 sm:w-7 rounded-full hover:bg-white dark:hover:bg-white/10 flex items-center justify-center text-[var(--zsb-ink)] transition-colors"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* 2.5D 暖陶棱镜卡片空间视图 */
          <div className="flex flex-col flex-1 bg-[#F5F5F1] dark:bg-[#111216]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-[rgba(22,22,24,0.08)] dark:border-white/[0.08] bg-[#FFFFFF] dark:bg-[#17181D]">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 h-8 px-3 rounded-[5px] zsb-clay-pill text-[12px] w-48 sm:w-56">
                  <Search className="w-3.5 h-3.5 opacity-60 shrink-0" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="筛选考点卡片…"
                    className="flex-1 min-w-0 bg-transparent text-[#161618] dark:text-[#F2F2EE] placeholder:text-[#8A8B92] focus:outline-none"
                  />
                </div>
                <div className="inline-flex h-8 items-center rounded-[5px] bg-[#ECECE7] dark:bg-[#1E2025] p-[3px]">
                  {(
                    [
                      ["3d", "3D 晶雕", Box],
                      ["2.5d", "2.5D 卡片", Layers],
                    ] as const
                  ).map(([m, label, Icon]) => {
                    const active = viewMode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChangeViewMode(m)}
                        className={`relative z-10 h-6 px-2.5 rounded-full inline-flex items-center gap-1 text-[11.5px] font-medium transition-colors ${
                          active ? "text-[#171615] dark:text-[#F7F4EF]" : "text-[#7E766D]"
                        }`}
                      >
                        {active && (
                          <motion.div
                            layoutId="graph-view-pill"
                            transition={{ type: "spring", stiffness: 520, damping: 35 }}
                            className="absolute inset-0 -z-10 rounded-full bg-white dark:bg-[#35312E] shadow-xs"
                          />
                        )}
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(Object.keys(URGENCY_META) as UrgencyKey[]).map((u) => {
                  const on = enabledUrgencies.has(u);
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => toggleUrgency(u)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full transition-all ${
                        on ? "zsb-elevated-pill font-medium" : "zsb-clay-pill opacity-45"
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: URGENCY_META[u].dot }}
                      />
                      {URGENCY_META[u].label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 overflow-y-auto max-h-[600px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filtered25DNodes.map((node, idx) => {
                  const relatedEdges = edges.filter(
                    (e) => e.source_node_id === node.id || e.target_node_id === node.id
                  );
                  const isSelected = node.id === selectedNodeId;
                  const meta = URGENCY_META[node.urgency_level];
                  const masteryPct =
                    node.mastery_status === "no_data" ? null : Math.round((node.mastery_rate ?? 0) * 100);

                  return (
                    <motion.div
                      key={node.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(idx * 0.025, 0.25), type: "spring", stiffness: 420, damping: 32 }}
                    >
                      <PrismCard
                        variant={isSelected ? "prism" : "ceramic"}
                        maxTilt={4}
                        className={`h-full transition-all ${
                          isSelected ? "ring-1.5 ring-[#2D8B74] dark:ring-[#5CD6B6]" : ""
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectNode(node)}
                          className="w-full h-full text-left p-4 flex flex-col justify-between gap-3"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-2.5">
                              <span className={`text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full ${meta.badge}`}>
                                L{node.level} · 权重 {node.weight}
                              </span>
                              <span className="text-[11px] font-semibold tabular-nums text-[#676058] dark:text-[#A8A096]">
                                {masteryPct === null ? "暂无数据" : `掌握 ${masteryPct}%`}
                              </span>
                            </div>

                            <h3 className="font-semibold text-[14px] text-[#171615] dark:text-[#F7F4EF] leading-snug">
                              {node.title}
                            </h3>
                            {node.summary_md && (
                              <p className="mt-1.5 text-[12px] text-[#676058] dark:text-[#A8A096] line-clamp-2 leading-relaxed">
                                {node.summary_md}
                              </p>
                            )}
                          </div>

                          <div className="space-y-2.5">
                            <div className="h-1.5 w-full rounded-full bg-[#EAEAE4] dark:bg-white/[0.08] overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${masteryPct ?? 12}%`,
                                  backgroundColor: meta.dot,
                                  opacity: masteryPct === null ? 0.35 : 0.9,
                                }}
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#5C5D63] dark:text-[#9899A1] tabular-nums">
                              <span className="px-2 py-0.5 rounded-[4px] bg-[#F2F2ED] dark:bg-white/[0.06]">
                                题 {node.question_count}
                              </span>
                              <span className="px-2 py-0.5 rounded-[4px] bg-[#F2F2ED] dark:bg-white/[0.06]">
                                整理稿 {node.note_count}
                              </span>
                              <span className="px-2 py-0.5 rounded-[4px] bg-[#F2F2ED] dark:bg-white/[0.06]">
                                关联 {degreeMap.get(node.id) ?? 0}
                              </span>
                              {node.due_card_count > 0 && (
                                <span className="px-2 py-0.5 rounded-[4px] bg-[#FAECF0] dark:bg-[#3A1E24] text-[#C94A5A] dark:text-[#F07D8B] font-semibold">
                                  待背 {node.due_card_count}
                                </span>
                              )}
                            </div>

                            {relatedEdges.length > 0 && (
                              <div className="pt-2 border-t border-[rgba(22,22,24,0.08)] dark:border-white/[0.08] flex flex-wrap gap-1">
                                {relatedEdges.slice(0, 3).map((e) => (
                                  <span
                                    key={e.id}
                                    className="text-[10px] font-medium px-2 py-0.5 rounded-[4px] bg-[#EAF5F1] dark:bg-[#1B2B27] text-[#2D8B74] dark:text-[#5CD6B6]"
                                  >
                                    {RELATION_META[e.relation_type].label}
                                    {e.label ? ` · ${e.label}` : ""}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </button>
                      </PrismCard>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
