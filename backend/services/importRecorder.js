'use strict';

const crypto = require('crypto');
const {
  IMPORT_LOCK_COL,
  buildLockDocId,
  normalizeTransactionRef,
} = require('./duplicateTransactionService');

// Saves an imported row as an expense. Uses an atomic Firestore transaction lock
// (importLocks/{uid}_{hash}) so simultaneous imports of the same payment can never
// create duplicate expense records.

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
  const normRef = normalizeTransactionRef(item.upiRef || item.reference || '');
  const importRef = item.importRef
    || (normRef
      ? 'upi:' + crypto.createHash('sha256').update(`ref:${normRef}`).digest('hex').slice(0, 32)
      : 'imp:' + crypto.createHash('sha256').update(`${item.date}|${item.amount}|${item.description || ''}`).digest('hex').slice(0, 32));

  const lockRef = db.collection(IMPORT_LOCK_COL).doc(buildLockDocId(userId, importRef));

  const data = {
    user: userId,
    amount: Math.round(Number(item.amount) * 100) / 100,
    category: item.category || 'Other',
    ...(item.subcategory ? { subcategory: String(item.subcategory).slice(0, 60) } : {}),
    description: String(item.description || '').slice(0, 500),
    date: item.date || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
    paymentMethod: item.paymentMethod || 'UPI',
    ...(normRef ? { upiRef: normRef } : {}),
    receiptUrl: null,
    expenseType: 'daily',
    isMonthly: false,
    importSource: item.importSource || 'import',
    importRef,
    createdAt: new Date().toISOString(),
  };

  // Atomic check-and-create when runTransaction is available (real Firestore + fakeFirestore)
  if (typeof db.runTransaction === 'function') {
    const outcome = await db.runTransaction(async (t) => {
      const lockSnap = await t.get(lockRef);
      if (lockSnap.exists && lockSnap.data() && lockSnap.data().expenseId) {
        const expRef = db.collection('expenses').doc(lockSnap.data().expenseId);
        const expSnap = await t.get(expRef);
        if (expSnap.exists && expSnap.data().user === userId) {
          return { status: 'duplicate', expense: { _id: expSnap.id, ...expSnap.data() } };
        }
      }
      const newExpRef = db.collection('expenses').doc();
      t.set(newExpRef, data);
      t.set(lockRef, {
        user: userId,
        importRef,
        upiRef: normRef || null,
        expenseId: newExpRef.id,
        createdAt: data.createdAt,
      });
      return { status: 'imported', expense: { _id: newExpRef.id, ...data } };
    });

    if (outcome.status === 'duplicate') return outcome;

    // Double-check against legacy records created before lock docs existed
    const legacySnap = await db.collection('expenses')
      .where('user', '==', userId)
      .where('importRef', '==', importRef)
      .get();
    const others = legacySnap.docs.filter((d) => d.id !== outcome.expense._id);
    if (others.length > 0) {
      // Remove the newly added duplicate and point the lock to the original record
      try {
        await db.collection('expenses').doc(outcome.expense._id).delete();
        await lockRef.set({
          user: userId,
          importRef,
          upiRef: normRef || null,
          expenseId: others[0].id,
          createdAt: data.createdAt,
        });
      } catch {
        // best effort cleanup
      }
      return { status: 'duplicate', expense: { _id: others[0].id, ...others[0].data() } };
    }

    return outcome;
  }

  // Fallback for minimal db mocks without runTransaction
  const existing = await findExistingImport(db, userId, importRef);
  if (existing) return { status: 'duplicate', expense: existing };

  const ref = await db.collection('expenses').add(data);
  return { status: 'imported', expense: { _id: ref.id, ...data } };
}

module.exports = { findExistingImport, recordImportedExpense };
