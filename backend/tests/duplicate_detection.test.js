'use strict';

const assert = require('assert');
const { createFakeFirestore } = require('./helpers/fakeFirestore');
const {
  normalizeTransactionRef,
  buildImportRef,
  checkDuplicateUpiTransaction,
  buildDuplicateMessage,
} = require('../services/duplicateTransactionService');
const { recordImportedExpense } = require('../services/importRecorder');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ok  ${name}`);
  passed += 1;
}

(async () => {
  console.log('=== Stage 2: Duplicate UPI Transaction Detection ===');

  await test('same screenshot/reference imported twice is blocked as duplicate', async () => {
    const db = createFakeFirestore();
    const ref = '6123 4567 8901';
    const normRef = normalizeTransactionRef(ref);
    assert.strictEqual(normRef, '612345678901');

    const first = await recordImportedExpense(db, 'userA', {
      amount: 10,
      category: 'Travel',
      description: 'Paid to CUMTA',
      date: '2026-12-22',
      paymentMethod: 'UPI',
      upiRef: normRef,
      importRef: buildImportRef(normRef),
      importSource: 'upi_screenshot',
    });
    assert.strictEqual(first.status, 'imported');

    const check = await checkDuplicateUpiTransaction(db, 'userA', {
      reference: '6123-4567-8901',
      amount: 10,
      merchant: 'CUMTA',
      date: '2026-12-22',
    });
    assert.strictEqual(check.status, 'duplicate');
    assert.strictEqual(check.matchType, 'reference');
    assert.strictEqual(check.existing.amount, 10);
    const msg = buildDuplicateMessage(check.existing);
    assert.ok(msg.includes('Transaction already recorded'));
    assert.ok(msg.includes('₹10'));
    assert.ok(msg.includes('CUMTA'));
    assert.ok(msg.includes('612345678901'));
  });

  await test('two genuine payments with identical amount/merchant/date but different refs are allowed', async () => {
    const db = createFakeFirestore();
    const r1 = await recordImportedExpense(db, 'userA', {
      amount: 10,
      category: 'Travel',
      description: 'Paid to CUMTA',
      date: '2026-12-22',
      upiRef: '111122223333',
      importRef: buildImportRef('111122223333'),
    });
    const check2 = await checkDuplicateUpiTransaction(db, 'userA', {
      reference: '444455556666',
      amount: 10,
      merchant: 'CUMTA',
      date: '2026-12-22',
    });
    assert.strictEqual(r1.status, 'imported');
    assert.strictEqual(check2.status, 'clear');

    const r2 = await recordImportedExpense(db, 'userA', {
      amount: 10,
      category: 'Travel',
      description: 'Paid to CUMTA',
      date: '2026-12-22',
      upiRef: '444455556666',
      importRef: buildImportRef('444455556666'),
    });
    assert.strictEqual(r2.status, 'imported');
    assert.strictEqual(Object.keys(db.store.expenses).length, 2);
  });

  await test('missing transaction ID flags matching amount+merchant+date as possible_duplicate (never auto-blocked)', async () => {
    const db = createFakeFirestore();
    await recordImportedExpense(db, 'userA', {
      amount: 25,
      category: 'Travel',
      description: 'Paid to CUMTA',
      date: '2026-12-22',
      importRef: buildImportRef('', { date: '2026-12-22', amount: 25, merchant: 'CUMTA' }),
    });
    const check = await checkDuplicateUpiTransaction(db, 'userA', {
      reference: '',
      amount: 25,
      merchant: 'CUMTA',
      date: '2026-12-22',
    });
    assert.strictEqual(check.status, 'possible_duplicate');
    assert.strictEqual(check.matchType, 'heuristic');
    const msg = buildDuplicateMessage(check.existing, { possible: true });
    assert.ok(msg.includes('Possible duplicate transaction'));
  });

  await test('concurrent imports of the same transaction ID record exactly once atomically', async () => {
    const db = createFakeFirestore();
    const ref = '999988887777';
    const importRef = buildImportRef(ref);
    const results = await Promise.all([
      recordImportedExpense(db, 'userA', { amount: 150, description: 'Paid to Tea Shop', date: '2026-12-22', upiRef: ref, importRef }),
      recordImportedExpense(db, 'userA', { amount: 150, description: 'Paid to Tea Shop', date: '2026-12-22', upiRef: ref, importRef }),
      recordImportedExpense(db, 'userA', { amount: 150, description: 'Paid to Tea Shop', date: '2026-12-22', upiRef: ref, importRef }),
    ]);
    const importedCount = results.filter((r) => r.status === 'imported').length;
    const dupCount = results.filter((r) => r.status === 'duplicate').length;
    assert.strictEqual(importedCount, 1);
    assert.strictEqual(dupCount, 2);
    assert.strictEqual(Object.keys(db.store.expenses).length, 1);
  });

  await test('same transaction ID from different users is isolated', async () => {
    const db = createFakeFirestore();
    const ref = '555566667777';
    const importRef = buildImportRef(ref);
    const a = await recordImportedExpense(db, 'userA', { amount: 50, description: 'Paid to Shop', date: '2026-12-22', upiRef: ref, importRef });
    const checkB = await checkDuplicateUpiTransaction(db, 'userB', { reference: ref, amount: 50, merchant: 'Shop', date: '2026-12-22' });
    const b = await recordImportedExpense(db, 'userB', { amount: 50, description: 'Paid to Shop', date: '2026-12-22', upiRef: ref, importRef });
    assert.strictEqual(a.status, 'imported');
    assert.strictEqual(checkB.status, 'clear');
    assert.strictEqual(b.status, 'imported');
    assert.strictEqual(Object.keys(db.store.expenses).length, 2);
  });

  await test('previously archived transactions are detected as duplicates', async () => {
    const db = createFakeFirestore({
      monthlyArchives: {
        userA_2026_11: {
          user: 'userA',
          key: '2026-11',
          expenses: [{
            _id: 'old_exp_1',
            amount: 10,
            description: 'Paid to CUMTA',
            date: '2026-11-15',
            upiRef: '777788889999',
            importRef: buildImportRef('777788889999'),
          }],
        },
      },
    });
    const check = await checkDuplicateUpiTransaction(db, 'userA', {
      reference: '7777 8888 9999',
      amount: 10,
      merchant: 'CUMTA',
      date: '2026-11-15',
    });
    assert.strictEqual(check.status, 'duplicate');
    assert.strictEqual(check.existing.archived, true);
    assert.strictEqual(check.existing.archivedMonth, '2026-11');
  });

  console.log(`\nALL DUPLICATE DETECTION TESTS PASSED (${passed} tests)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
