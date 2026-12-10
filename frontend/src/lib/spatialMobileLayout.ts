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
  x: number;
  y: number;
  width: number;
  height: number;
  priority: number;
  pinned?: boolean;
}

export interface ResolvedLabelBox {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  displaced: boolean;
}

type Bounds = { minX: number; maxX: number; minY: number; maxY: number };
type CollisionOptions = { gapPx?: number; maxIterations?: number; maxVisibleOnCompact?: number };

export function computePortraitCameraFit(
  viewport: ViewportMetrics,
  baseCameraZ: number,
  baseFovDeg: number,
): PortraitCameraFit {
  const { width, height } = viewport;
  const isPortrait = width < height;
  const aspect = isPortrait ? width / height : 1;

  return {
    isPortrait,
    cameraZ: baseCameraZ / Math.sqrt(aspect),
    fovDeg: baseFovDeg,
    // At the target plane the projected horizontal span is aspect^0.1 of its square-view span.
    orbitScaleX: Math.pow(aspect, 0.6),
    orbitScaleY: 1 + (1 - aspect) * 0.25,
    maxDpr: 2,
  };
}

export function resolveLabelCollisions(
  boxes: LabelBox[],
  bounds: Bounds,
  { gapPx = 4, maxIterations = 8, maxVisibleOnCompact = boxes.length }: CollisionOptions = {},
): ResolvedLabelBox[] {
  const labels = boxes.map((box) => ({ ...box, visible: false }));
  const ranked = labels
    .filter((box) => box.width <= bounds.maxX - bounds.minX && box.height <= bounds.maxY - bounds.minY)
    .filter((box) => !box.pinned || insideBounds(box, bounds))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, Math.max(0, maxVisibleOnCompact));

  for (const label of ranked) {
    label.visible = true;
    if (!label.pinned) clampCenter(label, bounds);
  }
  ranked.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let moved = false;
    const blockers: LabelBox[] = [];
    for (const label of ranked) {
      if (!label.pinned) {
        for (const blocker of blockers) {
          if (overlaps(label, blocker, gapPx)) {
            moved = pushAway(label, blocker, blockers, bounds, gapPx) || moved;
          }
        }
      }
      blockers.push(label);
    }
    if (!moved) break;
  }

  return labels.map(({ id, x, y, visible }, index) => ({
    id,
    x,
    y,
    visible,
    displaced: x !== boxes[index].x || y !== boxes[index].y,
  }));
}

function insideBounds({ x, y, width, height }: LabelBox, bounds: Bounds): boolean {
  return x >= bounds.minX + width / 2 && x <= bounds.maxX - width / 2 &&
    y >= bounds.minY + height / 2 && y <= bounds.maxY - height / 2;
}

function clampCenter(label: LabelBox, bounds: Bounds): LabelBox {
  label.x = Math.max(bounds.minX + label.width / 2, Math.min(label.x, bounds.maxX - label.width / 2));
  label.y = Math.max(bounds.minY + label.height / 2, Math.min(label.y, bounds.maxY - label.height / 2));
  return label;
}

function overlaps(label: LabelBox, blocker: LabelBox, gapPx: number): boolean {
  const dx = (label.width + blocker.width) / 2 + gapPx;
  const dy = (label.height + blocker.height) / 2 + gapPx;
  return label.x > blocker.x - dx && label.x < blocker.x + dx &&
    label.y > blocker.y - dy && label.y < blocker.y + dy;
}

function pushAway(
  label: LabelBox,
  blocker: LabelBox,
  blockers: LabelBox[],
  bounds: Bounds,
  gapPx: number,
): boolean {
  const dx = (label.width + blocker.width) / 2 + gapPx;
  const dy = (label.height + blocker.height) / 2 + gapPx;
  const distance = (candidate: LabelBox) => Math.abs(candidate.x - label.x) + Math.abs(candidate.y - label.y);
  const candidates = [
    { ...label, x: blocker.x - dx },
    { ...label, x: blocker.x + dx },
    { ...label, y: blocker.y - dy },
    { ...label, y: blocker.y + dy },
  ]
    .map((candidate) => clampCenter(candidate, bounds))
    .filter((candidate) => !overlaps(candidate, blocker, gapPx))
    .sort((a, b) => distance(a) - distance(b));

  const next = candidates.find((candidate) => blockers.every((other) => !overlaps(candidate, other, gapPx))) ??
    candidates[0];
  if (!next) return false;
  label.x = next.x;
  label.y = next.y;
  return true;
}
