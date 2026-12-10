import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Desk, canonicalJSON } from '../src/desk/desk.js';
import { createDesk, SCENARIO_NOW_MS } from '../src/desk/seed.js';
import { runAcceptanceScenario } from '../src/desk/scenario.js';

const NOW = SCENARIO_NOW_MS;
const req = (over = {}) => ({
  pieceId: 'dawn', pieceTitle: '晨曦交响组曲',
  partId: 'violin2', partName: '第二小提琴',
  requester: '测试乐手', operator: '测试谱务', ...over,
});

function freshDesk() {
  return createDesk({ now: () => NOW });
}

test('验收情景全部检查通过（修订换版/滞后/版权/副本/台账）', () => {
  const report = runAcceptanceScenario({ nowMs: NOW });
  assert.equal(report.pass, true, report.checks.filter((c) => !c.pass).map((c) => c.name + ': ' + c.detail).join('\n'));
  assert.equal(report.counts.orders, 6);
  assert.ok(report.counts.rejected >= 4);
  assert.equal(report.ledger.ok, true);
});

test('版权许可失效：拒单且不消耗副本额', () => {
  const desk = freshDesk();
  const res = desk.checkout(req({ partId: 'violin1', partName: '第一小提琴', requester: '王一鸣' }));
  assert.equal(res.ok, false);
  assert.equal(res.code, 'LICENSE_EXPIRED');
  assert.equal(desk.issuedCount('dawn', 'violin1'), 0);
  assert.equal(desk.remainingCopies('dawn', 'violin1'), 3);
  assert.equal(desk.orders.length, 0);
});

test('许可有效且副本够用的声部在同一批请求中照旧出单（失败隔离）', () => {
  const desk = freshDesk();
  const [bad, good] = desk.checkoutBatch([
    req({ partId: 'violin1', partName: '第一小提琴', requester: '甲' }),
    req({ partId: 'flute', partName: '长笛', requester: '乙' }),
  ]);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'LICENSE_EXPIRED');
  assert.equal(good.ok, true);
  assert.equal(good.order.id, 'ORD-0001');
  assert.equal(good.order.licenseId, 'LIC-DAWN-FLT');
});

test('副本额耗尽即拒', () => {
  const desk = freshDesk();
  const first = desk.checkout(req({ partId: 'cello', partName: '大提琴', requester: '甲' }));
  assert.equal(first.ok, true);
  assert.equal(first.order.copyNo, 1);
  const second = desk.checkout(req({ partId: 'cello', partName: '大提琴', requester: '乙' }));
  assert.equal(second.ok, false);
  assert.equal(second.code, 'QUOTA_EXHAUSTED');
  assert.equal(second.remaining, 0);
  // 其他声部不受影响
  const flute = desk.checkout(req({ partId: 'flute', partName: '长笛', requester: '丙' }));
  assert.equal(flute.ok, true);
});

test('同一声部修订换版：新单绑新版快照，旧单定格不变', () => {
  const desk = freshDesk();
  const o1 = desk.checkout(req({ idempotencyKey: 'k1' }));
  assert.equal(o1.order.revisionVersion, 1);
  const oldBow = o1.order.revisionSnapshot.bowings.find((b) => b.measure === 8);
  assert.equal(oldBow.from, 1);

  desk.ingestRevision({
    id: 'R2', pieceId: 'dawn', partId: 'violin2', version: 2,
    bowings: [{ measure: 8, kind: 'slur', from: 9, to: 10 }],
    anchors: [{ measure: 99, label: 'Z' }],
  });
  const o2 = desk.checkout(req({ idempotencyKey: 'k2' }));
  assert.equal(o2.order.revisionVersion, 2);
  assert.equal(o2.order.revisionSnapshot.bowings[0].from, 9);
  assert.ok(o2.order.revisionSnapshot.anchors.some((a) => a.label === 'Z'));

  // 旧单仍是 v1 数据且深度冻结
  assert.equal(o1.order.revisionVersion, 1);
  assert.equal(o1.order.revisionSnapshot.bowings.find((b) => b.measure === 8).from, 1);
  assert.ok(Object.isFrozen(o1.order));
  assert.throws(() => { 'use strict'; o1.order.revisionVersion = 99; }, TypeError);
  assert.equal(desk.verifyLedger().ok, true);
});

