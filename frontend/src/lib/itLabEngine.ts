/**
 * 河北专升本《信息技术概论》纯前端交互演练计算引擎。
 *
 * 设计约束：
 * - 纯 TypeScript、零外部依赖，不访问 DOM / 浏览器 API / Node API；
 * - 所有计算函数均为纯函数，随机出题函数在显式传入 seed 时完全确定；
 * - 布尔表达式使用自研递归下降解析器，不使用任何动态代码执行能力。
 */

export type ItLabTopic = "radix" | "twos_complement" | "subnet" | "boolean";

export interface ItLabQuestion {
  id: string;
  topic: ItLabTopic;
  title: string;
  /** 清晰中文题干 */
  prompt: string;
  inputPlaceholder: string;
  /** 标准展示答案 */
  expectedDisplay: string;
  /** 判分用结构化标准答案 */
  answerSpec: Record<string, string | number | boolean>;
  /** 3~6 步简洁中文推导过程 */
  steps: string[];
  meta?: Record<string, string | number | boolean>;
}

export interface ItLabGradeResult {
  correct: boolean;
  normalizedUser: string;
  expectedDisplay: string;
  feedback: string;
  steps: string[];
}

export type RadixBase = 2 | 8 | 10 | 16;

export interface RadixSolution {
  /** 规范化后的输入数字串（十六进制为大写） */
  input: string;
  fromBase: RadixBase;
  toBase: RadixBase;
  /** 十进制中间值（字符串，避免大整数精度问题） */
  decimal: string;
  /** 标准转换结果，十六进制大写 */
  result: string;
  /** 带进制下标的展示结果，如 101010₂ */
  resultDisplay: string;
  steps: string[];
}

export interface TwosComplementSolution {
  binarySignMag: string | null;
  ones: string | null;
  twos: string;
  overflow: boolean;
  steps: string[];
}

export interface SubnetSolution {
  ip: string;
  prefix: number;
  mask: string;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  usableHosts: number;
  /** 子网内主机位数，即 32 - prefix */
  subnetBits: number;
  steps: string[];
}

export interface BooleanTruthRow {
  vars: Record<string, boolean>;
  result: boolean;
}

export interface BooleanSolution {
  value: boolean;
  truthTable: BooleanTruthRow[];
  steps: string[];
}

const BASE_LABEL: Record<RadixBase, string> = {
  2: "二进制",
  8: "八进制",
  10: "十进制",
  16: "十六进制",
};

const BASE_SUBSCRIPT: Record<RadixBase, string> = {
  2: "₂",
  8: "₈",
  10: "₁₀",
  16: "₁₆",
};

const RADIX_BASE_LIST: readonly RadixBase[] = [2, 8, 10, 16];

function isRadixBase(value: number): value is RadixBase {
  return RADIX_BASE_LIST.includes(value as RadixBase);
}

function assertRadixBase(base: number): asserts base is RadixBase {
  if (!isRadixBase(base)) {
    throw new Error(`不支持的进制：${base}，仅支持 2、8、10、16。`);
  }
}

function toAsciiDigits(raw: string): string {
  return raw.replace(/[０-９Ａ-Ｆａ-ｆ]/g, (ch) => {
    return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
  });
}

/** 去掉前缀、后缀、括号、空格、下划线与进制下标，返回待解析的数字串。 */
function stripRadixDecorations(raw: string, base: RadixBase): string {
  let text = toAsciiDigits(raw.trim());
  text = text.replace(/[₀-₉]+$/u, "");
  text = text.replace(/[\s_]/g, "");
  while (text.startsWith("(") && text.endsWith(")")) {
    text = text.slice(1, -1);
  }
  const lower = text.toLowerCase();
  if (base === 16 && lower.startsWith("0x")) {
    text = text.slice(2);
  } else if (base === 2 && lower.startsWith("0b")) {
    text = text.slice(2);
  } else if (base === 8 && lower.startsWith("0o")) {
    text = text.slice(2);
  }
  text = text.replace(/^\+/, "");
  if (base === 16 && /h$/i.test(text)) {
    text = text.slice(0, -1);
  } else if (base === 2 && /b$/i.test(text)) {
    text = text.slice(0, -1);
  } else if (base === 8 && /[oq]$/i.test(text)) {
    text = text.slice(0, -1);
  } else if (base === 10 && /d$/i.test(text)) {
    text = text.slice(0, -1);
  }
  return text.toUpperCase();
}

function radixPattern(base: RadixBase): RegExp {
  switch (base) {
    case 2:
      return /^[01]+$/;
    case 8:
      return /^[0-7]+$/;
    case 10:
      return /^[0-9]+$/;
    case 16:
      return /^[0-9A-F]+$/;
  }
}

function parseRadixToken(token: string, base: RadixBase): bigint | null {
  if (token.length === 0 || !radixPattern(base).test(token)) {
    return null;
  }
  try {
    switch (base) {
      case 2:
        return BigInt(`0b${token}`);
      case 8:
        return BigInt(`0o${token}`);
      case 10:
        return BigInt(token);
      case 16:
        return BigInt(`0x${token}`);
    }
  } catch {
    return null;
  }
  return null;
}

function formatRadix(value: bigint, base: RadixBase): string {
  return value.toString(base).toUpperCase();
}

