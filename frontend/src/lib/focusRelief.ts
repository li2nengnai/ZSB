import * as THREE from "three";
import { acquireAtlas, glyphs, releaseAtlas } from "./crystalCodeFace";
import { engraveFocus, focusPalette, type FocusKind } from "./focusInstruments";

/**
 * A camera relative to each station, not to the whole screen: moving from
 * tablet to phone never changes which facet faces the reader. Three rigid
 * layers allow the globe to spin inside its fixed compass and inclined orbit.
 * All positions, side walls, shadows and type are built once, in model units.
 */
const { sin, cos, PI } = Math, tau = PI * 2;
const ink = 0, tint = 1, brass = 2, red = 3, steel = 4;
const face = -1, stroke = -2;
type V = THREE.Vector3;
const point = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = point(1), Y = point(0, 1), Z = point(0, 0, 1);

class Press {
  positions: number[] = [];
  normals: number[] = [];
  style: number[] = [];
  coords: number[] = [];
  triangles: number[] = [];
  layer = 0;

  polygon(v: V[], hue: number, weight: number, mode = face, n?: V | V[]) {
    const first = this.positions.length / 3;
    n ??= v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
    for (let i = 0; i < v.length; i++) {
      v[i].toArray(this.positions, this.positions.length);
      (Array.isArray(n) ? n[i] : n).toArray(this.normals, this.normals.length);
      this.style.push(mode, hue, weight, this.layer);
      this.coords.push(+(i === 1 || i === 2), +(i >= 2));
      if (i > 1) this.triangles.push(first, first + i - 1, first + i);
    }
  }

  /** A physical rectangle on the face, not a label drawn on the screen. */
  quad(p: V, u: V, v: V, color: number, alpha: number, id: number, normal?: V) {
    const q = (x: number, y: number) => p.clone().addScaledVector(u, x).addScaledVector(v, y);
    this.polygon([q(-.5,-.5), q(.5,-.5), q(.5,.5), q(-.5,.5)], color, alpha, id, normal);
  }
  mark(p: V, symbol: string, em: number, color = ink, opacity = 1, u = X, v = Y, normal?: V) {
    const id = glyphs.indexOf(symbol);
    if (id < 0) throw new Error("Missing focus glyph: " + symbol);
    this.quad(p, u.clone().multiplyScalar(em), v.clone().multiplyScalar(em), color, opacity, id, normal);
  }
  word(p: V, text: string, em: number, color = ink, u = X, v = Y) {
    for (let i = 0; i < text.length; i++) {
      const dx = (i - (text.length - 1) / 2) * em * .56;
      this.mark(p.clone().addScaledVector(u, dx), text[i], em, color, 1, u, v);
    }
  }
  edge(a: V, b: V, width: number, hue: number, alpha: number, n = Z) {
    const axis = b.clone().sub(a);
    this.quad(a.clone().lerp(b, .5), axis, n.clone().cross(axis).setLength(width), hue, alpha, stroke, n);
  }
  sides(front: V[], back: V[], hue: number, strength: number) {
    for (let i = 0; i < front.length; i++) {
      const j = (i + 1) % front.length;
      this.polygon([front[i], front[j], back[j], back[i]], hue, strength);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute("detail", new THREE.Float32BufferAttribute(this.style, 4));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.coords, 2));
    g.setIndex(this.triangles);
    return g;
  }
}

const slots = [[-.46, -.259], [.811, 1.037]];

