import * as THREE from "three";
import { makeFullInstrument } from "./fullInstrument";
import { engraveFocus, focusPalette } from "./focusInstruments";
import type { CrystalMorphology } from "./crystalThree";
import { acquireAtlas, glyphs, releaseAtlas, glyphSurfaceEnabled } from "./crystalCodeFace";
import { glyphModel } from "./glyph-nodes.js";

type Role = "core" | "octa" | "icosa" | "obelisk" | "dodeca";
type XYZ = [number, number, number];
const turn = 2 * Math.PI;
const ink = 0;

// One indexed batch per instrument. Each quad is a single printed character.
// The 3-D pivots move the anchors, never the texture or a filled backing plate.
const vertex = /* glsl */ `
attribute vec4 letter;  // atlas index, em, baseline angle, weight
attribute vec3 plate;   // ink, motion, local phase
uniform vec3 inks[5];
uniform vec2 readingWindow;
uniform float angle;
uniform float night;
varying vec4 pigment;
varying vec2 at;
varying float symbol;
varying float gleam;
mat2 rot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
void main() {
  vec3 p = position;
  float base = letter.z, density = letter.w;
  float scale = length(modelViewMatrix[0].xyz);
  vec2 tilt = vec2(modelViewMatrix[0].z,modelViewMatrix[1].z) / scale;
  float t = angle, motion = plate.y;

  if (motion == 1.) {
    // Separate vernier advances under the fixed bearings.
    p.xy = rot(-t) * p.xy;
    base -= t;
  } else if (motion == 2.) {
    p.xz = rot(2.*t+.35*tilt.x) * p.xz;
    p.yz = rot(.12+.10*tilt.y) * p.yz;
    p.xy = rot(.23) * p.xy;
    // Hidden hemisphere. Thin the converging cells near the limb.
    density *= smoothstep(.01,.47,p.z);
  } else if (motion == 3.) {
    p.xz = rot(-3.*t) * p.xz;
    p.yz = rot(.34+.05*sin(2.*t)) * p.yz;
    p.xy = rot(-.39) * p.xy;
    // The far orbit disappears behind the globe. No coloured depth mask.
    float rim = smoothstep(.98,1.24,length(p.xy));
    density *= mix(.58*rim,1.,smoothstep(-.23,.23,p.z));
    // Let the fixed brass scale read through the moving path.
    density *= .16+.84*smoothstep(.09,.23,abs(length(p.xy)-1.245));
  } else if (motion == 4.) {
    p.xz = rot(.125*sin(3.*t)+.19*tilt.x) * p.xz;
    p.yz = rot(.062*sin(2.*t)+.12*(tilt.y-.28)) * p.yz;
  } else if (motion == 5.) {
    // Letter loops flex around a fixed crossing, without stretching glyphs.
    float lift = .061*sin(4.*t - 2.7*p.x);
    p.y += lift*abs(p.x);
    p.z += .074*sin(3.*t+p.x);
    base += lift*.57;
  } else if (motion == 6.) {
    p.y += .085*sin(4.*t - p.x*2.);
  }
  // Reserve the reading windows in the projected type, leaving real gaps.
  if (motion == 2. || motion == 3.) {
    density *= smoothstep(.96,1.22,length(p.xy/readingWindow));
  } else if (motion == 6.) {
    density *= smoothstep(.94,1.18,length(p.xy/vec2(.44,.20)));
  }
  // A narrow moving glint on existing glyphs, no fullscreen bloom pass.
  float sweep = (motion == 2. || motion == 3. || motion == 1.)
    ? atan(p.y,p.x)/6.2831853 : p.y*.30+.06*p.x+plate.z;
  float pulse = 1.-smoothstep(.0,.064,abs(fract(sweep-7.*t/6.2831853+.5)-.5));
  vec3 dye = inks[int(plate.x)];
  float key = plate.x == 3. ? 1. : plate.x == 2. ? .45 : 0.;
  gleam = night * (.19*key + .48*pulse);
  dye = mix(dye,inks[0],.33*pulse);
  dye *= 1.+night*(.28*pulse+.07*key);
  vec3 origin = modelViewMatrix[3].xyz;
  // Converge along the ray to the node, not the screen centre. This keeps
  // the binary faces registered even when the node sits at the viewport edge.
  vec3 center = origin * (1.+p.z*scale/min(-.01,origin.z));
  center.xy += scale*(p.xy + rot(base)*((uv-.5)*letter.y));
  gl_Position = projectionMatrix * vec4(center,1.);
  at = uv;
  symbol = letter.x;
  pigment = vec4(dye,density);
}
`;

