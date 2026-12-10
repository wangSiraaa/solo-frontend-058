// 五线谱矢量渲染器：纯 Canvas 2D 路径绘制，无任何图片资源。
// 同一份渲染代码被三条路径复用：
//   1) Worker + OffscreenCanvas 后台整页预绘（改进版默认）
//   2) 主线程微切片（每小节让出一次，无长任务的回退方案）
//   3) 翻页瞬间同步整页硬画（老版对照路径，用于实测掉帧对比）
// 所有坐标均为设计坐标（PAGE_W × PAGE_H），由调用方通过 setTransform(scale,...) 映射到设备像素。

import { CLEFS } from '../music/catalog.js';

export const PAGE_W = 1400;
export const PAGE_H = 1980; // A4 比例 √2

const INK = '#15171c';
const LIGHT_INK = '#5b606b';
const STAFF = '#20242c';

// ---------- 几何排版 ----------

export function layoutPage(page, opts = {}) {
  const W = opts.width ?? PAGE_W;
  const H = opts.height ?? PAGE_H;
  const part = opts.part ?? page.part ?? null;
  const piece = opts.piece ?? page.piece ?? null;
  const marginX = opts.marginX ?? 150;      // 左侧留给谱号/拍号
  const rightMargin = opts.rightMargin ?? 72;
  const g = opts.lineGap ?? 10;            // 相邻谱线间距（一个“间”）
  const topY0 = opts.topY ?? 182;
  const bottomBound = H - 104;
  const contentW = W - marginX - rightMargin;
  const systems = page.systems ?? [];
  const n = Math.max(1, systems.length);

  // 各系统顶线的纵向位置：按页数均匀撑满可用高度（稀疏页自然更舒展）
  let pitch = n > 1 ? (bottomBound - 4 * g - topY0) / (n - 1) : 0;

  const pxPerBeatMax = opts.pxPerBeat ?? 60;
  const beatsPerBar = piece?.beatsPerBar ?? 4;
  const laidSystems = systems.map((sys, si) => {
    const topLineY = topY0 + si * pitch;
    const measures = sys.measures ?? [];
    const M = Math.max(1, measures.length);
    const totalBeats = measures.reduce(
      (acc, m) => acc + (m.notes ?? []).reduce((a, nt) => a + (nt.d ?? 1), 0), 0,
    ) || beatsPerBar * M;
    // 每拍像素：优先目标密度，空间不足时压缩（保证十六分音符不重叠）
    const px = Math.min(pxPerBeatMax, (contentW - 26 * M) / Math.max(0.001, totalBeats));

    const clefTopStep = (CLEFS[part?.clef ?? page.part?.clef] ?? CLEFS.G).topStep;
    let cursorX = marginX;
    const laidMeasures = measures.map((m, mi) => {
      const mTotal = (m.notes ?? []).reduce((a, nt) => a + (nt.d ?? 1), 0) || beatsPerBar;
      const innerW = mTotal * px;
      const baseW = 26 + innerW;
      const extra = (contentW - M * baseW) / M;
      const w = baseW + Math.max(0, extra);
      const x0 = cursorX;
      cursorX += w;
      const startX = x0 + (w - innerW) / 2;

      let cum = 0;
      const laidNotes = (m.notes ?? []).map((nt) => {
        const x = startX + (cum + (nt.d ?? 1) / 2) * px;
        cum += nt.d ?? 1;
        const y = topLineY + (clefTopStep - (nt.s ?? 0)) * (g / 2);
        const middleY = topLineY + 2 * g;
        const stemUp = nt.r ? false : y >= middleY - g * 0.4;
        const rx = opts.noteRx ?? 6.6;
        const ry = opts.noteRy ?? 4.9;
        const stemLen = opts.stemLen ?? 3.3 * g;
        const stemX = stemUp ? x + rx * 0.85 : x - rx * 0.85;
        const stemEndY = stemUp ? y - stemLen : y + stemLen;
        return { note: nt, x, y, stemUp, rx, ry, stemLen, stemX, stemEndY };
      });

      return { measure: m, index: mi, x0, x1: x0 + w, w, topLineY, g, laidNotes };
    });

    return { sys, index: si, topLineY, g, measures: laidMeasures };
  });

  return { W, H, marginX, rightMargin, contentW, g, topY0, pitch, systems: laidSystems };
}

