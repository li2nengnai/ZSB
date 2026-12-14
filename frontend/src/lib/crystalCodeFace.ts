import * as THREE from "three";
import { glyphModules } from "./glyph-nodes.js";

// The original, non-home and near-lens paths retain their own materials.
export function glyphSurfaceEnabled() {
  return typeof window !== "undefined" && window.location.pathname === "/" &&
    new URLSearchParams(window.location.search).get("models") !== "classic";
}

let atlas: THREE.CanvasTexture | null = null;
let uses = 0;
export const glyphs = "0123456789ABCDEF{}[]<>=+/|:;#*._-abcdefghijklmnopqrstuvwxyz?%&()GHIJKLMNOPQRSTUVWXYZ^";
export function releaseAtlas(map: THREE.CanvasTexture) {
  if (--uses === 0) { map.dispose(); atlas = null; }
}
export function acquireAtlas() {
  if (!atlas) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 192;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#fff";
    g.font = 'bold 29px Consolas, "Courier New", monospace';
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (let i = 0; i < glyphs.length; ++i) {
      g.fillText(glyphs[i], (i % 16) * 32 + 16, Math.floor(i / 16) * 32 + 16);
    }
    atlas = new THREE.CanvasTexture(c);
    atlas.generateMipmaps = true;
    atlas.minFilter = THREE.LinearMipmapLinearFilter;
    atlas.magFilter = THREE.LinearFilter;
  }
  ++uses;
  return atlas;
}

// Keep the recessed texture aligned with the model. The independent edge
// lettering below follows the geometry instead of snapping to this grid.
function bindGrid(material: THREE.ShaderMaterial, anchor: THREE.Object3D) {
  const grid = new THREE.Vector4();
  const origin = new THREE.Vector3();
  const viewport = new THREE.Vector2();
  material.uniforms.typeGrid = { value: grid };

  material.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(viewport);
    origin.setFromMatrixPosition(anchor.matrixWorld).project(camera);
    const dpr = renderer.getPixelRatio();
    const w = Math.round(6 * dpr), h = Math.round(10 * dpr);
    grid.set(Math.round((origin.x+1)*viewport.x*.5-w*.5),
             Math.round((origin.y+1)*viewport.y*.5-h*.5), w, h);
  };
}

const glyphId = (c: string) => glyphs.indexOf(c).toFixed(1);
const typeset = /* glsl */ `
uniform sampler2D atlas;
uniform vec4 typeGrid;
float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float letterAt(vec2 grid) {
  vec2 cell = floor(grid);
  float col = mod(cell.x + 2. + floor(cell.y)*2.,6.);
  float format = mod(cell.y,3.);
  float t = hash(cell + vec2(27.,83.));
  float digit = floor(t*16.);
  float binary = floor(t*2.);
  float glyph = format < .5 ? (col < .5 ? 0. : col < 1.5 ? ${glyphId('x')} : digit) :
       format < 1.5 ? (col < .5 ? ${glyphId('{')} : col > 4.5 ? ${glyphId('}')} : binary) :
       (col < .5 ? ${glyphId('=')} : col < 1.5 ? ${glyphId('>')} : digit);
  vec2 uv = (vec2(mod(glyph,16.),5.-floor(glyph/16.)) +
      vec2(.5 + (fract(grid.x)-.5)*.575,fract(grid.y))) / vec2(16.,6.);
  return smoothstep(.095,.76,textureLod(atlas,uv,clamp(log2(28./typeGrid.w),0.,2.)).a);
}
`;
const vert = /* glsl */ `
varying vec3 viewNormal;
void main() {
  viewNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
}
`;
const frag = /* glsl */ `
${typeset}
uniform vec3 paper;
uniform vec3 ink;
uniform vec3 lowInk;
uniform vec3 seal;
uniform float focus;
uniform float alpha;
uniform float phase;
varying vec3 viewNormal;
void main() {
  vec2 grid = (gl_FragCoord.xy - typeGrid.xy) / typeGrid.zw;
  vec3 n = normalize(viewNormal);
  vec3 light = normalize(vec3(-.54,.73,.78));
  float shade = max(.0,dot(n,light));
  float r = hash(floor(grid));
  float signal = 1. - smoothstep(.018,.16,abs(fract(grid.y*.053-phase)-.52));
  vec3 pigment = mix(lowInk,ink,.23 + .69*(1.-shade) + .06*signal);
  pigment = mix(pigment,seal,step(.94,r) * (.18+.42*focus));
  // A recessed, very light code grain gives the planes direction without
  // drawing a block of text over the silhouette. Balance linear light at night.
  float daylight = step(.25,paper.r);
  float slope = 1.-shade;
  float pattern = mix(.033,.16,daylight) * (.40+.88*slope+.27*signal);
  // Quiet paper facets, with a dark-to-light inversion at night. A narrow
  // edge reflection shows the silhouette when a face turns away.
  float lip = pow(1.-min(1.,abs(n.z)),3.);
  float value = mix(shade,slope,daylight);
  float window = pow(max(.0,dot(n,normalize(light+vec3(0.,0.,1.)))),24.);
  vec3 alloy = mix(vec3(.15,.21,.228),vec3(.059,.103,.109),daylight);
  vec3 base = mix(paper,alloy,mix(.23,.55,daylight)*(.16+.84*value+.10*lip)*alpha);
  base += vec3(.059,.067,.070)*window*alpha;
  vec3 tone = mix(base,pigment,letterAt(grid)*alpha*pattern);
  gl_FragColor = vec4(tone,1.);
  #include <colorspace_fragment>
}
`;

