# ZSB Studio v0.21.0 「墨·纸·印」动效与体验升级执行计划

> **定位**：本文件是可直接交给任何 AI / 工程师复现的执行规格。所有数值、路径、接口、文案、验收标准均已写死；执行者**不得自行发挥视觉方向**，遇到未写明的细节按「§2 动效语法」与「§3 视觉令牌」推导。
> **适用仓库**：`e:\AI\AI_Storage\01_Projects\跨Agent\Zsb`（React 19 + Vite 6 + Tailwind 4 + framer-motion 14 + three 0.171 + zustand 5 + Tauri 2）
> **目标版本**：`v0.21.0`

---

## 0. 北极星、不变量与范围

### 0.1 北极星（一句话）
把 ZSB Studio 从「功能很多的备考工具箱」升级为「**每天打开就知道做什么、做完有仪式感、手感像在宣纸上落墨盖印**」的备考伴侣。

### 0.2 三条体验主线
| 主线 | 用户感受 | 落地手段 |
| :--- | :--- | :--- |
| **墨（动效）** | 每个操作都有「落笔」反馈，但不吵 | 统一动效令牌、6 个签名微交互、方向感知转场 |
| **纸（界面）** | 层次清晰、阅读舒适、手机单手好用 | 纸张层级阴影、排版刻度、滚动压缩标题、空态插画 |
| **印（逻辑与新颖性）** | 打开即有「今日一页」，一键连学，学完盖印复盘 | 下一步推荐引擎、连学流状态机、复盘手札、记忆潮汐、排除法、错因墨签 |

### 0.3 不变量（违反任一条即验收失败）
1. **视觉身份不变**：宣纸暖白 `#EBE3D3` / 松墨暗夜 `#151310` / 朱砂 `#A63A2D`（暗色 `#D96B59`）仍为唯一主色体系；字体仍为 `LXGW WenKai` + `JetBrains Mono`。禁止引入蓝色 SaaS 风、霓虹渐变、玻璃拟态大面积模糊。
2. **3D 模型全部保留**：`SpatialUniverse3D`、`KnowledgeGraph3D`、`CrystalSpecimenStage` 不得删除或在手机端隐藏为空。
3. **不新增 npm 依赖**。动效全部用已安装的 `framer-motion`，图表用 SVG 手写，主题揭幕用原生 View Transitions API。
4. **不改数据库表结构**。后端只允许**增量字段**（见 §6.6），不得删改既有字段。
5. **双端分栏铁律**：设置页 Windows 与 iOS 的更新/安装/运行模式区块严格分开。
6. **5 槽底栏锁定**：`星图(/)` · `刷题(/practice)` · `模考(/mock-exam)` · `背卡(/flashcards)` · `更多(BottomSheet)`。
7. **无障碍**：`prefers-reduced-motion: reduce` 下所有位移/缩放/旋转动画降级为 ≤120ms 透明度渐变或直接无动画；触控目标 ≥44×44px；正文对比度 ≥4.5:1。
8. **巨型文件不再膨胀**：`MockExamPage.tsx`(2619 行)、`PracticePage.tsx`(2283)、`DashboardPage.tsx`(1634)、`Layout.tsx`(1390) 中**新增 UI 必须抽到新组件文件**，页面文件净增行数 ≤ +120 行/文件。

### 0.4 范围外（明确不做）
- 音效（纸张声/盖章声）：不做，避免办公/图书馆场景尴尬。
- 新的 3D 场景或 shader：不做，只调现有 3D 的交互反馈。
- 社交/排行榜：不做（单机离线优先）。
- 改动 FSRS-5 核心参数或判分规则：不做。

---

## 1. 现状诊断（基于代码实测）

| # | 问题 | 证据 | 影响 |
| :--- | :--- | :--- | :--- |
| D1 | 动效参数散落，无令牌 | `BottomSheet.tsx:71` 用 `420/38/0.85`；`MagneticButton.tsx:27` 用 `360/24/0.5`；`Layout.tsx:1099` 用 `0.2s` | 各处手感不一致，无法统一调参 |
| D2 | 路由转场无方向感 | `Layout.tsx:1093-1107` 所有页面同一 `opacity+y:6` 淡入 | 底栏左右切换与进入子页面没有空间感 |
| D3 | 答题反馈单薄 | `PracticePage.tsx:522` 仅 `triggerPulse()` | 对/错缺少「落墨」仪式感，记忆锚点弱 |
| D4 | 数字全部静态 | 首页/背卡/模考分数直接渲染 | 进度变化不可感知 |
| D5 | 首页入口多但无叙事 | `DashboardPage.tsx` 同时有今日任务、闭环、各科进度、浮条 | 用户需要自己判断先做什么 |
| D6 | 学习单元彼此割裂 | 刷题 / 背卡 / 错题完成后各自结束 | 没有「一口气学完今天」的流 |
| D7 | 全局提示不统一 | `MockExamPage.tsx:657-670` 自建 notice 条；其他页各写各的 | 视觉与位置不一致 |
| D8 | 空态文案与样式不一 | `WeakPatternRadarPanel.tsx:197` 等各自 dashed 框 | 缺少品牌插画与统一 CTA |
| D9 | 背卡缺少「未来负担」视角 | 背卡页只显示当前到期 | 用户无法预期明天要背多少 |
| D10 | 主题切换生硬 | 直接切 class | 缺少高级感 |

---

## 2. 动效系统「墨韵」v1（Motion Tokens + 语法）

### 2.1 新建 `frontend/src/lib/motion.ts`（完整代码，照抄）

```ts
import type { Transition, Variants } from "framer-motion";

/** 时长（秒）。微交互 quick/base，场景切换 slow，仪式 scene。禁止 > 0.5s 的 UI 动画（仪式除外）。 */
export const DUR = {
  instant: 0.09,
  quick: 0.16,
  base: 0.22,
  slow: 0.32,
  scene: 0.48,
} as const;

/** 缓动。进入用 out，离开用 in，往返/形变用 inOut，笔触描线用 brush。 */
export const EASE = {
  out: [0.22, 1, 0.36, 1],
  in: [0.55, 0, 0.75, 0.06],
  inOut: [0.65, 0, 0.35, 1],
  brush: [0.33, 0.9, 0.25, 1],
} as const satisfies Record<string, [number, number, number, number]>;

/** 弹簧。press=按压回弹，seal=落印，sheet=底部抽屉，card=卡片翻转/拖拽回位，layout=共享元素，drift=慢速漂移。 */
export const SPRING = {
  press: { type: "spring", stiffness: 700, damping: 40, mass: 0.6 },
  seal: { type: "spring", stiffness: 520, damping: 26, mass: 0.9 },
  sheet: { type: "spring", stiffness: 420, damping: 38, mass: 0.85 },
  card: { type: "spring", stiffness: 300, damping: 30, mass: 0.9 },
  layout: { type: "spring", stiffness: 500, damping: 40, mass: 1 },
  drift: { type: "spring", stiffness: 120, damping: 20, mass: 1 },
} as const satisfies Record<string, Transition>;

/** 位移距离（px）。 */
export const DIST = { nudge: 2, rise: 8, push: 24, turn: 28 } as const;

/** 列表交错：每项 30ms，最多前 6 项参与交错，其余同时出现。 */
export const STAGGER = { step: 0.03, maxItems: 6 } as const;

export const t = {
  quick: { duration: DUR.quick, ease: EASE.out } satisfies Transition,
  base: { duration: DUR.base, ease: EASE.out } satisfies Transition,
  slow: { duration: DUR.slow, ease: EASE.out } satisfies Transition,
  exit: { duration: DUR.quick, ease: EASE.in } satisfies Transition,
};

/** 通用：淡入上浮 */
export const fadeRise: Variants = {
  hidden: { opacity: 0, y: DIST.rise },
  show: { opacity: 1, y: 0, transition: t.base },
  exit: { opacity: 0, y: DIST.rise / 2, transition: t.exit },
};

/** 列表项：配合 custom={index} */
export const listItem: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { ...t.base, delay: Math.min(i, STAGGER.maxItems) * STAGGER.step },
  }),
};

/** 翻页：custom={dir}，dir=1 下一题 / -1 上一题 */
export const pageTurn: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * DIST.turn, rotateY: dir * -4 }),
  center: { opacity: 1, x: 0, rotateY: 0, transition: t.base },
  exit: (dir: number) => ({ opacity: 0, x: dir * -16, transition: t.exit }),
};

/** 路由：custom={kind}，kind ∈ "tab-left" | "tab-right" | "push" | "pop" | "fade" */
export type RouteMotionKind = "tab-left" | "tab-right" | "push" | "pop" | "fade";
export const routeVariants: Variants = {
  initial: (k: RouteMotionKind) =>
    k === "tab-right" ? { opacity: 0, x: 16 }
    : k === "tab-left" ? { opacity: 0, x: -16 }
    : k === "push" ? { opacity: 0, x: DIST.push }
    : k === "pop" ? { opacity: 0, x: -12 }
    : { opacity: 0 },
  animate: { opacity: 1, x: 0, transition: t.base },
  exit: (k: RouteMotionKind) =>
    k === "tab-right" ? { opacity: 0, x: -12, transition: t.exit }
    : k === "tab-left" ? { opacity: 0, x: 12, transition: t.exit }
    : k === "push" ? { opacity: 0, x: -12, transition: t.exit }
    : k === "pop" ? { opacity: 0, x: DIST.push, transition: t.exit }
    : { opacity: 0, transition: t.exit },
};
```

