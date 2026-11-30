import { Link } from "react-router-dom";
import { ArrowRight, Sparkles } from "lucide-react";

export type StudyStage =
  | "plan"
  | "practice"
  | "mock-exam"
  | "knowledge"
  | "flashcards"
  | "wrong-book"
  | "it-lab"
  | "policy"
  | "ai-tools"
  | "import-export";

interface StudyFlowBarProps {
  current: StudyStage;
  subjectId?: number | null;
  subjectName?: string | null;
  hint?: string;
}

const STAGE_META: Record<
  StudyStage,
  { title: string; dot: string; nextLinks: Array<{ to: string; label: string; carrySubject?: boolean }> }
> = {
  plan: {
    title: "每日计划 · 专注与冲刺中枢",
    dot: "#A63A2D",
    nextLinks: [
      { to: "/practice", label: "考场刷题" },
      { to: "/flashcards", label: "FSRS 背卡" },
      { to: "/wrong-book", label: "错题攻克" },
    ],
  },
  practice: {
    title: "考场晶面测绘台",
    dot: "#226655",
    nextLinks: [
      { to: "/wrong-book", label: "错题剖解", carrySubject: true },
      { to: "/knowledge", label: "3D 图谱", carrySubject: true },
      { to: "/flashcards", label: "3D 背卡", carrySubject: true },
    ],
  },
  "mock-exam": {
    title: "500分全真模考舱",
    dot: "#B84933",
    nextLinks: [
      { to: "/wrong-book", label: "模考错题" },
      { to: "/practice", label: "专项强化" },
    ],
  },
  knowledge: {
    title: "3D 知识图谱晶簇",
    dot: "#2B6E8A",
    nextLinks: [
      { to: "/practice", label: "同科刷题", carrySubject: true },
      { to: "/flashcards", label: "同科背卡", carrySubject: true },
      { to: "/wrong-book", label: "同科错题", carrySubject: true },
    ],
  },
  flashcards: {
    title: "FSRS 3D 记忆晶卡",
    dot: "#665292",
    nextLinks: [
      { to: "/practice", label: "以练验背", carrySubject: true },
      { to: "/knowledge", label: "图谱溯源", carrySubject: true },
      { to: "/wrong-book", label: "错题攻克", carrySubject: true },
    ],
  },
  "wrong-book": {
    title: "错题晶簇剖解台",
    dot: "#C93B57",
    nextLinks: [
      { to: "/flashcards", label: "转入背卡", carrySubject: true },
      { to: "/knowledge", label: "3D 定位", carrySubject: true },
      { to: "/plan?tab=sprint", label: "30天冲刺" },
    ],
  },
  "it-lab": {
    title: "信息技术交互演练器",
    dot: "#3A6B7C",
    nextLinks: [
      { to: "/practice", label: "考场刷题" },
      { to: "/plan", label: "今日计划" },
      { to: "/wrong-book", label: "错题攻克" },
    ],
  },
  policy: {
    title: "河北专升本政策与志愿参考",
    dot: "#8F5A2B",
    nextLinks: [
      { to: "/mock-exam", label: "500分模考" },
      { to: "/plan", label: "每日计划" },
      { to: "/practice", label: "专项提分" },
    ],
  },
  "ai-tools": {
    title: "AI 光学信号路由工坊",
    dot: "#C27A1E",
    nextLinks: [
      { to: "/practice", label: "验收新题" },
      { to: "/flashcards", label: "验收新卡" },
      { to: "/import-export", label: "晶体胶囊导入" },
    ],
  },
  "import-export": {
    title: "晶体胶囊封装舱",
    dot: "#46736A",
    nextLinks: [
      { to: "/practice", label: "立刻刷题" },
      { to: "/knowledge", label: "3D 图谱" },
      { to: "/ai-tools", label: "AI 录题工坊" },
    ],
  },
};

/**
 * 极简空间上下文遥测条（顶部已有全局返回 3D 星图与模块快切，这里只显示当前空间节点、学科镜头与一步闭环跳转）
 */
export function StudyFlowBar({ current, subjectId, subjectName, hint }: StudyFlowBarProps) {
  const qs = subjectId && subjectId > 0 ? `?subject=${subjectId}` : "";
  const meta = STAGE_META[current];

  return (
    <div className="zsb-facet-panel px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--zsb-ink)]">
          <span
            className="w-2 h-2 rounded-[1px]"
            style={{ backgroundColor: meta.dot }}
          />
          <span className="font-editorial font-semibold">{meta.title}</span>
        </span>

        {subjectName && (
          <span className="font-mono-index text-[10.5px] px-2 py-0.5 rounded-[4px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-medium">
            学科镜头 · {subjectName}
          </span>
        )}

        {hint && (
          <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-[var(--zsb-text-muted)]">
            <Sparkles className="w-3 h-3 opacity-70" />
            {hint}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)] hidden sm:inline">关联跃迁</span>
        {meta.nextLinks.map((lnk) => (
          <Link
            key={lnk.to + lnk.label}
            to={lnk.carrySubject && qs ? `${lnk.to}${qs}` : lnk.to}
            className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-0 px-2.5 sm:px-2 py-1.5 sm:py-0.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/55 transition text-[11.5px] sm:text-[11px]"
          >
            {lnk.label}
            <ArrowRight className="w-2.5 h-2.5 opacity-65" />
          </Link>
        ))}
      </div>
    </div>
  );
}
