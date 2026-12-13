import * as THREE from "three";
import { makeCodeInstrument } from "./asciiInstrument";
import { makeCodeFace, makeCodeStrokes } from "./crystalCodeFace";

export type CrystalMorphology =
  | "core"
  | "octa"
  | "icosa"
  | "obelisk"
  | "dodeca"
  | "prism"
  | "compass"
  | "cluster"
  | "deck"
  | "fracture"
  | "relay"
  | "capsule"
  | "sundial"
  | "matrix"
  | "astrolabe"
  | "armillary";

/** 保留旧类型签名兼容全站子页，线稿风统一走单色褐墨/青黑粉白+朱砂点缀 */
export interface CrystalPalette {
  shellLight: number;
  shellDark: number;
  coreLight: number;
  coreDark: number;
  edgeLight: number;
  edgeDark: number;
  accentHexLight: string;
  accentHexDark: string;
}

/** 亮/暗双态文物素描色板：宣纸褐墨 / 青黑粉白 + 唯一朱砂印章点缀 */
export const SKETCH_THEME = {
  light: {
    paper: 0xebe3d3, // 与 CSS --zsb-canvas 像素级同色宣纸底，实现无痕纸面留白遮挡
    ink: 0x2c221a, // 主褐墨（可见实棱）
    inkMuted: 0x6c5b4a, // 淡褐墨（背面隐藏虚棱）
    guide: 0x8a7864, // 极淡铅笔辅助线、中轴线、投影椭圆
    cinnabar: 0xb53b2e, // 朱砂红（印章 / 警示 / 激活锚点）
  },
  dark: {
    paper: 0x161411, // 与 .dark --zsb-canvas 同色温青黑宣石底
    ink: 0xe8e1d4, // 粉白银线（可见实棱）
    inkMuted: 0x8b9496, // 青灰银虚线（背面隐藏虚棱）
    guide: 0x677275, // 暗室细银辅助线
    cinnabar: 0xd95d4e, // 暗室明朱砂
  },
} as const;

export function getSketchColors(isDark: boolean) {
  return isDark ? SKETCH_THEME.dark : SKETCH_THEME.light;
}

/**
 * 构造天然双尖多棱石膏晶柱（底锥 -> 棱柱身 -> 顶锥）
 */
