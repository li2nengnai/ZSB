import { create } from "zustand";

export type WorkbenchNodeId =
  | "core"
  | "math1"
  | "it_intro"
  | "politics"
  | "english"
  | "practice"
  | "mock"
  | "knowledge"
  | "flashcards"
  | "wrong"
  | "ai"
  | "share"
  | "plan"
  | "it_lab"
  | "policy"
  | "settings";

export type SpatialPulseKind = "correct" | "wrong" | "flip" | "ai" | "import" | "export";

interface SpatialState {
  /** 首页聚焦中的学科/节点 ID */
  focusedNodeId: WorkbenchNodeId | null;
  /** 正在执行镜头俯冲放大的目标节点 ID */
  divingNodeId: WorkbenchNodeId | null;
  /** 右侧「今日简报抽屉」开关 */
  briefingOpen: boolean;
  /** 3D 空间自动缓慢轨道巡航 */
  autoRotate: boolean;
  /** 递增触发相机平滑回正 */
  resetCameraTick: number;
  /** 子页业务事件触发的 3D 晶核光学反馈脉冲 */
  pulseEvent: { kind: SpatialPulseKind; ts: number } | null;

  setFocusedNodeId: (id: WorkbenchNodeId | null) => void;
  setDivingNodeId: (id: WorkbenchNodeId | null) => void;
  setBriefingOpen: (open: boolean) => void;
  toggleBriefing: () => void;
  setAutoRotate: (v: boolean) => void;
  toggleAutoRotate: () => void;
  requestResetCamera: () => void;
  triggerPulse: (kind: SpatialPulseKind) => void;
}

export const useSpatialStore = create<SpatialState>((set) => ({
  focusedNodeId: null,
  divingNodeId: null,
  briefingOpen: false,
  autoRotate: true,
  resetCameraTick: 0,
  pulseEvent: null,

  setFocusedNodeId: (focusedNodeId) => set({ focusedNodeId }),
  setDivingNodeId: (divingNodeId) => set({ divingNodeId }),
  setBriefingOpen: (briefingOpen) => set({ briefingOpen }),
  toggleBriefing: () => set((s) => ({ briefingOpen: !s.briefingOpen })),
  setAutoRotate: (autoRotate) => set({ autoRotate }),
  toggleAutoRotate: () => set((s) => ({ autoRotate: !s.autoRotate })),
  requestResetCamera: () =>
    set((s) => ({
      focusedNodeId: null,
      divingNodeId: null,
      resetCameraTick: s.resetCameraTick + 1,
    })),
  triggerPulse: (kind) => set({ pulseEvent: { kind, ts: Date.now() } }),
}));

/** 根据路由路径映射对应的 3D 晶核节点 */
export function routeToNodeId(pathname: string): WorkbenchNodeId | null {
  if (pathname === "/" || pathname === "") return null;
  if (pathname.startsWith("/practice")) return "practice";
  if (pathname.startsWith("/mock-exam")) return "mock";
  if (pathname.startsWith("/knowledge")) return "knowledge";
  if (pathname.startsWith("/flashcards")) return "flashcards";
  if (pathname.startsWith("/wrong-book")) return "wrong";
  if (pathname.startsWith("/ai-tools")) return "ai";
  if (pathname.startsWith("/import-export")) return "share";
  if (pathname.startsWith("/plan")) return "plan";
  if (pathname.startsWith("/it-lab")) return "it_lab";
  if (pathname.startsWith("/policy")) return "policy";
  if (pathname.startsWith("/settings")) return "settings";
  return null;
}
