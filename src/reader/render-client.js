// 页位图生产端：
//   - OffscreenRenderClient：Worker + OffscreenCanvas 后台预绘（默认，主线程零绘制）
//   - renderPageSlicedToBitmap：无 Worker/Offscreen 环境下的主线程微切片回退，
//     每小节让出一次事件循环，单片远低于 50ms 长任务阈值。
import { renderPageSliced, renderPage, PAGE_W, PAGE_H } from '../render/render-page.js';

function yieldToMain() {
  // 优先 scheduler.yield（任务级让出），否则用 MessageChannel 宏任务，保证不阻塞渲染帧
  if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
    return scheduler.yield();
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(0);
  });
}

export class OffscreenRenderClient {
  constructor() {
    this.worker = null;
    this.seq = 0;
    this.pending = new Map();
    this.unavailable = false;
    this.renderMsTotal = 0;
  }

  _ensureWorker() {
    if (this.worker || this.unavailable) return;
    try {
      this.worker = new Worker(new URL('../worker/render-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => {
        const m = e.data;
        const p = this.pending.get(m.reqId);
        if (!p) return;
        this.pending.delete(m.reqId);
        if (m.ok) {
          this.renderMsTotal += m.renderMs ?? 0;
          p.resolve({ bitmap: m.bitmap, width: m.width, height: m.height, renderMs: m.renderMs ?? 0 });
        } else {
          p.reject(new Error(m.error || 'worker render failed'));
        }
      };
      this.worker.onerror = (err) => {
        // Worker 整体不可用：所有在途请求失败，由调用方决定是否降级切片
        this.unavailable = true;
        for (const [, p] of this.pending) p.reject(new Error(err.message || 'worker error'));
        this.pending.clear();
      };
    } catch (err) {
      this.unavailable = true;
      this.worker = null;
      throw err;
    }
  }

  async render(page, opts) {
    this._ensureWorker();
    if (this.unavailable) return renderPageSlicedToBitmap(page, opts);
    const reqId = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      this.worker.postMessage({ reqId, page, opts });
    });
  }

  destroy() {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

// 主线程微切片：在脱离文档的 canvas 上逐小节绘制，再转为 ImageBitmap 入缓存。
export async function renderPageSlicedToBitmap(page, opts = {}) {
  const scale = opts.scale ?? 1;
  const width = Math.round((opts.width ?? PAGE_W) * scale);
  const height = Math.round((opts.height ?? PAGE_H) * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const t0 = performance.now();
  await renderPageSliced(ctx, page, opts, yieldToMain);
  const renderMs = performance.now() - t0;
  const bitmap = await createImageBitmap(canvas);
  return { bitmap, width, height, renderMs };
}

// 老版对照路径：翻页瞬间在可见 canvas 上同步整页硬画（不切片、不预绘、不缓存）。
export function renderPageSyncToCanvas(canvas, page, opts = {}) {
  const scale = opts.scale ?? 1;
  const width = Math.round((opts.width ?? PAGE_W) * scale);
  const height = Math.round((opts.height ?? PAGE_H) * scale);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const t0 = performance.now();
  renderPage(ctx, page, opts);
  return { width, height, renderMs: performance.now() - t0 };
}
