export interface CheckinCardPayload {
  dateStr: string;
  profileName: string;
  daysRemaining: number | null;
  todayMinutes: number;
  streakDays: number;
  completedQuestions: number;
  targetQuestions: number;
  completedFlashcards: number;
  targetFlashcards: number;
  completionRate: number;
  subjects: Array<{ name: string; minutes: number; accuracyRate: number | null }>;
  note?: string | null;
}

/**
 * 纯本地 Canvas 生成宣纸印章风备考打卡图（PNG，零外部依赖）
 */
export function renderCheckinCardDataUrl(data: CheckinCardPayload): string {
  const W = 900;
  const H = 1140;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const fontSerif = '"LXGW WenKai", "Songti SC", "Microsoft YaHei UI", serif';
  const fontMono = '"JetBrains Mono", "Consolas", monospace';

  // 宣纸底色
  ctx.fillStyle = "#f4ede0";
  ctx.fillRect(0, 0, W, H);

  // 微点纸纹
  ctx.fillStyle = "rgba(44, 34, 26, 0.055)";
  for (let y = 26; y < H; y += 26) {
    for (let x = 26; x < W; x += 26) {
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  // 外双墨线框
  ctx.strokeStyle = "#2c221a";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(42, 42, W - 84, H - 84);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(44, 34, 26, 0.38)";
  ctx.strokeRect(52, 52, W - 104, H - 104);

  // 顶部朱砂方印「升」
  ctx.fillStyle = "#b53b2e";
  ctx.fillRect(88, 86, 62, 62);
  ctx.strokeStyle = "#8f2c21";
  ctx.lineWidth = 2;
  ctx.strokeRect(88, 86, 62, 62);
  ctx.fillStyle = "#faf6ee";
  ctx.font = `700 34px ${fontSerif}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("升", 119, 118);

  // 标题与日期
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#221c16";
  ctx.font = `700 32px ${fontSerif}`;
  ctx.fillText("ZSB Studio · 每日备考打卡", 172, 114);

  ctx.fillStyle = "#6c5f52";
  ctx.font = `500 18px ${fontMono}`;
  ctx.fillText(`${data.dateStr}  |  ${data.profileName}`, 172, 144);

  // 右上角倒计时印签
  if (data.daysRemaining !== null) {
    const tagText = data.daysRemaining >= 0 ? `距考期 ${data.daysRemaining} 天` : "考期已至";
    ctx.strokeStyle = "#b53b2e";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(W - 262, 92, 174, 48);
    ctx.fillStyle = "#b53b2e";
    ctx.font = `700 20px ${fontSerif}`;
    ctx.textAlign = "center";
    ctx.fillText(tagText, W - 175, 123);
    ctx.textAlign = "left";
  }

  // 分割线
  ctx.strokeStyle = "rgba(44, 34, 26, 0.25)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(88, 182);
  ctx.lineTo(W - 88, 182);
  ctx.stroke();

  // 核心数据 4 宫格
  const kpis = [
    { label: "今日专注时长", value: `${data.todayMinutes} min`, accent: true },
    { label: "连续打卡天数", value: `${data.streakDays} 天`, accent: false },
    { label: "今日刷题进度", value: `${data.completedQuestions} / ${data.targetQuestions}`, accent: false },
    { label: "今日 FSRS 背卡", value: `${data.completedFlashcards} / ${data.targetFlashcards}`, accent: false },
  ];

  const cardW = 348;
  const cardH = 128;
  kpis.forEach((k, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 88 + col * (cardW + 28);
    const y = 216 + row * (cardH + 22);

    ctx.fillStyle = "rgba(255, 252, 245, 0.88)";
    ctx.fillRect(x, y, cardW, cardH);
    ctx.strokeStyle = k.accent ? "rgba(181, 59, 46, 0.55)" : "rgba(44, 34, 26, 0.24)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, cardW, cardH);

    ctx.fillStyle = "#6c5f52";
    ctx.font = `500 18px ${fontSerif}`;
    ctx.fillText(k.label, x + 24, y + 42);

    ctx.fillStyle = k.accent ? "#b53b2e" : "#221c16";
    ctx.font = `700 40px ${fontMono}`;
    ctx.fillText(k.value, x + 24, y + 98);
  });

  // 计划完成度条
  const barY = 532;
  const pct = Math.max(0, Math.min(100, Math.round(data.completionRate * 100)));
  ctx.fillStyle = "#221c16";
  ctx.font = `700 21px ${fontSerif}`;
  ctx.fillText(`今日计划达成率：${pct}%`, 88, barY);

  ctx.fillStyle = "rgba(44, 34, 26, 0.12)";
  ctx.fillRect(88, barY + 18, W - 176, 16);
  ctx.fillStyle = "#b53b2e";
  ctx.fillRect(88, barY + 18, Math.round(((W - 176) * pct) / 100), 16);

  // 分科专注统计
  ctx.fillStyle = "#221c16";
  ctx.font = `700 22px ${fontSerif}`;
  ctx.fillText("学科专注分布", 88, 626);

  const subList = data.subjects.slice(0, 5);
  const maxMin = Math.max(25, ...subList.map((s) => s.minutes));
  if (subList.length === 0) {
    ctx.fillStyle = "#786a5b";
    ctx.font = `400 18px ${fontSerif}`;
    ctx.fillText("今日尚未记录分科专注，开启一轮番茄专注即可自动归档。", 88, 672);
  } else {
    subList.forEach((s, i) => {
      const y = 668 + i * 54;
      ctx.fillStyle = "#2c221a";
      ctx.font = `600 19px ${fontSerif}`;
      ctx.fillText(s.name, 88, y);

      const barX = 270;
      const barMaxW = 390;
      const fillW = Math.max(6, Math.round((s.minutes / maxMin) * barMaxW));
      ctx.fillStyle = "rgba(44, 34, 26, 0.1)";
      ctx.fillRect(barX, y - 14, barMaxW, 14);
      ctx.fillStyle = "#4d6d53";
      ctx.fillRect(barX, y - 14, fillW, 14);

      const accStr = s.accuracyRate !== null ? ` · 正确率 ${Math.round(s.accuracyRate * 100)}%` : "";
      ctx.fillStyle = "#584c3f";
      ctx.font = `500 16px ${fontMono}`;
      ctx.fillText(`${s.minutes} min${accStr}`, barX + barMaxW + 18, y);
    });
  }

  // 底部手稿备注
  const noteY = 964;
  ctx.strokeStyle = "rgba(44, 34, 26, 0.2)";
  ctx.beginPath();
  ctx.moveTo(88, noteY - 22);
  ctx.lineTo(W - 88, noteY - 22);
  ctx.stroke();

  ctx.fillStyle = "#584c3f";
  ctx.font = `500 18px ${fontSerif}`;
  const noteLine = data.note?.trim()
    ? `今日手记：${data.note.trim().slice(0, 42)}`
    : "今日手记：日拱一卒，功不唐捐。";
  ctx.fillText(noteLine, 88, noteY + 10);

  ctx.fillStyle = "#8a7c6c";
  ctx.font = `500 15px ${fontMono}`;
  ctx.fillText("OFFLINE STUDY RECORD · GENERATED BY ZSB STUDIO", 88, H - 72);

  return canvas.toDataURL("image/png");
}