### 2.2 CSS 镜像令牌（追加到 `frontend/src/index.css` 的 `:root` 与 `.dark` 块）

```css
:root {
  --zsb-dur-instant: 90ms;
  --zsb-dur-quick: 160ms;
  --zsb-dur-base: 220ms;
  --zsb-dur-slow: 320ms;
  --zsb-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --zsb-ease-in: cubic-bezier(0.55, 0, 0.75, 0.06);
  --zsb-ease-inout: cubic-bezier(0.65, 0, 0.35, 1);

  /* 纸张层级阴影：1=贴纸 2=浮签 3=抽屉/弹窗 */
  --zsb-shadow-1: 0 1px 0 rgba(42, 34, 24, 0.06), 0 1px 2px rgba(42, 34, 24, 0.06);
  --zsb-shadow-2: 0 1px 0 rgba(42, 34, 24, 0.05), 0 6px 16px -6px rgba(42, 34, 24, 0.18);
  --zsb-shadow-3: 0 2px 0 rgba(42, 34, 24, 0.04), 0 18px 40px -12px rgba(42, 34, 24, 0.28);

  /* 圆角刻度 */
  --zsb-radius-xs: 2px;   /* 测绘线框、标签 */
  --zsb-radius-sm: 6px;   /* 按钮、输入框、列表行 */
  --zsb-radius-md: 10px;  /* 卡片、浮条 */
  --zsb-radius-lg: 16px;  /* 底部抽屉顶部 */

  /* 墨线粗细 */
  --zsb-line-hair: 1px;
  --zsb-line-ink: 1.5px;
  --zsb-line-brush: 2.25px;
}
.dark {
  --zsb-shadow-1: 0 1px 0 rgba(0, 0, 0, 0.35), 0 1px 2px rgba(0, 0, 0, 0.30);
  --zsb-shadow-2: 0 1px 0 rgba(0, 0, 0, 0.30), 0 8px 18px -6px rgba(0, 0, 0, 0.55);
  --zsb-shadow-3: 0 2px 0 rgba(0, 0, 0, 0.25), 0 22px 44px -12px rgba(0, 0, 0, 0.70);
}
```

并在现有 `@media (prefers-reduced-motion: reduce)`（`index.css:995`）块内追加：

```css
  *, *::before, *::after {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
  }
  ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) {
    animation: none !important;
  }
```

### 2.3 动效语法（12 条硬规则）
1. **只动 `transform` 与 `opacity`**（SVG 描线允许 `pathLength`）。禁止动画 `width/height/top/left/box-shadow/filter: blur`。
2. **每个视图最多 2 个「主动画」**（入场主体 + 一个反馈）；其余元素只做 `DUR.quick` 透明度。
3. **进入用 `EASE.out`，离开用 `EASE.in` 且时长 = 进入的 70%**。
4. **微交互 ≤ `DUR.base`(220ms)**；场景切换 ≤ `DUR.slow`；只有「开考仪式」「复盘落印」可用 `DUR.scene` 或更长组合（总长 ≤ 1.6s 且可点击跳过）。
5. **禁止无限循环装饰动画**。允许的循环只有：加载骨架、AI 流式输出光标、计时器最后 5 分钟的「每分钟一次」提示（非连续）。
6. **悬停不改变布局**：桌面 hover 只改颜色/边框/阴影层级（`shadow-1 → shadow-2`）；按压用 `scale: 0.97` + `SPRING.press`。
7. **触屏不依赖 hover**：所有 hover 信息必须有 tap/长按等价入口。
8. **列表交错最多 6 项**（`STAGGER.maxItems`），超过部分同时出现。
9. **方向一致**：前进/下一题 = 内容从右进；后退/上一题 = 从左进；抽屉 = 从下进；浮层提示 = 从上进。
10. **反馈与触感同步**：对=`triggerHaptic("success")`，错=`"error"`，选择=`"select"`，危险确认=`"warning"`，均在视觉冲击帧（动画开始后 90ms）触发。
11. **数字变化必须滚动**（`TickerNumber`），不得瞬间跳变；首屏首次渲染不滚动（避免页面一打开满屏数字乱跳）。
12. **所有 framer 动画参数必须引用 `lib/motion.ts`**；3D 文件（`SpatialUniverse3D` / `KnowledgeGraph3D` / `CrystalSpecimenStage` / `crystalThree.ts`）例外。

### 2.4 触感映射（复用 `lib/haptics.ts`，不改实现）
| 事件 | HapticKind |
| :--- | :--- |
| 底栏切换、选项选中、Chip 切换、排除法标记 | `select` |
| 答对、背卡 Good/Easy、步骤完成、复盘落印 | `success` |
| 答错、背卡 Again | `error` |
| 删除/重置/交卷确认弹窗出现 | `warning` |
| 普通按钮按下 | `tap` |

---

## 3. 视觉令牌扩展（纸 · 排版 · 层级）

### 3.1 排版刻度（新增工具类，写入 `index.css`）
| 类名 | 手机 `<768px` | 桌面 `≥768px` | 用途 |
| :--- | :--- | :--- | :--- |
| `.zsb-t-display` | 22px / 1.3 / 700 WenKai | 28px / 1.25 / 700 | 页面大标题 |
| `.zsb-t-title` | 17px / 1.4 / 700 | 18px / 1.4 / 700 | 区块标题 |
| `.zsb-t-reading` | 16px / 1.7 / 400 | 15.5px / 1.75 / 400 | 题干、笔记正文 |
| `.zsb-t-ui` | 14px / 1.45 / 500 | 13px / 1.45 / 500 | 按钮、Tab、选项 |
| `.zsb-t-meta` | 12px / 1.4 / 400 mono tabular | 11.5px / 1.4 | 元数据、计数 |

实现示例：
```css
.zsb-t-display { font-family: "LXGW WenKai", serif; font-weight: 700; font-size: 22px; line-height: 1.3; letter-spacing: -0.01em; }
@media (min-width: 768px) { .zsb-t-display { font-size: 28px; line-height: 1.25; } }
```
（其余 4 个照此模式写。）

### 3.2 纸张层级规则
| 层级 | 背景 | 边框 | 阴影 | 用例 |
| :--- | :--- | :--- | :--- | :--- |
| L0 画布 | `--zsb-canvas` + 颗粒 | 无 | 无 | 页面底 |
| L1 纸面 | `--zsb-surface` | `--zsb-border` 1px | `--zsb-shadow-1` | 卡片、列表组 |
| L2 浮签 | `--zsb-surface` | `--zsb-border-strong` 1px | `--zsb-shadow-2` | 悬停卡片、浮条、Toast |
| L3 抽屉 | `--zsb-surface` | 顶部 1px | `--zsb-shadow-3` | BottomSheet、Modal、命令面板 |

**禁止卡片套卡片超过 2 层**；L1 内部分组用 `border-t border-dashed border-[var(--zsb-border)]` 发丝线，不再嵌套边框盒子。

### 3.3 新增语义类
```css
.zsb-paper { background: var(--zsb-surface); border: 1px solid var(--zsb-border); border-radius: var(--zsb-radius-md); box-shadow: var(--zsb-shadow-1); }
.zsb-paper-float { background: var(--zsb-surface); border: 1px solid var(--zsb-border-strong); border-radius: var(--zsb-radius-md); box-shadow: var(--zsb-shadow-2); }
.zsb-hairline { border-top: 1px dashed var(--zsb-border); }
.zsb-ink-underline { background-image: linear-gradient(var(--zsb-accent), var(--zsb-accent)); background-size: 0% 1.5px; background-position: 0 100%; background-repeat: no-repeat; transition: background-size var(--zsb-dur-base) var(--zsb-ease-out); }
.zsb-ink-underline:hover, .zsb-ink-underline[aria-current="page"] { background-size: 100% 1.5px; }
```

---

## 4. 新增通用组件（目录 `frontend/src/components/ink/`）

> 全部由 **Antigravity** 实现。每个组件一个文件，统一从 `components/ink/index.ts` 导出。所有动效参数引用 `lib/motion.ts`。

### 4.1 `InkPressable.tsx` — 统一按压反馈
```ts
interface InkPressableProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  haptic?: HapticKind | false;   // 默认 "tap"
  variant?: "ink" | "soft" | "ghost" | "seal"; // 映射 zsb-btn-ink / zsb-btn-soft / 透明 / 朱砂实底
  size?: "sm" | "md" | "lg";     // 高度 32 / 40 / 48；手机端 md、lg 最小 44
}
```
- 实现：`motion.button`，`whileTap={{ scale: 0.97 }}`，`transition={SPRING.press}`；`onPointerDown` 触发 haptic。
- 禁用态：`opacity: 0.5`，不触发 whileTap。
- 验收：按压时无布局抖动；reduced motion 下无缩放。

