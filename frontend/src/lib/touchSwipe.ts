/**
 * Zero-dependency horizontal swipe recognition for single-hand flashcards / quiz
 * navigation on iOS.
 *
 * The whole point of this module is to *not* fight the page scroller: a gesture
 * only counts as a page/card turn when it is far enough horizontally, strongly
 * horizontal (not a diagonal drag that mostly scrolls), and fast enough. Slow
 * drags and vertical scrolls return `"none"` so callers can leave the browser's
 * native scrolling/overscroll behaviour untouched.
 */

export type SwipeDirection = "left" | "right" | "none";

export interface SwipeSample {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  /** Duration of the gesture in milliseconds. */
  elapsedMs: number;
}

export interface SwipeOptions {
  /** Minimum horizontal travel before a gesture counts. Default 48. */
  minDistancePx?: number;
  /** Maximum |dy| / |dx| ratio; above it the gesture is treated as scrolling. Default 0.65. */
  maxVerticalRatio?: number;
  /** Maximum gesture duration; slower drags are ignored. Default 650. */
  maxElapsedMs?: number;
}

interface ResolvedSwipeOptions {
  minDistancePx: number;
  maxVerticalRatio: number;
  maxElapsedMs: number;
}

export const DEFAULT_SWIPE_OPTIONS: Readonly<ResolvedSwipeOptions> = Object.freeze({
  minDistancePx: 48,
  maxVerticalRatio: 0.65,
  maxElapsedMs: 650,
});

function resolveOption(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Classify a pointer gesture as a horizontal swipe.
 *
 * `left` means the finger moved from right to left (next item / next card);
 * `right` means the opposite. Anything ambiguous, too short, too vertical or
 * too slow returns `"none"`.
 */
export function detectHorizontalSwipe(
  sample: SwipeSample,
  options: SwipeOptions = {},
): SwipeDirection {
  const minDistancePx = resolveOption(options.minDistancePx, DEFAULT_SWIPE_OPTIONS.minDistancePx);
  const maxVerticalRatio = resolveOption(
    options.maxVerticalRatio,
    DEFAULT_SWIPE_OPTIONS.maxVerticalRatio,
  );
  const maxElapsedMs = resolveOption(options.maxElapsedMs, DEFAULT_SWIPE_OPTIONS.maxElapsedMs);

  const { startX, startY, endX, endY, elapsedMs } = sample;
  if (
    ![startX, startY, endX, endY, elapsedMs].every(
      (value) => typeof value === "number" && Number.isFinite(value),
    ) ||
    elapsedMs < 0
  ) {
    return "none";
  }

  const dx = endX - startX;
  const dy = endY - startY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  // Too short, or no horizontal component at all.
  if (absDx === 0 || absDx < minDistancePx) return "none";

  // Vertical scroll wins whenever the drag is more vertical than allowed.
  if (absDy > absDx * maxVerticalRatio) return "none";

  // A slow drag is a deliberate scroll/selection, not a card turn.
  if (elapsedMs > maxElapsedMs) return "none";

  return dx < 0 ? "left" : "right";
}