function weightExpansionSteps(
  token: string,
  base: RadixBase,
  value: bigint,
  displayIn: string,
  displayOut: string,
): string[] {
  const digits = token.split("");
  const terms: string[] = [];
  const values: string[] = [];
  digits.forEach((digit, index) => {
    const power = digits.length - 1 - index;
    const digitValue = BigInt(parseInt(digit, base));
    terms.push(`${digitValue}×${base}^${power}`);
    values.push((digitValue * BigInt(base) ** BigInt(power)).toString(10));
  });
  return [
    `采用“按权展开法”：${displayIn} 的每一位乘以 ${base} 的对应位权。`,
    `${displayIn} = ${terms.join(" + ")} = ${values.join(" + ")} = ${value.toString(10)}₁₀。`,
    `所以 ${displayIn} = ${displayOut}。`,
  ];
}

function divisionSteps(
  value: bigint,
  base: RadixBase,
  displayIn: string,
  displayOut: string,
): string[] {
  if (value === 0n) {
    return [
      "被转换数为 0，0 在任何进制下都写作 0。",
      `采用“除基取余法”：0 ÷ ${base} = 0 余 0，商为 0 时结束。`,
      `所以 ${displayIn} = ${displayOut}。`,
    ];
  }
  const lines: string[] = [];
  let current = value;
  let guard = 0;
  while (current > 0n && guard < 256) {
    const quotient = current / BigInt(base);
    const remainder = current % BigInt(base);
    const remainderText =
      base === 16 && remainder >= 10n
        ? `${remainder.toString(10)}（${remainder.toString(16).toUpperCase()}）`
        : remainder.toString(10);
    lines.push(`${current} ÷ ${base} = ${quotient} 余 ${remainderText}`);
    current = quotient;
    guard += 1;
  }
  return [
    `采用“除基取余法”：不断除以 ${base}，记录余数，直到商为 0。`,
    `${lines.join("；")}。`,
    `把余数从下往上排列，得到 ${displayOut}（${displayIn} = ${displayOut}）。`,
  ];
}

function groupingSteps(
  token: string,
  fromBase: RadixBase,
  toBase: RadixBase,
  value: bigint,
  displayIn: string,
  displayOut: string,
): string[] {
  if (toBase === 2) {
    const fromGroup = fromBase === 16 ? 4 : 3;
    const groups = token
      .split("")
      .map((digit) => parseInt(digit, fromBase).toString(2).padStart(fromGroup, "0"));
    const binary = value.toString(2);
    return [
      `采用“${fromGroup} 位分组法”：${BASE_LABEL[fromBase]}的每一位正好对应 ${fromGroup} 位二进制。`,
      `${token} 逐位展开：${groups.join(" ")}。`,
      `去掉最高位多余的 0，得到 ${binary}₂。`,
      `所以 ${displayIn} = ${displayOut}。`,
    ];
  }

  if (fromBase === 2) {
    const toGroup = toBase === 8 ? 3 : 4;
    const binary = value.toString(2);
    const padded = binary.padStart(Math.ceil(binary.length / toGroup) * toGroup, "0");
    const groups = padded.match(new RegExp(`.{${toGroup}}`, "g")) ?? [];
    const digits = groups.map((group) => parseInt(group, 2).toString(toBase).toUpperCase());
    return [
      `采用“${toGroup} 位分组法”：从右向左每 ${toGroup} 位一组，最高位不足时补 0。`,
      `${binary} 补齐为 ${padded}，分组：${groups.join(" ")}。`,
      `每组对应一位${BASE_LABEL[toBase]}数：${groups
        .map((group, index) => `${group}→${digits[index]}`)
        .join("，")}。`,
      `所以 ${displayIn} = ${displayOut}。`,
    ];
  }

  const fromGroup = fromBase === 16 ? 4 : 3;
  const toGroup = toBase === 16 ? 4 : 3;
  const sourceGroups = token
    .split("")
    .map((digit) => parseInt(digit, fromBase).toString(2).padStart(fromGroup, "0"));
  const binary = value.toString(2);
  const padded = binary.padStart(Math.ceil(binary.length / toGroup) * toGroup, "0");
  const targetGroups = padded.match(new RegExp(`.{${toGroup}}`, "g")) ?? [];
  const targetDigits = targetGroups.map((group) =>
    parseInt(group, 2).toString(toBase).toUpperCase(),
  );
  return [
    `采用“${fromGroup} 位 / ${toGroup} 位分组法”：先把${BASE_LABEL[fromBase]}每位展开为 ${fromGroup} 位二进制，再按 ${toGroup} 位一组转成${BASE_LABEL[toBase]}。`,
    `${token} → ${sourceGroups.join(" ")} → ${binary}。`,
    `从右向左每 ${toGroup} 位一组：${targetGroups.join(" ")} → ${targetDigits.join(" ")}。`,
    `所以 ${displayIn} = ${displayOut}。`,
  ];
}

/**
 * 任意进制正整数转换（2 / 8 / 10 / 16），自动识别 0x / 0b / 0o 前缀、
 * 4 位空格分组、H/B/O/D 后缀；十六进制不区分大小写。
 */