### 4.2 `SealStamp.tsx` — 朱砂落印（升级复用 `SketchCraft.tsx` 的 `InkVerdictStamp` 视觉）
```ts
interface SealStampProps {
  text: string;            // 1–4 个汉字，如「正」「已掌握」「达线」「开考」
  tone?: "seal" | "sage" | "ink"; // 朱砂 / 青绿(成功) / 墨(中性)
  size?: 40 | 56 | 88;     // 默认 56
  play?: boolean;          // true 时播放落印
  onImpact?: () => void;   // 冲击帧回调（用于 haptic）
}
```
- 结构：外框 `div`（圆角 6px，边框 2px `--zsb-seal-red`，文字 WenKai 700，字号 = size×0.36），整体 `rotate(-6deg)`；亮色 `mix-blend-mode: multiply`。
- 动画时间线：
  | t | 事件 |
  | :--- | :--- |
  | 0ms | 初始 `scale 1.6, rotate -14deg, opacity 0` |
  | 0→~260ms | 弹簧 `SPRING.seal` 到 `scale 1, rotate -6deg, opacity 1` |
  | 90ms | 调用 `onImpact()` |
  | 120ms | 晕墨环：同尺寸边框 div，`scale 1→1.5`、`opacity 0.35→0`，`DUR.slow`、`EASE.out` |
- reduced motion：直接显示终态，`onImpact` 立即调用。

### 4.3 `InkStrike.tsx` — 墨痕划线（答错/排除法）
```ts
interface InkStrikeProps { active: boolean; tone?: "danger" | "muted"; className?: string }
```
- 绝对定位覆盖父元素文本区，`<svg viewBox="0 0 100 10" preserveAspectRatio="none">`，路径 `M1 6 C 30 3, 70 8, 99 4`，`stroke-width: 2.25`（`vector-effect: non-scaling-stroke`），`stroke-linecap: round`。
- 动画：`pathLength 0→1`，`DUR.base + 40ms = 260ms`，`EASE.inOut`。
- `tone="danger"` 用 `--zsb-danger`；`"muted"` 用 `--zsb-text-muted` 且父元素 `opacity: 0.45`。

### 4.4 `TickerNumber.tsx` — 数字滚轮
```ts
interface TickerNumberProps { value: number; decimals?: 0 | 1; suffix?: string; className?: string }
```
- 每位数字一列，列内 0–9 竖排，`translateY(-digit × 1em)`；`line-height: 1em; height: 1em; overflow: hidden`。
- 过渡 `DUR.slow + 100ms = 420ms`、`EASE.out`；首屏挂载不动画（`useRef(isFirst)`）。
- 无障碍：外层 `aria-label={formatted}`，内部列 `aria-hidden`。
- 字体强制 `.font-mono-index`（等宽防抖）。

### 4.5 `InkProgress.tsx` — 墨线进度（线 + 环）
```ts
interface InkProgressProps { value: number; /*0–1*/ variant?: "line" | "ring"; size?: number; tone?: "accent"|"sage"|"warm"|"danger"; label?: string }
```
- line：高 3px，底色 `--zsb-surface-soft`，前景 `scaleX(value)`，`transform-origin: left`，`DUR.slow`。
- ring：SVG `circle` r=(size-4)/2，`pathLength` 绑定 value；起点 12 点钟；终点放一个 3px 墨点。
- 必须带 `role="progressbar" aria-valuenow`。

### 4.6 `PageTurn.tsx` — 翻页容器
```ts
interface PageTurnProps { pageKey: string | number; dir: 1 | -1; children: React.ReactNode }
```
- `AnimatePresence mode="popLayout" custom={dir}` + `variants={pageTurn}`；外层 `style={{ perspective: 1200 }}`。

### 4.7 `ScrollHeader.tsx` — 手机滚动压缩标题
```ts
interface ScrollHeaderProps { title: string; subtitle?: string; right?: React.ReactNode }
```
- 仅 `<768px` 生效；`useScroll()` 取 `scrollY`，`useTransform(scrollY, [0, 48], [1, 0.73])` 作用于标题 `scale`（22px→16px 视觉），`transform-origin: left center`；`[0,24]→[0,1]` 控制背景 `opacity`（背景层 `--zsb-surface`/92% + 底部发丝线）。
- 粘顶 `top: env(safe-area-inset-top)`；高度固定 52px，不引起布局跳动。
- reduced motion：标题不缩放，只切换背景。

### 4.8 `InkToast.tsx` + `stores/toast.ts` — 统一墨签提示
```ts
// stores/toast.ts（zustand）
type ToastTone = "ok" | "warn" | "err" | "info";
interface ToastItem { id: string; tone: ToastTone; text: string; action?: { label: string; onClick: () => void }; ttl?: number /*默认 3200ms，含 action 时 5000ms*/ }
export const useToast: () => { push(t: Omit<ToastItem,"id">): string; dismiss(id: string): void; items: ToastItem[] };
```
- 位置：手机顶部 `safe-area + 8px` 居中，宽 `calc(100vw - 24px)`；桌面右上 `top 16px right 16px`，宽 360px。最多同时 3 条，新条在上。
- 动画：从上 `y: -12 → 0` + 透明度，`DUR.base`；离开 `DUR.quick`；手机可上滑关闭（`drag="y"`，`offset.y < -24` 关闭）。
- 左侧 3px 色条：ok=`--zsb-success`、warn=`--zsb-warning`、err=`--zsb-danger`、info=`--zsb-accent`。
- 挂载点：`Layout.tsx` 根部 `<InkToastHost />`。
- 迁移：`MockExamPage` 的 `notice` / `showToast` 改为调用 `useToast().push`（删除自建 notice 条）。

### 4.9 `EmptyState.tsx` — 品牌空态
```ts
interface EmptyStateProps { glyph: "brush" | "seal" | "scroll" | "compass"; title: string; hint?: string; action?: { label: string; onClick: () => void } }
```
- 结构：72px 线稿 SVG（1.5px 墨线，`--zsb-text-muted`；4 个 glyph 各自手写 path：毛笔 / 印章 / 卷轴 / 罗盘）→ 标题 `.zsb-t-title` → 提示 `.zsb-t-meta` → `InkPressable variant="soft"`。
- 入场：`fadeRise`。线稿 path 用 `pathLength 0→1` `DUR.scene`（这是空态唯一主动画）。

### 4.10 `FlowRibbon.tsx` — 连学流顶部丝带（见 §7.2）
### 4.11 `SessionRecapSheet.tsx` — 复盘手札（见 §7.3）
### 4.12 `ForecastBars.tsx` — 记忆潮汐柱状（见 §8.4）

### 4.13 升级既有 `components/mobile/BottomSheet.tsx`
- 替换硬编码弹簧为 `SPRING.sheet`。
- 新增可选 `snapPoints?: number[]`（视口高度比例，如 `[0.5, 0.92]`）：拖拽结束按 `velocity.y` 方向吸附到相邻档位；低于最低档 40% 或 `velocity.y > 480` 关闭（保留现有阈值 `offset.y > 88`）。
- 打开时背景遮罩 `rgba(21,19,16,0.36)` 透明度 `DUR.base`；内容区底部 `padding-bottom: max(16px, env(safe-area-inset-bottom))`。

---

## 5. 全局壳层（Layout / 导航 / 主题 / 命令面板）

### 5.1 方向感知路由转场
新建 `frontend/src/lib/useRouteMotion.ts`：
```ts
import { useLocation } from "react-router-dom";
import { useRef } from "react";
import type { RouteMotionKind } from "./motion";

const TAB_ORDER = ["/", "/practice", "/mock-exam", "/flashcards"] as const;

export function useRouteMotion(): RouteMotionKind {
  const { pathname } = useLocation();
  const prev = useRef(pathname);
  const kindRef = useRef<RouteMotionKind>("fade");
  if (prev.current !== pathname) {
    const from = TAB_ORDER.indexOf(prev.current as never);
    const to = TAB_ORDER.indexOf(pathname as never);
    kindRef.current =
      pathname === "/" || prev.current === "/" ? "fade"
      : from >= 0 && to >= 0 ? (to > from ? "tab-right" : "tab-left")
      : to < 0 ? "push"
      : "pop";
    prev.current = pathname;
  }
  return kindRef.current;
}
```
改 `Layout.tsx:1093-1107`：
```tsx
const routeKind = useRouteMotion();
<AnimatePresence mode="wait" custom={routeKind}>
  <motion.div key={location.pathname} custom={routeKind} variants={routeVariants}
    initial="initial" animate="animate" exit="exit">
```
- 首页 `/` 始终 `fade`（3D 画布常驻背景，避免横移撕裂）。
- 验收：底栏从「刷题」点「背卡」，新页从右滑入 16px；点「星图」只淡入；从「更多」进「错题本」为 push。

