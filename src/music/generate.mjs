// 确定性交响分谱模型生成器。
// 同一 seed 永远生成同一份乐谱；build-packages 用它把“高清分谱包”写成 JS 数据档，
// 浏览器选中声部后才按需载入，再由 render-page 矢量绘制——仓内没有任何静态大图档。
//
// 音高编号：以 C4 = 0 的自然音级整数（C=0,D=1,E=2,F=3,G=4,A=5,B=6，跨八度 ±7），
// alter 为临时升降号（-1/0/1）。谱面几何由 render-page 按谱号换算。

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DENSITY = {
  sparse: { systemsPerPage: 5, measuresPerSystem: 3, beatPattern: 'sparse' },
  light: { systemsPerPage: 6, measuresPerSystem: 4, beatPattern: 'light' },
  normal: { systemsPerPage: 7, measuresPerSystem: 4, beatPattern: 'normal' },
  dense: { systemsPerPage: 8, measuresPerSystem: 4, beatPattern: 'dense' },
  // 实测压力用超高密页（仅 packages/bench 压力包使用）
  ultra: { systemsPerPage: 10, measuresPerSystem: 6, beatPattern: 'dense' },
  mega: { systemsPerPage: 12, measuresPerSystem: 8, beatPattern: 'mega' },
};

// 各声部音域（自然音级，C4=0）与谱号参考顶线见 catalog.CLEFS。
const RANGES = {
  violin1: [2, 18],
  violin2: [0, 16],
  viola: [-8, 8],
  cello: [-12, 2],
  flute: [4, 19],
  oboe: [2, 16],
  clarinet: [-1, 15],
  horn: [-11, 0],
  trumpet: [1, 14],
  timpani: [-10, -4],
  perc: [-10, -4],
};

const ANCHOR_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K'];

function rhythmForBeat(rng, pattern) {
  // 返回一拍内的时值序列（以四分音符为 1）
  const r = rng();
  if (pattern === 'dense') {
    if (r < 0.62) return [0.25, 0.25, 0.25, 0.25]; // 四个十六分
    if (r < 0.88) return [0.5, 0.5];               // 两个八分
    return [1];                                     // 四分
  }
  if (pattern === 'mega') {
    if (r < 0.55) return Array(8).fill(0.125);     // 八个三十二分
    if (r < 0.85) return [0.25, 0.25, 0.25, 0.25]; // 四个十六分
    return [0.5, 0.5];                              // 两个八分
  }
  if (pattern === 'normal') {
    if (r < 0.34) return [0.25, 0.25, 0.25, 0.25];
    if (r < 0.7) return [0.5, 0.5];
    if (r < 0.9) return [1];
    return [0.5, 0.25, 0.25];
  }
  if (pattern === 'light') {
    if (r < 0.2) return [0.25, 0.25, 0.25, 0.25];
    if (r < 0.55) return [0.5, 0.5];
    if (r < 0.85) return [1];
    return [2];
  }
  // sparse：长音与休止居多
  if (r < 0.3) return [2];
  if (r < 0.6) return [1, 1];
  if (r < 0.8) return [1];
  return [1, 0.5, 0.5];
}

