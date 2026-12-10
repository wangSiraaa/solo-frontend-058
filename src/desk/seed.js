// 谱务台演示/UI 共用的种子台账：曲目与声部来自 catalog，
// 许可、副本额、v1 修订与验收脚本 `runAcceptanceScenario` 对应同一套数据。
import { Desk } from './desk.js';
import { PIECES } from '../music/catalog.js';

export const SCENARIO_NOW_MS = Date.parse('2026-12-10T19:30:00+08:00'); // 排练验收固定时钟

const DAWN = PIECES.find((p) => p.id === 'dawn');
export const DAWN_TITLE = DAWN.title;

export function createDesk({ now = () => Date.now() } = {}) {
  const desk = new Desk({ now });

  // 版权 / 演出许可锁（按曲目+声部独立授权；vl n1 的许可在验收时钟下已失效）
  desk.addLicense({
    id: 'LIC-DAWN-VLN1', pieceId: 'dawn', partId: 'violin1',
    scope: '排练+演出', licensor: '晨曦作品版权事务处',
    validFrom: '2026-01-01T00:00:00+08:00', validUntil: '2026-09-01T00:00:00+08:00',
    note: '第一小提琴分谱演出授权，秋季到期未续',
  });
  desk.addLicense({
    id: 'LIC-DAWN-VLN2', pieceId: 'dawn', partId: 'violin2',
    scope: '排练+演出', licensor: '晨曦作品版权事务处',
    validFrom: '2026-01-01T00:00:00+08:00', validUntil: '2027-12-31T23:59:59+08:00',
  });
  desk.addLicense({
    id: 'LIC-DAWN-FLT', pieceId: 'dawn', partId: 'flute',
    scope: '排练+演出', licensor: '晨曦作品版权事务处',
    validFrom: '2026-01-01T00:00:00+08:00', validUntil: '2027-06-30T23:59:59+08:00',
  });
  desk.addLicense({
    id: 'LIC-DAWN-CEL', pieceId: 'dawn', partId: 'cello',
    scope: '排练', licensor: '晨曦作品版权事务处',
    validFrom: '2026-01-01T00:00:00+08:00', validUntil: '2027-12-31T23:59:59+08:00',
  });

  // 声部副本额（可签出的纸质/电子副本数）
  desk.setQuota('dawn', 'violin1', 3);
  desk.setQuota('dawn', 'violin2', 5);
  desk.setQuota('dawn', 'flute', 4);
  desk.setQuota('dawn', 'cello', 1);

  // 各声部 v1 修订（弓法 + 小节锚点）
  desk.ingestRevision({
    id: 'REV-DAWN-VLN2-R1', pieceId: 'dawn', partId: 'violin2', version: 1,
    createdAt: '2026-11-20T10:00:00+08:00',
    note: '首排弓法与小节锚点初稿',
    bowings: [
      { measure: 8, kind: 'slur', from: 1, to: 6 },
      { measure: 12, kind: 'down' },
    ],
    anchors: [
      { measure: 4, label: 'A' },
      { measure: 12, label: 'B' },
    ],
  });
  desk.ingestRevision({
    id: 'REV-DAWN-FLT-R1', pieceId: 'dawn', partId: 'flute', version: 1,
    createdAt: '2026-11-20T10:05:00+08:00',
    note: '长笛首排奏法',
    bowings: [{ measure: 6, kind: 'slur', from: 0, to: 5 }],
    anchors: [{ measure: 8, label: 'A' }],
  });
  desk.ingestRevision({
    id: 'REV-DAWN-CEL-R1', pieceId: 'dawn', partId: 'cello', version: 1,
    createdAt: '2026-11-20T10:10:00+08:00',
    bowings: [{ measure: 10, kind: 'down' }],
    anchors: [{ measure: 16, label: 'A' }],
  });
  desk.ingestRevision({
    id: 'REV-DAWN-VLN1-R1', pieceId: 'dawn', partId: 'violin1', version: 1,
    createdAt: '2026-11-20T10:15:00+08:00',
    bowings: [{ measure: 8, kind: 'down' }],
    anchors: [{ measure: 12, label: 'A' }],
  });

  return desk;
}