export function solveRadix(
  value: string,
  fromBase: RadixBase,
  toBase: RadixBase,
): RadixSolution {
  assertRadixBase(fromBase);
  assertRadixBase(toBase);

  const token = stripRadixDecorations(value, fromBase);
  if (token.length === 0) {
    throw new Error("请输入要转换的非负整数。");
  }
  const parsed = parseRadixToken(token, fromBase);
  if (parsed === null) {
    throw new Error(`“${value}”不是合法的${BASE_LABEL[fromBase]}整数。`);
  }

  const result = formatRadix(parsed, toBase);
  const displayIn = `${token}${BASE_SUBSCRIPT[fromBase]}`;
  const displayOut = `${result}${BASE_SUBSCRIPT[toBase]}`;

  let steps: string[];
  if (fromBase === toBase) {
    steps = [
      `输入与目标都是${BASE_LABEL[toBase]}，不需要换算。`,
      `规范化后的结果为 ${result}。`,
      `所以 ${displayIn} = ${displayOut}。`,
    ];
  } else if (toBase === 10) {
    steps = weightExpansionSteps(token, fromBase, parsed, displayIn, displayOut);
  } else if (fromBase === 10) {
    steps = divisionSteps(parsed, toBase, displayIn, displayOut);
  } else {
    steps = groupingSteps(token, fromBase, toBase, parsed, displayIn, displayOut);
  }

  return {
    input: token,
    fromBase,
    toBase,
    decimal: parsed.toString(10),
    result,
    resultDisplay: displayOut,
    steps,
  };
}

/** 8 位有符号整数补码求解，覆盖 0、-1、-128 与溢出边界。 */
export function solveTwosComplement(num: number, bits?: 8): TwosComplementSolution {
  if (Number(bits ?? 8) !== 8) {
    throw new Error("当前仅支持 8 位二进制补码。");
  }
  if (!Number.isInteger(num)) {
    throw new Error("补码求解只接受整数。");
  }
  if (num < -128 || num > 127) {
    return {
      binarySignMag: null,
      ones: null,
      twos: "",
      overflow: true,
      steps: [
        "8 位有符号补码的表示范围是 -128 ~ 127。",
        `输入 ${num} 超出该范围，不能用 8 位补码表示。`,
        "请缩小数值范围，或改用更多位数。",
      ],
    };
  }

  if (num === 0) {
    return {
      binarySignMag: "00000000",
      ones: "00000000",
      twos: "00000000",
      overflow: false,
      steps: [
        "0 位于正负零的交界处，8 位原码、反码、补码都写成 00000000。",
        "补码中没有 -0 的独立编码，0 只有一种 8 位补码表示。",
        "所以 0 的补码为 00000000。",
      ],
    };
  }

  if (num > 0) {
    const magnitudeBits = num.toString(2).padStart(7, "0");
    const bitsText = `0${magnitudeBits}`;
    return {
      binarySignMag: bitsText,
      ones: bitsText,
      twos: bitsText,
      overflow: false,
      steps: [
        "正数的原码、反码、补码三者完全相同。",
        `${num}₁₀ = ${magnitudeBits}₂，最高位补符号位 0，得到原码 ${bitsText}。`,
        `因此反码 ${bitsText}，补码 ${bitsText}。`,
      ],
    };
  }

  if (num === -128) {
    return {
      binarySignMag: null,
      ones: null,
      twos: "10000000",
      overflow: false,
      steps: [
        "8 位有符号整数的表示范围是 -128 ~ 127，-128 是补码能表示的最小负数。",
        "8 位原码和反码的数值范围只有 -127 ~ 127，因此 -128 没有 8 位原码和反码表示（高频考点）。",
        "按模 2⁸ = 256 计算：256 - 128 = 128，128 的 8 位二进制为 10000000。",
        "所以 -128 的 8 位补码为 10000000，它没有对应的 8 位原码/反码。",
      ],
    };
  }

  const magnitude = Math.abs(num);
  const magnitudeBits = magnitude.toString(2).padStart(7, "0");
  const invertedBits = magnitudeBits
    .split("")
    .map((bit) => (bit === "0" ? "1" : "0"))
    .join("");
  const signMag = `1${magnitudeBits}`;
  const ones = `1${invertedBits}`;
  const twos = (256 + num).toString(2).padStart(8, "0");
  return {
    binarySignMag: signMag,
    ones,
    twos,
    overflow: false,
    steps: [
      `先写出绝对值 ${magnitude} 的 7 位二进制：${magnitudeBits}。`,
      `原码：符号位取 1，数值位不变，得到 ${signMag}。`,
      `反码：符号位不变，数值位逐位取反，得到 ${ones}。`,
      `补码：反码末位加 1，得到 ${twos}（也可用 256 - ${magnitude} = ${256 - magnitude} 验证）。`,
    ],
  };
}

function ipv4ToUint(ip: string): number {
  const parts = ip.split(".").map((part) => Number(part));
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function uintToIpv4(value: number): string {
  const num = value >>> 0;
  return [
    (num >>> 24) & 0xff,
    (num >>> 16) & 0xff,
    (num >>> 8) & 0xff,
    num & 0xff,
  ].join(".");
}

function parseIpv4Strict(raw: string): string {
  const parts = raw.trim().split(".");
  if (parts.length !== 4) {
    throw new Error(`IPv4 地址格式错误：“${raw}”。`);
  }
  const numbers = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) {
      throw new Error(`IPv4 地址格式错误：“${raw}”。`);
    }
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error(`IPv4 地址段超出 0~255：“${raw}”。`);
    }
    return value;
  });
  return numbers.join(".");
}

