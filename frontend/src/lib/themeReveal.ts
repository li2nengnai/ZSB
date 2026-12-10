import type { MouseEvent as ReactMouseEvent } from "react";

interface RevealOrigin {
  clientX: number;
  clientY: number;
}

/**
 * Wraps a theme DOM toggle in the native View Transitions circular ink-bloom reveal.
 * Degrades cleanly when View Transitions API is unsupported or reduced-motion is enabled.
 */
export function runWithThemeReveal(
  apply: () => void,
  origin?: RevealOrigin | ReactMouseEvent<HTMLElement> | null,
) {
  if (typeof document === "undefined" || typeof window === "undefined") {
    apply();
    return;
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => {
      ready: Promise<void>;
      finished?: Promise<void>;
    };
  };
  if (typeof doc.startViewTransition !== "function" || reduce) {
    apply();
    return;
  }

  const x =
    origin && typeof origin.clientX === "number" && origin.clientX > 0
      ? origin.clientX
      : window.innerWidth / 2;
  const y =
    origin && typeof origin.clientY === "number" && origin.clientY > 0
      ? origin.clientY
      : window.innerHeight / 2;
  const r = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  try {
    const vt = doc.startViewTransition(apply);
    void vt.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${r}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 420,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        // Ignore View Transitions abort/timeout errors cleanly
      });
    void vt.finished?.catch?.(() => {});
  } catch {
    apply();
  }
}
