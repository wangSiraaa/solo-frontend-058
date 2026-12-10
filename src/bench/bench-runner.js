// 十二连翻实测运行器：复用真实应用的 ScoreReader / BeatClock / 真实分谱包。
// 三种引擎：
//   worker —— OffscreenCanvas + Worker 后台预绘 + 有界缓存（改进版，验收对象）
//   slice  —— 主线程微切片让出（架构权衡的回退方案）
//   sync   —— 翻页瞬间同步整页硬画（老版对照，复现 ~200ms 长任务掉帧）
// 结果写入 window.__BENCH_RESULT__ 与页面 <pre>，由 scripts/bench-browser.mjs 读取断言。
import { ScoreReader } from '../reader/reader.js';
import { LegacySVGReader } from '../reader/legacy-svg-reader.js';
import { BeatClock } from '../reader/beat-clock.js';
import { createBeatStrip } from '../ui/beat-strip.js';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') ?? 'worker';
const turns = Number(params.get('turns') ?? 12);
const scaleParam = params.get('scale');
const scale = scaleParam ? Number(scaleParam) : 1.5;
// 实测统一使用超高密压力包（worker/slice 走 Canvas 矢量，sync 走老版同步 SVG）
const SCORE_PACKAGE = '../../packages/bench/mega-violin.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rafTick = () => new Promise((r) => requestAnimationFrame(r));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[idx];
}
function frameStats(deltas) {
  const s = [...deltas].sort((a, b) => a - b);
  const avg = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
  return {
    n: deltas.length,
    avg: Number(avg.toFixed(2)),
    p50: Number(percentile(s, 0.5).toFixed(2)),
    p95: Number(percentile(s, 0.95).toFixed(2)),
    p99: Number(percentile(s, 0.99).toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
    over24ms: deltas.filter((d) => d > 24).length,
    over50ms: deltas.filter((d) => d > 50).length,
  };
}
function heapUsed() {
  return performance.memory?.usedJSHeapSize ?? null;
}
function heapTotal() {
  return performance.memory?.totalJSHeapSize ?? null;
}

async function run() {
  window.__setBenchStatus?.(`载入分谱包（mode=${mode}, scale=${scale}）…`, 'running');
  document.getElementById('bench-mode').textContent =
    `mode=${mode} · turns=${turns}${mode === 'sync' ? ' · 同步内联 SVG（无 scale）' : ` · scale=${scale}`}`;
  document.getElementById('bench-meta').textContent = navigator.userAgent;

  // 超高密压力分谱包（与应用同一套模型/渲染代码，仅密度更高）
  const pkg = await import(SCORE_PACKAGE);
  const score = pkg.default ?? pkg.score;

  const beatStrip = createBeatStrip(document.getElementById('beat-slot'), {
    beatsPerBar: score.piece.beatsPerBar ?? 4,
    bpm: score.piece.tempo ?? 96,
  });
  const clock = new BeatClock({
    bpm: score.piece.tempo ?? 96,
    beatsPerBar: score.piece.beatsPerBar ?? 4,
    onFrame: (s) => beatStrip.update(s),
  });
  clock.start();

  const canvas = document.getElementById('bench-canvas');
  let reader;
  if (mode === 'sync') {
    // 老版对照：同步内联 SVG 整页 DOM 构建（隐藏 Canvas，改用 SVG 宿主）
    canvas.style.display = 'none';
    const host = document.createElement('div');
    host.className = 'score-canvas-wrap';
    host.id = 'bench-svg-host';
    canvas.after(host);
    reader = new LegacySVGReader({ host, score });
  } else {
    reader = new ScoreReader({ canvas, score, engine: mode, scale });
  }
  await reader.mount();
  if (mode !== 'sync') {
    // 正式计时前把第 0/1/2 页预载窗口备齐（模拟“启机现画 + 提前两页”）
    await reader.whenWindowReady(0, 2);
    await reader.whenIdle();
  }
  await wait(250);

  if (typeof window.gc === 'function') { try { window.gc(); } catch { /* ignore */ } }
  await wait(120);
  const heapBefore = heapUsed();
  const heapTotalBefore = heapTotal();

  const perf = window.__perf;
  const measureStart = performance.now();
  const ltStartCount = perf.longtasks.length;
  const turnLogs = [];

  for (let k = 1; k <= turns; k++) {
    const t0 = performance.now();
    const res = await reader.next();
    await rafTick(); // 等到新一帧合成呈现
    const paintMs = performance.now() - t0;
    reader.recordPaintMs(paintMs);
    turnLogs.push({
      turn: k,
      index: res.index,
      cacheHit: !!res.cacheHit,
      skipped: !!res.skipped,
      swapMs: Number((res.swapMs ?? 0).toFixed(3)),
      paintMs: Number(paintMs.toFixed(2)),
      renderMs: res.renderMs != null ? Number(res.renderMs.toFixed(2)) : null,
    });
    if (mode !== 'sync') await reader.whenIdle(); // 等后两页后台预绘落定
    if (k % 3 === 0) window.__setBenchStatus?.(`已完成 ${k}/${turns} 翻…`, 'running');
  }

  await wait(300); // 收齐尾帧与后台消息
  const measureEnd = performance.now();
  clock.stop();

  if (typeof window.gc === 'function') { try { window.gc(); } catch { /* ignore */ } }
  await wait(150);
  const heapAfter = heapUsed();
  const heapTotalAfter = heapTotal();

  // 帧间隔（测量窗口内的 rAF 时间戳差分）
  const frames = perf.frames.filter((t) => t >= measureStart - 2 && t <= measureEnd + 120);
  const deltas = [];
  for (let i = 1; i < frames.length; i++) deltas.push(frames[i] - frames[i - 1]);
  const frame = frameStats(deltas);

  // 长任务（测量窗口内新增）。探针记录的字段为 { start: startTime, duration }。
  const longtasks = perf.longtasks
    .slice(ltStartCount)
    .filter((e) => e.start >= measureStart - 5 && e.start <= measureEnd + 500)
    .map((e) => ({ start: Number((e.start - measureStart).toFixed(1)), duration: Number(e.duration.toFixed(2)) }))
    .sort((a, b) => b.duration - a.duration);

  const swap = reader.stats.swapMs;
  const paint = reader.stats.paintMs;
  const syncRenders = reader.stats.syncRenderMs;
  const report = {
    mode,
    readerKind: mode === 'sync' ? 'legacy-svg-sync' : 'canvas-' + mode,
    scorePackage: SCORE_PACKAGE,
    turns,
    scale: mode === 'sync' ? null : scale,
    measuredWindowMs: Number((measureEnd - measureStart).toFixed(1)),
    frame,
    longTaskCount: longtasks.length,
    longtasks,
    maxLongTaskMs: longtasks.length ? longtasks[0].duration : 0,
    turns: turnLogs,
    turnSwapP95Ms: Number(percentile([...swap].sort((a, b) => a - b), 0.95).toFixed(3)),
    turnPaintP95Ms: Number(percentile([...paint].sort((a, b) => a - b), 0.95).toFixed(2)),
    allCacheHits: turnLogs.every((t) => t.cacheHit),
    cache: reader.cacheSnapshot(),
    heap: {
      usedBefore: heapBefore,
      usedAfter: heapAfter,
      deltaBytes: heapBefore != null && heapAfter != null ? heapAfter - heapBefore : null,
      deltaMiB: heapBefore != null && heapAfter != null ? Number(((heapAfter - heapBefore) / 1048576).toFixed(3)) : null,
      totalBefore: heapTotalBefore,
      totalAfter: heapTotalAfter,
    },
    syncRenderMs: syncRenders.map((v) => Number(v.toFixed(2))),
    workerRenderMsTotal: reader.client?.renderMsTotal ?? null,
    fallbackToSlice: reader.stats.fallbackToSlice,
    pageCount: score.pages.length,
    notesPerPageApprox: Math.round(score.pages[0].systems.reduce((a, s) => a + s.measures.reduce((b, m) => b + m.notes.length, 0), 0)),
    beatFrames: clock.frames,
    perfDebug: {
      rawLongtaskCount: perf.longtasks.length,
      ltStartCount,
      measureStart: Number(measureStart.toFixed(1)),
      measureEnd: Number(measureEnd.toFixed(1)),
      rawStarts: perf.longtasks.map((e) => Number(e.start.toFixed(1))),
      rawDurations: perf.longtasks.map((e) => Number(e.duration.toFixed(1))),
      observerError: window.__perf.observerError ?? null,
    },
  };

  window.__BENCH_RESULT__ = report;
  document.getElementById('bench-report').textContent = JSON.stringify(report, null, 2);
  window.__setBenchStatus?.(`完成：长任务 ${report.longTaskCount} · 帧 P95 ${frame.p95}ms · 堆增 ${report.heap.deltaMiB ?? 'n/a'}MiB`, 'done');
  reader.destroy();
}

run().catch((err) => {
  console.error('[bench-runner]', err);
  window.__BENCH_ERROR__ = String(err?.stack ?? err);
  document.getElementById('bench-report').textContent = 'BENCH ERROR\n' + (err?.stack ?? err);
  window.__setBenchStatus?.(`失败：${err?.message ?? err}`, 'error');
});