function maskToBinary(mask: number): string {
  return [24, 16, 8, 0]
    .map((shift) => ((mask >>> shift) & 0xff).toString(2).padStart(8, "0"))
    .join(".");
}

/** CIDR 子网划分，只接受 /16 ~ /30，全部使用无符号 32 位位运算。 */
export function solveSubnet(cidr: string): SubnetSolution {
  const trimmed = cidr.trim();
  const slashIndex = trimmed.lastIndexOf("/");
  if (slashIndex <= 0 || slashIndex === trimmed.length - 1) {
    throw new Error(`CIDR 格式错误：“${cidr}”，应形如 192.168.10.37/26。`);
  }
  const ipPart = trimmed.slice(0, slashIndex).trim();
  const prefixPart = trimmed.slice(slashIndex + 1).trim();
  if (!/^\d{1,2}$/.test(prefixPart)) {
    throw new Error(`子网前缀格式错误：“${prefixPart}”。`);
  }
  const prefix = Number(prefixPart);
  if (!Number.isInteger(prefix) || prefix < 16 || prefix > 30) {
    throw new Error(`子网前缀只支持 /16 ~ /30，当前为 /${prefix}。`);
  }

  const ip = parseIpv4Strict(ipPart);
  const hostBits = 32 - prefix;
  const ipNumber = ipv4ToUint(ip);
  const maskNumber = (0xffffffff << hostBits) >>> 0;
  const wildcard = (~maskNumber) >>> 0;
  const networkNumber = (ipNumber & maskNumber) >>> 0;
  const broadcastNumber = (networkNumber | wildcard) >>> 0;
  const firstHostNumber = (networkNumber + 1) >>> 0;
  const lastHostNumber = (broadcastNumber - 1) >>> 0;
  const usableHosts = 2 ** hostBits - 2;

  const mask = uintToIpv4(maskNumber);
  const network = uintToIpv4(networkNumber);
  const broadcast = uintToIpv4(broadcastNumber);
  const firstHost = uintToIpv4(firstHostNumber);
  const lastHost = uintToIpv4(lastHostNumber);

  return {
    ip,
    prefix,
    mask,
    network,
    broadcast,
    firstHost,
    lastHost,
    usableHosts,
    subnetBits: hostBits,
    steps: [
      `前缀 /${prefix} 表示前 ${prefix} 位是网络位、后 ${hostBits} 位是主机位，子网掩码为 ${mask}（${maskToBinary(maskNumber)}）。`,
      `网络地址 = IP 与掩码按位与：${ip} & ${mask} = ${network}。`,
      `广播地址 = 网络地址或上掩码取反：${network} | ${uintToIpv4(wildcard)} = ${broadcast}。`,
      `可用主机地址范围：${firstHost} ~ ${lastHost}，共 2^${hostBits} - 2 = ${usableHosts} 个。`,
      `结论：网络地址 ${network}，广播地址 ${broadcast}，可用主机 ${usableHosts} 个。`,
    ],
  };
}

type BooleanTokenType = "var" | "not" | "and" | "or" | "xor" | "lparen" | "rparen";

interface BooleanToken {
  type: BooleanTokenType;
  name?: string;
}

type BooleanNode =
  | { kind: "var"; name: string }
  | { kind: "not"; operand: BooleanNode }
  | { kind: "and"; left: BooleanNode; right: BooleanNode }
  | { kind: "or"; left: BooleanNode; right: BooleanNode }
  | { kind: "xor"; left: BooleanNode; right: BooleanNode };

function tokenizeBoolean(expr: string): BooleanToken[] {
  const tokens: BooleanToken[] = [];
  let index = 0;
  while (index < expr.length) {
    const ch = expr[index];
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }
    if (ch === "!") {
      tokens.push({ type: "not" });
      index += 1;
      continue;
    }
    if (ch === "&") {
      tokens.push({ type: "and" });
      index += expr[index + 1] === "&" ? 2 : 1;
      continue;
    }
    if (ch === "|") {
      tokens.push({ type: "or" });
      index += expr[index + 1] === "|" ? 2 : 1;
      continue;
    }
    if (ch === "^") {
      tokens.push({ type: "xor" });
      index += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen" });
      index += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      index += 1;
      continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      let word = "";
      while (index < expr.length && /[A-Za-z]/.test(expr[index])) {
        word += expr[index];
        index += 1;
      }
      const upper = word.toUpperCase();
      if (upper === "NOT") {
        tokens.push({ type: "not" });
      } else if (upper === "AND") {
        tokens.push({ type: "and" });
      } else if (upper === "OR") {
        tokens.push({ type: "or" });
      } else if (upper === "XOR") {
        tokens.push({ type: "xor" });
      } else if (word.length === 1 && "ABCD".includes(upper)) {
        tokens.push({ type: "var", name: upper });
      } else {
        throw new Error(`无法识别的变量或运算符：“${word}”，变量仅支持 A/B/C/D。`);
      }
      continue;
    }
    throw new Error(`表达式包含非法字符：“${ch}”。`);
  }
  return tokens;
}

