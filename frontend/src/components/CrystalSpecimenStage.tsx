import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
  addSculpturalLights,
  buildCrystalSculpture,
  createCirclePoints,
  getSketchColors,
  type CrystalMorphology,
  type CrystalPalette,
} from "@/lib/crystalThree";
import { useThemeStore } from "@/stores/theme";

/**
 * 全局复用单个微型 WebGLRenderer：
 * - 彻底杜绝 SPA 连续跨多个子页时累积创建 WebGL Context 触发浏览器上限；
 * - 文物素描线图引擎零 PMREM/零反光着色器开销，切换毫秒级瞬时呈现。
 */
let sharedMiniRenderer: THREE.WebGLRenderer | null = null;

function getSharedMiniRenderer(): THREE.WebGLRenderer {
  if (!sharedMiniRenderer) {
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    sharedMiniRenderer = renderer;
  }
  return sharedMiniRenderer;
}

interface CrystalSpecimenStageProps {
  morphology: CrystalMorphology;
  palette: CrystalPalette;
  /** 递增触发一次测绘线描线高亮反馈 */
  pulseTick?: number;
  /** 可选朱砂红警示标记 */
  alertRipple?: boolean;
  /** 底部极简图录签注文字 */
  caption?: string;
  className?: string;
}

/**
 * 子页面专属可交互 3D 文物线稿石膏舞台：
 * - 支持鼠标拖拽自由审视实棱/隐面虚棱透视逻辑；
 * - 首次进入播放 1.1 秒「落笔」描线开场；悬停或业务脉冲时描线绘出测绘尺寸与角度弧。
 */
