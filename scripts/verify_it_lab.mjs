#!/usr/bin/env node
/**
 * 河北专升本《信息技术概论》演练引擎独立自测脚本。
 *
 * 运行方式（项目根目录）：
 *   node scripts/verify_it_lab.mjs
 *
 * 优先使用当前 Node 的原生 TypeScript 类型擦除直接导入；
 * 若当前 Node 不支持 .ts 导入，则自动回退到 frontend/node_modules 中的
 * TypeScript 编译器把引擎转译为临时 .mjs 后再导入。
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const enginePath = path.resolve(scriptDir, "../frontend/src/lib/itLabEngine.ts");

async function importViaTypeScript(engineSource) {
  const typescriptPath = path.resolve(
    scriptDir,
    "../frontend/node_modules/typescript/lib/typescript.js",
  );
  let ts;
  try {
    const module = await import(pathToFileURL(typescriptPath).href);
    ts = module.default ?? module;
  } catch (error) {
    throw new Error(`无法加载 TypeScript 编译器用于回退转译：${error.message}`);
  }

  const output = ts.transpileModule(engineSource, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
    },
    fileName: "itLabEngine.ts",
  }).outputText;

  const tempDir = mkdtempSync(path.join(tmpdir(), "zsb-itlab-"));
  const tempFile = path.join(tempDir, "itLabEngine.mjs");
  writeFileSync(tempFile, output, "utf8");
  try {
    return await import(pathToFileURL(tempFile).href);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function loadEngine() {
  const source = readFileSync(enginePath, "utf8");
  try {
    return await import(pathToFileURL(enginePath).href);
  } catch (nativeError) {
    try {
      return await importViaTypeScript(source);
    } catch (fallbackError) {
      throw new Error(
        `itLabEngine.ts 导入失败。\n原生导入错误：${nativeError.message}\n回退转译错误：${fallbackError.message}`,
      );
    }
  }
}

const engine = await loadEngine();
const {
  solveRadix,
  solveTwosComplement,
  solveSubnet,
  solveBoolean,
  generateItLabQuestion,
  gradeItLabAnswer,
} = engine;

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    process.stdout.write(".");
  } catch (error) {
    failed += 1;
    failures.push({ name, error });
    process.stdout.write("F");
  }
}

function section(title) {
  process.stdout.write(`\n${title} `);
}

function assertStepsInRange(steps, label) {
  assert.ok(Array.isArray(steps), `${label}: steps 必须是数组`);
  assert.ok(
    steps.length >= 3 && steps.length <= 6,
    `${label}: steps 应为 3~6 步，实际 ${steps.length} 步`,
  );
  steps.forEach((step, index) => {
    assert.equal(typeof step, "string", `${label}: 第 ${index + 1} 步不是字符串`);
    assert.ok(step.trim().length > 0, `${label}: 第 ${index + 1} 步为空`);
  });
}

// ---------------------------------------------------------------------------
// 1. 进制转换
// ---------------------------------------------------------------------------
section("进制转换");

test("16→10：2A 等于 42", () => {
  const result = solveRadix("2A", 16, 10);
  assert.equal(result.result, "42");
  assert.equal(result.decimal, "42");
  assert.equal(result.resultDisplay, "42₁₀");
  assert.ok(result.steps.join("").includes("按权展开"));
  assertStepsInRange(result.steps, "16→10");
});

test("十六进制大小写与 0x 前缀等价", () => {
  assert.equal(solveRadix("2a", 16, 2).result, "101010");
  assert.equal(solveRadix("0xFF", 16, 10).result, "255");
  assert.equal(solveRadix("0XfF", 16, 2).result, "11111111");
});

test("二进制 4 位空格分组 → 十六进制", () => {
  const result = solveRadix("1010 0110", 2, 16);
  assert.equal(result.result, "A6");
  assert.ok(result.steps.join("").includes("4 位分组"));
});

test("八进制 → 十六进制：377 等于 FF", () => {
  assert.equal(solveRadix("377", 8, 16).result, "FF");
  assert.equal(solveRadix("52", 8, 2).result, "101010");
});

test("十进制 → 八进制：255 等于 377", () => {
  const result = solveRadix("255", 10, 8);
  assert.equal(result.result, "377");
  assert.ok(result.steps.join("").includes("除基取余"));
});

test("0b 前缀与十进制按权展开", () => {
  assert.equal(solveRadix("0b1011", 2, 10).result, "11");
  assert.equal(solveRadix("0o777", 8, 10).result, "511");
});

test("32 位大整数不丢精度", () => {
  const result = solveRadix("11111111111111111111111111111111", 2, 16);
  assert.equal(result.result, "FFFFFFFF");
  assert.equal(result.decimal, "4294967295");
});

test("非法数字、负数与空输入会抛错", () => {
  assert.throws(() => solveRadix("2G", 16, 10));
  assert.throws(() => solveRadix("-10", 10, 2));
  assert.throws(() => solveRadix("   ", 2, 10));
});

// ---------------------------------------------------------------------------
// 2. 补码
// ---------------------------------------------------------------------------
section("补码");

test("-128：补码 10000000，原码/反码无 8 位表示", () => {
  const result = solveTwosComplement(-128);
  assert.equal(result.twos, "10000000");
  assert.equal(result.binarySignMag, null);
  assert.equal(result.ones, null);
  assert.equal(result.overflow, false);
  const text = result.steps.join("");
  assert.ok(text.includes("原码"));
  assert.ok(text.includes("反码"));
  assert.ok(text.includes("高频考点"));
  assertStepsInRange(result.steps, "-128");
});

test("-1：原码 10000001，反码 11111110，补码 11111111", () => {
  const result = solveTwosComplement(-1);
  assert.equal(result.binarySignMag, "10000001");
  assert.equal(result.ones, "11111110");
  assert.equal(result.twos, "11111111");
  assert.equal(result.overflow, false);
});

test("0：三种编码均为 00000000", () => {
  const result = solveTwosComplement(0);
  assert.equal(result.binarySignMag, "00000000");
  assert.equal(result.ones, "00000000");
  assert.equal(result.twos, "00000000");
  assert.equal(result.overflow, false);
  assertStepsInRange(result.steps, "0");
});

test("正数 127：原码/反码/补码相同", () => {
  const result = solveTwosComplement(127);
  assert.equal(result.binarySignMag, "01111111");
  assert.equal(result.ones, "01111111");
  assert.equal(result.twos, "01111111");
  assert.equal(result.overflow, false);
});

test("-5：取反加一链路正确", () => {
  const result = solveTwosComplement(-5);
  assert.equal(result.binarySignMag, "10000101");
  assert.equal(result.ones, "11111010");
  assert.equal(result.twos, "11111011");
  assert.ok(result.steps.join("").includes("256 - 5 = 251"));
});

test("128 与 -129 溢出", () => {
  const high = solveTwosComplement(128);
  const low = solveTwosComplement(-129);
  assert.equal(high.overflow, true);
  assert.equal(high.twos, "");
  assert.equal(high.binarySignMag, null);
  assert.equal(low.overflow, true);
  assert.equal(low.twos, "");
});

test("非整数输入抛错", () => {
  assert.throws(() => solveTwosComplement(1.5));
});

// ---------------------------------------------------------------------------
// 3. 子网划分
// ---------------------------------------------------------------------------
section("子网划分");

test("/26：192.168.10.37/26", () => {
  const result = solveSubnet("192.168.10.37/26");
  assert.equal(result.ip, "192.168.10.37");
  assert.equal(result.prefix, 26);
  assert.equal(result.mask, "255.255.255.192");
  assert.equal(result.network, "192.168.10.0");
  assert.equal(result.broadcast, "192.168.10.63");
  assert.equal(result.firstHost, "192.168.10.1");
  assert.equal(result.lastHost, "192.168.10.62");
  assert.equal(result.usableHosts, 62);
  assert.equal(result.subnetBits, 6);
  assertStepsInRange(result.steps, "/26");
});

test("/24：192.168.1.130/24", () => {
  const result = solveSubnet("192.168.1.130/24");
  assert.equal(result.mask, "255.255.255.0");
  assert.equal(result.network, "192.168.1.0");
  assert.equal(result.broadcast, "192.168.1.255");
  assert.equal(result.firstHost, "192.168.1.1");
  assert.equal(result.lastHost, "192.168.1.254");
  assert.equal(result.usableHosts, 254);
  assert.equal(result.subnetBits, 8);
});

test("/30：10.0.0.5/30 只有 2 个可用主机", () => {
  const result = solveSubnet("10.0.0.5/30");
  assert.equal(result.mask, "255.255.255.252");
  assert.equal(result.network, "10.0.0.4");
  assert.equal(result.broadcast, "10.0.0.7");
  assert.equal(result.firstHost, "10.0.0.5");
  assert.equal(result.lastHost, "10.0.0.6");
  assert.equal(result.usableHosts, 2);
  assert.equal(result.subnetBits, 2);
});

test("/16：172.16.200.9/16 的 65534 个可用主机", () => {
  const result = solveSubnet("172.16.200.9/16");
  assert.equal(result.mask, "255.255.0.0");
  assert.equal(result.network, "172.16.0.0");
  assert.equal(result.broadcast, "172.16.255.255");
  assert.equal(result.firstHost, "172.16.0.1");
  assert.equal(result.lastHost, "172.16.255.254");
  assert.equal(result.usableHosts, 65534);
});

test("/27：203.0.113.200/27", () => {
  const result = solveSubnet("203.0.113.200/27");
  assert.equal(result.network, "203.0.113.192");
  assert.equal(result.broadcast, "203.0.113.223");
  assert.equal(result.firstHost, "203.0.113.193");
  assert.equal(result.lastHost, "203.0.113.222");
  assert.equal(result.usableHosts, 30);
});

test("无符号 32 位边界：255.255.255.252/30", () => {
  const result = solveSubnet("255.255.255.252/30");
  assert.equal(result.network, "255.255.255.252");
  assert.equal(result.broadcast, "255.255.255.255");
  assert.equal(result.firstHost, "255.255.255.253");
  assert.equal(result.lastHost, "255.255.255.254");
  assert.equal(result.usableHosts, 2);
});

test("非法 CIDR / IPv4 / 前缀范围会抛错", () => {
  assert.throws(() => solveSubnet("192.168.1.1/15"));
  assert.throws(() => solveSubnet("192.168.1.1/31"));
  assert.throws(() => solveSubnet("192.168.1.256/24"));
  assert.throws(() => solveSubnet("192.168.1/24"));
  assert.throws(() => solveSubnet("192.168.1.1"));
  assert.throws(() => solveSubnet("192.168.1.1/abc"));
});

// ---------------------------------------------------------------------------
// 4. 布尔运算
// ---------------------------------------------------------------------------
section("布尔运算");

test("括号 + NOT + OR：!(A & B) | C", () => {
  const result = solveBoolean("!(A & B) | C", { A: true, B: false, C: false });
  assert.equal(result.value, true);
  assert.equal(result.truthTable.length, 8);
  assertStepsInRange(result.steps, "!(A & B) | C");
});

test("XOR 真值表逐行正确", () => {
  const result = solveBoolean("A XOR B", { A: true, B: true });
  assert.equal(result.value, false);
  assert.deepEqual(result.truthTable, [
    { vars: { A: false, B: false }, result: false },
    { vars: { A: false, B: true }, result: true },
    { vars: { A: true, B: false }, result: true },
    { vars: { A: true, B: true }, result: false },
  ]);
});

test("英文运算符 NOT / AND / OR 与括号", () => {
  const result = solveBoolean("NOT A AND (B OR C)", {
    A: false,
    B: false,
    C: true,
  });
  assert.equal(result.value, true);
});

test("优先级：AND 高于 XOR", () => {
  const result = solveBoolean("A ^ B & C", { A: true, B: true, C: false });
  assert.equal(result.value, true);
});

test("优先级：括号内先算", () => {
  const result = solveBoolean("(A | B) & !C", { A: false, B: true, C: true });
  assert.equal(result.value, false);
});

test("四变量真值表 16 行", () => {
  const result = solveBoolean("!(A ^ B) & (C | D)", {
    A: true,
    B: false,
    C: false,
    D: true,
  });
  assert.equal(result.value, false);
  assert.equal(result.truthTable.length, 16);
  assert.equal(result.truthTable.filter((row) => row.result).length, 6);
});

test("小写表达式与变量同样可解析", () => {
  const result = solveBoolean("not a and b", { A: false, B: true });
  assert.equal(result.value, true);
});

test("非法语法、未知变量与缺失取值会抛错", () => {
  assert.throws(() => solveBoolean("A &", { A: true }));
  assert.throws(() => solveBoolean("(A | B", { A: true, B: false }));
  assert.throws(() => solveBoolean("A $ B", { A: true, B: false }));
  assert.throws(() => solveBoolean("E & A", { A: true }));
  assert.throws(() => solveBoolean("A & B", { A: true }));
});

// ---------------------------------------------------------------------------
// 5. 随机出题 + 判分闭环
// ---------------------------------------------------------------------------
section("随机出题与判分闭环");

const TOPICS = ["radix", "twos_complement", "subnet", "boolean"];
const SEEDS = [1, 2, 3, 7, 42, 2026];

function correctInputFor(question) {
  const expected = question.answerSpec.expected;
  switch (question.topic) {
    case "radix": {
      const base = Number(question.answerSpec.base);
      const token = String(expected);
      if (base === 2) {
        return token.replace(/(.{4})(?=.)/g, "$1 ");
      }
      if (base === 16) {
        return `0x${token.toLowerCase()}`;
      }
      if (base === 8) {
        return `${token}O`;
      }
      return `${token}D`;
    }
    case "twos_complement": {
      return String(expected).replace(/(.{4})(?=.)/g, "$1 ");
    }
    case "subnet": {
      const field = String(question.answerSpec.field);
      return field === "usableHosts" ? `${expected} 个` : ` ${expected} `;
    }
    case "boolean": {
      if (expected === true) {
        return "TRUE";
      }
      if (expected === false) {
        return "0";
      }
      return String(expected);
    }
    default:
      return String(expected);
  }
}

for (const topic of TOPICS) {
  test(`生成器形态与 seed 确定性：${topic}`, () => {
    for (const seed of SEEDS) {
      const question = generateItLabQuestion(topic, seed);
      assert.equal(question.topic, topic);
      assert.ok(question.id.length > 0, `${topic}/${seed}: id 为空`);
      assert.ok(question.title.trim().length > 0, `${topic}/${seed}: title 为空`);
      assert.ok(question.prompt.trim().length > 0, `${topic}/${seed}: prompt 为空`);
      assert.ok(
        question.inputPlaceholder.trim().length > 0,
        `${topic}/${seed}: inputPlaceholder 为空`,
      );
      assert.ok(
        question.expectedDisplay.trim().length > 0,
        `${topic}/${seed}: expectedDisplay 为空`,
      );
      assert.ok(
        Object.prototype.hasOwnProperty.call(question.answerSpec, "expected"),
        `${topic}/${seed}: answerSpec 缺少 expected`,
      );
      assertStepsInRange(question.steps, `${topic}/${seed}`);
      assert.ok(question.meta && typeof question.meta === "object", `${topic}/${seed}: 缺少 meta`);
      const repeated = generateItLabQuestion(topic, seed);
      assert.deepEqual(repeated, question, `${topic}/${seed}: 同 seed 结果不一致`);
    }
  });

  test(`生成器 + 判分闭环：${topic}`, () => {
    for (const seed of SEEDS) {
      const question = generateItLabQuestion(topic, seed);
      const correct = gradeItLabAnswer(question, correctInputFor(question));
      assert.equal(
        correct.correct,
        true,
        `${topic}/${seed}: 标准答案被误判，normalized=${correct.normalizedUser}`,
      );
      assert.equal(correct.expectedDisplay, question.expectedDisplay);
      assert.deepEqual(correct.steps, question.steps);
      assert.ok(correct.feedback.length > 0);
      const wrong = gradeItLabAnswer(question, "__WRONG__");
      assert.equal(wrong.correct, false, `${topic}/${seed}: 错误答案被误判为正确`);
    }
  });
}

// ---------------------------------------------------------------------------
// 6. 判分归一化补充用例
// ---------------------------------------------------------------------------
section("判分归一化");

function makeQuestion(topic, expectedDisplay, answerSpec, steps) {
  return {
    id: `unit-${topic}`,
    topic,
    title: "单元测试题",
    prompt: "单元测试题干",
    inputPlaceholder: "请输入答案",
    expectedDisplay,
    answerSpec,
    steps: steps ?? ["步骤一", "步骤二", "步骤三"],
  };
}

test("进制：忽略十六进制大小写与 0x 前缀", () => {
  const question = makeQuestion("radix", "2A₁₆", { expected: "2A", base: 16 });
  assert.equal(gradeItLabAnswer(question, "0x2a").correct, true);
  assert.equal(gradeItLabAnswer(question, " 2A ").correct, true);
  assert.equal(gradeItLabAnswer(question, "0x2B").correct, false);
});

test("进制：二进制 4 位空格分组等价", () => {
  const question = makeQuestion("radix", "10100110₂", { expected: "10100110", base: 2 });
  const result = gradeItLabAnswer(question, "1010 0110");
  assert.equal(result.correct, true);
  assert.equal(result.normalizedUser, "10100110");
});

test("补码：4 位空格分组等价", () => {
  const question = makeQuestion("twos_complement", "10000000₂", {
    expected: "10000000",
    bits: 8,
  });
  assert.equal(gradeItLabAnswer(question, "1000 0000").correct, true);
  assert.equal(gradeItLabAnswer(question, "1000000").correct, false);
});

test("布尔：TRUE / 1 / 真 均判对，FALSE 判错", () => {
  const question = makeQuestion("boolean", "true（真）", { expected: true });
  assert.equal(gradeItLabAnswer(question, "TRUE").correct, true);
  assert.equal(gradeItLabAnswer(question, "1").correct, true);
  assert.equal(gradeItLabAnswer(question, "真").correct, true);
  assert.equal(gradeItLabAnswer(question, "FALSE").correct, false);
});

test("子网：可用主机数容忍“个/台”等单位", () => {
  const question = makeQuestion("subnet", "62 个", {
    expected: "62",
    field: "usableHosts",
  });
  assert.equal(gradeItLabAnswer(question, "62 个").correct, true);
  assert.equal(gradeItLabAnswer(question, "62台").correct, true);
  assert.equal(gradeItLabAnswer(question, "64").correct, false);
});

test("子网：IP 前后空格与 /前缀 后缀可容忍", () => {
  const question = makeQuestion("subnet", "192.168.10.0", {
    expected: "192.168.10.0",
    field: "network",
  });
  assert.equal(gradeItLabAnswer(question, " 192.168.10.0 ").correct, true);
  assert.equal(gradeItLabAnswer(question, "192.168.10.0/26").correct, true);
  assert.equal(gradeItLabAnswer(question, "192.168.10.1").correct, false);
});

test("空输入给出明确反馈且判错", () => {
  const question = makeQuestion("radix", "42₁₀", { expected: "42", base: 10 });
  const result = gradeItLabAnswer(question, "   ");
  assert.equal(result.correct, false);
  assert.ok(result.feedback.includes("尚未输入"));
});

// ---------------------------------------------------------------------------
// 7. 源码安全与导出契约
// ---------------------------------------------------------------------------
section("源码安全与导出契约");

test("六个核心函数均已导出", () => {
  for (const name of [
    "solveRadix",
    "solveTwosComplement",
    "solveSubnet",
    "solveBoolean",
    "generateItLabQuestion",
    "gradeItLabAnswer",
  ]) {
    assert.equal(typeof engine[name], "function", `缺少导出函数 ${name}`);
  }
});

test("引擎源码不含动态执行与外部依赖", () => {
  const source = readFileSync(enginePath, "utf8");
  assert.ok(!/\beval\s*\(/.test(source), "源码不应出现动态执行调用");
  assert.ok(!/\bnew\s+Function\b/.test(source), "源码不应出现动态函数构造");
  assert.ok(!/^\s*import\s/m.test(source), "引擎应保持 0 外部依赖");
});

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------
process.stdout.write("\n");
if (failures.length > 0) {
  console.error(`\n失败 ${failed} 项：`);
  for (const failure of failures) {
    console.error(`\n- ${failure.name}`);
    console.error(`  ${failure.error.stack ?? failure.error.message}`);
  }
  console.error(`\n结果：${passed} passed, ${failed} failed`);
  process.exit(1);
}

console.log(`结果：${passed} passed, 0 failed`);
console.log(`引擎：${path.relative(process.cwd(), enginePath)}`);
