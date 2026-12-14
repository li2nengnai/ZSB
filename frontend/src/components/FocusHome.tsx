import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Brain, BookOpen, Check, ChevronRight, ClipboardCheck, Flame, Grid2X2, Lightbulb, Pause, Play, RefreshCw } from "lucide-react";
import { api } from "@/api/endpoints";
import type { ExamProfile, SubjectSummary } from "@/api/types";
import type { SubjectCode } from "@/lib/subjectPedagogy";
import { useSpatialStore } from "@/stores/spatial";
import { useStudyFlow } from "@/stores/studyFlow";
import { useThemeStore } from "@/stores/theme";
import { FocusChart } from "./FocusChart";
import "./focusHome.css";

interface Prompt {
  uid: string;
  title: string;
  cue: string;
  hint: string;
}

// Short warm-ups written for the home screen. They are not past-paper
// questions and never submit an attempt, a mastery event or an FSRS grade.
const prompts: Record<SubjectCode, Prompt[]> = {
  math1: [
    { uid: "node-math1-ch1-s1", title: "函数的定义域",
      cue: "√(x − 1) / (x − 2) 中，哪些 x 能取？",
      hint: "根号内要非负，分母不能为零。取交集：x ≥ 1 且 x ≠ 2。" },
    { uid: "node-math1-ch1-s2", title: "两个重要极限",
      cue: "当 x 趋近于 0，sin(3x) / x 趋近于几？",
      hint: "把分母也配成 3x，再乘 3。按弧度制，sin(3x) / (3x) 趋近于 1，答案是 3。" },
  ],
  it_intro: [
    { uid: "node-it-ch2-s1", title: "缓存与内存",
      cue: "处理器读数据时，为什么通常先查缓存？",
      hint: "缓存离处理器更近，访问更快。命中时就能省去等待主存的时间。" },
    { uid: "node-it-ch1-s1", title: "二进制转换",
      cue: "把二进制 10110 写成十进制，结果是多少？",
      hint: "从右往左按位权相加：16 + 4 + 2 = 22。零所在的位不计入。" },
  ],
  politics: [
    { uid: "node-politics-ch1-s1", title: "物质与运动",
      cue: "物质的唯一特性和根本属性，分别是什么？",
      hint: "唯一特性是客观实在性，根本属性是运动。先分清题目问的是哪一个。" },
    { uid: "node-politics-ch1-s3", title: "实践与认识",
      cue: "检验认识真理性的唯一标准是什么？",
      hint: "实践。认识是否符合客观实际，要把认识放到实践中检验。" },
  ],
  english: [
    { uid: "node-english-ch1-s1", title: "动词短语辨析",
      cue: "The plane took ___ at six. 应填 off 还是 up？",
      hint: "填 off。take off 在这里指飞机起飞；take up 可以表示开始从事或占用。" },
    { uid: "node-english-ch1-s2", title: "词性与构词",
      cue: "从 decide 变到 decision，词性发生了什么变化？",
      hint: "decide 是动词，decision 是名词。记一个短语：make a decision，作出决定。" },
  ],
};
const order: SubjectCode[] = ["math1", "it_intro", "politics", "english"];
const STORE = "zsb.home.warmup.v1";
function readChoice(): [SubjectCode, number] {
  try {
    const [id, n] = (sessionStorage.getItem(STORE) ?? "").split(":");
    const code = order.find(k => k === id);
    if (code && prompts[code][Number(n)]) return [code, Number(n)];
  } catch { /* No storage is required. */ }
  return ["math1", 0];
}
type Props = {
  subjects: SubjectSummary[];
  profile?: ExamProfile;
  days: number | null;
  paused: boolean;
  onDirectory: () => void;
  onBriefing: () => void;
  resume: () => void;
  flowEnabled: boolean;
};
export function FocusHome({ subjects, profile, days, paused, onDirectory, onBriefing, resume, flowEnabled }: Props) {
  const navigate = useNavigate();
  const touch = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const [[wanted, index], setChoice] = useState(readChoice);
  const [reveal, setReveal] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const flow = useStudyFlow(s => s.flow);
  const hidden = useSpatialStore(s => s.universeConfig.hiddenNodeIds);
  const rotate = useSpatialStore(s => s.autoRotate);
  const toggleRotate = useSpatialStore(s => s.toggleAutoRotate);
  const still = useThemeStore(s => s.starMapStyle === "still");
  const enabled = useMemo(() => new Set(order.filter(id =>
    !hidden.includes(id) && subjects.some(s => s.code === id)
      && (!profile?.subject_configs_json?.length || profile.subject_configs_json.some(c => c.subject_code === id))
  )), [hidden, profile, subjects]);
  const selected = enabled.has(wanted) ? wanted : order.find(k => enabled.has(k)) ?? wanted;
  const chosen = enabled.has(selected) ? subjects.find(s => s.code === selected) : undefined;
  const steps = prompts[selected];
  const step = selected === wanted ? index : 0;
  const question = steps[step] ?? steps[0];
  const subjectId = chosen?.id ?? 0;
  const { data: graph } = useQuery({
    queryKey: ["knowledge-graph", subjectId],
    queryFn: () => api.getKnowledgeGraph(subjectId),
    enabled: subjectId > 0,
    staleTime: 60_000,
    retry: false,
  });
  const node = graph?.subject_id === subjectId
    ? graph.nodes.find(n => n.uid === question.uid && n.subject_id === subjectId) : undefined;
  const select = (kind: SubjectCode, next = 0) => {
    setChoice([kind, next]); setReveal(false); setBrowsing(true);
    try { sessionStorage.setItem(STORE, kind + ":" + next); } catch { /* tab only */ }
  };
  const sum = profile?.subject_configs_json?.reduce((n, c) => n + c.full_score, 0) ?? 0;
  const score = Number.isFinite(sum) && sum > 0 ? sum : null;
  const running = flowEnabled && flow.status === "running" ? flow : undefined;
  const current = running?.steps[running.index];
  const resumeFirst = Boolean(current && !browsing);
  const go = () => {
    if (resumeFirst) { resume(); return; }
    if (!chosen) { onDirectory(); return; }
    const search = new URLSearchParams({ subject: String(chosen.id), mode: "roadmap" });
    if (node) search.set("nodeUid", node.uid);
    navigate("/knowledge?" + search.toString());
  };
  const secondary = () => {
    if (resumeFirst) {setBrowsing(true); return;}
    if (!chosen) {onBriefing(); return;}
    setReveal(v => !v);
  };
  return (
    <section className="near-home" aria-label="近景学习台"
      onPointerDownCapture={e => { touch.current = { x: e.clientX, y: e.clientY, dragged: false }; }}
      onPointerMoveCapture={e => {
        const p = touch.current;
        if (p && Math.hypot(p.x - e.clientX, p.y - e.clientY) > 9) p.dragged = true;
      }}
      onPointerCancelCapture={() => { touch.current = null; }}
      onClickCapture={e => {
        const p = touch.current;
        touch.current = null;
        if (e.detail && (!p || p.dragged || Math.hypot(p.x - e.clientX, p.y - e.clientY) > 9)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}>
      <FocusChart selected={selected} enabled={enabled} score={score} onBriefing={onBriefing}
        onSubject={id => select(id, id === selected ? step : 0)} paused={paused} />
      <div className="near-lesson" data-focus-subject={selected}>
        <div className="near-kicker">
          <div className="near-topic">
            <span className="near-sigil" aria-hidden="true" />
            {resumeFirst ? "今日连学" : chosen ? chosen.name : "学习星图"}
            <span className="near-divider" />
            {resumeFirst && running ? "第 " + (running.index + 1) + " / " + running.steps.length + " 步" : "考点热身"}
          </div>
          {current && browsing
            ? <button type="button" onClick={resume} className="near-change">继续连学 <ChevronRight size={14}/></button>
            : !resumeFirst && chosen && <button type="button" onClick={() => select(selected, (step + 1) % steps.length)}
              className="near-change"><RefreshCw size={13} /> 换一道</button>}
        </div>
        <div className="near-copy" key={(resumeFirst ? "resume" : question.uid) + (reveal ? "a" : "q")} aria-live="polite">
          <h1>{resumeFirst ? current?.title : chosen ? question.title : "选择学习内容"}</h1>
          <p>{resumeFirst && current ? "已完成 " + current.done + " / " + current.target + "，从上次停下的地方继续。"
            : !chosen ? "从功能列表或全景星图进入课程。" : reveal ? question.hint : question.cue}</p>
        </div>
        <div className="near-actions">
          <button className="near-go" type="button" onClick={go}>
            {resumeFirst ? "继续连学" : !chosen ? "功能列表" : node ? "进入研习台" : "查看本科考纲"}
            <ArrowRight size={18} strokeWidth={1.6} />
          </button>
          <button className="near-peek" type="button" onClick={secondary} aria-pressed={!resumeFirst && chosen ? reveal : undefined}>
            {resumeFirst ? <BookOpen size={16}/> : reveal ? <Check size={16}/> : <Lightbulb size={16}/>}
            {resumeFirst ? "考点热身" : !chosen ? "考试简报" : reveal ? "回到问题" : "看提示"}
          </button>
        </div>
        <div className="near-note">
          <button type="button" onClick={onBriefing}>
            {days !== null && days >= 0 ? "距考试 " + days + " 天" : "今日简报"} <ChevronRight size={14}/>
          </button>
          <span>点选四科，切换考点</span>
        </div>
      </div>
      <nav className="near-nav" aria-label="近景快捷功能">
        <button type="button" onClick={() => navigate("/practice")}><BookOpen/> 刷题</button>
        <button type="button" onClick={() => navigate("/mock-exam")}><ClipboardCheck/> 模考</button>
        <button type="button" onClick={() => navigate("/wrong-book")}><Flame/> 错题</button>
        <button type="button" onClick={() => navigate("/flashcards")}><Brain/> 背卡</button>
        <button type="button" onClick={onDirectory}><Grid2X2/> 全部功能</button>
      </nav>
      {!still && <button className="near-motion" type="button" onClick={toggleRotate}
        aria-label={rotate ? "暂停星图动效" : "继续星图动效"} title={rotate ? "暂停星图动效" : "继续星图动效"}>
        {rotate ? <Pause size={14}/> : <Play size={14}/>}
      </button>}
    </section>
  );
}
