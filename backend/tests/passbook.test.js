// Passbook backend test: runs the real controller against an in-memory fake Firestore.
// Run with:  node backend/tests/passbook.test.js
const assert = require('assert');
const path = require('path');

/* ---------------- minimal in-memory Firestore ---------------- */
function createFakeFirestore() {
  const store = new Map();
  let auto = 0;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const snapOf = (p) => ({ id: p.split('/').pop(), exists: store.has(p), data: () => clone(store.get(p)) });
  const children = (base) =>
    [...store.keys()].filter((k) => k.startsWith(base + '/') && !k.slice(base.length + 1).includes('/'));
  const applyOp = (op) => {
    if (op.kind === 'set') store.set(op.path, clone(op.data));
    else if (op.kind === 'update') {
      if (!store.has(op.path)) throw new Error('NOT_FOUND: ' + op.path);
      store.set(op.path, { ...store.get(op.path), ...clone(op.data) });
    }
  };
  const docRef = (p) => ({
    id: p.split('/').pop(),
    path: p,
    collection: (n) => colRef(p + '/' + n),
    get: async () => snapOf(p),
    set: async (d) => applyOp({ kind: 'set', path: p, data: d }),
    update: async (d) => applyOp({ kind: 'update', path: p, data: d }),
    delete: async () => store.delete(p),
  });
  const colRef = (p) => ({
    doc: (id) => docRef(p + '/' + (id || 'auto' + ++auto)),
    get: async () => ({ docs: children(p).map(snapOf) }),
    where: (field, op, value) => ({
      get: async () => ({ docs: children(p).map(snapOf).filter((s) => s.data()[field] === value) }),
    }),
  });
  const db = {
    collection: (n) => colRef(n),
    batch: () => {
      const ops = [];
      return {
        set: (ref, data) => ops.push({ kind: 'set', path: ref.path, data }),
        commit: async () => ops.forEach(applyOp),
      };
    },
    runTransaction: async (fn) => {
      const ops = [];
      const tx = {
        get: async (ref) => snapOf(ref.path),
        set: (ref, data) => ops.push({ kind: 'set', path: ref.path, data }),
        update: (ref, data) => ops.push({ kind: 'update', path: ref.path, data }),
      };
      const result = await fn(tx);
      ops.forEach(applyOp);
      return result;
    },
    recursiveDelete: async (ref) => {
      [...store.keys()].filter((k) => k === ref.path || k.startsWith(ref.path + '/')).forEach((k) => store.delete(k));
    },
  };
  return { db, store };
}

const { db, store } = createFakeFirestore();
const dbModulePath = require.resolve('../db');
require.cache[dbModulePath] = {
  id: dbModulePath,
  filename: dbModulePath,
  loaded: true,
  exports: { admin: { firestore: () => db } },
};

const ctrl = require('../controllers/savingsController');
const { sortEntries, monthKey, round2 } = require('../services/passbookLedger');

const call = async (fn, { user = 'u1', params = {}, body = {} } = {}) => {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await fn({ user: { id: user }, params, body }, res);
  return res;
};
const entriesOf = (id) => sortEntries(
  [...store.keys()].filter((k) => k.startsWith(`savingsGoals/${id}/contributions/`))
    .map((k) => ({ id: k.split('/').pop(), ...store.get(k) }))
);

