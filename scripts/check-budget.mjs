// 校验“最初程序不越 131072 字节”：
// 以 index.html 为入口，收集其直接引用的本地 HTML/CSS，以及 <script type=module>
// 的【静态 import 图】（动态 import() 与 new URL(...) 的分谱包/谱务台/阅读器不计入）。
// 同时检查应用目录内不存在静态大图档（仓里不留静态大图）。
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve, relative, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET = 131072;

async function bytesOf(relPath) {
  const abs = resolve(root, relPath);
  const buf = await readFile(abs);
  return { rel: relative(root, abs), bytes: buf.length };
}

function staticImports(code, fromFile) {
  const specs = new Set();
  // 仅匹配静态 import ... from '...' 与 import '...'；不匹配 import(...) 动态调用
  const re = /(?:^|\n)\s*import\s+(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(code))) {
    specs.add(resolve(dirname(fromFile), m[1]));
  }
  return [...specs];
}

async function collectInitialGraph() {
  const indexHtml = await readFile(resolve(root, 'index.html'), 'utf8');
  const files = new Map(); // abs -> rel bytes
  const add = async (abs) => {
    if (files.has(abs) || !existsSync(abs)) return;
    const { bytes } = await bytesOf(relative(root, abs));
    files.set(abs, bytes);
  };

  // HTML 中直接引用的本地样式/脚本
  const refRe = /(?:src|href)\s*=\s*["'](\.[^"']+|\/[^"']+)["']/g;
  let rm;
  while ((rm = refRe.exec(indexHtml))) {
    const ref = rm[1].replace(/^\//, '');
    if (ref.endsWith('.css') || ref.endsWith('.js') || ref.endsWith('.mjs')) {
      await add(resolve(root, ref));
    }
  }
  files.set(resolve(root, 'index.html'), Buffer.byteLength(indexHtml, 'utf8'));

  // 从入口模块沿静态 import 闭包
  const entryMatch = indexHtml.match(/<script[^>]+type=["']module["'][^>]*src=["']([^"']+)["']/);
  const entryAbs = resolve(root, entryMatch[1]);
  const visited = new Set();
  const queue = [entryAbs];
  while (queue.length) {
    const abs = queue.shift();
    if (visited.has(abs)) continue;
    visited.add(abs);
    const code = await readFile(abs, 'utf8');
    if (!files.has(abs)) files.set(abs, Buffer.byteLength(code, 'utf8'));
    for (const imp of staticImports(code, abs)) {
      if (!visited.has(imp)) queue.push(imp);
    }
  }
  return [...files.entries()].map(([abs, bytes]) => ({ rel: relative(root, abs), bytes }))
    .sort((a, b) => b.bytes - a.bytes);
}

async function findImageAssets(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of await readdir(dir)) {
    const abs = join(dir, name);
    const st = await stat(abs);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.git' || name === 'reports') continue;
      await findImageAssets(abs, out);
    } else if (/\.(png|jpe?g|gif|webp|bmp|tiff|heic)$/i.test(name)) {
      out.push({ rel: relative(root, abs), bytes: st.size });
    }
  }
  return out;
}

const graph = await collectInitialGraph();
const total = graph.reduce((a, f) => a + f.bytes, 0);
console.log('最初程序静态加载图（index.html + 直接 CSS + 静态 import 闭包）：');
for (const f of graph) console.log(`  ${String(f.bytes).padStart(7)} B  ${(f.bytes / 1024).toFixed(2).padStart(8)} KiB  ${f.rel}`);
console.log(`\n合计 ${total} 字节 = ${(total / 1024).toFixed(2)} KiB / 预算 ${BUDGET} 字节 (128 KiB)`);
console.log(`预算余量 ${BUDGET - total} 字节（${((BUDGET - total) / 1024).toFixed(2)} KiB）`);

const images = await findImageAssets(resolve(root, 'src'));
const images2 = await findImageAssets(resolve(root, 'bench'));
const rootImages = (await findImageAssets(root)).filter((i) => !i.rel.startsWith('node_modules') && !i.rel.startsWith('reports/'));
const allImages = [...images, ...images2, ...rootImages].filter((i) => !i.rel.includes('node_modules'));
if (allImages.length) {
  console.log('\n[FAIL] 应用目录发现静态位图档（要求仓内不留静态大图档）：');
  for (const i of allImages) console.log(`  ${i.bytes} B  ${i.rel}`);
  process.exitCode = 1;
} else {
  console.log('静态位图档检查：src/ bench/ 与根目录均无 png/jpg/webp 等图片资产 ✓');
}

if (total > BUDGET) {
  console.error(`\n[FAIL] 最初程序 ${total} > ${BUDGET} 字节`);
  process.exitCode = 1;
} else {
  console.log(`\n[PASS] 最初程序 ${total} ≤ ${BUDGET} 字节`);
}
