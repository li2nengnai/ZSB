import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend), entryPoints: ["src/lib/flow/fsrsForecast.ts"],
  format: "esm", platform: "node", write: false,
});
const { forecastDue } = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`);

const local = (day, hour = 4, minute = 0) => new Date(2026, 11, day, hour, minute);
const card = (due, state = "review") => ({ fsrs_state: { state, due_at: due.toISOString() } });
const counts = (buckets) => buckets.map(({ count }) => count);

test("before 4 am the previous calendar date is still the current study day", () => {
  const cards = [card(local(9, 3, 59)), card(local(9)), card(local(10, 0)), card(local(10))];
  assert.deepEqual(counts(forecastDue(cards, local(10, 3, 59))), [1, 2, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(counts(forecastDue(cards, local(10))), [3, 1, 0, 0, 0, 0, 0, 0]);
});

test("new, missing-state and out-of-range cards are excluded", () => {
  const cards = [card(local(10), "new"), {}, { fsrs_state: null }, card(local(17)), card(local(16), "learning")];
  assert.deepEqual(counts(forecastDue(cards, local(10))), [0, 0, 0, 0, 0, 0, 0, 1]);
});

test("all eight buckets have fixed offsets and local weekday labels", () => {
  const buckets = forecastDue([], local(10, 10));
  assert.deepEqual(buckets.map(({ dayOffset }) => dayOffset), [-1, 0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(buckets.map(({ label }) => label), ["逾期", "今天", "明天", "周六", "周日", "周一", "周二", "周三"]);
  assert.deepEqual(counts(buckets), Array(8).fill(0));
});

test("a custom rollover hour controls both today's boundary and tomorrow's", () => {
  const cards = [card(local(9, 5, 59)), card(local(9, 6)), card(local(10, 5, 59)), card(local(10, 6))];
  assert.deepEqual(counts(forecastDue(cards, local(10, 5), 6)), [1, 2, 1, 0, 0, 0, 0, 0]);
});
