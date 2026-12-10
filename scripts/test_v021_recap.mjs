import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend), entryPoints: ["src/lib/flow/sessionRecap.ts"],
  format: "esm", platform: "node", write: false,
});
const { buildRecap } = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`);

const step = { kind: "due_wrong", route: "/wrong-book?tab=due", title: "清掉 5 道到期错题", target: 5, done: 5, skipped: false };
const recap = (correct, overrides = {}) => buildRecap({
  status: "recap", date: "2026-12-10", startedAt: 1000, endedAt: 151_000, steps: [step],
  stats: { attempts: 100, correct, cardsReviewed: 4, wrongCleared: 5 }, ...overrides,
});

test("70 percent with all targets met gets the full seal and rounds minutes", () => {
  assert.deepEqual(recap(70), {
    minutes: 3, accuracyPct: 70, attempts: 100, cardsReviewed: 4, wrongCleared: 5, stepsDone: 1,
    stepsTotal: 1, verdict: "full", sealText: "圆满", headline: "今日一页已写满，正确率 70%",
  });
});

test("69 percent with all targets met gets the partial seal", () => {
  const view = recap(69);
  assert.equal(view.accuracyPct, 69);
  assert.equal(view.verdict, "partial");
  assert.equal(view.sealText, "有进");
  assert.equal(view.headline, "完成 1/1 步，明天接着来");
});

test("incomplete and skipped steps get the light seal when no target counts", () => {
  const view = recap(100, { endedAt: 1000, steps: [{ ...step, done: 4 }, { ...step, skipped: true }] });
  assert.equal(view.minutes, 1);
  assert.equal(view.stepsDone, 0);
  assert.equal(view.stepsTotal, 2);
  assert.equal(view.verdict, "light");
  assert.equal(view.sealText, "已到");
  assert.equal(view.headline, "打卡成功，哪怕一题也算数");
});

test("a completed card-only session has null accuracy and gets the partial seal", () => {
  const view = recap(0, {
    steps: [{ ...step, kind: "due_cards" }], stats: { attempts: 0, correct: 0, cardsReviewed: 5, wrongCleared: 0 },
  });
  assert.equal(view.accuracyPct, null);
  assert.equal(view.verdict, "partial");
});
