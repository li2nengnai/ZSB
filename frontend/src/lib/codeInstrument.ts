import * as THREE from "three";
import type { CrystalMorphology } from "./crystalThree";
import { makeInstrumentRelief } from "./instrumentRelief";
import { acquireAtlas, glyphs, releaseAtlas } from "./crystalCodeFace";

type Role = "core" | "octa" | "icosa" | "obelisk" | "dodeca";
type XYZ = [number, number, number];

// Hand-set, in model units. All visible strokes are printable ASCII, including
// the minute marks, star sights, page folds, register lines and coordinate axes.
// A negative glyph ID is an unprinted circular paper mask.
const { PI, sin, cos } = Math;
const turn = 2 * PI;
const ink = 0, accent = 1, brass = 2, red = 3, paper = 4;

const vertex = /* glsl */ `
attribute vec4 letter; // index, em, baseline angle, ink density
attribute vec3 plate;  // ink index, moving part, bearing
uniform float angle;
uniform vec3 inks[5];
varying vec4 pigment;
varying vec2 at;
varying float symbol;
mat2 rot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
void main() {
  vec3 p = position;
  float base = letter.z;
  float density = letter.w;
  float scale = length(modelViewMatrix[0].xyz);
  float yaw = modelViewMatrix[0].z / scale;
  float pitch = modelViewMatrix[1].z / scale;
  float t = angle;
  // The lettering stays readable from behind. Local relief follows the
  // orbital camera, rather than mirroring the inscriptions at 180 degrees.
  if (plate.y == 1.) {
    // Polar vernier. Baseline and registration turn as one.
    p.xy = rot(-t) * p.xy;
    base -= t;
  } else if (plate.y == 2.) {
    // Star cage: the near and far meridians exchange places.
    p.xz = rot(2.*t+.26*yaw) * p.xz;
    p.xy = rot(.29) * p.xy;
    density *= smoothstep(-1.,.55,p.z)*.84+.16;
  } else if (plate.y == 3.) {
    // Slanted ecliptic.
    p.xz = rot(-3.*t) * p.xz;
    p.yz = rot(.30+.08*sin(2.*t)) * p.yz;
    p.xy = rot(-.31) * p.xy;
    density *= .65+.31*p.z;
  } else if (plate.y == 4.) {
    p.xz = rot(.21*sin(3.*t)+.27*yaw) * p.xz;
    p.yz = rot(.10*sin(2.*t)+.17*pitch) * p.yz;
  } else if (plate.y == 5.) {
    // Each sheet rolls about the book spine, independently of its mate.
    float lift = (.5-.5*cos(4.*t+plate.z)) * .24;
    p.y += lift*abs(p.x);
    p.z += lift*abs(p.x)*.6;
    base += sign(p.x)*lift*.62;
  } else if (plate.y == 6.) {
    p.y += .10 * sin(4.*t + plate.z);
  }
  // Apply a small camera-dependent parallax to each folio, using its actual
  // 3-D depth. All marks in a sculpture share one indexed draw.
  p.xy += vec2(yaw,pitch-.28) * p.z * .12;
  vec3 center = modelViewMatrix[3].xyz + scale*p;
  center.xy += rot(base) * ((uv-.5) * letter.y * scale);
  gl_Position = projectionMatrix * vec4(center,1.);
  symbol = letter.x;
  pigment = vec4(inks[int(plate.x)],density);
  at = uv;
}
`;

const fragment = /* glsl */ `
uniform sampler2D atlas;
uniform float alpha;
varying vec4 pigment;
varying vec2 at;
varying float symbol;
void main() {
  float mask;
  if (symbol < 0.) {
    float d = length(at-.5);
    mask = 1.-smoothstep(.5-fwidth(d),.5,d);
  } else {
    // Restore the exact integer after perspective interpolation, notably
    // for the first column of each atlas row (hyphen, W, ...).
    float id = floor(symbol+.5);
    vec2 tile = vec2(mod(id,16.),5.-floor(id/16.));
    float a = texture2D(atlas,(tile+at)/vec2(16.,6.)).a;
    mask = smoothstep(.043,.74,a);
  }
  if (mask < .025) discard;
  gl_FragColor = vec4(pigment.rgb,mask*pigment.a*alpha);
  #include <colorspace_fragment>
}
`;

