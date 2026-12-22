'use strict';

const assert = require('assert');
const { buildInsights } = require('../services/insightsService');

let passed = 0;
function test(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
  passed += 1;
}

console.log('=== Stage 5: Smart Spending Insights ===');

test('excludes transfers and handles refunds properly', () => {
  const res = buildInsights({
    expenses: [
      { amount: 500, category: 'Food', description: 'Swiggy', date: '2026-12-05' },
      { amount: -100, category: 'Food', description: 'Swiggy refund', date: '2026-12-06' },
      { amount: 5000, category: 'Transfer', isTransfer: true, date: '2026-12-07' },
    ],
    budget: { monthlyLimit: 1000 },
    now: new Date('2026-12-10T10:00:00Z'),
  });
  const text = res.insights.map((i) => i.message).join(' ');
  assert.ok(text.includes('400'));
  assert.ok(!text.includes('5,000'));
});

test('generates merchant spending, no-spend days, and savings insights', () => {
  const res = buildInsights({
    expenses: [
      { amount: 20, category: 'Travel', description: 'Paid to CUMTA', date: '2026-12-01' },
      { amount: 30, category: 'Travel', description: 'Paid to CUMTA', date: '2026-12-02' },
      { amount: 250, category: 'Snacks', description: 'Tea & Snacks', date: '2026-12-05' },
    ],
    now: new Date('2026-12-10T10:00:00Z'),
  });
  assert.ok(res.insights.some((i) => i.id === 'merchant-spend' && i.message.includes('CUMTA')));
  assert.ok(res.insights.some((i) => i.id === 'no-spend-days' && i.message.includes('recorded expenses')));
  assert.ok(res.insights.some((i) => i.id === 'potential-savings' && i.isEstimate === true));
});

test('zero baseline in lastMonth does not produce NaN or Infinity percentage', () => {
  const res = buildInsights({
    expenses: [{ amount: 1200, category: 'Food', description: 'Lunch', date: '2026-12-10' }],
    lastMonth: { expenses: [] },
    now: new Date('2026-12-15T10:00:00Z'),
  });
  const serialized = JSON.stringify(res);
  assert.ok(!serialized.includes('NaN'));
  assert.ok(!serialized.includes('Infinity'));
});

test('detects potential recurring payment from archived previous month', () => {
  const res = buildInsights({
    expenses: [{ amount: 499, category: 'Subscriptions', description: 'Paid to Netflix', date: '2026-12-05' }],
    lastMonth: { expenses: [{ amount: 499, category: 'Subscriptions', description: 'Paid to Netflix', date: '2026-11-05' }] },
    now: new Date('2026-12-10T10:00:00Z'),
  });
  const rec = res.insights.find((i) => i.id === 'recurring-check');
  assert.ok(rec);
  assert.strictEqual(rec.needsConfirmation, true);
});

test('detects unusually large expense without labeling it fraudulent', () => {
  const res = buildInsights({
    expenses: [
      { amount: 100, category: 'Snacks', description: 'Coffee', date: '2026-12-01' },
      { amount: 100, category: 'Snacks', description: 'Tea', date: '2026-12-02' },
      { amount: 100, category: 'Travel', description: 'Bus', date: '2026-12-03' },
      { amount: 2500, category: 'Shopping', description: 'Jacket', date: '2026-12-04' },
    ],
    now: new Date('2026-12-10T10:00:00Z'),
  });
  const unusual = res.insights.find((i) => i.id === 'unusual-spend');
  assert.ok(unusual);
  assert.ok(!/fraud/i.test(unusual.message));
});

console.log(`\nALL SMART INSIGHTS TESTS PASSED (${passed} tests)`);