### 5.2 手机底栏 `MobileTabBar.tsx` 升级
- 保留现有 `layoutId="zsb-mobile-tab-indicator"`，过渡改 `SPRING.layout`。
- 激活态图标：`strokeWidth 1.75 → 2.25`，颜色 `--zsb-accent`，标签字重 500→700；切换时图标 `y: 0 → -1.5` `DUR.quick`。
- 徽标：「背卡」显示统一口径到期数（`subjects` 的 `due_card_count` 求和），用 `TickerNumber`，>99 显示 `99+`；「刷题」显示到期错题数（`getDueWrongReviews` 长度）。
- 点击当前已激活 Tab：页面滚回顶部（`window.scrollTo({top:0, behavior:"smooth"})`）。
- 触发 `triggerHaptic("select")`。

### 5.3 主题切换「墨晕揭幕」
在主题切换函数中：
```ts
function toggleThemeWithReveal(e: React.MouseEvent) {
  const apply = () => document.documentElement.classList.toggle("dark");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!("startViewTransition" in document) || reduce) return apply();
  const x = e.clientX, y = e.clientY;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = (document as any).startViewTransition(apply);
  vt.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 420, easing: "cubic-bezier(0.22,1,0.36,1)", pseudoElement: "::view-transition-new(root)" },
    );
  });
}
```
CSS：
```css
::view-transition-old(root), ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
```
- 保持现有主题持久化逻辑不变，只包一层。
- 不支持的环境直接切换（无报错）。

### 5.4 命令面板（升级 `Layout.tsx` 现有搜索弹窗，抽成 `components/CommandPalette.tsx`）
- 三个分组：**动作**（开始一键连学 / 切换主题 / 导入真题包 / 打开今日复盘）、**最近**（`localStorage["zsb.recentRoutes.v1"]` 最近 5 个路由）、**页面与科目**（现有条目）。
- 键盘：桌面 `Ctrl/⌘+K` 打开，`↑↓` 移动，`Enter` 执行，`Esc` 关闭；手机端从「更多」抽屉顶部搜索框进入，**不显示任何快捷键提示**。
- 打开动画：遮罩淡入 + 面板 `y: -8, scale: 0.98 → 0, 1`，`DUR.base`。
- 匹配：拼音首字母可选不做（YAGNI），只做 `includes` + 标题前缀优先排序。

### 5.5 骨架 → 内容交接
- `PageSkeleton` 退场 `DUR.quick` 透明度；内容区首个容器使用 `fadeRise`；列表使用 `listItem` 交错。
- 规则：骨架显示 < 120ms 时不显示骨架（`useDeferredShow(120)` 小钩子写在 `PageSkeleton.tsx` 内）。

---

## 6. 新逻辑引擎（Codex 负责，纯函数 + 单测）

> 目录：`frontend/src/lib/flow/`。全部为**无副作用纯函数**（store 除外），不得 import React 组件。每个文件配一个 Node 测试 `scripts/test_v021_<name>.mjs`，写法沿用 `scripts/test_v020_spatial_mobile_layout.mjs` 的模式。

### 6.1 `lib/flow/nextBestAction.ts` — 今日下一步推荐
```ts
export type ActionKind = "due_wrong" | "weak_drill" | "due_cards" | "mock" | "new_cards" | "explore";
export interface NbaInput {
  dueWrongCount: number;                    // getDueWrongReviews().length
  weakPatterns: WeakPatternOut[];           // getWeakPatterns()
  dueCardCount: number;                     // sum(subjects.due_card_count)
  newCardAvailable: number;                 // 今日剩余新卡额度内可学数量（getDueFlashcards 中 state==="new" 的数量）
  daysRemaining: number | null;             // plan/today
  daysSinceLastFullMock: number | null;     // 最近一次 full_4_subjects 且四科全交的距今天数；无则 null
  weakestSubjectCode: string | null;        // summarizeExamHistory().weakestSubjectCode
  completedQuestionsToday: number;
}
export interface NextAction {
  id: string; kind: ActionKind; title: string; subtitle: string;
  route: string; estMinutes: number; score: number; reason: string;
}
export function rankNextActions(input: NbaInput, limit = 5): NextAction[];
```
**评分公式（写死）**
| kind | 条件 | score | estMinutes | route |
| :--- | :--- | :--- | :--- | :--- |
| `due_wrong` | `dueWrongCount > 0` | `100 + 4 × min(dueWrongCount, 20)` | `ceil(1.5 × min(dueWrongCount, 20))` | `/wrong-book?tab=due` |
| `weak_drill` | 每个满足 `active_wrong_count > 0 \|\| (attempted_count >= 3 && mastery_level === "weak")` 的题型，取前 2 个 | `70 + 0.3 × weak_score` | `12` | `/practice?subject={id}&pattern={encode(pattern)}&prefer_unanswered=1` |
| `due_cards` | `dueCardCount > 0` | `60 + 2 × min(dueCardCount, 40)` | `ceil(0.25 × min(dueCardCount, 80))` | `/flashcards` |
| `mock` | `daysRemaining !== null && daysRemaining <= 30`：`80 + (daysSinceLastFullMock === null \|\| daysSinceLastFullMock >= 7 ? 20 : 0)`；否则若 `daysSinceLastFullMock === null \|\| >= 14`：`40`；否则不生成 | 见左 | `weakestSubjectCode ? 60 : 210` | 有最弱科：`/mock-exam?mode=single_subject&subject={code}`；否则 `/mock-exam?mode=full_4_subjects` |
| `new_cards` | `dueCardCount === 0 && newCardAvailable > 0` | `30` | `ceil(0.4 × min(newCardAvailable, 20))` | `/flashcards` |
| `explore` | 上面全部为空 | `20` | `15` | `/practice` |

- 排序：`score` 降序；同分按 kind 固定顺序 `due_wrong > weak_drill > due_cards > mock > new_cards > explore`；再按 `id` 字典序。
- `id` 规则：`${kind}` 或 `weak_drill:${subject_id}:${pattern}`。
- 文案模板（写死）：
  - due_wrong：title `清掉 {n} 道到期错题`，subtitle `遗忘曲线到点，先验真再刷新题`，reason `到期错题优先级最高`
  - weak_drill：title `专项攻克「{pattern去掉"题型:"前缀}」`，subtitle `{subject_name} · 正确率 {round(accuracy×100)}%（{attempted}次）`，reason `薄弱指数 {weak_score}`
  - due_cards：title `复习 {n} 张到期背卡`，subtitle `约 {est} 分钟`，reason `今日到期复习`
  - mock：title `{有最弱科 ? "{科目名}限时模考" : "四科全真模考"}`，subtitle `{距考 ≤30 天 ? "考前冲刺 · 每周至少一场" : "保持考场手感"}`，reason `距上次全真模考 {d ?? "—"} 天`
  - new_cards：title `学 {min(n,20)} 张新卡`，subtitle `今日新卡额度内`，reason `复习已清零`
  - explore：title `随便刷几题热身`，subtitle `暂无待办，保持手感`，reason `今日清零`
- **测试用例（至少 8 条）**：全空→仅 explore；只有到期卡→due_cards 第一；错题 25 道→score=180 且 est=30；weak 题型 attempted=1 且 active=0 不入选；距考 20 天且从未全真模考→mock score=100；距考 60 天且 10 天前模考→无 mock；同分排序稳定；limit 截断。

### 6.2 `lib/flow/studyFlowMachine.ts` + `stores/studyFlow.ts` — 一键连学流
**状态机（纯函数 reducer）**
```ts
export type FlowStepKind = "due_wrong" | "weak_drill" | "due_cards";
export interface FlowStep { kind: FlowStepKind; route: string; title: string; target: number; done: number; skipped: boolean }
export type FlowState =
  | { status: "idle" }
  | { status: "running"; date: string; steps: FlowStep[]; index: number; startedAt: number; stats: FlowStats }
  | { status: "recap"; date: string; steps: FlowStep[]; startedAt: number; endedAt: number; stats: FlowStats };
export interface FlowStats { attempts: number; correct: number; cardsReviewed: number; wrongCleared: number }
export type FlowEvent =
  | { type: "START"; date: string; now: number; actions: NextAction[] }
  | { type: "PROGRESS"; kind: FlowStepKind; delta: number; correct?: boolean }
  | { type: "SKIP" }
  | { type: "FINISH_STEP" }
  | { type: "ABORT" }
  | { type: "CLOSE_RECAP" }
  | { type: "DAY_ROLLOVER"; date: string };
export function flowReducer(state: FlowState, event: FlowEvent, now: number): FlowState;
```
- `START`：从 `actions` 中按顺序取 `due_wrong`、第一个 `weak_drill`、`due_cards` 组成最多 3 步（缺哪个跳过）；target：due_wrong=`min(n,20)`，weak_drill=`10`，due_cards=`min(n,40)`。若 0 步则保持 `idle`。
- `PROGRESS`：当前步 kind 匹配才累加 `done += delta`；更新 stats；`done >= target` 时自动等价 `FINISH_STEP`。
- `FINISH_STEP` / `SKIP`：index+1；越界进入 `recap`（`endedAt = now`）。
- `ABORT`：回 `idle`（不保存复盘）。`CLOSE_RECAP`：回 `idle`。
- `DAY_ROLLOVER`：`date` 不同则回 `idle`。
- **持久化**：`stores/studyFlow.ts`（zustand + `persist`），key `zsb.studyFlow.v1`；启动时若 `state.date !== 今日学习日`（按 workspace `day_rollover_hour`，默认 4）则派发 `DAY_ROLLOVER`。
- **接入点（Antigravity 在页面里调用，每处 ≤ 5 行）**：
  - `PracticePage` `submitMutation.onSuccess`：`flow.progress(kindForRoute, 1, data.grading_status === "correct")`
  - `WrongFsrsReviewPanel` 提交成功：`flow.progress("due_wrong", 1, status === "correct")`
  - `FlashcardsPage` 评分成功：`flow.progress("due_cards", 1)`
  - `kindForRoute`：URL 含 `pattern=` 视为 `weak_drill`，否则不计入。
