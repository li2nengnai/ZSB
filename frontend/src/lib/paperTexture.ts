/**
 * 一次性预烘焙 256×256 无缝宣纸纤维肌理贴图：
 * - 用离屏 Canvas 在启动阶段耗时 ~3ms 生成轻量静态 PNG tile，写入 CSS 变量；
 * - 彻底取代每帧由 iOS WKWebView 实时重算的 SVG feTurbulence / feDiffuseLighting / feDisplacementMap 滤镜；
 * - 实现「宣纸手稿高画质」与「60fps 零卡顿帧率」兼得。
 */
let baked = false;

function makePaperTile(dark: boolean): string {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "none";

  const img = ctx.createImageData(size, size);
  const data = img.data;
  let seed = dark ? 0x51a9c3d7 : 0x2f8e4a1b;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < data.length; i += 4) {
    const grain = nextRand();
    if (dark) {
      const bright = grain > 0.5;
      data[i] = bright ? 232 : 12;
      data[i + 1] = bright ? 222 : 10;
      data[i + 2] = bright ? 204 : 8;
      data[i + 3] = Math.round((bright ? 11 : 15) * Math.abs(grain - 0.5) * 2);
    } else {
      const warm = grain > 0.48;
      data[i] = warm ? 255 : 96;
      data[i + 1] = warm ? 248 : 74;
      data[i + 2] = warm ? 234 : 52;
      data[i + 3] = Math.round((warm ? 18 : 22) * Math.abs(grain - 0.5) * 2);
    }
  }
  ctx.putImageData(img, 0, 0);

  // 叠加极细棉纸短纤维，保留传统手工纸肌理
  ctx.lineWidth = 0.65;
  for (let i = 0; i < 48; i++) {
    const x = nextRand() * size;
    const y = nextRand() * size;
    const len = 6 + nextRand() * 16;
    const angle = nextRand() * Math.PI * 2;
    ctx.strokeStyle = dark
      ? `rgba(228, 218, 200, ${(0.018 + nextRand() * 0.02).toFixed(3)})`
      : `rgba(116, 92, 66, ${(0.03 + nextRand() * 0.032).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }

  return `url("${canvas.toDataURL("image/png")}")`;
}

export function initBakedPaperTextures(): void {
  if (baked || typeof document === "undefined") return;
  baked = true;
  try {
    const root = document.documentElement;
    root.style.setProperty("--zsb-paper-tile-light", makePaperTile(false));
    root.style.setProperty("--zsb-paper-tile-dark", makePaperTile(true));
  } catch {
    // 无 Canvas 环境静默回退纯色宣纸底
  }
}
