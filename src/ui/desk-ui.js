// 谱务签领台视图：许可锁与副本额实时状态、修订（弓法/锚点）录入、
// 签领出单、不可变历史台账与快照追溯，并可一键运行四项验收情景。
import { PIECES, findPiece } from '../music/catalog.js';
import { createDesk } from '../desk/seed.js';
import { runAcceptanceScenario } from '../desk/scenario.js';

const BOW_KINDS = [
  ['down', '下弓 Π'],
  ['up', '上弓 V'],
  ['slur', '连弓（弧线）'],
  ['detache', '分弓'],
];

export async function renderDesk(app) {
  const desk = createDesk();

  app.innerHTML = `
    <section class="page-head">
      <h1>排练谱务签领台</h1>
      <p>吃进排练修订的弓法与小节锚点；签领时独立校验版权演出许可锁与声部副本额。同一声部随修订签出新版，许可失效或副本耗尽即拒，历史领谱单冻结留痕。</p>
    </section>

    <div class="banner" id="desk-banner"></div>

    <div class="desk-grid">
      <div>
        <section class="panel">
          <h2>签领新谱 <span class="tag">许可 + 副本双检</span></h2>
          <form id="checkout-form">
            <div class="field-row">
              <div class="field">
                <label>曲目</label>
                <select id="co-piece">${PIECES.map((p) => `<option value="${p.id}">${p.title}</option>`).join('')}</select>
              </div>
              <div class="field">
                <label>声部</label>
                <select id="co-part"></select>
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label>领谱人</label>
                <input id="co-requester" placeholder="如：林知夏（二提）" value="排练乐手" />
              </div>
              <div class="field">
                <label>谱务操作员</label>
                <input id="co-operator" value="谱务·周敏" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label>修订版本（默认当前版）</label>
                <select id="co-revision"><option value="">当前最新版</option></select>
              </div>
              <div class="field">
                <label>客户端剩余视图（可选，滞后校验）</label>
                <input id="co-expected" type="number" min="0" placeholder="留空不校验" />
              </div>
            </div>
            <div class="field">
              <label>幂等键（重试/滞后重放去重，可选）</label>
              <input id="co-idem" placeholder="如：KEY-TABLET-007" />
            </div>
            <div class="form-actions">
              <button class="btn primary" type="submit">核验并签出领谱单</button>
              <button class="btn ghost" type="button" id="btn-run-scenario">运行四项验收情景</button>
            </div>
          </form>
        </section>

        <section class="panel">
          <h2>摄入排练修订 <span class="tag">弓法 / 小节锚点</span></h2>
          <form id="rev-form">
            <div class="field-row">
              <div class="field">
                <label>曲目</label>
                <select id="rv-piece">${PIECES.map((p) => `<option value="${p.id}">${p.title}</option>`).join('')}</select>
              </div>
              <div class="field">
                <label>声部</label>
                <select id="rv-part"></select>
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label>版本号</label>
                <input id="rv-version" type="number" min="1" value="2" />
              </div>
              <div class="field">
                <label>修订说明</label>
                <input id="rv-note" placeholder="如：第8小节连弓改范围" />
              </div>
            </div>
            <div class="field">
              <label>弓法修订</label>
              <div id="bow-rows"></div>
              <button class="btn ghost" type="button" id="add-bow" style="margin-top:8px;padding:6px 12px;font-size:12.5px">+ 添加弓法</button>
            </div>
            <div class="field">
              <label>小节锚点</label>
              <div id="anchor-rows"></div>
              <button class="btn ghost" type="button" id="add-anchor" style="margin-top:8px;padding:6px 12px;font-size:12.5px">+ 添加锚点</button>
            </div>
            <div class="form-actions">
              <button class="btn primary" type="submit">摄入修订并切换当前版</button>
            </div>
          </form>
        </section>
      </div>

      <div>
        <section class="panel">
          <h2>许可锁与副本额</h2>
          <div style="overflow-x:auto">
            <table class="status-table">
              <thead><tr><th>曲目 / 声部</th><th>版权演出许可</th><th>副本</th><th>当前修订</th></tr></thead>
              <tbody id="license-tbody"></tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <h2>历史领谱单（定格可溯）<span class="tag" id="order-count">0 单</span></h2>
          <div style="overflow-x:auto;max-height:340px;overflow-y:auto">
            <table class="order-table">
              <thead><tr><th>单号</th><th>声部</th><th>版本</th><th>领谱人</th><th>指纹</th></tr></thead>
              <tbody id="order-tbody"></tbody>
            </table>
            <div class="empty" id="order-empty">尚无领谱单 —— 左侧签领或运行验收情景</div>
          </div>
          <div class="order-detail" id="order-detail" style="margin-top:14px"></div>
        </section>

        <section class="panel">
          <h2>连续验收情景结果</h2>
          <div id="scenario-report"><div class="empty">点击“运行四项验收情景”，自动跑通：修订换版 · 旧消费滞后 · 版权失效 · 副本用尽，并校验历史单不动。</div></div>
        </section>
      </div>
    </div>
  `;

  const banner = document.getElementById('desk-banner');
  const showBanner = (kind, html) => {
    banner.className = `banner show ${kind}`;
    banner.innerHTML = html;
  };

  // ---------- 下拉联动 ----------
  const coPiece = document.getElementById('co-piece');
  const coPart = document.getElementById('co-part');
  const rvPiece = document.getElementById('rv-piece');
  const rvPart = document.getElementById('rv-part');
  const coRevision = document.getElementById('co-revision');

  function fillParts(select, pieceId) {
    const piece = findPiece(pieceId);
    select.innerHTML = piece.parts.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  }
  fillParts(coPart, coPiece.value);
  fillParts(rvPart, rvPiece.value);
  coPiece.addEventListener('change', () => { fillParts(coPart, coPiece.value); refreshRevisionOptions(); });
  rvPiece.addEventListener('change', () => fillParts(rvPart, rvPiece.value));
  coPart.addEventListener('change', refreshRevisionOptions);

  function refreshRevisionOptions() {
    const rev = desk.currentRevisionFor(coPiece.value, coPart.value);
    const all = desk.view().revisions.filter((r) => r.pieceId === coPiece.value && r.partId === coPart.value);
    coRevision.innerHTML = '<option value="">当前最新版</option>' +
      all.map((r) => `<option value="${r.id}" ${rev?.id === r.id ? 'selected' : ''}>v${r.version} · ${r.id}</option>`).join('');
  }

  // ---------- 弓法/锚点编辑行 ----------
  const bowRows = document.getElementById('bow-rows');
  const anchorRows = document.getElementById('anchor-rows');
  function bowRow(b = { measure: 8, kind: 'slur', from: 1, to: 6 }) {
    const div = document.createElement('div');
    div.className = 'field-row';
    div.style.marginBottom = '8px';
    div.innerHTML = `
      <input data-k="measure" type="number" min="1" value="${b.measure}" title="小节号" style="width:84px" />
      <select data-k="kind">${BOW_KINDS.map(([v, label]) => `<option value="${v}" ${b.kind === v ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <input data-k="from" type="number" min="0" value="${b.from ?? 0}" title="起始音符序号" style="width:96px" />
      <input data-k="to" type="number" min="0" value="${b.to ?? 5}" title="结束音符序号" style="width:96px" />
      <button type="button" class="btn ghost" data-del="bow" style="padding:6px 10px">删</button>`;
    bowRows.appendChild(div);
  }
  function anchorRow(a = { measure: 16, label: 'C' }) {
    const div = document.createElement('div');
    div.className = 'field-row';
    div.style.marginBottom = '8px';
    div.innerHTML = `
      <input data-k="measure" type="number" min="1" value="${a.measure}" title="小节号" style="width:120px" />
      <input data-k="label" maxlength="4" value="${a.label}" title="锚点/排练记号" style="width:120px" />
      <button type="button" class="btn ghost" data-del="anchor" style="padding:6px 10px">删</button>`;
    anchorRows.appendChild(div);
  }
  bowRow();
  anchorRow({ measure: 16, label: 'C' });
  document.getElementById('add-bow').addEventListener('click', () => bowRow());
  document.getElementById('add-anchor').addEventListener('click', () => anchorRow());
  bowRows.addEventListener('click', (e) => { if (e.target.dataset.del) e.target.closest('.field-row').remove(); });
  anchorRows.addEventListener('click', (e) => { if (e.target.dataset.del) e.target.closest('.field-row').remove(); });

  function readRows(container, kind) {
    return [...container.querySelectorAll('.field-row')].map((row) => {
      const get = (k) => row.querySelector(`[data-k="${k}"]`);
      if (kind === 'bow') {
        return {
          measure: Number(get('measure').value) || 0,
          kind: get('kind').value,
          from: Number(get('from').value) || 0,
          to: Number(get('to').value) || 0,
        };
      }
      return { measure: Number(get('measure').value) || 0, label: String(get('label').value || '').trim() };
    }).filter((r) => r.measure > 0 && (kind === 'bow' || r.label));
  }

  // ---------- 状态表 / 台账渲染 ----------
  const licenseTbody = document.getElementById('license-tbody');
  const orderTbody = document.getElementById('order-tbody');
  const orderEmpty = document.getElementById('order-empty');
  const orderCount = document.getElementById('order-count');
  const orderDetail = document.getElementById('order-detail');
  const now = () => Date.now();

  function renderStatus() {
    const view = desk.view();
    const rows = [];
    for (const lic of view.licenses) {
      const piece = findPiece(lic.pieceId);
      const part = piece?.parts.find((p) => p.id === lic.partId);
      const state = desk._licenseState(lic, now());
      const qKey = `${lic.pieceId}::${lic.partId}`;
      const q = desk.getQuota(lic.pieceId, lic.partId);
      const issued = desk.issuedCount(lic.pieceId, lic.partId);
      const rev = desk.currentRevisionFor(lic.pieceId, lic.partId);
      rows.push(`
        <tr>
          <td>${piece?.title ?? lic.pieceId}<br><span class="muted" style="font-size:11.5px">${part?.name ?? '曲目级'}</span></td>
          <td>${state.ok ? '<span class="pill ok">有效</span>' : `<span class="pill bad">${state.code}</span>`}<br><span class="muted mono" style="font-size:10.5px">${lic.id}</span></td>
          <td>${issued}/${q} <span class="muted">余 ${Math.max(0, q - issued)}</span></td>
          <td>${rev ? `<span class="pill info">v${rev.version}</span>` : '<span class="muted">—</span>'}</td>
        </tr>`);
    }
    licenseTbody.innerHTML = rows.join('');
  }

  function renderOrders(selectedId) {
    const orders = desk.orders;
    orderCount.textContent = `${orders.length} 单`;
    orderEmpty.style.display = orders.length ? 'none' : 'block';
    orderTbody.innerHTML = orders.map((o) => `
      <tr class="order-row ${o.id === selectedId ? 'selected' : ''}" data-id="${o.id}">
        <td class="mono">${o.id}</td>
        <td>${o.partName}</td>
        <td><span class="pill info">v${o.revisionVersion}</span></td>
        <td>${o.requester}</td>
        <td class="mono muted">${o.hash.slice(0, 8)}</td>
      </tr>`).join('');
    orderTbody.querySelectorAll('.order-row').forEach((tr) => {
      tr.addEventListener('click', () => showOrderDetail(tr.dataset.id));
    });
    if (selectedId) showOrderDetail(selectedId);
  }

  function showOrderDetail(id) {
    const o = desk.orders.find((x) => x.id === id);
    if (!o) { orderDetail.innerHTML = ''; return; }
    orderDetail.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <strong class="mono">${o.id} 定格快照</strong>
        <span class="pill ok">哈希链可溯 · ${o.hash}</span>
      </div>
      <pre>${JSON.stringify({
        id: o.id, createdAt: o.createdAt, piece: o.pieceTitle, part: o.partName,
        requester: o.requester, operator: o.operator, copyNo: o.copyNo,
        revision: { id: o.revisionId, version: o.revisionVersion, ...o.revisionSnapshot },
        license: o.licenseSnapshot, prevHash: o.prevHash, hash: o.hash,
      }, null, 2)}</pre>`;
    orderTbody.querySelectorAll('.order-row').forEach((tr) => tr.classList.toggle('selected', tr.dataset.id === id));
  }

  renderStatus();
  renderOrders();
  refreshRevisionOptions();

  // ---------- 签领提交 ----------
  document.getElementById('checkout-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const pieceId = coPiece.value;
    const partId = coPart.value;
    const piece = findPiece(pieceId);
    const part = piece?.parts.find((p) => p.id === partId);
    const expected = document.getElementById('co-expected').value;
    const idem = document.getElementById('co-idem').value.trim();
    const req = {
      pieceId, partId,
      pieceTitle: piece?.title ?? pieceId,
      partName: part?.name ?? partId,
      requester: document.getElementById('co-requester').value,
      operator: document.getElementById('co-operator').value,
    };
    if (coRevision.value) req.revisionId = coRevision.value;
    if (expected !== '') req.expectedRemaining = Number(expected);
    if (idem) req.idempotencyKey = idem;
    const res = desk.checkout(req);
    if (res.ok) {
      showBanner('ok', `✅ ${res.replay ? '幂等重放：返回原单' : '签领成功'} <strong class="mono">${res.order.id}</strong> · ${res.order.partName} · 修订 v${res.order.revisionVersion} · 副本 #${res.order.copyNo} · 指纹 ${res.order.hash.slice(0, 8)}`);
      renderStatus(); renderOrders(res.order.id);
    } else {
      showBanner('err', `⛔ 签领被拒 <span class="pill bad">${res.code}</span> ${res.message}`);
      renderStatus(); renderOrders();
    }
  });

  // ---------- 修订提交 ----------
  document.getElementById('rev-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const pieceId = rvPiece.value;
    const partId = rvPart.value;
    const version = Number(document.getElementById('rv-version').value) || 1;
    const note = document.getElementById('rv-note').value.trim();
    const bowings = readRows(bowRows, 'bow');
    const anchors = readRows(anchorRows, 'anchor');
    const id = `REV-${pieceId.toUpperCase()}-${partId.toUpperCase()}-R${version}-${Date.now().toString(36)}`;
    try {
      const rev = desk.ingestRevision({ id, pieceId, partId, version, note, bowings, anchors });
      showBanner('ok', `📝 修订已摄入并切换当前版：<strong class="mono">${rev.id}</strong>（v${version}，弓法 ${bowings.length} 条 / 锚点 ${anchors.length} 个）。同一声部下次签领即出新版，历史单不变。`);
      document.getElementById('rv-version').value = version + 1;
      renderStatus(); refreshRevisionOptions();
    } catch (err) {
      showBanner('err', '修订摄入失败：' + err.message);
    }
  });

  // ---------- 验收情景 ----------
  document.getElementById('btn-run-scenario').addEventListener('click', () => {
    const report = runAcceptanceScenario();
    const box = document.getElementById('scenario-report');
    box.innerHTML = `
      <div class="banner ${report.pass ? 'ok show' : 'err show'}">
        ${report.pass ? '✅ 四项验收情景全部通过' : '❌ 存在未通过检查'}：
        ${report.counts.passed}/${report.counts.checks} 项检查 · 出单 ${report.counts.orders} · 拒单 ${report.counts.rejected} · 台账链 ${report.ledger.ok ? '完整' : '断裂'}
      </div>
      ${report.checks.map((c) => `
        <div class="scenario-check ${c.pass ? 'pass' : 'fail'}">
          <span class="mark">${c.pass ? '✓' : '✕'}</span>
          <div><strong>${c.name}</strong><div class="detail">${c.detail}</div></div>
        </div>`).join('')}
      <details style="margin-top:12px">
        <summary class="muted" style="cursor:pointer;font-size:13px">查看情景台账订单（${report.orders.length}）</summary>
        <table class="order-table" style="margin-top:8px">
          <thead><tr><th>单号</th><th>声部</th><th>版本</th><th>领谱人</th><th>指纹</th></tr></thead>
          <tbody>${report.orders.map((o) => `<tr><td class="mono">${o.id}</td><td>${o.part}</td><td>${o.revision}</td><td>${o.requester}</td><td class="mono muted">${o.hash.slice(0, 8)}</td></tr>`).join('')}</tbody>
        </table>
      </details>
    `;
  });

  return () => {};
}
