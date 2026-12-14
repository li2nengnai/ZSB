import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { createCloudTide } from "@/lib/cloudTide";
import { makeFocusRelief } from "@/lib/focusRelief";
import { engraveFocus, focusPalette, type FocusKind } from "@/lib/focusInstruments";
import type { SubjectCode } from "@/lib/subjectPedagogy";
import { useThemeStore } from "@/stores/theme";
import { useSpatialStore } from "@/stores/spatial";

type Station = SubjectCode | "core";
type StationPoint = { id: Station; x: number; y: number; unit: number; angle: number };
const ordered: Station[] = ["core", "math1", "it_intro", "politics", "english"];
const kinds: Record<Station, FocusKind> = {
  core: "core", math1: "octa", it_intro: "icosa", politics: "obelisk", english: "dodeca",
};
const short: Record<Station, string> = {
  core: "考试简报", math1: "高数一", it_intro: "信息技术", politics: "政治", english: "英语",
};

function layout(w: number, h: number) {
  const wide = w >= 960;
  const x = wide ? w * .683 : w / 2, y = h * (wide ? .48 : .464);
  const rx = Math.min(w * (wide ? .237 : .40), h * (wide ? .505 : .643));
  const ry = Math.min(h * (wide ? .313 : .31), rx * (wide ? .81 : 1.15));
  const core = Math.min(106, rx * (wide ? .306 : .292), ry * .476);
  const u = Math.min(wide ? 57 : 46, rx * (wide ? .18 : .224), ry * .282);
  // A low, slightly oblique orbit. Coordinates for glyphs, hit zones, text
  // and the dotted paths come from this single layout, never a camera guess.
  const angles = [0, -2.40, -.795, 2.47, .674];
  const points = ordered.map((id, i): StationPoint => {
    const a = angles[i];
    const xy = i ? [x + rx * Math.cos(a), y + ry * Math.sin(a)] : [x, y];
    return { id, x: Math.round(xy[0]), y: Math.round(xy[1]), unit: i ? u * (id === "english" ? 1.04 : 1) : core, angle: a };
  });
  return { w, h, x, y, rx, ry, points };
}
type Chart = ReturnType<typeof layout>;

interface Controls {
  chart: Chart;
  dark: boolean;
  selected: SubjectCode;
  quiet: boolean;
  paused: boolean;
  enabled: ReadonlySet<SubjectCode>;
}

function fallback(ctx: CanvasRenderingContext2D, data: Controls, dpr: number) {
  const { chart, dark, enabled } = data;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, chart.w, chart.h);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (const station of chart.points) {
    const { id, unit } = station;
    if (id !== "core" && !enabled.has(id)) continue;
    const colors = focusPalette(kinds[id], dark).map(v => "#" + v.toString(16).padStart(6, "0"));
    engraveFocus(kinds[id], ([x, y, z], c, size, hue = 0, opacity = 1, angle = 0, motion = 0) => {
      if (motion === 2 && z <= .01) return;
      if (motion === 3) y = -.30 * x + z * .25;
      if ((motion === 2 || motion === 3) && Math.hypot(x / .68, y / .40) < 1) return;
      if (motion === 6 && Math.abs(x) < .41) return;
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(station.x + x * unit, station.y - y * unit);
      ctx.rotate(-angle);
      ctx.fillStyle = colors[hue];
      ctx.font = "bold " + (size * unit * .91) + 'px Consolas, "Courier New", monospace';
      ctx.fillText(c, 0, 0);
      ctx.restore();
    });
  }
}

/** Five batches with a shared atlas. React only owns focus and layout;
 * the clock never moves a hit target. Stop submission on hidden/still. */