export function makeCodeFace(anchor: THREE.Object3D) {
  const map = acquireAtlas();
  if (!map) return null;
  const letters = glyphSurfaceEnabled();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      atlas: { value: map },
      paper: { value: new THREE.Color() },
      ink: { value: new THREE.Color() },
      lowInk: { value: new THREE.Color() },
      seal: { value: new THREE.Color() },
      focus: { value: 0 },
      alpha: { value: 1 },
      phase: { value: 0 },
    },
    vertexShader: vert,
    fragmentShader: letters ? typeset + glyphModules : frag,
    transparent: letters,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 2.2,
    polygonOffsetUnits: 2.2,
    side: THREE.FrontSide,
  });
  bindGrid(material, anchor);
  return {
    material,
    theme(paper: number, ink: number, low: number, seal: number) {
      material.uniforms.paper.value.setHex(paper);
      material.uniforms.ink.value.setHex(ink);
      material.uniforms.lowInk.value.setHex(low);
      material.uniforms.seal.value.setHex(seal);
    },
    state(phase: number, opacity: number, hot: boolean) {
      material.visible = opacity > .2;
      material.uniforms.phase.value = phase;
      material.uniforms.alpha.value = opacity;
      material.uniforms.focus.value = hot ? 1 : 0;
    },
    dispose() {
      material.dispose();
      releaseAtlas(map);
    },
  };
}

// A stroke is a narrow screen-space text ribbon along the original 3-D edge.
// Each independently rotating pivot owns one indexed batch, not one draw per
// line. Its endpoints keep their camera depth so the far side is occluded.
const strokeVertex = /* glsl */ `
attribute vec3 other;
attribute vec3 detail;
uniform vec4 screen; // drawing buffer xy, pixel ratio, type size in CSS px
varying vec2 cell;
varying vec3 style;
void main() {
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  vec4 q = projectionMatrix * modelViewMatrix * vec4(other, 1.);
  if (min(p.w, q.w) < .01) { gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 v = p.xyz / p.w;
  vec2 delta = (q.xy / q.w - v.xy) * (.5 - uv.x) * screen.xy;
  float len = max(length(delta), .001);
  vec2 axis = delta / len;
  // A receding stroke should lose visual weight before its letters collide.
  float z = (modelViewMatrix * vec4(position,0.)).z / length(modelViewMatrix[0].xyz);
  float fore = smoothstep(-.74,.69,z);
  float em = screen.w * screen.z * (1. - .13*detail.z) * (.84+.19*fore);
  vec2 normal = vec2(-axis.y, axis.x);
  // No lattice snap: moving one vertex a fraction of a pixel simply moves
  // the string with it. Keep a constant font size while the edge turns.
  v.xy += normal * (2.*uv.y - 1.) * em / screen.xy;
  v.z -= em * abs(projectionMatrix[3][2]) / (screen.y * projectionMatrix[1][1] * p.w);
  gl_Position = vec4(v, 1.);
  float run = len / (.59 * em);
  cell = vec2((uv.x - .5) * run + detail.x + .5, uv.y);
  style = vec3(detail.y * (.33+.51*fore) * smoothstep(.24,.83,run), detail.z, log2(28./em));
}
`;
const strokeFragment = (letters: boolean) => /* glsl */ `
uniform sampler2D atlas;
uniform vec3 pigment;
uniform vec3 orbit;
uniform float opacity;
varying vec2 cell;
varying vec3 style;
void main() {
  // Two short ASCII alphabets, baked into the same atlas as the faces.
  int i = int(mod(floor(cell.x), 12.));
  const float edges[12] = float[12](${Array.from("1:.-+:-1=+0:",glyphId).join(",")});
  const float track[12] = float[12](${Array.from("+.:1-:-:..-0",glyphId).join(",")});
  float id = style.y > .5 ? track[i] : edges[i];
  vec2 uv = (vec2(mod(id,16.),5.-floor(id/16.)) +
       vec2(.5 + (fract(cell.x)-.5)*.57,cell.y)) / vec2(16.,6.);
  float a = textureLod(atlas,uv,clamp(style.z,0.,2.)).a;
  // At the size of the outer stations, punctuation alone breaks into
  // unrelated specks. Keep a subdued, subpixel seam on each real edge
  // in the existing batch; the orbit stays more open than the silhouette.
  float halfWidth = clamp(.65*fwidth(cell.y),.035,.115);
  float seam = 1.-smoothstep(.0,halfWidth,abs(cell.y-.5));
  float mark = ${letters ? "smoothstep(.055,.67,a) * .96" : "smoothstep(.085,.75,a) * .65"};
  float mask = max(mark,seam*mix(${letters ? ".14,.07" : ".77,.28"},style.y)) * style.x;
  if (mask < .025) discard;
  gl_FragColor = vec4(mix(pigment,orbit,style.y), mask*opacity);
  #include <colorspace_fragment>
}
`;