function globe(s: Press) {
  const sphere = (a: number, b: number, r: number) =>
    point(cos(a) * cos(b) * r, sin(b) * r, sin(a) * cos(b) * r);
  // Three turned shell sections over a smaller, ribbed spindle. The lip,
  // shoulder and cut surface have different normals: they stay legible when
  // the spindle rotates or the camera is held perfectly still.
  const N = 56;
  const band = (b: number, r: number, end: number, r1: number, hue: number, smooth = false) => {
    const slope = Math.atan2(r - r1, (end - b) * (r + r1) / 2);
    for (let i = 0; i < N; i++) {
      const a = tau * i / N, next = tau * (i + 1) / N;
      const patch = [sphere(a,b,r), sphere(a,end,r1), sphere(next,end,r1), sphere(next,b,r)];
      const normal = smooth ? patch : [sphere(a,b+slope,1),sphere(a,end+slope,1),
        sphere(next,end+slope,1),sphere(next,b+slope,1)];
      s.polygon(patch, hue, 1, face, normal);
    }
  };
  let base = -PI / 2;
  function shell(upper: number) {
    const steps = Math.ceil((upper - base) / .136);
    for (let i = 0; i < steps; i++)
      band(base+(upper-base)*i/steps, .972, base+(upper-base)*(i+1)/steps, .972, tint, true);
  }
  for (const [lo, hi] of slots) {
    shell(lo);
    const mid = (lo + hi) / 2;
    band(lo, .972, lo+.03, .951, brass);
    band(lo+.03, .951, lo+.043, .819, steel);
    band(lo+.043, .819, hi-.043, .819, ink, true);
    band(hi-.043, .819, hi-.03, .951, steel);
    band(hi-.03, .951, hi, .972, brass);
    band(mid-.011,.867,mid+.011,.867,brass,true);
    for(let i=0;i<N;i++) {
      const a=i*tau/N, n=sphere(a,mid,1), u=point(sin(a),0,-cos(a));
      const v=point(-cos(a)*sin(mid),cos(mid),-sin(a)*sin(mid));
      s.quad(n.clone().multiplyScalar(.866),u.multiplyScalar(i%4 ? .015 : .032),
        v.multiplyScalar(i%4 ? .074 : .123),brass,1,face,n);
    }
    base = hi;
  }
  shell(PI / 2);
  for (let j = -8; j <= 8; j++) {
    const b = j * PI / 18, count = Math.max(8, 4 * Math.round(11 * cos(b)));
    if (slots.some(([lo,hi]) => b >= lo - .058 && b <= hi + .058)) continue;
    for (let i = 0; i < count; i++) {
      const a = tau * i / count, n = sphere(a, b, 1), rib = i % (count / 4) === 0;
      const symbol = rib ? (j % 4 ? "|" : "+") : !j ? "+" : "1010:1.001:"[(i + (j + 8) * 3) % 11];
      s.mark(sphere(a, b, .989), symbol, rib ? .192 : .176, rib ? brass : !j ? ink : tint, 1,
        point(sin(a), 0, -cos(a)), point(-cos(a) * sin(b), cos(b), -sin(a) * sin(b)), n);
    }
  }
  // Type on the far arc is naturally masked by the depth of the sphere.
  s.layer = 1;
  for (let i = 0; i < 88; i++) {
    const a = tau * i / 88;
    const p = point(1.61 * cos(a), 0, 1.61 * sin(a));
    const u = point(-sin(a), 0, cos(a));
    const b = (i+1)*tau/88;
    const radius = .016;
    const ring = (t:number, phi:number) => point(cos(t)*cos(phi),sin(phi),sin(t)*cos(phi));
    for(let k=0;k<6;k++){
      const n=ring(a,tau*k/6),m=ring(a,tau*(k+1)/6), nn=ring(b,tau*k/6),mm=ring(b,tau*(k+1)/6);
      const q=point(1.61*cos(b),0,1.61*sin(b));
      s.polygon([p.clone().addScaledVector(n,radius),p.clone().addScaledVector(m,radius),q.clone().addScaledVector(mm,radius),q.clone().addScaledVector(nn,radius)],brass,1,face,[n,m,mm,nn]);
    }
    s.mark(p, !i ? "*" : i % 11 === 0 ? "+" : "=-:-."[i % 5], !i ? .31 : .167,
      i % 11 ? brass : red, .62, i % 11 ? u : X, Y);
  }
  s.layer = 2;
  engraveFocus("core", ([x,y], ch, size, hue, weight, angle = 0, motion = 0) => {
    if (motion > 1) return;
    s.mark(point(x,y), ch, size, hue, (weight??1)*.83, point(cos(angle),sin(angle)), point(-sin(angle),cos(angle)));
  });
}

