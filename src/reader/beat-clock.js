// 顶部小节节拍灯时钟：完全基于 requestAnimationFrame 时间线，
// 每帧根据 performance 时间戳计算当前拍与脉冲包络，不使用 setInterval 抖动驱动。
// 可注入 raf/caf/now 以便 Node 单测用假帧验证节拍序列。

export class BeatClock {
  constructor({
    bpm = 96,
    beatsPerBar = 4,
    onFrame = () => {},
    raf = (cb) => (typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(cb) : 0),
    caf = (id) => (typeof cancelAnimationFrame !== 'undefined' ? cancelAnimationFrame(id) : {}),
    now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  } = {}) {
    this.bpm = bpm;
    this.beatsPerBar = beatsPerBar;
    this.onFrame = onFrame;
    this.raf = raf;
    this.caf = caf;
    this.now = now;
    this.running = false;
    this._rafId = 0;
    this._startTs = 0;
    this.frames = 0;
    this.lastBeat = -1;
  }

  setTempo(bpm) { this.bpm = bpm; }

  start() {
    if (this.running) return;
    this.running = true;
    this._startTs = this.now();
    this.lastBeat = -1;
    const loop = (ts) => {
      if (!this.running) return;
      const t = typeof ts === 'number' && Number.isFinite(ts) ? ts : this.now();
      const beatMs = 60000 / this.bpm;
      const elapsed = Math.max(0, t - this._startTs);
      const pos = elapsed / beatMs;
      const beatInBar = Math.floor(pos) % this.beatsPerBar;
      const phase = pos - Math.floor(pos);
      // 起拍脉冲：指数衰减，帧帧更新，保证灯随刷新节奏稳跳
      const pulse = Math.exp(-phase * 5.5);
      const bar = Math.floor(pos / this.beatsPerBar);
      const beatChanged = beatInBar !== this.lastBeat;
      this.lastBeat = beatInBar;
      this.frames += 1;
      this.onFrame({ now: t, elapsed, pos, beat: beatInBar, bar, phase, pulse, beatChanged });
      this._rafId = this.raf(loop);
    };
    this._loop = loop;
    this._rafId = this.raf(loop);
  }

  stop() {
    this.running = false;
    if (this._rafId) this.caf(this._rafId);
    this._rafId = 0;
  }
}
