import type * as THREE from "three";
interface TypeWindow { x: number; y: number; rx: number; ry: number }
interface Edge {
  spec: {
    from: string;
    to: string;
    primary?: boolean;
  };
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Line;
  lineTotal: number;
  lineMat: THREE.Material;
}
/** 仅在选择字符星图后创建。沿用原 Three.js 投影、时钟和交互，不另开动画循环。 */
export function createCloudTide(host: HTMLElement, renderer: HTMLCanvasElement, near = false) {
  const { sin, cos, PI, min, max, abs } = Math, tau = PI * 2;
  const sky = document.createElement("canvas");
  sky.setAttribute("aria-hidden", "true");
  sky.dataset.zsbCloudTide = "";
  sky.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;user-select:none";
  const oldPosition = renderer.style.position;
  renderer.style.position = 'relative';
  // Keep the animated scene and projected links on separate layers:
  // during a drag the latter follow the camera, not the slower sky clock.
  const links = document.createElement("canvas");
  links.setAttribute("aria-hidden", "true");
  links.style.cssText = sky.style.cssText;
  if (near) host.prepend(sky);
  else host.prepend(sky, links);
  let w = 0, h = 0, d = 1, dark: boolean | null = null;
  let sc: CanvasRenderingContext2D, lc: CanvasRenderingContext2D;
  let sun: HTMLCanvasElement, haze: HTMLCanvasElement, clouds: HTMLCanvasElement;
  let tt = 0, prev = -Infinity, lastSky = -Infinity, first = true, wasStill = false;
  let red: string, navy: string, jade: string, gold: string;
  let mobile: boolean, waterY: number, waterH: number, skyH: number;
  const words = [
    'const n = 500; for (let x = 0; x < n; x++) sum += x;  ',
    'lim(x -> 0) sin(x) / x = 1;   f(x) = a*x*x + b*x + c;   ',
    'if (ready) { learn(); test(); review(); }  =>  next(i+1);  ',
    '<ZSB> :: [0x01] [0x10] [0x11] [0x00] / SHIFT + 1 ::  ',
    'return (x,y) => sqrt(x*x + y*y);  // study at dawn   ',
    '0100 1101 / 1010 1100 [1] {01} : 0011 1001 ',
  ];
  const code = (i: number) => words[Math.abs(i) % words.length];
  function surface(c: HTMLCanvasElement, W: number, H: number) {
    c.width = Math.ceil(d * W);
    c.height = Math.ceil(d * H);
    const a = c.getContext("2d");
    if (!a) throw new Error("Canvas 2D unavailable");
    a.setTransform(d, 0, 0, d, 0, 0);
    a.textAlign = "center";
    a.textBaseline = "middle";
    return a;
  }
  // 在正交坐标中一次性栅格化所需 ASCII。曲线上旋转图块，避免每个角度都新建字体缓存。
  const atlasCache = new Map<string, HTMLCanvasElement>();
  const cell = 28;
  function glyphAtlas(color: string, weight: number) {
    const key = color + weight;
    const cached = atlasCache.get(key);
    if (cached) return cached;
    const c = document.createElement("canvas");
    c.width = cell * 16;
    c.height = cell * 6;
    const ctx = c.getContext("2d")!;
    ctx.font = weight + " 20px Consolas,monospace";
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 1; i < 95; i++)
      ctx.fillText(String.fromCharCode(i + 32), (i % 16 + .5) * cell, (Math.floor(i / 16) + .5) * cell);
    atlasCache.set(key, c);
    return c;
  }
  // 按弧长而非参数等距排字；字符沿切线走向，不直接绘制整条实线。
  function trace(a: CanvasRenderingContext2D, fn: (u: number) => [number, number], n: number, s: number, txt: string, col: string, al = 1, at = 0, weight = 500) {
    let [x, y] = fn(0), length = 0, gap = s * .615, goal = at % gap, idx = Math.floor(at / gap);
    const atlas = glyphAtlas(col, weight), extent = cell * s / 20;
    a.globalAlpha = al;
    for (let i = 1; i <= n; i++) {
      let [X, Y] = fn(i / n), dx = X - x, dy = Y - y, len = Math.hypot(dx, dy);
      if (len > .0001)
        while (goal < length + len) {
          let ch = txt[(idx++) % txt.length], u = (goal - length) / len;
          if (ch !== ' ') {
            let px = x + u * dx, py = y + u * dy, turn = dx < 0 ? -1 : 1;
            let ax = turn * dx * d / len, ay = turn * dy * d / len;
            a.setTransform(ax, ay, -ay, ax, d * px, d * py);
            const glyph = ch.charCodeAt(0) - 32;
            a.drawImage(atlas, (glyph % 16) * cell, Math.floor(glyph / 16) * cell, cell, cell,
              -extent / 2, -extent / 2, extent, extent);
          }
          goal += gap;
        }
      length += len;
      x = X;
      y = Y;
    }
    a.setTransform(d, 0, 0, d, 0, 0);
    a.globalAlpha = 1;
  }
  // 日轮单独缓存，不跟着近景云层左右漂移。
  function buildSun(H: number) {
    const c = document.createElement('canvas'), a = surface(c, H, H);
    const r = min(H * .235, w * .083);
    for (let j = -r; j <= r; j += 4.4) {
      const len = Math.sqrt(r * r - j * j);
      trace(a, u => [H / 2 + len * (2 * u - 1), H / 2 + j], 3, 5.9, code(Math.floor(j + 40)), red, .94, 3 - j % 3, 800);
    }
    trace(a, u => [H / 2 + (r + 3) * cos(u * tau), H / 2 + (r + 3) * sin(u * tau)], 128, 5.4, '01', red, .8);
    return c;
  }
  // 两层云分别排字；近景在日轮前翻卷，远景从另一方向舒展。
  function buildCloud(W: number, H: number, near: boolean) {
    const c = document.createElement('canvas'), a = surface(c, W, H);
    const span = W * .5, spacing = mobile ? 230 : 385;
    for (const side of [-1, 1]) {
      const seed = side === 1 ? 1.4 : .12;
      for (let j = 0; j < 10; j++) {
        const f = j / 10, reach = span * (.93 + .073 * sin(j * .4 + seed) - (near ? .02 : .078));
        trace(a, u => {
          const x = u * reach, q = x / spacing;
          const phase = q * tau + seed + (near ? .3 : 2);
          const puff = (.5 + .5 * cos(phase)) ** 2 + .27 * sin(phase * 2.5 + f * 1.25);
          const y = (near ? .59 : .3) + f * .237 - (.216 - .07 * f) * puff + .05 * sin(q * 10 - f);
          return [span + side * (span - x), H * y];
        }, 165, mobile ? 6.85 : 8.4, code(j + 3 * side), j === 4 ? gold : jade,
          (j === 0 || j === 5 ? .82 : .46) * (near ? 1 : .72), j * 7, 600);
      }
    }
    for (let i = 0; i < 2; i++)
      trace(a, u => [W * u, H * ((near ? .78 : .56) + i * .04 + .07 * sin(11 * u + i * .4))],
        140, mobile ? 6.3 : 7.5, code(i + 2), i ? jade : gold, .55, i * 14);
    return c;
  }
  function fit(W: number, H: number, D: boolean) {
    w = W;
    h = H;
    if (dark !== D) atlasCache.clear();
    dark = D;
    mobile = w < (near ? 960 : 768);
    d = Math.min(2, devicePixelRatio, Math.sqrt(4000000 / (w * h)));
    red = D ? '#fb9979' : '#ae3c23';
    navy = D ? '#c7efe9' : '#123d46';
    jade = D ? '#7fccc0' : '#1d6265';
    gold = D ? '#f9cf87' : '#ae691d';
    sky.style.opacity = near ? (D ? ".61" : ".54") : D ? ".64" : ".69";
    links.style.opacity = ".63";
    sc = surface(sky, w, h);
    if (!near) lc = surface(links, w, h);
    skyH = mobile ? min(h * .135, 142) : min(h * .148, 154);
    waterH = mobile ? min(h * .151, 132) : min(h * .189, 206);
    waterY = h - (mobile ? 166 : 8) - waterH * .71;
    if (near) {
      skyH = mobile ? min(h * .173, 100) : min(h * .156, 147);
      waterH = mobile ? min(h * .193, 125) : min(h * .171, 187);
      waterY = h - waterH * .721;
    }
    sun = buildSun(skyH);
    haze = buildCloud(w + 104, skyH, false);
    clouds = buildCloud(w + 104, skyH, true);
    first = true;
  }
  // 远近云层沿用原有的平移与伸缩。
  function band(c: HTMLCanvasElement, y: number, H: number, near: boolean) {
    const step = mobile ? 3 : 6;
    const phase = tt * (near ? .98 : -.63);
    const span = (mobile ? 238 : 448) * (near ? 1 : 1.4);
    const phaseOffset = near ? 0 : 1.73;
    for (let x = 0; x < w; x += step) {
      const a = tau * x / span - phase + phaseOffset;
      const fold = cos(a) + .16 * cos(2 * a);
      const breathe = sin(a * .62 + phase * 1.48);
      const lift = (near ? .08 : .068) * fold;
      const compression = .1 * breathe;
      const src = x + 52 + 14 * sin(a) + (near ? 16 : 24) * sin(phase * .59);
      sc.drawImage(c, src * d, 0, step * d, c.height,
        x, y - H * (lift + compression * .6), step, H * (1 + compression));
    }
  }
  function cloudScroll(y: number, side: number) {
    const q = tt * .95 + side * 1.91;
    const x = w * (.5 + side * .328) + 25 * sin(q * .57);
    const cy = y + skyH * (.5 + .103 * cos(q));
    const r = skyH * (.24 + .055 * sin(q));
    for (let i = 0; i < 4; i++) {
      trace(sc, u => {
        const angle = 1.38 + u * (tau * 1.37 + .86 * sin(q + .76 * u));
        const radius = r * (1 - i * .112) * (1 - .88 * u);
        return [x + side * radius * cos(angle), cy + .75 * radius * sin(angle)];
      }, 74, mobile ? 6.4 : 8.1, code(i + 4), i === 1 ? gold : navy,
        i === 0 ? .84 : .52, 9 * i + 12 * tt, 600);
    }
  }
  // Print whole glyphs on travelling waterlines. Each packet owns its crest
  // and a fixed set of foam grains, so neither flashes when the camera moves.
  function seaLayer(near: boolean) {
    const H = waterH;
    const span = (mobile ? min(w*.69,286) : 424) * (near ? 1 : .71);
    const phase = tt * (near ? .191 : .107) + (near ? .193 : .012);
    const count = near ? 6 : 4;
    const em = (mobile ? 8.17 : 9.86) * (near ? 1 : .91);
    const first = -Math.floor(phase) - 1;
    for (let k=first; k<=first+Math.ceil(w/span)+2; k++) {
      const seed = k*2.397 + (near ? 0 : 1.12);
      const cx = (k+phase)*span;
      if (cx < -span*.69 || cx > w+span*.62) continue;
      const age = 1.64*tt+seed;
      const curl = .5+.5*sin(age);
      const height = H*(near ? .305+.078*curl : .098+.041*curl);
      const level = waterY + H*(near ? .504 : .338);
      const width = span*(.276+.033*cos(age*.72));
      // A long shoaling back and a much steeper nose. The low harmonics
      // travel independently through packet seams in world coordinates.
      const surfaceY = (x:number, f:number) => {
        const q = x/span;
        return level + H*(.022*sin(tau*q*1.7-1.32*tt+f)
          +.012*cos(tau*q*3.7+.85*tt-3*f)+.007*sin(51*q-2.2*tt+f*3));
      };
      for (let j=0;j<count;j++) {
        const f = j/count;
        const txt = j===0 ? '-=+==--:--~--' : j%2 ? ' ~:--  /_ .=-' : ' . + : .--~  ';
        const stepY = H*(near ? .039 : .033);
        const baseX = cx - f*width*.25;
        trace(sc,u=>{
          const x = cx+(u-.5)*span;
          const a = (x-baseX)/width;
          const b = a*(a<0 ? 1.40 : 3.24);
          const crest = Math.exp(-b*b) * (1-f*.79);
          const lift = height*crest*(near ? .135 : 1+.066*sin(a*12+age+f));
          return [x,surfaceY(x,f)+j*stepY-lift];
        },mobile ? 68 : 96,em*(j===0?1.08:1),txt,
          j===0 && near ? navy : j===2 && near ? gold : jade,
          (near ? .92 : .54)*(1-.58*f),j*9, j===0 ? 700 : 500);
      }
      if (!near) continue;
      // A plunging breaker, with a long approach and a short overhang.
      // Its successive streamlines bend around the same hollow centre.
      const crest = surfaceY(cx,0) - height;
      const r = H * (.128+.048*curl);
      const yc = crest+r;
      // Remove distant ripples inside the hollow, without painting a
      // background. The reusable soft mask only touches the sky canvas.
      if (brush) {
        sc.globalCompositeOperation = "destination-out";
        sc.drawImage(fade,cx-1.77*r,yc-1.18*r,3.40*r,2.18*r);
        sc.globalCompositeOperation = "source-over";
      }
      const foam = dark ? '#ecfff8' : '#0a434d';
      const jets = ['--=+--/==~','::01/ :~:','-~..= :+',' .://: -','  ~: .: '];
      for (let j=0;j<5;j++) {
        const f=j/5;
        const rr=r*(1-.90*f);
        const coast = cx-width*(1.35-.51*f);
        const y0 = surfaceY(coast,f)+H*(.034*j-.061);
        const a0 = -1.98+.13*f, a1 = 1.39+1.09*curl-.19*j;
        const x1 = cx+rr*cos(a0), y1=yc+rr*sin(a0);
        // Vary the slope of the face and curl the lip back into the trough.
        trace(sc,u=>{
          if (u<.5) {
            const t=u*2, v=1-t;
            return [coast*v*v*v+3*(coast+width*.63)*v*v*t+3*(x1-r*.96)*v*t*t+x1*t*t*t,
              y0*v*v*v+3*(y0-H*.021)*v*v*t+3*(y1+r*.43)*v*t*t+y1*t*t*t];
          }
          const t=2*u-1, a=a0+(a1-a0)*t;
          const rho=rr*(1-.65*t*t);
          return [cx+rho*cos(a)+t*r*.33,yc+rho*sin(a)*.97];
        },64,em*(j===0?1.21:1.02),jets[j],
          j===0 ? foam : j===2 ? gold : j===3 ? navy : jade,
          1-f*.65,0,j===0 ? 800 : 600);
      }
      // Broken white-water streaks trailing the moving front.
      for (let j=0;j<3;j++) {
        trace(sc,u=>{
          const x=cx+r*(.18+u*(2.22+.28*j));
          return [x,surfaceY(x,0)+j*em*.61-r*.32*(1-u)**2 + 2.4*sin(13*u+age+j)];
        },24,em,j===0?'~+ =:o-::':'.: -~.  ',j===0?navy:jade,.84-.15*j,0,700);
      }
      sc.font='bold '+(em*1.09)+'px Consolas,monospace';
      for(let j=0;j<22;j++) {
        const f=(tt*(.76+.17*sin(j*8))+j*.618+100+sin(seed))%1;
        const dist=r*(1.03+.47*cos(j*9.17));
        const x=cx+r*(.09+.5*sin(j*44))+f*dist;
        const y=crest+r*(.12+f*(1.89*f-1.88-.63*sin(j*2.4)));
        sc.globalAlpha=(.61+.37*curl)*sin(PI*f);
        sc.fillStyle=j%7===0?gold:j%3===1?foam:navy;
        sc.fillText("..+:o."[j%6],x,y);
      }
      sc.globalAlpha=1;
    }
  }
  function atmosphere() {
    sc.clearRect(0, 0, w, h);
    sc.globalAlpha = 1;
    const y = near ? -.04 * skyH : mobile ? 39 : 16;
    band(haze, y, skyH, false);
    sc.drawImage(sun, w * (near && !mobile ? .683 : .5) - skyH / 2, y - .08 * skyH, skyH, skyH);
    band(clouds, y, skyH, true);
    cloudScroll(y, -1);
    cloudScroll(y, 1);
    seaLayer(false);
    seaLayer(true);
    const g = sc.createLinearGradient(0, waterY + waterH * .54, 0, waterY + waterH * .703);
    g.addColorStop(0, '#000');
    g.addColorStop(1, '#0000');
    sc.globalCompositeOperation = 'destination-in';
    sc.fillStyle = g;
    sc.fillRect(0, 0, w, h);
    sc.globalCompositeOperation = 'source-over';
  }

  function position(v: THREE.Vector3, cam: THREE.Camera, tmp: THREE.Vector3) { tmp.copy(v).project(cam); return [(tmp.x + 1) * w * .5, (1 - tmp.y) * h * .5]; }
  // Subtract only the background links behind the five legible instruments.
  // Project the same pivots as the WebGL pass, including drag, hover and zoom.
  // Nothing is painted on the paper, the clouds or the glyphs themselves.
  const fade = document.createElement("canvas");
  fade.width = fade.height = 128;
  const brush = fade.getContext("2d");
  if (brush) {
    const falloff = brush.createRadialGradient(64, 64, 46, 64, 64, 64);
    falloff.addColorStop(0, "#000");
    falloff.addColorStop(1, "#0000");
    brush.fillStyle = falloff;
    brush.fillRect(0, 0, 128, 128);
  }
  function clearBehindType(fronts: readonly TypeWindow[]) {
    if (!brush) return;
    lc.globalCompositeOperation = "destination-out";
    for (const {x, y, rx, ry} of fronts) {
      if (rx > 0) lc.drawImage(fade, x-rx, y-ry, 2*rx, 2*ry);
    }
    lc.globalCompositeOperation = "source-over";
  }
  function paths(camera: THREE.Camera, edges: readonly Edge[], cur: string | null, tmp: THREE.Vector3) {
    for (let i = 0; i < edges.length; i++) {
      let e = edges[i], l = e.line, opacity = e.lineMat.opacity, strong = e.spec.primary;
      if (opacity < .075 || l.geometry.drawRange.count < 3)
        continue;
      let pts = e.curve, lim = min(1, (l.geometry.drawRange.count - 1) / max(1, e.lineTotal - 1));
      let a = position(pts.v0, camera, tmp), b = position(pts.v1, camera, tmp), c = position(pts.v2, camera, tmp);
      if (!a.concat(b, c).every((v) => Number.isFinite(v) && abs(v) < max(w, h) * 4))
        continue;
      const active = cur && (e.spec.from === cur || e.spec.to === cur);
      trace(lc, u => {
        const t = u * lim, v = 1 - t;
        return [
          v * v * a[0] + 2 * v * t * b[0] + t * t * c[0],
          v * v * a[1] + 2 * v * t * b[1] + t * t * c[1],
        ];
      }, 12, mobile ? 7.25 : 8.5, code(i), active ? red : strong ? navy : jade,
        min(.91, opacity * 1.85), i * 9 + tt * (active ? 18 : 4), active ? 800 : 500);
    }
  }
  return {
    draw(width: number, height: number, isDark: boolean, camera: THREE.Camera, edges: readonly Edge[], fronts: readonly TypeWindow[], spotlight: string | null, tmp: THREE.Vector3, elapsed: number, reduced: boolean, interacting: boolean) {
      if (!width || !height)
        return;
      if (w !== width || h !== height || dark !== isDark)
        fit(width, height, isDark);
      const reset = first || wasStill !== reduced;
      tt = reduced ? 0 : elapsed;
      if (reset || (!reduced && elapsed - lastSky >= 1 / (interacting ? 15 : 30) - .001)) {
        atmosphere();
        lastSky = elapsed;
      }
      if (!near && (reset || elapsed - prev >= 1 / (interacting ? 60 : 30) - .001)) {
        lc.clearRect(0, 0, w, h);
        paths(camera, edges, spotlight, tmp);
        clearBehindType(fronts);
        prev = elapsed;
      }
      wasStill = reduced;
      first = false;
    },
    dispose() {
      atlasCache.clear();
      sky.remove();
      links.remove();
      renderer.style.position = oldPosition;
    }
  };
}
