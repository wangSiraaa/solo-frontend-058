// 有界页缓存：只保留当前页 + 前一页 + 后两页的预载窗口（上限 4 页）。
// 超出窗口的远页立即逐出并 close 位图，避免“多翻几页缓存越堆越胖”。
// 容量是硬上限；put 时传入 keep 窗口集合，优先逐出窗口外最久未用的页。

export class PageCache {
  constructor(capacity = 4) {
    this.capacity = capacity;
    this.entries = new Map(); // index -> { bitmap, width, height, bytes, at }
    this.stats = { puts: 0, hits: 0, misses: 0, evictions: 0, closedBytes: 0 };
  }

  has(index) {
    return this.entries.has(index);
  }

  get(index) {
    const entry = this.entries.get(index);
    if (!entry) { this.stats.misses += 1; return null; }
    entry.at = Date.now();
    // 刷新 LRU 顺序：删除后重插到末尾
    this.entries.delete(index);
    this.entries.set(index, entry);
    this.stats.hits += 1;
    return entry;
  }

  put(index, entry, keep = new Set()) {
    const existed = this.entries.has(index);
    if (existed) this._close(this.entries.get(index));
    this.entries.set(index, { ...entry, at: Date.now() });
    this.stats.puts += 1;
    this._evict(keep);
    return this.entries.get(index);
  }

  _evict(keep) {
    while (this.entries.size > this.capacity) {
      let victim = null;
      // 第一轮：找窗口外、最久未用
      for (const [idx, entry] of this.entries) {
        if (keep.has(idx)) continue;
        if (!victim || entry.at < victim.at) victim = { idx, entry };
      }
      // 第二轮：所有页都在保护窗口内（理论上窗口 ≤ 容量），退化为全局 LRU
      if (!victim) {
        for (const [idx, entry] of this.entries) {
          if (!victim || entry.at < victim.entry.at) victim = { idx, entry };
        }
      }
      this.entries.delete(victim.idx);
      this._close(victim.entry);
      this.stats.evictions += 1;
    }
  }

  _close(entry) {
    if (entry?.bitmap && typeof entry.bitmap.close === 'function') {
      try { entry.bitmap.close(); } catch { /* 已关闭 */ }
    }
    this.stats.closedBytes += entry?.bytes ?? 0;
  }

  keys() {
    return [...this.entries.keys()].sort((a, b) => a - b);
  }

  size() {
    return this.entries.size;
  }

  retainedBytes() {
    let sum = 0;
    for (const e of this.entries.values()) sum += e.bytes ?? 0;
    return sum;
  }

  clear() {
    for (const entry of this.entries.values()) this._close(entry);
    this.entries.clear();
  }
}

// 预载窗口：当前页 i，保留 i-1（回翻）、i、i+1、i+2（提前两页）。
export function windowFor(index, pageCount) {
  const set = new Set();
  for (const j of [index - 1, index, index + 1, index + 2]) {
    if (j >= 0 && j < pageCount) set.add(j);
  }
  return set;
}
