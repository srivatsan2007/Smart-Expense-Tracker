// Savings-goal withdrawal tests: run the real controller against an in-memory Firestore that
// supports sub-collections and Firestore-style optimistic-concurrency retries.
// Run with:  node backend/tests/withdrawal.test.js
const assert = require('assert');
const Module = require('module');

/* pdfkit is only needed to render report PDFs; the tests build report DATA, so stub it. */
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'pdfkit') return function PDFDocument() {};
  return origLoad.call(this, request, ...rest);
};

/* ---------------- in-memory Firestore (versioned, with retry) ---------------- */
function createFakeFirestore() {
  const store = new Map();
  const versions = new Map();
  let auto = 0;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const ver = (p) => versions.get(p) || 0;
  const bump = (p) => versions.set(p, ver(p) + 1);
  const children = (base) =>
    [...store.keys()].filter((k) => k.startsWith(base + '/') && !k.slice(base.length + 1).includes('/'));
  const snapOf = (p) => ({
    id: p.split('/').pop(),
    exists: store.has(p),
    data: () => clone(store.get(p)),
    ref: docRef(p),
  });
  const applyOp = (op) => {
    if (op.kind === 'set') store.set(op.path, clone(op.data));
    else if (op.kind === 'update') {
      if (!store.has(op.path)) throw new Error('NOT_FOUND: ' + op.path);
      store.set(op.path, { ...store.get(op.path), ...clone(op.data) });
    }
    bump(op.path);
  };
  function docRef(p) {
    return {
      id: p.split('/').pop(),
      path: p,
      collection: (n) => colRef(p + '/' + n),
      get: async () => snapOf(p),
      set: async (d) => applyOp({ kind: 'set', path: p, data: d }),
      update: async (d) => applyOp({ kind: 'update', path: p, data: d }),
      delete: async () => store.delete(p),
    };
  }
  function colRef(p) {
    return {
      doc: (id) => docRef(p + '/' + (id || 'auto' + ++auto)),
      get: async () => ({ docs: children(p).map(snapOf) }),
      where: (field, op, value) => ({
        get: async () => ({ docs: children(p).map(snapOf).filter((s) => s.data()[field] === value) }),
      }),
    };
  }
  const db = {
    stats: { retries: 0 },
    failNextCommit: false,
    collection: (n) => colRef(n),
    batch: () => {
      const ops = [];
      return {
        set: (ref, data) => ops.push({ kind: 'set', path: ref.path, data }),
        commit: async () => ops.forEach(applyOp),
      };
    },
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const reads = new Map();
        const ops = [];
        const tx = {
          get: async (ref) => {
            await Promise.resolve(); await Promise.resolve(); // let racing transactions interleave
            reads.set(ref.path, ver(ref.path));
            return snapOf(ref.path);
          },
          set: (ref, data) => ops.push({ kind: 'set', path: ref.path, data }),
          update: (ref, data) => ops.push({ kind: 'update', path: ref.path, data }),
        };
        const result = await fn(tx);
        if ([...reads].some(([k, v]) => ver(k) !== v)) { db.stats.retries += 1; continue; }
        if (db.failNextCommit) { db.failNextCommit = false; throw new Error('simulated commit failure'); }
        ops.forEach(applyOp); // all-or-nothing: a failed commit above applies none of them
        return result;
      }
      throw new Error('Transaction failed after retries');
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
  id: dbModulePath, filename: dbModulePath, loaded: true,
  exports: { admin: { firestore: () => db } },
};

const ctrl = require('../controllers/savingsController');
const { sortEntries, istDay } = require('../services/passbookLedger');
const { buildMonthlyReportData } = require('../services/monthlyReportService');

const call = async (fn, { user = 'u1', params = {}, body = {} } = {}) => {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await fn({ user: { id: user }, params, body }, res);
  return res;
};
const entriesOf = (id) => sortEntries(
  [...store.keys()].filter((k) => k.startsWith(`savingsGoals/${id}/contributions/`))
    .map((k) => ({ id: k.split('/').pop(), ...store.get(k) }))
);
const withdrawals = (id) => entriesOf(id).filter((e) => e.type === 'withdrawal');
const goalOf = (id) => store.get(`savingsGoals/${id}`);
const newGoal = async (name, target, saved, user = 'u1') => {
  const r = await call(ctrl.createSavingsGoal, { user, body: { name, targetAmount: target, currentAmount: saved } });
  assert.strictEqual(r.code, 201);
  return r.body._id;
};
const today = istDay(new Date());

