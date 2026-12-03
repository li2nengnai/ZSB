#!/usr/bin/env node
/**
 * Contract gate for Track B / v0.10.0 Stage A: `frontend/src/lib/touchSwipe.ts`.
 *
 * Bundles the zero-dependency TypeScript module with the esbuild that ships in
 * frontend/node_modules and asserts the gesture classification rules:
 * left/right swipes, distance floor, vertical-scroll rejection, slow-drag
 * rejection, custom thresholds, boundary values and invalid samples.
 *
 * Run: node scripts/verify_touch_swipe.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const esbuild = require("esbuild");

const { outputFiles } = await esbuild.build({
  absWorkingDir: frontend,
  entryPoints: ["src/lib/touchSwipe.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
  logLevel: "silent",
});

const bundle = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(bundle, bundle.exports, require);
const { DEFAULT_SWIPE_OPTIONS, detectHorizontalSwipe } = bundle.exports;

let passed = 0;
function check(label, verify) {
  try {
    verify();
  } catch (error) {
    console.error(`FAIL ${label}`);
    throw error;
  }
  console.log(`PASS ${label}`);
  passed++;
}

const sample = (startX, startY, endX, endY, elapsedMs = 250) => ({
  startX, startY, endX, endY, elapsedMs,
});

check("默认阈值符合契约（48px / 0.65 / 650ms）", () => {
  assert.deepEqual({ ...DEFAULT_SWIPE_OPTIONS }, {
    minDistancePx: 48,
    maxVerticalRatio: 0.65,
    maxElapsedMs: 650,
  });
});

check("左滑识别为 left（切下一题）", () => {
  assert.equal(detectHorizontalSwipe(sample(300, 400, 180, 410, 220)), "left");
  assert.equal(detectHorizontalSwipe(sample(0, 0, -1, 0, 10), { minDistancePx: 1 }), "left");
});

check("右滑识别为 right（回上一题）", () => {
  assert.equal(detectHorizontalSwipe(sample(180, 400, 300, 390, 280)), "right");
  assert.equal(detectHorizontalSwipe(sample(0, 0, 1, 0, 10), { minDistancePx: 1 }), "right");
});

check("水平距离不足时返回 none", () => {
  assert.equal(detectHorizontalSwipe(sample(300, 400, 252, 402, 200)), "left"); // 恰好 48 → 通过
  assert.equal(detectHorizontalSwipe(sample(300, 400, 253, 402, 200)), "none"); // 47
  assert.equal(detectHorizontalSwipe(sample(300, 400, 300, 400, 200)), "none"); // 0
});

check("默认 48px 边界恰好通过", () => {
  assert.equal(detectHorizontalSwipe(sample(200, 200, 152, 210, 200)), "left");
  assert.equal(detectHorizontalSwipe(sample(200, 200, 248, 190, 200)), "right");
});

check("垂直滚动误触被拒绝（|dy|/|dx| > 0.65）", () => {
  assert.equal(detectHorizontalSwipe(sample(300, 400, 220, 480, 250)), "none"); // 80/80 = 1.0
  assert.equal(detectHorizontalSwipe(sample(300, 400, 240, 310, 250)), "none"); // 90/60 = 1.5（竖向滚动）
  assert.equal(detectHorizontalSwipe(sample(300, 400, 240, 390, 250)), "left"); // 10/60 = 0.17
});

check("对角边界：0.64 通过、0.66 拒绝", () => {
  assert.equal(detectHorizontalSwipe(sample(400, 300, 300, 364, 250)), "left"); // 64/100
  assert.equal(detectHorizontalSwipe(sample(400, 300, 300, 366, 250)), "none"); // 66/100
});

check("超时慢拖被拒绝，恰好 650ms 通过", () => {
  assert.equal(detectHorizontalSwipe(sample(300, 400, 150, 405, 651)), "none");
  assert.equal(detectHorizontalSwipe(sample(300, 400, 150, 405, 650)), "left");
  assert.equal(detectHorizontalSwipe(sample(300, 400, 150, 405, 900), { maxElapsedMs: 1000 }), "left");
});

check("自定义 minDistancePx 生效", () => {
  const options = { minDistancePx: 80 };
  assert.equal(detectHorizontalSwipe(sample(300, 400, 240, 402, 200), options), "none");
  assert.equal(detectHorizontalSwipe(sample(300, 400, 220, 402, 200), options), "left");
  assert.equal(detectHorizontalSwipe(sample(300, 400, 381, 398, 200), options), "right");
});

check("自定义 maxVerticalRatio 生效", () => {
  const strict = { maxVerticalRatio: 0.3 };
  assert.equal(detectHorizontalSwipe(sample(400, 300, 300, 340, 250), strict), "none"); // 0.4
  assert.equal(detectHorizontalSwipe(sample(400, 300, 300, 320, 250), strict), "left"); // 0.2
});

check("自定义 maxElapsedMs 生效", () => {
  assert.equal(detectHorizontalSwipe(sample(400, 300, 200, 305, 800)), "none");
  assert.equal(detectHorizontalSwipe(sample(400, 300, 200, 305, 800), { maxElapsedMs: 800 }), "left");
});

check("非法/缺失阈值回退默认值", () => {
  const fallback = detectHorizontalSwipe(sample(300, 400, 240, 402, 700), {
    minDistancePx: Number.NaN,
    maxVerticalRatio: -1,
    maxElapsedMs: Number.POSITIVE_INFINITY,
  });
  assert.equal(fallback, "none"); // 60px 通过，但 700ms 超过默认 650ms
  assert.equal(
    detectHorizontalSwipe(sample(300, 400, 240, 402, 600), { minDistancePx: -10, maxVerticalRatio: -1 }),
    "left",
  );
});

check("全零 / 非有限数 / 负时长样本返回 none", () => {
  assert.equal(detectHorizontalSwipe(sample(100, 100, 100, 100, 100)), "none");
  assert.equal(detectHorizontalSwipe(sample(Number.NaN, 0, 10, 0, 100)), "none");
  assert.equal(detectHorizontalSwipe(sample(0, 0, Number.POSITIVE_INFINITY, 0, 100)), "none");
  assert.equal(detectHorizontalSwipe(sample(300, 400, 150, 402, -1)), "none");
});

check("绝对坐标平移不改变判定", () => {
  for (const [dx, dy, expected] of [
    [-120, 10, "left"],
    [120, 10, "right"],
    [-30, 5, "none"],
    [-120, 200, "none"],
  ]) {
    assert.equal(detectHorizontalSwipe(sample(0, 0, dx, dy, 200)), expected);
    assert.equal(detectHorizontalSwipe(sample(1000, 2000, 1000 + dx, 2000 + dy, 200)), expected);
  }
});

check("批量随机样本：方向只由 dx 符号决定且与起点无关", () => {
  for (let i = 0; i < 200; i++) {
    const dx = (i % 2 === 0 ? -1 : 1) * (60 + (i % 140));
    const dy = ((i * 37) % 31) - 15; // 始终满足 |dy|/|dx| <= 0.65
    const expected = dx < 0 ? "left" : "right";
    assert.equal(detectHorizontalSwipe(sample(500, 500, 500 + dx, 500 + dy, 100 + (i % 300))), expected);
  }
});

console.log(`\n[PASS] touchSwipe contract verified: ${passed} groups`);