function crystal(s: Press) {
  // The derivative is etched into a single polished table facet. The crown
  // and pavilion share its exact perimeter, rather than floating behind it.
  const rim = [
    point(.02,.979,-.054),point(.424,.481,.065),point(.724,.018,-.014),point(.405,-.479,.09),
    point(-.043,-.965,.073),point(-.42,-.475,-.011),point(-.712,.037,.029),point(-.393,.525,.15),
  ];
  const table = [
    point(-.04,.32,.522),point(.312,.226,.522),point(.444,.013,.522),point(.295,-.188,.522),
    point(.038,-.284,.522),point(-.314,-.204,.522),point(-.438,.01,.522),point(-.31,.222,.522),
  ];
  s.polygon(table,ink,1);
  s.word(point(.006,.014,.531),"d/dx",.277,ink);
  const pavilion = point(.06,-.014,-.59);
  function cut(a: V,b: V,c: V,i: number){
    const n = a.clone().sub(c).cross(b.clone().sub(c)).normalize();
    if(n.z<0)n.negate();
    s.polygon([a,b,c],tint,1,face,n);
    const axis=b.clone().sub(a).normalize();
    if(axis.x<0)axis.negate();
    const up=n.clone().cross(axis);
    const count=Math.min(4,Math.max(1,Math.floor(a.distanceTo(b)/.13)));
    for(let j=0;j<count;j++){
      const p=a.clone().lerp(b,(j+.5)/count).lerp(c,.225).addScaledVector(n,.003);
      s.mark(p,"1:0+0=01"[(i+j)%8],.154,tint,.77,axis,up,n);
    }
  }
  for(let i=0;i<8;i++){
    const j=(i+1)%8;
    cut(rim[i],rim[j],table[i],i);
    cut(rim[j],table[i],table[j],i+3);
    s.polygon([rim[i],rim[j],pavilion],tint,1);
    s.edge(table[i],table[j],.011,brass,.6);
  }
  s.layer=1;
  for (let j=-13;j<=13;j++) {
    const x=j/13.31;
    if(Math.abs(x)<.32)continue;
    s.mark(point(x,.425*sin(x*4.62),.29-.2*x),j%6?".":"+",j%6?.187:.195,brass,.76);
  }
}

function chip(s: Press) {
  // The cut corner identifies pin 1. Leads step down to the carrier plane.
  const cap = (r: number, z: number, cut: number) => [
    point(-r, r - cut, z), point(-r + cut, r, z), point(r, r, z), point(r,-r,z), point(-r,-r,z),
  ];
  function block(r: number, z0: number, z1: number, cut: number, hue: number) {
    const top = cap(r,z1,cut);
    const shoulder=cap(r+.033,z1-.045,cut+.018);
    const base=cap(r+.033,z0+.036,cut+.018);
    s.sides(top,shoulder,hue,.52);
    s.sides(shoulder,base,hue,.52);
    s.sides(base,cap(r,z0,cut),hue,.52);
    s.polygon(top, hue, .20);
    top.forEach((p,i) => s.edge(p, top[(i+1) % top.length], .023, hue, .91));
  }

  for (let i = 0; i < 4; i++) {
    const u = point(cos(i * PI / 2), sin(i * PI / 2)), v = point(-u.y,u.x);
    for (let j = 0; j < 4; j++) {
      const pin = (x: number, z: number, offset: number) =>
        point(0,0,z).addScaledVector(u,x).addScaledVector(v,(j - 1.5) * .268 + offset);
      const profile = [[.60,0], [.79,0], [.83,-.238], [.975,-.238]];
      for (let k = 1; k < profile.length; k++) {
        const [a, b] = profile[k - 1], [c, d] = profile[k];
        s.polygon([pin(a,b,-.055),pin(c,d,-.055),pin(c,d,.055),pin(a,b,.055)], brass, .80);
        s.edge(pin(a,b,.055),pin(c,d,.055),.017,brass,1,v);
      }
      s.mark(pin(.908,-.229,0), "-", .22, brass, 1, u, v);
    }
  }
  block(.612,-.223,.12,.15,ink);
  block(.393,.123,.236,.042,tint);
  for (const side of [-1,1]) {
    for (let j = 0; j < 8; j++) {
      const at = (j - 3.5) * .13;
      if (side < 0 || j > 0) s.mark(point(at, side * .523, .125), "01=01:10"[j], .196, tint);
      if (side > 0 || j < 7) s.mark(point(side * .525, at, .125), j % 3 === 0 ? "+" : "=", .19, brass, 1, Y, X);
      s.mark(point(at,side * .652,-.05), "101=0010"[j], .218, ink, .95, X, Z);
      s.mark(point(side * .652,at,-.05), "1100=1+0"[j], .218, ink, .95, Y, Z);
    }
    s.word(point(0,side * .27,.246),"==--==",.194,tint);
  }
  s.word(point(0, 0, .25), "[01]", .343, ink);
  s.mark(point(-.482,.477,.139),"o",.217,red);
}

