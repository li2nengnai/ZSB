import { useEffect, useRef, useState } from "react";
import { Eraser, PenTool, Trash2 } from "lucide-react";

const COLORS = [
  { hex: "#1D2A28", label: "深松墨" },
  { hex: "#2A836E", label: "青岚翠" },
  { hex: "#C28238", label: "曦杏金" },
  { hex: "#C95A4B", label: "朱砂红" },
];

export function ScratchpadCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [color, setColor] = useState("#1D2A28");
  const [eraser, setEraser] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(280, Math.floor(rect.width * dpr));
    canvas.height = Math.max(220, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }
  }, []);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const { x, y } = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getPoint(e);
    if (eraser) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.lineWidth = 16;
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
    }
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const onUp = () => {
    drawingRef.current = false;
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              title={c.label}
              onClick={() => {
                setEraser(false);
                setColor(c.hex);
              }}
              className={`w-5 h-5 rounded-full border-2 transition ${
                !eraser && color === c.hex ? "scale-115 border-[var(--zsb-success)] ring-2 ring-[var(--zsb-success)]/30" : "border-white dark:border-[var(--zsb-surface)]"
              }`}
              style={{ backgroundColor: c.hex }}
            />
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setEraser((v) => !v)}
            className={`p-1.5 rounded-full text-xs transition ${
              eraser
                ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]"
                : "zsb-clay-pill"
            }`}
            title={eraser ? "切换画笔" : "橡皮擦"}
          >
            {eraser ? <PenTool className="w-3.5 h-3.5" /> : <Eraser className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={clear}
            className="p-1.5 rounded-full zsb-clay-pill hover:text-[var(--zsb-danger)] transition"
            title="清空草稿"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="rounded-[6px] border border-[rgba(22,22,24,0.11)] dark:border-white/[0.09] zsb-paper-grid overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          className="w-full h-[220px] touch-none block cursor-crosshair"
        />
      </div>
      <div className="text-[10.5px] text-[var(--zsb-text-muted)] text-center">
        高数推导 / 进制计算随手草稿板（支持鼠标与触控笔）
      </div>
    </div>
  );
}