// ---------- 基础图形 ----------

function setInk(ctx, width = 1.6, color = INK) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function drawStaffLines(ctx, ls) {
  const { topLineY, g } = ls;
  const geo = ls.geo;
  setInk(ctx, 1.4, STAFF);
  ctx.beginPath();
  for (let k = 0; k < 5; k++) {
    const y = topLineY + k * g;
    ctx.moveTo(geo.marginX, y);
    ctx.lineTo(geo.W - geo.rightMargin, y);
  }
  ctx.stroke();
}

function drawBarLine(ctx, lm, { final = false } = {}) {
  const { x1, topLineY, g } = lm;
  const y0 = topLineY;
  const y1 = topLineY + 4 * g;
  if (final) {
    setInk(ctx, 1.6, INK);
    ctx.beginPath(); ctx.moveTo(x1 - 7, y0); ctx.lineTo(x1 - 7, y1); ctx.stroke();
    setInk(ctx, 4.2, INK);
    ctx.beginPath(); ctx.moveTo(x1, y0 - 1); ctx.lineTo(x1, y1 + 1); ctx.stroke();
  } else {
    setInk(ctx, 1.5, STAFF);
    ctx.beginPath(); ctx.moveTo(x1, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
}

// 矢量谱号（不依赖音乐字体，避免无字形环境出豆腐块）
function drawClef(ctx, clefId, x, topLineY, g) {
  if (clefId === 'G') {
    // 高音 G 谱号：螺旋中心绕在 G4 线（顶线下第 3 条，y=top+3g）
    const cy = topLineY + 3 * g;
    ctx.save();
    ctx.translate(x, cy);
    setInk(ctx, 2.6, INK);
    ctx.beginPath();
    ctx.moveTo(2, 2.2 * g);
    ctx.bezierCurveTo(-6 * g * 0.5, 1.4 * g, -7 * g * 0.5, 0.2 * g, -2 * g * 0.5, -0.2 * g);
    ctx.bezierCurveTo(3 * g * 0.5, -0.7 * g, 5 * g * 0.4, -1.6 * g, 1 * g * 0.5, -2.1 * g);
    ctx.bezierCurveTo(-3 * g * 0.2, -2.5 * g, -5 * g * 0.4, -1.7 * g, -3 * g * 0.2, -1.1 * g);
    ctx.bezierCurveTo(-1 * g * 0.1, -0.6 * g, 2 * g * 0.3, -0.9 * g, 2.4 * g * 0.5, -1.5 * g);
    ctx.bezierCurveTo(3 * g * 0.7, -2.4 * g, 1 * g * 0.4, -3.1 * g, -1 * g * 0.2, -2.7 * g);
    ctx.stroke();
    // 下延尾巴
    ctx.beginPath();
    ctx.moveTo(1 * g * 0.2, -0.4 * g);
    ctx.bezierCurveTo(2.4 * g * 0.4, 1.2 * g, 2 * g * 0.5, 2.6 * g, -1 * g * 0.1, 3.4 * g);
    ctx.bezierCurveTo(-2.6 * g * 0.3, 4.1 * g, -4 * g * 0.2, 3.2 * g, -2.4 * g * 0.5, 2.7 * g);
    ctx.stroke();
    ctx.restore();
  } else if (clefId === 'C') {
    // 中音 C 谱号：两个相向的弧 + 指向中央 C 线（第 3 线）
    const cy = topLineY + 2 * g;
    ctx.save();
    ctx.translate(x, cy);
    setInk(ctx, 2.6, INK);
    ctx.beginPath();
    ctx.moveTo(-1.5 * g, -2.6 * g);
    ctx.bezierCurveTo(-0.2 * g, -2.2 * g, 0.6 * g, -1.2 * g, 0.2 * g, 0);
    ctx.bezierCurveTo(0.6 * g, 1.2 * g, -0.2 * g, 2.2 * g, -1.5 * g, 2.6 * g);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(1.5 * g, -2.6 * g);
    ctx.bezierCurveTo(0.2 * g, -2.2 * g, -0.6 * g, -1.2 * g, -0.2 * g, 0);
    ctx.bezierCurveTo(-0.6 * g, 1.2 * g, 0.2 * g, 2.2 * g, 1.5 * g, 2.6 * g);
    ctx.stroke();
    ctx.restore();
  } else {
    // 低音 F 谱号：弧线 + 两点夹住 F3 线（顶线下第 4 条 = 底线上方，y=top+3g 附近）
    const cy = topLineY + 3 * g;
    ctx.save();
    ctx.translate(x, cy);
    setInk(ctx, 2.8, INK);
    ctx.beginPath();
    ctx.moveTo(-1.6 * g, -1.9 * g);
    ctx.bezierCurveTo(1.6 * g * 0.7, -1.7 * g, 2.2 * g * 0.8, -0.2 * g, 1.2 * g * 0.6, 0.9 * g);
    ctx.bezierCurveTo(0.4 * g * 0.3, 1.7 * g, -1.4 * g, 1.9 * g, -2 * g * 0.4, 1.2 * g);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(2.1 * g, -0.55 * g, 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(2.1 * g, 0.55 * g, 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawTimeSignature(ctx, beats, x, topLineY, g) {
  ctx.save();
  ctx.fillStyle = INK;
  ctx.font = `700 ${Math.round(2.5 * g)}px "DejaVu Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(beats), x, topLineY + 1.35 * g);
  ctx.fillText('4', x, topLineY + 2.75 * g);
  ctx.restore();
}

function drawAccidental(ctx, alter, x, y, g) {
  if (!alter) return;
  ctx.save();
  setInk(ctx, 1.8, INK);
  if (alter > 0) {
    // 升号 #
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 11); ctx.lineTo(x - 3, y + 11);
    ctx.moveTo(x + 3, y - 12); ctx.lineTo(x + 5, y + 10);
    ctx.stroke();
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - 8, y - 4); ctx.lineTo(x + 8, y - 6);
    ctx.moveTo(x - 8, y + 4); ctx.lineTo(x + 8, y + 2);
    ctx.stroke();
  } else {
    // 降号 b
    ctx.beginPath();
    ctx.moveTo(x - 2, y - 13); ctx.lineTo(x - 2, y + 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x + 2.5, y + 4, 4.6, 3.6, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = INK; ctx.fill();
  }
  ctx.restore();
}

function drawLedgerLines(ctx, ln, lnm) {
  const { x, y, note, rx } = ln;
  const { topLineY, g } = lnm;
  const half = g / 2;
  setInk(ctx, 1.5, STAFF);
  ctx.beginPath();
  // 上方加线
  for (let ly = topLineY - g; ly >= y - half - 0.1; ly -= g) {
    ctx.moveTo(x - rx - 3.5, ly); ctx.lineTo(x + rx + 3.5, ly);
  }
  // 下方加线
  for (let ly = topLineY + 4 * g + g; ly <= y + half + 0.1; ly += g) {
    ctx.moveTo(x - rx - 3.5, ly); ctx.lineTo(x + rx + 3.5, ly);
  }
  ctx.stroke();
  void note;
}

function drawNoteHead(ctx, ln) {
  const { x, y, note, rx, ry } = ln;
  const open = note.d >= 2; // 二分/全音符空心
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.32);
  if (open) {
    setInk(ctx, 2.1, INK);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawStem(ctx, ln) {
  const { stemX, y, stemEndY, note } = ln;
  if (note.d >= 4) return; // 全音符无符干
  setInk(ctx, 1.7, INK);
  ctx.beginPath();
  ctx.moveTo(stemX, y);
  ctx.lineTo(stemX, stemEndY);
  ctx.stroke();
}

function drawFlag(ctx, x, yEnd, dir, levels) {
  // 未束组的符尾：dir=+1 符干向上（符尾在顶端右侧），dir=-1 向下
  ctx.save();
  ctx.fillStyle = INK;
  for (let l = 0; l < levels; l++) {
    const oy = l * 7 * dir;
    ctx.beginPath();
    if (dir > 0) {
      ctx.moveTo(x, yEnd + oy);
      ctx.bezierCurveTo(x + 12, yEnd + 2 + oy, x + 16, yEnd + 12 + oy, x + 6, yEnd + 19 + oy);
      ctx.bezierCurveTo(x + 11, yEnd + 10 + oy, x + 8, yEnd + 4 + oy, x, yEnd + 3 + oy);
    } else {
      ctx.moveTo(x, yEnd + oy);
      ctx.bezierCurveTo(x - 12, yEnd - 2 + oy, x - 16, yEnd - 12 + oy, x - 6, yEnd - 19 + oy);
      ctx.bezierCurveTo(x - 11, yEnd - 10 + oy, x - 8, yEnd - 4 + oy, x, yEnd - 3 + oy);
    }
    ctx.fill();
  }
  ctx.restore();
}

function drawBeamQuad(ctx, a, b, thickness) {
  // a/b 为符干端点 {x,y}，沿线段法向扩展成梁
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * thickness / 2;
  const ny = (dx / len) * thickness / 2;
  ctx.beginPath();
  ctx.moveTo(a.x + nx, a.y + ny);
  ctx.lineTo(b.x + nx, b.y + ny);
  ctx.lineTo(b.x - nx, b.y - ny);
  ctx.lineTo(a.x - nx, a.y - ny);
  ctx.closePath();
  ctx.fill();
}

function drawArticulation(ctx, ln) {
  const { x, y, stemUp, note, g } = ln;
  if (note.art === 'stacc') {
    const dy = stemUp ? -13 : 13;
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(x, y + dy, 2.7, 0, Math.PI * 2); ctx.fill();
  } else if (note.art === 'accent') {
    const dy = stemUp ? -15 : 15;
    setInk(ctx, 2.4, INK);
    const yy = y + dy;
    const s = stemUp ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(x - 7, yy + 4 * s); ctx.lineTo(x, yy - 3 * s); ctx.lineTo(x + 7, yy + 4 * s);
    ctx.stroke();
  }
  void g;
}

function drawRest(ctx, ln, lnm) {
  const { x, y, note } = ln;
  const g = lnm.g;
  const d = note.d;
  ctx.save();
  setInk(ctx, 3.2, INK);
  if (d >= 4) {
    // 全休止：悬挂在谱线上方
    ctx.fillStyle = INK;
    ctx.fillRect(x - 13, y - 2 * g + 1, 26, 7);
  } else if (d >= 2) {
    // 二分休止：坐在谱线上
    ctx.fillStyle = INK;
    ctx.fillRect(x - 13, y + 2 * g - 8, 26, 7);
  } else if (d >= 1) {
    // 四分休止：锯齿
    ctx.beginPath();
    ctx.moveTo(x - 7, y - 17);
    ctx.lineTo(x + 6, y - 9);
    ctx.lineTo(x - 5, y + 1);
    ctx.lineTo(x + 7, y + 11);
    ctx.lineTo(x - 2, y + 19);
    ctx.stroke();
  } else {
    // 八分 / 十六分休止
    const levels = d <= 0.25 ? 2 : 1;
    setInk(ctx, 3.4, INK);
    ctx.beginPath();
    ctx.moveTo(x - 3, y + 15);
    ctx.lineTo(x + 7, y - 13);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.ellipse(x + 8, y - 16, 4.6, 3.6, -0.5, 0, Math.PI * 2); ctx.fill();
    for (let l = 0; l < levels; l++) {
      const oy = l * 8;
      ctx.beginPath();
      ctx.moveTo(x + 6 + oy * 0.4, y - 12 + oy);
      ctx.quadraticCurveTo(x + 17, y - 8 + oy, x + 10, y + 2 + oy);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---------- 弓法与小节锚点（吃进排练修订的两类标记） ----------

function drawBowMark(ctx, bow, lnm, noteIndexToLaid) {
  if (!bow) return;
  const { topLineY, g } = lnm;
  const laneY = topLineY - 34;
  if (bow.k === 'down') {
    const x = (noteIndexToLaid?.[0]?.x ?? lnm.x0 + 34);
    setInk(ctx, 2.4, INK);
    ctx.beginPath();
    ctx.moveTo(x - 9, laneY + 11); ctx.lineTo(x - 9, laneY);
    ctx.lineTo(x + 9, laneY); ctx.lineTo(x + 9, laneY + 11);
    ctx.stroke();
  } else if (bow.k === 'up') {
    const x = (noteIndexToLaid?.[0]?.x ?? lnm.x0 + 34);
    setInk(ctx, 2.4, INK);
    ctx.beginPath();
    ctx.moveTo(x - 9, laneY); ctx.lineTo(x, laneY + 12); ctx.lineTo(x + 9, laneY);
    ctx.stroke();
  } else if (bow.k === 'slur') {
    const a = noteIndexToLaid?.[bow.from];
    const b = noteIndexToLaid?.[bow.to];
    if (a && b) {
      const above = (a.y + b.y) / 2 < topLineY + 2 * g;
      const yA = a.y - (above ? 14 : -14);
      const yB = b.y - (above ? 14 : -14);
      const arch = above ? -30 : 30;
      setInk(ctx, 2.3, INK);
      ctx.beginPath();
      ctx.moveTo(a.x, yA);
      ctx.quadraticCurveTo((a.x + b.x) / 2, (yA + yB) / 2 + arch, b.x, yB);
      ctx.stroke();
    }
  }
  // detache 不再额外画符号（分弓由音符断奏点表达）
}

function drawAnchor(ctx, label, lnm) {
  if (!label) return;
  const { x0, topLineY } = lnm;
  const y = topLineY - 82;
  ctx.save();
  ctx.font = '700 17px "DejaVu Sans", sans-serif';
  const tw = ctx.measureText(label).width;
  const bw = Math.max(30, tw + 18);
  const bh = 25;
  const bx = x0 + 2;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(bx, y, bw, bh, 5);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx + bw / 2, y + bh / 2 + 1);
  // 锚点引线：从记号框指向小节起点
  setInk(ctx, 1.2, LIGHT_INK);
  ctx.beginPath(); ctx.moveTo(bx + bw / 2, y + bh); ctx.lineTo(x0 + 6, topLineY - 6); ctx.stroke();
  ctx.restore();
}

// ---------- 页面级绘制 ----------

export function drawPageChrome(ctx, page, geo, opts = {}) {
  const { W, H } = geo;
  const part = opts.part ?? page.part ?? null;
  const piece = opts.piece ?? page.piece ?? null;
  ctx.save();
  ctx.fillStyle = '#fdfdfb';
  ctx.fillRect(0, 0, W, H);

  const partName = part?.nameEn ?? '';
  const pieceTitle = piece?.titleEn ?? '';
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = '700 27px "DejaVu Sans", sans-serif';
  ctx.fillText(partName, 72, 66);
  ctx.font = '400 17px "DejaVu Sans", sans-serif';
  ctx.fillStyle = LIGHT_INK;
  ctx.fillText(part?.section ? `${part.section} · ${part.clef} clef` : '', 72, 94);

  ctx.textAlign = 'right';
  ctx.font = '700 24px "DejaVu Sans", sans-serif';
  ctx.fillStyle = INK;
  ctx.fillText(pieceTitle, W - 72, 64);
  ctx.font = '400 16px "DejaVu Sans", sans-serif';
  ctx.fillStyle = LIGHT_INK;
  const total = opts.pageCount ?? page.totalPages ?? '';
  ctx.fillText(total ? `Page ${page.index + 1} / ${total}` : `Page ${page.index + 1}`, W - 72, 92);

  // 速度标记（矢量小音符 + 文本，避免音乐字体缺失）
  const tempo = piece?.tempo ?? 96;
  ctx.textAlign = 'left';
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.ellipse(78, 124, 6, 4.4, -0.32, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(83.5, 96, 1.8, 28);
  ctx.font = '700 18px "DejaVu Sans", sans-serif';
  ctx.fillText(`= ${tempo}`, 94, 126);

  setInk(ctx, 1.2, '#d8dbe2');
  ctx.beginPath(); ctx.moveTo(72, 146); ctx.lineTo(W - 72, 146); ctx.stroke();

  // 页脚页码（ASCII，保证 Worker 位图一致）
  ctx.textAlign = 'center';
  ctx.font = '400 17px "DejaVu Sans", sans-serif';
  ctx.fillStyle = LIGHT_INK;
  ctx.fillText(`— ${page.index + 1} —`, W / 2, H - 44);
  ctx.restore();
}

function resolveRevision(page, opts) {
  const rev = opts.revision ?? null;
  return {
    anchors: rev?.anchors instanceof Map ? rev.anchors : new Map((rev?.anchors ?? []).map((a) => [a.measure, a.label])),
    bowings: rev?.bowings instanceof Map ? rev.bowings : new Map((rev?.bowings ?? []).map((b) => [b.measure, b])),
  };
}

export function drawSystemStaff(ctx, laidSys, opts = {}) {
  const geo = opts._geo ?? laidSys.geo;
  laidSys.geo = geo;
  drawStaffLines(ctx, laidSys);
  const clef = opts.clefId ?? 'G';
  drawClef(ctx, clef, 60, laidSys.topLineY, laidSys.g);
  if (laidSys.index === 0) {
    const beats = opts.beatsPerBar ?? 4;
    drawTimeSignature(ctx, beats, 126, laidSys.topLineY, laidSys.g);
  }
}

export function renderMeasure(ctx, lnm, laidSys, opts = {}) {
  const { measure, laidNotes, topLineY, g } = lnm;
  const rev = opts._rev ?? null;
  const anchor = rev?.anchors?.get(measure.no) ?? measure.anchor;
  const bow = rev?.bowings?.get(measure.no) ?? measure.bow;

  drawAnchor(ctx, anchor, lnm);

  // 小节线（系统最后一小节由调用方画终止线）
  drawBarLine(ctx, lnm);

  // 按 beam 组分类
  const groups = new Map();
  for (const ln of laidNotes) {
    if (ln.note.r || ln.note.g == null) continue;
    if (!groups.has(ln.note.g)) groups.set(ln.note.g, []);
    groups.get(ln.note.g).push(ln);
  }

  // 加线 + 变音记号 + 符头 + 休止
  for (const ln of laidNotes) {
    if (ln.note.r) { drawRest(ctx, ln, lnm); continue; }
    drawLedgerLines(ctx, ln, lnm);
    drawAccidental(ctx, ln.note.a, ln.x - ln.rx - 9, ln.y, g);
    drawNoteHead(ctx, ln);
  }

  // 符干与梁 / 符尾
  for (const [, group] of groups) {
    if (group.length >= 2) {
      const up = group.reduce((s, l) => s + (l.stemUp ? 1 : -1), 0) >= 0;
      // 统一组方向（按多数），重算端点方向
      const dir = up ? 1 : -1;
      for (const ln of group) {
        ln.stemUp = up;
        ln.stemX = ln.x + (up ? ln.rx * 0.85 : -ln.rx * 0.85);
        ln.stemEndY = ln.y + (up ? -ln.stemLen : ln.stemLen);
        drawStem(ctx, ln);
      }
      ctx.fillStyle = INK;
      const first = group[0];
      const last = group[group.length - 1];
      const a = { x: first.stemX, y: first.stemEndY };
      const b = { x: last.stemX, y: last.stemEndY };
      drawBeamQuad(ctx, a, b, 5.6);
      const maxLevel = Math.max(...group.map((l) => l.note.bl ?? 1));
      if (maxLevel >= 2) {
        const off = 7.5 * dir; // 第二根梁向符头方向偏移
        drawBeamQuad(ctx, { x: a.x, y: a.y + off }, { x: b.x, y: b.y + off }, 4.6);
      }
      if (maxLevel >= 3) {
        const off = 15 * dir; // 第三根梁（三十二分）
        drawBeamQuad(ctx, { x: a.x, y: a.y + off }, { x: b.x, y: b.y + off }, 4.2);
      }
    } else {
      const ln = group[0];
      drawStem(ctx, ln);
      if ((ln.note.d ?? 1) <= 0.5) drawFlag(ctx, ln.stemX, ln.stemEndY, ln.stemUp ? 1 : -1, ln.note.d <= 0.25 ? 2 : 1);
    }
  }

  // 无束组的单音符干/符尾
  for (const ln of laidNotes) {
    if (ln.note.r || ln.note.g != null) continue;
    drawStem(ctx, ln);
    if ((ln.note.d ?? 1) <= 0.5) drawFlag(ctx, ln.stemX, ln.stemEndY, ln.stemUp ? 1 : -1, ln.note.d <= 0.25 ? 2 : 1);
  }

  // 奏法点 / 重音
  for (const ln of laidNotes) {
    if (!ln.note.r) drawArticulation(ctx, ln);
  }

  // 弓法标记（用 laidNotes 索引映射到音符坐标）
  const indexToLaid = laidNotes;
  drawBowMark(ctx, bow, lnm, indexToLaid);
}

// 整页渲染（Worker / 同步硬画共用）。调用前由调用方设置好 scale 变换。
export function renderPage(ctx, page, opts = {}) {
  const geo = layoutPage(page, opts);
  const rev = resolveRevision(page, opts);
  drawPageChrome(ctx, page, geo, opts);
  const clefId = opts.part?.clef ?? page.part?.clef ?? 'G';
  const beatsPerBar = opts.piece?.beatsPerBar ?? page.piece?.beatsPerBar ?? 4;
  geo.systems.forEach((ls, si) => {
    ls.geo = geo;
    drawSystemStaff(ctx, ls, { ...opts, _geo: geo, clefId, beatsPerBar });
    ls.measures.forEach((lm, mi) => {
      renderMeasure(ctx, lm, ls, { ...opts, _rev: rev });
      // 全曲/本页最后一小节叠加双终止线（普通小节线已在 renderMeasure 内画于 x1）
      const isLastMeasureOfSystem = mi === ls.measures.length - 1;
      const isLastSystemOfPage = si === geo.systems.length - 1;
      if (isLastMeasureOfSystem && isLastSystemOfPage && opts.finalBar !== false) {
        drawBarLine(ctx, lm, { final: true });
      }
    });
  });
  return geo;
}

// 主线程微切片渲染：先画页眉与各行谱线，再逐小节绘制，每片之间让出主线程。
// 返回布局几何，便于调度器统计。
export async function renderPageSliced(ctx, page, opts = {}, yieldNow) {
  const geo = layoutPage(page, opts);
  const rev = resolveRevision(page, opts);
  drawPageChrome(ctx, page, geo, opts);
  const clefId = opts.part?.clef ?? page.part?.clef ?? 'G';
  const beatsPerBar = opts.piece?.beatsPerBar ?? page.piece?.beatsPerBar ?? 4;
  for (let si = 0; si < geo.systems.length; si++) {
    const ls = geo.systems[si];
    ls.geo = geo;
    drawSystemStaff(ctx, ls, { ...opts, _geo: geo, clefId, beatsPerBar });
    for (let mi = 0; mi < ls.measures.length; mi++) {
      const lm = ls.measures[mi];
      renderMeasure(ctx, lm, ls, { ...opts, _rev: rev });
      if (si === geo.systems.length - 1 && mi === ls.measures.length - 1 && opts.finalBar !== false) {
        drawBarLine(ctx, lm, { final: true });
      }
      await yieldNow(); // 每小节一个微片，单片耗时远低于 50ms 长任务阈值
    }
  }
  return geo;
}
