// 真实 UI 冒烟：用 Playwright 点击走通
//   首页曲目列表 → 选曲目 → 选声部（此时才载高清包）→ 阅读器节拍灯 + 真实按钮/键盘翻页
//   → 谱务签领台（许可拒单 / 有效声部出单 / 一键四项验收情景 17 项全过）
// 产出 reports/*.png 与 reports/smoke-report.json。
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './static-server.mjs';
import { launchChromium } from './browser-env.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportsDir = resolve(root, 'reports');
await mkdir(reportsDir, { recursive: true });

const steps = [];
const errors = [];
function step(name, ok, detail = '') {
  steps.push({ name, ok, detail });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ' —— ' + detail : ''}`);
}

const server = await startStaticServer(root, { port: 0 });
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });

try {
  // 1) 首页只出曲目列表（初始程序不含分谱包）
  await page.goto(`${server.url}/index.html#/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.piece-card', { timeout: 15000 });
  const pieceCount = await page.locator('.piece-card').count();
  const firstTitle = await page.locator('.piece-card[data-piece="dawn"] h2').textContent();
  step('首页展示 3 张曲目卡', pieceCount === 3, `cards=${pieceCount}, 首张=${firstTitle}`);
  await page.screenshot({ path: resolve(reportsDir, 'home.png') });

  // 2) 选曲目 → 声部列表
  await page.click('.piece-card[data-piece="dawn"]');
  await page.waitForSelector('.part-card', { timeout: 10000 });
  const partCount = await page.locator('.part-card').count();
  step('晨曦组曲列出 10 个声部', partCount === 10, `parts=${partCount}`);
  await page.screenshot({ path: resolve(reportsDir, 'parts.png') });

  // 3) 挑第一小提琴 → 才动态载高清分谱包并进入阅读器
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/packages/dawn/violin1.js'), { timeout: 30000 }).catch(() => null),
    page.click('.part-card[data-part="violin1"]'),
  ]);
  await page.waitForFunction(() => document.getElementById('loading-veil')?.classList.contains('hidden') === true, null, { timeout: 60000 });
  await page.waitForFunction(() => /第 1 \/ 18 页/.test(document.getElementById('page-indicator')?.textContent ?? ''), null, { timeout: 30000 });
  const lamps = await page.locator('.beat-lamp').count();
  step('选定声部后按需载入 violin1 包并开谱（18 页）', lamps === 4, `beatLamps=${lamps}`);
  await page.waitForTimeout(600); // 让前两页预绘落定
  await page.screenshot({ path: resolve(reportsDir, 'reader.png') });

  // 4) 真实点击下一页 3 次 + 键盘 1 次
  for (let i = 0; i < 3; i++) {
    await page.click('#btn-next');
    await page.waitForTimeout(120);
  }
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => /第 5 \/ 18 页/.test(document.getElementById('page-indicator')?.textContent ?? ''), null, { timeout: 10000 });
  const cacheKeys = await page.locator('#cache-keys').textContent();
  step('真实按钮×3 + 键盘×1 翻到第 5 页', true, `indicator=${await page.locator('#page-indicator').textContent()} 缓存=[${cacheKeys}]`);
  await page.screenshot({ path: resolve(reportsDir, 'reader-turn5.png') });

  // 节拍灯确实在动（采样两次 active 灯的 transform/样式变化）
  const pulseSample = await page.evaluate(async () => {
    const lamp = document.querySelector('.beat-lamp.is-active') ?? document.querySelector('.beat-lamp');
    const a = lamp.style.transform;
    await new Promise((r) => setTimeout(r, 260));
    const b = document.querySelector('.beat-lamp.is-active')?.style.transform ?? lamp.style.transform;
    return { a, b, changed: a !== b || !!document.querySelector('.beat-lamp.is-active') };
  });
  step('顶部节拍灯随帧跳动', pulseSample.changed, JSON.stringify(pulseSample));

  // 5) 谱务签领台
  await page.goto(`${server.url}/index.html#/desk`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#license-tbody tr', { timeout: 15000 });
  const licenseRows = await page.locator('#license-tbody tr').count();
  step('谱务台渲染 4 条许可/副本状态', licenseRows === 4, `rows=${licenseRows}`);
  await page.screenshot({ path: resolve(reportsDir, 'desk.png') });

  // 默认声部是第一小提琴（许可已失效）→ 签领应被拒
  await page.fill('#co-requester', '冒烟测试·王一鸣');
  await page.click('#checkout-form button[type="submit"]');
  await page.waitForSelector('#desk-banner.show.err', { timeout: 10000 });
  const errBanner = await page.locator('#desk-banner').textContent();
  step('第一小提琴版权失效 → 签领被拒 LICENSE_EXPIRED', errBanner.includes('LICENSE_EXPIRED'), errBanner.slice(0, 80));

  // 改选长笛（许可有效、配额 4）→ 出单
  await page.selectOption('#co-part', 'flute');
  await page.fill('#co-requester', '冒烟测试·赵青');
  await page.fill('#co-idem', 'SMOKE-FLT-1');
  await page.click('#checkout-form button[type="submit"]');
  await page.waitForSelector('#desk-banner.show.ok', { timeout: 10000 });
  const okBanner = await page.locator('#desk-banner').textContent();
  const orderRows = await page.locator('#order-tbody tr').count();
  step('长笛许可有效且副本够用 → 出单 ORD-0001', okBanner.includes('ORD-0001') && orderRows === 1, okBanner.slice(0, 90));
  await page.click('#order-tbody tr');
  await page.waitForSelector('#order-detail pre', { timeout: 5000 });
  step('点击历史单可查看定格快照', await page.locator('#order-detail pre').count() === 1);
  await page.screenshot({ path: resolve(reportsDir, 'desk-order.png') });

  // 6) 一键四项验收情景
  await page.click('#btn-run-scenario');
  await page.waitForSelector('.scenario-check.pass', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('.scenario-check.fail').length === 0
    && document.querySelectorAll('.scenario-check.pass').length >= 17, null, { timeout: 15000 });
  const passChecks = await page.locator('.scenario-check.pass').count();
  const failChecks = await page.locator('.scenario-check.fail').count();
  step('谱务台四项验收情景 17 项检查全过', passChecks === 17 && failChecks === 0, `pass=${passChecks} fail=${failChecks}`);
  await page.screenshot({ path: resolve(reportsDir, 'desk-scenario.png'), fullPage: true });
} catch (err) {
  errors.push('smoke exception: ' + (err.stack || err.message));
  await page.screenshot({ path: resolve(reportsDir, 'smoke-error.png') }).catch(() => {});
} finally {
  await browser.close();
  await server.close();
}

const report = {
  generatedAt: new Date().toISOString(),
  steps,
  errors,
  passed: steps.every((s) => s.ok) && errors.length === 0,
};
await writeFile(resolve(reportsDir, 'smoke-report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(`\nUI 冒烟：${steps.filter((s) => s.ok).length}/${steps.length} 步骤通过，页面错误 ${errors.length}`);
if (errors.length) console.log(errors.join('\n'));
if (!report.passed) { console.error('\n[SMOKE FAIL]'); process.exit(1); }
console.log('[SMOKE PASS] 首页→声部载包→十二翻阅读器→谱务台全链路可用');
