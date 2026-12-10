// 老版对照渲染路径：把整页矢量乐谱作为内联 SVG 字符串【同步】构建并插入 DOM。
// 每个图元一个 SVG 节点（不批处理、不切片、不预绘），翻页瞬间全部堵在主线程——
// 用于复现老版“整页矢量乐谱同步硬画 ~200ms、节拍灯跳拍”的 pathology。
// 改进版不使用本文件；新架构走 render-page.js + Worker OffscreenCanvas + 位图缓存。
import { layoutPage } from './render-page.js';

const INK = '#15171c';
const STAFF = '#20242c';
const LIGHT = '#5b606b';
const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function trebleClefD(cx, cy, g) {
  // 与 Canvas 版同一组贝塞尔形状，换算为绝对坐标的 SVG path
  const P = (lx, ly) => `${n2(cx + lx * g)} ${n2(cy + ly * g)}`;
  return [
    `M ${P(0.2, 2.2)}`,
    `C ${P(-3, 1.4)} ${P(-3.5, 0.2)} ${P(-1, -0.2)}`,
    `C ${P(1.5, -0.7)} ${P(2, -1.6)} ${P(0.5, -2.1)}`,
    `C ${P(-0.6, -2.5)} ${P(-2, -1.7)} ${P(-0.6, -1.1)}`,
    `C ${P(-0.1, -0.6)} ${P(0.6, -0.9)} ${P(1.2, -1.5)}`,
    `C ${P(2.1, -2.4)} ${P(0.4, -3.1)} ${P(-0.2, -2.7)}`,
    `M ${P(0.2, -0.4)}`,
    `C ${P(0.96, 1.2)} ${P(1, 2.6)} ${P(-0.1, 3.4)}`,
    `C ${P(-0.78, 4.1)} ${P(-0.8, 3.2)} ${P(-1.2, 2.7)}`,
  ].join(' ');
}

function beamPolygon(a, b, t) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * t / 2, ny = (dx / len) * t / 2;
  return `M ${n2(a.x + nx)} ${n2(a.y + ny)} L ${n2(b.x + nx)} ${n2(b.y + ny)} L ${n2(b.x - nx)} ${n2(b.y - ny)} L ${n2(a.x - nx)} ${n2(a.y - ny)} Z`;
}

// 与 Canvas 渲染一致的束组方向归一（直接微调 laid note 的符干几何）
function prepareGroups(lm) {
  const groups = new Map();
  for (const ln of lm.laidNotes) {
    if (ln.note.r || ln.note.g == null) continue;
    if (!groups.has(ln.note.g)) groups.set(ln.note.g, []);
    groups.get(ln.note.g).push(ln);
  }
  for (const group of groups.values()) {
    if (group.length >= 2) {
      const up = group.reduce((s, l) => s + (l.stemUp ? 1 : -1), 0) >= 0;
      for (const ln of group) {
        ln.stemUp = up;
        ln.stemX = ln.x + (up ? ln.rx * 0.85 : -ln.rx * 0.85);
        ln.stemEndY = ln.y + (up ? -ln.stemLen : ln.stemLen);
      }
    }
  }
  return groups;
}