test('旧消费滞后：旧 revisionId 拒绝；旧配额视图拒绝；幂等重放不重复占额', () => {
  const desk = freshDesk();
  desk.checkout(req({ idempotencyKey: 'K-O2' })); // ORD-0001，vln2 已签 1，剩 4
  // 摄入 v2
  desk.ingestRevision({ id: 'R2', pieceId: 'dawn', partId: 'violin2', version: 2, bowings: [], anchors: [] });
  desk.checkout(req({ idempotencyKey: 'K-O2-now' })); // ORD-0002，剩 3

  const staleRev = desk.checkout(req({ revisionId: 'REV-DAWN-VLN2-R1' }));
  assert.equal(staleRev.ok, false);
  assert.equal(staleRev.code, 'REVISION_STALE');
  assert.equal(staleRev.currentVersion, 2);

  const staleQuota = desk.checkout(req({ expectedRemaining: 4 }));
  assert.equal(staleQuota.ok, false);
  assert.equal(staleQuota.code, 'STALE_CONSUMPTION');
  assert.equal(staleQuota.actualRemaining, 3);

  const replay = desk.checkout(req({ idempotencyKey: 'K-O2-now' }));
  assert.equal(replay.replay, true);
  assert.equal(replay.order.id, 'ORD-0002');
  assert.equal(desk.orders.length, 2);
  assert.equal(desk.issuedCount('dawn', 'violin2'), 2);

  const refreshed = desk.checkout(req({ expectedRemaining: 3, idempotencyKey: 'K-O3' }));
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.order.id, 'ORD-0003');
});

test('许可撤销/未生效/缺失均拒绝', () => {
  const desk = new Desk({ now: () => 1000 });
  desk.addLicense({ id: 'L1', pieceId: 'p', partId: 'a', status: 'revoked' });
  desk.setQuota('p', 'a', 5);
  assert.equal(desk.checkout({ pieceId: 'p', partId: 'a', requester: 'x' }).code, 'LICENSE_REVOKED');

  const desk2 = new Desk({ now: () => 2000000000000 });
  desk2.addLicense({ id: 'L2', pieceId: 'p', partId: 'b', validFrom: '2099-01-01T00:00:00Z' });
  desk2.setQuota('p', 'b', 1);
  assert.equal(desk2.checkout({ pieceId: 'p', partId: 'b', requester: 'x' }).code, 'LICENSE_NOT_YET_VALID');

  const desk3 = new Desk({ now: () => 1 });
  desk3.setQuota('p', 'c', 1);
  assert.equal(desk3.checkout({ pieceId: 'p', partId: 'c', requester: 'x' }).code, 'LICENSE_NOT_FOUND');
});

test('台账哈希链可检测篡改', () => {
  const desk = freshDesk();
  desk.checkout(req({ idempotencyKey: 'k1' }));
  desk.checkout(req({ partId: 'flute', partName: '长笛', requester: '乙', idempotencyKey: 'k2' }));
  assert.equal(desk.verifyLedger().ok, true);
  // 白盒注入一张被篡改的订单（绕过 checkout 的冻结/哈希）
  desk.orders.push({ ...desk.orders[0], id: 'ORD-FAKE', hash: 'deadbeef', prevHash: 'GENESIS' });
  const v = desk.verifyLedger();
  assert.equal(v.ok, false);
  assert.ok(v.errors.length >= 1);
});

test('canonicalJSON 键序稳定', () => {
  assert.equal(canonicalJSON({ a: 1, b: { y: 2, x: 3 } }), canonicalJSON({ b: { x: 3, y: 2 }, a: 1 }));
});