export function makeCodeStrokes(
  lines: readonly THREE.Line[],
  anchor: THREE.Object3D,
  pivots: readonly THREE.Object3D[] = [],
  typeSize = 7.1,
) {
  const map = acquireAtlas();
  if (!map) return null;
  const screen = new THREE.Vector4(), viewport = new THREE.Vector2();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      atlas: { value: map }, screen: { value: screen },
      pigment: { value: new THREE.Color() }, orbit: { value: new THREE.Color() },
      opacity: { value: 1 },
    },
    vertexShader: strokeVertex, fragmentShader: strokeFragment(glyphSurfaceEnabled()),
    transparent: true, depthWrite: false,
  });
  material.onBeforeRender = renderer => {
    renderer.getDrawingBufferSize(viewport);
    const dpr = renderer.getPixelRatio();
    screen.set(viewport.x, viewport.y, dpr, typeSize + (viewport.x > 760*dpr ? 1.2 : 0));
  };
  const entries = lines.map(line => ({line, previous: line.visible}));
  const groups = new Map<THREE.Object3D, THREE.Line[]>();
  for (const line of lines) {
    if (!line.parent || !line.visible) continue;
    let pivot = line.parent;
    while (pivot.parent && pivot !== anchor && !pivots.includes(pivot)) pivot = pivot.parent;
    if (!groups.has(pivot)) groups.set(pivot, []);
    groups.get(pivot)!.push(line);
  }
  const batches: THREE.Mesh[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), transform = new THREE.Matrix4();
  for (const [pivot, parts] of groups) {
    const pos: number[] = [], other: number[] = [], uv: number[] = [];
    const detail: number[] = [], indices: number[] = [];
    for (const line of parts) {
      // Only bake static transforms; the pivot itself remains live.
      transform.identity();
      for (let obj: THREE.Object3D | null = line; obj && obj !== pivot; obj = obj.parent) {
        obj.updateMatrix();
        transform.premultiply(obj.matrix);
      }
      const src = line.geometry.getAttribute('position'), index = line.geometry.getIndex();
      const n = index?.count ?? src.count;
      const segments = (line as THREE.LineSegments).isLineSegments;
      const ring = !segments && n >= 20;
      const dashed = (line.material as THREE.LineDashedMaterial).isLineDashedMaterial;
      // Keep the original circle samples; group short chords so each section
      // can carry several letters even on the smallest portrait viewport.
      const step = segments ? 2 : ring ? Math.max(1, Math.round((n-1)/21)) : 1;
      for (let i = 0; i+1 < n; i += step) {
        const j = segments ? i+1 : Math.min(i+step,n-1);
        a.fromBufferAttribute(src, index ? index.getX(i) : i).applyMatrix4(transform);
        b.fromBufferAttribute(src, index ? index.getX(j) : j).applyMatrix4(transform);
        // Very short bevels collapse into ink blobs. Omit them, not the
        // silhouette or the independent orbital band.
        if (a.distanceToSquared(b) < (segments ? .023 : .00001)) continue;
        const k = pos.length / 3;
        for (let corner = 0; corner < 4; ++corner) {
          const x = corner & 1;
          (x ? b : a).toArray(pos,pos.length);
          (x ? a : b).toArray(other,other.length);
          uv.push(x,corner >> 1);
          detail.push((k / 4 * 7) % 12, dashed ? .46 : 1, ring ? 1 : 0);
        }
        indices.push(k,k+1,k+2, k+2,k+1,k+3);
      }
    }
    if (!indices.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute("other",new THREE.Float32BufferAttribute(other,3));
    geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
    geo.setAttribute("detail",new THREE.Float32BufferAttribute(detail,3));
    geo.setIndex(indices);
    const mesh = new THREE.Mesh(geo, material);
    mesh.renderOrder = 4;
    mesh.visible = false;
    pivot.add(mesh);
    batches.push(mesh);
  }
  let active = false;
  return {
    theme(pigment: number, orbit = pigment) {
      material.uniforms.pigment.value.setHex(pigment);
      material.uniforms.orbit.value.setHex(orbit);
    },
    state(opacity: number) {
      material.uniforms.opacity.value = opacity;
    },
    show(next: boolean) {
      if (next === active) return;
      active = next;
      for (const mesh of batches) mesh.visible = next;
      for (const {line,previous} of entries) line.visible = !next && previous;
    },
    dispose() {
      this.show(false);
      for (const mesh of batches) { mesh.removeFromParent(); mesh.geometry.dispose(); }
      material.dispose();
      releaseAtlas(map);
    },
  };
}
