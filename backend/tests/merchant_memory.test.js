'use strict';

const assert = require('assert');
const { createFakeFirestore } = require('./helpers/fakeFirestore');
const {
  learnMerchantCategory,
  unlearnMerchantCategory,
  suggestMerchantCategory,
  listMerchantMemories,
  deleteMerchantMemory,
  clearAllMerchantMemories,
  setAutoSuggestEnabled,
} = require('../services/merchantMemoryService');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ok  ${name}`);
  passed += 1;
}

(async () => {
  console.log('=== Stage 3: Smart Merchant Memory ===');

  await test('learns multiple subcategories (Train and Bus) for the same merchant without locking', async () => {
    const db = createFakeFirestore();
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Train', date: '2026-12-10' });
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Bus', date: '2026-12-11' });
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Train', date: '2026-12-12' });
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Bus', date: '2026-12-13' });

    const sug = await suggestMerchantCategory(db, 'userA', { merchant: 'CUMTA' });
    assert.strictEqual(sug.suggestedCategory, 'Travel');
    assert.strictEqual(sug.suggestedSubcategory, '');
    assert.strictEqual(sug.needsSubcategoryConfirmation, true);
    assert.ok(sug.subcategories.includes('Bus'));
    assert.ok(sug.subcategories.includes('Train'));
  });

  await test('explicit receipt keyword overrides ambiguity (Bus Ticket -> Travel/Bus)', async () => {
    const db = createFakeFirestore();
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Train' });
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Bus' });

    const busSug = await suggestMerchantCategory(db, 'userA', { merchant: 'CUMTA', receiptText: 'Paid ₹15 to CUMTA Bus Ticket' });
    assert.strictEqual(busSug.suggestedCategory, 'Travel');
    assert.strictEqual(busSug.suggestedSubcategory, 'Bus');
    assert.strictEqual(busSug.source, 'keyword');

    const trainSug = await suggestMerchantCategory(db, 'userA', { merchant: 'CUMTA', receiptText: 'Paid ₹10 to CUMTA Train Ticket' });
    assert.strictEqual(trainSug.suggestedCategory, 'Travel');
    assert.strictEqual(trainSug.suggestedSubcategory, 'Train');
    assert.strictEqual(trainSug.source, 'keyword');
  });

  await test('user correction adds new category without deleting previous valid associations', async () => {
    const db = createFakeFirestore();
    await learnMerchantCategory(db, 'userA', { merchant: 'Amazon', category: 'Shopping', subcategory: '' });
    await learnMerchantCategory(db, 'userA', { merchant: 'Amazon', category: 'Education', subcategory: '' });
    const sug = await suggestMerchantCategory(db, 'userA', { merchant: 'Amazon' });
    assert.ok(sug.categories.includes('Shopping'));
    assert.ok(sug.categories.includes('Education'));
  });

  await test('unlearning on edit/delete adjusts counts without double counting', async () => {
    const db = createFakeFirestore();
    await learnMerchantCategory(db, 'userA', { merchant: 'Canteen', category: 'Snacks', subcategory: '' });
    await unlearnMerchantCategory(db, 'userA', { merchant: 'Canteen', category: 'Snacks', subcategory: '' });
    const sug = await suggestMerchantCategory(db, 'userA', { merchant: 'Canteen' });
    assert.strictEqual(sug.suggestedCategory, null);
  });

  await test('deleting merchant memory does not delete expenses and respects user isolation', async () => {
    const db = createFakeFirestore({
      expenses: {
        exp1: { user: 'userA', amount: 10, description: 'Paid to CUMTA', category: 'Travel', date: '2026-12-22' },
      },
    });
    const memA = await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Train' });
    await learnMerchantCategory(db, 'userB', { merchant: 'CUMTA', category: 'Other', subcategory: '' });

    const blocked = await deleteMerchantMemory(db, 'userB', memA._id);
    assert.strictEqual(blocked, false);

    const deleted = await deleteMerchantMemory(db, 'userA', memA._id);
    assert.strictEqual(deleted, true);
    assert.strictEqual((await listMerchantMemories(db, 'userA')).length, 0);
    assert.strictEqual((await listMerchantMemories(db, 'userB')).length, 1);
    assert.ok(db.store.expenses.exp1);
  });

  await test('disable auto-suggestions returns disabled state', async () => {
    const db = createFakeFirestore();
    await learnMerchantCategory(db, 'userA', { merchant: 'CUMTA', category: 'Travel', subcategory: 'Bus' });
    await setAutoSuggestEnabled(db, 'userA', false);
    const sug = await suggestMerchantCategory(db, 'userA', { merchant: 'CUMTA' });
    assert.strictEqual(sug.enabled, false);
    assert.strictEqual(sug.suggestedCategory, null);

    const cleared = await clearAllMerchantMemories(db, 'userA');
    assert.strictEqual(cleared, 1);
  });

  console.log(`\nALL MERCHANT MEMORY TESTS PASSED (${passed} tests)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
