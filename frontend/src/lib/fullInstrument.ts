import * as THREE from "three";
import { acquireAtlas, glyphs, releaseAtlas } from "./crystalCodeFace";
import type { CrystalMorphology } from "./crystalThree";

type V = [number, number, number];
const { PI, sin, cos } = Math, tau = 2 * PI;
const ink = 0, jade = 1, brass = 2, seal = 3, shadow = 4;
const fixed = 0, globe = 1, orbit = 2, crystal = 3, chip = 4, slips = 5, ribbon = 6, readout = 7, yoke = 8;
const shell = 0, quartz = 1, steel = 2, copper = 3, recess = 4, ceramic = 5, die = 6, timber = 7, silk = 8, cord = 9;
const body = -1, rule = -2;

// A single indexed draw per instrument. Every printed corner lives on its
// parent surface, with the same local normal, pivot and depth as the casting.
const vertex = /* glsl */ `
attribute vec4 detail; // atlas index or mode, finish/pigment, weight, joint
uniform float angle;
varying vec4 style;
varying vec2 at;
varying vec3 facing;
varying vec3 local;
varying vec3 viewPoint;
varying vec2 scalePlane;
mat2 rot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
vec3 place(vec3 p, float k, vec2 view) {
  float t = angle;
  if (k == 1. || k == 8.) {
    if (k == 1.) p.xz = rot(.16 + 2.*t + .67*view.x) * p.xz;
    p.yz = rot(.32 + .28*view.y) * p.yz;
    p.xy = rot(.38) * p.xy;
  } else if (k == 2.) {
    p.xz = rot(-3.*t) * p.xz;
    p.yz = rot(.36 + .08*sin(2.*t) + .10*view.y) * p.yz;
    p.xy = rot(-.36 + .12*view.x) * p.xy;
  } else if (k == 3.) {
    p.xz = rot(-.30 + .24*sin(3.*t) + .47*view.x) * p.xz;
    p.yz = rot(.25 + .09*sin(2.*t) + .20*view.y) * p.yz;
    p.xy = rot(-.06) * p.xy;
  } else if (k == 4.) {
    p.xz = rot(.50 + .15*sin(3.*t) + .28*view.x) * p.xz;
    p.yz = rot(.64 + .13*sin(2.*t) + .24*view.y) * p.yz;
    p.xy = rot(-.12) * p.xy;
  } else if (k == 5.) {
    p.xz = rot(-.28 + .17*sin(3.*t) + .33*view.x) * p.xz;
    p.yz = rot(.31 + .09*sin(2.*t) + .16*view.y) * p.yz;
    p.xy = rot(.06) * p.xy;
  } else if (k == 6.) {
    p.xz = rot(.08*sin(3.*t) + .22*view.x) * p.xz;
    p.yz = rot(.11*sin(2.*t) + .14*view.y) * p.yz;
    p.xy = rot(.13) * p.xy;
  }
  return p;
}
void main() {
  float scale = length(modelViewMatrix[0].xyz);
  vec2 view = vec2(modelViewMatrix[0].z,modelViewMatrix[1].z)/scale - vec2(0.,.28);
  float k = detail.w;
  vec3 p = place(position,k,view);
  vec3 n = place(normal,k,view);
  vec3 origin = modelViewMatrix[3].xyz;
  // Each model converges towards its own point on the workbench. This keeps
  // the solid, its engraving and the original pick sphere registered off-axis.
  vec3 center = origin * (1.+p.z*scale/min(-.01,origin.z));
  center.xy += p.xy*scale;
  gl_Position = projectionMatrix * vec4(center,1.);
  style = detail; at = uv; facing = n; local = position; viewPoint = p;
  scalePlane = p.xy * (origin.z-.25*scale)/min(-.01,center.z);
}
`;
const fragment = /* glsl */ `
uniform sampler2D atlas;
uniform vec3 inks[5];
uniform float alpha;
uniform float night;
varying vec4 style;
varying vec2 at;
varying vec3 facing;
varying vec3 local;
varying vec3 viewPoint;
varying vec2 scalePlane;
const vec3 key = normalize(vec3(-.54,.73,.78));
const vec3 silver = vec3(.83,.91,.90);
const vec3 bronze = vec3(.52,.38,.24);
const vec3 ash = vec3(.019,.036,.040);
const vec3 pale = vec3(.78,.83,.78);

vec3 finish(float f, vec3 n, float weight) {
  vec3 eye = normalize(vec3(-.044*viewPoint.xy,1.));
  float nl = max(0.,dot(n,key));
  float nv = max(0.,dot(n,eye));
  float nh = max(0.,dot(n,normalize(eye+key)));
  float edge = pow(1.-min(nv,1.),3.);
  vec3 reflected = reflect(-eye,n);
  // One broad window on the upper left, with a narrow, cool return from
  // the opposite side. It is reflected by the surface, not overlaid on it.
  float window = smoothstep(.45,.96,dot(reflected,key));
  float returnLight = smoothstep(.64,.99,dot(reflected,normalize(vec3(.82,-.23,-.51))));
  float bounce = max(0.,dot(n,normalize(vec3(.41,-.77,.30))));
  float grain = .5 + .5*sin(local.y*264.+local.x*13.+local.z*5.);
  vec3 color;
  if (f == 0.) {
    // Smoked shell, fine turned seams and an occluded recess under the
    // pole sockets. The same curved engravings work in both themes.
    vec3 low = mix(vec3(.028,.064,.073),vec3(.008,.025,.031),night);
    vec3 high = mix(vec3(.46,.57,.55),vec3(.088,.205,.209),night);
    color = mix(low,high,pow(nl,1.32));
    color += silver*(.091*window*window+.159*pow(nh,68.)+.12*returnLight*edge);
    color += vec3(.026,.055,.060)*bounce + silver*.038*nv*nv*(1.-night);
    float joint = abs(local.y);
    float seam = 1.-smoothstep(.005,.013,joint);
    color *= 1.-.32*seam-.44*smoothstep(.914,.976,joint);
    color += silver*.082*(1.-smoothstep(.0,.010,abs(joint-.015)));
    color = mix(color,ash,edge*.38);
  } else if (f == 1.) {
    // A cut crystal needs distinct internal planes, not bright outlines.
    // The opposite facet returns a restrained sliver of transmitted light.
    vec3 transmitted = refract(-eye,n,.68);
    float prism = abs(dot(transmitted,normalize(vec3(.63,-.48,.61))));
    float gradient = clamp(.54+.30*viewPoint.y-.20*viewPoint.x,.05,1.);
    float cut = pow(max(0.,1.-abs(local.y)),2.);
    color = mix(vec3(.010,.032,.038),vec3(.18,.35,.35),nl*nl);
    color *= (.53+.60*gradient+.23*prism);
    color += silver*(.15*pow(nh,15.)+.06*window+.17*edge*returnLight);
    color += vec3(.019,.049,.048)*cut;
    color *= (.95-.12*night);
  } else if (f == 2. || f == 3.) {
    // Satin nickel and a much finer warm inlay share the same light rig.
    vec3 metal = f == 3. ? bronze : vec3(.30,.38,.39);
    color = metal*(.14+.59*nl+.14*bounce+.21*window);
    color += silver*(.28*pow(nh,36.)+.23*returnLight+.085*edge);
    color *= .983+.034*grain;
  } else if (f == 4.) {
    color = vec3(.009,.016,.020)*(.66+.70*nl) + silver*.021*edge;
  } else if (f == 5. || f == 6.) {
    // Bead-blasted carrier and polished silicon. Cast a local contact
    // shadow from the raised die only onto the carrier's exposed ledge.
    float lip = max(abs(local.x-.027)-.38,abs(local.y+.027)-.31);
    float contact = (1.-smoothstep(.0,.095,lip))*step(.133,local.z);
    if (f == 5.) {
      color = vec3(.078,.116,.126)*(.23+.82*nl+.11*bounce);
      color += silver*(.055*edge+.03*window);
      color *= 1.-.55*contact;
    } else {
      color = vec3(.039,.115,.124)*(.36+.76*nl);
      color += silver*(.07*window+.12*pow(nh,34.)+.085*edge);
      color *= .97+.055*sin(39.*local.x)*sin(39.*local.y);
    }
  } else if (f == 7.) {
    float cord = abs(abs(local.y-.052*sin(local.x*3.5)-.025)-.40);
    float shadow = 1.-smoothstep(.017,.089,cord);
    float fibre = sin(174.*local.x+1.3*sin(local.y*6.+local.x*21.));
    color = vec3(.35,.28,.21)*(.20+.64*nl+.07*bounce+.028*fibre);
    color += vec3(.062,.068,.061)*pow(nh,22.);
    color *= 1.-.39*shadow;
  } else if (f == 8.) {
    // The back loop sits in the penumbra of the raised crossover.
    float crossing = (1.-smoothstep(.06,.31,abs(local.x)))*step(local.z,0.);
    color = mix(vec3(.084,.142,.148),vec3(.21,.26,.255),smoothstep(-.45,.38,local.z));
    color *= .23+.83*nl+.13*bounce;
    color += silver*(.10*window+.08*pow(nh,20.)+.08*returnLight);
    color *= 1.-.58*crossing;
  } else {
    color = vec3(.27,.07,.038)*(.50+.60*nl);
  }
  return max(vec3(.002),color*weight);
}
void main() {
  float id = floor(style.x+.5), f = floor(style.y+.5), k = floor(style.w+.5);
  vec3 n = normalize(facing);
  float a = alpha;
  vec3 color;
  if (id == -1.) {
    if (n.z < 0. && k != 6.) discard;
    if (n.z < 0.) n = -n;
    color = finish(f,n,style.z);
  } else {
    color = inks[int(f)];
    a *= style.z;
    if (id >= 0.) {
      vec2 cell = vec2(mod(id,16.),5.-floor(id/16.));
      float mask = texture2D(atlas,(cell+at)/vec2(16.,6.),-.36).a;
      a *= smoothstep(.065,.72,mask);
      if (k == 1. || k == 3. || k == 4. || k == 5. || k == 6.) {
        a *= smoothstep(.02,.34,n.z);
        float lit = max(0.,dot(n,key));
        float invert = smoothstep(.61,.88,lit);
        if (k == 1.) {
          invert *= 1.-.95*night;
          a *= smoothstep(.97,1.22,length(scalePlane/vec2(.55,.255)));
        } else if (k == 4.) invert = 0.;
        else if (k == 5.) invert = smoothstep(.33,.59,lit);
        else if (k == 6.) invert = smoothstep(.61,.81,lit);
        vec3 brightInk = f == 2. ? vec3(.75,.63,.44) : pale;
        color = mix(brightInk,vec3(.006,.020,.022),invert);
      }
    }
  }
  if (k == 2.) {
    vec2 q = abs(scalePlane);
    vec2 bearing = q.x>2.414*q.y ? vec2(1.25,0.) :
                   q.y>2.414*q.x ? vec2(0.,1.25) : vec2(.88388);
    a *= smoothstep(.91,1.21,length((q-bearing)/vec2(.156,.117)));
  }
  if (a < .018) discard;
  gl_FragColor = vec4(color,clamp(a,0.,1.));
  #include <colorspace_fragment>
}
`;

