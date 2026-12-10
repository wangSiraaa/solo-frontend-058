// 排练谱务签领台（纯领域逻辑，浏览器与 Node 共用，无 DOM 依赖）。
//
// 三条独立规则：
//   1) 修订换版：排练修订（弓法 bowings / 小节锚点 anchors）摄入后成为声部当前版；
//      同一声部随后签出的新领谱单绑定新版快照；历史订单与快照冻结不动。
//   2) 版权/演出许可锁：按“曲目+声部”精确许可，缺省回退曲目级许可；
//      失效（过期/撤销/未生效）即拒，且不消耗副本额。
//   3) 声部副本额：每个 (曲目,声部) 有独立副本配额，已签发订单占用名额；
//      额度耗尽即拒；其他许可有效且有余量的声部不受牵连，照旧出单。
//
// 另处理“旧消费滞后”：幂等键重放返回原单（不重复占额）；
// 可选 expectedRemaining 乐观校验，滞后客户端的旧配额视图会被拒绝（STALE_CONSUMPTION），
// 显式指定已过时 revisionId 的请求拒绝（REVISION_STALE），要求刷新分谱包。

export const DESK_CODES = Object.freeze({
  OK: 'OK',
  PIECE_REQUIRED: 'PIECE_REQUIRED',
  PART_REQUIRED: 'PART_REQUIRED',
  REQUESTER_REQUIRED: 'REQUESTER_REQUIRED',
  LICENSE_NOT_FOUND: 'LICENSE_NOT_FOUND',
  LICENSE_EXPIRED: 'LICENSE_EXPIRED',
  LICENSE_REVOKED: 'LICENSE_REVOKED',
  LICENSE_NOT_YET_VALID: 'LICENSE_NOT_YET_VALID',
  QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
  REVISION_NOT_FOUND: 'REVISION_NOT_FOUND',
  REVISION_STALE: 'REVISION_STALE',
  STALE_CONSUMPTION: 'STALE_CONSUMPTION',
  BAD_COPIES: 'BAD_COPIES',
});

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// 稳定规范化 JSON（键排序），用于快照指纹与台账链。
export function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJSON).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJSON(value[k])).join(',') + '}';
}

export function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const v of Object.values(obj)) {
    if (v !== null && typeof v === 'object') deepFreeze(v);
  }
  return obj;
}

const partKey = (pieceId, partId) => `${pieceId}::${partId}`;

