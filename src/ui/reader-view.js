// 阅读器视图：路由 #/reader/:pieceId/:partId 时才加载本模块与高清分谱包。
import { findPart, packageUrl } from '../music/catalog.js';
import { ScoreReader } from '../reader/reader.js';
import { BeatClock } from '../reader/beat-clock.js';
import { createBeatStrip } from './beat-strip.js';

export async function renderReader(app, pieceId, partId) {
  const { piece, part } = findPart(pieceId, partId);
  if (!part) { location.hash = '#/'; return () => {}; }

  app.innerHTML = `
    <div class="reader-wrap">
      <div class="crumb">
        <button type="button" id="reader-back">← ${piece.title} 声部</button>
        <span>/</span>
        <strong>${part.name} · ${part.nameEn}</strong>
      </div>

      <section class="beat-bar-panel" aria-label="顶部实时小节节拍灯">
        <div id="beat-strip-slot"></div>
        <div class="prefetch-state">
          <span>预载缓存</span><span class="cache-keys" id="cache-keys">—</span>
        </div>
      </section>

      <div class="reader-toolbar">
        <button class="btn ghost" id="btn-prev" type="button">← 上一页</button>
        <span class="page-indicator" id="page-indicator">载入中…</span>
        <button class="btn primary" id="btn-next" type="button">下一页 →</button>
        <span class="engine-badge" id="engine-badge" data-engine="worker">OFFSCREEN 预绘</span>
        <span class="muted" style="font-size:12px">翻页命中预载即刻呈现 · 后两页后台预绘</span>
      </div>

      <section class="score-stage" id="score-stage">
        <div class="score-canvas-wrap">
          <canvas id="page-canvas" class="score-canvas" aria-label="${part.name}分谱页"></canvas>
          <div class="turn-flash" id="turn-flash"></div>
        </div>
        <div class="loading-veil" id="loading-veil">
          <span class="spinner"></span><span id="loading-text">正在载入 ${part.name} 高清分谱包并矢量现画…</span>
        </div>
      </section>
      <p class="ReaderHint">键盘 <kbd>←</kbd> <kbd>→</kbd> 或 <kbd>Space</kbd> 翻页 · 平板可左右滑动 · 顶部节拍灯按屏幕刷新节奏跳动</p>
    </div>
  `;

  const beatStrip = createBeatStrip(document.getElementById('beat-strip-slot'), {
    beatsPerBar: piece.beatsPerBar ?? 4,
    bpm: piece.tempo ?? 96,
  });
  const clock = new BeatClock({
    bpm: piece.tempo ?? 96,
    beatsPerBar: piece.beatsPerBar ?? 4,
    onFrame: (s) => beatStrip.update(s),
  });
  clock.start();

  const veil = document.getElementById('loading-veil');
  const loadingText = document.getElementById('loading-text');
  const indicator = document.getElementById('page-indicator');
  const cacheKeysEl = document.getElementById('cache-keys');
  const flashEl = document.getElementById('turn-flash');
  const btnPrev = document.getElementById('btn-prev');
  const btnNext = document.getElementById('btn-next');
  const badge = document.getElementById('engine-badge');

  let reader = null;
  let destroyed = false;
  const flash = () => {
    flashEl.classList.remove('flash');
    void flashEl.offsetWidth;
    flashEl.classList.add('flash');
  };

  try {
    // 关键：声部包在此刻才动态载入（首页初始程序不含它）
    const mod = await import(packageUrl(pieceId, partId).href);
    const score = mod.default ?? mod.score;
    const scale = Math.min(1.75, 1.25 + (window.devicePixelRatio || 1) * 0.25);
    reader = new ScoreReader({ canvas: document.getElementById('page-canvas'), score, engine: 'worker', scale });
    reader.on('shown', ({ index, mode, cacheHit }) => {
      indicator.textContent = `第 ${index + 1} / ${score.pages.length} 页`;
      btnPrev.disabled = index <= 0;
      btnNext.disabled = index >= score.pages.length - 1;
      badge.dataset.engine = mode;
      badge.textContent = mode === 'worker' ? 'OFFSCREEN 预绘' : mode === 'slice' ? '微切片让出' : '同步硬画(对照)';
      cacheKeysEl.textContent = reader.cacheSnapshot().keys.map((k) => k + 1).join(' · ') || '—';
      if (cacheHit) flash();
    });
    reader.on('prefetched', () => {
      cacheKeysEl.textContent = reader.cacheSnapshot().keys.map((k) => k + 1).join(' · ');
    });
    await reader.mount();
    if (destroyed) { reader.destroy(); return () => {}; }
    veil.classList.add('hidden');
    indicator.textContent = `第 1 / ${score.pages.length} 页`;
    btnPrev.disabled = true;
  } catch (err) {
    loadingText.textContent = '分谱包载入失败：' + (err?.message ?? err);
    console.error('[reader] load failed', err);
  }

  const go = async (dir) => {
    if (!reader) return;
    if (dir > 0) await reader.next();
    else await reader.prev();
  };
  btnNext.addEventListener('click', () => go(1));
  btnPrev.addEventListener('click', () => go(-1));
  document.getElementById('reader-back').addEventListener('click', () => { location.hash = `#/piece/${pieceId}`; });

  const onKey = (e) => {
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
  };
  window.addEventListener('keydown', onKey);

  // 触摸滑动翻页
  const stage = document.getElementById('score-stage');
  let tx = 0, ty = 0;
  const onTouchStart = (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; };
  const onTouchEnd = (e) => {
    const dx = e.changedTouches[0].clientX - tx;
    const dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) go(dx < 0 ? 1 : -1);
  };
  stage.addEventListener('touchstart', onTouchStart, { passive: true });
  stage.addEventListener('touchend', onTouchEnd, { passive: true });

  return () => {
    destroyed = true;
    window.removeEventListener('keydown', onKey);
    stage.removeEventListener('touchstart', onTouchStart);
    stage.removeEventListener('touchend', onTouchEnd);
    clock.stop();
    reader?.destroy();
  };
}
