/**
 * 书斋手稿真实拟物构件库（100% 离线轻矢量）：
 * - InkVerdictStamp：朱砂/松绿评卷印章
 */

export function InkVerdictStamp({
  label,
  sublabel,
  tone,
}: {
  label: string;
  sublabel?: string;
  tone: "correct" | "wrong" | "partial" | "pending";
}) {
  const palette =
    tone === "correct"
      ? { border: "#226655", text: "#1F6251", bg: "rgba(34,102,85,0.07)" }
      : tone === "wrong"
      ? { border: "#B84234", text: "#B53B2E", bg: "rgba(184,66,52,0.08)" }
      : tone === "partial"
      ? { border: "#B56820", text: "#A45B18", bg: "rgba(181,104,32,0.08)" }
      : { border: "#665292", text: "#604D8A", bg: "rgba(102,82,146,0.08)" };

  return (
    <div
      className="inline-flex flex-col items-center justify-center px-3 py-1.5 rounded-[4px] -rotate-10 select-none"
      style={{
        border: `2px solid ${palette.border}`,
        boxShadow: `inset 0 0 0 1.5px ${palette.border}55`,
        color: palette.text,
        backgroundColor: palette.bg,
      }}
    >
      <span className="font-editorial text-[15px] font-black tracking-[0.18em] leading-none">
        {label}
      </span>
      {sublabel && (
        <span className="font-mono-index text-[9.5px] font-bold mt-0.5 opacity-85 tracking-wider">
          {sublabel}
        </span>
      )}
    </div>
  );
}