function bamboo(s: Press) {
  const profile = [.12,-.055,-.164,-.187,-.047,.16];
  const centre = (i: number) => point((i - 2.5) * .294,
    .042 * sin(i * 1.02) + (i === 5 ? .09 : 0), profile[i]);
  for (let i = 0; i < 6; i++) {
    const c = centre(i), h = i === 0 || i === 5 ? .813 : .755;
    const ends = (y: number) => Array.from({length: 16}, (_, k) => {
      const a = (k + .5) * tau / 16;
      return point(c.x + .137 * cos(a), c.y + y, c.z + .128 * sin(a));
    });
    const top = ends(h), base = ends(-h);

    top.forEach((a,k)=>{
      const next=(k+1)%top.length;
      const n=a.clone().sub(c).setY(0).normalize(), m=top[next].clone().sub(c).setY(0).normalize();
      s.polygon([a,top[next],base[next],base[k]],brass,.42,face,[n,m,m,n]);
    });
    s.polygon(top,brass,.33);
    s.polygon(base,brass,.57);
    s.mark(top[0].clone().lerp(top[8],.5).addScaledVector(Y,.005),"o",.295,ink,1,X,Z);
    for (let j = -3; j <= 3; j++) {
      const y = j * .178;
      if (Math.abs(Math.abs(y) - .37) < .075) continue;
      s.mark(point(c.x, c.y+y, c.z+.134), "10:+|01=10"[(i + j + 3) % 10], .207,
        (i===0 || i===5) ? tint : ink);
    }
    for (const side of [-1,1]) {
      const a = c.clone().add(point(-.152,side * .405,.147));
      const b = c.clone().add(point(.152,side * .405,.147));
      s.edge(a,b,.035,red,.85);
      s.mark(a.clone().lerp(b,.5).addScaledVector(Z,.007),"=",.224,red);
      if (i < 5) s.edge(b, centre(i+1).add(point(-.152,side * .405,.147)),.042,red,.78);
    }
  }
  const tag = centre(5).add(point(.218,-.62,.10));
  s.edge(centre(5).add(point(.13,-.412,.14)),tag,.028,red,1);
  s.mark(tag,"#",.282,red);
}

