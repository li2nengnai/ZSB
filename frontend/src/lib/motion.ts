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
