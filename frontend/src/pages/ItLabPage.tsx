import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, useReducedMotion } from "framer-motion";
import { SealStamp } from "@/components/ink";
import { triggerHaptic } from "@/lib/haptics";
import { t } from "@/lib/motion";
import {
  ArrowLeftRight,
  Binary,
  Brain,
  CheckCircle2,
  Cpu,
  Network,
  RefreshCw,
  Send,
  Sparkles,
  ToggleLeft,
  XCircle,
} from "lucide-react";
import { api } from "@/api/endpoints";
import {
  generateItLabQuestion,
  gradeItLabAnswer,
  solveBoolean,
  solveRadix,
  solveSubnet,
  solveTwosComplement,
  type ItLabGradeResult,
  type ItLabQuestion,
  type ItLabTopic,
  type RadixBase,
} from "@/lib/itLabEngine";

const TOPICS: Array<{ id: ItLabTopic; label: string; subtitle: string; icon: typeof Binary }> = [
  { id: "radix", label: "进制转换", subtitle: "2 / 8 / 10 / 16 进制互转", icon: ArrowLeftRight },
  { id: "twos_complement", label: "原反补码", subtitle: "8 位有符号整数与边界", icon: Binary },
  { id: "subnet", label: "CIDR 子网划分", subtitle: "掩码 / 网段 / 广播 / 主机", icon: Network },
  { id: "boolean", label: "布尔运算", subtitle: "优先级推导与完整真值表", icon: ToggleLeft },
];

const RADIX_BASES: RadixBase[] = [2, 8, 10, 16];

function BitRow({ label, bits, accent }: { label: string; bits: string | null; accent?: boolean }) {
  const reduced = useReducedMotion();
  const clean = bits ? bits.replace(/\s+/g, "") : "";
  const [flippedMask, setFlippedMask] = useState<Record<number, boolean>>({});
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] font-mono-index">
        <span className={accent ? "text-[var(--zsb-accent)] font-bold" : "text-[var(--zsb-text-secondary)]"}>
          {label}
        </span>
        <span className="text-[var(--zsb-text-muted)]">{bits ?? "无（特殊边界）"}</span>
      </div>
      {clean.length === 8 ? (
        <div className="grid grid-cols-8 gap-1" style={{ perspective: 600 }}>
          {clean.split("").map((ch, idx) => {
            const display = flippedMask[idx] ? (ch === "0" ? "1" : "0") : ch;
            return (
              <motion.button
                key={`${label}-${idx}-${display}`}
                type="button"
                onClick={() => {
                  triggerHaptic("select");
                  setFlippedMask((prev) => ({ ...prev, [idx]: !prev[idx] }));
                }}
                initial={reduced ? false : { rotateX: -90, opacity: 0.6 }}
                animate={{ rotateX: 0, opacity: 1 }}
                transition={t.quick}
                className={`py-1.5 text-center font-mono-index text-[13px] font-bold border rounded-[2px] cursor-pointer ${
                  idx === 0
                    ? "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/50 text-[var(--zsb-coral)]"
                    : accent
                    ? "bg-[var(--zsb-accent-soft)] border-[var(--zsb-accent)]/45 text-[var(--zsb-ink)]"
                    : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] text-[var(--zsb-ink)]"
                }`}
                title={idx === 0 ? "符号位 b7（点击翻牌试算）" : `数值位 b${7 - idx}（点击翻牌试算）`}
              >
                {display}
              </motion.button>
            );
          })}
        </div>
      ) : (
        <div className="py-2 px-3 text-[11.5px] font-mono-index text-[var(--zsb-text-muted)] border border-dashed border-[var(--zsb-border)] rounded-[2px]">
          {bits ?? "不可表示为 8 位原码/反码"}
        </div>
      )}
    </div>
  );
}

