/** Five engraved instruments. One code atlas; the same marks are used for
 * the static 2D fallback. Sizes are in model units, not device pixels. */
type Point = [number, number, number];
export type FocusKind = "core" | "octa" | "icosa" | "obelisk" | "dodeca";
export type Pen = (p: Point, ch: string, em: number, color?: number, opacity?: number,
  rotation?: number, motion?: number, offset?: number) => void;

const { sin, cos, PI } = Math, tau = PI * 2;
const ink = 0, local = 1, brass = 2, red = 3, faint = 4;

export const focusPalette = (kind: FocusKind, night: boolean) => {
  const tint = night
    ? { core: 0x8ce0d5, octa: 0x64e0b4, icosa: 0x84d7f7, obelisk: 0xf99a78, dodeca: 0xfbd38e }
    : { core: 0x186e70, octa: 0x056b52, icosa: 0x155d87, obelisk: 0xa03121, dodeca: 0x885219 };
  return night ? [0xfff3d7, tint[kind], 0xeab572, 0xff8e73, 0x7fadaf]
    : [0x163538, tint[kind], 0x955712, 0xab3826, 0x4e7579];
};

export function engraveFocus(kind: FocusKind, put: Pen) {
  const line = (a: Point, b: Point, text: string, n: number, em: number,
    tone = ink, strength = 1, motion = 4) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const tilt = Math.atan2(dy, dx) - (dx < 0 ? PI : 0);
    for (let i = 0; i < n; i++) {
      const u = (i + .5) / n;
      put([a[0] + u * dx, a[1] + u * dy, a[2] + u * (b[2] - a[2])],
        text[i % text.length], em, tone, strength, tilt, motion);
    }
  };
  const word = (x: number, y: number, text: string, em: number, tone = ink, motion = 0, tilt = 0) => {
    for (let i = 0; i < text.length; ++i) {
      const u = (i - (text.length - 1) / 2) * em * .565;
      put([x + u * cos(tilt), y + u * sin(tilt), .22], text[i], em, tone, 1, tilt, motion);
    }
  };
  if (kind === "core") {
    // Four sectors, one vernier and an oblique orbit. No fake countdown,
    // progress ticks or score. The centre is reserved for the active profile.
    for (let i = 0; i < 96; ++i) {
      const a = PI / 2 - tau * i / 96;
      const cardinal = i % 24 === 0, major = i % 8 === 0, mid = i % 4 === 0;
      const r = cardinal ? 1.53 : 1.48;
      put([r * cos(a), r * sin(a), 0], cardinal ? "+" : major ? "|" : mid ? ":" : ".",
        cardinal ? .26 : major ? .205 : mid ? .172 : .16, cardinal ? red : major ? ink : brass,
        major ? 1 : mid ? .94 : .72, a - PI / 2);
      if (cardinal) word(1.285 * cos(a), 1.285 * sin(a), ["N", "E", "S", "W"][i / 24], .185, ink);
    }
    for (let i = 0; i < 68; ++i) {
      const a = tau * i / 68;
      put([1.12 * cos(a), 1.12 * sin(a), -.15], i % 17 === 0 ? "+" : (i % 3 ? "-" : ":"),
        i % 17 === 0 ? .20 : .143, i % 17 === 0 ? red : local, .83, a - PI / 2, 1);
    }
    // Character area varies with latitude; the hidden hemisphere is removed
    // in the shader. Three meridians read as brass ribs, not a filled ball.
    for (let j = -7; j <= 7; ++j) {
      const phi = j * PI / 16, r = .995 * cos(phi);
      const count = Math.max(8, 4 * Math.round(10 * r));
      for (let i = 0; i < count; ++i) {
        const a = tau * i / count;
        const rib = i % (count / 4) === 0;
        const c = j === 0 ? "+" : rib ? "|" : "10:101.0:"[(i + (j + 8) * 3) % 9];
        put([r * cos(a), .995 * sin(phi), r * sin(a)], c, rib ? .183 : .157,
          rib ? brass : j === 0 ? ink : local, rib || j === 0 ? 1 : .83, 0, 2);
      }
    }
    for (let i = 0; i < 97; ++i) {
      const a = tau * i / 97;
      if (i === 1 || i === 96) continue;
      put([1.81 * cos(a), 0, 1.81 * sin(a)], i === 0 ? "*" : i % 12 === 0 ? "+" : ":.--."[i % 5],
        i === 0 ? .37 : i % 12 === 0 ? .22 : .156, i % 12 === 0 ? red : brass, .98, 0, 3);
    }
    return;
  }
  if (kind === "octa") {
    // The derivative is cut through an octahedron. Its secant is a real
    // sampled sinusoid with two cusps kept outside the reading window.
    const peak: Point = [0, 1.03, 0], foot: Point = [0, -1.03, 0];
    for (const s of [-1, 1]) {
      const tip: Point = [.65 * s, 0, 0];
      line(peak, tip, "---+---", 8, .30, s < 0 ? ink : local);
      line(tip, foot, "--+----", 8, .30, s > 0 ? ink : local);
      line([0, s * 1.03, 0], [s * .18, s * .25, .42], "--:-", 5, .26, local);
      line([0, s * 1.03, 0], [-s * .20, s * .26, -.25], ".-.-", 5, .21, faint, .8);
      put([0, s * 1.03, .16], "+", .33, red, 1, 0, 4);
      put(tip, "+", .29, brass, 1, 0, 4);
    }
    for (let j = -12; j <= 12; j++) {
      const x = j / 11;
      put([x, .47 * sin(x * 4.62), .6], j % 6 ? "." : "+", j % 6 ? .235 : .29,
        j % 6 ? red : brass, 1, 0, 6);
    }
    word(0, 0, "d/dx", .337);
    return;
  }
  if (kind === "icosa") {
    // IC: 16 external pins, a cut-off corner and the exposed binary die.
    // Use real whitespace instead of the old barely visible 21×15 fill.
    for (const s of [-1, 1]) {
      for (const sign of [-1, 1]) {
        put([.68 * s, .62 * sign, 0], s < 0 && sign > 0 ? "o" : "+", .285,
          s < 0 && sign > 0 ? red : ink, 1, 0, 4);
      }
      line([-.59, .62 * s, 0], [.59, .62 * s, 0], "==--==", 7, .28, local);
      line([.68 * s, -.55, 0], [.68 * s, .55, 0], "--=--", 7, .265, local);
      for (let p = 0; p < 4; ++p) {
        const u = (p - 1.5) * .278;
        put([u, s * .829, .02], "|", .326, brass, 1, 0, 4);
        put([s * .911, u, .02], "=", .305, brass, 1, 0, 4);
      }
      line([-.465, .364 * s, .13], [.465, .364 * s, .13], "----", 5, .273, faint, .93);
      put([s * .48, .00, .16], s < 0 ? "[" : "]", .408, ink, 1, 0, 4);
    }
    word(0, 0, "01", .418, local, 4);
    return;
  }
  if (kind === "obelisk") {
    // Bamboo slips: six independent raised slats, two red cords, one seal.
    // The rolled end is deliberately higher. Uneven inscribed sprigs leave
    // clear negative intervals even at a 58 CSS px projection.
    for (let i = 0; i < 6; ++i) {
      const x = (i - 2.5) * .286, edge = i === 0 || i === 5;
      const y = .083 * sin(1.04 * i) + (i === 5 ? .061 : 0);
      const h = edge ? .813 : .732;
      const top: Point = [x, y + h, 0], bottom: Point = [x, y - h, 0];
      line(top, bottom, edge ? "=======" : "--:--=--", 8, .303, edge ? local : ink, .98);
      for (const s of [-1, 1]) {
        put([x, y + s * h, 0], edge ? "o" : "-", edge ? .235 : .291, brass, 1, 0, 4);
      }
      if (i < 5) {
        for (let row = -1; row <= 1; ++row) {
          put([x + .14, y + row * .202, .02], ":.:"[(i + row + 3) % 3], .177, local, .94, 0, 4);
        }
      }
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 9; i++) {
        put([(i - 4) * .217, .418 * s + .055 * sin(.72 * i), .12], i === 8 ? "+" : "=",
          .318, red, 1, 0, 4);
      }
    }
    put([.88, -.61, .18], "#", .277, local, 1, 0, 4);
    line([.87, -.52, .13], [1.012, -.762, .13], "-", 2, .206, red);
    return;
  }
  // A silk alphabet ribbon. The lower strand vanishes just before crossing
  // under the other strand; each counter is kept open for its letter pair.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 26; i++) {
      const a = (i + .5) * PI / 26;
      const x = s * 1.11 * sin(a), y = s * .566 * sin(2 * a) + .16 * x;
      const dx = s * 1.11 * cos(a), dy = s * 1.132 * cos(2 * a) + .16 * dx;
      const back = i >= 13;
      if (back && i >= 24) continue;
      const angle = Math.atan2(dy, dx) - (dx < 0 ? PI : 0);
      const key = i === 12 || i === 13;
      const ch = key ? "|" : i % 6 === 3 ? "+" : i % 5 === 1 ? ":" : "-";
      put([x, y, back ? -.25 : .28], ch, key ? .242 : .28, i % 6 === 3 ? red : back ? faint : local,
        back ? .89 : 1, key ? 0 : angle, 5, i / 26);
    }
    for (let i = 0; i < 10; i++) {
      const a = .322 + .122 * i, x = s * 1.221 * sin(a);
      put([x, s * .713 * sin(2 * a) + .16 * x, .22], i === 5 ? "*" : ".", .205,
        i === 5 ? red : brass, .91, 0, 5);
    }
    word(s * .612, s * .102, s < 0 ? "Aa" : "Zz", .392, ink, 5, .15);
  }
}
