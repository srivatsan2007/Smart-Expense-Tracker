'use strict';
// In-memory Firestore stand-in with the pieces the UPI code uses:
// collections, auto ids, get/set/update/delete, chained where('==') queries, batch, and
// runTransaction with VERSIONED reads + optimistic-concurrency retry (like the real server),
// so concurrent-save races can be reproduced.

const clone = (v) => JSON.parse(JSON.stringify(v));

function createFakeFirestore(seed = {}) {
  const store = {};
  const versions = {};
  let auto = 0;
  Object.keys(seed).forEach((c) => { store[c] = clone(seed[c]); });
  const verKey = (c, id) => `${c}/${id}`;
  const bump = (c, id) => { versions[verKey(c, id)] = (versions[verKey(c, id)] || 0) + 1; };
  const ensure = (c) => (store[c] = store[c] || {});

  const snapOf = (c, id) => {
    const d = ensure(c)[id];
    return { id, exists: d !== undefined, data: () => clone(d), ref: refOf(c, id) };
  };
  const applySet = (c, id, data) => { ensure(c)[id] = clone(data); bump(c, id); };
  const applyUpdate = (c, id, data) => {
    if (ensure(c)[id] === undefined) throw new Error(`NOT_FOUND: ${c}/${id}`);
    Object.assign(store[c][id], clone(data)); bump(c, id);
  };
  const applyDelete = (c, id) => { delete ensure(c)[id]; bump(c, id); };

  function refOf(c, id) {
    return {
      id, col: c,
      async get() { return snapOf(c, id); },
      async set(d) { applySet(c, id, d); },
      async update(d) { applyUpdate(c, id, d); },
      async delete() { applyDelete(c, id); },
    };
  }

  const db = {
    store,
    stats: { txAttempts: 0, txRetries: 0 },
    collection(c) {
      ensure(c);
      const makeQuery = (filters, maxDocs = null) => ({
        where(f, op, v) { if (op !== '==') throw new Error('only == supported'); return makeQuery([...filters, [f, v]], maxDocs); },
        limit(n) { return makeQuery(filters, Number.isFinite(Number(n)) ? Number(n) : null); },
        async get() {
          let docs = Object.keys(store[c])
            .filter((id) => filters.every(([f, v]) => store[c][id][f] === v))
            .map((id) => snapOf(c, id));
          if (maxDocs !== null && maxDocs >= 0) docs = docs.slice(0, maxDocs);
          return { docs, empty: docs.length === 0, size: docs.length };
        },
      });
      return {
        doc: (id) => refOf(c, id || `auto_${++auto}`),
        where: (f, op, v) => makeQuery([]).where(f, op, v),
        get: () => makeQuery([]).get(),
        async add(d) { const id = `auto_${++auto}`; applySet(c, id, d); return refOf(c, id); },
      };
    },
    batch() {
      const ops = [];
      return {
        update(ref, d) { ops.push(() => applyUpdate(ref.col, ref.id, d)); },
        async commit() { ops.forEach((o) => o()); },
      };
    },
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        db.stats.txAttempts += 1;
        const reads = new Map();
        const writes = [];
        const t = {
          async get(ref) {
            await Promise.resolve(); await Promise.resolve(); // yield so racing transactions interleave
            reads.set(verKey(ref.col, ref.id), versions[verKey(ref.col, ref.id)] || 0);
            return snapOf(ref.col, ref.id);
          },
          set(ref, d) { writes.push(() => applySet(ref.col, ref.id, d)); },
          update(ref, d) { writes.push(() => applyUpdate(ref.col, ref.id, d)); },
          delete(ref) { writes.push(() => applyDelete(ref.col, ref.id)); },
        };
        const out = await fn(t); // errors thrown by fn propagate; nothing has been written
        const conflict = [...reads].some(([k, v]) => (versions[k] || 0) !== v);
        if (conflict) { db.stats.txRetries += 1; continue; }
        writes.forEach((w) => w());
        return out;
      }
      throw new Error('Transaction failed after retries');
    },
  };
  return db;
}

// Minimal express-like response for calling controllers directly
function mockRes() {
  const res = {
    statusCode: 200, headers: {}, body: undefined, sent: undefined, headersSent: false,
    status(c) { res.statusCode = c; return res; },
    json(b) { res.body = b; res.headersSent = true; return res; },
    set(h, v) { if (typeof h === 'object') Object.assign(res.headers, h); else res.headers[h] = v; return res; },
    send(b) { res.sent = b; res.headersSent = true; return res; },
    end() { return res; },
  };
  return res;
}

module.exports = { createFakeFirestore, mockRes };
