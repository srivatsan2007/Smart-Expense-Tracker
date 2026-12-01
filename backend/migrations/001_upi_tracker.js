'use strict';

/**
 * Migration 001: UPI Payment Reference Tracker
 *
 * Firestore is schemaless, so there is nothing to ALTER. The new data model is purely additive:
 *   NEW collection  upiTransactions   one doc per recorded UPI payment
 *   NEW collection  upiRefIndex       uniqueness locks (one doc per user+reference)
 *   NEW optional field  expenses.upiTransactionId, salaries.upiTransactionId, salaries.paymentMethod, salaries.incomeCategory
 * Existing documents keep working untouched (the app treats a missing field as "no UPI record").
 *
 * This script is an idempotent INTEGRITY CHECK + BACKFILL you can run after deploying, and any time later
 * (e.g. after restoring a backup). It never deletes user data.
 *
 *   node backend/migrations/001_upi_tracker.js            # dry run: report only
 *   node backend/migrations/001_upi_tracker.js --apply    # apply the safe fixes below
 *
 * Checks / fixes:
 *   1. upiTransactions missing default fields (source, verification, currency, attachments, linked*)  -> backfilled
 *   2. upiRefIndex lock missing for a record with a reference                                          -> created
 *   3. upiRefIndex lock pointing at a missing record / another user                                    -> removed (stale lock)
 *   4. two records of one user sharing a reference                                                     -> REPORTED ONLY (a human decides)
 *   5. expenses/salaries.upiTransactionId pointing at a missing / foreign record                        -> pointer cleared
 *   6. upiTransactions.linkedId pointing at a missing / foreign / non-reciprocal expense or income      -> record unlinked
 */

const { refIndexId, COL, INDEX_COL, LINK_COLLECTIONS } = require('../services/upi/upiService');

const DEFAULTS = { source: 'manual', verification: 'user_entered', currency: 'INR', attachments: [], linkedType: null, linkedId: null };

const runMigration = async (db, { apply = false, log = () => {} } = {}) => {
  const report = { backfilled: 0, indexCreated: 0, staleLocksRemoved: 0, duplicateRefs: [], expensePointersCleared: 0, recordsUnlinked: 0, apply };
  const all = async (c) => (await db.collection(c).get()).docs;

  const upis = await all(COL);
  const upiById = new Map(upis.map((d) => [d.id, d.data()]));

  // 1 + 4: defaults and duplicate references
  const seen = new Map(); // `${user}|${ref}` -> id
  for (const d of upis) {
    const data = d.data();
    const patch = {};
    Object.entries(DEFAULTS).forEach(([k, v]) => { if (data[k] === undefined) patch[k] = v; });
    if (Object.keys(patch).length) { report.backfilled += 1; if (apply) await d.ref.update(patch); }
    if (data.upiRefNormalized) {
      const key = `${data.user}|${data.upiRefNormalized}`;
      if (seen.has(key)) report.duplicateRefs.push({ user: data.user, reference: data.upiRefNormalized, ids: [seen.get(key), d.id] });
      else seen.set(key, d.id);
    }
  }

  // 2: missing locks (only for non-conflicting references)
  const locks = await all(INDEX_COL);
  const lockById = new Map(locks.map((d) => [d.id, d.data()]));
  for (const [key, id] of seen) {
    const [user, ref] = key.split('|');
    const lockId = refIndexId(user, ref);
    if (!lockById.has(lockId)) {
      report.indexCreated += 1;
      if (apply) await db.collection(INDEX_COL).doc(lockId).set({ user, upiId: id, createdAt: new Date().toISOString() });
    }
  }

  // 3: stale locks
  for (const l of locks) {
    const target = upiById.get(l.data().upiId);
    if (!target || target.user !== l.data().user || l.id !== refIndexId(target.user, target.upiRefNormalized || '')) {
      report.staleLocksRemoved += 1;
      if (apply) await l.ref.delete();
    }
  }

  // 5: expense / income pointers
  for (const [type, col] of Object.entries(LINK_COLLECTIONS)) {
    for (const d of await all(col)) {
      const ptr = d.data().upiTransactionId;
      if (!ptr) continue;
      const rec = upiById.get(ptr);
      if (!rec || rec.user !== d.data().user) {
        report.expensePointersCleared += 1;
        if (apply) await d.ref.update({ upiTransactionId: null });
      }
      log(`${type}/${d.id} -> ${ptr}`);
    }
  }

  // 6: records linked to something that is gone or does not point back
  for (const d of upis) {
    const data = d.data();
    if (!data.linkedId) continue;
    const col = LINK_COLLECTIONS[data.linkedType];
    const target = col ? await db.collection(col).doc(data.linkedId).get() : { exists: false };
    const ok = target.exists && target.data().user === data.user && target.data().upiTransactionId === d.id;
    if (!ok) {
      report.recordsUnlinked += 1;
      if (apply) await d.ref.update({ linkedType: null, linkedId: null });
    }
  }
  return report;
};

module.exports = { runMigration };

if (require.main === module) {
  require('dotenv').config();
  const apply = process.argv.includes('--apply');
  const { admin } = require('../db');
  runMigration(admin.firestore(), { apply })
    .then((r) => {
      console.log(apply ? 'APPLIED' : 'DRY RUN (nothing written; pass --apply to fix)');
      console.log(JSON.stringify(r, null, 2));
      if (r.duplicateRefs.length) console.warn('\nDuplicate references need manual review (see duplicateRefs above).');
      process.exit(0);
    })
    .catch((e) => { console.error('Migration failed:', e); process.exit(1); });
}