function parseBooleanExpression(expr: string): BooleanNode {
  const tokens = tokenizeBoolean(expr);
  if (tokens.length === 0) {
    throw new Error("布尔表达式不能为空。");
  }
  let index = 0;

  function peek(): BooleanToken | undefined {
    return tokens[index];
  }

  function parsePrimary(): BooleanNode {
    const token = peek();
    if (!token) {
      throw new Error("表达式不完整：缺少操作数。");
    }
    if (token.type === "var") {
      index += 1;
      if (!token.name) {
        throw new Error("变量名无效。");
      }
      return { kind: "var", name: token.name };
    }
    if (token.type === "lparen") {
      index += 1;
      const inner = parseOr();
      const close = peek();
      if (!close || close.type !== "rparen") {
        throw new Error("括号不匹配：缺少右括号。");
      }
      index += 1;
      return inner;
    }
    throw new Error(`表达式在“${token.type}”处不完整。`);
  }

  function parseUnary(): BooleanNode {
    const token = peek();
    if (token && token.type === "not") {
      index += 1;
      return { kind: "not", operand: parseUnary() };
    }
    return parsePrimary();
  }

  function parseAnd(): BooleanNode {
    let left = parseUnary();
    while (peek()?.type === "and") {
      index += 1;
      left = { kind: "and", left, right: parseUnary() };
    }
    return left;
  }

  function parseXor(): BooleanNode {
    let left = parseAnd();
    while (peek()?.type === "xor") {
      index += 1;
      left = { kind: "xor", left, right: parseAnd() };
    }
    return left;
  }

  function parseOr(): BooleanNode {
    let left = parseXor();
    while (peek()?.type === "or") {
      index += 1;
      left = { kind: "or", left, right: parseXor() };
    }
    return left;
  }

  const root = parseOr();
  const trailing = peek();
  if (trailing) {
    if (trailing.type === "rparen") {
      throw new Error("括号不匹配：存在多余的右括号。");
    }
    throw new Error("表达式存在无法解析的多余内容。");
  }
  return root;
}

function evaluateBooleanNode(node: BooleanNode, values: Record<string, boolean>): boolean {
  switch (node.kind) {
    case "var": {
      const value = values[node.name];
      if (typeof value !== "boolean") {
        throw new Error(`变量 ${node.name} 缺少布尔取值。`);
      }
      return value;
    }
    case "not":
      return !evaluateBooleanNode(node.operand, values);
    case "and":
      return evaluateBooleanNode(node.left, values) && evaluateBooleanNode(node.right, values);
    case "or":
      return evaluateBooleanNode(node.left, values) || evaluateBooleanNode(node.right, values);
    case "xor":
      return evaluateBooleanNode(node.left, values) !== evaluateBooleanNode(node.right, values);
  }
}

function collectBooleanVars(node: BooleanNode, target: Set<string>): void {
  switch (node.kind) {
    case "var":
      target.add(node.name);
      return;
    case "not":
      collectBooleanVars(node.operand, target);
      return;
    case "and":
    case "or":
    case "xor":
      collectBooleanVars(node.left, target);
      collectBooleanVars(node.right, target);
      return;
  }
}

/**
 * 安全布尔表达式求值：支持 A/B/C/D、()、!/NOT、&/AND、|/OR、^/XOR；
 * 优先级为 ! > & > ^ > |，括号优先。返回给定取值下的结果与完整真值表。
 */
export function solveBoolean(expr: string, vars: Record<string, boolean>): BooleanSolution {
  const root = parseBooleanExpression(expr);
  const variableSet = new Set<string>();
  collectBooleanVars(root, variableSet);
  const variableNames = Array.from(variableSet).sort();

  const normalizedValues: Record<string, boolean> = {};
  Object.keys(vars).forEach((key) => {
    normalizedValues[key.trim().toUpperCase()] = vars[key];
  });
  const missing = variableNames.filter((name) => typeof normalizedValues[name] !== "boolean");
  if (missing.length > 0) {
    throw new Error(`变量 ${missing.join("、")} 缺少布尔取值。`);
  }

  const truthTable: BooleanTruthRow[] = [];
  const rowCount = 2 ** variableNames.length;
  for (let mask = 0; mask < rowCount; mask += 1) {
    const assignment: Record<string, boolean> = {};
    variableNames.forEach((name, index) => {
      const shift = variableNames.length - 1 - index;
      assignment[name] = ((mask >> shift) & 1) === 1;
    });
    truthTable.push({
      vars: assignment,
      result: evaluateBooleanNode(root, assignment),
    });
  }

  const value = evaluateBooleanNode(root, normalizedValues);
  const trueRows = truthTable.filter((row) => row.result).length;
  const displayExpr = expr.trim().replace(/\s+/g, " ");

  return {
    value,
    truthTable,
    steps: [
      `识别变量：${variableNames.join("、")}（共 ${variableNames.length} 个，真值表 ${truthTable.length} 行）。`,
      "运算符优先级：!（NOT）> &（AND）> ^（XOR）> |（OR），括号内的表达式优先计算。",
      `代入取值：${variableNames
        .map((name) => `${name}=${normalizedValues[name] ? 1 : 0}`)
        .join("，")}。`,
      `按优先级逐层计算，表达式 ${displayExpr} 的值为 ${value ? "1（真）" : "0（假）"}。`,
      `真值表统计：结果为真的行有 ${trueRows} 行，为假的行有 ${truthTable.length - trueRows} 行。`,
    ],
  };
}

