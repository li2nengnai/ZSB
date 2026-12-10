import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend), entryPoints: ["src/lib/offlineEngine/fsrs5.ts"],
  format: "esm", platform: "node", write: false,
});
const { DAY_MS, newFsrsState, previewIntervals, scheduleFsrs5 } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`
);

const now = new Date("2026-12-10T12:00:00Z");
const ratings = [1, 2, 3, 4];

test("null and undefined cards give the exact new-card intervals in days", () => {
  const expected = { 1: 1 / 1440, 2: 5 / 1440, 3: 3, 4: 16 };
  assert.deepEqual(previewIntervals(null, now), expected);
  assert.deepEqual(previewIntervals(undefined, now), expected);
});

test("preview is monotone, leaves the offline state intact and matches the scheduler", () => {
  const firstReview = new Date(now.getTime() - 3 * DAY_MS);
  for (const rating of [1, 3]) {
    const state = Object.freeze(scheduleFsrs5(newFsrsState(firstReview), rating, firstReview));
    const original = structuredClone(state);
    const preview = previewIntervals(state, now);
    assert.deepEqual(Object.keys(preview), ["1", "2", "3", "4"]);
    assert.ok(preview[1] <= preview[2] && preview[2] <= preview[3] && preview[3] <= preview[4]);
    assert.deepEqual(Object.values(preview), ratings.map((value) =>
      (Date.parse(scheduleFsrs5(state, value, now).due_at) - now.getTime()) / DAY_MS
    ));
    assert.deepEqual(state, original);
  }
});

test("the API last_review alias uses the same elapsed time as the offline timestamp", () => {
  const firstReview = new Date(now.getTime() - 12 * DAY_MS);
  const { last_review_at, ...state } = scheduleFsrs5(newFsrsState(firstReview), 3, firstReview);
  const apiState = Object.freeze({ ...state, last_review: last_review_at });
  const original = structuredClone(apiState);
  assert.deepEqual(previewIntervals(apiState, now), previewIntervals({ ...state, last_review_at }, now));
  assert.deepEqual(apiState, original);
});