- **测试用例（至少 10 条）**：空 actions START 保持 idle；3 步完整走完进 recap；PROGRESS kind 不匹配不累加；达到 target 自动下一步；SKIP 最后一步进 recap；ABORT 回 idle；DAY_ROLLOVER 同日不变/异日重置；stats 正确累计；recap 时长=endedAt-startedAt；持久化序列化往返一致。

### 6.3 `lib/flow/sessionRecap.ts` — 复盘统计
```ts
export interface RecapView {
  minutes: number; accuracyPct: number | null; attempts: number; cardsReviewed: number;
  wrongCleared: number; stepsDone: number; stepsTotal: number;
  verdict: "full" | "partial" | "light";   // 全部完成且正确率≥70% → full；完成≥1步 → partial；否则 light
  sealText: "圆满" | "有进" | "已到";       // 与 verdict 一一对应
  headline: string;                         // 见下
}
export function buildRecap(state: Extract<FlowState, { status: "recap" }>): RecapView;
```
- `minutes = max(1, round((endedAt - startedAt)/60000))`；`accuracyPct = attempts ? round(correct/attempts×100) : null`。
- headline：full=`今日一页已写满，正确率 {acc}%`；partial=`完成 {stepsDone}/{stepsTotal} 步，明天接着来`；light=`打卡成功，哪怕一题也算数`。
- 测试：三种 verdict 边界（69% / 70%）、attempts=0 时 accuracy=null。

### 6.4 `lib/flow/fsrsForecast.ts` — 记忆潮汐 7 日预测
```ts
export interface ForecastBucket { dayOffset: number; /* -1=已逾期, 0=今天 … 6 */ label: string; count: number }
export function forecastDue(cards: Array<{ fsrs_state?: { state: string; due_at: string } | null }>, now: Date, rolloverHour = 4): ForecastBucket[];
```
- 只统计 `state !== "new"` 的卡（与 v0.20 审计口径一致）。
- 学习日边界：本地时间 `rolloverHour` 点；`due_at < 今日学习日开始` → `-1`；之后按天分桶到 0–6；超过 6 天不计。
- label：`-1`→`逾期`，`0`→`今天`，`1`→`明天`，其余 `周一…周日`（按目标日星期）。
- 返回固定 8 个桶（含逾期），count 可为 0。
- 测试：跨午夜但未过 4 点仍算前一天；new 卡排除；8 个桶顺序固定。

### 6.5 `lib/offlineEngine/fsrs5.ts` 增加 `previewIntervals`
```ts
export function previewIntervals(state: FsrsStateLike, now: Date): Record<1 | 2 | 3 | 4, number /* 天，可为小数 */>;
```
- 复用现有 `advance` 逻辑在**副本**上分别以 rating 1–4 推演，返回 `scheduled_days`（不修改原状态）。
- 前端格式化（Antigravity）：`<1 天` 显示分钟（`round(d×1440)`，最少 `1分钟`），`<30 天` 显示 `N天`，否则 `N月`（`round(d/30)`）。
- 测试：返回 4 个键且单调非减 `1 ≤ 2 ≤ 3 ≤ 4`；不修改入参（深比较）。

### 6.6 后端增量字段 `wrong_book_id`（错因墨签用）
- `backend/app/schemas/question.py` 的 `PracticeSubmitOut` 新增 `wrong_book_id: int | None = None`（只增不删）。
- 判分写入错题本的位置（`backend/app/services/grading.py` 或 `routers/practice.py`，Codex 自行定位）在答错/部分正确加入错题本后回填该 id；答对时为 `None`。
- `frontend/src/lib/offlineEngine/index.ts` 离线提交返回同字段。
- 运行 `npm --prefix frontend run gen:api` 或手动同步 `frontend/src/api/types.ts` 的 `PracticeSubmitOut`。
- 测试：在 `backend/tests/` 新增 1 个用例：答错返回非空且等于错题本行 id，答对返回 `None`。后端全量 pytest 必须保持 0 失败。

---

## 7. 签名体验（新颖性核心）

### 7.1 「今日一页」Daily Folio（首页核心卡片）
- 新组件 `components/flow/DailyFolio.tsx`，替换首页现有「今日学习达成 + 今日提分闭环」两块的**位置**（`TodayBoostLoopPanel` 保留文件但首页改用 DailyFolio；其三步逻辑由 NBA 取代）。
- 结构（手机 390 宽）：
```
┌──────────────────────────────────────┐
│ 十二月十日 · 周四        [距考 128 天印] │  ← .zsb-t-meta + SealStamp size=40 tone=ink
│ 今日一页                               │  ← .zsb-t-display
│ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │
│ ① 清掉 6 道到期错题        约 9 分钟 →  │  ← NBA 第 1 条（加粗、朱砂序号）
│ ② 专项攻克「定积分换元」    约 12 分钟 → │
│ ③ 复习 18 张到期背卡       约 5 分钟 →  │
│ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │
│ [ 一键连学 · 约 26 分钟 ]  (seal 实底)   │  ← InkPressable variant="seal" size="lg"
│ 今日已刷 12 题 · 背 20 卡 · 专注 35 分    │  ← TickerNumber ×3
└──────────────────────────────────────┘
```
- 未设置考试日期时，右上印章位置替换为文字按钮「设置考试日期」（沿用 v0.20 入口逻辑）。
- 「一键连学」= `flow.start(rankNextActions(...))` 后 `navigate(steps[0].route + "&flow=1")`（route 无 `?` 时用 `?flow=1`）。
- 若 `flow.status === "running"`：按钮文案改为「继续连学 · 第 {index+1}/{steps.length} 步」。
- 动效：卡片 `fadeRise`；三条列表 `listItem` 交错；数字 `TickerNumber`。
- 手机底部浮条主按钮（`DashboardPage.tsx:1513` 附近）文案改为「一键连学」或「继续连学」，行为同上。

### 7.2 连学流丝带 FlowRibbon
- 新组件 `components/flow/FlowRibbon.tsx`，在 `Layout.tsx` 主内容区顶部渲染；仅 `flow.status === "running"` 时显示。
- 外观：高 36px，L2 浮签，左侧 3 个步骤点（完成=朱砂实心圆 8px，当前=朱砂描边+内部 `InkProgress ring size=14`，未到=发丝空心），中间文字 `第 2/3 步 · 专项攻克「定积分换元」 4/10`，右侧「跳过」「结束」两个 ghost 按钮（≥44px 触控区）。
- 步骤完成瞬间：当前圆点 `SealStamp size=40 text="毕"` 小号落印 + `success` 触感，600ms 后自动 `navigate(下一步 route + flow=1)`，期间显示 `下一步：复习 18 张到期背卡`。
- 手机端位置：在 `ScrollHeader` 之下 sticky；刷题页底部 Dock 不被遮挡。
- 最后一步完成 → 打开 `SessionRecapSheet`。

### 7.3 复盘手札 SessionRecapSheet
- `BottomSheet snapPoints={[0.92]}`；内容：
  1. 顶部 `SealStamp size=88 text={recap.sealText} play`（主动画，`onImpact` → `success`）。
  2. `.zsb-t-display` 显示 `recap.headline`。
  3. 4 宫格指标（`TickerNumber`）：用时(分)、正确率(%)、刷题数、背卡数；`wrongCleared>0` 时第 5 行「清零错题 N 道」。
  4. 按钮行：「生成打卡图」（复用 `renderCheckinCardDataUrl`，下载/分享）、「完成」（`CLOSE_RECAP`）。
- 桌面端同组件以居中 Modal 呈现（宽 440px）。

### 7.4 错因墨签（答错后 1 秒内一键归因）
- 新组件 `components/practice/ErrorCauseChips.tsx`；在刷题页答错/部分正确的结果区下方出现。
- 4 个 chip：`概念不清(concept)`、`计算失误(calculation)`、`审题偏差(reading)`、`粗心(careless)`；横向排列，手机 `zsb-chip-scroll`。
- 点击 → `api.patchWrongBook(result.wrong_book_id, { error_tag })` → chip 变实底朱砂 + `select` 触感 + Toast `已记为「计算失误」`（含「撤销」action，5s 内调用 patch 清空）。
- `wrong_book_id` 为空则不渲染。
- 错题本页新增按错因筛选 chip（见 §8.5），带数量。