function createRng(seed?: number): () => number {
  let state = (
    seed === undefined ? Math.floor(Math.random() * 0x100000000) : Math.floor(seed)
  ) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function randomPick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

let questionSequence = 0;

function buildQuestionId(topic: ItLabTopic, seed?: number): string {
  questionSequence += 1;
  if (seed !== undefined) {
    return `itlab-${topic}-s${(Math.floor(seed) >>> 0).toString(36)}`;
  }
  return `itlab-${topic}-${Date.now().toString(36)}-${questionSequence.toString(36)}`;
}

function ensureQuestionSteps(steps: string[]): string[] {
  const result = steps.slice();
  if (result.length > 6) {
    return [...result.slice(0, 5), result[result.length - 1]];
  }
  while (result.length < 3) {
    result.push("请写出最终答案。");
  }
  return result;
}

const RADIX_PAIRS: ReadonlyArray<{ from: RadixBase; to: RadixBase }> = [
  { from: 10, to: 2 },
  { from: 2, to: 10 },
  { from: 2, to: 16 },
  { from: 16, to: 2 },
  { from: 10, to: 16 },
  { from: 16, to: 10 },
  { from: 10, to: 8 },
  { from: 8, to: 10 },
  { from: 8, to: 16 },
  { from: 16, to: 8 },
  { from: 2, to: 8 },
  { from: 8, to: 2 },
];

function radixPlaceholder(base: RadixBase): string {
  switch (base) {
    case 2:
      return "请输入二进制结果，可用 4 位空格分组，如 1010 0110";
    case 8:
      return "请输入八进制结果，如 246";
    case 10:
      return "请输入十进制结果，如 166";
    case 16:
      return "请输入十六进制结果，如 A6 或 0xA6";
  }
}

function generateRadixQuestion(rng: () => number, seed?: number): ItLabQuestion {
  const pair = randomPick(rng, RADIX_PAIRS);
  let token: string;
  switch (pair.from) {
    case 2:
      token = randomInt(rng, 1, 255).toString(2).padStart(8, "0");
      break;
    case 8:
      token = randomInt(rng, 1, 511).toString(8);
      break;
    case 10:
      token = String(randomInt(rng, 10, 255));
      break;
    case 16:
      token = randomInt(rng, 16, 255).toString(16).toUpperCase();
      break;
  }
  const solution = solveRadix(token, pair.from, pair.to);
  return {
    id: buildQuestionId("radix", seed),
    topic: "radix",
    title: `进制转换 · ${BASE_LABEL[pair.from]} → ${BASE_LABEL[pair.to]}`,
    prompt: `将${BASE_LABEL[pair.from]}数 ${token}${BASE_SUBSCRIPT[pair.from]} 转换为${BASE_LABEL[pair.to]}数。`,
    inputPlaceholder: radixPlaceholder(pair.to),
    expectedDisplay: solution.resultDisplay,
    answerSpec: { expected: solution.result, base: pair.to },
    steps: ensureQuestionSteps(solution.steps),
    meta: { fromBase: pair.from, toBase: pair.to, input: token },
  };
}

function generateTwosComplementQuestion(rng: () => number, seed?: number): ItLabQuestion {
  const specials = [-128, -1, 0, 127];
  const num = rng() < 0.3 ? randomPick(rng, specials) : randomInt(rng, -128, 127);
  const solution = solveTwosComplement(num, 8);
  return {
    id: buildQuestionId("twos_complement", seed),
    topic: "twos_complement",
    title: "补码运算 · 8 位有符号整数",
    prompt: `求十进制数 ${num} 的 8 位二进制补码（结果用 8 位表示）。`,
    inputPlaceholder: "请输入 8 位二进制补码，可用 4 位空格分组，如 1101 1011",
    expectedDisplay: `${solution.twos}₂`,
    answerSpec: { expected: solution.twos, bits: 8, num },
    steps: ensureQuestionSteps(solution.steps),
    meta: { num, bits: 8 },
  };
}

type SubnetField = "network" | "broadcast" | "firstHost" | "lastHost" | "usableHosts";

const SUBNET_FIELDS: readonly SubnetField[] = [
  "network",
  "network",
  "broadcast",
  "broadcast",
  "firstHost",
  "lastHost",
  "usableHosts",
];

const SUBNET_PREFIXES: readonly number[] = [16, 20, 22, 24, 24, 25, 26, 26, 27, 28, 28, 29, 30];

function randomPrivateIp(rng: () => number): string {
  const kind = randomInt(rng, 0, 2);
  if (kind === 0) {
    return `192.168.${randomInt(rng, 0, 255)}.${randomInt(rng, 1, 254)}`;
  }
  if (kind === 1) {
    return `10.${randomInt(rng, 0, 255)}.${randomInt(rng, 0, 255)}.${randomInt(rng, 1, 254)}`;
  }
  return `172.${randomInt(rng, 16, 31)}.${randomInt(rng, 0, 255)}.${randomInt(rng, 1, 254)}`;
}

function subnetPrompt(cidr: string, field: SubnetField): string {
  switch (field) {
    case "network":
      return `某主机的 IPv4 地址为 ${cidr}，请写出该子网的网络地址。`;
    case "broadcast":
      return `某主机的 IPv4 地址为 ${cidr}，请写出该子网的广播地址。`;
    case "firstHost":
      return `某主机的 IPv4 地址为 ${cidr}，请写出该子网的第一个可用主机地址。`;
    case "lastHost":
      return `某主机的 IPv4 地址为 ${cidr}，请写出该子网的最后一个可用主机地址。`;
    case "usableHosts":
      return `某主机的 IPv4 地址为 ${cidr}，该子网最多可容纳多少个可用主机地址（不含网络地址和广播地址）？`;
  }
}

function generateSubnetQuestion(rng: () => number, seed?: number): ItLabQuestion {
  let cidr = "";
  let solution: SubnetSolution | null = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidateCidr = `${randomPrivateIp(rng)}/${randomPick(rng, SUBNET_PREFIXES)}`;
    const candidate = solveSubnet(candidateCidr);
    if (candidate.ip !== candidate.network && candidate.ip !== candidate.broadcast) {
      cidr = candidateCidr;
      solution = candidate;
      break;
    }
  }
  if (!solution) {
    cidr = "192.168.10.37/26";
    solution = solveSubnet(cidr);
  }

  const field = randomPick(rng, SUBNET_FIELDS);
  const value =
    field === "usableHosts" ? String(solution.usableHosts) : String(solution[field]);
  return {
    id: buildQuestionId("subnet", seed),
    topic: "subnet",
    title: `子网划分 · /${solution.prefix} 掩码`,
    prompt: subnetPrompt(cidr, field),
    inputPlaceholder:
      field === "usableHosts"
        ? "请输入可用主机数量，如 62"
        : "请输入点分十进制地址，如 192.168.10.0",
    expectedDisplay: field === "usableHosts" ? `${value} 个` : value,
    answerSpec: { expected: value, field },
    steps: ensureQuestionSteps(solution.steps),
    meta: { cidr, field, prefix: solution.prefix, ip: solution.ip },
  };
}