export function CrystalSpecimenStage({
  morphology,
  palette,
  pulseTick = 0,
  alertRipple = false,
  caption,
  className = "h-44 w-full",
}: CrystalSpecimenStageProps) {
  const isDark = useThemeStore((s) => s.mode === "dark");
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pulseRef = useRef(0);

  useEffect(() => {
    if (pulseTick > 0) {
      pulseRef.current = 1;
    }
  }, [pulseTick]);

  const liveRef = useRef({ isDark, alertRipple });
  liveRef.current = { isDark, alertRipple };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = getSharedMiniRenderer();
    const initColors = getSketchColors(liveRef.current.isDark);

    const w = host.clientWidth || 240;
    const h = host.clientHeight || 176;

    const scene = new THREE.Scene();
    const lightRig = addSculpturalLights(scene, liveRef.current.isDark);
    const camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 60);
    camera.position.set(0, 0.48, 5.4);
    camera.lookAt(0, 0, 0);

    renderer.setSize(w, h);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    host.innerHTML = "";
    host.appendChild(renderer.domElement);

    const sculpture = buildCrystalSculpture(
      morphology,
      palette,
      liveRef.current.isDark,
      morphology === "fracture"
    );
    scene.add(sculpture.root);

    // 底部测绘坐标虚线圆 + 十字基准
    const baseGeo = new THREE.BufferGeometry().setFromPoints(createCirclePoints(1.88, 72, "xz"));
    const baseMat = new THREE.LineDashedMaterial({
      color: initColors.guide,
      dashSize: 0.14,
      gapSize: 0.1,
      transparent: true,
      opacity: 0.34,
    });
    const baseRing = new THREE.Line(baseGeo, baseMat);
    baseRing.position.y = -1.48;
    baseRing.computeLineDistances();
    scene.add(baseRing);

    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (prefersReducedMotion) {
      sculpture.setDrawProgress(1);
    } else {
      sculpture.setDrawProgress(0);
    }

    let hovered = false;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let userYaw = 0.25;
    let userPitch = 0.12;
    let targetYaw = 0.25;
    let targetPitch = 0.12;

    const dom = renderer.domElement;
    dom.style.cursor = "grab";
    dom.style.touchAction = "none";

    let velYaw = 0;
    let velPitch = 0;

    const onEnter = () => {
      hovered = true;
    };
    const onLeave = () => {
      hovered = false;
      dragging = false;
      dom.style.cursor = "grab";
    };
    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      velYaw = 0;
      velPitch = 0;
      dom.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = (e.clientX - lastX) * 0.012;
      const dy = (e.clientY - lastY) * 0.01;
      targetYaw += dx;
      targetPitch = Math.max(-1.25, Math.min(1.25, targetPitch + dy));
      velYaw = dx;
      velPitch = dy;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => {
      dragging = false;
      dom.style.cursor = "grab";
    };

    dom.addEventListener("pointerenter", onEnter);
    dom.addEventListener("pointerleave", onLeave);
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    const ro = new ResizeObserver(() => {
      if (dom.parentElement !== host) return;
      const nw = host.clientWidth || 240;
      const nh = host.clientHeight || 176;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(host);

    let lastDark = liveRef.current.isDark;
    let curHover = 0.28;
    let introDone = prefersReducedMotion;
    let rafId = 0;
    let isVisible = true;
    const clock = new THREE.Clock();

    const scheduleFrame = () => {
      if (!rafId && isVisible) {
        clock.getDelta();
        rafId = requestAnimationFrame(loop);
      }
    };

    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              const visible = entries.some((entry) => entry.isIntersecting);
              isVisible = visible;
              if (visible) {
                scheduleFrame();
              } else if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
              }
            },
            { threshold: 0.02 }
          )
        : null;
    io?.observe(host);

    const loop = () => {
      rafId = 0;
      if (!isVisible || dom.parentElement !== host) return;
      rafId = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const live = liveRef.current;

      if (!introDone) {
        const p = 1 - Math.pow(1 - Math.min(1, t / 1.1), 3);
        sculpture.setDrawProgress(p);
        if (t >= 1.15) {
          introDone = true;
          sculpture.setDrawProgress(1);
        }
      }

      if (live.isDark !== lastDark) {
        lastDark = live.isDark;
        const c = getSketchColors(live.isDark);
        lightRig.setTheme(live.isDark);
        sculpture.setTheme(live.isDark);
        baseMat.color.setHex(c.guide);
      }

      if (pulseRef.current > 0.001) {
        pulseRef.current = Math.max(0, pulseRef.current - dt * 1.5);
      }
      const p = pulseRef.current;

      if (!dragging) {
        if (Math.abs(velYaw) > 0.0004 || Math.abs(velPitch) > 0.0004) {
          targetYaw += velYaw;
          targetPitch = Math.max(-1.25, Math.min(1.25, targetPitch + velPitch));
          const damp = Math.exp(-dt * 5.2);
          velYaw *= damp;
          velPitch *= damp;
        } else if (!prefersReducedMotion) {
          targetYaw += dt * (hovered ? 0.28 : 0.14) * (1 + p * 2.6);
        }
      }
      userYaw += (targetYaw - userYaw) * Math.min(1, dt * 8);
      userPitch += (targetPitch - userPitch) * Math.min(1, dt * 8);

      sculpture.root.position.y = prefersReducedMotion ? 0 : Math.sin(t * 1.0) * 0.05;
      sculpture.root.scale.setScalar(1 + (hovered ? 0.04 : 0) + p * 0.08);
      sculpture.crystalPivot.rotation.y = userYaw;
      sculpture.crystalPivot.rotation.x = userPitch;
      if (!prefersReducedMotion) {
        sculpture.coreGroup.rotation.y -= dt * (0.2 + p * 1.2);
        if (sculpture.accentRing) {
          sculpture.accentRing.rotation.z += dt * (0.14 + p * 0.8);
        }
      }

      const targetHover = hovered || p > 0.05 ? 1 : 0.32;
      curHover += (targetHover - curHover) * Math.min(1, dt * 6.5);
      sculpture.setHoverProgress(curHover);
      sculpture.setVisualState(1, hovered || p > 0.05, live.alertRipple || p > 0.15);

      renderer.render(scene, camera);
    };

    scheduleFrame();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      io?.disconnect();
      ro.disconnect();
      dom.removeEventListener("pointerenter", onEnter);
      dom.removeEventListener("pointerleave", onLeave);
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (dom.parentElement === host) {
        host.removeChild(dom);
      }
      sculpture.dispose();
      lightRig.dispose();
      baseGeo.dispose();
      baseMat.dispose();
    };
  }, [morphology, palette]);

  return (
    <div className={`relative overflow-hidden zsb-crystal-stage ${className}`}>
      {/* 四角建筑规矩十字角标 */}
      <span className="pointer-events-none absolute top-2 left-2 w-2.5 h-2.5 border-t border-l border-[var(--zsb-border-strong)]" />
      <span className="pointer-events-none absolute top-2 right-2 w-2.5 h-2.5 border-t border-r border-[var(--zsb-border-strong)]" />
      <span className="pointer-events-none absolute bottom-2 left-2 w-2.5 h-2.5 border-b border-l border-[var(--zsb-border-strong)]" />
      <span className="pointer-events-none absolute bottom-2 right-2 w-2.5 h-2.5 border-b border-r border-[var(--zsb-border-strong)]" />
      <div ref={hostRef} className="w-full h-full" />
      {caption && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 bg-[var(--zsb-canvas)]/90 border border-[var(--zsb-border)] font-mono-index text-[10px] text-[var(--zsb-text-muted)] whitespace-nowrap">
          {caption}
        </div>
      )}
    </div>
  );
}
