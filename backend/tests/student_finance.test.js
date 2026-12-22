'use strict';

const assert = require('assert');
const { createFakeFirestore } = require('./helpers/fakeFirestore');
const {
  getStudentSettings,
  updateStudentSettings,
  addPocketMoneyEntry,
  getPocketMoneySummary,
  createCollegeFee,
  listCollegeFees,
  deleteCollegeFee,
  buildSemesterReport,
} = require('../services/studentFinanceService');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ok  ${name}`);
  passed += 1;
}

(async () => {
  console.log('=== Stage 6: Student Finance Mode ===');

  await test('existing users default to student mode disabled', async () => {
    const db = createFakeFirestore();
    const s = await getStudentSettings(db, 'legacyUser');
    assert.strictEqual(s.enabled, false);
    assert.ok(s.categories.length >= 16);
  });

  await test('enable student mode, customize categories, and save budgets', async () => {
    const db = createFakeFirestore();
    const updated = await updateStudentSettings(db, 'student1', {
      enabled: true,
      budgets: { weeklyLimit: 1000, monthlyLimit: 4000, semesterLimit: 20000, categoryLimits: [{ category: 'Snacks', limit: 500 }] },
      semester: { name: 'Odd Sem 2026', startDate: '2026-07-01', endDate: '2026-12-31' },
    });
    assert.strictEqual(updated.enabled, true);
    assert.strictEqual(updated.budgets.weeklyLimit, 1000);
    assert.strictEqual(updated.budgets.semesterLimit, 20000);
    assert.strictEqual(updated.semester.name, 'Odd Sem 2026');
  });

  await test('pocket money tracker avoids duplicate allowance entries via sourceKey', async () => {
    const db = createFakeFirestore();
    const first = await addPocketMoneyEntry(db, 'student1', {
      type: 'monthly',
      amount: 5000,
      date: '2026-12-01',
      sourceKey: 'allowance-2026-12',
    });
    const second = await addPocketMoneyEntry(db, 'student1', {
      type: 'monthly',
      amount: 5000,
      date: '2026-12-01',
      sourceKey: 'allowance-2026-12',
    });
    assert.strictEqual(first.duplicate, false);
    assert.strictEqual(second.duplicate, true);
    const summary = await getPocketMoneySummary(db, 'student1', [
      { amount: 1200, date: '2026-12-10' },
    ], new Date('2026-12-22T06:00:00Z'));
    assert.strictEqual(summary.monthAllowance, 5000);
    assert.strictEqual(summary.remainingAllowance, 3800);
  });

  await test('college fee reminders are user-scoped and deletable', async () => {
    const db = createFakeFirestore();
    const fee = await createCollegeFee(db, 'student1', {
      name: 'Semester 5 Tuition',
      amount: 25000,
      dueDate: '2027-01-15',
      status: 'pending',
    });
    assert.strictEqual((await listCollegeFees(db, 'student1')).length, 1);
    assert.strictEqual((await listCollegeFees(db, 'student2')).length, 0);
    assert.strictEqual(await deleteCollegeFee(db, 'student2', fee._id), false);
    assert.strictEqual(await deleteCollegeFee(db, 'student1', fee._id), true);
  });

  await test('semester report aggregates transport, food, education and remaining budget', async () => {
    const report = buildSemesterReport({
      expenses: [
        { amount: 300, category: 'Travel', subcategory: 'Bus', date: '2026-08-10' },
        { amount: 500, category: 'Snacks', description: 'College canteen', date: '2026-09-12' },
        { amount: 1200, category: 'Education', description: 'Books', date: '2026-10-01' },
        { amount: 900, category: 'Travel', date: '2025-12-01' }, // outside semester
      ],
      semester: { name: 'Sem 2026', startDate: '2026-07-01', endDate: '2026-12-31' },
      semesterLimit: 10000,
    });
    assert.strictEqual(report.totalSemesterExpenses, 2000);
    assert.strictEqual(report.transportExpenses, 300);
    assert.strictEqual(report.foodExpenses, 500);
    assert.strictEqual(report.educationExpenses, 1200);
    assert.strictEqual(report.remainingBudget, 8000);
    assert.strictEqual(report.transactionCount, 3);
  });

  console.log(`\nALL STUDENT FINANCE TESTS PASSED (${passed} tests)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