const BOOLEAN_TEMPLATES: ReadonlyArray<{ expr: string; vars: readonly string[] }> = [
  { expr: "!(A & B) | C", vars: ["A", "B", "C"] },
  { expr: "(A | B) & !C", vars: ["A", "B", "C"] },
  { expr: "A ^ (B & C)", vars: ["A", "B", "C"] },
  { expr: "(!A | B) ^ C", vars: ["A", "B", "C"] },
  { expr: "!(A ^ B) & (C | A)", vars: ["A", "B", "C"] },
  { expr: "(A & !B) | (C ^ A)", vars: ["A", "B", "C"] },
  { expr: "A ^ B ^ C", vars: ["A", "B", "C"] },
  { expr: "!(A | B) & (C ^ D)", vars: ["A", "B", "C", "D"] },
  { expr: "(A & B) | (!C & D)", vars: ["A", "B", "C", "D"] },
];

function generateBooleanQuestion(rng: () => number, seed?: number): ItLabQuestion {
  const template = randomPick(rng, BOOLEAN_TEMPLATES);
  const assignment: Record<string, boolean> = {};
  template.vars.forEach((name) => {
    assignment[name] = rng() >= 0.5;
  });
  const solution = solveBoolean(template.expr, assignment);
  return {
    id: buildQuestionId("boolean", seed),
    topic: "boolean",
    title: "布尔运算 · 逻辑表达式求值",
    prompt: `当 ${template.vars.map((name) => `${name}=${assignment[name] ? 1 : 0}`).join("、")} 时，布尔表达式 ${template.expr} 的值为真还是假？`,
    inputPlaceholder: "请输入 true 或 false（也接受 1 / 0、真 / 假）",
    expectedDisplay: solution.value ? "true（真）" : "false（假）",
    answerSpec: { expected: solution.value },
    steps: ensureQuestionSteps(solution.steps),
    meta: {
      expression: template.expr,
      vars: JSON.stringify(assignment),
      varCount: template.vars.length,
    },
  };
}

/** 按题型生成一道可判分的练习题；传入 seed 时结果完全可复现。 */
export function generateItLabQuestion(topic: ItLabTopic, seed?: number): ItLabQuestion {
  const rng = createRng(seed);
  switch (topic) {
    case "radix":
      return generateRadixQuestion(rng, seed);
    case "twos_complement":
      return generateTwosComplementQuestion(rng, seed);
    case "subnet":
      return generateSubnetQuestion(rng, seed);
    case "boolean":
      return generateBooleanQuestion(rng, seed);
  }
  throw new Error(`未知题型：${String(topic)}`);
}

function readSpecText(
  spec: Record<string, string | number | boolean>,
  key: string,
): string | undefined {
  const value: string | number | boolean | undefined = spec[key];
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return undefined;
}

function readSpecNumber(
  spec: Record<string, string | number | boolean>,
  key: string,
): number | undefined {
  const value: string | number | boolean | undefined = spec[key];
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function readSpecBoolean(
  spec: Record<string, string | number | boolean>,
  key: string,
): boolean | undefined {
  const value: string | number | boolean | undefined = spec[key];
  return typeof value === "boolean" ? value : undefined;
}

function normalizeLoose(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeBooleanAnswer(raw: string): string {
  const text = raw.trim().replace(/\s+/g, "").toLowerCase();
  if (
    text === "true" ||
    text === "t" ||
    text === "1" ||
    text === "真" ||
    text === "是" ||
    text.startsWith("true（") ||
    text.startsWith("true(")
  ) {
    return "true";
  }
  if (
    text === "false" ||
    text === "f" ||
    text === "0" ||
    text === "假" ||
    text === "否" ||
    text.startsWith("false（") ||
    text.startsWith("false(")
  ) {
    return "false";
  }
  return text;
}

function normalizeBinaryAnswer(raw: string): string {
  let text = toAsciiDigits(raw.trim());
  text = text.replace(/[₀-₉]+$/u, "");
  text = text.replace(/[\s_]/g, "");
  text = text.replace(/^0[bB]/, "");
  text = text.replace(/[bB]$/, "");
  return text;
}

function normalizeIpv4(raw: string): string | null {
  const text = raw.trim().replace(/\s+/g, "");
  const parts = text.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      return null;
    }
    numbers.push(value);
  }
  return numbers.join(".");
}