### 7.5 排除法（刷题选项长按划掉）
- 新 hook `lib/useEliminations.ts`：`Map<questionId, Set<optionKey>>` 保存在组件内存（切题保留，离开页面清空，不上报后端）。
- 交互：选项**长按 450ms**（手机）或**右键 / Alt+点击**（桌面）切换排除；被排除选项：`InkStrike tone="muted" active` + 文字 `opacity .45` + 不可选中（点击无效并轻提示 `长按可恢复`，同一会话只提示 1 次）。
- 触感：`select`。提交后排除标记保持显示，便于复盘。
- 首次使用引导：本地 `zsb.hint.eliminate.v1` 未设置时，在第一道选择题选项区下方显示一行 `.zsb-t-meta`「小技巧：长按选项可用排除法划掉」，点 × 永久关闭。

---

## 8. 逐页升级规格

> 每页格式：**目标 → 信息架构 → 动效清单（主动画 ≤2）→ 逻辑/新功能 → 文件 → 验收**。手机为 390×844，桌面为 1440×900。

### 8.1 星图首页 `/`（DashboardPage）
- **目标**：3D 星图仍是背景主角，前景只有「今日一页」一个焦点。
- **信息架构**：
  - 手机：顶部状态行（日期 + 主题按钮）→ 3D 星图（全屏背景）→ 底部「一键连学」浮条（`DashboardPage.tsx:1505` 位置）→ 点「今日任务」打开 `BottomSheet` 内含 `DailyFolio` + 各科进度。
  - 桌面：右侧 dock（`DashboardPage.tsx:1095` 区域 `zsb-spatial-hud`）内容替换为 `DailyFolio`；各科进度移至 dock 下半，每科一行：色点 + 名称 + `InkProgress line`（`mastery_rate`）+ `卡 {due_card_count} · 错 {wrong_count}`。
- **动效**：① DailyFolio `fadeRise`；② 一键连学按钮按压。3D 节点 hover/选中逻辑不变。
- **逻辑**：NBA 输入数据全部来自已有 query（`subjects`、`plan-today`、`weak-patterns`、`due-wrong-reviews`、`exam-sessions`）；在 `DashboardPage` 内用 `useMemo` 组装 `NbaInput`。
- **文件**：`components/flow/DailyFolio.tsx`（新）、`DashboardPage.tsx`（替换引用，净增 ≤ +60 行）。
- **验收**：首屏 2 秒内出现 DailyFolio；NBA 第一条与 §6.1 公式一致；未设日期显示设置按钮；3D 未被遮挡超过 40% 面积（手机）。

### 8.2 刷题 `/practice`（PracticePage）
- **目标**：沉浸、单手、每题都有落墨反馈。
- **信息架构（手机）**：`ScrollHeader`（科目 + 进度 `3/20`）→ 题干卡（`.zsb-t-reading`）→ 选项列表（每项 ≥52px 高，左侧 A/B/C 字母圆 28px）→ 结果区（对/错印章 + 解析折叠 + 错因墨签）→ 底部 `StickyActionDock`（上一题 / 提交或下一题 / 笔记）。
- **动效**：
  1. 题目切换 `PageTurn`（`dir` 由 `currentIndex` 增减决定）。
  2. 判分反馈：答对 → 选中项边框变 `--zsb-success`，结果区 `SealStamp text="正" tone="sage" size=56`；答错 → 错选项 `InkStrike tone="danger"`、正确项边框 `--zsb-success` 渐显、容器 `x: [0,-3,3,-2,0]` 220ms（reduced motion 关闭抖动）。
- **逻辑**：
  - 排除法（§7.5）、错因墨签（§7.4）、连学流进度上报（§6.2）。
  - 手机左右滑切题：保持 `detectHorizontalSwipe` 判定；新增**跟手位移**：拖动时题卡 `x = offset × 0.35`，松手未达阈值以 `SPRING.card` 回弹。
  - 速刷模式自动下一题延迟维持现值（650/950ms），在延迟期间结果区底部显示 `InkProgress line` 倒计时。
- **文件**：`components/practice/ErrorCauseChips.tsx`、`components/practice/OptionRow.tsx`（新，封装选项行：选中/排除/对错态 + 长按）、`lib/useEliminations.ts`；`PracticePage.tsx` 只替换选项渲染与结果区引用（净增 ≤ +80）。
- **验收**：答对出现「正」印且 success 触感；答错划线 260ms 内完成；长按 450ms 划掉选项且无法误选；滑动切题跟手、回弹无抖；`Maximum update depth` 回归不复现（沿用 v0.20 修复）。

### 8.3 模考 `/mock-exam`（MockExamPage）
- **目标**：模考要有「进考场」的仪式感与「出成绩」的揭晓感。
- **新组件**：`components/exam/ExamCeremony.tsx`、`components/exam/ExamTimerInk.tsx`、`components/exam/ScoreReveal.tsx`。
- **开考仪式**（进入考试视图时，每场一次）：
  | t | 事件 |
  | :--- | :--- |
  | 0ms | 全屏 L3 遮罩（`--zsb-canvas` 96%）淡入 `DUR.quick` |
  | 0–320ms | 试卷纸（240×320 线稿矩形 + 3 行横线）`y: 40→0` `EASE.out` |
  | 600ms | `SealStamp text="开考" size=88 play`，`onImpact` → `success` |
  | 1300ms | 遮罩淡出 `DUR.slow` |
  - 任意点击立即跳过；reduced motion 直接跳过整个仪式。
- **计时器墨线** `ExamTimerInk`：页面顶部 3px 线 `scaleX = 剩余/总时长`（计时类允许 `linear`，每秒更新一次而非每帧）；剩余 ≤15 分钟线色 `--zsb-warning`；≤5 分钟 `--zsb-danger`，且**每整分钟**数字 `scale 1→1.08→1` 一次（单次 `DUR.slow`）+ `warning` 触感。数字 `font-mono-index` 显示 `mm:ss`。
- **成绩揭晓** `ScoreReveal`：科目行 `listItem` 交错（step 60ms 覆盖默认 30ms，仅此处）；每科分数 `TickerNumber`；仅四科全交时最后出现 `SealStamp text={达到目标 ? "达线" : "未达"} tone={达到 ? "sage" : "seal"}`；单科只显示得分率与「未完成四科，不折算」（v0.20 规则）。
- **其他**：`notice` 全部迁移到 `useToast`；真题空态改用 `EmptyState glyph="scroll"`（文案沿用 v0.20：「内置没有真题卷，需要导入带 真题: 标签的题」）。
- **验收**：仪式总长 ≤1.6s 可跳过；计时线不掉帧（每秒 1 次更新）；单科不出现达线印章；MockExamPage 净增 ≤ +60 行。

### 8.4 背卡 `/flashcards`（FlashcardsPage）
- **目标**：让「明天要背多少」可见，评分有手感。
- **信息架构（手机）**：`ScrollHeader`（「背卡」+ 到期数）→ `ForecastBars`（记忆潮汐，高 64px）→ 卡片舞台（3D 翻转）→ `StickyActionDock`（未翻面：翻面；已翻面：4 个评分按钮，每个下方小字显示 `previewIntervals` 结果）。
- **ForecastBars**：8 根柱（逾期 + 7 天），高度按 `count / max(counts)`，逾期柱 `--zsb-danger`、今天 `--zsb-accent`、其余 `--zsb-border-strong`；柱顶数字 `.zsb-t-meta`；首次进入柱 `scaleY 0→1` 交错 30ms（主动画 ①）。数据：`api.listFlashcards()` → `forecastDue()`。
- **卡片翻转**（主动画 ②）：`rotateY 0→180` `SPRING.card`，`backface-visibility: hidden`，正反两面绝对定位。
- **手机滑动评分**：已翻面时可横滑——右滑 > 96px = Good(3)，左滑 > 96px = Again(1)；拖动中卡片 `rotate = offset × 0.04deg`，并叠加 12% 透明度色罩（右绿 `--zsb-success` / 左红 `--zsb-danger`）与角标文字「记得」/「忘了」；未过阈值 `SPRING.card` 回位。Hard/Easy 仍用按钮。
- **评分按钮文案**：`忘了 · {I1}` / `模糊 · {I2}` / `记得 · {I3}` / `简单 · {I4}`。
- **验收**：Forecast 数字与 `forecastDue` 一致，今日柱 = 首页/底栏到期数（同一口径）；滑动评分触发对应 rating 与触感；预览间隔单调。

### 8.5 错题本 `/wrong-book`（WrongBookPage）
- **信息架构**：`ScrollHeader` → 顶部「重测清零」环（`InkProgress ring size=56`，值 = 1 − 到期错题/错题总数）+ 文案 `今日待重测 {n} 道` → Tab（到期 / 全部 / 薄弱题型）→ 筛选 chip（科目、**错因**：概念/计算/审题/粗心/未归因，带计数）→ **时间轴分组**列表（今天 / 昨天 / 本周 / 更早，按 `last_wrong_at`）。
- **动效**：① 列表 `listItem`；② 标记掌握时行向左收起（`height` 不动画——改为 `opacity 0, x: -24` 后由 `AnimatePresence` + `layout` 让下方行 `SPRING.layout` 补位）。
- **逻辑**：行左滑 > 80px 露出「已掌握」按钮（手机）；点按后 `patchWrongBook(id, { mastery_status: "mastered" })`，Toast 带「撤销」（5s 内恢复原状态）。空态 `EmptyState glyph="seal" title="错题已清零"`。
- **验收**：错因筛选计数正确；撤销可恢复；时间分组边界按本地学习日（rollover 4 点）。