export function renderPageSVG(page, opts = {}) {
  const geo = layoutPage(page, opts);
  const part = opts.part ?? page.part ?? null;
  const piece = opts.piece ?? page.piece ?? null;
  const revAnchors = new Map((opts.revision?.anchors ?? []).map((a) => [a.measure, a.label]));
  const revBowings = new Map((opts.revision?.bowings ?? []).map((b) => [b.measure, b]));
  const total = opts.pageCount ?? page.totalPages ?? '';
  const out = [];
  const push = (s) => out.push(s);

  push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${geo.W} ${geo.H}" width="${geo.W}" height="${geo.H}" style="width:100%;height:auto;display:block;background:#fdfdfb">`);
  push(`<rect x="0" y="0" width="${geo.W}" height="${geo.H}" fill="#fdfdfb"/>`);

  // 页眉
  push(`<text x="72" y="66" font-family="DejaVu Sans,sans-serif" font-size="27" font-weight="700" fill="${INK}">${esc(part?.nameEn ?? '')}</text>`);
  push(`<text x="72" y="94" font-family="DejaVu Sans,sans-serif" font-size="17" fill="${LIGHT}">${esc(`${part?.section ?? ''} · ${part?.clef ?? 'G'} clef`)}</text>`);
  push(`<text x="${geo.W - 72}" y="64" text-anchor="end" font-family="DejaVu Sans,sans-serif" font-size="24" font-weight="700" fill="${INK}">${esc(piece?.titleEn ?? '')}</text>`);
  push(`<text x="${geo.W - 72}" y="92" text-anchor="end" font-family="DejaVu Sans,sans-serif" font-size="16" fill="${LIGHT}">${esc(total ? `Page ${page.index + 1} / ${total}` : `Page ${page.index + 1}`)}</text>`);
  push(`<ellipse cx="78" cy="124" rx="6" ry="4.4" transform="rotate(-18 78 124)" fill="${INK}"/>`);
  push(`<rect x="83.5" y="96" width="1.8" height="28" fill="${INK}"/>`);
  push(`<text x="94" y="126" font-family="DejaVu Sans,sans-serif" font-size="18" font-weight="700" fill="${INK}">= ${piece?.tempo ?? 96}</text>`);
  push(`<line x1="72" y1="146" x2="${geo.W - 72}" y2="146" stroke="#d8dbe2" stroke-width="1.2"/>`);
  push(`<text x="${geo.W / 2}" y="${geo.H - 44}" text-anchor="middle" font-family="DejaVu Sans,sans-serif" font-size="17" fill="${LIGHT}">— ${page.index + 1} —</text>`);

  geo.systems.forEach((ls, si) => {
    const { topLineY: ty, g } = ls;
    // 谱线（逐根节点，老版风格）
    for (let k = 0; k < 5; k++) {
      push(`<line x1="${geo.marginX}" y1="${n2(ty + k * g)}" x2="${geo.W - geo.rightMargin}" y2="${n2(ty + k * g)}" stroke="${STAFF}" stroke-width="1.4"/>`);
    }
    push(`<path d="${trebleClefD(60, ty + 3 * g, g)}" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`);
    if (si === 0) {
      const beats = piece?.beatsPerBar ?? 4;
      push(`<text x="126" y="${n2(ty + 1.35 * g + 8)}" text-anchor="middle" font-family="DejaVu Sans,sans-serif" font-size="${Math.round(2.5 * g)}" font-weight="700" fill="${INK}">${beats}</text>`);
      push(`<text x="126" y="${n2(ty + 2.75 * g + 8)}" text-anchor="middle" font-family="DejaVu Sans,sans-serif" font-size="${Math.round(2.5 * g)}" font-weight="700" fill="${INK}">4</text>`);
    }

    ls.measures.forEach((lm, mi) => {
      const { x0, x1, topLineY, g: mg } = lm;
      const m = lm.measure;
      const anchor = revAnchors.get(m.no) ?? m.anchor;
      const bow = revBowings.get(m.no) ?? m.bow;

      // 锚点记号
      if (anchor) {
        const ay = topLineY - 82, bw = Math.max(30, anchor.length * 11 + 18), bh = 25, bx = x0 + 2;
        push(`<line x1="${n2(bx + bw / 2)}" y1="${n2(ay + bh)}" x2="${n2(x0 + 6)}" y2="${n2(topLineY - 6)}" stroke="${LIGHT}" stroke-width="1.2"/>`);
        push(`<rect x="${n2(bx)}" y="${n2(ay)}" width="${n2(bw)}" height="${bh}" rx="5" fill="#ffffff" stroke="${INK}" stroke-width="1.6"/>`);
        push(`<text x="${n2(bx + bw / 2)}" y="${n2(ay + bh / 2 + 6)}" text-anchor="middle" font-family="DejaVu Sans,sans-serif" font-size="17" font-weight="700" fill="${INK}">${esc(anchor)}</text>`);
      }

      const groups = prepareGroups(lm);

      // 加线 / 变音 / 休止 / 符头
      for (const ln of lm.laidNotes) {
        const { x, y, note, rx, ry } = ln;
        if (note.r) {
          const d = note.d;
          if (d >= 4) push(`<rect x="${n2(x - 13)}" y="${n2(y - 2 * mg + 1)}" width="26" height="7" fill="${INK}"/>`);
          else if (d >= 2) push(`<rect x="${n2(x - 13)}" y="${n2(y + 2 * mg - 8)}" width="26" height="7" fill="${INK}"/>`);
          else if (d >= 1) push(`<path d="M ${n2(x - 7)} ${n2(y - 17)} L ${n2(x + 6)} ${n2(y - 9)} L ${n2(x - 5)} ${n2(y + 1)} L ${n2(x + 7)} ${n2(y + 11)} L ${n2(x - 2)} ${n2(y + 19)}" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`);
          else push(`<line x1="${n2(x - 3)}" y1="${n2(y + 15)}" x2="${n2(x + 7)}" y2="${n2(y - 13)}" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/><ellipse cx="${n2(x + 8)}" cy="${n2(y - 16)}" rx="4.6" ry="3.6" transform="rotate(-29 ${n2(x + 8)} ${n2(y - 16)})" fill="${INK}"/>`);
          continue;
        }
        // 加线
        for (let ly = topLineY - mg; ly >= y - mg / 2 - 0.1; ly -= mg) {
          push(`<line x1="${n2(x - rx - 3.5)}" y1="${n2(ly)}" x2="${n2(x + rx + 3.5)}" y2="${n2(ly)}" stroke="${STAFF}" stroke-width="1.5"/>`);
        }
        for (let ly = topLineY + 4 * mg + mg; ly <= y + mg / 2 + 0.1; ly += mg) {
          push(`<line x1="${n2(x - rx - 3.5)}" y1="${n2(ly)}" x2="${n2(x + rx + 3.5)}" y2="${n2(ly)}" stroke="${STAFF}" stroke-width="1.5"/>`);
        }
        if (note.a > 0) push(`<text x="${n2(x - rx - 12)}" y="${n2(y + 6)}" font-family="DejaVu Sans,sans-serif" font-size="20" fill="${INK}">♯</text>`);
        else if (note.a < 0) push(`<text x="${n2(x - rx - 12)}" y="${n2(y + 6)}" font-family="DejaVu Sans,sans-serif" font-size="20" fill="${INK}">♭</text>`);
        if (note.d >= 2) {
          push(`<ellipse cx="${n2(x)}" cy="${n2(y)}" rx="${rx}" ry="${ry}" transform="rotate(-18 ${n2(x)} ${n2(y)})" fill="#fdfdfb" stroke="${INK}" stroke-width="2.1"/>`);
        } else {
          push(`<ellipse cx="${n2(x)}" cy="${n2(y)}" rx="${rx}" ry="${ry}" transform="rotate(-18 ${n2(x)} ${n2(y)})" fill="${INK}"/>`);
        }
        if (note.art === 'stacc') push(`<circle cx="${n2(x)}" cy="${n2(y + (ln.stemUp ? -13 : 13))}" r="2.7" fill="${INK}"/>`);
        else if (note.art === 'accent') {
          const yy = y + (ln.stemUp ? -15 : 15), s = ln.stemUp ? 1 : -1;
          push(`<path d="M ${n2(x - 7)} ${n2(yy + 4 * s)} L ${n2(x)} ${n2(yy - 3 * s)} L ${n2(x + 7)} ${n2(yy + 4 * s)}" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`);
        }
      }

      // 符干（所有非全音符）
      for (const ln of lm.laidNotes) {
        if (ln.note.r || ln.note.d >= 4) continue;
        push(`<line x1="${n2(ln.stemX)}" y1="${n2(ln.y)}" x2="${n2(ln.stemX)}" y2="${n2(ln.stemEndY)}" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`);
      }

      // 梁与符尾
      for (const group of groups.values()) {
        if (group.length >= 2) {
          const up = group[0].stemUp;
          const a = { x: group[0].stemX, y: group[0].stemEndY };
          const b = { x: group[group.length - 1].stemX, y: group[group.length - 1].stemEndY };
          push(`<path d="${beamPolygon(a, b, 5.6)}" fill="${INK}"/>`);
          const maxLevel = Math.max(...group.map((l) => l.note.bl ?? 1));
          if (maxLevel >= 2) {
            const off = 7.5 * (up ? 1 : -1);
            push(`<path d="${beamPolygon({ x: a.x, y: a.y + off }, { x: b.x, y: b.y + off }, 4.6)}" fill="${INK}"/>`);
          }
          if (maxLevel >= 3) {
            const off = 15 * (up ? 1 : -1);
            push(`<path d="${beamPolygon({ x: a.x, y: a.y + off }, { x: b.x, y: b.y + off }, 4.2)}" fill="${INK}"/>`);
          }
        } else {
          const ln = group[0];
          if ((ln.note.d ?? 1) <= 0.5) {
            const dir = ln.stemUp ? 1 : -1;
            push(`<path d="M ${n2(ln.stemX)} ${n2(ln.stemEndY)} c ${n2(12 * dir)} 2 ${n2(16 * dir)} 12 ${n2(6 * dir)} 19 c ${n2(5 * dir)} -9 ${n2(2 * dir)} -15 0 -16 Z" fill="${INK}"/>`);
          }
        }
      }
      for (const ln of lm.laidNotes) {
        if (ln.note.r || ln.note.g != null || (ln.note.d ?? 1) > 0.5) continue;
        const dir = ln.stemUp ? 1 : -1;
        const levels = ln.note.d <= 0.25 ? 2 : 1;
        for (let l = 0; l < levels; l++) {
          const oy = l * 7 * dir;
          push(`<path d="M ${n2(ln.stemX)} ${n2(ln.stemEndY + oy)} c ${n2(12 * dir)} 2 ${n2(16 * dir)} 12 ${n2(6 * dir)} 19 c ${n2(5 * dir)} -9 ${n2(2 * dir)} -15 0 -16 Z" fill="${INK}"/>`);
        }
      }

      // 弓法
      if (bow?.k === 'down') {
        const x = lm.laidNotes[0]?.x ?? x0 + 34, ly = topLineY - 34;
        push(`<path d="M ${n2(x - 9)} ${n2(ly + 11)} L ${n2(x - 9)} ${n2(ly)} L ${n2(x + 9)} ${n2(ly)} L ${n2(x + 9)} ${n2(ly + 11)}" fill="none" stroke="${INK}" stroke-width="2.4"/>`);
      } else if (bow?.k === 'up') {
        const x = lm.laidNotes[0]?.x ?? x0 + 34, ly = topLineY - 34;
        push(`<path d="M ${n2(x - 9)} ${n2(ly)} L ${n2(x)} ${n2(ly + 12)} L ${n2(x + 9)} ${n2(ly)}" fill="none" stroke="${INK}" stroke-width="2.4"/>`);
      } else if (bow?.k === 'slur') {
        const a = lm.laidNotes[bow.from], b = lm.laidNotes[bow.to];
        if (a && b) {
          const above = (a.y + b.y) / 2 < topLineY + 2 * mg;
          const yA = a.y - (above ? 14 : -14), yB = b.y - (above ? 14 : -14), arch = above ? -30 : 30;
          push(`<path d="M ${n2(a.x)} ${n2(yA)} Q ${n2((a.x + b.x) / 2)} ${n2((yA + yB) / 2 + arch)} ${n2(b.x)} ${n2(yB)}" fill="none" stroke="${INK}" stroke-width="2.3" stroke-linecap="round"/>`);
        }
      }

      // 小节线 / 终止线
      const isLastMeasure = mi === ls.measures.length - 1;
      const isLastSystem = si === geo.systems.length - 1;
      if (isLastMeasure && isLastSystem) {
        push(`<line x1="${n2(x1 - 7)}" y1="${topLineY}" x2="${n2(x1 - 7)}" y2="${n2(topLineY + 4 * mg)}" stroke="${INK}" stroke-width="1.6"/>`);
        push(`<line x1="${n2(x1)}" y1="${n2(topLineY - 1)}" x2="${n2(x1)}" y2="${n2(topLineY + 4 * mg + 1)}" stroke="${INK}" stroke-width="4.2"/>`);
      } else {
        push(`<line x1="${n2(x1)}" y1="${topLineY}" x2="${n2(x1)}" y2="${n2(topLineY + 4 * mg)}" stroke="${STAFF}" stroke-width="1.5"/>`);
      }
    });
  });

  push('</svg>');
  return { svg: out.join(''), geo };
}
