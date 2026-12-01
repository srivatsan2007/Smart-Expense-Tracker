'use strict';

// UPI payment-reference tracker: persistence + business rules.
//
// Collections (Firestore):
//   upiTransactions/{autoId}              one document per user-recorded UPI payment
//   upiRefIndex/{uid}_{sha256(ref)[:40]}  uniqueness lock so the same reference can never be stored twice
//                                         per user, even when two requests race (written in a transaction)
//   expenses / salaries                   gain optional `upiTransactionId` (additive; old docs untouched)
//
// Every record is `source: 'manual'` and `verification: 'user_entered'`. Nothing here talks to a bank
// or to the UPI network. A future, authorised integration would write records with a different `source`
// (e.g. 'account_aggregator') and `verification: 'bank_confirmed'` through the same service.
//
// All functions take the Firestore instance as the first argument (same convention as monthlyRollover.js)
// so they can be tested with an in-memory fake.

const crypto = require('crypto');
const { validateUpiInput, normalizeReference } = require('./validation');
const { monthKeyOfDate } = require('../monthUtils');

const COL = 'upiTransactions';
const INDEX_COL = 'upiRefIndex';
const LINK_COLLECTIONS = { expense: 'expenses', income: 'salaries' };
const DIRECTION_FOR_TYPE = { expense: 'outgoing', income: 'incoming' };
const MAX_ATTACHMENTS = 3;

class UpiError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.name = 'UpiError';
    this.status = status;
    Object.assign(this, extra);
  }
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const nowIso = () => new Date().toISOString();

const refIndexId = (userId, normalizedRef) =>
  `${userId}_${crypto.createHash('sha256').update(normalizedRef).digest('hex').slice(0, 40)}`;

// Shape returned to clients. Storage internals (paths, IV, auth tags) never leave the server.
const toPublic = (id, d) => ({
  _id: id,
  direction: d.direction,
  amount: d.amount,
  currency: d.currency || 'INR',
  upiRef: d.upiRef || null,
  app: d.app,
  counterparty: d.counterparty || '',
  upiId: d.upiId || null,
  transactionAt: d.transactionAt,
  status: d.status,
  notes: d.notes || '',
  category: d.category || '',
  linkedType: d.linkedType || null,
  linkedId: d.linkedId || null,
  attachments: (d.attachments || []).map((a) => ({
    id: a.id, name: a.name, mimeType: a.mimeType, size: a.size, uploadedAt: a.uploadedAt,
  })),
  source: d.source || 'manual',
  verification: d.verification || 'user_entered',
  createdAt: d.createdAt,
  updatedAt: d.updatedAt || null,
});

const throwIfInvalid = (errors) => {
  if (Object.keys(errors).length) {
    throw new UpiError(400, 'Please correct the highlighted fields', { fields: errors });
  }
};

// Load a record the user owns. Other users' records look exactly like missing ones (404).
const getOwned = async (db, userId, id) => {
  if (!id || typeof id !== 'string') throw new UpiError(404, 'UPI transaction not found');
  const snap = await db.collection(COL).doc(id).get();
  if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
  return { id: snap.id, data: snap.data() };
};

/** Used by the form's live warning and by the save path's friendly error. */
const findByReference = async (db, userId, rawRef, { excludeId = null } = {}) => {
  const ref = normalizeReference(rawRef);
  if (!ref) return null;
  const idx = await db.collection(INDEX_COL).doc(refIndexId(userId, ref)).get();
  if (!idx.exists) return null;
  const targetId = idx.data().upiId;
  if (excludeId && targetId === excludeId) return null;
  const rec = await db.collection(COL).doc(targetId).get();
  if (!rec.exists || rec.data().user !== userId) return null; // stale lock: treated as free
  return { id: rec.id, data: rec.data() };
};

const duplicateError = (existing) =>
  new UpiError(409, 'This UPI reference number is already recorded', {
    code: 'DUPLICATE_REFERENCE',
    existing: toPublic(existing.id, existing.data),
  });

const typeOfRecordSide = (type) => {
  if (!LINK_COLLECTIONS[type]) throw new UpiError(400, 'linkedType must be "expense" or "income"');
  return LINK_COLLECTIONS[type];
};

/**
 * Create a UPI record, optionally together with (or linked to) an expense / income.
 *
 * @param opts.createLinked  { type:'expense'|'income', data:{...doc fields} }  creates the expense/income in the
 *                           SAME transaction. The UPI amount is forced to equal data.amount.
 * @param opts.linkExisting  { type, id }  links an expense/income the user already has (amounts must match)
 * Duplicate references are rejected with a 409 BEFORE anything is written.
 */
