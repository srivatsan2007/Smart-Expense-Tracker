// Helpers for the savings-goal passbook ledger.
// Every deposit/withdrawal/adjustment is stored as one entry in:
//   savingsGoals/{goalId}/contributions/{entryId}
// with the running balance after that entry, so the passbook never has to recalculate.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Month key in Indian time (IST, UTC+5:30), e.g. "2026-11"
function monthKey(date) {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
}

function makeEntry({ type, amount, balanceAfter, note, now = new Date(), date = null, extra = null }) {
  const when = date || now;
  return {
    ...(extra || {}), // optional extra fields (used by withdrawals); the core fields below always win
    type, // 'opening' | 'deposit' | 'adjustment' | 'withdrawal'
    amount: round2(amount), // signed: positive = money added, negative = money removed
    balanceAfter: round2(balanceAfter),
    note,
    date: when.toISOString(),
    monthYear: monthKey(when),
    createdAt: now.toISOString(),
  };
}

// Calendar day in Indian time (IST), e.g. "2026-12-02"
function istDay(date) {
  return new Date(date.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Turns a "YYYY-MM-DD" day picked by the user into the Date stored on the ledger entry.
// Today (IST) -> the current moment; an earlier day -> 12:00 noon IST of that day.
// Returns null for a malformed date, a day that does not exist, or a day in the future.
function entryDateFromDay(day, now = new Date()) {
  if (day === undefined || day === null || day === '') return now;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const noonIst = new Date(`${day}T12:00:00+05:30`);
  if (Number.isNaN(noonIst.getTime()) || istDay(noonIst) !== day) return null;
  const today = istDay(now);
  if (day > today) return null;
  return day === today ? now : noonIst;
}

// Oldest first. Opening balance always sorts first when dates tie.
function sortEntries(list) {
  const rank = (e) => (e.type === 'opening' ? 0 : 1);
  return [...list].sort(
    (a, b) =>
      String(a.date).localeCompare(String(b.date)) ||
      rank(a) - rank(b) ||
      String(a.createdAt).localeCompare(String(b.createdAt)) ||
      String(a.id).localeCompare(String(b.id))
  );
}

/**
 * Call inside a Firestore transaction, after reading the goal and before writing.
 * For goals created before the passbook existed, this writes one "Opening balance"
 * entry for the amount already saved, so the passbook starts with the right balance.
 * Returns the extra fields to merge into the goal update.
 */
function ensureLedgerStarted(tx, goalRef, goal, now = new Date()) {
  const patch = {};
  if (!goal.createdAt) patch.createdAt = now.toISOString();
  if (!goal.ledgerStarted) {
    patch.ledgerStarted = true;
    const saved = round2(Number(goal.currentAmount) || 0);
    if (saved > 0) {
      const openedAt = new Date(patch.createdAt || goal.createdAt || now.toISOString());
      tx.set(
        goalRef.collection('contributions').doc('opening'),
        makeEntry({
          type: 'opening',
          amount: saved,
          balanceAfter: saved,
          note: 'Opening balance',
          now,
          date: isNaN(openedAt.getTime()) ? now : openedAt,
        })
      );
    }
  }
  return patch;
}

module.exports = { round2, monthKey, istDay, entryDateFromDay, makeEntry, sortEntries, ensureLedgerStarted };
