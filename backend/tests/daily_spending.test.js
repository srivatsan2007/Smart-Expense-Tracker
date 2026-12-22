'use strict';

const assert = require('assert');
const { calculateDailySpendingLimit } = require('../services/dailySpendingService');

let passed = 0;
function test(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
  passed += 1;
}

console.log('=== Stage 4: Daily Spending Limit ===');

test('normal budget matches example calculation', () => {
  const res = calculateDailySpendingLimit({
    monthlyBudget: 10000,
    expenses: [{ amount: 6200, date: '2026-12-10', category: 'Grocery' }],
    now: new Date('2026-12-20T06:00:00Z'), // Dec 20 IST -> 12 days remaining incl. today
  });
  assert.strictEqual(res.monthlyBudget, 10000);
  assert.strictEqual(res.amountSpent, 6200);
  assert.strictEqual(res.remainingBudget, 3800);
  assert.strictEqual(res.daysRemaining, 12);
  assert.strictEqual(res.dailySpendingLimit, 316.67);
  assert.strictEqual(res.includesToday, true);
  assert.strictEqual(res.utilizationPercent, 62);
});

test('handles overspending and returns zero daily limit without negative division', () => {
  const res = calculateDailySpendingLimit({
    monthlyBudget: 5000,
    expenses: [{ amount: 6200, date: '2026-12-15', category: 'Shopping' }],
    now: new Date('2026-12-20T06:00:00Z'),
  });
  assert.strictEqual(res.isOverspent, true);
  assert.strictEqual(res.overspentAmount, 1200);
  assert.strictEqual(res.dailySpendingLimit, 0);
  assert.ok(res.alerts.some((a) => a.type === 'budget_100'));
});

test('zero remaining days avoids division by zero', () => {
  const res = calculateDailySpendingLimit({
    monthlyBudget: 5000,
    expenses: [{ amount: 1000, date: '2026-12-15', category: 'Food' }],
    now: new Date('2026-12-31T06:00:00Z'),
    overrideDaysRemaining: 0,
  });
  assert.strictEqual(res.daysRemaining, 0);
  assert.strictEqual(res.dailySpendingLimit, 0);
});

test('month-end date (Dec 31) gives 1 remaining day including today', () => {
  const res = calculateDailySpendingLimit({
    monthlyBudget: 5000,
    expenses: [{ amount: 4200, date: '2026-12-20', category: 'Rent' }],
    now: new Date('2026-12-31T06:00:00Z'),
  });
  assert.strictEqual(res.daysRemaining, 1);
  assert.strictEqual(res.dailySpendingLimit, 800);
});

test('excludes transfers and avoids double-counting paid/recorded bills', () => {
  const res = calculateDailySpendingLimit({
    monthlyBudget: 10000,
    expenses: [
      { amount: 2000, date: '2026-12-05', category: 'Rent', billId: 'bill1' },
      { amount: 3000, date: '2026-12-06', category: 'Transfer', isTransfer: true },
    ],
    upcomingBills: [
      { _id: 'bill1', amount: 2000, dueDate: '2026-12-25', paid: false },
      { _id: 'bill2', amount: 1000, dueDate: '2026-12-28', paid: false },
    ],
    now: new Date('2026-12-20T06:00:00Z'),
  });
  assert.strictEqual(res.amountSpent, 2000);
  assert.strictEqual(res.upcomingBillsTotal, 1000);
  assert.strictEqual(res.remainingBudget, 7000);
});

test('triggers daily exceeded alert when today spend > daily limit', () => {
  const res = calculateDailySpendingLimit({
    monthlyBudget: 10000,
    expenses: [
      { amount: 6000, date: '2026-12-10', category: 'Shopping' },
      { amount: 500, date: '2026-12-20', category: 'Snacks' },
    ],
    now: new Date('2026-12-20T06:00:00Z'),
  });
  assert.ok(res.alerts.some((a) => a.type === 'daily_exceeded'));
});

console.log(`\nALL DAILY SPENDING LIMIT TESTS PASSED (${passed} tests)`);