const createUpi = async (db, userId, input, { createLinked = null, linkExisting = null } = {}) => {
  if (createLinked && linkExisting) throw new UpiError(400, 'Choose either a new or an existing linked record');

  const forCheck = createLinked ? { ...input, amount: createLinked.data.amount } : input;
  const { errors, value } = validateUpiInput(forCheck);
  throwIfInvalid(errors);

  const linkType = (createLinked || linkExisting || {}).type || null;
  if (linkType) {
    typeOfRecordSide(linkType);
    if (value.direction !== DIRECTION_FOR_TYPE[linkType]) {
      throw new UpiError(400, `A ${linkType} must be linked to an ${DIRECTION_FOR_TYPE[linkType]} UPI transaction`);
    }
    if (value.status === 'failed') {
      throw new UpiError(400, 'A failed payment did not move money, so it cannot be linked to an expense or income');
    }
  }

  const upiRef = db.collection(COL).doc();
  const stamp = nowIso();
  const record = {
    user: userId,
    ...value,
    currency: 'INR',
    linkedType: null,
    linkedId: null,
    attachments: [],
    source: 'manual',
    verification: 'user_entered',
    createdAt: stamp,
    updatedAt: stamp,
  };

  await db.runTransaction(async (t) => {
    // ---- all reads first (Firestore rule) ----
    let indexRef = null;
    if (value.upiRefNormalized) {
      indexRef = db.collection(INDEX_COL).doc(refIndexId(userId, value.upiRefNormalized));
      const idx = await t.get(indexRef);
      if (idx.exists) {
        const existing = await t.get(db.collection(COL).doc(idx.data().upiId));
        if (existing.exists && existing.data().user === userId) throw duplicateError({ id: existing.id, data: existing.data() });
        // otherwise the lock is stale (record deleted outside the service): overwrite it below
      }
    }
    let existingTarget = null;
    if (linkExisting) {
      const targetRef = db.collection(LINK_COLLECTIONS[linkExisting.type]).doc(String(linkExisting.id || ''));
      const snap = await t.get(targetRef);
      if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, `The ${linkExisting.type} to link was not found`);
      const td = snap.data();
      if (td.upiTransactionId) throw new UpiError(409, `That ${linkExisting.type} is already linked to a UPI reference`);
      // `patch` lets a caller edit the expense/income and link it in ONE atomic write
      const patch = linkExisting.patch || {};
      const expected = patch.amount !== undefined ? round2(patch.amount) : round2(td.amount);
      if (expected !== round2(value.amount)) {
        throw new UpiError(400, `Amount (₹${value.amount}) must match the ${linkExisting.type} amount (₹${expected})`);
      }
      existingTarget = { ref: targetRef, patch };
    }

    // ---- writes ----
    if (createLinked) {
      const targetRef = db.collection(LINK_COLLECTIONS[createLinked.type]).doc();
      record.linkedType = createLinked.type;
      record.linkedId = targetRef.id;
      t.set(targetRef, { ...createLinked.data, user: userId, upiTransactionId: upiRef.id });
    } else if (existingTarget) {
      record.linkedType = linkExisting.type;
      record.linkedId = existingTarget.ref.id;
      t.update(existingTarget.ref, { ...existingTarget.patch, upiTransactionId: upiRef.id, paymentMethod: 'UPI' });
    }
    if (indexRef) t.set(indexRef, { user: userId, upiId: upiRef.id, createdAt: stamp });
    t.set(upiRef, record);
  });

  return { id: upiRef.id, data: record };
};

