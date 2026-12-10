// 后台预绘 Worker：在离屏 OffscreenCanvas 上整页矢量绘制，
// 完成后把位图以 ImageBitmap（可转移、可 close）回传主线程入有界缓存。
// 主线程因此不承担任何乐谱绘制长任务。
import { renderPage, PAGE_W, PAGE_H } from '../render/render-page.js';

self.onmessage = async (event) => {
  const { reqId, page, opts = {} } = event.data ?? {};
  try {
    const scale = opts.scale ?? 1;
    const width = Math.round((opts.width ?? PAGE_W) * scale);
    const height = Math.round((opts.height ?? PAGE_H) * scale);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const t0 = (self.performance ?? performance).now();
    renderPage(ctx, page, opts);
    const renderMs = (self.performance ?? performance).now() - t0;
    const bitmap = await createImageBitmap(canvas);
    // 尽早释放离屏画布后备存储
    canvas.width = 0;
    canvas.height = 0;
    self.postMessage(
      { reqId, ok: true, bitmap, width, height, renderMs },
      [bitmap],
    );
  } catch (err) {
    self.postMessage({ reqId, ok: false, error: String(err && err.stack ? err.stack : err) });
  }
};