const fragment = /* glsl */ `
uniform sampler2D atlas;
uniform float alpha;
varying vec4 pigment;
varying vec2 at;
varying float symbol;
varying float gleam;
void main() {
  float id = floor(symbol+.5);
  vec2 tile = vec2(mod(id,16.),5.-floor(id/16.));
  vec2 uv = (tile+at)/vec2(16.,6.);
  float mask = smoothstep(.078,.736,texture2D(atlas,uv,-.28).a);
  if (gleam > .03) {
    // Stay within this 32px cell, including at the coarser mip level.
    vec2 softUV = (tile+clamp(at,.14,.86))/vec2(16.,6.);
    float halo = textureLod(atlas,softUV,2.85).a;
    mask += (1.-mask)*halo*gleam;
  }
  float a = mask * pigment.a * alpha;
  if (a < .018) discard;
  gl_FragColor = vec4(pigment.rgb,a);
  #include <colorspace_fragment>
}
`;

function typeset(role: Role) {
  const pos: number[] = [], uv: number[] = [], print: number[] = [];
  const plates: number[] = [], indices: number[] = [];
  const mark = (p: XYZ, ch: string, em: number, color = ink, strength = 1,
    angle = 0, motion = 0, offset = 0) => {
    if (ch === " ") return;
    const k = pos.length / 3, id = glyphs.indexOf(ch);
    if (ch.length !== 1 || id < 0) throw new Error("Missing ASCII character: " + ch);
    for (let v = 0; v < 4; ++v) {
      pos.push(...p);
      uv.push(v & 1, v >> 1);
      print.push(id, em, angle, strength);
      plates.push(color, motion, offset);
    }
    indices.push(k,k+1,k+2, k+2,k+1,k+3);
  };
  engraveFocus(role, mark);
  const g = new THREE.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute("letter",new THREE.Float32BufferAttribute(print,4));
  g.setAttribute("plate",new THREE.Float32BufferAttribute(plates,3));
  return g;
}

export function makeCodeInstrument(kind: CrystalMorphology, root: THREE.Object3D, near = false) {
  if (kind!=="core" && kind!=="octa" && kind!=="icosa" && kind!=="obelisk" && kind!=="dodeca") return null;
  if (!near) {
    if (!glyphSurfaceEnabled()) return makeFullInstrument(kind, root);
    return glyphModel(kind, root, {
      Material: THREE.ShaderMaterial,
      Mesh: THREE.Mesh,
      Buffer: THREE.BufferGeometry,
      Attr: THREE.Float32BufferAttribute,
      Color: THREE.Color,
      openAtlas: acquireAtlas,
      closeAtlas: releaseAtlas,
      alphabet: glyphs,
    });
  }
  const texture = acquireAtlas();
  if (!texture) return null;
  const inks = Array.from({length:5},()=>new THREE.Color());
  const material = new THREE.ShaderMaterial({
    uniforms: {
      readingWindow:{value:new THREE.Vector2(.63,.47)},
      atlas:{value:texture}, inks:{value:inks}, alpha:{value:1}, angle:{value:0}, night:{value:0},
    },
    vertexShader:vertex, fragmentShader:fragment, transparent:true, depthWrite:false, depthTest:false,
  });
  const mesh = new THREE.Mesh(typeset(kind),material);
  mesh.renderOrder = kind==="core" ? 8 : 6;
  mesh.visible = false;
  root.add(mesh);
  return {
    show(active:boolean) { mesh.visible=active; },
    theme(dark:boolean) {
      const palette = focusPalette(kind,dark);
      inks.forEach((c,i)=>c.setHex(palette[i]));
      material.uniforms.night.value=dark ? 1 : 0;
    },
    state(phase:number,opacity:number) {
      material.uniforms.angle.value=turn*phase;
      material.uniforms.alpha.value=opacity;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
      releaseAtlas(texture);
    },
  };
}
