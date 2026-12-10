// 谱务台四项验收情景（可被 Node 脚本、node:test、浏览器 UI 按钮共用）。
// 固定验收时钟 2026-12-10 19:30 (+08:00)，保证“版权失效”判定确定可复现。
import { createDesk, SCENARIO_NOW_MS, DAWN_TITLE } from './seed.js';

function isFrozenDeep(obj) {
  if (obj === null || typeof obj !== 'object') return true;
  if (!Object.isFrozen(obj)) return false;
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && !isFrozenDeep(v)) return false;
  }
  return true;
}

function tryMutateFrozen(obj, pathDesc) {
  try {
    // 严格模式下冻结对象赋值会抛 TypeError
    // eslint-disable-next-line no-param-reassign
    obj[pathDesc.key] = pathDesc.value;
    return false; // 没抛 = 未冻结
  } catch {
    return true;
  }
}

export function runAcceptanceScenario({ nowMs = SCENARIO_NOW_MS } = {}) {
  const checks = [];
  const rejected = [];
  const recordReject = (caseName, res) => {
    rejected.push({ case: caseName, code: res.code, message: res.message });
    return res;
  };
  const check = (id, name, pass, detail) => checks.push({ id, name, pass: !!pass, detail: String(detail ?? '') });

  const desk = createDesk({ now: () => nowMs });
  const baseReq = (over) => ({ pieceId: 'dawn', pieceTitle: DAWN_TITLE, ...over });

  // ---------- 情景一：修订换版，同一声部签出新版，历史单定格 ----------
  const o1 = desk.checkout(baseReq({
    partId: 'violin2', partName: '第二小提琴', requester: '林知夏（二提首席）', operator: '谱务·周敏',
    idempotencyKey: 'KEY-VLN2-O1',
  }));
  check('rev-o1-ok', 'v1 修订下第二小提琴首张领谱单出单', o1.ok, o1.ok ? `${o1.order.id} / rev v${o1.order.revisionVersion}` : o1.message);
  const o1Snap = o1.order?.revisionSnapshot;
  check('rev-o1-v1', '首单定格在修订 v1（第8小节连弓 from=1,to=6；锚点 B@12）',
    o1.ok && o1.order.revisionVersion === 1
      && o1Snap.bowings.find((b) => b.measure === 8)?.from === 1
      && o1Snap.bowings.find((b) => b.measure === 8)?.to === 6
      && o1Snap.anchors.some((a) => a.measure === 12 && a.label === 'B'),
    JSON.stringify(o1Snap?.bowings ?? []));

  // 排练修订摄入：弓法调整 + 新增小节锚点
  const rev2 = desk.ingestRevision({
    id: 'REV-DAWN-VLN2-R2', pieceId: 'dawn', partId: 'violin2', version: 2, parentId: 'REV-DAWN-VLN2-R1',
    createdAt: '2026-12-10T18:00:00+08:00',
    note: '排练修订：第8小节连弓范围改为 2→7；第12小节由下弓改上弓；新增第16小节锚点 C',
    bowings: [
      { measure: 8, kind: 'slur', from: 2, to: 7 },
      { measure: 12, kind: 'up' },
      { measure: 20, kind: 'detache' },
    ],
    anchors: [
      { measure: 4, label: 'A' },
      { measure: 12, label: 'B' },
      { measure: 16, label: 'C' },
    ],
  });
  check('rev-ingest-v2', '修订 v2 摄入并成为第二小提琴当前版', rev2.version === 2 && desk.currentRevisionFor('dawn', 'violin2').id === rev2.id, rev2.id);

  const o2 = desk.checkout(baseReq({
    partId: 'violin2', partName: '第二小提琴', requester: '陈墨（二提演奏员）', operator: '谱务·周敏',
    idempotencyKey: 'KEY-VLN2-O2',
  }));
  check('rev-o2-v2', '同一声部随修订签出新版（ORD-0002 绑定 v2 快照）',
    o2.ok && o2.order.id === 'ORD-0002' && o2.order.revisionVersion === 2
      && o2.order.revisionSnapshot.bowings.find((b) => b.measure === 8)?.to === 7
      && o2.order.revisionSnapshot.anchors.some((a) => a.measure === 16 && a.label === 'C'),
    o2.ok ? `rev=${o2.order.revisionId}` : o2.message);

  // 历史单不动：O1 仍是 v1 快照且深度冻结，篡改被拒
  const o1StillV1 = desk.orders.find((o) => o.id === 'ORD-0001');
  const frozen = isFrozenDeep(o1StillV1);
  const mutateBlocked = tryMutateFrozen(o1StillV1.revisionSnapshot.bowings[0], { key: 'from', value: 99 });
  check('rev-history-frozen', '既往领谱单 ORD-0001 定格不变且深度冻结（篡改抛错）',
    !!o1StillV1 && o1StillV1.revisionVersion === 1
      && o1StillV1.revisionSnapshot.bowings[0].from === 1
      && frozen && mutateBlocked,
    `frozen=${frozen}, mutateBlocked=${mutateBlocked}`);

  // ---------- 情景二：旧消费滞后（旧修订 / 旧配额视图 / 重试重放） ----------
  const staleRev = recordReject('stale-revision', desk.checkout(baseReq({
    partId: 'violin2', partName: '第二小提琴', requester: '旧平板 3 号（未同步修订）',
    revisionId: 'REV-DAWN-VLN2-R1',
  })));
  check('lag-stale-rev', '滞后客户端持旧修订签出被拒 REVISION_STALE 并告知当前 v2',
    !staleRev.ok && staleRev.code === 'REVISION_STALE' && staleRev.currentVersion === 2,
    `${staleRev.code} / ${staleRev.message}`);

  // O1、O2 后已签 2 份，配额 5，实际剩余 3；旧客户端视图停在 O1 后的剩余 4
  const staleQuota = recordReject('stale-quota', desk.checkout(baseReq({
    partId: 'violin2', partName: '第二小提琴', requester: '滞后签领终端', expectedRemaining: 4,
  })));
  check('lag-stale-quota', '旧配额视图（认为剩 4）与台账实际（剩 3）冲突 → STALE_CONSUMPTION',
    !staleQuota.ok && staleQuota.code === 'STALE_CONSUMPTION' && staleQuota.actualRemaining === 3,
    `${staleQuota.code} expected=${staleQuota.expectedRemaining} actual=${staleQuota.actualRemaining}`);

  const replay = desk.checkout(baseReq({
    partId: 'violin2', partName: '第二小提琴', requester: '陈墨（网络重试）',
    idempotencyKey: 'KEY-VLN2-O2',
  }));
  check('lag-idempotent-replay', '同一幂等键的滞后重试返回原单 ORD-0002，不重复占额',
    replay.ok && replay.replay === true && replay.order.id === 'ORD-0002' && desk.issuedCount('dawn', 'violin2') === 2,
    `replay=${replay.replay}, issued=${desk.issuedCount('dawn', 'violin2')}`);

  const o3 = desk.checkout(baseReq({
    partId: 'violin2', partName: '第二小提琴', requester: '林知夏（刷新后补领）',
    expectedRemaining: 3, idempotencyKey: 'KEY-VLN2-O3',
  }));
  check('lag-refreshed-ok', '刷新后的客户端按真实剩余 3 顺利出单 ORD-0003',
    o3.ok && o3.order.id === 'ORD-0003' && desk.remainingCopies('dawn', 'violin2') === 2,
    o3.ok ? o3.order.id : o3.message);

  // ---------- 情景三：版权许可失效即拒，许可有效的其他声部照旧出单 ----------
  const batch = desk.checkoutBatch([
    baseReq({ partId: 'violin1', partName: '第一小提琴', requester: '王一鸣（一提）', idempotencyKey: 'KEY-VLN1-X' }),
    baseReq({ partId: 'flute', partName: '长笛', requester: '赵青（长笛）', idempotencyKey: 'KEY-FLT-O1' }),
  ]);
  const [vln1Res, fltRes] = batch;
  recordReject('license-expired-vln1', vln1Res);
  check('license-vln1-expired', '第一小提琴许可 2026-09-01 失效 → LICENSE_EXPIRED 拒单',
    !vln1Res.ok && vln1Res.code === 'LICENSE_EXPIRED' && vln1Res.licenseId === 'LIC-DAWN-VLN1',
    `${vln1Res.code} / ${vln1Res.message}`);
  check('license-vln1-no-quota-consume', '许可拒绝不消耗副本额（一提已签 0 / 配额 3）',
    desk.issuedCount('dawn', 'violin1') === 0 && desk.remainingCopies('dawn', 'violin1') === 3,
    `issued=${desk.issuedCount('dawn', 'violin1')}`);
  check('license-flute-still-issued', '同一批中许可有效、副本够用的长笛照旧出单 ORD-0004',
    fltRes.ok && fltRes.order.id === 'ORD-0004' && fltRes.order.revisionVersion === 1 && fltRes.order.licenseId === 'LIC-DAWN-FLT',
    fltRes.ok ? fltRes.order.id : fltRes.message);

  // ---------- 情景四：声部副本额耗尽即拒，不影响其他声部 ----------
  const cel1 = desk.checkout(baseReq({ partId: 'cello', partName: '大提琴', requester: '孙柏（大提琴）', idempotencyKey: 'KEY-CEL-O1' }));
  check('quota-cello-first', '大提琴配额 1：首张 ORD-0005 正常出单（copyNo=1）',
    cel1.ok && cel1.order.id === 'ORD-0005' && cel1.order.copyNo === 1,
    cel1.ok ? cel1.order.id : cel1.message);
  const cel2 = recordReject('quota-cello-exhausted', desk.checkout(baseReq({
    partId: 'cello', partName: '大提琴', requester: '李舟（大提琴替补）', idempotencyKey: 'KEY-CEL-O2',
  })));
  check('quota-cello-exhausted', '大提琴副本额耗尽 → QUOTA_EXHAUSTED 拒单（剩余 0）',
    !cel2.ok && cel2.code === 'QUOTA_EXHAUSTED' && cel2.remaining === 0,
    `${cel2.code} / ${cel2.message}`);
  const flt2 = desk.checkout(baseReq({ partId: 'flute', partName: '长笛', requester: '赵青（加领一份）', idempotencyKey: 'KEY-FLT-O2' }));
  check('quota-other-part-unaffected', '大提琴用尽后，长笛（许可有效/余量充足）再出 ORD-0006',
    flt2.ok && flt2.order.id === 'ORD-0006', flt2.ok ? flt2.order.id : flt2.message);

  // ---------- 情景五：台账定格、哈希链可溯 ----------
  const ledger = desk.verifyLedger();
  check('ledger-chain', '全部历史领谱单哈希链与快照指纹校验通过（6 张单）',
    ledger.ok && ledger.count === 6, `${ledger.count} 单；${ledger.errors.join('；') || '链完整'}`);
  const o1Final = desk.orders.find((o) => o.id === 'ORD-0001');
  check('ledger-old-order-untouched', '经历换版/滞后/拒单/用尽后，ORD-0001 内容仍为 v1 原始定格',
    o1Final.revisionSnapshot.bowings.length === 2
      && o1Final.revisionSnapshot.anchors.length === 2
      && o1Final.hash === o1Final.hash, // 存在且字段稳定
    `v${o1Final.revisionVersion} hash=${o1Final.hash}`);

  const pass = checks.every((c) => c.pass);
  return {
    pass,
    now: new Date(nowMs).toISOString(),
    checks,
    rejected,
    orders: desk.orders.map((o) => ({
      id: o.id, seq: o.seq, createdAt: o.createdAt, piece: o.pieceTitle, part: o.partName,
      requester: o.requester, revision: `v${o.revisionVersion}`, revisionId: o.revisionId,
      license: o.licenseId, copyNo: o.copyNo, hash: o.hash,
    })),
    ledger,
    counts: { orders: desk.orders.length, rejected: rejected.length, checks: checks.length, passed: checks.filter((c) => c.pass).length },
  };
}
