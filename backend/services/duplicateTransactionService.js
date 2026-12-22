'use strict';

const crypto = require('crypto');

const IMPORT_LOCK_COL = 'importLocks';

function normalizeTransactionRef(rawRef) {
  if (!rawRef) return '';
  return String(rawRef)
    .toUpperCase()
    .replace(/[\s\-_.:/]+/g, '')
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

function normalizeMerchantName(name) {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/^(paid\s+to|sent\s+to|transferred\s+to|money\s+sent\s+to)\s+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildImportRef(reference, fallback = {}) {
  const normRef = normalizeTransactionRef(reference);
  if (normRef) {
    return 'upi:' + crypto.createHash('sha256').update(`ref:${normRef}`).digest('hex').slice(0, 32);
  }
  const date = String(fallback.date || '').trim();
  const amount = Math.round(Number(fallback.amount || 0) * 100) / 100;
  const merchant = normalizeMerchantName(fallback.merchant || fallback.description || '');
  return 'upi:' + crypto.createHash('sha256').update(`h:${date}|${amount}|${merchant}`).digest('hex').slice(0, 32);
}

function buildLockDocId(userId, importRef) {
  const safeUser = String(userId || '').replace(/[^A-Za-z0-9_-]/g, '_');
  const hash = crypto.createHash('sha256').update(`${safeUser}:${importRef}`).digest('hex').slice(0, 40);
  return `${safeUser}_${hash}`;
}

function buildRefIndexDocId(userId, normalizedRef) {
  return `${userId}_${crypto.createHash('sha256').update(normalizedRef).digest('hex').slice(0, 40)}`;
}

function extractDisplayMerchant(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/^(paid\s+to|sent\s+to|transferred\s+to|money\s+sent\s+to)\s+/i, '')
    .trim();
}

function formatExpenseSummary(id, doc, extra = {}) {
  return {
    _id: id,
    amount: doc.amount,
    category: doc.category || 'Other',
    description: doc.description || '',
    merchant: doc.merchant || extractDisplayMerchant(doc.description || ''),
    date: doc.date || null,
    paymentMethod: doc.paymentMethod || 'UPI',
    upiRef: doc.upiRef || extra.upiRef || null,
    archived: Boolean(doc.archived),
    archivedMonth: doc.archivedMonth || null,
    createdAt: doc.createdAt || null,
  };
}

/**
 * Checks if a UPI payment is already recorded (or possibly duplicated) for the user.
 * - Uses normalized transaction ID / UTR as the primary duplicate key (active + archived + upiRefIndex).
 * - Never treats two payments with a transaction ID as duplicates just because amount & merchant match.
 * - When transaction ID is missing, checks amount + normalized merchant + date ONLY to flag a possible duplicate.
 */
async function checkDuplicateUpiTransaction(db, userId, input = {}) {
  if (!db || !userId) return { status: 'clear', matchType: null, existing: null };

  const normRef = normalizeTransactionRef(input.reference);
  const amount = Math.round(Number(input.amount || 0) * 100) / 100;
  const date = String(input.date || '').trim();
  const normMerchant = normalizeMerchantName(input.merchant || input.description || '');

  // 1. Exact transaction ID / UTR match (primary key)
  if (normRef) {
    const importRef = buildImportRef(normRef);

    // 1a. Check expenses collection by importRef (covers both active and archived expenses)
    const expSnap = await db.collection('expenses')
      .where('user', '==', userId)
      .where('importRef', '==', importRef)
      .limit(1)
      .get();
    if (!expSnap.empty) {
      const d = expSnap.docs[0];
      return {
        status: 'duplicate',
        matchType: 'reference',
        reference: normRef,
        existing: formatExpenseSummary(d.id, d.data(), { upiRef: normRef }),
      };
    }

    // 1b. Check expenses collection by direct normalized upiRef
    const allUserExp = await db.collection('expenses')
      .where('user', '==', userId)
      .get();
    for (const d of allUserExp.docs) {
      const data = d.data() || {};
      const existingRef = normalizeTransactionRef(data.upiRef || data.reference || '');
      if (existingRef && existingRef === normRef) {
        return {
          status: 'duplicate',
          matchType: 'reference',
          reference: normRef,
          existing: formatExpenseSummary(d.id, data, { upiRef: normRef }),
        };
      }
    }

    // 1c. Check upiRefIndex (catches manually entered UPI tracker records, active or linked to archived)
    const idxSnap = await db.collection('upiRefIndex').doc(buildRefIndexDocId(userId, normRef)).get();
    if (idxSnap.exists && idxSnap.data() && idxSnap.data().upiId) {
      const upiSnap = await db.collection('upiTransactions').doc(idxSnap.data().upiId).get();
      if (upiSnap.exists && upiSnap.data().user === userId) {
        const upi = upiSnap.data();
        if (upi.linkedType === 'expense' && upi.linkedId) {
          const linkedSnap = await db.collection('expenses').doc(upi.linkedId).get();
          if (linkedSnap.exists && linkedSnap.data().user === userId) {
            return {
              status: 'duplicate',
              matchType: 'reference',
              reference: normRef,
              existing: formatExpenseSummary(linkedSnap.id, linkedSnap.data(), { upiRef: normRef }),
            };
          }
        }
        return {
          status: 'duplicate',
          matchType: 'reference',
          reference: normRef,
          existing: {
            _id: upiSnap.id,
            amount: upi.amount,
            category: upi.category || 'Other',
            description: upi.counterparty ? `Paid to ${upi.counterparty}` : 'UPI payment',
            merchant: upi.counterparty || '',
            date: upi.transactionAt ? String(upi.transactionAt).slice(0, 10) : null,
            paymentMethod: 'UPI',
            upiRef: upi.upiRef || normRef,
            archived: false,
            createdAt: upi.createdAt || null,
          },
        };
      }
    }

    // 1d. Check monthlyArchives snapshots in case an expense was purged from active collection
    const archSnap = await db.collection('monthlyArchives')
      .where('user', '==', userId)
      .get();
    for (const ad of archSnap.docs) {
      const arch = ad.data() || {};
      const list = Array.isArray(arch.expenses) ? arch.expenses : [];
      for (const e of list) {
        const eRef = normalizeTransactionRef(e.upiRef || e.reference || '');
        if ((e.importRef && e.importRef === importRef) || (eRef && eRef === normRef)) {
          return {
            status: 'duplicate',
            matchType: 'reference',
            reference: normRef,
            existing: formatExpenseSummary(e._id || e.id || `${ad.id}-arch`, { ...e, archived: true, archivedMonth: arch.key || ad.id }, { upiRef: normRef }),
          };
        }
      }
    }

    return { status: 'clear', matchType: null, existing: null };
  }

  // 2. Missing transaction ID: ONLY flag as possible duplicate when amount, recipient and date match
  if (amount > 0 && date && normMerchant) {
    const expSnap = await db.collection('expenses')
      .where('user', '==', userId)
      .get();
    for (const d of expSnap.docs) {
      const data = d.data() || {};
      const eAmt = Math.round(Number(data.amount || 0) * 100) / 100;
      const eDate = String(data.date || '').slice(0, 10);
      const eMerch = normalizeMerchantName(data.merchant || data.description || '');
      if (eAmt === amount && eDate === date && eMerch && eMerch === normMerchant) {
        return {
          status: 'possible_duplicate',
          matchType: 'heuristic',
          existing: formatExpenseSummary(d.id, data),
        };
      }
    }

    const archSnap = await db.collection('monthlyArchives')
      .where('user', '==', userId)
      .get();
    for (const ad of archSnap.docs) {
      const arch = ad.data() || {};
      const list = Array.isArray(arch.expenses) ? arch.expenses : [];
      for (const e of list) {
        const eAmt = Math.round(Number(e.amount || 0) * 100) / 100;
        const eDate = String(e.date || '').slice(0, 10);
        const eMerch = normalizeMerchantName(e.merchant || e.description || '');
        if (eAmt === amount && eDate === date && eMerch && eMerch === normMerchant) {
          return {
            status: 'possible_duplicate',
            matchType: 'heuristic',
            existing: formatExpenseSummary(e._id || e.id || `${ad.id}-arch`, { ...e, archived: true, archivedMonth: arch.key || ad.id }),
          };
        }
      }
    }
  }

  return { status: 'clear', matchType: null, existing: null };
}

/**
 * Formats the user-facing duplicate warning payload.
 */
function buildDuplicateMessage(existing, { possible = false } = {}) {
  const amt = existing && Number.isFinite(Number(existing.amount)) ? `₹${existing.amount}` : '';
  const recip = existing && (existing.merchant || existing.description || '').replace(/^Paid to /i, '');
  const title = possible ? 'Possible duplicate transaction' : 'Transaction already recorded';
  const parts = [title];
  if (amt) parts.push(`Amount: ${amt}`);
  if (recip) parts.push(`Recipient: ${recip}`);
  if (existing && existing.date) parts.push(`Date: ${existing.date}`);
  if (existing && existing.upiRef) parts.push(`Transaction ID: ${existing.upiRef}`);
  return parts.join(' • ');
}

module.exports = {
  IMPORT_LOCK_COL,
  normalizeTransactionRef,
  normalizeMerchantName,
  buildImportRef,
  buildLockDocId,
  checkDuplicateUpiTransaction,
  buildDuplicateMessage,
};