/** Partial update. Reference changes re-run duplicate detection atomically. */
const updateUpi = async (db, userId, id, patch) => {
  // Fields a user may never change through this path
  const forbidden = ['user', 'linkedType', 'linkedId', 'attachments', 'source', 'verification', 'createdAt'];
  const clean = { ...patch };
  forbidden.forEach((k) => delete clean[k]);

  const { errors, value } = validateUpiInput(clean, { partial: true });
  throwIfInvalid(errors);

  const docRef = db.collection(COL).doc(id);
  let result;
  await db.runTransaction(async (t) => {
    const snap = await t.get(docRef);
    if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
    const cur = snap.data();
    const linked = Boolean(cur.linkedId);

    if (linked) {
      if (value.amount !== undefined && round2(value.amount) !== round2(cur.amount)) {
        throw new UpiError(400, `The amount is managed by the linked ${cur.linkedType}. Edit it there instead.`);
      }
      if (value.direction !== undefined && value.direction !== cur.direction) {
        throw new UpiError(400, `Unlink the ${cur.linkedType} before changing the direction`);
      }
      if (value.status === 'failed') {
        throw new UpiError(400, `Unlink or delete the linked ${cur.linkedType} before marking the payment as failed`);
      }
    }

    const refChanged = value.upiRefNormalized !== undefined && value.upiRefNormalized !== (cur.upiRefNormalized || null);
    let newIndex = null;
    if (refChanged && value.upiRefNormalized) {
      newIndex = db.collection(INDEX_COL).doc(refIndexId(userId, value.upiRefNormalized));
      const idx = await t.get(newIndex);
      if (idx.exists && idx.data().upiId !== id) {
        const other = await t.get(db.collection(COL).doc(idx.data().upiId));
        if (other.exists && other.data().user === userId) throw duplicateError({ id: other.id, data: other.data() });
      }
    }

    const update = { ...value, updatedAt: nowIso() };
    if (linked) delete update.amount;
    if (refChanged) {
      if (cur.upiRefNormalized) t.delete(db.collection(INDEX_COL).doc(refIndexId(userId, cur.upiRefNormalized)));
      if (newIndex) t.set(newIndex, { user: userId, upiId: id, createdAt: nowIso() });
    }
    t.update(docRef, update);
    result = { id, data: { ...cur, ...update } };
  });
  return result;
};

/**
 * Delete a record, free its reference lock and clear the back-pointer on the linked expense/income
 * (the expense/income itself is kept). Returns the deleted attachments so the caller can erase the files.
 */
const deleteUpi = async (db, userId, id) => {
  const docRef = db.collection(COL).doc(id);
  let attachments = [];
  await db.runTransaction(async (t) => {
    const snap = await t.get(docRef);
    if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
    const cur = snap.data();
    let targetRef = null;
    if (cur.linkedId && LINK_COLLECTIONS[cur.linkedType]) {
      targetRef = db.collection(LINK_COLLECTIONS[cur.linkedType]).doc(cur.linkedId);
      const target = await t.get(targetRef);
      if (!target.exists || target.data().user !== userId || target.data().upiTransactionId !== id) targetRef = null;
    }
    attachments = cur.attachments || [];
    if (cur.upiRefNormalized) t.delete(db.collection(INDEX_COL).doc(refIndexId(userId, cur.upiRefNormalized)));
    if (targetRef) t.update(targetRef, { upiTransactionId: null });
    t.delete(docRef);
  });
  return { attachments };
};

/** Link an existing UPI record to an existing expense/income. */
const linkUpi = async (db, userId, id, { type, targetId }) => {
  const targetCol = typeOfRecordSide(type);
  const docRef = db.collection(COL).doc(id);
  const targetRef = db.collection(targetCol).doc(String(targetId || ''));
  let result;
  await db.runTransaction(async (t) => {
    const [snap, target] = await Promise.all([t.get(docRef), t.get(targetRef)]);
    if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
    const cur = snap.data();
    if (cur.linkedId) throw new UpiError(409, `Already linked to an ${cur.linkedType}. Unlink it first.`);
    if (cur.status === 'failed') throw new UpiError(400, 'A failed payment cannot be linked to an expense or income');
    if (cur.direction !== DIRECTION_FOR_TYPE[type]) throw new UpiError(400, `A ${type} must be linked to an ${DIRECTION_FOR_TYPE[type]} UPI transaction`);
    if (!target.exists || target.data().user !== userId) throw new UpiError(404, `The ${type} was not found`);
    const td = target.data();
    if (td.upiTransactionId) throw new UpiError(409, `That ${type} is already linked to another UPI reference`);
    if (round2(td.amount) !== round2(cur.amount)) {
      throw new UpiError(400, `Amounts differ: UPI ₹${round2(cur.amount)} vs ${type} ₹${round2(td.amount)}. Correct one of them first.`);
    }
    t.update(targetRef, { upiTransactionId: id, paymentMethod: 'UPI' });
    t.update(docRef, { linkedType: type, linkedId: targetRef.id, updatedAt: nowIso() });
    result = { id, data: { ...cur, linkedType: type, linkedId: targetRef.id } };
  });
  return result;
};

