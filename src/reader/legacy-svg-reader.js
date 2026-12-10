// 老版翻页器（对照基线）：无预绘、无缓存，每次翻页在主线程同步构建并插入整页 SVG。
// 接口与 ScoreReader 对齐（mount/next/whenIdle/whenWindowReady/cacheSnapshot/stats/destroy），
// 供 bench-runner 以同一套探针采集长任务与帧间隔。
import { renderPageSVG } from '../render/legacy-svg.js';

export class LegacySVGReader {
  constructor({ host, score, revision = null, pageCount = null } = {}) {
    if (!host || !score) throw new Error('LegacySVGReader 需要 host 与 score');
    this.host = host;
    this.score = score;
    this.pages = score.pages;
    this.pageCount = pageCount ?? this.pages.length;
    this.revision = revision;
    this.current = 0;
    this.engine = 'sync';
    this.stats = {
      turns: 0, cacheHits: 0, cacheMisses: 0,
      swapMs: [], paintMs: [], syncRenderMs: [], produced: 0, prefetched: 0, fallbackToSlice: 0,
    };
    this.opts = {
      pageCount: this.pageCount,
      revision: this.revision,
      piece: score.piece ?? null,
      part: score.part ?? null,
    };
    this.listeners = new Map();
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }
  emit(event, payload) { for (const fn of this.listeners.get(event) ?? []) { try { fn(payload); } catch { /* ignore */ } } }

  _renderHere(index) {
    const t0 = performance.now();
    const { svg } = renderPageSVG(this.pages[index], this.opts);
    // 同步解析 + 布局 + 插入：老版“堵在翻页瞬间”的主线程成本所在
    this.host.innerHTML = svg;
    const blockingMs = performance.now() - t0;
    this.stats.syncRenderMs.push(Number(blockingMs.toFixed(2)));
    return blockingMs;
  }

  async mount() {
    const ms = this._renderHere(0);
    this.emit('shown', { index: 0, mode: 'sync', renderMs: ms });
  }

  async goTo(target) {
    const i = Math.max(0, Math.min(this.pageCount - 1, target | 0));
    this.current = i;
    this.stats.turns += 1;
    const t0 = performance.now();
    const renderMs = this._renderHere(i);
    const swapMs = performance.now() - t0;
    this.stats.swapMs.push(swapMs);
    this.emit('shown', { index: i, mode: 'sync', cacheHit: false, swapMs, renderMs });
    return { index: i, cacheHit: false, swapMs, renderMs, mode: 'sync' };
  }
  next() { return this.goTo(this.current + 1); }
  prev() { return this.goTo(this.current - 1); }
  recordPaintMs(ms) { this.stats.paintMs.push(ms); }
  async whenIdle() { /* 无后台任务 */ }
  async whenWindowReady() { /* 无预载 */ }
  cacheSnapshot() {
    return { keys: [], size: 0, capacity: 0, retainedBytes: 0, cacheStats: { puts: 0, hits: 0, misses: 0, evictions: 0, closedBytes: 0 }, inflight: [] };
  }
  destroy() { this.listeners.clear(); /* 保留最后一帧供截图/复核；宿主随视图卸载移除 */ }
}
