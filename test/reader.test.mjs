import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PageCache, windowFor } from '../src/reader/page-cache.js';
import { BeatClock } from '../src/reader/beat-clock.js';
import { createPartScore, mulberry32 } from '../src/music/generate.mjs';
import { PIECES } from '../src/music/catalog.js';

function fakeBitmap(id) {
  return { id, closed: false, close() { this.closed = true; } };
}

test('PageCache 跟随翻页窗口保持 4 页并 close 远页位图', () => {
  const cache = new PageCache(4);
  const bms = new Map();
  const put = (i, current) => {
    const bm = fakeBitmap(i);
    bms.set(i, bm);
    cache.put(i, { bitmap: bm, width: 100, height: 140, bytes: 56000 }, windowFor(current, 20));
  };

  // 启机：当前 0，备齐 0/1/2
  put(0, 0); put(1, 0); put(2, 0);
  assert.deepEqual(cache.keys(), [0, 1, 2]);

  // 翻到 1，预载 3（窗口 {0,1,2,3}）
  cache.get(1); put(3, 1);
  assert.deepEqual(cache.keys(), [0, 1, 2, 3]);

  // 翻到 2，预载 4（窗口 {1,2,3,4}）→ 逐出远页 0 并 close
  cache.get(2); put(4, 2);
  assert.deepEqual(cache.keys(), [1, 2, 3, 4]);
  assert.equal(bms.get(0).closed, true);

  // 翻到 3，预载 5 → 逐出 1
  cache.get(3); put(5, 3);
  assert.deepEqual(cache.keys(), [2, 3, 4, 5]);
  assert.equal(bms.get(1).closed, true);

  // 连续翻到 12，缓存始终 ≤4，且只有窗口内页存活
  for (let cur = 4; cur <= 12; cur++) {
    cache.get(cur);
    put(cur + 2, cur);
    assert.ok(cache.size() <= 4);
    const win = windowFor(cur, 20);
    for (const k of cache.keys()) assert.ok(win.has(k) || k === cur, `key ${k} 应在窗口 ${[...win]}`);
  }
  assert.deepEqual(cache.keys(), [11, 12, 13, 14]);
  assert.equal(cache.stats.evictions, 11); // 逐出 0..10 共 11 个远页
  cache.clear();
  assert.equal(cache.size(), 0);
  for (const bm of bms.values()) assert.equal(bm.closed, true);
});

test('PageCache 无窗口保护时硬容量 LRU 也不会无限增长', () => {
  const cache = new PageCache(3);
  for (let i = 0; i < 10; i++) {
    cache.put(i, { bitmap: fakeBitmap(i), width: 1, height: 1, bytes: 4 }, new Set());
  }
  assert.equal(cache.size(), 3);
  assert.deepEqual(cache.keys(), [7, 8, 9]);
});

test('windowFor 覆盖 当前-1/当前/当前+1/当前+2 并夹取边界', () => {
  assert.deepEqual([...windowFor(5, 20)].sort((a, b) => a - b), [4, 5, 6, 7]);
  assert.deepEqual([...windowFor(0, 3)].sort((a, b) => a - b), [0, 1, 2]);
  assert.deepEqual([...windowFor(2, 3)].sort((a, b) => a - b), [1, 2]);
});

test('BeatClock 用注入假帧按 BPM 产出稳定拍序列与脉冲', () => {
  const frames = [];
  let cb = null;
  const clock = new BeatClock({
    bpm: 60, // 1 拍 = 1000ms，便于断言
    beatsPerBar: 4,
    raf: (fn) => { cb = fn; return 1; },
    caf: () => {},
    now: () => 0,
    onFrame: (s) => frames.push(s),
  });
  clock.start();
  assert.ok(cb);
  // 第 0 帧 t=0：第 0 拍 onset，pulse=1
  cb(0);
  assert.equal(frames.at(-1).beat, 0);
  assert.ok(Math.abs(frames.at(-1).pulse - 1) < 1e-9);
  // 500ms：仍在第 0 拍，phase=.5，pulse=exp(-2.75)
  cb(500);
  assert.equal(frames.at(-1).beat, 0);
  assert.ok(frames.at(-1).pulse < 1 && frames.at(-1).pulse > 0.05);
  // 1000ms：第 1 拍
  cb(1000);
  assert.equal(frames.at(-1).beat, 1);
  assert.equal(frames.at(-1).beatChanged, true);
  // 4000ms：回到第 0 拍、bar=1
  cb(4000);
  assert.equal(frames.at(-1).beat, 0);
  assert.equal(frames.at(-1).bar, 1);
  clock.stop();
});

test('生成器确定性：同 seed 同谱，不同 seed 不同；每小节时值合计等于拍号', () => {
  const piece = PIECES[0];
  const part = piece.parts[0]; // violin1 dense 18 页
  const a = createPartScore(part, piece);
  const b = createPartScore(part, piece);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const other = createPartScore({ ...part, seed: 999 }, piece);
  assert.notEqual(JSON.stringify(a), JSON.stringify(other));
  assert.equal(a.pages.length, part.pages);
  assert.equal(a.totalMeasures, part.pages * a.systemsPerPage * a.measuresPerSystem);
  let checked = 0;
  for (const page of a.pages) {
    for (const sys of page.systems) {
      for (const m of sys.measures) {
        const sum = m.notes.reduce((s, n) => s + n.d, 0);
        assert.ok(Math.abs(sum - piece.beatsPerBar) < 1e-9, `小节 ${m.no} 时值 ${sum}`);
        assert.ok(m.no >= 1);
        checked++;
      }
    }
  }
  assert.equal(checked, a.totalMeasures);
});

test('mulberry32 周期内稳定且返回 [0,1)', () => {
  const r1 = mulberry32(42);
  const seq1 = Array.from({ length: 100 }, r1);
  const r2 = mulberry32(42);
  const seq2 = Array.from({ length: 100 }, r2);
  assert.deepEqual(seq1, seq2);
  assert.ok(seq1.every((x) => x >= 0 && x < 1));
});