const unlinkUpi = async (db, userId, id) => {
  const docRef = db.collection(COL).doc(id);
  let result;
  await db.runTransaction(async (t) => {
    const snap = await t.get(docRef);
    if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
    const cur = snap.data();
    if (!cur.linkedId) throw new UpiError(400, 'This transaction is not linked');
    const targetRef = db.collection(LINK_COLLECTIONS[cur.linkedType]).doc(cur.linkedId);
    const target = await t.get(targetRef);
    if (target.exists && target.data().user === userId && target.data().upiTransactionId === id) {
      t.update(targetRef, { upiTransactionId: null });
    }
    t.update(docRef, { linkedType: null, linkedId: null, updatedAt: nowIso() });
    result = { id, data: { ...cur, linkedType: null, linkedId: null } };
  });
  return result;
};

// ---- hooks for the existing expense / income controllers --------------------------------------------

/** Expense or income was deleted, or no longer uses UPI: keep the UPI record but detach it. */
const detachLinked = async (db, userId, type, targetId) => {
  const snap = await db.collection(COL).where('user', '==', userId).where('linkedId', '==', targetId).get();
  const stamp = nowIso();
  for (const d of snap.docs) {
    if (d.data().linkedType === type) await d.ref.update({ linkedType: null, linkedId: null, updatedAt: stamp });
  }
  return snap.docs.length;
};

/** Linked expense amount changed: keep the UPI record's amount equal to it. */
const syncLinkedAmount = async (db, userId, upiId, amount) => {
  if (!upiId) return;
  const snap = await db.collection(COL).doc(upiId).get();
  if (!snap.exists || snap.data().user !== userId) return;
  if (round2(snap.data().amount) !== round2(amount)) {
    await snap.ref.update({ amount: round2(amount), updatedAt: nowIso() });
  }
};

/** Builds the UPI input for an expense/income/bill save: direction + amount come from the parent record. */
const upiInputFor = (upi, { direction, amount, defaultAt }) => ({
  ...(upi || {}),
  direction,
  amount,
  transactionAt: upi && upi.transactionAt ? upi.transactionAt : defaultAt,
});

// ---- queries -------------------------------------------------------------------------------------

const IST_OFFSET = '+05:30';
const dayStart = (ymd) => new Date(`${ymd}T00:00:00.000${IST_OFFSET}`);
const dayEnd = (ymd) => new Date(`${ymd}T23:59:59.999${IST_OFFSET}`);

const fetchAll = async (db, userId) => {
  const snap = await db.collection(COL).where('user', '==', userId).get();
  return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
};

const filterRecords = (records, q = {}) => {
  const text = String(q.q || '').trim().toUpperCase();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from || '') ? dayStart(q.from) : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') ? dayEnd(q.to) : null;
  const min = q.minAmount !== undefined && q.minAmount !== '' ? Number(q.minAmount) : null;
  const max = q.maxAmount !== undefined && q.maxAmount !== '' ? Number(q.maxAmount) : null;

  return records.filter(({ data: d }) => {
    if (q.direction && q.direction !== 'all' && d.direction !== q.direction) return false;
    if (q.app && q.app !== 'all' && d.app !== q.app) return false;
    if (q.status && q.status !== 'all' && d.status !== q.status) return false;
    if (q.linked === 'yes' && !d.linkedId) return false;
    if (q.linked === 'no' && d.linkedId) return false;
    const when = new Date(d.transactionAt);
    if (from && when < from) return false;
    if (to && when > to) return false;
    if (min !== null && Number.isFinite(min) && d.amount < min) return false;
    if (max !== null && Number.isFinite(max) && d.amount > max) return false;
    if (text) {
      const hay = [d.upiRef, d.counterparty, d.upiId, d.notes, d.category].filter(Boolean).join(' ').toUpperCase();
      if (!hay.includes(text.replace(/\s+/g, '')) && !hay.includes(text)) return false;
    }
    return true;
  });
};

const sortRecords = (records, sort = 'date-desc') => {
  const by = {
    'date-desc': (a, b) => new Date(b.data.transactionAt) - new Date(a.data.transactionAt),
    'date-asc': (a, b) => new Date(a.data.transactionAt) - new Date(b.data.transactionAt),
    'amount-desc': (a, b) => b.data.amount - a.data.amount,
    'amount-asc': (a, b) => a.data.amount - b.data.amount,
  };
  return [...records].sort(by[sort] || by['date-desc']);
};

const listUpi = async (db, userId, q = {}) => {
  const all = await fetchAll(db, userId);
  const sorted = sortRecords(filterRecords(all, q), q.sort);
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), 100);
  const page = Math.max(parseInt(q.page, 10) || 1, 1);
  return {
    items: sorted.slice((page - 1) * limit, page * limit).map((r) => toPublic(r.id, r.data)),
    total: sorted.length,
    page,
    limit,
  };
};

