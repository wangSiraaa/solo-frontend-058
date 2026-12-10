// 构建按需加载的高清分谱包：用确定性生成器把每个声部的完整乐谱模型写成
// packages/<piece>/<part>.js（ESM 数据档）。浏览器只有选中具体声部才动态 import。
// 乐谱本身仍由 render-page 矢量绘制；本脚本不产出任何图片/大图档。
import { mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIECES } from '../src/music/catalog.js';
import { createPartScore } from '../src/music/generate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgRoot = resolve(root, 'packages');

await rm(pkgRoot, { recursive: true, force: true });
await mkdir(pkgRoot, { recursive: true });

const manifest = {
  format: 'orch-epart-packages-manifest/v1',
  generatedBy: 'scripts/build-packages.mjs',
  note: '确定性矢量乐谱模型包；无静态图像。选中声部时按需动态加载。',
  packages: [],
};

let totalBytes = 0;
for (const piece of PIECES) {
  for (const part of piece.parts) {
    const score = createPartScore(part, piece);
    const dir = resolve(pkgRoot, piece.id);
    await mkdir(dir, { recursive: true });
    const json = JSON.stringify(score);
    const file = resolve(dir, `${part.id}.js`);
    const source =
      `// 自动生成：${piece.title} / ${part.name}（${part.nameEn}）\n` +
      `// 确定性 seed=${part.seed}，${score.pages.length} 页 / ${score.totalMeasures} 小节；由 scripts/build-packages.mjs 生成，请勿手改。\n` +
      `export const score = ${json};\nexport default score;\n`;
    await writeFile(file, source, 'utf8');
    const bytes = Buffer.byteLength(source, 'utf8');
    totalBytes += bytes;
    const noteCount = score.pages.reduce(
      (a, p) => a + p.systems.reduce((b, s) => b + s.measures.reduce((c, m) => c + m.notes.length, 0), 0), 0,
    );
    manifest.packages.push({
      pieceId: piece.id, pieceTitle: piece.title,
      partId: part.id, partName: part.name,
      file: `packages/${piece.id}/${part.id}.js`,
      bytes, pages: score.pages.length, measures: score.totalMeasures, notes: noteCount,
    });
    console.log(`  ✓ ${piece.id}/${part.id.padEnd(10)} ${String(score.pages.length).padStart(2)}页 ${String(score.totalMeasures).padStart(3)}小节 ${String(noteCount).padStart(5)}音符 ${(bytes / 1024).toFixed(1)} KiB`);
  }
}

await writeFile(resolve(pkgRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

// 实测专用超高密压力包：不属于任何首页曲目，仅供 bench 十二连翻与老版 SVG 对照压测。
const benchPiece = { id: 'bench', title: '高密压力谱', titleEn: 'Ultra Dense Benchmark Score', tempo: 120, beatsPerBar: 4 };
const benchPart = {
  id: 'mega-violin', name: '超高密第一小提琴（压测）', nameEn: 'Mega Dense Violino (Bench)',
  section: '弦乐', clef: 'G', pages: 14, density: 'mega', seed: 424242,
};
const benchScore = createPartScore(benchPart, benchPiece);
const benchDir = resolve(pkgRoot, 'bench');
await mkdir(benchDir, { recursive: true });
const benchJson = JSON.stringify(benchScore);
const benchSource =
  `// 自动生成的十二连翻实测超高密压力包（${benchScore.pages.length} 页 / ${benchScore.totalMeasures} 小节）。\n` +
  `export const score = ${benchJson};\nexport default score;\n`;
await writeFile(resolve(benchDir, 'mega-violin.js'), benchSource, 'utf8');
const benchBytes = Buffer.byteLength(benchSource, 'utf8');
totalBytes += benchBytes;
manifest.packages.push({
  pieceId: 'bench', pieceTitle: benchPiece.title, partId: benchPart.id, partName: benchPart.name,
  file: 'packages/bench/mega-violin.js', bytes: benchBytes, pages: benchScore.pages.length,
  measures: benchScore.totalMeasures,
  notes: benchScore.pages.reduce((a, p) => a + p.systems.reduce((b, s) => b + s.measures.reduce((c, m) => c + m.notes.length, 0), 0), 0),
  benchmarkOnly: true,
});
await writeFile(resolve(pkgRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`  ✓ bench/mega-violin   ${String(benchScore.pages.length).padStart(2)}页 ${String(benchScore.totalMeasures).padStart(3)}小节 ${(benchBytes / 1024).toFixed(1)} KiB（实测压力包）`);

console.log(`\n共生成 ${manifest.packages.length} 个声部包，合计 ${(totalBytes / 1024 / 1024).toFixed(2)} MiB（按需加载，不计入最初程序 131072 字节预算）`);
await stat(pkgRoot);
