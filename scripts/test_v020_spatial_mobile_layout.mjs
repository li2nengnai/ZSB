#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  entryPoints: ["src/lib/spatialMobileLayout.ts"],
  format: "esm",
  platform: "node",
  write: false,
});
const { computePortraitCameraFit, resolveLabelCollisions } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64")
);

const bounds = { minX: 12, maxX: 378, minY: 30, maxY: 760 };
const box = (id, x, y, priority, extra = {}) => ({ id, x, y, priority, width: 80, height: 24, ...extra });

function assertInside(box, result, limits = bounds) {
  assert.ok(result.x - box.width / 2 >= limits.minX, result.id);
  assert.ok(result.x + box.width / 2 <= limits.maxX, result.id);
  assert.ok(result.y - box.height / 2 >= limits.minY, result.id);
  assert.ok(result.y + box.height / 2 <= limits.maxY, result.id);
}

function assertSeparated(a, b, placedA, placedB, gapPx) {
  const spaceX = Math.abs(placedA.x - placedB.x) - (a.width + b.width) / 2;
  const spaceY = Math.abs(placedA.y - placedB.y) - (a.height + b.height) / 2;
  assert.ok(spaceX >= gapPx || spaceY >= gapPx, `${a.id} overlaps ${b.id}`);
}

test("portrait camera fits horizontal projection at 375×667, 390×844 and 430×932", () => {
  const baseCameraZ = 22;
  const baseFovDeg = 42;
  const squareHalfSpan = baseCameraZ * Math.tan(baseFovDeg * Math.PI / 360);
  for (const [width, height] of [[375, 667], [390, 844], [430, 932]]) {
    const fit = computePortraitCameraFit({ width, height }, baseCameraZ, baseFovDeg);
    assert.equal(fit.isPortrait, true);
    assert.ok(fit.cameraZ > baseCameraZ);
    assert.equal(fit.fovDeg, baseFovDeg);
    assert.ok(fit.orbitScaleX > 0 && fit.orbitScaleX < 1);
    assert.ok(fit.orbitScaleY > 1 && fit.orbitScaleY < 1.25);
    assert.equal(fit.maxDpr, 2);
    const halfWidthAtTarget = fit.cameraZ * Math.tan(fit.fovDeg * Math.PI / 360) * width / height;
    const rightEdgePx = width / 2 * (1 + squareHalfSpan * fit.orbitScaleX / halfWidthAtTarget);
    assert.ok(rightEdgePx < width, `projection clips at ${width}×${height}`);
  }
});

test("narrower aspect backs the camera away and compresses horizontal orbits more", () => {
  const wider = computePortraitCameraFit({ width: 375, height: 667 }, 22, 42);
  const narrower = computePortraitCameraFit({ width: 390, height: 844 }, 22, 42);
  assert.ok(narrower.cameraZ > wider.cameraZ);
  assert.ok(narrower.orbitScaleX < wider.orbitScaleX);
  assert.ok(narrower.orbitScaleY > wider.orbitScaleY);
});

test("landscape and square viewports keep the base camera", () => {
  for (const [width, height] of [[844, 390], [600, 600]]) {
    assert.deepEqual(computePortraitCameraFit({ width, height }, 18, 47), {
      isPortrait: false, cameraZ: 18, fovDeg: 47, orbitScaleX: 1, orbitScaleY: 1, maxDpr: 2,
    });
  }
});

test("the lower-priority label moves by the requested gap and input order is preserved", () => {
  const low = Object.freeze(box("low", 190, 200, 1));
  const high = Object.freeze(box("high", 190, 200, 100));
  const input = Object.freeze([low, high]);
  const [placedLow, placedHigh] = resolveLabelCollisions(input, bounds, { gapPx: 8 });
  assert.deepEqual(placedHigh, { id: "high", x: 190, y: 200, visible: true, displaced: false });
  assert.equal(placedLow.id, "low");
  assert.equal(placedLow.displaced, true);
  assert.equal(Math.abs(placedLow.y - placedHigh.y), 32);
  assertSeparated(low, high, placedLow, placedHigh, 8);
});

test("pinned labels stay fixed even when a movable label has higher priority", () => {
  const pinned = box("pinned", 52, 42, 1, { pinned: true });
  const high = box("high", 52, 42, 100);
  const [placedPinned, placedHigh] = resolveLabelCollisions([pinned, high], bounds);
  assert.deepEqual(placedPinned, { id: "pinned", x: 52, y: 42, visible: true, displaced: false });
  assertInside(high, placedHigh);
  assertSeparated(pinned, high, placedPinned, placedHigh, 4);
});

test("colliding groups are separated deterministically, with ties in input order", () => {
  const labels = [
    box("first", 195, 200, 10),
    box("second", 195, 200, 10),
    box("third", 195, 200, 5),
    box("fourth", 195, 200, 1),
  ];
  const result = resolveLabelCollisions(labels, bounds);
  assert.deepEqual(result, resolveLabelCollisions(labels, bounds));
  assert.equal(result[0].displaced, false);
  for (let i = 0; i < labels.length; i++) {
    assertInside(labels[i], result[i]);
    for (let j = 0; j < i; j++) {
      assertSeparated(labels[i], labels[j], result[i], result[j], 4);
    }
  }
});

test("all four edges clamp to the safe area even with zero push iterations", () => {
  const labels = [box("top-left", 0, 0, 2), box("bottom-right", 390, 844, 1)];
  const result = resolveLabelCollisions(labels, bounds, { maxIterations: 0 });
  assert.deepEqual(result, [
    { id: "top-left", x: 52, y: 42, visible: true, displaced: true },
    { id: "bottom-right", x: 338, y: 748, visible: true, displaced: true },
  ]);
});

test("compact visibility follows descending priority", () => {
  const labels = [
    box("low-pinned", 100, 100, 1, { pinned: true }),
    box("first-tie", 100, 200, 10),
    box("highest", 100, 300, 100),
    box("second-tie", 100, 400, 10),
  ];
  const result = resolveLabelCollisions(labels, bounds, { maxVisibleOnCompact: 2 });
  assert.deepEqual(result.filter((label) => label.visible).map((label) => label.id), ["first-tie", "highest"]);
  assert.ok(result.every((label) => !label.displaced));
  assert.ok(resolveLabelCollisions(labels, bounds, { maxVisibleOnCompact: 0 }).every((label) => !label.visible));
});

test("labels that cannot fit are hidden and pinned positions are preserved", () => {
  const labels = [
    box("offscreen-pinned", 51, 200, 100, { pinned: true }),
    box("too-wide", 190, 400, 9, { width: 367 }),
    box("full-width", 190, 600, 1, { width: 366 }),
  ];
  const result = resolveLabelCollisions(labels, bounds, { maxVisibleOnCompact: 1 });
  assert.deepEqual(result[0], { id: "offscreen-pinned", x: 51, y: 200, visible: false, displaced: false });
  assert.equal(result[1].visible, false);
  assert.equal(result[2].visible, true);
  assertInside(labels[2], result[2]);
  assert.deepEqual(resolveLabelCollisions([], bounds), []);
});
