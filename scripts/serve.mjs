// npm start：在本机启动交响分谱器与谱务签领台。
// 用法：node scripts/serve.mjs [port]
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './static-server.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] ?? process.env.PORT ?? 8123);
const { url } = await startStaticServer(root, { port });
console.log(`\n  交响电子分谱 · 排练谱务台已启动`);
console.log(`  分谱架（曲目列表）: ${url}/#/`);
console.log(`  谱务签领台        : ${url}/#/desk`);
console.log(`  十二连翻实测页    : ${url}/bench/bench.html?mode=worker&turns=12\n`);
