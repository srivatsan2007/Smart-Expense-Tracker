/**
 * UPI Payment Reference Tracker test suite.   Run:  npm run test:upi
 * Uses an in-memory Firestore fake and calls controllers directly: no Firebase credentials, no network.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFakeFirestore, mockRes } = require('./helpers/fakeFirestore');

// ---- stub backend/db.js so controllers use the fake and never load firebase-admin ----------------
let FAKE = createFakeFirestore();
const dbPath = require.resolve('../db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { admin: { firestore: () => FAKE }, connectDB() {} } };

const V = require('../services/upi/validation');
const svc = require('../services/upi/upiService');
const reports = require('../services/upi/upiReports');
const { createReceiptStorage, localDriver, StorageError } = require('../services/upi/receiptStorage');
const upiCtl = require('../controllers/upiController');
const expenseCtl = require('../controllers/expenseController');
const salaryCtl = require('../controllers/salaryController');
const billCtl = require('../controllers/billController');

const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const upi = (o = {}) => ({ direction: 'outgoing', amount: 450, app: 'PhonePe', transactionAt: hoursAgo(2), status: 'success', counterparty: 'Fresh Mart', upiRef: '412345678901', ...o });
const call = async (fn, req) => { const res = mockRes(); await fn({ user: { id: 'userA' }, query: {}, params: {}, body: {}, ...req }, res); return res; };
const A = 'userA'; const B = 'userB';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 3)]);

const tests = [];
const section = (name) => tests.push({ section: name });
const test = (name, fn) => tests.push({ name, fn });
const rejects = async (p, status, code) => {
  try { await p; } catch (e) {
    assert.strictEqual(e.status, status, `expected status ${status}, got ${e.status}: ${e.message}`);
    if (code) assert.strictEqual(e.code, code);
    return e;
  }
  assert.fail(`expected rejection with ${status}`);
};
const count = (col) => Object.keys(FAKE.store[col] || {}).length;

// =============================================================================================
section('1. Field validation');
test('reference number is OPTIONAL', () => {
  const { errors, value } = V.validateUpiInput({ direction: 'outgoing', amount: 10, transactionAt: hoursAgo(1) });
  assert.deepStrictEqual(errors, {}); assert.strictEqual(value.upiRef, null);
});
test('reference is trimmed, de-spaced and upper-cased', () => {
  assert.strictEqual(V.validateUpiInput(upi({ upiRef: '  utr 4123 4567 8901 ' })).value.upiRef, 'UTR412345678901');
});
test('bad references rejected (too short, symbols, injection)', () => {
  ['12345', 'ab#$%^&*()', '<script>alert(1)</script>', 'x'.repeat(40)].forEach((r) =>
    assert.ok(V.validateUpiInput(upi({ upiRef: r })).errors.upiRef, `should reject ${r}`));
});
test('UPI ID optional; validated and lower-cased', () => {
  assert.strictEqual(V.validateUpiInput(upi({ upiId: '' })).value.upiId, null);
  assert.strictEqual(V.validateUpiInput(upi({ upiId: 'Ravi.K@OkAxis' })).value.upiId, 'ravi.k@okaxis');
  assert.ok(V.validateUpiInput(upi({ upiId: 'not-a-upi-id' })).errors.upiId);
  assert.ok(V.validateUpiInput(upi({ upiId: 'a@b' })).errors.upiId);
});
test('amount: positive, numeric, capped, rounded to paise', () => {
  [0, -5, 'abc', '', null, true, 1e9, NaN, Infinity].forEach((a) => assert.ok(V.validateUpiInput(upi({ amount: a })).errors.amount, `reject ${a}`));
  assert.strictEqual(V.validateUpiInput(upi({ amount: '1,250.456' })).value.amount, 1250.46);
});
test('date/time: invalid, future and pre-UPI dates rejected', () => {
  assert.ok(V.validateUpiInput(upi({ transactionAt: 'garbage' })).errors.transactionAt);
  assert.ok(V.validateUpiInput(upi({ transactionAt: new Date(Date.now() + 86400e3).toISOString() })).errors.transactionAt);
  assert.ok(V.validateUpiInput(upi({ transactionAt: '2010-01-01T00:00:00Z' })).errors.transactionAt);
});
test('status, app and direction are whitelisted', () => {
  assert.ok(V.validateUpiInput(upi({ status: 'done' })).errors.status);
  assert.ok(V.validateUpiInput(upi({ app: 'Telegram Pay' })).errors.app);
  assert.ok(V.validateUpiInput(upi({ direction: 'sideways' })).errors.direction);
  assert.strictEqual(V.validateUpiInput(upi({ app: 'google pay' })).value.app, 'Google Pay');
  ['success', 'pending', 'failed'].forEach((s) => assert.deepStrictEqual(V.validateUpiInput(upi({ status: s })).errors, {}));
});
test('notes / counterparty length and control characters', () => {
  assert.ok(V.validateUpiInput(upi({ notes: 'x'.repeat(501) })).errors.notes);
  assert.ok(V.validateUpiInput(upi({ counterparty: 'x'.repeat(101) })).errors.counterparty);
  assert.ok(V.validateUpiInput(upi({ counterparty: 'bad\u0000name' })).errors.counterparty);
});
test('non-object bodies rejected; partial mode only checks supplied fields', () => {
  assert.ok(V.validateUpiInput(null).errors.body); assert.ok(V.validateUpiInput([]).errors.body);
  const r = V.validateUpiInput({ notes: 'hi' }, { partial: true });
  assert.deepStrictEqual(r.errors, {}); assert.deepStrictEqual(r.value, { notes: 'hi' });
});
test('payment-method list: the six required options (+ legacy Net Banking readable)', () => {
  assert.deepStrictEqual(V.PAYMENT_METHODS, ['Cash', 'UPI', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Other']);
  assert.ok(V.isValidPaymentMethod('Net Banking')); assert.ok(!V.isValidPaymentMethod('Bitcoin'));
});

// =============================================================================================
section('2. Duplicate reference detection');
test('same reference for same user is blocked with 409 + the existing record', async () => {
  FAKE = createFakeFirestore();
  const first = await svc.createUpi(FAKE, A, upi());
  const e = await rejects(svc.createUpi(FAKE, A, upi({ amount: 999 })), 409, 'DUPLICATE_REFERENCE');
  assert.strictEqual(e.existing._id, first.id);
  assert.strictEqual(e.existing.amount, 450);
  assert.strictEqual(count('upiTransactions'), 1, 'no second record may be created');
});
test('duplicates are caught across case / spacing / formatting', async () => {
  FAKE = createFakeFirestore();
  await svc.createUpi(FAKE, A, upi({ upiRef: 'T2611ABCD123456' }));
  for (const v of ['t2611abcd123456', ' T2611 ABCD 123456 ', 't2611abcd123456\n']) {
    await rejects(svc.createUpi(FAKE, A, upi({ upiRef: v })), 409, 'DUPLICATE_REFERENCE');
  }
  assert.strictEqual(count('upiTransactions'), 1);
});
test('the same reference is allowed for a DIFFERENT user (isolation)', async () => {
  FAKE = createFakeFirestore();
  await svc.createUpi(FAKE, A, upi());
  await svc.createUpi(FAKE, B, upi());
  assert.strictEqual(count('upiTransactions'), 2);
});
test('records without a reference never collide', async () => {
  FAKE = createFakeFirestore();
  await svc.createUpi(FAKE, A, upi({ upiRef: '' })); await svc.createUpi(FAKE, A, upi({ upiRef: null }));
  await svc.createUpi(FAKE, A, { direction: 'outgoing', amount: 5, transactionAt: hoursAgo(1) });
  assert.strictEqual(count('upiTransactions'), 3); assert.strictEqual(count('upiRefIndex'), 0);
});
test('RACE: two simultaneous saves of the same reference -> exactly one wins', async () => {
  FAKE = createFakeFirestore();
  const results = await Promise.allSettled([svc.createUpi(FAKE, A, upi()), svc.createUpi(FAKE, A, upi()), svc.createUpi(FAKE, A, upi())]);
  assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 1);
  results.filter((r) => r.status === 'rejected').forEach((r) => assert.strictEqual(r.reason.code, 'DUPLICATE_REFERENCE'));
  assert.strictEqual(count('upiTransactions'), 1);
  assert.ok(FAKE.stats.txRetries > 0, 'test must actually have raced (transaction retried)');
});
test('check-reference endpoint: finds it, honours excludeId, is user-scoped, empty ref is fine', async () => {
  FAKE = createFakeFirestore();
  const rec = await svc.createUpi(FAKE, A, upi());
  let r = await call(upiCtl.checkReference, { query: { ref: '412345 678901' } });
  assert.strictEqual(r.body.duplicate, true); assert.strictEqual(r.body.existing._id, rec.id);
  r = await call(upiCtl.checkReference, { query: { ref: '412345678901', excludeId: rec.id } });
  assert.strictEqual(r.body.duplicate, false);
  r = await call(upiCtl.checkReference, { user: { id: B }, query: { ref: '412345678901' } });
  assert.strictEqual(r.body.duplicate, false);
  r = await call(upiCtl.checkReference, { query: { ref: '' } });
  assert.strictEqual(r.body.duplicate, false);
});
test('editing a reference onto another existing one is blocked; keeping your own is fine', async () => {
  FAKE = createFakeFirestore();
  const a = await svc.createUpi(FAKE, A, upi({ upiRef: 'REF000000001' }));
  const b = await svc.createUpi(FAKE, A, upi({ upiRef: 'REF000000002' }));
  await rejects(svc.updateUpi(FAKE, A, b.id, { upiRef: 'ref000000001' }), 409, 'DUPLICATE_REFERENCE');
  await svc.updateUpi(FAKE, A, a.id, { upiRef: 'REF000000001', notes: 'same ref, new note' });
  const moved = await svc.updateUpi(FAKE, A, b.id, { upiRef: 'REF000000003' });
  assert.strictEqual(moved.data.upiRef, 'REF000000003');
  await svc.createUpi(FAKE, A, upi({ upiRef: 'REF000000002' })); // old ref was released
});
test('deleting a record releases its reference', async () => {
  FAKE = createFakeFirestore();
  const a = await svc.createUpi(FAKE, A, upi());
  await svc.deleteUpi(FAKE, A, a.id);
  assert.strictEqual(count('upiRefIndex'), 0);
  await svc.createUpi(FAKE, A, upi());
});
test('a stale lock (record removed outside the service) does not block a legitimate save', async () => {
  FAKE = createFakeFirestore();
  const a = await svc.createUpi(FAKE, A, upi());
  delete FAKE.store.upiTransactions[a.id];
  await svc.createUpi(FAKE, A, upi());
  assert.strictEqual(count('upiTransactions'), 1);
});

// =============================================================================================
section('3. User-level data isolation & access control');
test("user B cannot read, edit, delete, link or attach to user A's record (404, not 403)", async () => {
  FAKE = createFakeFirestore();
  const rec = await svc.createUpi(FAKE, A, upi());
  const exp = FAKE.collection('expenses').doc('eB'); await exp.set({ user: B, amount: 450 });
  await rejects(svc.getUpi(FAKE, B, rec.id), 404);
  await rejects(svc.updateUpi(FAKE, B, rec.id, { notes: 'x' }), 404);
  await rejects(svc.deleteUpi(FAKE, B, rec.id), 404);
  await rejects(svc.linkUpi(FAKE, B, rec.id, { type: 'expense', targetId: 'eB' }), 404);
  await rejects(svc.linkableTargets(FAKE, B, rec.id), 404);
  await rejects(svc.addAttachmentMeta(FAKE, B, rec.id, { id: 'x' }), 404);
  assert.strictEqual((await svc.getUpi(FAKE, A, rec.id))._id, rec.id);
});
test("list / summary / report / search never include another user's data", async () => {
  FAKE = createFakeFirestore();
  await svc.createUpi(FAKE, A, upi({ upiRef: 'AAAAAA111111', amount: 100 }));
  await svc.createUpi(FAKE, B, upi({ upiRef: 'BBBBBB222222', amount: 7777 }));
  const l = await svc.listUpi(FAKE, A, {});
  assert.strictEqual(l.total, 1); assert.strictEqual(l.items[0].upiRef, 'AAAAAA111111');
  assert.strictEqual((await svc.listUpi(FAKE, A, { q: 'BBBBBB' })).total, 0);
  assert.strictEqual((await svc.summaryUpi(FAKE, A)).totalPaid, 100);
  const rep = reports.buildReport(await svc.fetchAll(FAKE, A));
  assert.strictEqual(rep.rows.length, 1); assert.ok(!JSON.stringify(rep).includes('BBBBBB'));
});
test("cannot link A's UPI record to B's expense", async () => {
  FAKE = createFakeFirestore();
  const rec = await svc.createUpi(FAKE, A, upi());
  await FAKE.collection('expenses').doc('eB').set({ user: B, amount: 450 });
  await rejects(svc.linkUpi(FAKE, A, rec.id, { type: 'expense', targetId: 'eB' }), 404);
});
test('client cannot overwrite server-controlled fields via PUT (user, link, attachments, source)', async () => {
  FAKE = createFakeFirestore();
  const rec = await svc.createUpi(FAKE, A, upi());
  await svc.updateUpi(FAKE, A, rec.id, { user: B, linkedType: 'expense', linkedId: 'zzz', attachments: [{ id: 'evil' }], source: 'bank', verification: 'bank_confirmed', notes: 'ok' });
  const d = FAKE.store.upiTransactions[rec.id];
  assert.strictEqual(d.user, A); assert.strictEqual(d.linkedId, null); assert.deepStrictEqual(d.attachments, []);
  assert.strictEqual(d.source, 'manual'); assert.strictEqual(d.verification, 'user_entered'); assert.strictEqual(d.notes, 'ok');
});
test('a client cannot create a record claiming another user id or a verified status', async () => {
  FAKE = createFakeFirestore();
  const r = await call(upiCtl.create, { body: { ...upi(), user: B, verification: 'bank_confirmed', source: 'bank' } });
  assert.strictEqual(r.statusCode, 201);
  const d = FAKE.store.upiTransactions[r.body._id];
  assert.strictEqual(d.user, A); assert.strictEqual(d.verification, 'user_entered'); assert.strictEqual(d.source, 'manual');
});
test('controller returns 400 with per-field errors for invalid input', async () => {
  FAKE = createFakeFirestore();
  const r = await call(upiCtl.create, { body: upi({ amount: -1, upiRef: '!!' }) });
  assert.strictEqual(r.statusCode, 400); assert.ok(r.body.fields.amount && r.body.fields.upiRef);
  assert.strictEqual(count('upiTransactions'), 0);
});
test('responses never leak storage internals (paths, iv, tag) or other users', async () => {
  FAKE = createFakeFirestore();
  const rec = await svc.createUpi(FAKE, A, upi());
  await svc.addAttachmentMeta(FAKE, A, rec.id, { id: 'att1', name: 'p.png', mimeType: 'image/png', size: 1, storageKey: 'userA/secret.png', iv: 'aa', tag: 'bb', uploadedAt: 'x' });
  const body = JSON.stringify(await svc.getUpi(FAKE, A, rec.id));
  ['storageKey', 'secret.png', '"iv"', '"tag"', '"user"'].forEach((s) => assert.ok(!body.includes(s), `leaked ${s}`));
});

// =============================================================================================
section('4. Expense integration');
const expBody = (o = {}) => ({ amount: 450, category: 'Grocery', date: today(), description: 'Veg', paymentMethod: 'UPI', ...o });

test('REGRESSION: a non-UPI expense is saved exactly as before (no UPI fields, no UPI docs)', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody({ paymentMethod: 'Cash' }) });
  assert.strictEqual(r.statusCode, 201);
  const saved = FAKE.store.expenses[r.body._id];
  assert.deepStrictEqual(Object.keys(saved).sort(), ['amount', 'category', 'createdAt', 'date', 'description', 'expenseType', 'isMonthly', 'paymentMethod', 'receiptUrl', 'user']);
  assert.strictEqual(count('upiTransactions'), 0); assert.strictEqual(count('upiRefIndex'), 0);
});
test('REGRESSION: UPI expense WITHOUT upi details still saves as a plain expense', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody() });
  assert.strictEqual(r.statusCode, 201); assert.strictEqual(count('upiTransactions'), 0);
  assert.strictEqual(FAKE.store.expenses[r.body._id].upiTransactionId, undefined);
});
test('REGRESSION: legacy payment method "Net Banking" still accepted', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody({ paymentMethod: 'Net Banking' }) });
  assert.strictEqual(r.statusCode, 201); assert.strictEqual(FAKE.store.expenses[r.body._id].paymentMethod, 'Net Banking');
});
test('expense + UPI reference saved together and linked both ways', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '412345678901', app: 'Google Pay', counterparty: 'Fresh Mart', transactionAt: hoursAgo(1) } }) });
  assert.strictEqual(r.statusCode, 201);
  const e = FAKE.store.expenses[r.body._id]; const u = FAKE.store.upiTransactions[e.upiTransactionId];
  assert.strictEqual(u.linkedType, 'expense'); assert.strictEqual(u.linkedId, r.body._id);
  assert.strictEqual(u.amount, 450); assert.strictEqual(u.direction, 'outgoing'); assert.strictEqual(u.user, A);
  assert.strictEqual(u.upiRef, '412345678901'); assert.strictEqual(r.body.upi.app, 'Google Pay');
});
test('duplicate reference on expense save -> 409 and NO expense is created', async () => {
  FAKE = createFakeFirestore();
  await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '412345678901' } }) });
  const r = await call(expenseCtl.createExpense, { body: expBody({ amount: 90, upi: { upiRef: '412345678901' } }) });
  assert.strictEqual(r.statusCode, 409); assert.strictEqual(r.body.code, 'DUPLICATE_REFERENCE'); assert.ok(r.body.existing._id);
  assert.strictEqual(count('expenses'), 1); assert.strictEqual(count('upiTransactions'), 1);
});
test('invalid UPI details -> 400 and the expense is NOT saved', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '#', upiId: 'bad' } }) });
  assert.strictEqual(r.statusCode, 400); assert.ok(r.body.fields.upiRef && r.body.fields.upiId);
  assert.strictEqual(count('expenses'), 0);
});
test('UPI details with a non-UPI payment method are refused', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody({ paymentMethod: 'Cash', upi: { upiRef: '412345678901' } }) });
  assert.strictEqual(r.statusCode, 400); assert.strictEqual(count('expenses'), 0);
});
test('UPI expense dated in a past month is archived and stays linked', async () => {
  FAKE = createFakeFirestore();
  const r = await call(expenseCtl.createExpense, { body: expBody({ date: '2026-01-15', upi: { upiRef: '412345678901', transactionAt: '2026-01-15T10:00:00.000Z' } }) });
  assert.strictEqual(r.statusCode, 201); assert.strictEqual(r.body.archivedMonth, '2026-01');
  assert.strictEqual(FAKE.store.expenses[r.body._id].archived, true);
  assert.strictEqual(FAKE.store.expenses[r.body._id].upiTransactionId, r.body.upiTransactionId);
});
test('editing a linked expense amount keeps the UPI amount in sync', async () => {
  FAKE = createFakeFirestore();
  const c = await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '412345678901' } }) });
  const r = await call(expenseCtl.updateExpense, { params: { id: c.body._id }, body: { amount: 500 } });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(FAKE.store.upiTransactions[c.body.upiTransactionId].amount, 500);
});
test('switching a linked expense away from UPI detaches (record kept, unlinked)', async () => {
  FAKE = createFakeFirestore();
  const c = await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '412345678901' } }) });
  await call(expenseCtl.updateExpense, { params: { id: c.body._id }, body: { paymentMethod: 'Cash' } });
  assert.strictEqual(FAKE.store.expenses[c.body._id].upiTransactionId, null);
  const u = FAKE.store.upiTransactions[c.body.upiTransactionId];
  assert.strictEqual(u.linkedId, null); assert.strictEqual(u.upiRef, '412345678901');
});
test('deleting a linked expense keeps the UPI proof as an unlinked record', async () => {
  FAKE = createFakeFirestore();
  const c = await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '412345678901' } }) });
  const d = await call(expenseCtl.deleteExpense, { params: { id: c.body._id } });
  assert.strictEqual(d.statusCode, 200); assert.strictEqual(count('expenses'), 0);
  assert.strictEqual(FAKE.store.upiTransactions[c.body.upiTransactionId].linkedId, null);
});
test('adding UPI details while editing an existing expense is atomic (edit + link)', async () => {
  FAKE = createFakeFirestore();
  const c = await call(expenseCtl.createExpense, { body: expBody({ paymentMethod: 'Cash' }) });
  const r = await call(expenseCtl.updateExpense, { params: { id: c.body._id }, body: { amount: 600, paymentMethod: 'UPI', upi: { upiRef: 'EDIT00000001' } } });
  assert.strictEqual(r.statusCode, 200);
  const e = FAKE.store.expenses[c.body._id]; assert.strictEqual(e.amount, 600); assert.strictEqual(e.paymentMethod, 'UPI');
  assert.strictEqual(FAKE.store.upiTransactions[e.upiTransactionId].amount, 600);
});
test('edit that hits a duplicate reference changes NOTHING on the expense', async () => {
  FAKE = createFakeFirestore();
  await svc.createUpi(FAKE, A, upi({ upiRef: 'TAKEN0000001' }));
  const c = await call(expenseCtl.createExpense, { body: expBody({ paymentMethod: 'Cash' }) });
  const r = await call(expenseCtl.updateExpense, { params: { id: c.body._id }, body: { amount: 999, paymentMethod: 'UPI', upi: { upiRef: 'taken0000001' } } });
  assert.strictEqual(r.statusCode, 409);
  const e = FAKE.store.expenses[c.body._id]; assert.strictEqual(e.amount, 450); assert.strictEqual(e.paymentMethod, 'Cash');
});
test("another user cannot edit/delete a linked expense (existing 401 behaviour preserved)", async () => {
  FAKE = createFakeFirestore();
  const c = await call(expenseCtl.createExpense, { body: expBody({ upi: { upiRef: '412345678901' } }) });
  assert.strictEqual((await call(expenseCtl.updateExpense, { user: { id: B }, params: { id: c.body._id }, body: { amount: 1 } })).statusCode, 401);
  assert.strictEqual((await call(expenseCtl.deleteExpense, { user: { id: B }, params: { id: c.body._id } })).statusCode, 401);
});
test('standalone create with alsoRecord also creates the matching expense', async () => {
  FAKE = createFakeFirestore();
  const r = await call(upiCtl.create, { body: { ...upi({ category: 'Grocery' }), alsoRecord: true } });
  assert.strictEqual(r.statusCode, 201); assert.strictEqual(r.body.linkedType, 'expense');
  const e = FAKE.store.expenses[r.body.linkedId];
  assert.strictEqual(e.amount, 450); assert.strictEqual(e.category, 'Grocery'); assert.strictEqual(e.paymentMethod, 'UPI'); assert.strictEqual(e.upiTransactionId, r.body._id);
});
test('failed payments cannot be recorded as expenses/income', async () => {
  FAKE = createFakeFirestore();
  const r = await call(upiCtl.create, { body: { ...upi({ status: 'failed' }), alsoRecord: true } });
  assert.strictEqual(r.statusCode, 400); assert.strictEqual(count('expenses'), 0); assert.strictEqual(count('upiTransactions'), 0);
});

// =============================================================================================
section('5. Income integration');
const { MONTH_NAMES } = require('../services/monthUtils');
const [curY, curM] = today().split('-').map(Number); // current month, so the existing rollover does not archive the fixture
const salBody = (o = {}) => ({ amount: 5000, month: MONTH_NAMES[curM - 1], year: curY, ...o });
test('REGRESSION: income without payment method is saved exactly as before', async () => {
  FAKE = createFakeFirestore();
  const r = await call(salaryCtl.createSalary, { body: salBody() });
  assert.strictEqual(r.statusCode, 201);
  assert.deepStrictEqual(Object.keys(FAKE.store.salaries[r.body._id]).sort(), ['amount', 'month', 'user', 'year']);
});
test('income + UPI reference saved together as an INCOMING record', async () => {
  FAKE = createFakeFirestore();
  const r = await call(salaryCtl.createSalary, { body: salBody({ paymentMethod: 'UPI', upi: { upiRef: 'INCOME000001', app: 'Paytm', counterparty: 'Acme Pvt Ltd', category: 'Salary' } }) });
  assert.strictEqual(r.statusCode, 201);
  const s = FAKE.store.salaries[r.body._id]; const u = FAKE.store.upiTransactions[s.upiTransactionId];
  assert.strictEqual(u.direction, 'incoming'); assert.strictEqual(u.linkedType, 'income'); assert.strictEqual(u.amount, 5000);
});
test('duplicate reference on income save -> 409 and NO income created', async () => {
  FAKE = createFakeFirestore();
  await call(salaryCtl.createSalary, { body: salBody({ paymentMethod: 'UPI', upi: { upiRef: 'INCOME000001' } }) });
  const r = await call(salaryCtl.createSalary, { body: salBody({ paymentMethod: 'UPI', upi: { upiRef: 'income000001' } }) });
  assert.strictEqual(r.statusCode, 409); assert.strictEqual(count('salaries'), 1);
});
test('invalid income payment method rejected; UPI details need method UPI', async () => {
  FAKE = createFakeFirestore();
  assert.strictEqual((await call(salaryCtl.createSalary, { body: salBody({ paymentMethod: 'Bitcoin' }) })).statusCode, 400);
  assert.strictEqual((await call(salaryCtl.createSalary, { body: salBody({ paymentMethod: 'Cash', upi: { upiRef: 'INCOME000002' } }) })).statusCode, 400);
  assert.strictEqual(count('salaries'), 0);
});
test('deleting linked income keeps the UPI record, unlinked', async () => {
  FAKE = createFakeFirestore();
  const c = await call(salaryCtl.createSalary, { body: salBody({ paymentMethod: 'UPI', upi: { upiRef: 'INCOME000003' } }) });
  await call(salaryCtl.deleteSalary, { params: { id: c.body._id } });
  assert.strictEqual(count('salaries'), 0); assert.strictEqual(FAKE.store.upiTransactions[c.body.upiTransactionId].linkedId, null);
});
test('income-type linking requires an incoming record (direction mismatch refused)', async () => {
  FAKE = createFakeFirestore();
  await FAKE.collection('salaries').doc('s1').set({ user: A, amount: 450, month: 'November', year: 2026 });
  const out = await svc.createUpi(FAKE, A, upi());
  await rejects(svc.linkUpi(FAKE, A, out.id, { type: 'income', targetId: 's1' }), 400);
});

// =============================================================================================
section('6. Bill payments');
const billDoc = { user: A, billName: 'Jio Fiber', amount: 999, category: 'Internet', dueDate: new Date().toISOString(), status: 'pending', recurring: 'none' };
test('REGRESSION: paying a bill without UPI details behaves as before', async () => {
  FAKE = createFakeFirestore({ bills: { b1: { ...billDoc } } });
  const r = await call(billCtl.markAsPaid, { params: { id: 'b1' }, body: { paymentMethod: 'UPI', paymentReference: 'free text' } });
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(count('upiTransactions'), 0); assert.strictEqual(count('expenses'), 1);
});
test('bill paid with UPI reference creates a linked expense + UPI record', async () => {
  FAKE = createFakeFirestore({ bills: { b1: { ...billDoc } } });
  const r = await call(billCtl.markAsPaid, { params: { id: 'b1' }, body: { paymentMethod: 'UPI', upi: { upiRef: 'BILL00000001', app: 'BHIM' } } });
  assert.strictEqual(r.statusCode, 200);
  const bill = FAKE.store.bills.b1; const exp = FAKE.store.expenses[bill.expenseId];
  assert.ok(exp.upiTransactionId); assert.strictEqual(FAKE.store.upiTransactions[exp.upiTransactionId].amount, 999);
  // reversing the payment removes the expense but keeps the UPI proof (unlinked)
  await call(billCtl.unmarkAsPaid, { params: { id: 'b1' } });
  assert.strictEqual(count('expenses'), 0); assert.strictEqual(FAKE.store.upiTransactions[exp.upiTransactionId].linkedId, null);
});
test('duplicate reference on bill payment -> 409 and bill stays UNPAID', async () => {
  FAKE = createFakeFirestore({ bills: { b1: { ...billDoc } } });
  await svc.createUpi(FAKE, A, upi({ upiRef: 'BILL00000001' }));
  const r = await call(billCtl.markAsPaid, { params: { id: 'b1' }, body: { paymentMethod: 'UPI', upi: { upiRef: 'BILL00000001' } } });
  assert.strictEqual(r.statusCode, 409); assert.strictEqual(FAKE.store.bills.b1.status, 'pending'); assert.strictEqual(count('expenses'), 0);
});

// =============================================================================================
section('7. Linking rules');
test('link a standalone record to a matching expense; paymentMethod becomes UPI; unlink restores', async () => {
  FAKE = createFakeFirestore();
  await FAKE.collection('expenses').doc('e1').set({ user: A, amount: 450, category: 'Grocery', paymentMethod: 'Cash' });
  const rec = await svc.createUpi(FAKE, A, upi());
  assert.deepStrictEqual((await svc.linkableTargets(FAKE, A, rec.id)).map((t) => t._id), ['e1']);
  await svc.linkUpi(FAKE, A, rec.id, { type: 'expense', targetId: 'e1' });
  assert.strictEqual(FAKE.store.expenses.e1.upiTransactionId, rec.id); assert.strictEqual(FAKE.store.expenses.e1.paymentMethod, 'UPI');
  assert.strictEqual((await svc.linkableTargets(FAKE, A, rec.id)).length, 0);
  await svc.unlinkUpi(FAKE, A, rec.id);
  assert.strictEqual(FAKE.store.expenses.e1.upiTransactionId, null); assert.strictEqual(FAKE.store.upiTransactions[rec.id].linkedId, null);
});
test('amount mismatch, double-linking and failed status are refused', async () => {
  FAKE = createFakeFirestore();
  await FAKE.collection('expenses').doc('e1').set({ user: A, amount: 451 });
  await FAKE.collection('expenses').doc('e2').set({ user: A, amount: 450 });
  const rec = await svc.createUpi(FAKE, A, upi());
  await rejects(svc.linkUpi(FAKE, A, rec.id, { type: 'expense', targetId: 'e1' }), 400);
  await svc.linkUpi(FAKE, A, rec.id, { type: 'expense', targetId: 'e2' });
  await rejects(svc.linkUpi(FAKE, A, rec.id, { type: 'expense', targetId: 'e1' }), 409);
  const other = await svc.createUpi(FAKE, A, upi({ upiRef: 'OTHER0000001' }));
  await rejects(svc.linkUpi(FAKE, A, other.id, { type: 'expense', targetId: 'e2' }), 409); // e2 already taken
  const failed = await svc.createUpi(FAKE, A, upi({ upiRef: 'FAILED000001', status: 'failed' }));
  await FAKE.collection('expenses').doc('e3').set({ user: A, amount: 450 });
  await rejects(svc.linkUpi(FAKE, A, failed.id, { type: 'expense', targetId: 'e3' }), 400);
});
test('linked record: amount is locked, cannot be marked failed, direction locked', async () => {
  FAKE = createFakeFirestore();
  const r = await call(upiCtl.create, { body: { ...upi(), alsoRecord: true } });
  await rejects(svc.updateUpi(FAKE, A, r.body._id, { amount: 1 }), 400);
  await rejects(svc.updateUpi(FAKE, A, r.body._id, { status: 'failed' }), 400);
  await rejects(svc.updateUpi(FAKE, A, r.body._id, { direction: 'incoming' }), 400);
  await svc.updateUpi(FAKE, A, r.body._id, { status: 'pending', notes: 'awaiting bank' });
  await svc.updateUpi(FAKE, A, r.body._id, { amount: 450 }); // unchanged amount is fine
});
test('deleting a linked UPI record clears the back-pointer but keeps the expense', async () => {
  FAKE = createFakeFirestore();
  const r = await call(upiCtl.create, { body: { ...upi(), alsoRecord: true } });
  const d = await call(upiCtl.remove, { params: { id: r.body._id } });
  assert.strictEqual(d.statusCode, 200); assert.strictEqual(count('upiTransactions'), 0);
  assert.strictEqual(count('expenses'), 1); assert.strictEqual(FAKE.store.expenses[r.body.linkedId].upiTransactionId, null);
});
test('linkTo on create links an existing expense atomically', async () => {
  FAKE = createFakeFirestore();
  await FAKE.collection('expenses').doc('e1').set({ user: A, amount: 450 });
  const r = await call(upiCtl.create, { body: { ...upi(), linkTo: { type: 'expense', id: 'e1' } } });
  assert.strictEqual(r.statusCode, 201); assert.strictEqual(FAKE.store.expenses.e1.upiTransactionId, r.body._id);
});

// =============================================================================================
section('8. Search, filter, sort, summary');
const seedMany = async () => {
  FAKE = createFakeFirestore();
  const mk = (o) => svc.createUpi(FAKE, A, upi(o));
  await mk({ upiRef: 'GPAY00000001', app: 'Google Pay', amount: 100, counterparty: 'Chai Stall', transactionAt: '2026-10-05T06:00:00Z' });
  await mk({ upiRef: 'PHPE00000002', app: 'PhonePe', amount: 2500, counterparty: 'Landlord', transactionAt: '2026-10-20T06:00:00Z' });
  await mk({ upiRef: 'PTM000000003', app: 'Paytm', amount: 300, status: 'pending', transactionAt: hoursAgo(5) });
  await mk({ upiRef: 'BHIM00000004', app: 'BHIM', amount: 50, status: 'failed', transactionAt: hoursAgo(4) });
  await mk({ upiRef: 'INC000000005', app: 'Google Pay', amount: 8000, direction: 'incoming', counterparty: 'Client Co', transactionAt: hoursAgo(3) });
};
test('search by transaction id (partial, case/space-insensitive) and by name', async () => {
  await seedMany();
  assert.strictEqual((await svc.listUpi(FAKE, A, { q: 'phpe00000002' })).total, 1);
  assert.strictEqual((await svc.listUpi(FAKE, A, { q: 'phpe 0000' })).total, 1);
  assert.strictEqual((await svc.listUpi(FAKE, A, { q: 'landlord' })).total, 1);
  assert.strictEqual((await svc.listUpi(FAKE, A, { q: 'nope' })).total, 0);
});
test('filters: direction (incoming/outgoing split), app, status, amount range, date range, linked', async () => {
  await seedMany();
  assert.strictEqual((await svc.listUpi(FAKE, A, { direction: 'incoming' })).total, 1);
  assert.strictEqual((await svc.listUpi(FAKE, A, { direction: 'outgoing' })).total, 4);
  assert.strictEqual((await svc.listUpi(FAKE, A, { app: 'Google Pay' })).total, 2);
  assert.strictEqual((await svc.listUpi(FAKE, A, { status: 'pending' })).total, 1);
  assert.strictEqual((await svc.listUpi(FAKE, A, { minAmount: '200', maxAmount: '3000' })).total, 2);
  assert.strictEqual((await svc.listUpi(FAKE, A, { from: '2026-10-01', to: '2026-10-10' })).total, 1);
  assert.strictEqual((await svc.listUpi(FAKE, A, { from: '2026-10-05', to: '2026-10-05' })).total, 1, 'inclusive single day');
  assert.strictEqual((await svc.listUpi(FAKE, A, { linked: 'yes' })).total, 0);
  assert.strictEqual((await svc.listUpi(FAKE, A, { direction: 'outgoing', status: 'success', app: 'PhonePe' })).total, 1, 'combined');
});
test('sorting and pagination', async () => {
  await seedMany();
  const byAmt = await svc.listUpi(FAKE, A, { sort: 'amount-desc' });
  assert.deepStrictEqual(byAmt.items.map((i) => i.amount), [8000, 2500, 300, 100, 50]);
  const p2 = await svc.listUpi(FAKE, A, { sort: 'amount-desc', limit: 2, page: 2 });
  assert.deepStrictEqual(p2.items.map((i) => i.amount), [300, 100]); assert.strictEqual(p2.total, 5);
});
test('summary: totals count SUCCESS only; pending/failed reported separately', async () => {
  await seedMany();
  const s = await svc.summaryUpi(FAKE, A);
  assert.strictEqual(s.totalPaid, 2600); assert.strictEqual(s.totalReceived, 8000);
  assert.strictEqual(s.pendingAmount, 300); assert.strictEqual(s.pendingCount, 1);
  assert.strictEqual(s.failedAmount, 50); assert.strictEqual(s.failedCount, 1); assert.strictEqual(s.totalCount, 5);
});

// =============================================================================================
section('9. Receipts & proof attachments (secure storage)');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'upi-'));
const KEY = Buffer.alloc(32, 7);
test('accepts JPG / PNG / PDF; detects type by content, ignores the client MIME/extension', async () => {
  const st = createReceiptStorage({ driver: localDriver(tmp()), key: null });
  const p = await st.save(A, { buffer: PNG, originalname: 'shot.jpg', mimetype: 'image/jpeg' });
  assert.strictEqual(p.mimeType, 'image/png');
  assert.strictEqual((await st.save(A, { buffer: JPG, originalname: 'a.png' })).mimeType, 'image/jpeg');
  assert.strictEqual((await st.save(A, { buffer: PDF, originalname: 'r.pdf' })).mimeType, 'application/pdf');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(20)]);
  assert.strictEqual((await st.save(A, { buffer: webp, originalname: 'a.webp' })).mimeType, 'image/webp');
});
test('rejects disguised / dangerous files (html, svg, exe, gif, empty, text)', async () => {
  const st = createReceiptStorage({ driver: localDriver(tmp()), key: null });
  const bad = {
    html: Buffer.from('<html><script>alert(1)</script></html>'), svg: Buffer.from('<svg onload="alert(1)"></svg>'),
    exe: Buffer.from('MZ\x90\x00\x03'), gif: Buffer.from('GIF89a......'), text: Buffer.from('just text'), empty: Buffer.alloc(0),
  };
  for (const [k, buf] of Object.entries(bad)) {
    await assert.rejects(st.save(A, { buffer: buf, originalname: `evil.png`, mimetype: 'image/png' }), (e) => e instanceof StorageError && [400, 415].includes(e.status), `should reject ${k}`);
  }
});
test('rejects files over 5 MB', async () => {
  const st = createReceiptStorage({ driver: localDriver(tmp()), key: null });
  await assert.rejects(st.save(A, { buffer: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), originalname: 'big.png' }), (e) => e.status === 413);
});
test('stored under a random private name per user; user file name is display-only and sanitised', async () => {
  const dir = tmp(); const st = createReceiptStorage({ driver: localDriver(dir), key: null });
  const m = await st.save(A, { buffer: PNG, originalname: '../../etc/passwd<script>.png' });
  assert.ok(m.storageKey.startsWith(`${A}/`)); assert.ok(!m.storageKey.includes('passwd'));
  assert.ok(!/[\\/<>]/.test(m.name), `display name sanitised: ${m.name}`);
  assert.ok(fs.existsSync(path.join(dir, m.storageKey)));
  if (process.platform !== 'win32') {
    assert.strictEqual(fs.statSync(path.join(dir, m.storageKey)).mode & 0o077, 0, 'file is owner-only');
  }
});
test('path traversal through the storage key is impossible', async () => {
  const drv = localDriver(tmp());
  await assert.rejects(drv.get('../../../etc/passwd'), (e) => e.status === 400);
  await assert.rejects(drv.put('../escape.txt', Buffer.from('x')), (e) => e.status === 400);
});
test('AES-256-GCM encryption at rest: ciphertext on disk, round-trips, tampering detected', async () => {
  const dir = tmp(); const st = createReceiptStorage({ driver: localDriver(dir), key: KEY });
  const m = await st.save(A, { buffer: PNG, originalname: 'x.png' });
  const onDisk = fs.readFileSync(path.join(dir, m.storageKey));
  assert.ok(!onDisk.equals(PNG) && !onDisk.includes(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'plaintext must not be on disk');
  assert.ok(m.iv && m.tag); assert.ok((await st.read(m)).equals(PNG));
  onDisk[5] ^= 0xff; fs.writeFileSync(path.join(dir, m.storageKey), onDisk);
  await assert.rejects(st.read(m), /integrity/);
  await assert.rejects(createReceiptStorage({ driver: localDriver(dir), key: null }).read(m), /UPI_RECEIPT_KEY/);
});
test('upload flow: attach 3, 4th refused with NO orphan file, preview/download, delete removes the file', async () => {
  FAKE = createFakeFirestore(); const dir = tmp();
  upiCtl.__setDeps({ storage: createReceiptStorage({ driver: localDriver(dir), key: KEY }) });
  const rec = await svc.createUpi(FAKE, A, upi());
  const files = () => fs.existsSync(path.join(dir, A)) ? fs.readdirSync(path.join(dir, A)).length : 0;
  let last;
  for (const [buf, name] of [[PNG, 'a.png'], [JPG, 'b.jpg'], [PDF, 'c.pdf']]) {
    last = await call(upiCtl.uploadAttachment, { params: { id: rec.id }, file: { buffer: buf, originalname: name } });
    assert.strictEqual(last.statusCode, 201);
  }
  assert.strictEqual(last.body.attachments.length, 3); assert.strictEqual(files(), 3);
  const fourth = await call(upiCtl.uploadAttachment, { params: { id: rec.id }, file: { buffer: PNG, originalname: 'd.png' } });
  assert.strictEqual(fourth.statusCode, 400); assert.strictEqual(files(), 3, 'rejected upload must not leave a file');

  const attId = last.body.attachments[0].id;
  const dl = await call(upiCtl.downloadAttachment, { params: { id: rec.id, attId } });
  assert.strictEqual(dl.statusCode, 200); assert.ok(dl.sent.equals(PNG));
  assert.strictEqual(dl.headers['X-Content-Type-Options'], 'nosniff'); assert.strictEqual(dl.headers['Cache-Control'], 'private, no-store');
  assert.ok(/sandbox/.test(dl.headers['Content-Security-Policy']));
  const del = await call(upiCtl.deleteAttachment, { params: { id: rec.id, attId } });
  assert.strictEqual(del.body.attachments.length, 2); assert.strictEqual(files(), 2);
  // deleting the whole record erases the remaining files
  await call(upiCtl.remove, { params: { id: rec.id } });
  assert.strictEqual(files(), 0);
});
test("another user cannot download, delete or upload to someone else's receipt", async () => {
  FAKE = createFakeFirestore(); const dir = tmp();
  upiCtl.__setDeps({ storage: createReceiptStorage({ driver: localDriver(dir), key: null }) });
  const rec = await svc.createUpi(FAKE, A, upi());
  const up = await call(upiCtl.uploadAttachment, { params: { id: rec.id }, file: { buffer: PNG, originalname: 'a.png' } });
  const attId = up.body.attachments[0].id;
  assert.strictEqual((await call(upiCtl.downloadAttachment, { user: { id: B }, params: { id: rec.id, attId } })).statusCode, 404);
  assert.strictEqual((await call(upiCtl.deleteAttachment, { user: { id: B }, params: { id: rec.id, attId } })).statusCode, 404);
  const before = fs.readdirSync(path.join(dir, A)).length;
  assert.strictEqual((await call(upiCtl.uploadAttachment, { user: { id: B }, params: { id: rec.id }, file: { buffer: PNG, originalname: 'z.png' } })).statusCode, 404);
  assert.ok(!fs.existsSync(path.join(dir, B)), 'B never gets a file stored against A');
  assert.strictEqual(fs.readdirSync(path.join(dir, A)).length, before);
});
test('upload with no file / bad content is a clean 4xx', async () => {
  FAKE = createFakeFirestore();
  upiCtl.__setDeps({ storage: createReceiptStorage({ driver: localDriver(tmp()), key: null }) });
  const rec = await svc.createUpi(FAKE, A, upi());
  assert.strictEqual((await call(upiCtl.uploadAttachment, { params: { id: rec.id } })).statusCode, 400);
  assert.strictEqual((await call(upiCtl.uploadAttachment, { params: { id: rec.id }, file: { buffer: Buffer.from('<html>'), originalname: 'a.png' } })).statusCode, 415);
});
test('NO automatic extraction: attachment code never touches OCR / text-extraction modules', () => {
  const src = ['../services/upi/receiptStorage.js', '../controllers/upiController.js', '../routes/upiRoutes.js']
    .map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\/\/.*$/gm, '')).join('\n');
  assert.ok(!/tesseract|ocrController|pdf-parse|pdfjs/i.test(src), 'receipt handling must not reference OCR/parsing');
});

// =============================================================================================
section('10. Reports (data, CSV safety)');
test('report: totals, monthly spending, grouped by app, pending/failed list, reference rows', async () => {
  await seedMany();
  const rep = reports.buildReport(await svc.fetchAll(FAKE, A));
  assert.strictEqual(rep.totals.totalPaid, 2600); assert.strictEqual(rep.totals.totalReceived, 8000);
  const oct = rep.monthly.find((m) => m.key === '2026-10'); assert.strictEqual(oct.paid, 2600 - 0); assert.strictEqual(oct.paidCount, 2);
  const gp = rep.byApp.find((a) => a.app === 'Google Pay'); assert.strictEqual(gp.paid, 100); assert.strictEqual(gp.received, 8000);
  assert.ok(!rep.byApp.some((a) => a.app === 'BHIM'), 'failed payments not counted in app totals');
  assert.deepStrictEqual(rep.attention.map((r) => r.rawStatus).sort(), ['failed', 'pending']);
  assert.strictEqual(rep.rows.length, 5); assert.ok(rep.rows.some((r) => r.reference === 'PHPE00000002'));
  assert.ok(/not verified/i.test(rep.notice), 'report states payments are user-entered, not verified');
});
test('report respects the date range', async () => {
  await seedMany();
  const rep = reports.buildReport(await svc.fetchAll(FAKE, A), { from: '2026-10-01', to: '2026-10-31' });
  assert.strictEqual(rep.rows.length, 2); assert.strictEqual(rep.totals.totalPaid, 2600);
});
test('CSV: escaping, header, and spreadsheet formula-injection neutralised', async () => {
  FAKE = createFakeFirestore();
  await svc.createUpi(FAKE, A, upi({ counterparty: '=HYPERLINK("http://evil","x")', notes: 'line1\nline2, "quoted"' }));
  await svc.createUpi(FAKE, A, upi({ upiRef: 'PLUS00000001', counterparty: '+cmd|calc', notes: '@SUM(A1)' }));
  const csv = reports.renderCsv(reports.buildReport(await svc.fetchAll(FAKE, A)));
  assert.ok(csv.startsWith('Date & Time (IST),Direction,Status,Amount (INR),UPI Reference / UTR'));
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"",""x"")"'), 'formula prefixed with a quote');
  assert.ok(csv.includes("'+cmd|calc") && csv.includes("'@SUM(A1)"));
  assert.ok(csv.includes('"line1\nline2, ""quoted"""'), 'newline/comma/quote escaped');
  assert.ok(!/(^|,)[=+@]/m.test(csv.split('\r\n').slice(1).join('\n').replace(/"[^"]*(?:""[^"]*)*"/g, '""')), 'no raw formula cell');
});
test('report endpoint: csv download headers + format validation + isolation', async () => {
  await seedMany(); await svc.createUpi(FAKE, B, upi({ upiRef: 'BBBBBB222222' }));
  const r = await call(upiCtl.report, { query: { format: 'csv' } });
  assert.strictEqual(r.statusCode, 200); assert.ok(/text\/csv/.test(r.headers['Content-Type'])); assert.ok(/attachment/.test(r.headers['Content-Disposition']));
  assert.ok(r.sent.includes('PHPE00000002') && !r.sent.includes('BBBBBB222222'));
  assert.strictEqual((await call(upiCtl.report, { query: { format: 'exe' } })).statusCode, 400);
  const j = await call(upiCtl.report, { query: { format: 'json' } }); assert.strictEqual(j.body.rows.length, 5);
});

// =============================================================================================
section('11. Route wiring (express/multer stubbed)');
test('every route is authenticated; static routes precede /:id; upload route is rate-limited', () => {
  const Module = require('module'); const orig = Module._load; const routes = [];
  const protectFn = function protect() {}; const routerObj = {};
  const reg = (method) => (p, ...h) => { routes.push({ method, path: p, handlers: h }); return routerObj; };
  ['get', 'post', 'put', 'delete'].forEach((m) => { routerObj[m] = reg(m); });
  routerObj.route = (p) => { const o = {}; ['get', 'post', 'put', 'delete'].forEach((m) => { o[m] = (...h) => { routes.push({ method: m, path: p, handlers: h }); return o; }; }); return o; };
  Module._load = function (req, ...rest) {
    if (req === 'express') return { Router: () => routerObj };
    if (req === 'multer') { const m = () => ({ single: () => () => {} }); m.memoryStorage = () => ({}); return m; }
    if (req.endsWith('middleware/authMiddleware')) return { protect: protectFn };
    return orig.call(this, req, ...rest);
  };
  try { delete require.cache[require.resolve('../routes/upiRoutes')]; require('../routes/upiRoutes'); } finally { Module._load = orig; }
  assert.ok(routes.length >= 14, `expected >=14 routes, got ${routes.length}`);
  routes.forEach((r) => assert.strictEqual(r.handlers[0], protectFn, `${r.method.toUpperCase()} ${r.path} must start with protect`));
  const idx = (p) => routes.findIndex((r) => r.path === p);
  ['/summary', '/report', '/check-reference'].forEach((p) => assert.ok(idx(p) >= 0 && idx(p) < idx('/:id'), `${p} must be registered before /:id`));
  const up = routes.find((r) => r.path === '/:id/attachments' && r.method === 'post'); assert.ok(up.handlers.length >= 4, 'protect + limiter + file receiver + handler');
});

// =============================================================================================
section('12. Migration 001 (integrity check + backfill)');
const { runMigration } = require('../migrations/001_upi_tracker');
// snapshot of document data only (the fake registers empty collections on first read, which is not a write)
const snapshot = () => JSON.stringify(Object.fromEntries(Object.entries(FAKE.store).filter(([, v]) => Object.keys(v).length)));
const legacyDb = () => createFakeFirestore({
  upiTransactions: {
    u1: { user: A, direction: 'outgoing', amount: 10, upiRef: 'LEGACY000001', upiRefNormalized: 'LEGACY000001', app: 'Paytm', status: 'success', transactionAt: hoursAgo(1) }, // missing defaults + lock
    u2: { user: A, direction: 'outgoing', amount: 20, upiRef: 'DUPE00000001', upiRefNormalized: 'DUPE00000001', source: 'manual', verification: 'user_entered', currency: 'INR', attachments: [], linkedType: null, linkedId: null },
    u3: { user: A, direction: 'outgoing', amount: 30, upiRef: 'DUPE00000001', upiRefNormalized: 'DUPE00000001', source: 'manual', verification: 'user_entered', currency: 'INR', attachments: [], linkedType: null, linkedId: null },
    u4: { user: A, direction: 'outgoing', amount: 40, source: 'manual', verification: 'user_entered', currency: 'INR', attachments: [], linkedType: 'expense', linkedId: 'gone' },
  },
  upiRefIndex: { stale_lock: { user: A, upiId: 'does-not-exist' } },
  expenses: { e1: { user: A, amount: 5, upiTransactionId: 'missing-record' }, e2: { user: A, amount: 6 }, e3: { user: A, amount: 7, note: 'old doc, never touched' } },
});
test('dry run reports problems but writes NOTHING', async () => {
  FAKE = legacyDb(); const before = snapshot();
  const r = await runMigration(FAKE, { apply: false });
  assert.strictEqual(snapshot(), before, 'dry run must not modify data');
  assert.strictEqual(r.backfilled, 1); assert.strictEqual(r.staleLocksRemoved, 1); assert.strictEqual(r.expensePointersCleared, 1);
  assert.strictEqual(r.recordsUnlinked, 1); assert.strictEqual(r.duplicateRefs.length, 1); assert.ok(r.indexCreated >= 2);
});
test('apply fixes safe issues, never deletes user records, leaves conflicts for a human', async () => {
  FAKE = legacyDb();
  await runMigration(FAKE, { apply: true });
  assert.strictEqual(count('upiTransactions'), 4, 'no UPI record deleted');
  assert.strictEqual(FAKE.store.upiTransactions.u1.source, 'manual'); assert.deepStrictEqual(FAKE.store.upiTransactions.u1.attachments, []);
  assert.ok(!FAKE.store.upiRefIndex.stale_lock);
  assert.strictEqual(FAKE.store.expenses.e1.upiTransactionId, null);
  assert.strictEqual(FAKE.store.upiTransactions.u4.linkedId, null);
  assert.deepStrictEqual(FAKE.store.expenses.e3, { user: A, amount: 7, note: 'old doc, never touched' }, 'unrelated legacy documents are untouched');
  assert.ok(await svc.findByReference(FAKE, A, 'LEGACY000001'), 'lock created for legacy record');
  await rejects(svc.createUpi(FAKE, A, upi({ upiRef: 'legacy000001' })), 409, 'DUPLICATE_REFERENCE');
});
test('migration is idempotent: a second apply changes nothing', async () => {
  FAKE = legacyDb(); await runMigration(FAKE, { apply: true });
  const snap = snapshot();
  const r2 = await runMigration(FAKE, { apply: true });
  assert.strictEqual(snapshot(), snap);
  assert.strictEqual(r2.backfilled + r2.indexCreated + r2.staleLocksRemoved + r2.expensePointersCleared + r2.recordsUnlinked, 0);
});

// =============================================================================================
section('13. Integration limitation & future-provider seam');
test('no provider is registered: nothing implies automatic verification or bank access', () => {
  const prov = require('../services/upi/providers');
  assert.deepStrictEqual(prov.listProviders(), []);
  assert.throws(() => prov.registerProvider({ id: 'manual', startConsent() {}, fetchTransactions() {}, revokeConsent() {} }), /reserved/);
  assert.throws(() => prov.registerProvider({ id: 'bank_x' }), /must implement/);
});
test('every stored record is user-entered; the client can never mark one as verified', async () => {
  FAKE = createFakeFirestore();
  const rec = await svc.createUpi(FAKE, A, { ...upi(), verification: 'bank_confirmed', source: 'account_aggregator' });
  assert.strictEqual(rec.data.verification, 'user_entered'); assert.strictEqual(rec.data.source, 'manual');
  const pub = await svc.getUpi(FAKE, A, rec.id); assert.strictEqual(pub.verification, 'user_entered');
});
test('UI + report copy states the data is user-entered and not verified (no "verified" claims)', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  assert.ok(/not verified/i.test(reports.NOTICE));
  const ui = ['frontend-react/src/components/PaymentMethodFields.jsx', 'frontend-react/src/components/UpiDetailDrawer.jsx', 'frontend-react/src/pages/UpiTransactions.jsx'].map(read).join('\n');
  assert.ok(/cannot verify UPI payments/i.test(ui) && /Not verified with any bank/i.test(ui));
  assert.ok(!/(payment|transaction)s? (is|are) verified|auto-?verif|bank[- ]verified|fetched from your bank/i.test(ui), 'UI must not claim verification');
});

// =============================================================================================
(async () => {
  let passed = 0; let failed = 0; const failures = [];
  console.log('='.repeat(64)); console.log('RUPEERISE UPI PAYMENT REFERENCE TRACKER: TEST SUITE'); console.log('='.repeat(64));
  for (const t of tests) {
    if (t.section) { console.log(`\n[${t.section}]`); continue; }
    try { await t.fn(); passed += 1; console.log(`  ✓ ${t.name}`); }
    catch (e) { failed += 1; failures.push({ name: t.name, e }); console.log(`  ✗ ${t.name}\n      ${String(e.message).split('\n')[0]}`); }
  }
  console.log(`\n${'='.repeat(64)}\n${passed} passed, ${failed} failed (${passed + failed} total)`);
  if (failed) { failures.forEach((f) => console.error(`\nFAIL: ${f.name}\n${f.e.stack}`)); process.exit(1); }
})();