### 8.6 知识工作台 `/knowledge`（KnowledgeStudioPage + SyllabusRoadmapView + KnowledgeGraph3D）
- **测绘路线**：`SyllabusRoadmapView` 中章节连线改为 SVG 路径：已掌握段实线 `--zsb-accent` 2.25px、当前段实线 + 一次性 `pathLength 0→1`（`DUR.scene`，进入视口时播放一次，`useInView once`）、未学段 1px 虚线 `4 4`。
- **节点点击**：手机打开 `BottomSheet snapPoints=[0.5,0.92]`，内容：章节名、考纲分值、题数、笔记数、到期卡数、三个按钮（刷本节 / 背本节 / 看笔记）。
- **3D 图谱**：仅调整工具栏按钮按压反馈为 `InkPressable`；不改场景。
- **验收**：路线描线每次进入页面最多播放一次；BottomSheet 两档吸附可用。

### 8.7 计划与专注 `/plan`（PlanFocusPage）
- **新增**：
  1. **专注计时环**：`InkProgress ring size=200`，中心 `mm:ss`（`TickerNumber` 不用于秒数，秒数直接渲染 tabular）；开始/暂停用 `InkPressable size=lg`；结束时 `SealStamp text="专注" tone="sage"`。
  2. **周热力日历**：最近 12 周 × 7 天方格（手机 10px 格、桌面 12px 格，间距 2px），颜色 5 档：0 / 1–24 / 25–59 / 60–119 / ≥120 分钟，对应 `--zsb-surface-soft` 与朱砂 20%/40%/65%/100% 透明度；数据来自 `focus/stats?days=84` 的 `daily_trend`。点击格子 Toast 显示 `12月3日 · 专注 45 分钟`。
- **冲刺页**：500 分走势仍按 v0.20 规则；柱状图入场 `scaleY` 交错。
- **验收**：热力格数 = 84；色阶边界正确；计时环每秒更新且后台切回时间不漂移（以 `Date.now()` 差值计算）。

### 8.8 院校政策 `/policy`（PolicyAdmissionPage）
- **分数标尺**：横向测绘尺 200–400 分（每 10 分小刻度、50 分大刻度带数字），标记三个游标：`省控线 303`（墨色三角）、`目标分`（朱砂三角）、`最近四科折算`（仅四科全交时出现，青绿圆点）；游标入场 `x` 从 200 位置滑到目标值 `SPRING.drift`（主动画 ①）。
- **院校卡**：L1 纸面，hover 升至 L2；分差徽标 `+12 / −8` 用 `TickerNumber`。
- **验收**：无四科成绩时不显示折算游标；目标分默认 303（v0.20 已统一）。

### 8.9 IT 实验室 `/it-lab`（ItLabPage）
- 进制/子网练习的每一位数字使用「翻牌位」：点击切换 0/1 时 `rotateX 0→180` 半程换值（`DUR.quick` ×2），答对整行 `SealStamp size=40 text="正"`。
- 结果对比行：用户答案与正确答案逐位对齐，错位用 `--zsb-danger` 下划线（`zsb-ink-underline` 常显）。
- 验收：快速连点无错位（动画中断时以最新值为准）。

### 8.10 AI 工具 `/ai-tools`（AiToolsPage + AiTutorBox）
- 流式输出时末尾显示墨点光标：`::after` 内容 `▍`，`animation: zsbCaret 1s steps(2) infinite`（仅流式中挂类名，结束移除）。
- 输出完成后整段 `opacity .85→1` 一次 `DUR.base`。
- OCR 拍照入口（手机）：按钮组「拍照 / 相册」保持 v0.20 文案，按压 `InkPressable`。
- 验收：非流式状态不存在任何循环动画。

### 8.11 导入导出 `/import-export`（ImportExportPage + WechatImportWorkbench）
- 拖拽区：虚线框 `2px dashed --zsb-border-strong`，拖入时边框变 `--zsb-accent`、背景 `--zsb-accent-soft`、中心印章图标 `scale 1→1.06`（`DUR.quick`）。
- 导入进度：`InkProgress line`；完成摘要「新增 N 题 / 更新 M 题 / 跳过 K 题」用 `TickerNumber`，并 Toast `ok`。
- 验收：拖入/拖出状态切换无闪烁（使用 dragenter 计数器）。

### 8.12 设置 `/settings`（SettingsPage）
- iOS 风分组列表：每组 L1 纸面，行高 ≥52px，行间 `zsb-hairline`；组标题 `.zsb-t-meta` 大写间距 0.06em。
- 主题行：三段控件（浅 / 深 / 跟随系统），选中滑块 `layoutId="zsb-theme-seg"` + `SPRING.layout`；切换调用 §5.3 揭幕。
- **双端分栏**：保留「Windows 桌面端」与「iOS / Web OTA」两个独立分组，**不得合并按钮组**（不变量 5）。
- 验收：手机端默认展开 iOS/Web OTA 分组、折叠 Windows 详情（沿用 MASTER.md 规则）。

---

## 9. DSH 任务：动效门禁脚本

### 9.1 新建 `scripts/check_motion_gates.py`（stdlib only）
- 扫描 `frontend/src/**/*.tsx|*.ts|*.css`。
- 规则与处理：
  | 规则 ID | 检查 | 例外 |
  | :--- | :--- | :--- |
  | M1 | `animate-bounce` / `animate-ping` 出现即失败 | 无 |
  | M2 | `animate-pulse` 只允许出现在 `components/mobile/PageSkeleton.tsx` | 文件白名单 |
  | M3 | `.tsx` 中出现 `stiffness:` 或 `damping:` 数字字面量 | `lib/motion.ts`、`SpatialUniverse3D.tsx`、`KnowledgeGraph3D.tsx`、`CrystalSpecimenStage.tsx`、`MagneticButton.tsx` |
  | M4 | framer `duration:` 数字 > 0.5 | 同 M3 白名单 + `components/exam/ExamCeremony.tsx`、`components/ink/EmptyState.tsx` |
  | M5 | `index.css` 中每个 `@keyframes` 名称必须在 `prefers-reduced-motion` 块中被覆盖或全局规则兜底（§2.2 已加全局兜底，检查兜底规则存在即可） | 无 |
  | M6 | `transition-all` 出现次数**不得多于基线** | 基线写入 `scripts/motion_gates_baseline.json` |
- **棘轮机制**：首次运行 `--write-baseline` 记录 M3/M4/M6 现存违规数量到 `scripts/motion_gates_baseline.json`；之后运行若任一计数**增加**则失败，减少则提示更新基线。
- 输出格式：`[PASS] M1 ...` / `[FAIL] M3 frontend/src/pages/X.tsx:123 stiffness literal`；退出码 0/1。
- 验收：在当前代码上 `--write-baseline` 后立即运行返回 0；人为加一个 `animate-bounce` 返回 1。

### 9.2 扩展 `scripts/check_mobile_ui_gates.py`
- 新增检查：`components/ink/*.tsx` 中所有 `<button`/`motion.button` 若包含 `size="sm"` 必须同时有 `min-h-[44px]` 或在 `md:` 前缀下才允许 <44px。（规则写成正则，误报可加 `// gate-ignore: touch` 注释跳过。）

---

## 10. 性能与无障碍预算

| 指标 | 预算 | 测量方法 |
| :--- | :--- | :--- |
| 路由转场总时长 | ≤ 220ms 进入 + 154ms 退出 | 代码审查 `routeVariants` |
| 交互响应 INP | ≤ 200ms（中端安卓/iPhone 12 级别） | Chrome DevTools Performance，刷题提交与翻卡各测 5 次 |
| 转场期间长任务 | 无 > 50ms 长任务 | Performance 面板 |
| JS 体积增量 | gzip 总增量 ≤ 25KB | 对比 `vite build` 输出前后 |
| 动画属性 | 仅 transform / opacity / pathLength / clip-path(主题揭幕) | M3/M4 门禁 + 审查 |
| 3D 画布 | 非首页路由时暂停渲染循环；`document.hidden` 时暂停 | 实现时先 grep 现有 frameloop 逻辑，已有则只验证 |
| 长列表 | 错题本/题库列表 > 100 项时对列表容器加 `content-visibility: auto; contain-intrinsic-size: 0 72px` | 审查 |
| 减弱动效 | 系统开启后：无位移/缩放；仪式跳过；揭幕直接切换 | Windows「显示 → 动画效果」关闭后手测 |
| 对比度 | 正文 ≥ 4.5:1，`.zsb-t-meta` ≥ 4.5:1（`--zsb-text-muted` 在 surface 上已满足） | 抽查 |
| 焦点 | 所有新组件可 Tab 聚焦，`:focus-visible` 朱砂描边可见 | 键盘手测 |