function ribbon(s: Press) {
  const centre = (a: number) => point(sin(a),.503 * sin(2 * a),.427 * cos(a));
  const tangent = (a: number) => point(cos(a),1.006*cos(2 * a),-.427 * sin(a)).normalize();
  const across = (a: number) => {
    const t = tangent(a);
    return point(-t.y,t.x,0).normalize().applyAxisAngle(t, .69 * sin(2*a+.23));
  };
  // A dark backing strip behind the machined face; the exposed bevel
  // catches the key light without turning the entire ribbon into gold.
  function section(a: number) {
    const p = centre(a), u = tangent(a), v = across(a), n = u.cross(v);
    return [[-.085,.046],[.079,.046],[.088,.035],[.088,-.011],[-.093,-.011],
      [-.137,-.012],[-.138,-.047],[.083,-.047]].map(([w,h]) =>
      p.clone().addScaledVector(v,w).addScaledVector(n,h));
  }
  let prev=section(0);
  for(let i=1;i<=112;i++){
    const next=section(i*tau/112);
    const strip=(a:number,b:number,color:number) => s.polygon([prev[a],prev[b],next[b],next[a]],color,1);
    strip(0,1,tint); strip(1,2,brass); strip(2,3,ink); strip(3,4,ink); strip(4,0,ink);
    strip(4,5,ink); strip(5,6,brass); strip(6,7,ink); strip(7,3,ink);
    prev = next;
  }
  const path = new THREE.CatmullRomCurve3(Array.from({length:96}, (_,i) => centre(i*tau/96)), true, "catmullrom");
  for (let i = 0; i < 52; i++) {
    const a = path.getUtoTmapping(i / 52, 0) * tau;
    const u = tangent(a), v = across(a), n = u.clone().cross(v);
    if (u.x < 0) { u.negate(); v.negate(); }
    s.mark(centre(a).addScaledVector(n,.054),String.fromCharCode(65 + i % 26),.162,
      i % 13 ? tint : brass, .93, u,v);
  }
  s.layer = 2;
  const u = point(cos(.16),sin(.16)), v = point(-sin(.16),cos(.16));
  for (const k of [-1,1]) s.word(u.clone().multiplyScalar(k*.58), k<0?"Aa":"Zz",.33,ink,u,v);
}
const vertex = /* glsl */ `
  attribute vec4 detail;
  uniform mat3 pose[3];
  uniform float lens;
  uniform float lift;
  varying vec2 cell;
  varying vec3 surface;
  varying vec3 worldNormal;
  varying vec3 local;
  varying vec4 role;
  void main(){
    mat3 turn = pose[int(detail.w)];
    vec3 p = turn * position;
    worldNormal = turn * normal;
    local = position;
    role = detail;
    if (detail.x != -1.) p.z += .006;
    float w = 1. - p.z/lens;
    surface = p;
    vec4 pivot = projectionMatrix * modelViewMatrix[3];
    vec2 focal = vec2(projectionMatrix[0][0],projectionMatrix[1][1]) * length(modelViewMatrix[0].xyz);
    gl_Position = vec4(pivot.xy*w + (p.xy + vec2(0.,lift*w))*focal, -.255*p.z*pivot.w, pivot.w*w);
    cell = uv;
  }
`;
const fragment = /* glsl */ `
  uniform sampler2D atlas;
  uniform mat3 pose[3];
  uniform vec4 clearance;
  uniform vec2 aperture;
  uniform vec3 inks[5];
  uniform float lens;
  uniform float night;
  uniform float alpha;
  uniform int model;
  varying vec2 cell;
  varying vec3 surface;
  varying vec3 worldNormal;
  varying vec3 local;
  varying vec4 role;
  float sat(float v){return clamp(v,0.,1.);}
  vec3 lamp = normalize(vec3(-.54,.73,.78));
  // Test one ray to the key against the tilted ring and the two machined
  // openings. Only the receiving surface is darkened, never the background.
  // Both dimensions are model-space, so changing the viewport or zoom
  // neither displaces a shadow nor requires an extra shadow-map pass.
  float exposure(vec3 p) {
    vec3 axis = pose[1][1];
    float d = -dot(p,axis)/dot(lamp,axis);
    float visibility = 1.;
    if(d>0.){
      float width = .024 + d*.026;
      float radial = abs(length(p+lamp*d)-1.61);
      visibility -= .34 * (1.-smoothstep(.005,width,radial));
    }
    if(dot(p,p)<.96*.96){
      float c=dot(p,lamp);
      float t=sqrt(c*c+.96*.96-dot(p,p))-c;
      float y=dot(p+lamp*t,pose[0][1])/.96;
      vec4 slit=smoothstep(clearance-.038,clearance+.038,vec4(y));
      visibility *= .49+.51*(slit.x-slit.y+slit.z-slit.w);
    }
    return visibility;
  }
  float stencil(vec2 at){
    float id = floor(role.x + .5);
    vec2 tile = vec2(mod(id,16.), 5.-floor(id/16.));
    return texture2D(atlas,(tile+clamp(at,.01,.99))/vec2(16.,6.),-.28).a;
  }
  vec3 metal(float t){
    return mix(vec3(.40,.31,.23),vec3(.744,.653,.506),t);
  }
  void main(){
    vec3 p = surface;
    vec2 projected = p.xy/(1.-p.z/lens);
    vec3 eye = normalize(vec3(-p.xy,lens-p.z));
    vec3 n = normalize(worldNormal);
    if (dot(n,eye)<0.) n=-n;
    int hue = int(role.y+.5);
    int layer = int(role.w+.5);
    float symbol = role.x;
    float key = sat(dot(n,lamp)), nv = sat(dot(n,eye));
    float visibility = model==0 && layer==0 ? exposure(p) : 1.;
    float rim = pow(1.-nv,3.);
    vec3 reflected = reflect(-eye,n);
    float sky = smoothstep(-.5, .9, reflected.y);
    float bounce = sat(dot(n,normalize(vec3(.81,-.51,.33))));
    float panel = smoothstep(.51,.88,dot(reflected,lamp));
    float sheen = smoothstep(.963,.999,dot(reflected,lamp));
    float strip = smoothstep(.79,.95,dot(reflected,normalize(vec3(.96,.12,-.17))));
    float secondary = smoothstep(.66,.94,dot(reflected,normalize(vec3(-.47,-.75,-.45))));
    vec3 base = vec3(.68,.71,.69);
    float gloss=.3, metallic=.12, occlusion=1.;
    vec3 letter=inks[hue];
    bool brass = hue == 2;
    if(model == 0){
      if(layer==0){
        base = mix(vec3(.695,.783,.773),vec3(.127,.277,.288),night);
        metallic=.24; gloss=.24;
        if (symbol < -.5 && hue!=1) {
          if(brass) {base=metal(.75);gloss=.51;metallic=.86;}
          else if(hue==4) {base=vec3(.156,.273,.288); gloss=.34;metallic=.62;}
          else {base=vec3(.046,.103,.121);gloss=.17;metallic=.64;}
        }
        if (hue==1) letter=mix(vec3(.086,.214,.214),vec3(.644,.835,.79),night);
      } else { base = metal(.85); gloss=.62; metallic=.9; }
    } else if (model == 1){
      base = mix(vec3(.395,.649,.642),vec3(.245,.521,.526),night);
      gloss=.58; metallic=.37;
      if(hue==0){base=vec3(.105,.254,.269); gloss=.29;}
      letter = mix(vec3(.87,.993,.87),vec3(.018,.148,.163),smoothstep(.35,.67,key));
      if(layer==1)letter=inks[2];
      else if(hue==0)letter=vec3(.914,.96,.876);
    } else if(model==2){
      if(brass){base=metal(.75);gloss=.43;metallic=.76;}
      else {
        base = hue==1 ? vec3(.156,.309,.325) : vec3(.064,.118,.142);
        gloss=.48; metallic=.33;
        if(local.z<.135)occlusion=.63+.37*smoothstep(.424,.53,max(abs(local.x),abs(local.y)));
      }
      letter = hue==1 ? vec3(.65,.87,.85) : hue==3 ? vec3(1.,.35,.16) :
        hue==2 ? vec3(.831,.698,.498) : vec3(.99,.896,.704);
    } else if(model==3){
      float fibre=.020*sin(local.x*113.+sin(local.y*3.1)*.5)+.011*sin(local.x*89.);
      base = vec3(.608,.526,.436)+fibre;
      gloss=.26;metallic=.045;
      if(hue==3){base=vec3(.537,.15,.106);gloss=.21;}
      if(hue==0)letter=vec3(.19,.15,.117);
      if(hue==1)letter=vec3(.219,.117,.088);
      if(hue==3)letter=mix(vec3(.516,.105,.076),vec3(.833,.407,.295),night);
    } else {
      base=brass ? metal(.90) : vec3(.202,.358,.379);gloss=.334;metallic=.51;
      if(hue==0)base=vec3(.085,.148,.171);
      if(layer==0) letter=brass ? vec3(.887,.814,.668):vec3(.791,.876,.842);
      if (p.z<0.) occlusion=.58+.42*smoothstep(.086,.30,abs(projected.y-.968*projected.x));
    }
    // Broad softboxes in the reflected hemisphere. The cooler horizon
    // is separated from the warm key, so turning changes the reflected strip.
    vec3 env=vec3(.27,.343,.36) + sky*vec3(.46,.446,.406) + vec3(.1,.09,.064)*bounce;
    vec3 diffuse=base*(vec3(.41,.50,.55)+vec3(.66,.591,.505)*key+.088*bounce);
    vec3 film=base*(env+.19+.36*key);
    vec3 color = mix(diffuse,film,metallic);
    color*=occlusion*(1.-.24*rim);
    if(model==0 && layer==0 && hue==1){sheen*=.07;panel*=.33;}
    color+=gloss*(vec3(1.,.974,.87)*(.25*panel+.48*sheen)+
                 vec3(.67,.87,.97)*(.46*strip+.18*secondary+.37*rim));
    if(model==0 && layer==0 && hue==1){
      color+=vec3(.034,.065,.065)*bounce;
      color-=.048*max(0.,-n.y);
      color+=.068*(1.-rim);
      if(night>.5) color-=vec3(.052,.05,.05);
    }
    color *= visibility;
    vec3 ceiling = vec3(.859);
    color = min(color,ceiling) + .141*(1.-exp(-max(color-ceiling,vec3(0.))/.141));
    float reserve=1.;
    if(model==0 && layer==0) reserve=smoothstep(.95,1.16,length(projected/aperture));
    if (symbol >= -.5) {
      float a = stencil(cell);
      float coverage=smoothstep(.062,.704,a)*role.z*reserve;
      if(coverage < .045) discard;
      float shine = .79+.18*key+.055*panel;
      if(layer==2)shine=1.;
      if(hue==3 && model==0) coverage*=.67;
      if(model==0 && layer==0){
        shine=night>.5 ? .56+.54*key : .88+.12*key;
        if (brass)letter = night>.5 ? metal(1.) : metal(.14);
      }
      vec2 delta = vec2(.033,-.034);
      float relief=stencil(cell+delta)-stencil(cell-delta);
      gl_FragColor=vec4((letter*shine+relief*.084)*visibility,coverage*alpha);
    } else if(symbol < -1.5) {
      gl_FragColor=vec4(mix(color,letter,.59),role.z*reserve);
    } else gl_FragColor=vec4(color,1.);
  }
`;
const stamps = { core: globe, octa: crystal, icosa: chip, obelisk: bamboo, dodeca: ribbon };

