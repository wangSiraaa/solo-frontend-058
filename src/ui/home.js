// 首页：只出曲目列表；进入曲目后才列声部；选定声部才动态载入高清分谱包。
import { PIECES, findPiece, formatDuration } from '../music/catalog.js';

const DENSITY_LABEL = { dense: '高密', normal: '常规', light: '疏朗', sparse: '极简' };

export function renderHomeList(app) {
  app.innerHTML = `
    <section class="page-head">
      <h1>排练曲目库</h1>
      <p>曲目与五线谱在本机即时矢量绘制，仓库不携带静态乐谱大图。选择曲目与声部后，才会按需载入该声部的高清分谱包并预绘后两页。</p>
    </section>
    <div class="hero-strip">
      <span class="chip"><span class="dot"></span>12 连翻 · 提前 2 页预绘</span>
      <span class="chip"><span class="dot"></span>主线程零长任务</span>
      <span class="chip"><span class="dot"></span>节拍灯跟随屏幕刷新</span>
      <span class="chip"><span class="dot"></span>有界缓存 · 远页即清</span>
      <span class="chip"><span class="dot"></span>谱务台许可 / 副本双锁</span>
    </div>
    <div class="piece-grid">
      ${PIECES.map((p) => `
        <button class="piece-card" data-piece="${p.id}" type="button">
          <div class="pc-en">${p.titleEn}</div>
          <h2>${p.title}</h2>
          <div class="pc-sub">${p.subtitle}</div>
          <div class="pc-meta">
            <span>${p.movements} 个乐章</span>
            <span>时长 ${formatDuration(p.durationSec)}</span>
            <span>${p.tempo} BPM</span>
            <span>${p.parts.length} 个声部</span>
          </div>
          <div class="pc-cta">选择声部 →</div>
        </button>`).join('')}
    </div>
  `;
  app.querySelectorAll('.piece-card').forEach((card) => {
    card.addEventListener('click', () => {
      location.hash = `#/piece/${card.dataset.piece}`;
    });
  });
}

export function renderPartPicker(app, pieceId) {
  const piece = findPiece(pieceId);
  if (!piece) {
    location.hash = '#/';
    return;
  }
  app.innerHTML = `
    <div class="crumb">
      <button type="button" id="back-home">← 曲目列表</button>
      <span>/</span>
      <strong>${piece.title}</strong>
      <span class="muted">${piece.titleEn}</span>
    </div>
    <section class="page-head">
      <h1>${piece.title} · 选择声部</h1>
      <p>选定后才下载并解析该声部的高清分谱包（${piece.parts.length} 个声部可选）；首页初始程序不含任何分谱数据。</p>
    </section>
    <div class="part-grid">
      ${piece.parts.map((pt) => `
        <button class="part-card" data-part="${pt.id}" type="button">
          <div class="pc-section">${pt.section} · ${pt.clef} 谱号</div>
          <h3>${pt.name}</h3>
          <div class="pc-en">${pt.nameEn}</div>
          <div class="pc-foot">
            <span>${pt.pages} 页 · ${DENSITY_LABEL[pt.density] ?? pt.density}谱面</span>
            <span class="pc-load">载包开谱 →</span>
          </div>
        </button>`).join('')}
    </div>
  `;
  document.getElementById('back-home').addEventListener('click', () => { location.hash = '#/'; });
  app.querySelectorAll('.part-card').forEach((card) => {
    card.addEventListener('click', () => {
      location.hash = `#/reader/${piece.id}/${card.dataset.part}`;
    });
  });
}