function engraving(role: Role) {
  const pos: number[] = [], uv: number[] = [], print: number[] = [];
  const plates: number[] = [], indices: number[] = [];
  const mark = (p: XYZ, ch: string, em: number, color = ink, strength = 1,
    angle = 0, motion = 0, bearing = 0) => {
    if (ch === " ") return;
    const k = pos.length / 3, id = ch === "" ? -1 : glyphs.indexOf(ch);
    if (ch && id === -1) throw new Error("Missing survey glyph: " + ch);
    for (let v = 0; v < 4; ++v) {
      pos.push(...p);
      uv.push(v & 1, v >> 1);
      print.push(id,em,angle,strength);
      plates.push(color,motion,bearing);
    }
    indices.push(k,k+1,k+2, k+2,k+1,k+3);
  };
  const run = (p: XYZ, text: string, em: number, col = ink, strength = 1, angle = 0,
    motion = 0, spacing = .565) => {
    for (let i = 0; i < text.length; ++i) {
      const dx = (i - (text.length-1)*.5)*em*spacing;
      mark([p[0]+dx*cos(angle),p[1]+dx*sin(angle),p[2]],text[i],em,col,strength,angle,motion);
    }
  };
  const rule = (a: XYZ, b: XYZ, text: string, count: number, em: number,
    col = ink, strength = 1, motion = 0, upright = false, bearing = 0) => {
    const dx = b[0]-a[0], dy = b[1]-a[1], dz = b[2]-a[2];
    const angle = upright ? 0 : Math.atan2(dy,dx) - (dx < 0 ? PI : 0);
    for (let i = 0; i < count; ++i) {
      const t = (i+.5)/count;
      mark([a[0]+t*dx,a[1]+t*dy,a[2]+t*dz],text[i%text.length],em,col,strength,angle,motion,bearing);
    }
  };

  if (role === "core") {
    // A dark reverse-print dial. The lower ring is a stationary chapter ring,
    // the fine brass dial counter-rotates against the meridians and sight.
    // The metal and mineral facets below provide depth and occlusion.
    for (let i = 0; i < 84; ++i) {
      const a = turn*i/84, major = i%7 === 0;
      const r = major ? 1.42 : 1.415;
      mark([r*cos(a),r*sin(a),-.38],major ? "+" : "|",
        major ? .276 : i%7 === 3 ? .164 : .113,major ? red : ink,major ? 1 : .81,a-PI/2);
    }
    for (let i = 0; i < 12; ++i) {
      const a = PI/2-turn*i/12;
      run([1.203*cos(a),1.203*sin(a),-.32],String(i*2).padStart(2,"0"),.181,
        i%3 === 0 ? red : ink,.96,a-PI/2,1);
    }
    for (let i = 0; i < 60; ++i) {
      const a = turn*i/60;
      mark([1.023*cos(a),1.023*sin(a),-.28],i%5 === 0 ? "|" : "-",
        .155,brass,i%5 === 0 ? 1 : .80,a-PI/2,1);
    }
    for (let m=0;m<12;m++) {
      const a = turn*m/12;
      for (let j=-8;j<=8;j++) {
        const b = j*PI/20, r = .885*cos(b);
        mark([r*cos(a),.885*sin(b),r*sin(a)],j%4 === 0 ? "+" : "01:"[(m+j+9)%3],
          .158, j%4 === 0 ? brass : paper,.87,0,2);
      }
    }
    for (let i=0;i<72;++i) {
      const a=turn*i/72;
      mark([1.78*cos(a),0,1.78*sin(a)],i%9 === 0 ? "+" : "./.1:0-"[i%7],
        i%9 === 0 ? .28 : .19, i%9 === 0 ? red : brass,.93,0,3);
    }
    mark([1.78,0,0],"*",.44,red,1,0,3);
    mark([0,0,.975],"",.895,ink,.95);
    run([0,.01,1],"500",.48,paper,1);
    run([0,.375,1],"+",.26,red,1);
    run([0,-.34,1],"---",.19,brass,1);
    for (let i=0;i<4;++i) {
      const a = PI*.5*i;
      mark([1.625*cos(a),1.625*sin(a),0],i===1?"^":"+",i===1 ? .36 : .216,i===1?red:ink,.96);
    }
  } else if (role === "octa") {
    // Calculus: a ruled rhombic crystal and a travelling graph.
    const top: XYZ = [0,1.13,0], base: XYZ = [0,-1.14,0];
    for (let i=0;i<4;++i) {
      const a = turn*i/4+.48;
      const q: XYZ = [.76*cos(a),.02,.76*sin(a)];
      rule(top,q,"--+---",11,.265,ink,.73+.20*cos(a)*cos(a),4);
      rule(base,q,"---+--",11,.265,ink,.73+.20*cos(a)*cos(a),4);
      mark(q,"+",.27,accent,.94,0,4);
    }
    for (let i=-3;i<=3;++i) {
      if (i === 0) continue;
      const y = i*.225, w = .81*(1-Math.abs(y)/1.18);
      rule([-w,y,0],[w,y,0],"=.",Math.round(10*w),.20,accent,.47,4);
    }
    for (let i=0;i<25;i++) {
      const x = (i-12)/11, y = .46*sin(x*4.65);
      mark([x,y,.7],i%6===0?"+":"o",i%6===0?.24:.138,red,1,0,6,-x*2);
    }
    mark([0,-.05,.96],"",.657,paper,.90);
    run([0,-.05,1],"d/dx",.31,ink,1);
    mark(top,"+",.30,red,1,0,4);
    mark(base,"+",.30,ink,1,0,4);
  } else if (role === "icosa") {
    // Information technology: an isometric binary die with addressing pins.
    const at = (a:number,b:number,h:number): XYZ =>
      [.78*(a-b),.4*(a+b-1)+h-.48,.47*(2-a-b)];
    for (let row=0;row<5;++row) {
      const t=(row+.5)/5;
      for (const side of [0,1]) {
        const a=side ? at(0,0,t) : at(1,0,t);
        const b=side ? at(0,1,t) : at(0,0,t);
        rule(a,b,["01011","11001","00110","10011","10110"][row],5,
          .232, side ? ink : accent,side ? .94 : .72,4);
        const end=side ? at(0,1,t) : at(1,0,t);
        mark([end[0]*1.17,end[1],end[2]],"-",.249,accent,.94,0,4);
      }
    }
    for(const h of [0,1]) for(const s of [0,1]) {
      rule(at(0,0,h),at(1-s,s,h),"-",7,.21,ink,.93,4);
      if(h) rule(at(1-s,s,h),at(1,1,h),"-",7,.21,accent,.98,4);
    }
    for (const [a,b] of [[1,0],[0,1],[0,0]]) {
      rule(at(a,b,0),at(a,b,1),"|",5,.216,ink,.9,4,true);
      mark(at(a,b,1),"+",.23,brass,1,0,4);
    }
    run([0,.51,.48],"0x",.382,accent,1,0,4);
    mark(at(1,1,1),"*",.254,red,1,0,4);
  } else if (role === "obelisk") {
    // Politics: a bracketed stele, tiered lintel, three ruled plinths.
    const apex: XYZ = [0,1.10,0];
    for (const side of [-1,1]) {
      const q: XYZ = [side*.56,.72,0];
      rule(q,apex,"=-=",5,.232,red,1,4);
      rule([side*.44,.48,0],[side*.44,-.51,0],"|",5,.215,ink,.95,4,true);
      rule([side*.59,.53,-.26],[side*.59,-.55,-.26],side<0?"[":"]",4,.22,red,.74,4,true);
    }
    mark(apex,"*",.26,red,1,0,4);
    run([0,.65,.12],"[===]",.39,red,.96);
    run([0,.30,.2],"[I]",.254,ink,.9);
    run([0,.03,.2],"II",.26,red,1);
    run([0,-.27,.2],"III",.24,ink,.93);
    for (let j=0;j<3;++j) {
      const w = .49+j*.147;
      rule([-w,-.552-.16*j,.12],[w,-.552-.16*j,.12],j===0?"=":"-",8+2*j,.237,j!==1?red:ink,1,4);
    }
  } else {
    // English: mirrored codex wings. Each line of type is set on the page,
    // not clipped through a generic model or flipped with the viewpoint.
    for (const s of [-1,1]) {
      const inner: XYZ=[0,.31,.18], outer: XYZ=[s*1.05,.62,-.12];
      const foot: XYZ=[0,-.60,.18], corner: XYZ=[s*1.05,-.31,-.12];
      rule([0,-.77,.0],[s*1.14,-.455,-.26],"_",9,.224,red,.9);
      rule([s*1.14,-.455,-.26],[s*1.14,.45,-.26],"|",5,.181,red,.8,0,true);
      rule(foot,corner,"-",8,.219,ink,.86,5,false,s);
      rule(inner,outer,"-",8,.219,ink,.96,5,false,s);
      rule(corner,outer,"|",5,.18,ink,.8,5,true,s);
      for(let j=0;j<2;j++) {
        const p: XYZ = [s*.52,-.086-j*.205,.11];
        run(p,s<0 ? ["READ","LINE"][j] : ["WORD","TEXT"][j],.233,
          ink,j ? .69 : .9,s*.27);
      }
      run([s*.51,.226,.11],s<0?"Aa":"Bb",.397,accent,1,s*.27);
    }
    rule([0,-.72,.22],[0,.36,.22],"|",6,.217,ink,.86,0,true);
  }
  const geom = new THREE.BufferGeometry();
  geom.setIndex(indices);
  geom.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geom.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geom.setAttribute("letter",new THREE.Float32BufferAttribute(print,4));
  geom.setAttribute("plate",new THREE.Float32BufferAttribute(plates,3));
  return geom;
}