const X: V = [1,0,0], Y: V = [0,1,0], Z: V = [0,0,1];
const delta = (a: V, b: V): V => [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
const add = (p: V, v: V, f = 1): V => [p[0]+v[0]*f, p[1]+v[1]*f, p[2]+v[2]*f];
const lerp = (a: V, b: V, t: number) => add(a, delta(a,b), t);
function unit(p: V): V {
  const d = Math.hypot(...p) || 1;
  return [p[0]/d,p[1]/d,p[2]/d];
}
function cross(a: V, b: V): V {
  return unit([a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]);
}
const normal = (a: V, b: V, c: V) => cross(delta(a,b),delta(a,c));

function engraving(kind: CrystalMorphology) {
  const xyz: number[] = [], normals: number[] = [], uv: number[] = [], detail: number[] = [];
  const faces: number[] = [], marks: number[] = [];
  let part = fixed;
  const surface = (points: V[], finish: number, weight = 1, mode = body, ns?: V[]) => {
    const k = xyz.length/3, out = mode === body ? faces : marks;
    const n = ns?.[0] ?? normal(points[0], points[1], points[2]);
    for (let i=0;i<points.length;i++) {
      xyz.push(...points[i]); normals.push(...(ns?.[i] ?? n));
      uv.push(i===1 || i===2 ? 1 : 0, i>=2 ? 1 : 0);
      detail.push(mode,finish,weight,part);
      if (i>=2) out.push(k,k+i-1,k+i);
    }
  };
  const letter = (corners: V[], ch: string, color: number, weight: number, n?: V) => {
    const id = glyphs.indexOf(ch);
    if (id < 0) throw new Error("Unknown engraved character: "+ch);
    surface(corners,color,weight,id,n ? [n] : undefined);
  };
  const mark = (p: V, ch: string, em: number, color = ink, weight = 1, u = X, v = Y, n?: V) => {
    const point = (x: number,y: number) => add(add(p,u,x*em*.5),v,y*em*.5);
    letter([point(-1,-1),point(1,-1),point(1,1),point(-1,1)],ch,color,weight,n);
  };
  const word = (p: V, text: string, em: number, color = ink, weight = 1, u = X, v = Y) => {
    for (let i=0;i<text.length;i++) {
      mark(add(p,u,(i-(text.length-1)/2)*em*.56),text[i],em,color,weight,u,v);
    }
  };
  const line = (a: V,b: V,nib: number,color: number,weight: number) => {
    const side = cross(Z,delta(a,b));
    surface([add(a,side,-nib),add(b,side,-nib),add(b,side,nib),add(a,side,nib)],color,weight,rule,[Z]);
  };
  // A milled round section needs its own side normals. There is no shadow
  // plane, silhouette stroke, environment map, texture download or bloom.
  const hoop = (r: number, tube: number, finish: number, xy = false, steps = 68) => {
    const at = (a: number,t: number): [V,V] => {
      const axis: V = xy ? [cos(a),sin(a),0] : [cos(a),0,sin(a)];
      const n = add(add([0,0,0],axis,cos(t)),xy ? Z : Y,sin(t));
      return [add(add([0,0,0],axis,r),n,tube),n];
    };
    for (let i=0;i<steps;i++) {
      const a = i*tau/steps, b = (i+1)*tau/steps;
      for (let j=0;j<5;j++) {
        const t=j*tau/5, u=(j+1)*tau/5;
        const row = [at(a,t),at(b,t),at(b,u),at(a,u)];
        surface(row.map(p=>p[0]),finish,1,body,row.map(p=>p[1]));
      }
    }
  };
  const score = (text: string) => {
    part = fixed;
    word([0,-1.035,.62],text,.225,ink,.82);
    mark([.274,-1.035,.62],"*",.141,seal,.84);
  };
  if (kind === "core") {
    part = globe;
    const sphere = (u: number,v: number,r = .97): V => [
      r*cos(u)*cos(v), r*sin(v), r*sin(u)*cos(v),
    ];
    for (let j=0;j<18;j++) {
      const v=(j-9)*PI/18, w=(j-8)*PI/18;
      for (let i=0;i<36;i++) {
        const u=tau*i/36, t=tau*(i+1)/36;
        const q=[sphere(u,v),sphere(u,w),sphere(t,w),sphere(t,v)];
        surface(q,shell,1,body,q);
      }
    }
    for (let j=-6;j<=6;j++) {
      const v=j*PI/15, count=Math.max(8,4*Math.round(9*cos(v)));
      for (let i=0;i<count;i++) {
        const u=tau*i/count;
        const meridian=i%(count/4)===0;
        const ch=meridian ? (j%3===0 ? "+" : "|") : "100:1.0"[(i+2*j+14)%7];
        const em=meridian ? .186 : .169, du=.5*em/cos(v), dv=.5*em;
        // Both the baseline and cap line follow the sphere, not the screen.
        letter([sphere(u+du,v-dv,.985),sphere(u-du,v-dv,.985),
          sphere(u-du,v+dv,.985),sphere(u+du,v+dv,.985)],
          ch,meridian ? brass : jade,meridian ? .78 : .63,sphere(u,v,1));
      }
    }
    part = yoke;
    hoop(1.067,.022,steel,true);
    for (const sign of [-1,1]) {
      // Three concentric sections make a seat, axle and cap at each pole.
      const profile = [[.137,.957],[.132,.993],[.073,1.012],[.061,1.078],[.10,1.091],[.076,1.121]];
      const pivot = (a: number,j: number): V =>
        [profile[j][0]*cos(a),profile[j][1]*sign,profile[j][0]*sin(a)];
      for (let i=0;i<12;i++) {
        const a=i*tau/12,b=(i+1)*tau/12;
        for (let j=0;j<profile.length-1;j++) {
          const q=[pivot(a,j),pivot(a,j+1),pivot(b,j+1),pivot(b,j)];
          if (sign<0) q.reverse();
          surface(q,j===0 || j===2 ? steel : copper,j===2 ? .72 : 1);
        }
      }
    }
    part = fixed;
    const dial = (u: number,r: number): V => [r*cos(u),r*sin(u),-.25];
    for (let i=0;i<80;i++) {
      const u=PI/2-tau*i/80, major=i%10===0, mid=i%5===0;
      const r=major ? 1.505 : 1.455;
      mark(dial(u,r),major ? "+" : mid ? "|" : ":",major ? .226 : mid ? .208 : .154,
        major ? seal : shadow,major ? .90 : .76,[sin(u),-cos(u),0],[cos(u),sin(u),0]);
      if (major) word(dial(u,1.25),String(i/10*3).padStart(2,"0"),.192,ink,.83);
    }
    mark([0,1.69,0],"^",.286,seal,.93);
    part = orbit;
    hoop(1.76,.018,copper);
    for (let i=0;i<24;i++) {
      const u=tau*i/24, r=1.76;
      mark([r*cos(u),0,r*sin(u)],i===0 ? "*" : i%3===0 ? "+" : "|",
        i===0 ? .29 : .133,i%3===0 ? seal : brass,.86);
    }
    part = readout;
    word([0,0,1.007],"500",.489,ink,.94);
  } else if (kind === "octa") {
    part = crystal;
    // Truncate each long arris. A thin plane, rather than a contrasting
    // outline, catches light between the primary cut and the dark return.
    const contour: V[] = [];
    const vtx = (i: number): V => [.778*cos(i*PI/3),0,.758*sin(i*PI/3)];
    for (let i=0;i<6;i++) {
      contour.push(lerp(vtx(i),vtx(i+1),.045),lerp(vtx(i),vtx(i+1),.955));
    }
    for (const s of [-1,1]) {
      const tip: V=[0,1.125*s,0];
      for (let i=0;i<contour.length;i++) {
        const a=contour[i],b=contour[(i+1)%contour.length];
        const l=lerp(a,tip,.035),r=lerp(b,tip,.035);
        const tri=[tip,r,l], belt=[a,b,r,l];
        if (s<0) tri.reverse(); else belt.reverse();
        surface(tri,i%2 ? steel : quartz,i%2 ? .82 : 1);
        surface(belt,steel,.63);
        if (i%2) continue;
        const n=normal(tri[0],tri[1],tri[2]);
        const axis=unit(delta(b,a)), up=cross(n,axis);
        for (let j=1;j<=4;j++) {
          const center=lerp(tip,lerp(l,r,.5),.20+j*.174);
          const p=add(center,n,.012);
          if (s>0 && j===4 && i===2) {
            word(p,"d/dx",.244,jade,.90,axis,up);
          } else {
            for (let t=0;t<j;t++) {
              const d=(t-(j-1)/2)*.143;
              mark(add(p,axis,d),"01:+"[(i+j+t)%4],.18,jade,.61,axis,up,n);
            }
          }
        }
      }
    }
    part = fixed;
    const wave = (i:number): V => {
      const x=(i/35-.5)*2.17;
      return [x,.465*sin(4.57*x),-.68*sin(3.7*x)];
    };
    for (let i=0;i<35;i++) {
      if (i>=13 && i<22) continue;
      line(wave(i),wave(i+1),.007,seal,.63);
      if (i%3===0) mark(wave(i),"o",.153,seal,.89);
    }
  } else if (kind === "icosa") {
    part = chip;
    // The pin-1 chamfer continues through the carrier, but not through
    // the separate die. The polished bevels close a real side wall.
    const rect = (x: number,y: number,z: number,c: number): V[] => [
      [-x+c,-y,z],[x-c,-y,z],[x,-y+c,z],[x,y-c,z],
      [x-c,y,z],[-x+c*1.86,y,z],[-x,y-c*1.86,z],[-x,-y+c,z],
    ];
    const carrier = [
      rect(.584,.512,-.28,.062), rect(.648,.569,-.218,.065),
      rect(.648,.569,-.105,.065), rect(.645,.566,-.063,.065),
      rect(.645,.566,.092,.065), rect(.596,.523,.163,.061),
      rect(.394,.332,.163,.041), rect(.394,.332,.236,.041), rect(.353,.294,.273,.035),
    ];
    const finish=[steel,ceramic,recess,ceramic,steel,ceramic,recess,steel];
    for (let j=0;j<carrier.length-1;j++) {
      const low=carrier[j],high=carrier[j+1];
      for (let i=0;i<8;i++) {
        const k=(i+1)%8;
        surface([low[i],low[k],high[k],high[i]],finish[j],j===0 ? .61 : 1);
      }
    }
    surface(carrier[8],die);
    for (let i=0;i<4;i++) {
      const angle=i*PI/2, u: V=[cos(angle),sin(angle),0], v: V=[-sin(angle),cos(angle),0];
      for (let j=0;j<4;j++) {
        const offset=(j-1.5)*.257;
        const pin = (r:number,z:number,w:number) => add(add([0,0,z],u,(i%2 ? .552 : .629)+r),v,offset+w);
        const fold=[[0,0],[.114,0],[.151,-.035],[.195,-.231],[.219,-.25],[.30,-.25]];
        for (let k=1;k<fold.length;k++) {
          const [a,z]=fold[k-1], [b,t]=fold[k];
          surface([pin(a,z,-.046),pin(b,t,-.046),pin(b,t,.046),pin(a,z,.046)],
            k===3 ? steel : copper,k===3 ? .75 : .97);
          surface([pin(a,z,-.046),pin(a,z-.029,-.046),pin(b,t-.029,-.046),pin(b,t,-.046)],recess);
        }
      }
    }
    for (const s of [-1,1]) {
      for (let i=0;i<6;i++) mark([(i-2.5)*.139,s*.427,.176],i%2 ? "1" : "0",.166,jade,.61);
      mark([s*.494,0,.176],s<0 ? "[" : "]",.25,brass,.78);
    }
    word([0,0,.288],"01",.417,brass,.93);
    mark([-.48,.39,.178],"o",.201,brass,.87);
    score("150");
  } else if (kind === "obelisk") {
    part = slips;
    const spine = (x: number) => .18-.68*x*x;
    for (let i=0;i<5;i++) {
      const x=(i-2)*.317, top=.70+.089*sin(i*1.17)+.035*i, bottom=top-1.37;
      const stave = (a:number,y:number): V => [x+.14*cos(a),y,spine(x)+.119*sin(a)];
      for (let j=0;j<12;j++) {
        const u=j*tau/12, v=(j+1)*tau/12;
        const n: V=[cos(u),0,sin(u)],m: V=[cos(v),0,sin(v)];
        surface([stave(u,bottom),stave(u,top),stave(v,top),stave(v,bottom)],
          timber,.94+.035*i,body,[n,n,m,m]);
        const center: V=[x,top,spine(x)];
        surface([stave(u,top),lerp(stave(u,top),center,.28),
          lerp(stave(v,top),center,.28),stave(v,top)],timber,1.08,body,[Y]);
        surface([center,lerp(stave(v,top),center,.28),lerp(stave(u,top),center,.28)],recess,1,body,[Y]);
      }
      for (let j=0;j<6;j++) {
        const y=top-.134-j*.218;
        mark([x,y,spine(x)+.128],"10+|=:"[(i*3+j)%6],.191,ink,.72);
      }
    }
    for (const s of [-1,1]) {
      const tie = (t:number,y:number): V => {
        const x=(t-.5)*1.596;
        return [x,s*.40+.052*sin(x*3.5)+.025+y,spine(x)+.16+.012*cos(20*x)];
      };
      for (let i=0;i<30;i++) {
        const a=i/30,b=(i+1)/30;
        surface([tie(a,-.019),tie(b,-.019),tie(b,.019),tie(a,.019)],cord);
      }
    }
    score("100");
  } else {
    part = ribbon;
    // Continuous brushed strip. Its turned underside and milled edges
    // remain in the same depth buffer as the raised crossover.
    const path = (u:number,w:number,h=0): V => {
      const dx=1.07*cos(u),dy=1.05*cos(2*u),len=Math.hypot(dx,dy);
      const twist=1.06*sin(u+.32);
      const width=w*cos(twist)-h*sin(twist);
      return [1.07*sin(u)-width*dy/len,.525*sin(2*u)+width*dx/len,
        .38*cos(u)+w*sin(twist)+h*cos(twist)];
    };
    for (let i=0;i<84;i++) {
      const a=tau*i/84,b=tau*(i+1)/84;
      surface([path(a,-.118),path(b,-.118),path(b,.118),path(a,.118)],silk);
      for (const s of [-1,1]) {
        const w=.118*s;
        surface([path(a,w),path(a,w,-.054),path(b,w,-.054),path(b,w)],
          s===1 ? steel : copper,.80);
      }
    }
    for (let i=0;i<52;i++) {
      const a=(i+.5)*tau/52;
      const axis=unit(delta(path(a-.02,0),path(a+.02,0)));
      const up=unit(delta(path(a,-.08),path(a,.08)));
      const n=cross(axis,up), p=add(path(a,0),n,.011);
      const ch=String.fromCharCode((i<26 ? 65 : 97)+i%26);
      mark(p,ch,.172,ink,.81,axis,up,n);
    }
    part = fixed;
    for (const s of [-1,1]) word([s*.595,s*.082,.65],s<0?"Aa":"Zz",.352,ink,.84,
      [cos(.135),sin(.135),0],[-sin(.135),cos(.135),0]);
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(faces.concat(marks));
  g.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute("detail",new THREE.Float32BufferAttribute(detail,4));
  return g;
}

export function makeFullInstrument(kind: CrystalMorphology,root: THREE.Object3D) {
  const texture=acquireAtlas();
  if (!texture) return null;
  const inks=Array.from({length:5},()=>new THREE.Color());
  const uniforms = {
    atlas:{value:texture}, inks:{value:inks}, alpha:{value:1}, angle:{value:0}, night:{value:0},
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader:vertex, fragmentShader:fragment,
    side:THREE.DoubleSide, forceSinglePass:true, transparent:true, depthTest:true, depthWrite:true,
  });
  const mesh = new THREE.Mesh(engraving(kind),material);
  mesh.renderOrder = kind==="core" ? 8 : 6;
  mesh.visible = false;
  root.add(mesh);
  return {
    show(active:boolean) { mesh.visible=active; },
    theme(dark:boolean) {
      const palette = dark ? [0xd7e2dc,0x98bdb9,0xc5ab8b,0xd7876b,0x99acaa]
        : [0x1e3939,0x345456,0x987350,0xa44330,0x445f60];
      inks.forEach((c,i)=>c.setHex(palette[i]));
      uniforms.night.value=dark ? 1 : 0;
    },
    state(phase:number,opacity:number) {
      uniforms.angle.value=tau*phase;
      uniforms.alpha.value=opacity;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
      releaseAtlas(texture);
    },
  };
}
