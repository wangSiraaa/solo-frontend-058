// 命令行运行谱务台四项验收情景并打印报告；任一检查失败则退出码 1。
import { runAcceptanceScenario } from '../src/desk/scenario.js';

const report = runAcceptanceScenario();

console.log('════════════════════════════════════════════════════════');
console.log('  排练谱务签领台 · 四项验收情景');
console.log(`  固定验收时钟：${report.now}`);
console.log('════════════════════════════════════════════════════════');

for (const c of report.checks) {
  console.log(`${c.pass ? '✅' : '❌'} ${c.name}`);
  if (!c.pass || process.env.VERBOSE) console.log(`     ${c.detail}`);
}

console.log('\n— 出单台账（定格）—');
for (const o of report.orders) {
  console.log(`  ${o.id}  ${o.part.padEnd(6)} ${o.revision}  ${o.requester.padEnd(16)} 副本单 ${o.copyNo ?? ''}  ${o.hash}`);
}
console.log('\n— 被拒请求 —');
for (const r of report.rejected) {
  console.log(`  ⛔ [${r.code}] ${r.case}: ${r.message}`);
}
console.log(`\n检查 ${report.counts.passed}/${report.counts.checks} 通过 · 出单 ${report.counts.orders} · 拒单 ${report.counts.rejected} · 哈希链 ${report.ledger.ok ? '完整' : '断裂'}`);

if (!report.pass) {
  console.error('\n[FAIL] 谱务台验收情景存在失败项');
  process.exit(1);
}
console.log('\n[PASS] 谱务台：修订换版 / 旧消费滞后 / 版权失效 / 副本用尽 全部符合预期，历史领谱单不动且可溯');