export function makeCodeInstrument(kind: CrystalMorphology, root: THREE.Object3D) {
  if (kind!=="core" && kind!=="octa" && kind!=="icosa" && kind!=="obelisk" && kind!=="dodeca") return null;
  const texture = acquireAtlas();
  if (!texture) return null;
  const inks = Array.from({length:5},()=>new THREE.Color());
  const material = new THREE.ShaderMaterial({
    uniforms: { atlas:{value:texture}, inks:{value:inks}, alpha:{value:1}, angle:{value:0} },
    vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite:false,
  });
  const mesh = new THREE.Mesh(engraving(kind),material);
  mesh.renderOrder = kind==="core" ? 8 : 6;
  mesh.visible = false;
  root.add(mesh);
  const relief = makeInstrumentRelief(kind,root);
  return {
    show(active:boolean) { mesh.visible=active; relief.show(active); },
    theme(dark:boolean) {
      relief.theme(dark);
      const dye = kind==="core" ? (dark ? 0xe6be77 : 0x1b3437) :
        kind==="icosa" ? (dark ? 0x93d4c5 : 0x16615d) :
        kind==="dodeca" ? (dark ? 0xf4c67b : 0x89451d) :
        dark ? 0xc5dedc : 0x1b5558;
      const colors = [
        kind==="core" ? (dark ? 0xf0d39e : 0x1b3336) : (dark ? 0xf4e9d7 : 0x322821),
        dye, dark ? 0xba6b30 : 0xc68b3b, dark ? 0xff9573 : 0xb73722,
        dark ? 0x161411 : 0xf3ead9,
      ];
      inks.forEach((c,i)=>c.setHex(colors[i]));
    },
    state(phase:number,opacity:number) {
      relief.state(phase,opacity);
      material.uniforms.angle.value=turn*phase;
      material.uniforms.alpha.value=opacity;
    },
    dispose() { relief.dispose(); mesh.removeFromParent(); mesh.geometry.dispose(); material.dispose(); releaseAtlas(texture); },
  };
}