function mountScene(host: HTMLElement, read: () => Controls) {
  const canvas = document.createElement("canvas");
  host.appendChild(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, .1, 8000);
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
  const renderer = gl ? new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true }) : null;
  const flat = gl ? null : canvas.getContext("2d");
  const models = ordered.map(id => {
    const root = new THREE.Group();
    scene.add(root);
    const print = renderer ? makeFocusRelief(kinds[id], root) : null;
    return { root, print, accent: 0 };
  });
  host.dataset.renderer = renderer ? "webgl" : "flat";
  const tide = createCloudTide(host, canvas, true);
  const tmp = new THREE.Vector3();
  let width = 0, height = 0, dpr = 0, darkMode: boolean | undefined;
  let raf = 0, prev = 0, elapsed = 0, lost = false;
  function tick(now: number, force = false) {
    raf = 0;
    const data = read();
    const { chart: { w, h, points }, dark, selected, quiet, paused, enabled } = data;
    if (document.hidden || paused || w < 1 || h < 1 || lost) return;
    const still = quiet || media.matches || !renderer;
    if (!still) raf = requestAnimationFrame(tick);
    if (!force && now - prev < 1000 / (w < 700 ? 30 : 45) - .8) return;
    const dt = prev ? Math.min(.075, (now - prev) / 1000) : 0;
    prev = now;
    if (!still) elapsed += dt;
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(3900000 / (w * h)));
    if (w !== width || h !== height || dpr !== ratio) {
      width = w; height = h; dpr = ratio;
      camera.aspect = w / h;
      camera.position.z = h / (2 * Math.tan(Math.PI / 10));
      camera.updateProjectionMatrix();
      if (renderer) {
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h, false);
      } else {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    }
    if (darkMode !== dark) {
      models.forEach(m => m.print?.theme(dark));
      darkMode = dark;
    }
    tide.draw(w, h, dark, camera, [], [], null, tmp, elapsed, still, false);
    if (flat) fallback(flat, data, dpr);
    if (!renderer) return;
    models.forEach(({ root, print }, i) => {
      const { id, x, y, unit } = points[i];
      root.visible = id === "core" || enabled.has(id);
      const target = id === selected ? 1 : 0;
      const model = models[i];
      model.accent += (target - model.accent) * (still || !dt ? 1 : 1 - Math.exp(-dt * 9));
      const sway = still ? 0 : Math.sin(elapsed * .54 + i * 1.66);
      root.position.set(x - w / 2, h / 2 - y + (i ? 1.6 * sway : 0), 0);
      root.scale.setScalar(unit * (1 + .06 * model.accent));
      print?.state(elapsed, i === 0 ? 1 : .893 + .107 * model.accent);
    });
    renderer.render(scene, camera);
  }
  function update() {
    if (raf) cancelAnimationFrame(raf);
    tick(performance.now(), true);
  }
  function contextLost(e: Event) { e.preventDefault(); lost = true; update(); }
  function contextReady() { lost = false; update(); }
  media.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextReady);
  update();
  return { update, dispose() {
    if (raf) cancelAnimationFrame(raf);
    media.removeEventListener("change", update);
    document.removeEventListener("visibilitychange", update);
    canvas.removeEventListener("webglcontextlost", contextLost);
    canvas.removeEventListener("webglcontextrestored", contextReady);
    tide.dispose();
    models.forEach(m => m.print?.dispose());
    renderer?.dispose();
    canvas.remove();
  } };
}

function Graticule({ chart, selected, enabled }: Pick<Controls, "chart" | "selected" | "enabled">) {
  const { x, y, rx, ry, w, h, points } = chart;
  const core = points[0].unit;
  const mask = "arc-" + useId().replace(/[^a-z0-9]/gi, "");
  return (
    <svg viewBox={"0 0 " + w + " " + h} className="near-lines" aria-hidden="true" fill="none">
      <defs><mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
        <rect width={w} height={h} fill="white" />
        {points.slice(1).map(p => <circle key={p.id} cx={p.x} cy={p.y}
          r={p.unit * (p.id === "english" ? 1.47 : 1.36)} fill="black" />)}
      </mask></defs>
      <g mask={"url(#" + mask + ")"}>
        <ellipse cx={x} cy={y} rx={rx} ry={ry} strokeDasharray="1 5" />
        <ellipse cx={x} cy={y} rx={rx * .993} ry={ry * .987} opacity=".38" />
      </g>
      {Array.from({ length: 64 }, (_, i) => {
        const a = Math.PI * i / 32, dx = Math.cos(a), dy = Math.sin(a);
        const tx = x + rx * dx, ty = y + ry * dy;
        const r = i % 16 === 0 ? 7 : i % 4 === 0 ? 4 : 1.7;
        if (points.some((p, j) => j && Math.hypot(p.x - tx, p.y - ty) < p.unit * 1.52)) return null;
        return <path key={i} d={"M " + tx + " " + ty + " l " + r * dx + " " + r * dy} opacity={i % 4 ? .52 : .96} />;
      })}
      {points.slice(1).map(p => {
        if (p.id === "core" || !enabled.has(p.id)) return null;
        const distance = Math.hypot(p.x - x, p.y - y);
        const dx = (p.x - x) / distance, dy = (p.y - y) / distance;
        const current = p.id === selected;
        const r1 = core * 1.72, r2 = distance - p.unit * 1.52;
        if (r2 < r1) return null;
        return <g key={p.id} className={current ? "near-link-active" : ""} opacity={current ? 1 : .58}>
          <path d={"M " + (x + r1 * dx) + " " + (y + r1 * dy) + " L " + (x + r2 * dx) + " " + (y + r2 * dy)}
            strokeDasharray={current ? "3 4" : "1 5"} />
          <circle cx={x + r1 * dx} cy={y + r1 * dy} r={current ? 2.6 : 1.8} />
        </g>;
      })}
    </svg>
  );
}