function buildMeasure(rng, opts, measureNo, isString) {
  const { beatsPerBar, beatPattern, range } = opts;
  const durations = [];
  for (let b = 0; b < beatsPerBar; b++) durations.push(...rhythmForBeat(rng, beatPattern));

  const notes = [];
  let step = range[0] + Math.floor(rng() * (range[1] - range[0]));
  let bg = -1;
  let groupDur = 0;
  let groupLevel = 0;
  let groupIndex = 0;

  const beamLevelFor = (dur) => (dur <= 0.125 ? 3 : dur === 0.25 ? 2 : 1);
  const pushBeamGroupIfNeeded = (dur) => {
    if (dur <= 0.5) {
      if (groupDur === 0) { groupIndex += 1; bg = groupIndex; groupLevel = beamLevelFor(dur); groupDur = dur; }
      else if (groupDur === dur) { groupDur += dur; }
      else { groupIndex += 1; bg = groupIndex; groupLevel = beamLevelFor(dur); groupDur = dur; }
    } else {
      groupDur = 0; bg = null; groupLevel = 0;
    }
  };

  for (const dur of durations) {
    // 少量休止（稀疏声部更多）
    const restChance = beatPattern === 'sparse' ? 0.22 : beatPattern === 'light' ? 0.08 : 0.03;
    if (rng() < restChance && dur <= 1) {
      notes.push({ r: true, d: dur });
      groupDur = 0; bg = null;
      continue;
    }
    pushBeamGroupIfNeeded(dur);
    // 随机 walk，保持在音域内，偶尔跳进
    const jump = rng();
    let delta;
    if (jump < 0.55) delta = rng() < 0.5 ? -1 : 1;
    else if (jump < 0.8) delta = rng() < 0.5 ? -2 : 2;
    else delta = rng() < 0.5 ? -3 : 3;
    step += delta;
    if (step < range[0]) step = range[0] + (range[0] - step);
    if (step > range[1]) step = range[1] - (step - range[1]);
    const alterRoll = rng();
    const alter = alterRoll < 0.12 ? 1 : alterRoll < 0.2 ? -1 : 0;
    const note = { s: step, a: alter, d: dur };
    if (bg != null) { note.g = bg; note.bl = groupLevel; }
    //  articulation
    const artRoll = rng();
    if (artRoll < 0.16) note.art = 'stacc';
    else if (artRoll < 0.2) note.art = 'accent';
    notes.push(note);
  }

  const measure = { no: measureNo, notes };

  // 弓法 / 奏法标记（排练修订的主要作用对象）
  const bowCycle = measureNo % 6;
  if (isString) {
    if (bowCycle === 0) measure.bow = { k: 'down' };
    else if (bowCycle === 3) measure.bow = { k: 'up' };
    else if (bowCycle === 1 || bowCycle === 4) {
      const pitched = notes.map((n, i) => ({ n, i })).filter((x) => !x.n.r);
      if (pitched.length >= 4) {
        const from = pitched[0].i;
        const to = pitched[Math.min(pitched.length - 1, 2 + Math.floor(rng() * (pitched.length - 2)))].i;
        measure.bow = { k: 'slur', from, to };
      }
    } else if (bowCycle === 2) {
      measure.bow = { k: 'detache' }; // 分弓：靠音符断奏点表达
      for (const n of notes) if (!n.r && rng() < 0.5) n.art = 'stacc';
    }
  } else if (rng() < 0.35) {
    const pitchedIdx = notes.map((n, i) => (!n.r ? i : -1)).filter((i) => i >= 0);
    if (pitchedIdx.length >= 3 && rng() < 0.6) {
      measure.bow = { k: 'slur', from: pitchedIdx[0], to: pitchedIdx[Math.min(pitchedIdx.length - 1, 1 + Math.floor(rng() * (pitchedIdx.length - 1)))] };
    }
  }

  // 小节锚点（排练记号）：每 16 小节一个，字母循环
  if ((measureNo - 1) % 16 === 0) {
    measure.anchor = ANCHOR_LETTERS[Math.floor((measureNo - 1) / 16) % ANCHOR_LETTERS.length];
  }
  return measure;
}

export function createPartScore(part, piece) {
  const cfg = DENSITY[part.density] ?? DENSITY.normal;
  const rng = mulberry32(part.seed ?? 1);
  const range = RANGES[part.id] ?? [0, 12];
  const isString = part.section === '弦乐';
  const measuresPerPage = cfg.systemsPerPage * cfg.measuresPerSystem;
  const totalMeasures = part.pages * measuresPerPage;

  const pages = [];
  let measureNo = 0;
  for (let p = 0; p < part.pages; p++) {
    const systems = [];
    for (let s = 0; s < cfg.systemsPerPage; s++) {
      const measures = [];
      for (let m = 0; m < cfg.measuresPerSystem; m++) {
        measureNo += 1;
        measures.push(buildMeasure(rng, {
          beatsPerBar: piece.beatsPerBar ?? 4,
          beatPattern: cfg.beatPattern,
          range,
        }, measureNo, isString));
      }
      systems.push({ measures });
    }
    pages.push({ index: p, systems });
  }

  return {
    format: 'orch-epart-package/v1',
    generatedAt: 'deterministic',
    piece: { id: piece.id, title: piece.title, titleEn: piece.titleEn, tempo: piece.tempo, beatsPerBar: piece.beatsPerBar ?? 4 },
    part: { id: part.id, name: part.name, nameEn: part.nameEn, section: part.section, clef: part.clef },
    density: part.density,
    systemsPerPage: cfg.systemsPerPage,
    measuresPerSystem: cfg.measuresPerSystem,
    totalMeasures,
    pages,
  };
}