export class Desk {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.licenses = new Map();   // licenseId -> license
    this.quota = new Map();      // piece::part -> number
    this.revisions = new Map();  // revisionId -> revision（冻结）
    this.currentRevision = new Map(); // piece::part -> revisionId
    this.orders = [];            // 仅追加、冻结的历史领谱单
    this.idempotency = new Map(); // key -> orderId
  }

  // ---------- 基础数据维护 ----------

  addLicense(license) {
    if (!license?.id || !license.pieceId) throw new Error('license 需要 id 与 pieceId');
    const record = deepFreeze({
      id: license.id,
      pieceId: license.pieceId,
      partId: license.partId ?? null, // null/缺省 = 曲目级许可
      scope: license.scope ?? 'rehearsal',
      licensor: license.licensor ?? '本机版权事务',
      validFrom: license.validFrom ?? null, // ISO 字符串或 epoch ms
      validUntil: license.validUntil ?? null,
      status: license.status ?? 'active', // active | revoked
      note: license.note ?? '',
    });
    this.licenses.set(record.id, record);
    return record;
  }

  setQuota(pieceId, partId, copies) {
    const n = Number(copies);
    if (!Number.isInteger(n) || n < 0) throw new Error('副本额必须是非负整数');
    this.quota.set(partKey(pieceId, partId), n);
    return n;
  }

  getQuota(pieceId, partId) {
    return this.quota.get(partKey(pieceId, partId)) ?? 0;
  }

  // 摄入排练修订：弓法数组 [{measure, kind, from?, to?}]、小节锚点 [{measure, label}]
  ingestRevision(rev) {
    if (!rev?.id || !rev.pieceId || !rev.partId) throw new Error('revision 需要 id/pieceId/partId');
    const record = deepFreeze({
      id: rev.id,
      pieceId: rev.pieceId,
      partId: rev.partId,
      version: Number(rev.version ?? 1),
      parentId: rev.parentId ?? null,
      createdAt: rev.createdAt ?? new Date(this.now()).toISOString(),
      note: rev.note ?? '',
      bowings: (rev.bowings ?? []).map((b) => ({ ...b })),
      anchors: (rev.anchors ?? []).map((a) => ({ ...a })),
    });
    this.revisions.set(record.id, record);
    this.currentRevision.set(partKey(record.pieceId, record.partId), record.id);
    return record;
  }

  currentRevisionFor(pieceId, partId) {
    const id = this.currentRevision.get(partKey(pieceId, partId));
    return id ? this.revisions.get(id) ?? null : null;
  }

  licenseFor(pieceId, partId) {
    // 声部精确许可优先；否则回退曲目级许可
    for (const lic of this.licenses.values()) {
      if (lic.pieceId === pieceId && lic.partId === partId) return lic;
    }
    for (const lic of this.licenses.values()) {
      if (lic.pieceId === pieceId && (lic.partId === null || lic.partId === undefined)) return lic;
    }
    return null;
  }

  _licenseState(lic, atMs) {
    if (!lic) return { ok: false, code: DESK_CODES.LICENSE_NOT_FOUND, message: '未配置版权/演出许可' };
    if (lic.status === 'revoked') return { ok: false, code: DESK_CODES.LICENSE_REVOKED, message: `许可 ${lic.id} 已被撤销` };
    if (lic.validFrom) {
      const from = typeof lic.validFrom === 'number' ? lic.validFrom : Date.parse(lic.validFrom);
      if (Number.isFinite(from) && atMs < from) return { ok: false, code: DESK_CODES.LICENSE_NOT_YET_VALID, message: `许可 ${lic.id} 尚未生效` };
    }
    if (lic.validUntil) {
      const until = typeof lic.validUntil === 'number' ? lic.validUntil : Date.parse(lic.validUntil);
      if (Number.isFinite(until) && atMs > until) return { ok: false, code: DESK_CODES.LICENSE_EXPIRED, message: `许可 ${lic.id} 已于 ${lic.validUntil} 失效` };
    }
    return { ok: true };
  }

  issuedCount(pieceId, partId) {
    return this.orders.filter((o) => o.pieceId === pieceId && o.partId === partId && o.status === 'issued').length;
  }

  remainingCopies(pieceId, partId) {
    return Math.max(0, this.getQuota(pieceId, partId) - this.issuedCount(pieceId, partId));
  }

  // ---------- 签领 ----------

  checkout(req = {}) {
    const atMs = this.now();
    const fail = (code, message, extra = {}) => ({ ok: false, code, message, at: new Date(atMs).toISOString(), ...extra });

    if (!req.pieceId) return fail(DESK_CODES.PIECE_REQUIRED, '缺少曲目 ID');
    if (!req.partId) return fail(DESK_CODES.PART_REQUIRED, '缺少声部 ID');
    if (!req.requester || !String(req.requester).trim()) return fail(DESK_CODES.REQUESTER_REQUIRED, '缺少领谱人');
    const copies = req.copies ?? 1;
    if (!Number.isInteger(copies) || copies < 1) return fail(DESK_CODES.BAD_COPIES, '副本数必须是正整数');

    // 幂等：滞后/重试的旧消费请求携带同一幂等键时，原样返回历史单，绝不重复占额
    if (req.idempotencyKey && this.idempotency.has(req.idempotencyKey)) {
      const existingId = this.idempotency.get(req.idempotencyKey);
      const order = this.orders.find((o) => o.id === existingId);
      if (order) return { ok: true, order, replay: true };
    }

    // 1) 版权演出许可锁（独立检查；失效即拒，不触碰额度）
    const license = this.licenseFor(req.pieceId, req.partId);
    const licState = this._licenseState(license, atMs);
    if (!licState.ok) {
      return fail(licState.code, licState.message, {
        pieceId: req.pieceId, partId: req.partId, licenseId: license?.id ?? null,
      });
    }

    // 2) 修订版本解析：默认签当前版；显式旧版视为滞后客户端
    let revision;
    if (req.revisionId) {
      revision = this.revisions.get(req.revisionId);
      if (!revision) return fail(DESK_CODES.REVISION_NOT_FOUND, `修订 ${req.revisionId} 不存在`);
      const currentId = this.currentRevision.get(partKey(req.pieceId, req.partId));
      if (revision.id !== currentId) {
        const current = this.revisions.get(currentId) ?? null;
        return fail(DESK_CODES.REVISION_STALE,
          `该声部已发布新版修订 v${current?.version ?? '?'}（${currentId}），旧版 ${revision.id} 不再签出，请刷新分谱包`,
          { currentRevisionId: currentId, currentVersion: current?.version ?? null, requestedRevisionId: revision.id });
      }
    } else {
      revision = this.currentRevisionFor(req.pieceId, req.partId);
    }
    if (!revision) {
      return fail(DESK_CODES.REVISION_NOT_FOUND, '该声部尚无修订版本记录');
    }

    // 3) 旧消费滞后的乐观配额视图校验
    const remainingBefore = this.remainingCopies(req.pieceId, req.partId);
    if (Number.isInteger(req.expectedRemaining) && req.expectedRemaining !== remainingBefore) {
      return fail(DESK_CODES.STALE_CONSUMPTION,
        `客户端配额视图滞后：认为剩余 ${req.expectedRemaining} 份，台账实际剩余 ${remainingBefore} 份`,
        { expectedRemaining: req.expectedRemaining, actualRemaining: remainingBefore });
    }

    // 4) 声部副本额
    const quota = this.getQuota(req.pieceId, req.partId);
    if (remainingBefore < copies) {
      return fail(DESK_CODES.QUOTA_EXHAUSTED,
        `声部副本额耗尽：配额 ${quota}，已签 ${this.issuedCount(req.pieceId, req.partId)}，剩余 ${remainingBefore}，申请 ${copies}`,
        { quota, issued: this.issuedCount(req.pieceId, req.partId), remaining: remainingBefore, requested: copies });
    }

    // 5) 出单：快照定格修订与许可，哈希链可溯
    const seq = this.orders.length + 1;
    const copyNo = this.issuedCount(req.pieceId, req.partId) + 1;
    const prevHash = this.orders.at(-1)?.hash ?? 'GENESIS';
    const orderBase = {
      id: `ORD-${String(seq).padStart(4, '0')}`,
      seq,
      status: 'issued',
      createdAt: new Date(atMs).toISOString(),
      pieceId: req.pieceId,
      pieceTitle: req.pieceTitle ?? req.pieceId,
      partId: req.partId,
      partName: req.partName ?? req.partId,
      requester: String(req.requester).trim(),
      operator: req.operator ?? '谱务签领台',
      copies,
      copyNo,
      revisionId: revision.id,
      revisionVersion: revision.version,
      revisionSnapshot: {
        id: revision.id,
        version: revision.version,
        parentId: revision.parentId,
        createdAt: revision.createdAt,
        note: revision.note,
        bowings: revision.bowings.map((b) => ({ ...b })),
        anchors: revision.anchors.map((a) => ({ ...a })),
      },
      licenseId: license.id,
      licenseSnapshot: {
        id: license.id,
        pieceId: license.pieceId,
        partId: license.partId,
        scope: license.scope,
        licensor: license.licensor,
        validFrom: license.validFrom,
        validUntil: license.validUntil,
        status: license.status,
      },
      idempotencyKey: req.idempotencyKey ?? null,
      prevHash,
    };
    const hash = fnv1aHex(canonicalJSON(orderBase));
    const order = deepFreeze({ ...orderBase, hash });
    this.orders.push(order);
    if (req.idempotencyKey) this.idempotency.set(req.idempotencyKey, order.id);
    return { ok: true, order };
  }

  // 批量签领：各声部独立判定，单条被拒不影响其他许可有效且有余量的声部出单。
  checkoutBatch(requests) {
    return requests.map((req) => this.checkout(req));
  }

  // 台账完整性校验：重算每条订单哈希与前后链，并确认历史单未被篡改。
  verifyLedger() {
    const errors = [];
    let prev = 'GENESIS';
    for (const o of this.orders) {
      if (o.prevHash !== prev) errors.push(`${o.id}: 哈希链断裂（prevHash=${o.prevHash}，期望 ${prev}）`);
      const { hash, ...rest } = o;
      const expect = fnv1aHex(canonicalJSON(rest));
      if (hash !== expect) errors.push(`${o.id}: 快照指纹不匹配（${hash} != ${expect}）`);
      prev = o.hash;
    }
    return { ok: errors.length === 0, count: this.orders.length, errors };
  }

  // 供 UI / 测试导出只读视图
  view() {
    return {
      orders: this.orders.map((o) => ({ ...o, revisionSnapshot: { ...o.revisionSnapshot, bowings: [...o.revisionSnapshot.bowings], anchors: [...o.revisionSnapshot.anchors] }, licenseSnapshot: { ...o.licenseSnapshot } })),
      licenses: [...this.licenses.values()].map((l) => ({ ...l })),
      quota: [...this.quota.entries()].map(([k, v]) => ({ key: k, copies: v })),
      revisions: [...this.revisions.values()].map((r) => ({ ...r, bowings: [...r.bowings], anchors: [...r.anchors] })),
    };
  }
}