---

## 11. 执行阶段、分工与依赖

```mermaid
flowchart TD
  P0["P0 基线提交（v0.20 审计修复）"] --> P1A["P1-A 动效/视觉令牌 + ink 组件（Antigravity）"]
  P0 --> P1B["P1-B 动效门禁脚本（DSH）"]
  P0 --> P1C["P1-C 逻辑引擎 6.1–6.6 + 单测（Codex）"]
  P1A --> P2["P2 全局壳层：转场/底栏/Toast/命令面板/主题揭幕"]
  P2 --> P3["P3 核心循环页：刷题/背卡/错题本"]
  P1C --> P3
  P3 --> P4["P4 首页今日一页 + 连学流 + 复盘手札"]
  P1C --> P4
  P4 --> P5["P5 模考仪式/计时墨线/成绩揭晓"]
  P5 --> P6["P6 次级页：知识/计划/政策/IT/AI/导入/设置"]
  P1B --> P7["P7 全量验收 + 性能 + 发布 v0.21.0"]
  P6 --> P7
```

| 阶段 | 负责人 | 产出文件 | 完成判据 |
| :--- | :--- | :--- | :--- |
| P0 | Antigravity | git commit + tag `baseline-before-v021` | 工作区干净（排除 `.gitignore`/`.codegraph/`/`.projectmem/`） |
| P1-A | Antigravity | `lib/motion.ts`、`lib/useRouteMotion.ts`、`index.css` 令牌、`components/ink/*`、`stores/toast.ts`、BottomSheet 升级 | `tsc -b` 通过；新组件在一个临时 demo 区块中可见（验收后删除 demo） |
| P1-B | DSH（卡死 2 轮由 Antigravity 接管） | `scripts/check_motion_gates.py`、`scripts/motion_gates_baseline.json`、`check_mobile_ui_gates.py` 扩展 | §9 验收 |
| P1-C | Codex `gpt-6.2-sol` `xhigh` | `lib/flow/*.ts`、`fsrs5.ts previewIntervals`、后端 `wrong_book_id`、`scripts/test_v021_*.mjs`、后端新测试 | 全部 Node 单测通过；后端 pytest 0 失败 |
| P2 | Antigravity | `Layout.tsx`、`MobileTabBar.tsx`、`CommandPalette.tsx`、主题切换 | §5 各条验收 |
| P3 | Antigravity | §8.2 / §8.4 / §8.5 相关文件 | 各页验收 |
| P4 | Antigravity | `components/flow/*`、Dashboard 接入、各页 `flow.progress` 接入 | §7.1–7.3 验收 |
| P5 | Antigravity | `components/exam/*`、MockExamPage 接入 | §8.3 验收 |
| P6 | Antigravity | §8.6–8.12 | 各页验收 |
| P7 | Antigravity | 版本号 `0.21.0`（`appVersion.ts` / `package.json` / `tauri.conf.json`）、CI、`sync_desktop_release.py --tag v0.21.0` | §12 全部勾选 |

**并行度**：P1-A / P1-B / P1-C 三路并行；P3 起依赖 P1-C 的引擎接口——Antigravity 可先按 §6 签名写 UI，用临时 mock 数据，引擎交付后替换。

### 11.1 Codex 派单模板（保存为 `scratch/codex_v021_engines.txt`，stdin 传入）
```
IMPORTANT: Do NOT call external scripts like askweb/light_mode.py. Work only inside e:\AI\AI_Storage\01_Projects\跨Agent\Zsb.
Read docs/V021_MOTION_UX_PLAN.md sections §6.1–§6.6 and implement them EXACTLY (signatures, formulas, copy strings, test cases).
Owned files ONLY: frontend/src/lib/flow/*.ts, frontend/src/stores/studyFlow.ts, frontend/src/lib/offlineEngine/fsrs5.ts,
frontend/src/lib/offlineEngine/index.ts (wrong_book_id only), frontend/src/api/types.ts (PracticeSubmitOut only),
backend/app/schemas/question.py (PracticeSubmitOut only), the backend grading/practice file that writes WrongBook,
backend/tests/test_v021_wrong_book_id.py, scripts/test_v021_*.mjs.
Do NOT touch any .tsx, CSS, 3D or seed_data files.
Verify: node scripts/test_v021_*.mjs all pass; backend pytest 0 failures (use local TEMP/basetemp under backend/.pytest_tmp);
cd frontend && npx tsc -b passes. Report exact pass counts.
```

### 11.2 DSH 派单模板（保存为 `scratch/dsh_v021_gates.txt`）
```
请阅读 docs/V021_MOTION_UX_PLAN.md §9，严格实现 scripts/check_motion_gates.py（仅标准库）、scripts/motion_gates_baseline.json，
并扩展 scripts/check_mobile_ui_gates.py。不得修改 frontend/src 下任何文件。
验证：python scripts/check_motion_gates.py --write-baseline 后再运行返回 0；临时在任一 tsx 加 animate-bounce 返回 1（验证后撤销）。
```

---

## 12. 总验收清单（P7 全部勾选才可发布）

### 12.1 自动化
- [ ] 后端 `pytest`：**全部通过，0 失败**（基线 153 + 新增用例）
- [ ] `python scripts/validate_seed.py`：9/9 PASS
- [ ] `cd frontend && npx tsc -b`：0 错误
- [ ] `npm --prefix frontend run build`（本地 TEMP 变通）：成功；gzip 增量 ≤ 25KB
- [ ] `node scripts/test_v020_spatial_mobile_layout.mjs` 9/9、`node scripts/verify_touch_swipe.mjs` 15/15
- [ ] `node scripts/test_v021_*.mjs` 全部通过（NBA ≥8、FlowMachine ≥10、Recap ≥3、Forecast ≥3、previewIntervals ≥2）
- [ ] `python scripts/check_motion_gates.py`：0 失败（棘轮不增）
- [ ] `python scripts/check_mobile_ui_gates.py`：0 失败

### 12.2 浏览器验收（390×844 与 1440×900，各浅色 + 深色，共 4 组）
| 路由 | 必查项 |
| :--- | :--- |
| `/` | DailyFolio 出现；NBA 排序正确；一键连学跳到第 1 步且 FlowRibbon 出现；3D 正常 |
| `/practice` | 翻页方向；答对落印；答错划线 + 抖动；长按排除；错因墨签 + 撤销；连学进度递增 |
| `/mock-exam` | 开考仪式可跳过；计时墨线变色；单科无达线印；真题空态 EmptyState |
| `/flashcards` | 记忆潮汐 8 柱；今天柱 = 底栏徽标；翻卡弹簧；滑动评分；预览间隔 |
| `/wrong-book` | 清零环；错因筛选计数；时间轴分组；左滑掌握 + 撤销 |
| `/knowledge` | 路线描线播放一次；节点 BottomSheet 两档吸附 |
| `/plan` | 计时环；84 格热力；色阶 |
| `/policy` | 标尺游标；无四科成绩时无折算游标 |
| `/settings` | 三段主题控件 + 墨晕揭幕；Windows / iOS 分组独立 |
| 全局 | 底栏方向转场；Toast 统一；命令面板 Ctrl+K（桌面）；手机无快捷键提示；横向溢出 0 |

### 12.3 减弱动效专项
- [ ] Windows 关闭「动画效果」后：路由无横移；落印直接显示终态；开考仪式跳过；主题直接切换；无抖动。

### 12.4 发布（AGENTS.md 规则 4）
- [ ] 版本号升至 `0.21.0`（三处）→ 提交（排除 `.gitignore`、`.codegraph/`、`.projectmem/`）→ 打 tag `v0.21.0` → 推送 → 手动 dispatch `build-windows-desktop.yml` → 三路 CI 绿灯 → `python scripts/sync_desktop_release.py --tag v0.21.0` → 校验桌面 `.exe` / `.ipa` 与本机客户端 `ProductVersion == 0.21.0`。

---

## 13. 回滚策略
- 每个阶段结束提交一次：`feat(v0.21-P{n}): ...`，便于按阶段 `git revert`。
- P0 tag `baseline-before-v021` 为总回滚点。
- 连学流与 NBA 通过单一开关 `localStorage["zsb.flags.flow"] !== "off"` 控制首页入口；线上问题可让用户在设置页「实验功能」关闭（该开关在 P4 一并实现，设置页加一行 Switch）。
- 后端 `wrong_book_id` 为可选字段，前端在字段缺失时不渲染错因墨签，旧后端兼容。

---

## 14. 待你确认的 3 个决策
1. **P0 基线**：先把当前未提交的「v0.20 手机端重构 + 5 项审计修复」正式发布为 `v0.20.0`，再开 v0.21？（推荐，便于回滚与分阶段发布）还是直接作为本地基线提交、合并到 v0.21.0 一起发？
2. **首页「今日提分闭环」**：由 DailyFolio 完全替换（推荐，避免双入口），还是保留在 DailyFolio 下方折叠？
3. **手机滑动评分（背卡）**：左滑=忘了 / 右滑=记得（推荐，符合直觉），还是关闭滑动只保留按钮？