export function ItLabPage() {
  const qc = useQueryClient();
  const [topic, setTopic] = useState<ItLabTopic>("radix");
  const [mobilePane, setMobilePane] = useState<"demo" | "drill">("demo");
  const [cardToast, setCardToast] = useState<string | null>(null);

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const saveCardMutation = useMutation({
    mutationFn: () => {
      const itSub = subjects.find((s) => s.code === "it_intro") ?? subjects[0];
      if (!itSub || !gradeResult) throw new Error("科目尚未就绪");
      return api.createFlashcard({
        subject_id: itSub.id,
        card_type: "basic",
        front_md: `[信息演练 · ${question.title}]\n\n${question.prompt}`,
        back_md: `**标准答案**：${gradeResult.expectedDisplay}\n\n${gradeResult.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
      });
    },
    onSuccess: () => {
      setCardToast("已存为 FSRS 背卡，可在背卡页复习");
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

  // 1. 进制转换交互态
  const [radixValue, setRadixValue] = useState("197");
  const [fromBase, setFromBase] = useState<RadixBase>(10);
  const [toBase, setToBase] = useState<RadixBase>(2);

  // 2. 补码交互态
  const [twosInput, setTwosInput] = useState("-45");

  // 3. 子网交互态
  const [cidrInput, setCidrInput] = useState("192.168.10.37/26");

  // 4. 布尔交互态
  const [boolExpr, setBoolExpr] = useState("(A & !B) | (B ^ C)");
  const [boolVars, setBoolVars] = useState<Record<string, boolean>>({
    A: true,
    B: false,
    C: true,
    D: false,
  });

  // 实时出题闯关态
  const [question, setQuestion] = useState<ItLabQuestion>(() => generateItLabQuestion("radix"));
  const [answerInput, setAnswerInput] = useState("");
  const [gradeResult, setGradeResult] = useState<ItLabGradeResult | null>(null);
  const [drillStats, setDrillStats] = useState({ total: 0, correct: 0, streak: 0 });

  const switchTopic = (next: ItLabTopic) => {
    setTopic(next);
    setQuestion(generateItLabQuestion(next));
    setAnswerInput("");
    setGradeResult(null);
  };

  const nextQuestion = () => {
    setQuestion(generateItLabQuestion(topic));
    setAnswerInput("");
    setGradeResult(null);
  };

  const submitDrillAnswer = () => {
    if (!answerInput.trim()) return;
    const res = gradeItLabAnswer(question, answerInput);
    setGradeResult(res);
    setDrillStats((prev) => ({
      total: prev.total + 1,
      correct: prev.correct + (res.correct ? 1 : 0),
      streak: res.correct ? prev.streak + 1 : 0,
    }));
  };

  const radixResult = useMemo(() => {
    try {
      return { ok: true as const, data: solveRadix(radixValue, fromBase, toBase) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "输入格式有误" };
    }
  }, [radixValue, fromBase, toBase]);

  const twosResult = useMemo(() => {
    const trimmed = twosInput.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      return { ok: false as const, error: "请输入有效整数（如 -45、-128、0、127）" };
    }
    try {
      return { ok: true as const, data: solveTwosComplement(Number(trimmed), 8) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "输入有误" };
    }
  }, [twosInput]);

  const subnetResult = useMemo(() => {
    try {
      return { ok: true as const, data: solveSubnet(cidrInput) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "CIDR 格式有误" };
    }
  }, [cidrInput]);

  const boolResult = useMemo(() => {
    try {
      return { ok: true as const, data: solveBoolean(boolExpr, boolVars) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "布尔表达式有误" };
    }
  }, [boolExpr, boolVars]);

  const drillAcc = drillStats.total > 0 ? Math.round((drillStats.correct / drillStats.total) * 100) : null;

  return (
    <div className="space-y-4">
      {/* 顶部专题切换 */}
      <section className="zsb-facet-panel p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h1 className="font-editorial font-bold text-[20px] text-[var(--zsb-ink)] flex items-center gap-2">
              <Cpu className="w-5 h-5 text-[var(--zsb-accent)]" />
              信息技术交互演练器
            </h1>
            <p className="text-[12px] text-[var(--zsb-text-secondary)]">
              自由输入即时拆解步骤，切换到「出题闯关」无限随机出题自动归一化判分（100% 离线纯函数引擎）
            </p>
          </div>

          <div className="flex items-center gap-2 font-mono-index text-[11.5px]">
            <span className="px-2.5 py-1 border border-[var(--zsb-border)] rounded-[2px] bg-[var(--zsb-surface)]">
              连对 <strong className="text-[var(--zsb-accent)]">{drillStats.streak}</strong>
            </span>
            <span className="px-2.5 py-1 border border-[var(--zsb-border)] rounded-[2px] bg-[var(--zsb-surface)]">
              已练 <strong>{drillStats.total}</strong> 题{drillAcc !== null ? ` · 正确率 ${drillAcc}%` : ""}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {TOPICS.map((t) => {
            const Icon = t.icon;
            const active = topic === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => switchTopic(t.id)}
                className={`p-3 text-left border rounded-[2px] transition cursor-pointer ${
                  active
                    ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)]"
                    : "bg-[var(--zsb-surface)]/75 border-[var(--zsb-border)] text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/60"
                }`}
              >
                <div className="flex items-center gap-1.5 font-editorial font-bold text-[13.5px]">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.label}</span>
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    active ? "opacity-80" : "text-[var(--zsb-text-muted)]"
                  }`}
                >
                  {t.subtitle}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 手机端两段切换：演示推导 / 出题闯关 */}
      <div className="lg:hidden inline-flex w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/80 p-1 text-[12.5px]">
        <button
          type="button"
          onClick={() => setMobilePane("demo")}
          className={`flex-1 py-2 rounded-[5px] font-medium transition ${
            mobilePane === "demo"
              ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
              : "text-[var(--zsb-text-secondary)]"
          }`}
        >
          分步推导演示
        </button>
        <button
          type="button"
          onClick={() => setMobilePane("drill")}
          className={`flex-1 py-2 rounded-[5px] font-medium transition ${
            mobilePane === "drill"
              ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
              : "text-[var(--zsb-text-secondary)]"
          }`}
        >
          出题闯关 ({drillStats.total})
        </button>
      </div>

      {/* 主工作区：左推导台 + 右闯关台 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* ==================== 左侧：交互分步推导器 ==================== */}
        <section className={`${mobilePane === "demo" ? "block" : "hidden lg:block"} lg:col-span-7 zsb-facet-panel p-5 space-y-4`}>
          <div className="flex items-center justify-between">
            <h2 className="font-editorial font-bold text-[16.5px] text-[var(--zsb-ink)]">
              实时演示与分步推导
            </h2>
            <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
              {TOPICS.find((t) => t.id === topic)?.label}
            </span>
          </div>

          {/* 1. 进制转换 */}
          {topic === "radix" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <label className="sm:col-span-5 space-y-1 text-[12px]">
                  <span className="text-[var(--zsb-text-secondary)]">待转换数值</span>
                  <input
                    type="text"
                    value={radixValue}
                    onChange={(e) => setRadixValue(e.target.value)}
                    placeholder="如 197 / 101101 / 2AF"
                    className="w-full zsb-input px-3 py-1.5 font-mono-index"
                  />
                </label>

                <label className="sm:col-span-3 space-y-1 text-[12px]">
                  <span className="text-[var(--zsb-text-secondary)]">源进制</span>
                  <select
                    value={fromBase}
                    onChange={(e) => setFromBase(Number(e.target.value) as RadixBase)}
                    className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                  >
                    {RADIX_BASES.map((b) => (
                      <option key={b} value={b}>
                        {b} 进制
                      </option>
                    ))}
                  </select>
                </label>

                <div className="sm:col-span-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setFromBase(toBase);
                      setToBase(fromBase);
                    }}
                    title="互换源进制与目标进制"
                    className="p-2 zsb-btn-soft"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <label className="sm:col-span-3 space-y-1 text-[12px]">
                  <span className="text-[var(--zsb-text-secondary)]">目标进制</span>
                  <select
                    value={toBase}
                    onChange={(e) => setToBase(Number(e.target.value) as RadixBase)}
                    className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                  >
                    {RADIX_BASES.map((b) => (
                      <option key={b} value={b}>
                        {b} 进制
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {radixResult.ok ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-[4px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)] flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-[var(--zsb-text-muted)]">换算结果</div>
                      <div className="font-mono-index text-[22px] font-bold text-[var(--zsb-accent)]">
                        {radixResult.data.resultDisplay}
                      </div>
                    </div>
                    <div className="text-[12px] font-mono-index text-[var(--zsb-text-secondary)]">
                      十进制桥梁值：{radixResult.data.decimal}₁₀
                    </div>
                  </div>
                  <ol className="space-y-1.5 text-[12.5px] text-[var(--zsb-ink-soft)] pl-1">
                    {radixResult.data.steps.map((s, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="font-mono-index text-[var(--zsb-accent)] shrink-0">
                          {idx + 1}.
                        </span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <div className="p-3 text-[12px] text-[var(--zsb-coral)] bg-[var(--zsb-coral-soft)] rounded-[4px]">
                  {radixResult.error}
                </div>
              )}
            </div>
          )}

          {/* 2. 8 位原反补码 */}
          {topic === "twos_complement" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={twosInput}
                  onChange={(e) => setTwosInput(e.target.value)}
                  placeholder="输入 -128 ~ 127 的整数"
                  className="w-40 zsb-input px-3 py-1.5 font-mono-index"
                  aria-label="8 位有符号整数"
                />
                {[-128, -45, -1, 0, 42, 127, 130].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTwosInput(String(preset))}
                    className="px-2 py-1 zsb-btn-soft text-[11px] font-mono-index"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              {twosResult.ok ? (
                <div className="space-y-3.5">
                  {twosResult.data.overflow ? (
                    <div className="p-3 rounded-[4px] border border-[var(--zsb-coral)]/50 bg-[var(--zsb-coral-soft)] text-[12.5px] text-[var(--zsb-coral)] font-semibold">
                      溢出警告：超出 8 位有符号补码范围 [-128, 127]
                    </div>
                  ) : (
                    <div className="space-y-2.5 p-3.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                      <BitRow label="原码（符号位 + 绝对值）" bits={twosResult.data.binarySignMag} />
                      <BitRow label="反码（负数按位取反）" bits={twosResult.data.ones} />
                      <BitRow label="补码（计算机最终存储）" bits={twosResult.data.twos} accent />
                    </div>
                  )}

                  <ol className="space-y-1.5 text-[12.5px] text-[var(--zsb-ink-soft)] pl-1">
                    {twosResult.data.steps.map((s, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="font-mono-index text-[var(--zsb-accent)] shrink-0">
                          {idx + 1}.
                        </span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <div className="p-3 text-[12px] text-[var(--zsb-coral)] bg-[var(--zsb-coral-soft)] rounded-[4px]">
                  {twosResult.error}
                </div>
              )}
            </div>
          )}

          {/* 3. CIDR 子网划分 */}
          {topic === "subnet" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={cidrInput}
                  onChange={(e) => setCidrInput(e.target.value)}
                  placeholder="如 192.168.10.37/26"
                  className="flex-1 min-w-[200px] zsb-input px-3 py-1.5 font-mono-index"
                  aria-label="CIDR 地址"
                />
                {["192.168.10.37/26", "172.16.25.130/25", "10.0.4.19/28", "192.168.5.1/24"].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCidrInput(p)}
                    className="px-2 py-1 zsb-btn-soft text-[11px] font-mono-index"
                  >
                    /{p.split("/")[1]}
                  </button>
                ))}
              </div>

              {subnetResult.ok ? (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                    {[
                      { k: "子网掩码", v: subnetResult.data.mask },
                      { k: "网络地址（网段）", v: subnetResult.data.network },
                      { k: "广播地址", v: subnetResult.data.broadcast },
                      {
                        k: "可用主机范围",
                        v: `${subnetResult.data.firstHost} ~ ${subnetResult.data.lastHost}`,
                      },
                      { k: "可用主机数", v: `${subnetResult.data.usableHosts} 台` },
                      { k: "主机位数 (32 - 前缀)", v: `${subnetResult.data.subnetBits} 位` },
                    ].map((row) => (
                      <div
                        key={row.k}
                        className="p-2.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]"
                      >
                        <div className="text-[11px] text-[var(--zsb-text-muted)]">{row.k}</div>
                        <div className="font-mono-index font-bold text-[13px] text-[var(--zsb-ink)] mt-0.5 break-all">
                          {row.v}
                        </div>
                      </div>
                    ))}
                  </div>

                  <ol className="space-y-1.5 text-[12.5px] text-[var(--zsb-ink-soft)] pl-1">
                    {subnetResult.data.steps.map((s, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="font-mono-index text-[var(--zsb-accent)] shrink-0">
                          {idx + 1}.
                        </span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <div className="p-3 text-[12px] text-[var(--zsb-coral)] bg-[var(--zsb-coral-soft)] rounded-[4px]">
                  {subnetResult.error}
                </div>
              )}
            </div>
          )}

          {/* 4. 布尔运算与真值表 */}
          {topic === "boolean" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <input
                  type="text"
                  value={boolExpr}
                  onChange={(e) => setBoolExpr(e.target.value)}
                  placeholder="支持 A/B/C/D, !/NOT, &/AND, ^/XOR, |/OR, ()"
                  className="w-full zsb-input px-3 py-1.5 font-mono-index"
                  aria-label="布尔逻辑表达式"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(["A", "B", "C", "D"] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setBoolVars((prev) => ({ ...prev, [v]: !prev[v] }))}
                        className={`px-2.5 py-1 text-[11.5px] font-mono-index border rounded-[2px] cursor-pointer ${
                          boolVars[v]
                            ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)] font-bold"
                            : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                        }`}
                      >
                        {v} = {boolVars[v] ? "1" : "0"}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {["(A & !B) | (B ^ C)", "!(A | B) & C", "(A ^ B) & (C | !D)"].map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => setBoolExpr(ex)}
                        className="px-2 py-1 zsb-btn-soft text-[10.5px] font-mono-index"
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {boolResult.ok ? (
                <div className="space-y-3.5">
                  <div className="p-3 rounded-[4px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)] flex items-center justify-between">
                    <span className="text-[12px] text-[var(--zsb-text-secondary)]">当前取值结果</span>
                    <span className="font-mono-index text-[18px] font-bold text-[var(--zsb-accent)]">
                      {boolResult.data.value ? "1 (True)" : "0 (False)"}
                    </span>
                  </div>

                  <ol className="space-y-1.5 text-[12.5px] text-[var(--zsb-ink-soft)] pl-1">
                    {boolResult.data.steps.map((s, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="font-mono-index text-[var(--zsb-accent)] shrink-0">
                          {idx + 1}.
                        </span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ol>

                  {boolResult.data.truthTable.length > 0 && (
                    <div className="overflow-x-auto border border-[var(--zsb-border)] rounded-[4px]">
                      <table className="w-full text-center font-mono-index text-[11.5px]">
                        <thead className="bg-[var(--zsb-clay)]/65 text-[var(--zsb-ink)]">
                          <tr>
                            {Object.keys(boolResult.data.truthTable[0].vars).map((k) => (
                              <th key={k} className="py-1.5 px-2 border-b border-[var(--zsb-border)]">
                                {k}
                              </th>
                            ))}
                            <th className="py-1.5 px-2 border-b border-[var(--zsb-border)] text-[var(--zsb-accent)]">
                              结果
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {boolResult.data.truthTable.map((row, idx) => {
                            const keys = Object.keys(row.vars);
                            const isActive = keys.every((k) => row.vars[k] === boolVars[k]);
                            return (
                              <tr
                                key={idx}
                                className={
                                  isActive
                                    ? "bg-[var(--zsb-accent-soft)] font-bold text-[var(--zsb-ink)]"
                                    : "border-t border-[var(--zsb-border)]/60 text-[var(--zsb-text-secondary)]"
                                }
                              >
                                {keys.map((k) => (
                                  <td key={k} className="py-1 px-2">
                                    {row.vars[k] ? "1" : "0"}
                                  </td>
                                ))}
                                <td className="py-1 px-2 font-bold text-[var(--zsb-accent)]">
                                  {row.result ? "1" : "0"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3 text-[12px] text-[var(--zsb-coral)] bg-[var(--zsb-coral-soft)] rounded-[4px]">
                  {boolResult.error}
                </div>
              )}
            </div>
          )}
        </section>

        {/* ==================== 右侧：实时随机出题与判分 ==================== */}
        <section className={`${mobilePane === "drill" ? "block" : "hidden lg:block"} lg:col-span-5 zsb-facet-panel p-5 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-editorial font-bold text-[16.5px] text-[var(--zsb-ink)] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--zsb-accent)]" />
              实时出题闯关
            </h2>
            <button
              type="button"
              onClick={nextQuestion}
              className="px-2.5 py-1 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> 换一题
            </button>
          </div>

          <div className="p-4 rounded-[4px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)] space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
              <span>{question.title}</span>
              <span>{question.id}</span>
            </div>
            <p className="text-[14px] font-medium text-[var(--zsb-ink)] leading-relaxed">
              {question.prompt}
            </p>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={answerInput}
              onChange={(e) => setAnswerInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitDrillAnswer();
              }}
              placeholder={question.inputPlaceholder}
              className="flex-1 zsb-input px-3 py-2 font-mono-index text-[13px]"
            />
            <button
              type="button"
              onClick={submitDrillAnswer}
              className="px-4 py-2 zsb-btn-ink text-[12.5px] inline-flex items-center gap-1.5 shrink-0"
            >
              <Send className="w-3.5 h-3.5" /> 判分
            </button>
          </div>

          {/* 触屏快捷点击键盘（进制/补码/子网/布尔免切输入法） */}
          <div className="flex flex-wrap gap-1.5">
            {(topic === "boolean"
              ? ["0", "1", "TRUE", "FALSE"]
              : topic === "subnet"
              ? ["0", "1", "2", "5", "8", "9", ".", "/"]
              : ["0", "1", "A", "B", "C", "D", "E", "F", "-"]
            ).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() =>
                  setAnswerInput((prev) =>
                    topic === "boolean" ? key : `${prev}${key}`
                  )
                }
                className="min-w-[34px] px-2.5 py-1.5 rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[12px] font-mono-index font-semibold text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]"
              >
                {key}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAnswerInput((prev) => prev.slice(0, -1))}
              className="px-2.5 py-1.5 rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[12px] text-[var(--zsb-text-secondary)]"
            >
              退格
            </button>
          </div>

          {gradeResult && (
            <div
              className={`p-4 rounded-[4px] border space-y-3 ${
                gradeResult.correct
                  ? "border-[var(--zsb-sage)]/55 bg-[var(--zsb-sage)]/10"
                  : "border-[var(--zsb-coral)]/55 bg-[var(--zsb-coral-soft)]"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2 min-w-0">
                  {gradeResult.correct ? (
                    <CheckCircle2 className="w-4 h-4 text-[var(--zsb-sage)] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[var(--zsb-coral)] shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 text-[12.5px] min-w-0">
                    <div className="font-semibold text-[var(--zsb-ink)]">{gradeResult.feedback}</div>
                    <div className="font-mono-index text-[12px] text-[var(--zsb-text-secondary)] space-y-0.5">
                      <div className="flex flex-wrap items-center gap-0.5">
                        <span className="mr-1">你的作答：</span>
                        {(gradeResult.normalizedUser || "（空）").split("").map((ch, i) => {
                          const expCh = gradeResult.expectedDisplay[i];
                          const mismatch = !gradeResult.correct && expCh !== undefined && ch.toUpperCase() !== expCh.toUpperCase();
                          return (
                            <span
                              key={`u-${i}`}
                              className={
                                mismatch
                                  ? "px-0.5 text-[var(--zsb-danger)] font-bold zsb-ink-underline zsb-ink-underline-active"
                                  : "text-[var(--zsb-ink)]"
                              }
                            >
                              {ch}
                            </span>
                          );
                        })}
                      </div>
                      <div>
                        标准答案：<strong className="text-[var(--zsb-ink)]">{gradeResult.expectedDisplay}</strong>
                      </div>
                    </div>
                  </div>
                </div>
                {gradeResult.correct && (
                  <SealStamp
                    text="正"
                    tone="sage"
                    size={40}
                    play
                    onImpact={() => triggerHaptic("success")}
                    className="shrink-0"
                  />
                )}
              </div>

              <div className="pt-2 border-t border-[var(--zsb-border)] space-y-1">
                <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">标准推导步骤</div>
                <ol className="space-y-1 text-[12px] text-[var(--zsb-ink-soft)]">
                  {gradeResult.steps.map((s, idx) => (
                    <li key={idx} className="flex gap-1.5">
                      <span className="font-mono-index text-[var(--zsb-accent)] shrink-0">
                        {idx + 1}.
                      </span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="pt-2 border-t border-[var(--zsb-border)] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={saveCardMutation.isPending}
                  onClick={() => saveCardMutation.mutate()}
                  className="px-3 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1.5"
                >
                  <Brain className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
                  存为 FSRS 背卡
                </button>
                {cardToast && <span className="text-[11.5px] text-[var(--zsb-accent)]">{cardToast}</span>}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
