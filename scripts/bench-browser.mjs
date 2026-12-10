// 十二连翻浏览器实测：Playwright 驱动真实 Chromium 打开 bench/bench.html，
// 分别跑 worker（改进版）/ slice（微切片回退）/ sync（老版同步硬画对照），
// 采集 LongTask、rAF 帧间隔 P95、翻页延迟、有界缓存与 JS 堆增长，写 reports/bench-report.json。
//
// 用法：
//   node scripts/bench-browser.mjs                # worker + sync（验收 + 对照）
//   node scripts/bench-browser.mjs --all          # 再加 slice 微切片方案
//   node scripts/bench-browser.mjs --modes=worker  # 只跑指定模式
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './static-server.mjs';
import { launchChromium } from './browser-env.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportsDir = resolve(root, 'reports');
await mkdir(reportsDir, { recursive: true });

const argv = process.argv.slice(2);
let modes = ['worker', 'sync'];
const modeArg = argv.find((a) => a.startsWith('--modes='));
if (modeArg) modes = modeArg.split('=')[1].split(',').map((s) => s.trim()).filter(Boolean);
else if (argv.includes('--all')) modes = ['worker', 'slice', 'sync'];
const turns = Number((argv.find((a) => a.startsWith('--turns=')) ?? '--turns=12').split('=')[1]);
const argNum = (name, def) => {
  const a = argv.find((x) => x.startsWith(name + '='));
  return a ? Number(a.split('=')[1]) : def;
};
// CPU 降速倍率：用 CDP Emulation.setCPUThrottlingRate 模拟排练平板的弱 CPU。
// 改进版在宿主机原生速度下验收（主线程本就不画谱）；老版同步对照默认 8× 降速复现 ~200ms 阻塞。
const throttleAll = argNum('--throttle', 0);
const throttleByMode = {
  worker: argNum('--throttle-worker', 1),
  slice: argNum('--throttle-slice', 1),
  sync: argNum('--throttle-sync', 8),
};

const server = await startStaticServer(root, { port: 0 });
console.log(`静态服务：${server.url}`);

const browser = await launchChromium();
const results = {};
const pageErrorsAll = {};

try {
  for (const mode of modes) {
    console.log(`\n━━━ 实测模式：${mode}（${turns} 连翻）━━━`);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push('console.error: ' + msg.text());
    });

    const throttleRate = throttleAll > 0 ? throttleAll : (throttleByMode[mode] ?? 1);
    if (throttleRate > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttleRate });
      console.log(`  CPU 降速 ×${throttleRate}（CDP 模拟平板算力）`);
    }

    const url = `${server.url}/bench/bench.html?mode=${mode}&turns=${turns}`;
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => window.__BENCH_RESULT__ || window.__BENCH_ERROR__, null, { timeout: 180000 });

    const benchError = await page.evaluate(() => window.__BENCH_ERROR__ ?? null);
    if (benchError) {
      errors.push('bench-runner: ' + benchError);
      console.error('运行器报错：\n' + benchError);
    }
    const report = await page.evaluate(() => window.__BENCH_RESULT__ ?? null);
    await page.screenshot({ path: resolve(reportsDir, `bench-${mode}.png`), fullPage: false }).catch(() => {});
    await page.close();

    if (!report) {
      results[mode] = { mode, fatal: true, errors };
      pageErrorsAll[mode] = errors;
      continue;
    }
    report.pageErrors = errors;
    report.cpuThrottleRate = throttleRate;
    results[mode] = report;
    pageErrorsAll[mode] = errors;

    const f = report.frame;
    console.log(`  窗口 ${report.measuredWindowMs}ms · 帧 n=${f.n}  P50=${f.p50} P95=${f.p95} P99=${f.p99} max=${f.max}ms（>24ms ${f.over24ms} 帧, >50ms ${f.over50ms} 帧）`);
    console.log(`  长任务 ${report.longTaskCount} 个，最大 ${report.maxLongTaskMs}ms` +
      (report.longtasks.slice(0, 3).map((t) => `[${t.duration}ms@${t.start}ms]`).join(' ')));
    console.log(`  翻页：全命中预载=${report.allCacheHits} · swap P95=${report.turnSwapP95Ms}ms · 呈现 P95=${report.turnPaintP95Ms}ms`);
    console.log(`  缓存终态 keys=[${report.cache.keys.join(',')}] size=${report.cache.size}/${report.cache.capacity} 逐出=${report.cache.cacheStats.evictions} close字节=${report.cache.cacheStats.closedBytes}`);
    if (report.heap.deltaMiB != null) {
      console.log(`  JS 堆：${report.heap.usedBefore} → ${report.heap.usedAfter} usedJSHeapSize，增量 ${report.heap.deltaMiB} MiB`);
    }
    if (report.syncRenderMs?.length) {
      console.log(`  同步硬画每页耗时：${report.syncRenderMs.map((v) => v.toFixed(1)).join(', ')} ms`);
    }
    if (report.workerRenderMsTotal != null) console.log(`  Worker 渲染总耗时（后台，不阻塞主线程）：${report.workerRenderMsTotal.toFixed(1)}ms`);
    if (errors.length) console.log('  页面错误：\n    ' + errors.join('\n    '));
  }
} finally {
  await browser.close();
  await server.close();
}

