'use strict';

const crypto = require('crypto');

// Saves an imported row as an expense. The importRef key stops the same payment
// from being recorded twice when a user imports the same screenshot / statement / SMS again.

async function findExistingImport(db, userId, importRef) {
  if (!importRef) return null;
  const snap = await db.collection('expenses')
    .where('user', '==', userId)
    .where('importRef', '==', importRef)
    .limit(1)
    .get();
  return snap.empty ? null : { _id: snap.docs[0].id, ...snap.docs[0].data() };
}

async function recordImportedExpense(db, userId, item) {
  const importRef = item.importRef || ('imp:' + crypto.createHash('sha256').update(`${item.date}|${item.amount}|${item.description || ''}`).digest('hex').slice(0, 32));
  const existing = await findExistingImport(db, userId, importRef);
  if (existing) return { status: 'duplicate', expense: existing };

  const data = {
    user: userId,
    amount: Math.round(Number(item.amount) * 100) / 100,
    category: item.category || 'Other',
    description: String(item.description || '').slice(0, 500),
    date: item.date || new Date().toISOString().slice(0, 10),
    paymentMethod: item.paymentMethod || 'UPI',
    receiptUrl: null,
    expenseType: 'daily',
    isMonthly: false,
    importSource: item.importSource || 'import',
    importRef,
    createdAt: new Date().toISOString(),
  };
  const ref = await db.collection('expenses').add(data);
  return { status: 'imported', expense: { _id: ref.id, ...data } };
}

module.exports = { findExistingImport, recordImportedExpense };