export function makeFocusRelief(kind: FocusKind, root: THREE.Group) {
  const map = acquireAtlas();
  if (!map) return null;
  const sheet = new Press();
  const station = ["core","octa","icosa","obelisk","dodeca"].indexOf(kind);
  stamps[kind](sheet);
  const pose = [new THREE.Matrix3(),new THREE.Matrix3(),new THREE.Matrix3()];
  const inks = Array.from({length: 5},()=>new THREE.Color());
  const material = new THREE.ShaderMaterial({
    uniforms: {
      model:{value:station},pose:{value: pose}, atlas:{value: map}, inks:{value: inks},
      clearance:{value: new THREE.Vector4().fromArray(slots.flat().map(sin))},
      alpha:{value:1}, night:{value:0}, lens:{value:kind === "core" ? 5.1 : 4.1},
      // Optical centring compensates the near lead feet and crystal tip.
      // Even the selected silhouette stays above its fixed label as it turns.
      lift:{value: kind === "icosa" ? .163 : kind === "octa" ? .044 : 0},
      aperture:{value: kind === "core" ? new THREE.Vector2(.541,.445) :
        new THREE.Vector2(1, 1)},
    },
    vertexShader: vertex, fragmentShader: fragment, side: THREE.DoubleSide, forceSinglePass: true,
    transparent: true, depthWrite: true, depthTest: true,
  });
  const mesh = new THREE.Mesh(sheet.geometry(), material);
  root.add(mesh);
  const angles = new THREE.Euler(), matrix = new THREE.Matrix4();
  function turn(index: number, x: number, y: number, z: number) {
    matrix.makeRotationFromEuler(angles.set(x, y, z, "ZXY"));
    pose[index].setFromMatrix4(matrix);
  }
  return {
    theme(dark: boolean) {
      const values = focusPalette(kind, dark);
      inks.forEach((c,i) => c.setHex(values[i], THREE.LinearSRGBColorSpace));
      material.uniforms.night.value = dark ? 1 : 0;
    },
    state(time: number, alpha: number) {
      const tilt = sin(time * .42), sweep = sin(time * .34);
      material.uniforms.alpha.value = alpha;
      switch (kind) {
        case "core":
          turn(0,.33+.10*tilt, .51 + time*.13, .30);
          turn(1,.32+.033*sweep, time*.075,-.38);
          break;
        case "octa": turn(0,-.135+.105*tilt, -.16+.26*sweep, -.039); break;
        case "icosa": turn(0,-.56+.12*tilt,-.43+.208*sweep,-.528); break;
        case "obelisk": turn(0,.415+.088*sweep,-.25+.15*tilt,.177); break;
        case "dodeca": turn(0,-.18+.18*tilt,.11*sweep,.16); break;
      }
    },
    dispose() { mesh.removeFromParent(); mesh.geometry.dispose(); material.dispose(); releaseAtlas(map); },
  };
}