await writeFile(resolve(reportsDir, 'bench-report.json'), JSON.stringify({ generatedAt: new Date().toISOString(), turns, results }, null, 2), 'utf8');

// ---------------- 验收断言 ----------------
const gates = [];
const gate = (name, pass, detail) => { gates.push({ name, pass: !!pass, detail }); console.log(`${pass ? '✅' : '❌'} ${name} —— ${detail}`); };

const imp = results.worker;
if (imp && !imp.fatal) {
  gate('改进版十二连翻零长任务（≥50ms）', imp.longTaskCount === 0, `longtasks=${imp.longTaskCount}`);
  gate('帧间隔 P95 ≤ 24ms', imp.frame.p95 <= 24, `P95=${imp.frame.p95}ms`);
  gate('十二翻全部命中提前两页预载', imp.allCacheHits === true, `hits=${imp.turns.filter((t) => t.cacheHit).length}/${imp.turns.length}`);
  gate('翻页 swap P95 ≤ 16ms（翻页立就）', imp.turnSwapP95Ms <= 16, `swapP95=${imp.turnSwapP95Ms}ms max=${Math.max(...imp.turns.map((t) => t.swapMs))}ms`);
  gate('十二翻结束堆涨 ≤ 14 MiB', imp.heap.deltaMiB == null ? false : imp.heap.deltaMiB <= 14, `delta=${imp.heap.deltaMiB}MiB`);
  gate('留存页数受限（缓存 ≤ 4）', imp.cache.size <= 4, `size=${imp.cache.size} keys=[${imp.cache.keys}]`);
  gate('Worker/Offscreen 路径生效且未降级切片', imp.fallbackToSlice === 0 && imp.mode === 'worker', `fallback=${imp.fallbackToSlice}`);
  gate('浏览器/Worker 无页面错误', (imp.pageErrors ?? []).length === 0, `${(imp.pageErrors ?? []).length} errors`);
} else {
  gate('改进版实测结果可用', false, 'worker 报告缺失或致命错误');
}

const leg = results.sync;
if (leg && !leg.fatal) {
  gate('对照：老版同步硬画确实产生长任务（≥1，最大≥80ms）', leg.longTaskCount >= 1 && leg.maxLongTaskMs >= 80,
    `longtasks=${leg.longTaskCount} max=${leg.maxLongTaskMs}ms 同步绘制中位=${median(leg.syncRenderMs)}ms`);
  gate('对照：同步硬画造成明显帧间隔掉帧（max gap ≥ 100ms）', leg.frame.max >= 100, `frame.max=${leg.frame.max}ms P95=${leg.frame.p95}ms`);
}

const slc = results.slice;
if (slc && !slc.fatal) {
  gate('微切片回退方案同样零长任务（单片让出）', slc.longTaskCount === 0, `longtasks=${slc.longTaskCount}`);
  gate('微切片方案无严重掉帧（max 帧间隔 ≤ 60ms）', slc.frame.max <= 60, `P95=${slc.frame.p95}ms max=${slc.frame.max}ms（极限连压下偶发丢一帧，远优于同步硬画）`);
  gate('微切片方案十二翻全命中预载', slc.allCacheHits === true, `hits=${slc.turns.filter((t) => t.cacheHit).length}/${slc.turns.length}`);
}

const failed = gates.filter((g) => !g.pass);
console.log(`\n报告已写入 reports/bench-report.json，截图 reports/bench-<mode>.png`);
console.log(`验收门：${gates.length - failed.length}/${gates.length} 通过`);
if (failed.length) {
  console.error('\n[BENCH FAIL] 未通过：\n' + failed.map((g) => `  - ${g.name}: ${g.detail}`).join('\n'));
  process.exit(1);
}
console.log('\n[BENCH PASS] 十二连翻性能验收全部通过');

function median(arr) {
  if (!arr?.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
