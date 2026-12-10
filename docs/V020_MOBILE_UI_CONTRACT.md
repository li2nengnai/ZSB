# ZSB Studio v0.20.0 · 手机端 UI/UX 重构 Stage-0 契约

## 1. 严格文件所有权（禁止跨界编辑）

| Agent | 独占文件范围 | 交付目标 |
| :--- | :--- | :--- |
| **Antigravity（主控 / 前端 UI）** | `design-system/zsb-study-hub/MASTER.md`、`frontend/src/index.css`、`frontend/src/lib/useIsMobile.ts`、`frontend/src/lib/haptics.ts`、`frontend/src/components/mobile/*`、`frontend/src/components/Layout.tsx`、各页面 UI 重构（不含 `PracticePage.tsx` 死循环修复期间） | 消除 489px 横向溢出、建立移动端原语库、5 槽底栏（`星图/刷题/模考/背卡/更多`）、3D 与 12 页移动端精修 |
| **Codex（逻辑引擎 / 算法 / 单测）** | `frontend/src/pages/PracticePage.tsx`（仅修 `Maximum update depth exceeded` 死循环根因）、`frontend/src/lib/spatialMobileLayout.ts`、`scripts/test_v020_spatial_mobile_layout.mjs` | 1) 根治 `/practice` 移动端死循环崩溃；2) 输出纯函数 3D 竖屏自适应视锥与 2D 标签防碰撞排布算法及 Node 单测 |
| **DSH（校验脚本）** | `scripts/check_mobile_ui_gates.py` | 静态门禁扫描器：统计 `<12px` 字号、`100vh`、桌面键帽泄漏、`<44px` 触控目标风险，支持 `--json` 与基线对比 |

## 2. `frontend/src/lib/spatialMobileLayout.ts` 导出契约

```ts
export interface ViewportMetrics {
  width: number;
  height: number;
  topInsetPx?: number;
  bottomInsetPx?: number;
}

export interface PortraitCameraFit {
  isPortrait: boolean;
  cameraZ: number;
  fovDeg: number;
  orbitScaleX: number;
  orbitScaleY: number;
  maxDpr: number;
}

export interface LabelBox {
  id: string;
  x: number;        // projected center X in px
  y: number;        // projected center Y in px
  width: number;    // pill width in px
  height: number;   // pill height in px
  priority: number; // higher = moves less (e.g. core/selected node = 100)
  pinned?: boolean; // never displaced if true
}

export interface ResolvedLabelBox {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  displaced: boolean;
}

export function computePortraitCameraFit(
  viewport: ViewportMetrics,
  baseCameraZ: number,
  baseFovDeg: number,
): PortraitCameraFit;

export function resolveLabelCollisions(
  boxes: LabelBox[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  options?: { gapPx?: number; maxIterations?: number; maxVisibleOnCompact?: number },
): ResolvedLabelBox[];
```

## 3. 移动端导航 5 槽锁定

`星图 (/)` · `刷题 (/practice)` · `模考 (/mock-exam)` · `背卡 (/flashcards)` · `更多 (BottomSheet 抽屉，含考纲图谱/错题/计划/演练/政策/AI/导入/设置)`。
