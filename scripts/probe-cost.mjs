// 渲染成本探针：在真实 Chromium 中测量同一矢量渲染器在不同 scale / 密度下
// 的同步单页耗时，用于确定老版同步对照路径的高密配置（不做任何人为 sleep）。
import { startStaticServer } from './static-server.mjs';
import { launchChromium } from './browser-env.mjs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await startStaticServer(root, { port: 0 });
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${server.url}/index.html`, { waitUntil: 'load' });

const out = await page.evaluate(async () => {
  const { renderPage } = await import('/src/render/render-page.js');
  const { createPartScore } = await import('/src/music/generate.mjs');
  const { PIECES } = await import('/src/music/catalog.js');
  const piece = PIECES[0];
  const v1 = piece.parts[0];
  const pkg = await import('/packages/dawn/violin1.js');
  const dense = pkg.default;

  const ultraPart = { ...v1, density: 'ultra', seed: 777 };
  // generate.mjs 的 DENSITY 表未导出，这里用其同等参数手工构造不了，
  // 故 ultra 由构建后的包体现；探针只测现有 dense 包 + 不同 scale。
  const results = [];
  for (const scale of [1, 1.5, 2, 3, 4]) {
    const c = document.createElement('canvas');
    c.width = Math.round(1400 * scale); c.height = Math.round(1980 * scale);
    const ctx = c.getContext('2d', { alpha: false });
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    renderPage(ctx, dense.pages[0], { scale, pageCount: 18 }); // warmup
    const N = 5;
    let total = 0;
    for (let i = 0; i < N; i++) {
      const t0 = performance.now();
      renderPage(ctx, dense.pages[i % dense.pages.length], { scale, pageCount: 18 });
      total += performance.now() - t0;
    }
    results.push({
      scale,
      msPerPage: Number((total / N).toFixed(2)),
      canvasMPx: ((c.width * c.height) / 1e6).toFixed(1),
      bitmapMB: ((c.width * c.height * 4) / 1048576).toFixed(1),
      notesOnPage: dense.pages[0].systems.reduce((a, s) => a + s.measures.reduce((b, m) => b + m.notes.length, 0), 0),
    });
  }
  return results;
});
console.table(out);
await browser.close();
await server.close();