const getUpi = async (db, userId, id) => {
  const { id: rid, data } = await getOwned(db, userId, id);
  return toPublic(rid, data);
};

// Only successful payments count as money moved; pending is reported separately; failed is excluded.
const summarize = (records, now = new Date()) => {
  const monthKey = monthKeyOfDate(now);
  const s = {
    totalPaid: 0, totalReceived: 0, paidCount: 0, receivedCount: 0,
    pendingCount: 0, pendingAmount: 0, failedCount: 0, failedAmount: 0,
    thisMonthPaid: 0, thisMonthReceived: 0, totalCount: records.length,
    linkedCount: 0, unlinkedCount: 0,
  };
  records.forEach(({ data: d }) => {
    if (d.linkedId) s.linkedCount += 1; else s.unlinkedCount += 1;
    if (d.status === 'pending') { s.pendingCount += 1; s.pendingAmount += d.amount; return; }
    if (d.status === 'failed') { s.failedCount += 1; s.failedAmount += d.amount; return; }
    const inMonth = monthKeyOfDate(d.transactionAt) === monthKey;
    if (d.direction === 'outgoing') { s.totalPaid += d.amount; s.paidCount += 1; if (inMonth) s.thisMonthPaid += d.amount; }
    else { s.totalReceived += d.amount; s.receivedCount += 1; if (inMonth) s.thisMonthReceived += d.amount; }
  });
  ['totalPaid', 'totalReceived', 'pendingAmount', 'failedAmount', 'thisMonthPaid', 'thisMonthReceived']
    .forEach((k) => { s[k] = round2(s[k]); });
  return s;
};

const summaryUpi = async (db, userId, now = new Date()) => summarize(await fetchAll(db, userId), now);

/** Expenses / incomes a UPI record could be linked to: same user, not yet linked, amount matches. */
const linkableTargets = async (db, userId, upiId) => {
  const { data } = await getOwned(db, userId, upiId);
  const type = data.direction === 'incoming' ? 'income' : 'expense';
  const snap = await db.collection(LINK_COLLECTIONS[type]).where('user', '==', userId).get();
  return snap.docs
    .map((d) => ({ _id: d.id, ...d.data() }))
    .filter((d) => !d.upiTransactionId && round2(d.amount) === round2(data.amount))
    .map((d) => ({
      _id: d._id, type, amount: d.amount,
      label: type === 'expense' ? (d.description || d.category || 'Expense') : `${d.month} ${d.year}`,
      category: d.category || null,
      date: d.date || (d.month ? `${d.month} ${d.year}` : null),
    }));
};

// ---- attachments metadata (file bytes live in receiptStorage) ------------------------------------

const addAttachmentMeta = async (db, userId, id, meta) => {
  const docRef = db.collection(COL).doc(id);
  await db.runTransaction(async (t) => {
    const snap = await t.get(docRef);
    if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
    const list = snap.data().attachments || [];
    if (list.length >= MAX_ATTACHMENTS) throw new UpiError(400, `You can attach at most ${MAX_ATTACHMENTS} files per transaction`);
    t.update(docRef, { attachments: [...list, meta], updatedAt: nowIso() });
  });
};

const removeAttachmentMeta = async (db, userId, id, attId) => {
  const docRef = db.collection(COL).doc(id);
  let removed = null;
  await db.runTransaction(async (t) => {
    const snap = await t.get(docRef);
    if (!snap.exists || snap.data().user !== userId) throw new UpiError(404, 'UPI transaction not found');
    const list = snap.data().attachments || [];
    removed = list.find((a) => a.id === attId) || null;
    if (!removed) throw new UpiError(404, 'Attachment not found');
    t.update(docRef, { attachments: list.filter((a) => a.id !== attId), updatedAt: nowIso() });
  });
  return removed;
};

module.exports = {
  COL, INDEX_COL, MAX_ATTACHMENTS, UpiError,
  refIndexId, toPublic, getOwned, findByReference,
  createUpi, updateUpi, deleteUpi, linkUpi, unlinkUpi, detachLinked, syncLinkedAmount, upiInputFor,
  fetchAll, filterRecords, sortRecords, summarize, listUpi, getUpi, summaryUpi, linkableTargets,
  addAttachmentMeta, removeAttachmentMeta, LINK_COLLECTIONS, DIRECTION_FOR_TYPE,
};
