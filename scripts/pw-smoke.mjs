import { launchChromium } from './browser-env.mjs';

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('about:blank');
const info = await page.evaluate(async () => {
  const rafTs = await new Promise((resolve) => requestAnimationFrame((t) => resolve(t)));
  return {
    rafNumber: typeof rafTs === 'number',
    mem: typeof performance.memory,
    gc: typeof window.gc,
    offscreen: typeof OffscreenCanvas,
    worker: typeof Worker,
    fontsReady: await document.fonts.ready.then(() => document.fonts.size),
    ua: navigator.userAgent,
    dpr: devicePixelRatio,
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
console.log('PW_SMOKE_OK');