interface ChartProps {
  selected: SubjectCode;
  enabled: ReadonlySet<SubjectCode>;
  score: number | null;
  onSubject: (id: SubjectCode) => void;
  onBriefing: () => void;
  paused: boolean;
}
export function FocusChart({ selected, enabled, score, onSubject, onBriefing, paused }: ChartProps) {
  const [size, setSize] = useState([0, 0]);
  const chart = useMemo(() => layout(size[0], size[1]), [size]);
  const dark = useThemeStore(s => s.mode === "dark");
  const fixed = useThemeStore(s => s.starMapStyle === "still");
  const rotate = useSpatialStore(s => s.autoRotate);
  const host = useRef<HTMLDivElement>(null);
  const current = useRef<Controls>({ chart, dark, quiet: fixed || !rotate, selected, enabled, paused });
  const engine = useRef<ReturnType<typeof mountScene> | null>(null);
  const down = useRef<{x: number; y: number} | null>(null);
  useLayoutEffect(() => {
    const el = host.current!;
    const update = () => setSize(last => last[0] === el.clientWidth && last[1] === el.clientHeight
      ? last : [el.clientWidth, el.clientHeight]);
    const observer = new ResizeObserver(update);
    observer.observe(el); update();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const surface = mountScene(host.current!, () => current.current);
    engine.current = surface;
    return () => { surface.dispose(); engine.current = null; };
  }, []);
  useLayoutEffect(() => {
    current.current = { chart, dark, quiet: fixed || !rotate, selected, enabled, paused };
    engine.current?.update();
  }, [chart, dark, fixed, rotate, selected, enabled, paused]);

  return <div className="near-chart" role="group" aria-label="四科学习星图">
    <div ref={host} className="near-sky" aria-hidden="true" />
    {chart.w > 0 && <>
      <Graticule chart={chart} selected={selected} enabled={enabled} />
      {chart.points.map(({ id, x, y, unit }) => {
        const core = id === "core";
        if (!core && !enabled.has(id)) return null;
        const halfWidth = core ? unit * 1.34 : Math.max(38, unit * 1.25);
        const halfHeight = core ? unit * 1.34 : Math.max(24, unit * 1.13);
        const labelSpace = core ? 0 : 30;
        return <button type="button" key={id}
          data-station={id}
          className={"near-station" + (core ? " near-core" : "")}
          title={core && score ? "考试满分 " + score + " 分 · 打开考试简报" : undefined}
          aria-label={core ? (score ? "考试满分 " + score + " 分，打开考试简报" : "打开考试简报") : "选择" + short[id] + "考点"}
          aria-pressed={core ? undefined : selected === id}
          style={{ left: x - halfWidth, top: y - halfHeight, width: halfWidth * 2,
            height: 2 * halfHeight + labelSpace }}
          onPointerDown={e => { down.current = { x: e.clientX, y: e.clientY }; }}
          onPointerCancel={() => { down.current = null; }}
          onClick={e => {
            const start = down.current;
            down.current = null;
            if (e.detail && (!start || Math.hypot(start.x - e.clientX, start.y - e.clientY) > 10)) return;
            if (core) onBriefing(); else onSubject(id);
          }}>
          {core ? <span className="near-core-mark" style={{ fontSize: Math.max(15, unit * .402) }}>
            {score && <small>满分</small>}{score ?? "ZSB"}
          </span> : <span className="near-station-label">{short[id]}</span>}
        </button>;
      })}
    </>}
  </div>;
}