(async () => {
  console.log('PASSBOOK BACKEND TESTS');

  // 1. create goal with an initial amount -> opening entry
  let r = await call(ctrl.createSavingsGoal, { body: { name: 'FUTURE', targetAmount: 10000, currentAmount: 200, description: 'FOR FUTURE USES', monthlyContribution: 100 } });
  assert.strictEqual(r.code, 201);
  const id = r.body._id;
  assert.strictEqual(r.body.monthlyContribution, 100);
  assert.ok(r.body.createdAt);
  let es = entriesOf(id);
  assert.strictEqual(es.length, 1);
  assert.strictEqual(es[0].type, 'opening');
  assert.strictEqual(es[0].balanceAfter, 200);
  console.log('  ok  create goal writes an Opening balance entry');

  // 2. add contribution -> deposit entry, running balance, goal updated
  r = await call(ctrl.addContribution, { params: { id }, body: { amount: 100 } });
  assert.strictEqual(r.code, 201);
  assert.strictEqual(r.body.goal.currentAmount, 300);
  es = entriesOf(id);
  assert.strictEqual(es.length, 2);
  assert.strictEqual(es[1].type, 'deposit');
  assert.strictEqual(es[1].amount, 100);
  assert.strictEqual(es[1].balanceAfter, 300);
  assert.strictEqual(store.get(`savingsGoals/${id}`).currentAmount, 300);
  assert.ok(/^\d{4}-\d{2}$/.test(es[1].monthYear));
  console.log('  ok  contribution stores date, month and running balance');

  // 3. decimals stay exact
  await call(ctrl.addContribution, { params: { id }, body: { amount: 0.1 } });
  await call(ctrl.addContribution, { params: { id }, body: { amount: 0.2 } });
  assert.strictEqual(store.get(`savingsGoals/${id}`).currentAmount, 300.3);
  console.log('  ok  decimal amounts do not drift (300.30)');

  // 4. validation + security
  for (const bad of [0, -5, 'abc', undefined, NaN]) {
    r = await call(ctrl.addContribution, { params: { id }, body: { amount: bad } });
    assert.strictEqual(r.code, 400, 'amount ' + bad);
  }
  r = await call(ctrl.addContribution, { user: 'hacker', params: { id }, body: { amount: 10 } });
  assert.strictEqual(r.code, 401);
  r = await call(ctrl.getPassbook, { user: 'hacker', params: { id } });
  assert.strictEqual(r.code, 401);
  r = await call(ctrl.addContribution, { params: { id: 'nope' }, body: { amount: 10 } });
  assert.strictEqual(r.code, 404);
  r = await call(ctrl.getPassbook, { params: { id: 'nope' } });
  assert.strictEqual(r.code, 404);
  console.log('  ok  bad amounts rejected, other users blocked, missing goal -> 404');

  // 5. passbook response
  r = await call(ctrl.getPassbook, { params: { id } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.goal.name, 'FUTURE');
  assert.strictEqual(r.body.goal.user, undefined, 'owner id must not be returned');
  assert.strictEqual(r.body.entries.length, 4);
  assert.strictEqual(r.body.entries[0].type, 'opening');
  assert.strictEqual(r.body.entries[3].balanceAfter, 300.3);
  console.log('  ok  passbook returns goal + ordered entries (no owner id)');

  // 6. legacy goal (created before the passbook existed)
  store.set('savingsGoals/old1', { user: 'u1', name: 'Cycle repair works', targetAmount: 2400, currentAmount: 100, description: 'To repair my Cycle', targetDate: '2028-11-14' });
  r = await call(ctrl.getPassbook, { params: { id: 'old1' } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.entries.length, 1);
  assert.strictEqual(r.body.entries[0].note, 'Opening balance');
  assert.strictEqual(r.body.entries[0].balanceAfter, 100);
  assert.ok(r.body.goal.createdAt);
  r = await call(ctrl.getPassbook, { params: { id: 'old1' } });
  assert.strictEqual(r.body.entries.length, 1, 'opening entry must not be duplicated');
  await call(ctrl.addContribution, { params: { id: 'old1' }, body: { amount: 50 } });
  es = entriesOf('old1');
  assert.deepStrictEqual(es.map((e) => e.balanceAfter), [100, 150]);
  console.log('  ok  old goals get one Opening balance entry, no duplicates');

  // 7. legacy goal whose FIRST action is a contribution (passbook never opened)
  store.set('savingsGoals/old2', { user: 'u1', name: 'Lights', targetAmount: 5000, currentAmount: 100 });
  await call(ctrl.addContribution, { params: { id: 'old2' }, body: { amount: 100 } });
  es = entriesOf('old2');
  assert.deepStrictEqual(es.map((e) => [e.type, e.balanceAfter]), [['opening', 100], ['deposit', 200]]);
  console.log('  ok  contribution on an old goal also starts the ledger correctly');

  // 8. editing the saved amount records an adjustment (up and down)
  r = await call(ctrl.updateSavingsGoal, { params: { id }, body: { currentAmount: 250.3 } });
  assert.strictEqual(r.code, 200);
  es = entriesOf(id);
  const last = es[es.length - 1];
  assert.strictEqual(last.type, 'adjustment');
  assert.strictEqual(last.amount, -50);
  assert.strictEqual(last.balanceAfter, 250.3);
  const before = es.length;
  await call(ctrl.updateSavingsGoal, { params: { id }, body: { name: 'FUTURE 2', currentAmount: 250.3 } });
  assert.strictEqual(entriesOf(id).length, before, 'no entry when the amount did not change');
  r = await call(ctrl.updateSavingsGoal, { params: { id }, body: { currentAmount: 'abc' } });
  assert.strictEqual(r.code, 400);
  r = await call(ctrl.updateSavingsGoal, { user: 'hacker', params: { id }, body: { name: 'x' } });
  assert.strictEqual(r.code, 401);
  console.log('  ok  editing the balance records an adjustment; unchanged amount adds nothing');

  // 9. old PUT-style contribution (from the previous UI) still lands in the passbook
  store.set('savingsGoals/old3', { user: 'u1', name: 'Trip', targetAmount: 100, currentAmount: 10, ledgerStarted: true, createdAt: '2026-01-01T00:00:00.000Z' });
  await call(ctrl.updateSavingsGoal, { params: { id: 'old3' }, body: { currentAmount: 40 } });
  assert.strictEqual(entriesOf('old3').pop().amount, 30);
  console.log('  ok  legacy PUT currentAmount still recorded');

  // 10. list + delete
  r = await call(ctrl.getSavingsGoals);
  assert.ok(r.body.length >= 4);
  r = await call(ctrl.deleteSavingsGoal, { user: 'hacker', params: { id } });
  assert.strictEqual(r.code, 401);
  r = await call(ctrl.deleteSavingsGoal, { params: { id } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(store.has(`savingsGoals/${id}`), false);
  assert.strictEqual(entriesOf(id).length, 0, 'entries must be deleted with the goal');
  console.log('  ok  deleting a goal also deletes its passbook entries');

  // 11. helpers
  assert.strictEqual(round2(1.005 + 0.1), 1.11);
  assert.strictEqual(monthKey(new Date('2026-11-30T20:00:00Z')), '2026-12'); // already 1 Dec in IST
  const sorted = sortEntries([
    { id: 'b', type: 'deposit', date: '2026-01-01T00:00:00.000Z', createdAt: '2' },
    { id: 'a', type: 'opening', date: '2026-01-01T00:00:00.000Z', createdAt: '9' },
  ]);
  assert.strictEqual(sorted[0].type, 'opening');
  console.log('  ok  helpers (rounding, IST month, ordering)');

  console.log('\nALL PASSBOOK BACKEND TESTS PASSED');
})().catch((e) => { console.error('\nFAILED:', e); process.exit(1); });
