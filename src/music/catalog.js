// 曲目与声部目录。首页（最初程序）只加载本目录；
// 选定具体声部后才动态 import packages/<piece>/<part>.js 高清分谱包。
// 所有曲目均为本机程序生成的虚构排练曲目，仓内不含任何静态大图/乐谱图片档。

export const CLEFS = {
  G: { id: 'G', name: '高音谱号', topStep: 10, label: 'G' }, // 顶线 F5（C4=0 音级编号）
  C: { id: 'C', name: '中音谱号', topStep: 4, label: 'C' },  // 中音谱号顶线 G4
  F: { id: 'F', name: '低音谱号', topStep: -3, label: 'F' }, // 低音谱号顶线 A3
};

export const PIECES = [
  {
    id: 'dawn',
    title: '晨曦交响组曲',
    titleEn: 'Dawn Symphony Suite',
    subtitle: '四个乐章 · 排练用电子分谱',
    movements: 4,
    durationSec: 1180,
    tempo: 96,
    beatsPerBar: 4,
    packageVersion: 1,
    parts: [
      { id: 'violin1', name: '第一小提琴', nameEn: 'Violino I', section: '弦乐', clef: 'G', pages: 18, density: 'dense', seed: 20260101 },
      { id: 'violin2', name: '第二小提琴', nameEn: 'Violino II', section: '弦乐', clef: 'G', pages: 16, density: 'normal', seed: 20260102 },
      { id: 'viola', name: '中提琴', nameEn: 'Viola', section: '弦乐', clef: 'C', pages: 14, density: 'normal', seed: 20260103 },
      { id: 'cello', name: '大提琴', nameEn: 'Violoncello', section: '弦乐', clef: 'F', pages: 14, density: 'normal', seed: 20260104 },
      { id: 'flute', name: '长笛', nameEn: 'Flauto', section: '木管', clef: 'G', pages: 12, density: 'normal', seed: 20260105 },
      { id: 'oboe', name: '双簧管', nameEn: 'Oboe', section: '木管', clef: 'G', pages: 12, density: 'light', seed: 20260106 },
      { id: 'clarinet', name: '单簧管', nameEn: 'Clarinet', section: '木管', clef: 'G', pages: 12, density: 'normal', seed: 20260107 },
      { id: 'horn', name: '圆号', nameEn: 'Corno', section: '铜管', clef: 'F', pages: 10, density: 'light', seed: 20260108 },
      { id: 'trumpet', name: '小号', nameEn: 'Tromba', section: '铜管', clef: 'G', pages: 10, density: 'light', seed: 20260109 },
      { id: 'timpani', name: '定音鼓', nameEn: 'Timpani', section: '打击', clef: 'F', pages: 8, density: 'sparse', seed: 20260110 },
    ],
  },
  {
    id: 'valley',
    title: '峡谷回响',
    titleEn: 'Echoes of the Valley',
    subtitle: '单乐章交响诗 · 修订排练版',
    movements: 1,
    durationSec: 760,
    tempo: 84,
    beatsPerBar: 4,
    packageVersion: 1,
    parts: [
      { id: 'violin1', name: '第一小提琴', nameEn: 'Violino I', section: '弦乐', clef: 'G', pages: 14, density: 'dense', seed: 20260201 },
      { id: 'violin2', name: '第二小提琴', nameEn: 'Violino II', section: '弦乐', clef: 'G', pages: 12, density: 'normal', seed: 20260202 },
      { id: 'cello', name: '大提琴', nameEn: 'Violoncello', section: '弦乐', clef: 'F', pages: 12, density: 'normal', seed: 20260203 },
      { id: 'flute', name: '长笛', nameEn: 'Flauto', section: '木管', clef: 'G', pages: 10, density: 'normal', seed: 20260204 },
      { id: 'horn', name: '圆号', nameEn: 'Corno', section: '铜管', clef: 'F', pages: 10, density: 'light', seed: 20260205 },
      { id: 'perc', name: '打击乐', nameEn: 'Percussione', section: '打击', clef: 'F', pages: 8, density: 'sparse', seed: 20260206 },
    ],
  },
  {
    id: 'night',
    title: '夜航小交响曲',
    titleEn: 'Night Voyage Sinfonietta',
    subtitle: '弦乐与木管 · 室内乐团编制',
    movements: 3,
    durationSec: 640,
    tempo: 108,
    beatsPerBar: 3,
    packageVersion: 1,
    parts: [
      { id: 'violin1', name: '第一小提琴', nameEn: 'Violino I', section: '弦乐', clef: 'G', pages: 12, density: 'dense', seed: 20260301 },
      { id: 'violin2', name: '第二小提琴', nameEn: 'Violino II', section: '弦乐', clef: 'G', pages: 12, density: 'normal', seed: 20260302 },
      { id: 'viola', name: '中提琴', nameEn: 'Viola', section: '弦乐', clef: 'C', pages: 10, density: 'normal', seed: 20260303 },
      { id: 'cello', name: '大提琴', nameEn: 'Violoncello', section: '弦乐', clef: 'F', pages: 10, density: 'normal', seed: 20260304 },
      { id: 'clarinet', name: '单簧管', nameEn: 'Clarinet', section: '木管', clef: 'G', pages: 8, density: 'light', seed: 20260305 },
    ],
  },
];

export function findPiece(pieceId) {
  return PIECES.find((p) => p.id === pieceId) ?? null;
}

export function findPart(pieceId, partId) {
  const piece = findPiece(pieceId);
  if (!piece) return { piece: null, part: null };
  return { piece, part: piece.parts.find((p) => p.id === partId) ?? null };
}

// 按需加载的高清分谱包 URL（packages/ 由 scripts/build-packages.mjs 生成）。
export function packageUrl(pieceId, partId) {
  return new URL(`../../packages/${pieceId}/${partId}.js`, import.meta.url);
}

export function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
