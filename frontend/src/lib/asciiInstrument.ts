import * as THREE from "three";
import type { CrystalMorphology } from "./crystalThree";
import { acquireAtlas, glyphs, releaseAtlas } from "./crystalCodeFace";

type Role = "core" | "octa" | "icosa" | "obelisk" | "dodeca";
type XYZ = [number, number, number];
const { PI, sin, cos } = Math;
const turn = 2 * PI;
const ink = 0, jade = 1, gold = 2, seal = 3, mist = 4;

// One indexed batch per instrument. Each quad is a single printed character.
// The 3-D pivots move the anchors, never the texture or a filled backing plate.
const vertex = /* glsl */ `
attribute vec4 letter;  // atlas index, em, baseline angle, weight
attribute vec3 plate;   // ink, motion, local phase
uniform vec3 inks[5];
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
    density *= smoothstep(.96,1.22,length(p.xy/vec2(.60,.32)));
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
  const run = (p: XYZ, text: string, em: number, color = ink, strength = 1,
    angle = 0, motion = 0, spacing = .56) => {
    for (let i = 0; i < text.length; ++i) {
      const dx = (i - (text.length-1)*.5)*em*spacing;
      mark([p[0]+dx*cos(angle),p[1]+dx*sin(angle),p[2]],text[i],em,color,strength,angle,motion);
    }
  };
  const rule = (a: XYZ, b: XYZ, text: string, count: number, em: number,
    color = ink, strength = 1, motion = 0, upright = false) => {
    const dx = b[0]-a[0], dy = b[1]-a[1], dz = b[2]-a[2];
    const angle = upright ? 0 : Math.atan2(dy,dx) - (dx < 0 ? PI : 0);
    for (let i = 0; i < count; ++i) {
      const t = (i+.5)/count;
      mark([a[0]+t*dx,a[1]+t*dy,a[2]+t*dz],text[i%text.length],em,color,strength,angle,motion);
    }
  };
  // 连续线：按线段长度自动补足字距（字距 = .55em），保证 ASCII 线条不出现断点。
  // 三件器物都靠它画闭合轮廓——之前手写 count 太少，线条缺字看起来就是"残缺"。
  const line = (a: XYZ, b: XYZ, em: number, color = ink, strength = 1, upright = false) => {
    const len = Math.hypot(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
    const n = Math.max(2, Math.round(len / (em * .55)) + 1);
    rule(a, b, upright ? "|" : "-", n, em, color, strength, 4, upright);
  };

  if (role === "core") {
    // Eight engraved bearings, with every other station left open for air.
    for (let i = 0; i < 80; ++i) {
      const a = PI/2 - turn*i/80;
      const major = i%10 === 0, half = i%5 === 0;
      const r = major ? 1.52 : 1.47;
      mark([r*cos(a),r*sin(a),-.16],major ? "+" : half ? "|" : ":",
        major ? .265 : half ? .214 : .168, major ? seal : gold, major ? 1 : .87, a-PI/2);
      if (major) {
        const label = String(i/10*3).padStart(2,"0");
        run([1.255*cos(a),1.255*sin(a),-.12],label,.218,ink,.98,0,0,.54);
      }
    }
    for (let i=0; i<52; i++) {
      const a=turn*i/52;
      mark([1.042*cos(a),1.042*sin(a),-.1],i%13===0 ? "+" : "-",
        i%13===0 ? .23 : .18, jade, i%13===0 ? 1 : .78, a-PI/2,1);
    }
    // Rotating latitude and longitude. Keep the poles sparse rather than
    // printing entire rows of binary digits into the same few pixels.
    for (let j=-5; j<=5; j++) {
      const b=j*PI/13, r=.928*cos(b);
      const n = Math.abs(j) > 3 ? 12 : 20;
      for (let i=0; i<n; i++) {
        const a=turn*i/n;
        const key = i%4 === 0;
        const ch = j===0 ? "+" : key ? "|" : "01:0+1"[(i+j+6)%6];
        mark([r*cos(a),.928*sin(b),r*sin(a)],ch,.194,
          key ? gold : (i+j)%3 ? jade : ink, key ? .98 : .78,0,2);
      }
    }
    // A tilted orbit and one red sight. The rear arc passes behind the sphere.
    for (let i=0; i<64; ++i) {
      const a=turn*i/64;
      if (i===1 || i===63) continue;
      mark([1.79*cos(a),0,1.79*sin(a)],i===0 ? "*" : i%8===0 ? "+" : "-:o.:"[i%5],
        i===0 ? .40 : i%8===0 ? .25 : .176, i%8===0 ? seal : gold,.96,0,3);
    }
    run([0,0,1.03],"500",.505,ink,1,0,0,.545);
    for (const s of [-1,1]) {
      mark([s*.515,0,1.02],s<0 ? "[" : "]",.295,gold,1);
      mark([0,s*1.672,0],s>0 ? "^" : "v",s>0 ? .34 : .22,s>0 ? seal : gold);
    }
  } else if (role === "octa") {
    // Calculus crystal. Receding ribs, fine latitude marks, then the front
    // ridge. Split the ridge for the derivative, as on the central globe.
    const tip: XYZ = [0,1.13,0], base: XYZ = [0,-1.13,0];
    for (const s of [-1,1]) {
      const corner: XYZ = [.62*s,0,0];
      rule(tip,corner,"---+---",9,.255,s<0 ? ink : jade,.97,4);
      rule(corner,base,"---+---",9,.255,s<0 ? jade : ink,.97,4);
      mark(corner,"+",.275,gold,1,0,4);
      for (let y=1; y<=3; ++y) {
        const w=.60*(1-y/5);
        rule([-w,.204*s*y,0],[w,.204*s*y,0],s<0 ? "10:" : ":01",6-y,.174,mist,.73,4,true);
      }
      const start: XYZ = [s*.18,s*.225,.50];
      rule(start,s>0 ? tip : base,"-:-+",6,.216,jade,.98,4);
      mark(s>0 ? tip : base,"+",.31,s>0 ? seal : ink,1,0,4);
    }
    for (let i=-11; i<=11; i++) {
      const x=i/10;
      mark([x,.49*sin(x*4.48),.78],i%5===0 ? "+" : "o",i%5===0 ? .232 : .15,seal,1,0,6);
    }
    run([0,0,.86],"d/dx",.315,ink);
  } else if (role === "icosa") {
    // 正二十面体（Ø.88）：闭合的六边形轮廓 + 内切八面体骨架 + 一条数据总线。
    // 轮廓必须首尾相接——上一版只画了下右和上左两条棱，看上去就是残片。
    const R = .88, rise = R * .866;
    const v: Record<string, XYZ> = {
      l: [-R, 0, 0], r: [R, 0, 0],
      tl: [-R / 2, rise, 0], tr: [R / 2, rise, 0],
      bl: [-R / 2, -rise, 0], br: [R / 2, -rise, 0],
    };
    const ring = [v.tr, v.r, v.br, v.bl, v.l, v.tl] as XYZ[];
    for (let i = 0; i < ring.length; ++i) {
      line(ring[i], ring[(i + 1) % ring.length], .17, ink, .96);
      mark(ring[i], "+", .20, gold, .96, 0, 4);
    }
    // 内切八面体投影：一圈内环，中心留给大字
    const inner = ring.map(([x, y]) => [x * .54, y * .54, -.16] as XYZ);
    for (let i = 0; i < inner.length; ++i) {
      line(inner[i], inner[(i + 1) % inner.length], .105, mist, .44);
    }
    // 中心大字：专业综合 150 分
    run([0, .05, .12], "150", .40, ink, 1, 0, 4, .54);
    // 数据总线移到下方，避免压字；两端 "|" 收口
    const bits = "1011001";
    for (let i = 0; i < bits.length; ++i) {
      mark([-.255 + i * .085, -.46, .10], bits[i], .145, i % 2 ? jade : ink, .92, 0, 4);
    }
    mark([-.325, -.46, .10], "|", .16, gold, .88, 0, 4);
    mark([.325, -.46, .10], "|", .16, gold, .88, 0, 4);
    run([-.52, .34, .08], "0x", .17, jade, .9, 0, 4, .58);
    run([.44, -.26, .08], "01", .155, mist, .8, 0, 4, .58);
    mark([0, .60, .12], "*", .19, seal, 1, 0, 4);
    // 每条外棱内侧补一排短刻，让轮廓有厚度
    for (let i = 0; i < ring.length; ++i) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      // 内缩一圈的第二道棱：单线在隐藏石膏体后会显得"空壳"
      line([a[0] * .94, a[1] * .94, -.05], [b[0] * .94, b[1] * .94, -.05], .11, mist, .42);
      const n = 6;
      for (let k = 1; k < n; ++k) {
        const t = k / n;
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        mark([x * .90, y * .90, -.08], ".", .08, mist, .42, 0, 4);
      }
    }
  } else if (role === "obelisk") {
    // 方尖圭表：与真实网格对齐——四棱柱身（下 ±.52 → 上 ±.35）、双尖顶、
    // 底部两级台阶基座（±.82 / ±.68）。轮廓闭合，碑面刻 100 分大字。
    const yb = -.66;                       // 碑身起脚（基座顶面）
    const halfBottom = .52, halfTop = .35, shoulder = .52, apex = 1.08;
    for (const [x0, y0, x1, y1] of [[-.82, -.94, .82, -.78], [-.68, -.78, .68, -.66]] as const) {
      line([x0, y0, 0], [x1, y0, 0], .17, ink, .92);
      line([x0, y1, 0], [x1, y1, 0], .17, ink, .92);
      line([x0, y0, 0], [x0, y1, 0], .17, ink, .92, true);
      line([x1, y0, 0], [x1, y1, 0], .17, ink, .92, true);
      mark([x0, y0, 0], "+", .19, gold, .95, 0, 4);
      mark([x1, y0, 0], "+", .19, gold, .95, 0, 4);
    }
    // 碑身两侧收分线（外缘墨线 + 内缩一圈的淡线，替代被隐藏的石膏体量）
    line([-halfBottom, yb, 0], [-halfTop, shoulder, 0], .17, ink, .96);
    line([halfBottom, yb, 0], [halfTop, shoulder, 0], .17, ink, .96);
    line([-halfBottom + .07, yb, .02], [-halfTop + .07, shoulder, .02], .12, mist, .44);
    line([halfBottom - .07, yb, .02], [halfTop - .07, shoulder, .02], .12, mist, .44);
    mark([-halfBottom, yb, 0], "+", .19, gold, .9, 0, 4);
    mark([halfBottom, yb, 0], "+", .19, gold, .9, 0, 4);
    // 锥顶：朱砂收口，肩线封口
    line([-halfTop, shoulder, 0], [0, apex, 0], .17, seal, .98);
    line([halfTop, shoulder, 0], [0, apex, 0], .17, seal, .98);
    line([-halfTop, shoulder, .01], [halfTop, shoulder, .01], .14, jade, .66);
    mark([0, apex, 0], "^", .215, seal, 1, 0, 4);
    const halfAt = (y: number) => halfBottom + (y - yb) * (halfTop - halfBottom) / (shoulder - yb);
    // 碑面横刻：每 .12 一道，大字上下留白
    for (let y = -.56; y <= .42; y += .12) {
      if (y > -.19 && y < .25) continue;
      const w = halfAt(y) * .82;
      line([-w, y, .03], [w, y, .03], .115, mist, .5);
    }
    // 碑面大字：公共必背 100 分
    run([0, .04, .09], "100", .42, ink, 1, 0, 4, .54);
    // 两侧量尺短刻
    for (const s of [-1, 1]) {
      for (let y = -.58; y <= .44; y += .085) {
        const w = halfAt(y);
        mark([s * (w - .08), y, .04], s < 0 ? ":" : ".", .095, mist, .46, 0, 4);
      }
    }
    mark([0, -.34, .07], "*", .19, seal, 1, 0, 4);
    run([-halfTop + .03, .44, .04], "01", .145, mist, .78, 0, 4, .58);
  } else {
    // A continuous written ligature. Two counter-running alphabets pass
    // over and under at the waist; the open counters carry the initials.
    for (const s of [-1,1]) {
      for (let i=0;i<26;i++) {
        const a = (i+.5)*PI/26;
        const x = s*1.064*sin(a);
        const y = s*.52*sin(2*a) + .15*x;
        const dx = s*1.064*cos(a), dy = s*1.04*cos(2*a)+.15*dx;
        const back = i >= 13;
        if (back && i>=25) continue;
        const tangent = Math.atan2(dy,dx) - (dx<0 ? PI : 0);
        const ch = i===12 || i===13 ? "|" : i%6===3 ? "+" : i%3===1 ? ":" : "-";
        mark([x,y,back ? -.2 : .24],i===0 ? "=" : ch,i===12||i===13 ? .199 : .242,
          i%6===3 ? seal : back ? jade : gold,back ? .86 : 1,
          ch==="|" ? 0 : tangent,5,i/26);
      }
      // A second, shorter, broken pen stroke tapers out before the join.
      for (let i=0;i<9;i++) {
        const a=.28+.114*i, x=1.162*s*sin(a);
        mark([x,s*.699*sin(2*a)+.15*x,.09],i===4 ? "*" : ".",
          i===4 ? .208 : .174,i===4 ? seal : ink,.86,0,5);
      }
      for (let i=0;i<6;i++) {
        const a=.24+.20*i;
        const x=s*.897*sin(a);
        mark([x,s*.384*sin(2*a)+.15*x,.20],i%3===0 ? ":" : ".",
          .17,gold,.86,0,5);
      }
      run([s*.603,s*.099,.31],s<0 ? "Aa" : "Zz",.397,ink,1,.15,5,.568);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute("letter",new THREE.Float32BufferAttribute(print,4));
  g.setAttribute("plate",new THREE.Float32BufferAttribute(plates,3));
  return g;
}

export function makeCodeInstrument(kind: CrystalMorphology, root: THREE.Object3D) {
  if (kind!=="core" && kind!=="octa" && kind!=="icosa" && kind!=="obelisk" && kind!=="dodeca") return null;
  const texture = acquireAtlas();
  if (!texture) return null;
  const inks = Array.from({length:5},()=>new THREE.Color());
  const material = new THREE.ShaderMaterial({
    uniforms: {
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
      const palette = dark
        ? [0xffedd0, 0x83ddce, 0xf4be6c, 0xff8867, 0x94b9bd]
        : [0x29231d, 0x095956, 0x89511c, 0xb32f20, 0x465e62];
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
