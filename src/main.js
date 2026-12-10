// 应用入口（最初程序）：哈希路由。首页静态加载曲目列表；
// 谱务台、阅读器、分谱包全部按需动态 import，保证初始程序体积受限。
import { renderHomeList, renderPartPicker } from './ui/home.js';

const app = document.getElementById('app');
const navLinks = document.querySelectorAll('#main-nav a');
let activeCleanup = null;

function setActiveNav(route) {
  navLinks.forEach((a) => {
    const r = a.dataset.route;
    a.classList.toggle('is-active', (route === 'desk' && r === 'desk') || (route !== 'desk' && r === 'home'));
  });
}

async function route() {
  if (typeof activeCleanup === 'function') {
    try { activeCleanup(); } catch { /* ignore */ }
    activeCleanup = null;
  }
  const hash = location.hash.replace(/^#\/?/, '');
  const seg = hash.split('/').filter(Boolean);
  const root = seg[0] ?? 'home';
  setActiveNav(root);
  try {
    if (root === 'desk') {
      const { renderDesk } = await import('./ui/desk-ui.js');
      activeCleanup = await renderDesk(app);
    } else if (root === 'piece' && seg[1]) {
      renderPartPicker(app, seg[1]);
    } else if (root === 'reader' && seg[1] && seg[2]) {
      const { renderReader } = await import('./ui/reader-view.js');
      activeCleanup = await renderReader(app, seg[1], seg[2]);
    } else {
      renderHomeList(app);
    }
  } catch (err) {
    console.error('[router]', err);
    app.innerHTML = `<section class="panel"><h2>视图加载失败</h2><p class="muted">${String(err?.message ?? err)}</p><button class="btn primary" onclick="location.hash='#/'">返回曲目列表</button></section>`;
  }
}

window.addEventListener('hashchange', route);
route();