(async () => {
  console.log('WITHDRAWAL BACKEND TESTS');

  // 1. valid withdrawal: balance, progress inputs, passbook entry
  const laptop = await newGoal('New Laptop', 50000, 20000);
  let r = await call(ctrl.withdrawFromGoal, { params: { id: laptop }, body: { amount: 5000, reason: 'Emergency expense', notes: 'Hospital bill' } });
  assert.strictEqual(r.code, 201);
  assert.strictEqual(r.body.goal.currentAmount, 15000);
  assert.strictEqual(r.body.goal.user, undefined, 'owner id must not be returned');
  assert.strictEqual(goalOf(laptop).currentAmount, 15000);
  const target = goalOf(laptop).targetAmount;
  assert.strictEqual(target - goalOf(laptop).currentAmount, 35000, 'remaining = 35,000');
  assert.strictEqual((goalOf(laptop).currentAmount / target) * 100, 30, 'progress = 30%');
  let w = withdrawals(laptop);
  assert.strictEqual(w.length, 1);
  assert.strictEqual(w[0].amount, -5000);
  assert.strictEqual(w[0].balanceAfter, 15000);
  assert.strictEqual(w[0].transactionType, 'Savings Withdrawal');
  assert.strictEqual(w[0].category, 'Savings Goal Withdrawal');
  assert.strictEqual(w[0].goalName, 'New Laptop');
  assert.strictEqual(w[0].note, 'Emergency expense');
  assert.strictEqual(w[0].notes, 'Hospital bill');
  assert.strictEqual(w[0].status, 'Completed');
  assert.ok(/^WD-\d{8}-[0-9A-F]{8}$/.test(w[0].transactionId));
  assert.ok(/^\d{4}-\d{2}$/.test(w[0].monthYear));
  console.log('  ok  1. valid withdrawal: 20,000 -> 15,000, remaining 35,000, progress 30%, passbook entry complete');

  // 2. the same ledger feeds the passbook response, deposits stay intact
  r = await call(ctrl.addContribution, { params: { id: laptop }, body: { amount: 1000 } });
  assert.strictEqual(r.code, 201);
  assert.strictEqual(goalOf(laptop).currentAmount, 16000);
  r = await call(ctrl.getPassbook, { params: { id: laptop } });
  assert.deepStrictEqual(r.body.entries.map((e) => [e.type, e.amount, e.balanceAfter]),
    [['opening', 20000, 20000], ['withdrawal', -5000, 15000], ['deposit', 1000, 16000]]);
  console.log('  ok  2. deposits still work; passbook lists opening, withdrawal, deposit with running balances');

  // 3. withdraw the entire balance
  const full = await newGoal('Trip', 1000, 300);
  r = await call(ctrl.withdrawFromGoal, { params: { id: full }, body: { amount: 300 } });
  assert.strictEqual(r.code, 201);
  assert.strictEqual(goalOf(full).currentAmount, 0);
  assert.strictEqual(withdrawals(full)[0].note, 'Savings withdrawal', 'default description when no reason is given');
  r = await call(ctrl.withdrawFromGoal, { params: { id: full }, body: { amount: 0.01 } });
  assert.strictEqual(r.code, 400);
  assert.strictEqual(goalOf(full).currentAmount, 0);
  console.log('  ok  3. whole balance can be withdrawn; nothing more can be taken after 0');

  // 4. more than the saved amount
  const g4 = await newGoal('Phone', 9000, 1000);
  r = await call(ctrl.withdrawFromGoal, { params: { id: g4 }, body: { amount: 1000.01 } });
  assert.strictEqual(r.code, 400);
  assert.ok(/exceeds the saved amount/.test(r.body.message));
  assert.strictEqual(goalOf(g4).currentAmount, 1000);
  assert.strictEqual(withdrawals(g4).length, 0);
  console.log('  ok  4. over-withdrawal rejected with a clear message, no data written');

  // 5. zero / negative / empty / invalid numbers
  const bad = [0, -5, '0', '-10', '', '   ', undefined, null, 'abc', '12abc', '1e3', '0x10', NaN, Infinity, '1.234', 1.234, [], {}, true];
  for (const amount of bad) {
    r = await call(ctrl.withdrawFromGoal, { params: { id: g4 }, body: { amount } });
    assert.strictEqual(r.code, 400, 'amount ' + JSON.stringify(amount));
    assert.ok(r.body.message);
  }
  assert.strictEqual(goalOf(g4).currentAmount, 1000);
  assert.strictEqual(withdrawals(g4).length, 0);
  console.log(`  ok  5. ${bad.length} zero/negative/empty/invalid amounts rejected, balance untouched`);

  // 6. decimals stay exact
  const g6 = await newGoal('Decimals', 1000, 10);
  await call(ctrl.withdrawFromGoal, { params: { id: g6 }, body: { amount: '0.1' } });
  await call(ctrl.withdrawFromGoal, { params: { id: g6 }, body: { amount: 0.2 } });
  assert.strictEqual(goalOf(g6).currentAmount, 9.7);
  console.log('  ok  6. decimal amounts do not drift (10 - 0.1 - 0.2 = 9.70)');

  // 7. other validations: dates, long text, bad request id
  const g7 = await newGoal('Validation', 1000, 500);
  const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
  for (const date of [tomorrow, '2026-13-40', '2026-02-31', 'yesterday', 20260101, '12/12/2026']) {
    r = await call(ctrl.withdrawFromGoal, { params: { id: g7 }, body: { amount: 1, date } });
    assert.strictEqual(r.code, 400, 'date ' + date);
  }
  r = await call(ctrl.withdrawFromGoal, { params: { id: g7 }, body: { amount: 1, reason: 'x'.repeat(121) } });
  assert.strictEqual(r.code, 400);
  r = await call(ctrl.withdrawFromGoal, { params: { id: g7 }, body: { amount: 1, notes: 'x'.repeat(501) } });
  assert.strictEqual(r.code, 400);
  r = await call(ctrl.withdrawFromGoal, { params: { id: g7 }, body: { amount: 1, requestId: 'bad id!' } });
  assert.strictEqual(r.code, 400);
  assert.strictEqual(withdrawals(g7).length, 0);
  r = await call(ctrl.withdrawFromGoal, { params: { id: g7 }, body: { amount: 1, date: today } });
  assert.strictEqual(r.code, 201);
  console.log('  ok  7. future/invalid dates, over-long text and bad request ids rejected; today is accepted');

  // 8. duplicate submissions: the same requestId posts once
  const g8 = await newGoal('Idempotent', 1000, 1000);
  const body8 = { amount: 400, requestId: 'req-aaaa-1111' };
  const [a, b] = await Promise.all([
    call(ctrl.withdrawFromGoal, { params: { id: g8 }, body: body8 }),
    call(ctrl.withdrawFromGoal, { params: { id: g8 }, body: body8 }),
  ]);
  assert.deepStrictEqual([a.code, b.code].sort(), [200, 201]);
  assert.strictEqual(goalOf(g8).currentAmount, 600, 'deducted once');
  assert.strictEqual(withdrawals(g8).length, 1, 'recorded once');
  r = await call(ctrl.withdrawFromGoal, { params: { id: g8 }, body: body8 });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.duplicate, true);
  assert.strictEqual(r.body.entry.transactionId, withdrawals(g8)[0].transactionId);
  assert.strictEqual(goalOf(g8).currentAmount, 600);
  r = await call(ctrl.withdrawFromGoal, { params: { id: g8 }, body: { amount: 100, requestId: 'req-bbbb-2222' } });
  assert.strictEqual(r.code, 201, 'a new requestId is a new withdrawal');
  assert.strictEqual(goalOf(g8).currentAmount, 500);
  console.log('  ok  8. duplicate / replayed submissions (same requestId) deduct and record once');

  // 9. concurrent withdrawals can never overdraw
  const g9 = await newGoal('Race', 10000, 1000);
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, i) => call(ctrl.withdrawFromGoal, { params: { id: g9 }, body: { amount: 300, requestId: `race-req-${i}-xx` } }))
  );
  const okCount = results.filter((x) => x.code === 201).length;
  const rejected = results.filter((x) => x.code === 400).length;
  assert.strictEqual(okCount, 3, 'only 3 x 300 fit inside 1,000');
  assert.strictEqual(rejected, 5);
  assert.strictEqual(goalOf(g9).currentAmount, 100);
  assert.strictEqual(withdrawals(g9).length, 3);
  assert.deepStrictEqual(entriesOf(g9).filter((e) => e.type === 'withdrawal').map((e) => e.balanceAfter).sort((x, y) => y - x), [700, 400, 100]);
  assert.ok(db.stats.retries > 0, 'the race really happened (transactions retried)');
  console.log(`  ok  9. 8 concurrent withdrawals of 300 against 1,000: ${okCount} succeed, ${rejected} rejected, balance 100, never negative (${db.stats.retries} retries)`);

  // 10. concurrent deposit + withdrawal keep the ledger consistent
  const g10 = await newGoal('Mixed', 10000, 500);
  await Promise.all([
    call(ctrl.withdrawFromGoal, { params: { id: g10 }, body: { amount: 200, requestId: 'mix-req-wd-1' } }),
    call(ctrl.addContribution, { params: { id: g10 }, body: { amount: 300 } }),
    call(ctrl.withdrawFromGoal, { params: { id: g10 }, body: { amount: 100, requestId: 'mix-req-wd-2' } }),
  ]);
  assert.strictEqual(goalOf(g10).currentAmount, 500);
  const sum = entriesOf(g10).reduce((s, e) => s + e.amount, 0);
  assert.strictEqual(sum, 500, 'sum of ledger entries equals the goal balance');
  console.log('  ok  10. concurrent deposit + withdrawals: ledger sum equals goal balance (500)');

  // 11. atomicity: if the commit fails, neither the balance nor the passbook changes
  const g11 = await newGoal('Atomic', 1000, 800);
  const before = JSON.stringify([goalOf(g11), entriesOf(g11)]);
  db.failNextCommit = true;
  r = await call(ctrl.withdrawFromGoal, { params: { id: g11 }, body: { amount: 100, requestId: 'atomic-req-1' } });
  assert.strictEqual(r.code, 500);
  assert.strictEqual(JSON.stringify([goalOf(g11), entriesOf(g11)]), before, 'nothing changed after a failed commit');
  r = await call(ctrl.withdrawFromGoal, { params: { id: g11 }, body: { amount: 100, requestId: 'atomic-req-1' } });
  assert.strictEqual(r.code, 201, 'the same request succeeds when retried');
  assert.strictEqual(goalOf(g11).currentAmount, 700);
  assert.strictEqual(withdrawals(g11).length, 1);
  console.log('  ok  11. failed commit rolls back both writes; retrying the same request posts exactly once');

  // 12. security
  r = await call(ctrl.withdrawFromGoal, { user: 'hacker', params: { id: laptop }, body: { amount: 10 } });
  assert.strictEqual(r.code, 401);
  assert.strictEqual(goalOf(laptop).currentAmount, 16000);
  r = await call(ctrl.withdrawFromGoal, { user: 'hacker', params: { id: laptop }, body: { amount: 10, requestId: 'hack-req-0001' } });
  assert.strictEqual(r.code, 401);
  r = await call(ctrl.withdrawFromGoal, { params: { id: 'does-not-exist' }, body: { amount: 10 } });
  assert.strictEqual(r.code, 404);
  const bobGoal = await newGoal('Bob goal', 100, 50, 'bob');
  r = await call(ctrl.withdrawFromGoal, { user: 'u1', params: { id: bobGoal }, body: { amount: 10 } });
  assert.strictEqual(r.code, 401);
  assert.strictEqual(goalOf(bobGoal).currentAmount, 50);
  assert.strictEqual(withdrawals(bobGoal).length, 0);
  console.log("  ok  12. another user's goal -> 401 and untouched; missing goal -> 404");

  // 13. old goal (created before the passbook) gets its opening entry once
  store.set('savingsGoals/legacy', { user: 'u1', name: 'Old goal', targetAmount: 1000, currentAmount: 400 });
  r = await call(ctrl.withdrawFromGoal, { params: { id: 'legacy' }, body: { amount: 500 } });
  assert.strictEqual(r.code, 400);
  assert.strictEqual(entriesOf('legacy').length, 0, 'a rejected request writes nothing, not even the opening entry');
  r = await call(ctrl.withdrawFromGoal, { params: { id: 'legacy' }, body: { amount: 150 } });
  assert.strictEqual(r.code, 201);
  assert.deepStrictEqual(entriesOf('legacy').map((e) => [e.type, e.amount, e.balanceAfter]), [['opening', 400, 400], ['withdrawal', -150, 250]]);
  console.log('  ok  13. legacy goal: opening balance entry created once, then the withdrawal');

  // 14. back-dating: allowed after the last entry, refused before it
  const g14 = await newGoal('Dates', 1000, 500);
  const yesterday = istDay(new Date(Date.now() - 24 * 3600 * 1000));
  r = await call(ctrl.withdrawFromGoal, { params: { id: g14 }, body: { amount: 10, date: yesterday } });
  assert.strictEqual(r.code, 400, 'yesterday is before the opening entry made today');
  assert.ok(/earlier than the latest passbook entry/.test(r.body.message));
  r = await call(ctrl.withdrawFromGoal, { params: { id: g14 }, body: { amount: 10, date: today } });
  assert.strictEqual(r.code, 201);
  const e14 = entriesOf(g14);
  assert.deepStrictEqual(e14.map((e) => e.balanceAfter), [500, 490], 'running balance follows date order');
  console.log('  ok  14. back-dating before the latest entry is refused, so running balances stay in order');

  // 15. withdrawal also records an income entry for that month with the exact date
  const nowKey = (() => { const d = new Date(Date.now() + 5.5 * 3600 * 1000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; })();
  const rg = await newGoal('Report goal', 10000, 0, 'rep');
  await call(ctrl.addContribution, { user: 'rep', params: { id: rg }, body: { amount: 3000 } });
  const wdRes = await call(ctrl.withdrawFromGoal, { user: 'rep', params: { id: rg }, body: { amount: 1000, reason: 'Fees' } });
  assert.strictEqual(wdRes.code, 201);
  assert.ok(wdRes.body.income, 'withdrawal must return created income entry');
  assert.strictEqual(wdRes.body.income.amount, 1000);
  assert.strictEqual(wdRes.body.income.date, today);
  assert.strictEqual(wdRes.body.income.source, 'savings_withdrawal');
  assert.strictEqual(wdRes.body.entry.deductedAmount, 1000);
  assert.strictEqual(wdRes.body.entry.balanceBefore, 3000);
  assert.strictEqual(wdRes.body.entry.balanceAfter, 2000);
  assert.strictEqual(wdRes.body.entry.addedToIncome, true);
  assert.strictEqual(wdRes.body.entry.salaryId, wdRes.body.income._id);
  const storedIncome = store.get(`salaries/${wdRes.body.income._id}`);
  assert.ok(storedIncome && storedIncome.amount === 1000 && storedIncome.date === today);
  const report = await buildMonthlyReportData(db, 'rep', nowKey);
  assert.strictEqual(report.summary.totalSavingsContributed, 3000, 'deposits unchanged');
  assert.strictEqual(report.summary.totalSavingsWithdrawn, 1000);
  assert.strictEqual(report.savings.goals[0].savedSoFar, 2000);
  assert.strictEqual(report.savings.goals[0].contributedThisMonth, 3000);
  assert.strictEqual(report.savings.goals[0].withdrawnThisMonth, 1000);
  console.log('  ok  15. withdrawal creates monthly income with date and records passbook deduction details');

  // 16. delete goal removes withdrawal entries too
  r = await call(ctrl.deleteSavingsGoal, { params: { id: laptop } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(entriesOf(laptop).length, 0);
  console.log('  ok  16. deleting a goal removes its withdrawal entries');

  // 17. EVERY goal supports withdrawal: goals created any way, now or later, behave the same
  const fs = require('fs');
  const path = require('path');
  const kinds = {};
  kinds['new, no starting amount (then a deposit)'] = await newGoal('A', 5000, 0);
  await call(ctrl.addContribution, { params: { id: kinds['new, no starting amount (then a deposit)'] }, body: { amount: 700 } });
  kinds['new, with starting amount'] = await newGoal('B', 5000, 700);
  kinds['new, created via API with string numbers'] = (await call(ctrl.createSavingsGoal, { body: { name: 'C', targetAmount: '5000', currentAmount: '700' } })).body._id;
  store.set('savingsGoals/legacy-x', { user: 'u1', name: 'D', targetAmount: 5000, currentAmount: 700 }); // pre-passbook goal
  kinds['legacy goal (no ledger yet)'] = 'legacy-x';
  store.set('savingsGoals/legacy-y', { user: 'u1', name: 'E', targetAmount: 5000, currentAmount: 700, ledgerStarted: true, createdAt: '2026-01-01T00:00:00.000Z' });
  store.set('savingsGoals/legacy-y/contributions/opening', { type: 'opening', amount: 700, balanceAfter: 700, note: 'Opening balance', date: '2026-01-01T00:00:00.000Z', monthYear: '2026-01', createdAt: '2026-01-01T00:00:00.000Z' });
  kinds['legacy goal (has createdAt)'] = 'legacy-y';
  const edited = await newGoal('F', 5000, 100);
  await call(ctrl.updateSavingsGoal, { params: { id: edited }, body: { currentAmount: 700 } });
  kinds['goal whose balance was edited'] = edited;
  for (const [label, gid] of Object.entries(kinds)) {
    r = await call(ctrl.withdrawFromGoal, { params: { id: gid }, body: { amount: 200, reason: 'Check' } });
    assert.strictEqual(r.code, 201, label);
    assert.strictEqual(goalOf(gid).currentAmount, 500, label);
    assert.strictEqual(withdrawals(gid).length, 1, label + ': exactly one passbook entry');
    assert.strictEqual(withdrawals(gid)[0].balanceAfter, 500, label);
    assert.strictEqual(entriesOf(gid).reduce((s, e) => s + e.amount, 0), 500, label + ': ledger sum equals balance');
    r = await call(ctrl.withdrawFromGoal, { params: { id: gid }, body: { amount: 500.01 } });
    assert.strictEqual(r.code, 400, label + ': over-withdrawal');
    r = await call(ctrl.withdrawFromGoal, { user: 'hacker', params: { id: gid }, body: { amount: 1 } });
    assert.strictEqual(r.code, 401, label + ': other user');
  }
  console.log(`  ok  17. withdrawal works identically for ${Object.keys(kinds).length} kinds of goal (new, legacy, edited): 1 entry each, same validation and security`);

  // 18. new goals can never start in an invalid state
  for (const b of [
    { name: 'X', targetAmount: 100, currentAmount: -5 },
    { name: 'X', targetAmount: 100, currentAmount: 'abc' },
    { name: 'X', targetAmount: 0 },
    { name: 'X', targetAmount: 'abc' },
    { name: '  ', targetAmount: 100 },
    { targetAmount: 100 },
  ]) {
    r = await call(ctrl.createSavingsGoal, { body: b });
    assert.strictEqual(r.code, 400, JSON.stringify(b));
  }
  r = await call(ctrl.createSavingsGoal, { body: { name: 'Fine', targetAmount: 100 } });
  assert.strictEqual(r.code, 201);
  console.log('  ok  18. goals cannot be created with a negative/invalid balance or target');

  // 19. the route is generic (:id), not tied to particular goals
  const routes = fs.readFileSync(path.join(__dirname, '../routes/savingsRoutes.js'), 'utf8');
  assert.ok(/router\.post\('\/:id\/withdrawals', protect, withdrawFromGoal\)/.test(routes));
  const ctrlSrc = fs.readFileSync(path.join(__dirname, '../controllers/savingsController.js'), 'utf8');
  assert.ok(!/withdrawFromGoal[\s\S]{0,4000}(goal\.name\s*===|goal\._id\s*===|id\s*===\s*['"])/.test(ctrlSrc), 'no per-goal special cases');
  console.log('  ok  19. one generic protected route /:id/withdrawals, no per-goal special cases');

  console.log('\nALL WITHDRAWAL BACKEND TESTS PASSED');
  function round(n) { return Math.round(n * 100) / 100; }
})().catch((e) => { console.error('\nFAILED:', e); process.exit(1); });
