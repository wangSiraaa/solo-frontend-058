// 交响分谱翻页器控制器：
//   - 十二连翻 + 提前两页预绘（prefetch window = 当前-1 / 当前 / 当前+1 / 当前+2）
//   - 翻页时优先命中有界缓存，一次 drawImage 即刻上屏（主线程无绘制长任务）
//   - 未命中才现场生产（Worker 失败自动降级主线程微切片）；sync 为老版同步硬画对照
//   - 缓存硬上限 4 页，远页即时 close，留存页数受限

import { PageCache, windowFor } from './page-cache.js';
import { OffscreenRenderClient, renderPageSlicedToBitmap, renderPageSyncToCanvas } from './render-client.js';

export class ScoreReader {
  constructor({ canvas, score, engine = 'worker', scale = 1.5, revision = null, pageCount } = {}) {
    if (!canvas || !score) throw new Error('ScoreReader 需要 canvas 与 score');
    this.canvas = canvas;
    this.score = score;
    this.pages = score.pages;
    this.pageCount = pageCount ?? this.pages.length;
    this.engine = engine; // 'worker' | 'slice' | 'sync'
    this.scale = scale;
    this.revision = revision;
    this.current = 0;
    this.cache = new PageCache(4);
    this.inflight = new Map();
    this.client = engine === 'worker' ? new OffscreenRenderClient() : null;
    this._sliceChain = Promise.resolve();
    this.listeners = new Map();
    this.stats = {
      turns: 0,
      cacheHits: 0,
      cacheMisses: 0,
      swapMs: [],
      paintMs: [],
      syncRenderMs: [],
      produced: 0,
      prefetched: 0,
      fallbackToSlice: 0,
    };
    this.opts = {
      scale: this.scale,
      pageCount: this.pageCount,
      revision: this.revision,
      piece: score.piece ?? null,
      part: score.part ?? null,
    };
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  emit(event, payload) {
    for (const fn of this.listeners.get(event) ?? []) {
      try { fn(payload); } catch { /* 监听器异常不影响翻页 */ }
    }
  }

  async mount() {
    if (this.engine === 'sync') {
      // 老版路径：首页也在“翻页瞬间”式同步硬画（这里是初次载入）
      const r = renderPageSyncToCanvas(this.canvas, this.pages[0], this.opts);
      this.stats.syncRenderMs.push(r.renderMs);
      this.emit('shown', { index: 0, mode: 'sync', renderMs: r.renderMs });
      return;
    }
    const result = await this._produce(0);
    this.cache.put(0, result, windowFor(0, this.pageCount));
    this._showBitmap(result.bitmap, result.width, result.height);
    this.emit('shown', { index: 0, mode: this.engine, renderMs: result.renderMs });
    this._schedulePrefetch(0);
  }

  _showBitmap(bitmap, width, height) {
    const ctx = this.canvas.getContext('2d');
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    ctx.drawImage(bitmap, 0, 0);
  }

  async _produce(index) {
    const page = this.pages[index];
    if (this.engine === 'slice') {
      // 切片路径串行化，避免多个切片循环互相抢占
      const run = this._sliceChain.then(() => renderPageSlicedToBitmap(page, this.opts));
      this._sliceChain = run.catch(() => {});
      const r = await run;
      this.stats.produced += 1;
      return r;
    }
    try {
      const r = await this.client.render(page, this.opts);
      this.stats.produced += 1;
      return r;
    } catch (err) {
      // Worker/Offscreen 不可用时降级到主线程微切片（仍保证无长任务）
      this.stats.fallbackToSlice += 1;
      const r = await renderPageSlicedToBitmap(page, this.opts);
      this.stats.produced += 1;
      return r;
    }
  }

  _schedulePrefetch(index) {
    for (const j of [index + 1, index + 2]) {
      if (j >= this.pageCount) continue;
      if (this.cache.has(j) || this.inflight.has(j)) continue;
      const p = this._produce(j)
        .then((result) => {
          // 完成时按“当前页”的窗口保护，可能用户已经又翻了一页
          this.cache.put(j, result, windowFor(this.current, this.pageCount));
          this.stats.prefetched += 1;
          this.emit('prefetched', { index: j, cacheKeys: this.cache.keys() });
          return { index: j, ok: true };
        })
        .catch((err) => ({ index: j, ok: false, error: String(err) }))
        .finally(() => this.inflight.delete(j));
      this.inflight.set(j, p);
    }
  }

  // 显式等待预载窗口就绪（实测脚本用它保证每次翻页都命中预载）
  async whenWindowReady(index = this.current, ahead = 2) {
    const wanted = [];
    for (let j = index; j <= Math.min(this.pageCount - 1, index + ahead); j++) {
      if (!this.cache.has(j) && !this.inflight.has(j)) {
        const p = this._produce(j).then((r) => {
          this.cache.put(j, r, windowFor(this.current, this.pageCount));
          this.stats.prefetched += 1;
        }).finally(() => this.inflight.delete(j));
        this.inflight.set(j, p);
      }
      wanted.push(this.inflight.get(j));
    }
    await Promise.allSettled(wanted);
  }

  async whenIdle() {
    while (this.inflight.size > 0) {
      await Promise.allSettled([...this.inflight.values()]);
    }
  }

  async goTo(target, { source = 'user' } = {}) {
    const i = Math.max(0, Math.min(this.pageCount - 1, target | 0));
    if (i === this.current && this.cache.has(i)) return { index: i, skipped: true };
    const turnStart = performance.now();
    this.current = i;
    this.stats.turns += 1;

    if (this.engine === 'sync') {
      const r = renderPageSyncToCanvas(this.canvas, this.pages[i], this.opts);
      this.stats.syncRenderMs.push(r.renderMs);
      const swapMs = performance.now() - turnStart;
      this.stats.swapMs.push(swapMs);
      this.emit('shown', { index: i, mode: 'sync', renderMs: r.renderMs, swapMs, source });
      return { index: i, cacheHit: false, swapMs, renderMs: r.renderMs, mode: 'sync' };
    }

    let entry = this.cache.get(i);
    let cacheHit = !!entry;
    if (!entry) {
      this.stats.cacheMisses += 1;
      const result = await this._produce(i);
      this.cache.put(i, result, windowFor(i, this.pageCount));
      entry = this.cache.get(i);
    } else {
      this.stats.cacheHits += 1;
    }

    this._showBitmap(entry.bitmap, entry.width, entry.height);
    const swapMs = performance.now() - turnStart;
    this.stats.swapMs.push(swapMs);
    this._schedulePrefetch(i);
    this.emit('shown', { index: i, mode: this.engine, cacheHit, swapMs, source });
    return { index: i, cacheHit, swapMs, mode: this.engine, cacheKeys: this.cache.keys() };
  }

  next() { return this.goTo(this.current + 1); }
  prev() { return this.goTo(this.current - 1); }

  recordPaintMs(ms) { this.stats.paintMs.push(ms); }

  cacheSnapshot() {
    return {
      keys: this.cache.keys(),
      size: this.cache.size(),
      capacity: this.cache.capacity,
      retainedBytes: this.cache.retainedBytes(),
      cacheStats: { ...this.cache.stats },
      inflight: [...this.inflight.keys()],
    };
  }

  destroy() {
    this.cache.clear();
    this.client?.destroy();
    this.listeners.clear();
  }
}