function createDoubleTerminatedPrism(
  radius: number,
  bodyHeight: number,
  tipHeight: number,
  sides = 6,
  topRadiusScale = 0.92
): THREE.BufferGeometry {
  const halfB = bodyHeight / 2;
  const pts = [
    new THREE.Vector2(0.0005, -(halfB + tipHeight)),
    new THREE.Vector2(radius, -halfB),
    new THREE.Vector2(radius * topRadiusScale, halfB),
    new THREE.Vector2(0.0005, halfB + tipHeight * 1.08),
  ];
  const geo = new THREE.LatheGeometry(pts, sides);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 构造切角石膏薄板（用于背卡层叠板与英语双翼切面）
 */
function createBeveledPlate(width: number, height: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = width / 2;
  const hh = height / 2;
  const cut = Math.min(width, height) * 0.14;
  shape.moveTo(-hw + cut, -hh);
  shape.lineTo(hw - cut, -hh);
  shape.lineTo(hw, -hh + cut);
  shape.lineTo(hw, hh - cut);
  shape.lineTo(hw - cut, hh);
  shape.lineTo(-hw + cut, hh);
  shape.lineTo(-hw, hh - cut);
  shape.lineTo(-hw, -hh + cut);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

/**
 * 构造平面圆环线段（用于测绘圈、投影椭圆、角度弧）
 */
export function createCirclePoints(
  radius: number,
  segments = 72,
  plane: "xy" | "xz" = "xy",
  startAngle = 0,
  endAngle = Math.PI * 2
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = startAngle + (i / segments) * (endAngle - startAngle);
    if (plane === "xy") {
      pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
    } else {
      pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
    }
  }
  return pts;
}

/**
 * 构造制图点划线线段集（中轴线：长划 + 间隙 + 短点 + 间隙）
 */
function createCenterlineGeometry(from: THREE.Vector3, to: THREE.Vector3, dashLen = 0.24, dotLen = 0.05, gap = 0.08): THREE.BufferGeometry {
  const dir = to.clone().sub(from);
  const totalLen = dir.length();
  dir.normalize();
  const verts: number[] = [];
  let cursor = 0;
  let isLong = true;
  while (cursor < totalLen) {
    const segLen = isLong ? dashLen : dotLen;
    const end = Math.min(totalLen, cursor + segLen);
    const p0 = from.clone().addScaledVector(dir, cursor);
    const p1 = from.clone().addScaledVector(dir, end);
    verts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
    cursor = end + gap;
    isLong = !isLong;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

/**
 * 构造极细起稿延长线（取 EdgesGeometry 较长棱，两端各微微超出 9%，呈现达芬奇手稿起稿感）
 */
function createConstructionOvershootGeometry(edgeGeo: THREE.BufferGeometry, extendRatio = 0.09, maxEdges = 14): THREE.BufferGeometry {
  const pos = edgeGeo.getAttribute("position");
  const verts: number[] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const count = Math.floor(pos.count / 2);
  const step = Math.max(1, Math.floor(count / maxEdges));

  for (let i = 0; i < count; i += step) {
    pA.fromBufferAttribute(pos, i * 2);
    pB.fromBufferAttribute(pos, i * 2 + 1);
    const len = pA.distanceTo(pB);
    if (len < 0.32) continue;
    dir.subVectors(pB, pA).multiplyScalar(extendRatio);
    // 只画两端超出的极短起稿尾线，不覆盖主棱
    const outA = pA.clone().sub(dir);
    const outB = pB.clone().add(dir);
    verts.push(outA.x, outA.y, outA.z, pA.x, pA.y, pA.z);
    verts.push(pB.x, pB.y, pB.z, outB.x, outB.y, outB.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

interface DrawableStroke {
  geo: THREE.BufferGeometry;
  totalCount: number;
  /** 描线分组：0=主形体棱线，1=结构圆环与中轴，2=悬停生长的测绘辅助线 */
  layer: 0 | 1 | 2;
}

export interface BuiltCrystalSculpture {
  root: THREE.Group;
  crystalPivot: THREE.Group;
  coreGroup: THREE.Group;
  accentRing: THREE.Group | null;
  draftingGroup: THREE.Group;
  hitMesh: THREE.Mesh;
  /** 开场落笔进度 [0..1] */
  setDrawProgress: (progress: number) => void;
  /** 悬停/聚焦测绘辅助线描线生长进度 [0..1] */
  setHoverProgress: (progress: number) => void;
  /** 即时切换亮/暗素描墨色与宣纸底色 */
  setTheme: (isDark: boolean) => void;
  /** 更新可见度、聚焦强调与朱砂印章警示状态 */
  setVisualState: (opacity: number, isHighlighted: boolean, isAlert: boolean) => void;
  setCodeSurface: (enabled: boolean, phase: number) => void;
  dispose: () => void;
}

/**
 * 构建单个「素描石膏几何体 × 宋画白描 × 达芬奇测绘手稿」真 3D 线图雕塑（12 种独立形态）
 * - 纯纸色哑光遮挡面（polygonOffset 写入深度，绝不反光）
 * - 正面可见棱：实墨线（LessEqualDepth）
 * - 背面被遮挡棱：制图虚线（GreaterDepth，仅在被自身遮挡处显现）
 * - 逻辑测绘套件：竖向中轴点划线、底面正投影椭圆与铅垂引线、悬停描线生长的尺寸界线与角度测量弧
 */
export function buildCrystalSculpture(
  morphology: CrystalMorphology,
  _palette: CrystalPalette,
  isDark: boolean,
  isAccentCinnabar = false
): BuiltCrystalSculpture {
  const disposablesGeo: THREE.BufferGeometry[] = [];
  const disposablesMat: THREE.Material[] = [];
  const strokes: DrawableStroke[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposablesGeo.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposablesMat.push(m);
    return m;
  };
  const registerStroke = (geo: THREE.BufferGeometry, layer: 0 | 1 | 2) => {
    const pos = geo.getAttribute("position");
    const totalCount = pos ? pos.count : 0;
    strokes.push({ geo, totalCount, layer });
  };

  const colors = getSketchColors(isDark);

  const root = new THREE.Group();
  const crystalPivot = new THREE.Group();
  const coreGroup = new THREE.Group();
  crystalPivot.add(coreGroup);
  root.add(crystalPivot);

  // 共享材质池（纯宣纸隐面遮挡 + 褐墨/粉白钢笔白描线稿，渲染极轻）
  const occluderMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: colors.paper,
      polygonOffset: true,
      polygonOffsetFactor: 2.2,
      polygonOffsetUnits: 2.2,
      side: THREE.FrontSide,
    })
  );

  const faceMeshes: THREE.Mesh[] = [];
  let codeFace: ReturnType<typeof makeCodeFace> = null;
  let instrument: ReturnType<typeof makeCodeInstrument> = null;
  let codeEnabled = false;
  let codeStrokes: ReturnType<typeof makeCodeStrokes> = null;
  let faceTheme = isDark;
  let currentOpacity = 1;
  let currentFocus = false;
  let currentPhase = 0;
  const codeTheme = () => {
    const c = getSketchColors(faceTheme);
    instrument?.theme(faceTheme);
    codeFace?.theme(c.paper, c.ink, c.inkMuted, c.cinnabar);
    codeStrokes?.theme(c.ink, faceTheme ? 0x95d6c9 : 0x165a5b);
  };
  const visibleInkMat = trackMat(
    new THREE.LineBasicMaterial({
      color: colors.ink,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      depthWrite: false,
    })
  );

  const hiddenDashMat = trackMat(
    new THREE.LineDashedMaterial({
      color: colors.inkMuted,
      dashSize: 0.085,
      gapSize: 0.068,
      transparent: true,
      opacity: 0.34,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      depthWrite: false,
    })
  );

  const innerWireMat = trackMat(
    new THREE.LineBasicMaterial({
      color: isAccentCinnabar ? colors.cinnabar : colors.inkMuted,
      transparent: true,
      opacity: isAccentCinnabar ? 0.85 : 0.46,
      depthTest: true,
      depthWrite: false,
    })
  );

  const guideMat = trackMat(
    new THREE.LineBasicMaterial({
      color: colors.guide,
      transparent: true,
      opacity: 0.34,
      depthTest: true,
      depthWrite: false,
    })
  );

  const guideDashMat = trackMat(
    new THREE.LineDashedMaterial({
      color: colors.guide,
      dashSize: 0.1,
      gapSize: 0.08,
      transparent: true,
      opacity: 0.3,
      depthTest: true,
      depthWrite: false,
    })
  );

  // 悬停/聚焦时描线生长的精密尺寸标注线与角度弧材质
  const hoverDraftMat = trackMat(
    new THREE.LineBasicMaterial({
      color: colors.ink,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    })
  );

  // 朱砂印章标点材质（用于警示/中轴极点/焦点定位）
  const cinnabarMat = trackMat(
    new THREE.LineBasicMaterial({
      color: colors.cinnabar,
      transparent: true,
      opacity: isAccentCinnabar ? 0.9 : 0,
      depthTest: false,
      depthWrite: false,
    })
  );

  /**
   * 添加一个带「纸色隐面遮挡 + 可见实墨棱 + 被遮挡虚棱 + 极细起稿延长线」的石膏几何体部件
   */
  const addPlasterSolid = (
    geo: THREE.BufferGeometry,
    parent: THREE.Group,
    pos?: [number, number, number],
    rot?: [number, number, number],
    edgeThreshold = 15,
    withOvershoot = true
  ) => {
    trackGeo(geo);
    const holder = new THREE.Group();
    if (pos) holder.position.set(pos[0], pos[1], pos[2]);
    if (rot) holder.rotation.set(rot[0], rot[1], rot[2]);

    // 1. 宣纸色实心遮挡体
    const occluder = new THREE.Mesh(geo, occluderMat);
    occluder.renderOrder = 1;
    holder.add(occluder);
    faceMeshes.push(occluder);

    // 2. 可见实墨棱 + 背面隐藏虚棱（各自独立 BufferGeometry 以便分开控制 drawRange 与 lineDistance）
    const visEdgeGeo = trackGeo(new THREE.EdgesGeometry(geo, edgeThreshold));
    const visLines = new THREE.LineSegments(visEdgeGeo, visibleInkMat);
    visLines.renderOrder = 3;
    registerStroke(visEdgeGeo, 0);
    holder.add(visLines);

    const hidEdgeGeo = trackGeo(visEdgeGeo.clone());
    const hidLines = new THREE.LineSegments(hidEdgeGeo, hiddenDashMat);
    hidLines.computeLineDistances();
    hidLines.renderOrder = 2;
    registerStroke(hidEdgeGeo, 0);
    holder.add(hidLines);

    // 3. 达芬奇手稿起稿延长尾线（极淡）
    if (withOvershoot) {
      const overGeo = trackGeo(createConstructionOvershootGeometry(visEdgeGeo, 0.085, 10));
      const overLines = new THREE.LineSegments(overGeo, guideMat);
      overLines.renderOrder = 2;
      registerStroke(overGeo, 2);
      holder.add(overLines);
    }

    parent.add(holder);
    return holder;
  };

  /** 添加内部构造透视骨架（如内切八面体、轴心对称芯，纯线无实体遮挡，展现几何内部逻辑） */
  const addInnerSkeleton = (
    geo: THREE.BufferGeometry,
    pos?: [number, number, number],
    rot?: [number, number, number],
    useCinnabar = false
  ) => {
    trackGeo(geo);
    const edgeGeo = trackGeo(new THREE.EdgesGeometry(geo, 12));
    const lines = new THREE.LineSegments(edgeGeo, useCinnabar ? cinnabarMat : innerWireMat);
    if (pos) lines.position.set(pos[0], pos[1], pos[2]);
    if (rot) lines.rotation.set(rot[0], rot[1], rot[2]);
    lines.renderOrder = 3;
    registerStroke(edgeGeo, 1);
    coreGroup.add(lines);
    return lines;
  };

  /** 添加纯墨线精密刻度圆环（替代旧版反光黄铜 Torus） */
  const addGraduatedInkRing = (
    parent: THREE.Group,
    radius: number,
    rot?: [number, number, number],
    tickCount = 0,
    dashed = false,
    layer: 1 | 2 = 1
  ) => {
    const g = new THREE.Group();
    if (rot) g.rotation.set(rot[0], rot[1], rot[2]);

    const ringGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(createCirclePoints(radius, 84, "xy")));
    const line = new THREE.Line(ringGeo, dashed ? guideDashMat : layer === 2 ? hoverDraftMat : visibleInkMat);
    if (dashed) line.computeLineDistances();
    line.renderOrder = 3;
    registerStroke(ringGeo, layer);
    g.add(line);

    if (tickCount > 0) {
      const verts: number[] = [];
      for (let i = 0; i < tickCount; i++) {
        const a = (i / tickCount) * Math.PI * 2;
        const isMajor = i % Math.max(1, Math.floor(tickCount / 4)) === 0;
        const rIn = radius - (isMajor ? 0.11 : 0.055);
        const rOut = radius + (isMajor ? 0.055 : 0.02);
        verts.push(Math.cos(a) * rIn, Math.sin(a) * rIn, 0, Math.cos(a) * rOut, Math.sin(a) * rOut, 0);
      }
      const tickGeo = trackGeo(new THREE.BufferGeometry());
      tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      const ticks = new THREE.LineSegments(tickGeo, layer === 2 ? hoverDraftMat : visibleInkMat);
      ticks.renderOrder = 3;
      registerStroke(tickGeo, layer);
      g.add(ticks);
    }

    parent.add(g);
    return g;
  };

  let accentRing: THREE.Group | null = null;
  let figureHalfHeight = 1.15;
  let figureRadius = 1.05;

  switch (morphology) {
    case "core": {
      // 图〇 · 500分考期主核：正十二面体嵌套内切八面体 + 双轴浑天刻度墨环（24 细刻度）
      figureHalfHeight = 1.52;
      figureRadius = 1.48;
      addPlasterSolid(new THREE.DodecahedronGeometry(1.18, 0), crystalPivot, undefined, undefined, 10, true);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.68, 0), undefined, undefined, false);
      // 赤道细剖面圆
      addGraduatedInkRing(crystalPivot, 1.24, [Math.PI / 2, 0, 0], 8, true, 1);

      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.98, [Math.PI / 2.55, 0.16, 0], 24, false, 1);
      addGraduatedInkRing(accentRing, 1.68, [-Math.PI / 3.1, Math.PI / 3, 0], 12, true, 1);
      root.add(accentRing);
      break;
    }

    case "octa": {
      // 甲-01 · 高等数学（一）：经典美术穿插石膏体（双尖六棱柱 + 斜插四棱柱）+ 微分轨道椭圆
      figureHalfHeight = 1.28;
      figureRadius = 1.05;
      addPlasterSolid(createDoubleTerminatedPrism(0.56, 0.84, 0.62, 6, 0.94), crystalPivot, [0, 0.04, 0], undefined, 14, true);
      addPlasterSolid(new THREE.BoxGeometry(0.36, 1.38, 0.36), crystalPivot, [0.1, -0.05, 0], [0.22, 0.35, -0.78], 15, false);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.34, 0));
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.24, [Math.PI / 2.7, 0.36, 0], 8, true, 1);
      root.add(accentRing);
      break;
    }

    case "icosa": {
      // 甲-02 · 信息技术概论：正二十面体 + 对偶内切八面体骨架 + 双正交子午经纬环
      figureHalfHeight = 1.12;
      figureRadius = 1.08;
      addPlasterSolid(new THREE.IcosahedronGeometry(0.88, 0), crystalPivot, undefined, undefined, 10, true);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.46, 0));
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.26, [Math.PI / 2.25, 0, 0], 12, false, 1);
      addGraduatedInkRing(accentRing, 1.12, [0, Math.PI / 2.35, Math.PI / 8], 0, true, 1);
      root.add(accentRing);
      break;
    }

    case "obelisk": {
      // 甲-03 · 政治：方尖圭表石膏柱 + 阶梯四方基座 + 顶部准绳环
      figureHalfHeight = 1.26;
      figureRadius = 0.96;
      addPlasterSolid(createDoubleTerminatedPrism(0.52, 0.98, 0.56, 4, 0.66), crystalPivot, [0, 0.14, 0], [0, Math.PI / 4, 0], 14, true);
      addPlasterSolid(new THREE.CylinderGeometry(0.68, 0.82, 0.24, 4), crystalPivot, [0, -0.78, 0], [0, Math.PI / 4, 0], 14, false);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.32, 0), [0, 0.08, 0]);
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 0.82, [Math.PI / 2, 0, 0], 8, true, 1);
      accentRing.position.y = 0.84;
      root.add(accentRing);
      break;
    }

    case "dodeca": {
      // 甲-04 · 英语：正十二面体 + 对称斜切双翼薄板（透视几何对照）
      figureHalfHeight = 1.08;
      figureRadius = 1.16;
      addPlasterSolid(new THREE.DodecahedronGeometry(0.72, 0), crystalPivot, undefined, undefined, 12, true);
      addPlasterSolid(createBeveledPlate(0.62, 0.92, 0.08), crystalPivot, [-0.72, 0.06, -0.1], [0.12, 0.42, 0.2], 18, false);
      addPlasterSolid(createBeveledPlate(0.62, 0.92, 0.08), crystalPivot, [0.72, 0.06, -0.1], [0.12, -0.42, -0.2], 18, false);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.34, 0));
      break;
    }

    case "prism": {
      // 乙-01 · 考场刷题：正六棱柱与倒置六棱锥贯通石膏体 + 双腰截面线
      figureHalfHeight = 1.22;
      figureRadius = 0.9;
      addPlasterSolid(createDoubleTerminatedPrism(0.52, 0.98, 0.54, 6, 0.94), crystalPivot, [0, 0.02, 0], undefined, 14, true);
      addInnerSkeleton(new THREE.ConeGeometry(0.28, 0.88, 6), [0, -0.02, 0], [Math.PI, 0, 0]);
      addGraduatedInkRing(crystalPivot, 0.62, [Math.PI / 2, 0, 0], 6, false, 1);
      break;
    }

    case "compass": {
      // 乙-02 · 500分模考：正八面体 + 正交测绘罗盘环 + 四向十字准星线
      figureHalfHeight = 1.18;
      figureRadius = 1.32;
      addPlasterSolid(new THREE.OctahedronGeometry(0.76, 0), crystalPivot, undefined, undefined, 12, true);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.36, 0));
      // 四向精准方位准星线
      const crossGeo = trackGeo(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-1.35, 0, 0),
          new THREE.Vector3(1.35, 0, 0),
          new THREE.Vector3(0, 0, -1.35),
          new THREE.Vector3(0, 0, 1.35),
        ])
      );
      const crossLines = new THREE.LineSegments(crossGeo, guideMat);
      registerStroke(crossGeo, 1);
      crystalPivot.add(crossLines);

      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.34, [Math.PI / 2.25, 0, 0], 16, false, 1);
      addGraduatedInkRing(accentRing, 1.12, [0.22, Math.PI / 3, 0], 8, true, 1);
      root.add(accentRing);
      break;
    }

    case "cluster": {
      // 乙-03 · 3D 知识图谱：中心正二十面体 + 4 颗卫星四/八面体 + 空间测绘引线
      figureHalfHeight = 1.15;
      figureRadius = 1.24;
      addPlasterSolid(new THREE.IcosahedronGeometry(0.64, 0), crystalPivot, undefined, undefined, 12, true);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.3, 0));
      const sats: Array<{ pos: [number, number, number]; rot: [number, number, number]; size: number }> = [
        { pos: [0.98, 0.5, 0.22], rot: [0.3, 0.2, -0.4], size: 0.28 },
        { pos: [-0.94, -0.34, 0.44], rot: [-0.2, 0.4, 0.5], size: 0.25 },
        { pos: [0.16, -0.78, -0.82], rot: [0.5, -0.3, 0.2], size: 0.24 },
        { pos: [-0.42, 0.78, -0.52], rot: [-0.3, -0.2, 0.3], size: 0.22 },
      ];
      sats.forEach((s) => {
        addPlasterSolid(new THREE.OctahedronGeometry(s.size, 0), crystalPivot, s.pos, s.rot, 12, false);
        const linkGeo = trackGeo(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...s.pos)]));
        const link = new THREE.Line(linkGeo, guideDashMat);
        link.computeLineDistances();
        registerStroke(linkGeo, 1);
        crystalPivot.add(link);
      });
      break;
    }

    case "deck": {
      // 乙-04 · FSRS 背卡：三枚斜轴层叠石膏切角板 + 贯穿透视虚轴
      figureHalfHeight = 1.04;
      figureRadius = 1.12;
      addPlasterSolid(createBeveledPlate(1.22, 0.8, 0.08), crystalPivot, [0, 0.26, 0.26], [0.15, -0.22, 0.1], 18, true);
      addPlasterSolid(createBeveledPlate(1.22, 0.8, 0.08), crystalPivot, [0.14, 0.02, -0.02], [0.14, -0.14, -0.02], 18, false);
      addPlasterSolid(createBeveledPlate(1.22, 0.8, 0.08), crystalPivot, [-0.14, -0.24, -0.28], [0.12, -0.08, -0.12], 18, false);
      const pierceGeo = trackGeo(
        createCenterlineGeometry(new THREE.Vector3(-0.35, -0.55, -0.75), new THREE.Vector3(0.35, 0.62, 0.78), 0.16, 0.04, 0.07)
      );
      const pierce = new THREE.LineSegments(pierceGeo, guideMat);
      registerStroke(pierceGeo, 1);
      crystalPivot.add(pierce);
      break;
    }

    case "fracture": {
      // 乙-05 · 错题攻克：上下裂分双五棱锥 + 断口朱砂红内接八面体裂芯 + 断距约束环
      figureHalfHeight = 1.24;
      figureRadius = 1.04;
      addPlasterSolid(new THREE.ConeGeometry(0.68, 0.92, 5), crystalPivot, [0, 0.58, 0], [0, 0.2, 0.08], 14, true);
      addPlasterSolid(new THREE.ConeGeometry(0.68, 0.92, 5), crystalPivot, [0, -0.58, 0], [Math.PI, -0.2, -0.08], 14, true);
      // 断口核心以朱砂红线条显露根因
      addInnerSkeleton(new THREE.OctahedronGeometry(0.38, 0), [0, 0, 0], undefined, true);
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.14, [Math.PI / 2.1, 0.12, 0], 10, true, 1);
      root.add(accentRing);
      break;
    }

    case "relay": {
      // 乙-06 · AI 工坊：对称双四棱锥穿插体 + 倾斜轨道椭圆 + 3 颗定位八面标点
      figureHalfHeight = 1.16;
      figureRadius = 1.22;
      addPlasterSolid(createDoubleTerminatedPrism(0.62, 0.36, 0.72, 4, 0.96), crystalPivot, undefined, undefined, 14, true);
      addInnerSkeleton(new THREE.IcosahedronGeometry(0.34, 0));
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.26, [Math.PI / 3, Math.PI / 5, 0], 12, false, 1);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const sx = Math.cos(a) * 1.26;
        const sy = Math.sin(a) * 1.26 * Math.cos(Math.PI / 3);
        const sz = Math.sin(a) * 1.26 * Math.sin(Math.PI / 3);
        addPlasterSolid(new THREE.OctahedronGeometry(0.13, 0), accentRing, [sx, sy, sz], undefined, 12, false);
      }
      root.add(accentRing);
      break;
    }

    case "capsule": {
      // 乙-07 · 万能导入：双八棱截头圆台咬合封装体 + 中腰剖面刻度环
      figureHalfHeight = 1.08;
      figureRadius = 0.92;
      addPlasterSolid(new THREE.CylinderGeometry(0.36, 0.6, 0.62, 8), crystalPivot, [0, 0.42, 0], [0, 0, 0], 14, true);
      addPlasterSolid(new THREE.CylinderGeometry(0.6, 0.36, 0.62, 8), crystalPivot, [0, -0.42, 0], [0, Math.PI / 8, 0], 14, false);
      addGraduatedInkRing(crystalPivot, 0.72, [Math.PI / 2, 0, 0], 8, false, 1);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.32, 0));
      break;
    }

    case "sundial": {
      // 丙-01 · 计划与番茄：浑天沙漏日晷（上下对顶六棱漏斗 + 朱砂时点晶核 + 倾斜 12 时辰刻度环）
      figureHalfHeight = 1.24;
      figureRadius = 1.18;
      addPlasterSolid(new THREE.CylinderGeometry(0.62, 0.14, 0.66, 6), crystalPivot, [0, 0.44, 0], undefined, 14, true);
      addPlasterSolid(new THREE.CylinderGeometry(0.14, 0.62, 0.66, 6), crystalPivot, [0, -0.44, 0], [0, Math.PI / 6, 0], 14, false);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.24, 0), [0, 0, 0], undefined, true);
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.16, [Math.PI / 2.6, 0.24, 0], 12, false, 1);
      addGraduatedInkRing(accentRing, 0.94, [-Math.PI / 3.2, -0.35, 0], 0, true, 1);
      root.add(accentRing);
      break;
    }

    case "matrix": {
      // 丙-02 · 信息演练器：2x2x2 算筹晶格矩阵 + 三轴正交虚连线 + 内切八面算核
      figureHalfHeight = 1.06;
      figureRadius = 1.06;
      const offset = 0.42;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addPlasterSolid(
              new THREE.BoxGeometry(0.32, 0.32, 0.32),
              crystalPivot,
              [sx * offset, sy * offset, sz * offset],
              undefined,
              18,
              sx > 0 && sy > 0 && sz > 0
            );
          }
        }
      }
      addInnerSkeleton(new THREE.OctahedronGeometry(0.32, 0));
      const axisGeo = trackGeo(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-0.96, 0, 0), new THREE.Vector3(0.96, 0, 0),
          new THREE.Vector3(0, -0.96, 0), new THREE.Vector3(0, 0.96, 0),
          new THREE.Vector3(0, 0, -0.96), new THREE.Vector3(0, 0, 0.96),
        ])
      );
      const axisLines = new THREE.LineSegments(axisGeo, guideDashMat);
      axisLines.computeLineDistances();
      registerStroke(axisGeo, 1);
      crystalPivot.add(axisLines);
      break;
    }

    case "astrolabe": {
      // 丙-03 · 河北政策志愿：古法测绘星盘（中心双尖指南棱柱 + 三重交错刻度仪环）
      figureHalfHeight = 1.2;
      figureRadius = 1.28;
      addPlasterSolid(createDoubleTerminatedPrism(0.3, 0.52, 0.56, 4, 0.92), crystalPivot, undefined, undefined, 14, true);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.26, 0));
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.26, [Math.PI / 2, 0, 0], 16, false, 1);
      addGraduatedInkRing(accentRing, 1.08, [Math.PI / 4, Math.PI / 5, 0], 12, false, 1);
      addGraduatedInkRing(accentRing, 0.88, [0, Math.PI / 3, Math.PI / 6], 8, true, 1);
      root.add(accentRing);
      break;
    }

    case "armillary": {
      // 丙-04 · 设置中心：精密规矩仪核（内切正十二面体 + 八棱外框环 + 双调谐细环）
      figureHalfHeight = 1.08;
      figureRadius = 1.16;
      addPlasterSolid(new THREE.DodecahedronGeometry(0.56, 0), crystalPivot, undefined, undefined, 12, true);
      addPlasterSolid(new THREE.TorusGeometry(0.88, 0.085, 6, 8), crystalPivot, undefined, [Math.PI / 3, 0.25, 0], 16, false);
      addInnerSkeleton(new THREE.OctahedronGeometry(0.28, 0));
      accentRing = new THREE.Group();
      addGraduatedInkRing(accentRing, 1.14, [-Math.PI / 3.4, Math.PI / 4, 0], 12, false, 1);
      root.add(accentRing);
      break;
    }
  }

  // ===== 常驻测绘逻辑套件（1+2 结合）：中轴点划线 + 底面正投影椭圆与十字轴心 =====
  const axisGeo = trackGeo(
    createCenterlineGeometry(
      new THREE.Vector3(0, -(figureHalfHeight + 0.36), 0),
      new THREE.Vector3(0, figureHalfHeight + 0.36, 0),
      0.22,
      0.04,
      0.08
    )
  );
  const axisLine = new THREE.LineSegments(axisGeo, guideMat);
  axisLine.renderOrder = 2;
  registerStroke(axisGeo, 1);
  root.add(axisLine);

  // 底面正投影椭圆（位于石膏体正下方，带十字基准线，强化 3D 空间测绘感）
  const shadowY = -(figureHalfHeight + 0.24);
  const shadowR = figureRadius * 0.76;
  const projEllipseGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(createCirclePoints(shadowR, 56, "xz")));
  const projEllipse = new THREE.Line(projEllipseGeo, guideDashMat);
  projEllipse.position.y = shadowY;
  projEllipse.computeLineDistances();
  projEllipse.renderOrder = 1;
  registerStroke(projEllipseGeo, 1);
  root.add(projEllipse);

  const projCrossGeo = trackGeo(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-shadowR * 1.16, shadowY, 0),
      new THREE.Vector3(shadowR * 1.16, shadowY, 0),
      new THREE.Vector3(0, shadowY, -shadowR * 1.16),
      new THREE.Vector3(0, shadowY, shadowR * 1.16),
    ])
  );
  const projCross = new THREE.LineSegments(projCrossGeo, guideMat);
  projCross.renderOrder = 1;
  registerStroke(projCrossGeo, 1);
  root.add(projCross);

  // ===== 悬停/聚焦时「描线生长」的精密工程测绘套件（高度尺寸标线 + 45° 建筑斜短划 + 顶角测量弧 + 朱砂定位十字）=====
  const draftingGroup = new THREE.Group();
  root.add(draftingGroup);

  const dimX = figureRadius + 0.42;
  const dimTop = figureHalfHeight * 0.88;
  const dimBot = -figureHalfHeight * 0.88;
  const tick = 0.08;
  const dimVerts = [
    // 右侧竖向尺寸主线
    dimX, dimBot, 0, dimX, dimTop, 0,
    // 上下水平尺寸延伸界线
    figureRadius * 0.55, dimTop, 0, dimX + 0.14, dimTop, 0,
    figureRadius * 0.55, dimBot, 0, dimX + 0.14, dimBot, 0,
    // 建筑制图 45° 端点斜短划（Tick Marks）
    dimX - tick, dimTop - tick, 0, dimX + tick, dimTop + tick, 0,
    dimX - tick, dimBot - tick, 0, dimX + tick, dimBot + tick, 0,
    // 底部水平直径测量线（Ø）
    -shadowR, shadowY - 0.18, 0, shadowR, shadowY - 0.18, 0,
    -shadowR, shadowY - 0.25, 0, -shadowR, shadowY - 0.1, 0,
    shadowR, shadowY - 0.25, 0, shadowR, shadowY - 0.1, 0,
  ];
  const dimGeo = trackGeo(new THREE.BufferGeometry());
  dimGeo.setAttribute("position", new THREE.Float32BufferAttribute(dimVerts, 3));
  const dimLines = new THREE.LineSegments(dimGeo, hoverDraftMat);
  dimLines.renderOrder = 4;
  registerStroke(dimGeo, 2);
  draftingGroup.add(dimLines);

  // 左侧 75° 精密角度测量弧 + 双端刻度
  const arcPts = createCirclePoints(figureRadius * 1.18, 32, "xy", Math.PI * 0.62, Math.PI * 1.08);
  const arcGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(arcPts));
  const arcLine = new THREE.Line(arcGeo, hoverDraftMat);
  arcLine.renderOrder = 4;
  registerStroke(arcGeo, 2);
  draftingGroup.add(arcLine);

  // 外围悬停测绘虚线基准圈
  const hoverRingGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(createCirclePoints(figureRadius * 1.38, 64, "xz")));
  const hoverRing = new THREE.Line(hoverRingGeo, hoverDraftMat);
  hoverRing.position.y = shadowY;
  hoverRing.renderOrder = 4;
  registerStroke(hoverRingGeo, 2);
  draftingGroup.add(hoverRing);

  // 顶部微型朱砂红印章定位菱形（悬停或警示时点亮）
  const sealY = figureHalfHeight + 0.42;
  const s = 0.085;
  const sealGeo = trackGeo(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, sealY + s, 0),
      new THREE.Vector3(s, sealY, 0),
      new THREE.Vector3(0, sealY - s, 0),
      new THREE.Vector3(-s, sealY, 0),
      new THREE.Vector3(0, sealY + s, 0),
    ])
  );
  const sealMark = new THREE.Line(sealGeo, cinnabarMat);
  sealMark.renderOrder = 5;
  registerStroke(sealGeo, 2);
  draftingGroup.add(sealMark);

  // 宽容点击检测球体
  const hitGeo = trackGeo(new THREE.SphereGeometry(morphology === "core" ? 2.18 : 1.58, 10, 10));
  const hitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  root.add(hitMesh);

  const modelLines: THREE.Line[] = [];
  const rearLines: THREE.Line[] = [];
  const collectModelLine = (object: THREE.Object3D) => {
    const line = object as THREE.Line;
    if (!line.isLine || !line.visible) return;
    // Construction tails and the duplicate dashed rear edges are not lettering.
    if (line.material === hiddenDashMat || line.material === guideMat ||
        (line as THREE.LineSegments).isLineSegments && line.parent?.children.some(o => o.type === "Line")) rearLines.push(line);
    else modelLines.push(line);
  };
  crystalPivot.traverse(collectModelLine);
  (accentRing as THREE.Group | null)?.traverse(collectModelLine);
  let curDraw = 1;
  let curHover = 0;

  const applyDrawRanges = () => {
    // layer 0（石膏主棱）在 [0..0.72] 画完；layer 1（结构环与中轴）在 [0.35..1.0] 画完；layer 2（悬停测绘）跟随 curHover
    const p0 = Math.max(0, Math.min(1, curDraw / 0.72));
    const p1 = Math.max(0, Math.min(1, (curDraw - 0.35) / 0.65));
    const p2 = Math.max(0, Math.min(1, curHover)) * p1;

    for (const st of strokes) {
      const p = st.layer === 0 ? p0 : st.layer === 1 ? p1 : p2;
      // LineSegments 需保持偶点数以防半条残线
      const raw = Math.round(st.totalCount * p);
      const count = st.layer === 0 ? raw - (raw % 2) : raw;
      st.geo.setDrawRange(0, Math.max(0, count));
    }
  };

  return {
    root,
    crystalPivot,
    coreGroup,
    accentRing,
    draftingGroup,
    hitMesh,
    setDrawProgress: (progress: number) => {
      curDraw = Math.max(0, Math.min(1, progress));
      applyDrawRanges();
    },
    setHoverProgress: (progress: number) => {
      const next = Math.max(0, Math.min(1, progress));
      if (Math.abs(curHover - next) < .0001) return;
      curHover = next;
      applyDrawRanges();
    },
    setTheme: (dark: boolean) => {
      faceTheme = dark;
      codeTheme();
      const c = getSketchColors(dark);
      occluderMat.color.setHex(c.paper);
      visibleInkMat.color.setHex(c.ink);
      hiddenDashMat.color.setHex(c.inkMuted);
      innerWireMat.color.setHex(isAccentCinnabar ? c.cinnabar : c.inkMuted);
      guideMat.color.setHex(c.guide);
      guideDashMat.color.setHex(c.guide);
      hoverDraftMat.color.setHex(c.ink);
      cinnabarMat.color.setHex(c.cinnabar);
    },
    setVisualState: (opacity: number, isHighlighted: boolean, isAlert: boolean) => {
      currentOpacity = opacity;
      currentFocus = isHighlighted || isAlert;
      visibleInkMat.opacity = (isHighlighted ? 0.98 : 0.86) * opacity * (codeEnabled ? 0.44 : 1);
      hiddenDashMat.opacity = (isHighlighted ? 0.42 : 0.3) * opacity * (codeEnabled ? 0.33 : 1);
      innerWireMat.opacity = (isAccentCinnabar ? 0.85 : isHighlighted ? 0.62 : 0.42) * opacity;
      guideMat.opacity = (isHighlighted ? 0.5 : 0.28) * opacity;
      guideDashMat.opacity = (isHighlighted ? 0.45 : 0.24) * opacity;
      hoverDraftMat.opacity = curHover * 0.72 * opacity;
      draftingGroup.visible = curHover > .002 && (!codeEnabled || isHighlighted);
      cinnabarMat.opacity = (isAccentCinnabar ? 0.88 : isHighlighted || isAlert ? Math.max(0.75, curHover) : 0) * opacity;
      // 淡化非焦点节点时，保持遮挡体不透明以防穿帮，但仅在极低透明度时隐藏遮挡体
      occluderMat.visible = opacity > 0.2;
      if (codeEnabled) {
        instrument?.state(currentPhase,opacity);
        codeFace?.state(currentPhase, opacity, currentFocus);
        codeStrokes?.state(opacity * (currentFocus ? 1 : morphology === "matrix" ? .55 : .76));
      }
    },
    setCodeSurface: (enabled: boolean, phase: number) => {
      currentPhase = phase;
      if (enabled === codeEnabled) return;
      if (enabled) instrument ??= makeCodeInstrument(morphology, root);
      if (instrument) {
        instrument.theme(faceTheme);
        instrument.state(phase,currentOpacity);
        instrument.show(enabled);
        crystalPivot.visible = !enabled;
        if (accentRing) accentRing.visible = !enabled;
      } else if (enabled) {
        codeFace ??= makeCodeFace(root);
        if (!codeFace) return;
        codeStrokes ??= makeCodeStrokes(modelLines, root,
          accentRing ? [crystalPivot, coreGroup, accentRing] : [crystalPivot, coreGroup],
          morphology === "matrix" || morphology === "cluster" ? 6.2 : 7.0);
        codeTheme();
        codeFace.state(phase, currentOpacity, currentFocus);
      }
      // Auxiliary symbols have a quiet, smaller footprint without changing
      // label anchors, pick spheres or the original line-tooled version.
      if (!instrument) {
        crystalPivot.scale.setScalar(enabled ? .80 : 1);
        accentRing?.scale.setScalar(enabled ? .80 : 1);
      }
      codeEnabled = enabled;
      codeStrokes?.show(enabled);
      for (const line of rearLines) line.visible = !enabled;
      // Remove the three old drafting aids behind each character model.
      axisLine.visible = projCross.visible = projEllipse.visible = !enabled;
      for (const mesh of faceMeshes) mesh.material = (codeEnabled && codeFace) ? codeFace.material : occluderMat;
    },
    dispose: () => {
      instrument?.dispose();
      codeStrokes?.dispose();
      codeFace?.dispose();
      disposablesGeo.forEach((g) => g.dispose());
      disposablesMat.forEach((m) => m.dispose());
    },
  };
}