function extractIpv4(raw: string): string | null {
  const match = raw.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
  if (!match) {
    return null;
  }
  return normalizeIpv4(match[1]);
}

function positiveFeedback(topic: ItLabTopic): string {
  switch (topic) {
    case "radix":
      return "回答正确：进制转换结果与标准答案一致。";
    case "twos_complement":
      return "回答正确：符号位、取反与加一的处理均正确。";
    case "subnet":
      return "回答正确：掩码、网络地址与主机范围的位运算无误。";
    case "boolean":
      return "回答正确：运算符优先级与括号处理无误。";
  }
}

function negativeFeedback(topic: ItLabTopic, expectedDisplay: string, raw: string): string {
  if (raw.trim().length === 0) {
    return "尚未输入答案，请先作答。";
  }
  const prefix = `回答不正确，正确答案是 ${expectedDisplay}。`;
  switch (topic) {
    case "radix":
      return `${prefix}请检查数位、位权与进制前缀。`;
    case "twos_complement":
      return `${prefix}请检查符号位、逐位取反与末位加一。`;
    case "subnet":
      return `${prefix}请检查子网掩码、网络地址与广播地址的位运算。`;
    case "boolean":
      return `${prefix}请检查运算符优先级与括号范围。`;
  }
}

/** 判分：按题型归一化用户输入，容忍空格分组、进制前缀、十六进制大小写与布尔别名。 */
export function gradeItLabAnswer(question: ItLabQuestion, userInput: string): ItLabGradeResult {
  const raw = typeof userInput === "string" ? userInput : String(userInput ?? "");
  let correct = false;
  let normalizedUser = "";

  switch (question.topic) {
    case "radix": {
      const expectedText =
        readSpecText(question.answerSpec, "expected") ?? question.expectedDisplay;
      const baseNumber = readSpecNumber(question.answerSpec, "base");
      const base =
        baseNumber !== undefined && isRadixBase(baseNumber) ? baseNumber : undefined;
      if (base) {
        const expectedToken = stripRadixDecorations(expectedText, base);
        const expectedValue = parseRadixToken(expectedToken, base);
        const userToken = stripRadixDecorations(raw, base);
        const userValue = parseRadixToken(userToken, base);
        normalizedUser =
          userValue !== null ? formatRadix(userValue, base) : userToken;
        correct =
          expectedValue !== null && userValue !== null && expectedValue === userValue;
      } else {
        normalizedUser = normalizeLoose(raw);
        correct = normalizeLoose(expectedText) === normalizedUser;
      }
      break;
    }
    case "twos_complement": {
      const expectedText =
        readSpecText(question.answerSpec, "expected") ?? question.expectedDisplay;
      const expected = normalizeBinaryAnswer(expectedText);
      normalizedUser = normalizeBinaryAnswer(raw);
      correct = expected.length > 0 && normalizedUser === expected;
      break;
    }
    case "subnet": {
      const field = readSpecText(question.answerSpec, "field") ?? "";
      const expectedText =
        readSpecText(question.answerSpec, "expected") ?? question.expectedDisplay;
      if (field === "usableHosts") {
        const expectedMatch = expectedText.match(/\d+/);
        const userMatch = raw.match(/\d+/);
        const expectedNumber = expectedMatch ? Number(expectedMatch[0]) : Number.NaN;
        const userNumber = userMatch ? Number(userMatch[0]) : Number.NaN;
        normalizedUser = Number.isFinite(userNumber)
          ? String(userNumber)
          : normalizeLoose(raw);
        correct =
          Number.isFinite(expectedNumber) &&
          Number.isFinite(userNumber) &&
          expectedNumber === userNumber;
      } else {
        const expectedIp = extractIpv4(expectedText);
        const userIp = extractIpv4(raw);
        normalizedUser = userIp ?? normalizeLoose(raw);
        correct = expectedIp !== null && userIp !== null && expectedIp === userIp;
      }
      break;
    }
    case "boolean": {
      const expectedValue = readSpecBoolean(question.answerSpec, "expected");
      const expectedText =
        readSpecText(question.answerSpec, "expected") ?? question.expectedDisplay;
      const expected =
        expectedValue !== undefined
          ? expectedValue
            ? "true"
            : "false"
          : normalizeBooleanAnswer(expectedText);
      normalizedUser = normalizeBooleanAnswer(raw);
      correct =
        (expected === "true" || expected === "false") && normalizedUser === expected;
      break;
    }
  }

  return {
    correct,
    normalizedUser,
    expectedDisplay: question.expectedDisplay,
    feedback: correct
      ? positiveFeedback(question.topic)
      : negativeFeedback(question.topic, question.expectedDisplay, raw),
    steps: question.steps.slice(),
  };
}
