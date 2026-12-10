/**
 * Lightweight tactile feedback helper for mobile study interactions.
 * Gracefully no-ops on unsupported platforms or when reduced motion is enabled.
 */
export type HapticKind = "tap" | "select" | "success" | "warning" | "error";

const PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  select: 12,
  success: [10, 32, 16],
  warning: [16, 28, 16],
  error: [22, 36, 22],
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function triggerHaptic(kind: HapticKind = "tap"): void {
  if (prefersReducedMotion()) return;
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  try {
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    // Ignore sandbox/permission restrictions
  }
}
