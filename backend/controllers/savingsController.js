const crypto = require('crypto');
const { admin } = require('../db');
const {
  round2,
  istDay,
  entryDateFromDay,
  makeEntry,
  sortEntries,
  ensureLedgerStarted,
} = require('../services/passbookLedger');

// @desc    Get all savings goals for a user
// @route   GET /api/savings
// @access  Private
const getSavingsGoals = async (req, res) => {
  try {
    const db = admin.firestore();
    const snapshot = await db.collection('savingsGoals')
      .where('user', '==', req.user.id)
      .get();

    const goals = snapshot.docs.map((doc) => {
      const { user: _u, ...data } = doc.data();
      return { _id: doc.id, ...data };
    });
    res.json(goals);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Create a savings goal
// @route   POST /api/savings
// @access  Private
const createSavingsGoal = async (req, res) => {
  const { name, targetAmount, currentAmount, targetDate, description, monthlyContribution } = req.body;

  // New goals must obey the same money rules as existing ones (a goal can never start negative),
  // so every goal can be withdrawn from safely from its very first day.
  if (!name || !String(name).trim()) {
    return res.status(400).json({ message: 'Goal name is required' });
  }
  const targetNum = Number(targetAmount);
  if (!Number.isFinite(targetNum) || targetNum <= 0) {
    return res.status(400).json({ message: 'Target amount must be a positive number' });
  }
  if (currentAmount !== undefined && currentAmount !== null && currentAmount !== '') {
    const startNum = Number(currentAmount);
    if (!Number.isFinite(startNum) || startNum < 0) {
      return res.status(400).json({ message: 'Saved amount must be a valid non-negative number' });
    }
  }

  try {
    const db = admin.firestore();
    const now = new Date();
    const saved = currentAmount ? round2(Number(currentAmount)) : 0;
    const goalData = {
      user: req.user.id,
      name,
      targetAmount: round2(Number(targetAmount)),
      currentAmount: saved,
      targetDate: targetDate || null,
      description: description || '',
      monthlyContribution: monthlyContribution ? round2(Number(monthlyContribution)) : 0,
      createdAt: now.toISOString(),
      ledgerStarted: true,
    };

    const goalRef = db.collection('savingsGoals').doc();
    const batch = db.batch();
    batch.set(goalRef, goalData);

    if (saved > 0) {
      const openingRef = goalRef.collection('contributions').doc('opening');
      batch.set(
        openingRef,
        makeEntry({
          type: 'opening',
          amount: saved,
          balanceAfter: saved,
          note: 'Opening balance',
          now,
        })
      );
    }

    await batch.commit();
    const { user: _u, ...safeGoal } = goalData;
    res.status(201).json({ _id: goalRef.id, ...safeGoal });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update a savings goal
// @route   PUT /api/savings/:id
// @access  Private
const updateSavingsGoal = async (req, res) => {
  const { name, targetAmount, currentAmount, targetDate, description, monthlyContribution, note } = req.body;

  if (currentAmount !== undefined) {
    const parsed = Number(currentAmount);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return res.status(400).json({ message: 'Saved amount must be a valid non-negative number' });
    }
  }

  try {
    const db = admin.firestore();
    const goalRef = db.collection('savingsGoals').doc(req.params.id);

    const outcome = await db.runTransaction(async (tx) => {
      const doc = await tx.get(goalRef);
      if (!doc.exists) return { status: 404, body: { message: 'Savings goal not found' } };

      const goal = doc.data();
      if (goal.user !== req.user.id) {
        return { status: 401, body: { message: 'Not authorized to update this goal' } };
      }

      const now = new Date();
      const patch = ensureLedgerStarted(tx, goalRef, goal, now);

      const updateData = { ...patch };
      if (name !== undefined) updateData.name = name;
      if (targetAmount !== undefined) updateData.targetAmount = round2(Number(targetAmount));
      if (targetDate !== undefined) updateData.targetDate = targetDate;
      if (description !== undefined) updateData.description = description;
      if (monthlyContribution !== undefined) {
        updateData.monthlyContribution = monthlyContribution ? round2(Number(monthlyContribution)) : 0;
      }

      if (currentAmount !== undefined) {
        const prevAmt = round2(Number(goal.currentAmount) || 0);
        const nextAmt = round2(Number(currentAmount));
        updateData.currentAmount = nextAmt;

        const diff = round2(nextAmt - prevAmt);
        if (diff !== 0) {
          updateData.lastEntryAt = now.toISOString();
          const entryRef = goalRef.collection('contributions').doc();
          tx.set(
            entryRef,
            makeEntry({
              type: 'adjustment',
              amount: diff,
              balanceAfter: nextAmt,
              note: (note && String(note).trim()) || (diff > 0 ? 'Balance adjustment (+)' : 'Balance adjustment (-)'),
              now,
            })
          );
        }
      }

      tx.update(goalRef, updateData);
      const { user: _u, ...merged } = { ...goal, ...updateData };
      return { status: 200, body: { _id: doc.id, ...merged } };
    });

    res.status(outcome.status).json(outcome.body);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Add a contribution (deposit) to a savings goal
// @route   POST /api/savings/:id/contributions
// @access  Private
const addContribution = async (req, res) => {
  const { amount, note, date } = req.body;
  const parsedAmount = Number(amount);

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ message: 'Contribution amount must be a positive number' });
  }

  let parsedDate = null;
  if (date) {
    const d = new Date(date);
    if (!Number.isNaN(d.getTime())) parsedDate = d;
  }

  try {
    const db = admin.firestore();
    const goalRef = db.collection('savingsGoals').doc(req.params.id);

    const outcome = await db.runTransaction(async (tx) => {
      const doc = await tx.get(goalRef);
      if (!doc.exists) return { status: 404, body: { message: 'Savings goal not found' } };

      const goal = doc.data();
      if (goal.user !== req.user.id) {
        return { status: 401, body: { message: 'Not authorized to contribute to this goal' } };
      }

      const now = new Date();
      const patch = ensureLedgerStarted(tx, goalRef, goal, now);

      const deposit = round2(parsedAmount);
      const newBalance = round2((Number(goal.currentAmount) || 0) + deposit);
      const updateData = { ...patch, currentAmount: newBalance };

      const entryRef = goalRef.collection('contributions').doc();
      const entryData = makeEntry({
        type: 'deposit',
        amount: deposit,
        balanceAfter: newBalance,
        note: (note && String(note).trim()) || 'Contribution',
        now,
        date: parsedDate,
      });

      if (!goal.lastEntryAt || entryData.date > goal.lastEntryAt) updateData.lastEntryAt = entryData.date;

      tx.update(goalRef, updateData);
      tx.set(entryRef, entryData);

      const { user: _u, ...merged } = { ...goal, ...updateData };
      return {
        status: 201,
        body: {
          goal: { _id: doc.id, ...merged },
          entry: { id: entryRef.id, ...entryData },
        },
      };
    });

    res.status(outcome.status).json(outcome.body);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const { MONTH_NAMES } = require('../services/monthUtils');

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const AMOUNT_TEXT_RE = /^\d+(\.\d{1,2})?$/;
const MAX_REASON = 120;
const MAX_NOTES = 500;

// Strict amount parser: a number, or plain digits with up to 2 decimals ("2000", "2000.50").
// Rejects '', null, NaN, Infinity, '1e3', '0x10', '12abc', negatives and 3+ decimals.
function parseMoney(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.abs(round2(value) - value) < 1e-9 ? round2(value) : null;
  }
  if (typeof value === 'string' && AMOUNT_TEXT_RE.test(value.trim())) return round2(Number(value.trim()));
  return null;
}

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// @desc    Withdraw money from a savings goal (reduces the goal balance and posts a passbook entry)
// @route   POST /api/savings/:id/withdrawals
// @access  Private
// Body: { amount, date?: 'YYYY-MM-DD', reason?, notes?, requestId? }
// The balance update and the passbook entry are written in ONE Firestore transaction, so they
// succeed or fail together, and two racing withdrawals can never overdraw the goal.
// `requestId` makes the call idempotent: the same id never posts twice.
const withdrawFromGoal = async (req, res) => {
  const body = req.body || {};

  const amount = parseMoney(body.amount);
  if (body.amount === undefined || body.amount === null || String(body.amount).trim() === '') {
    return res.status(400).json({ message: 'Please enter the withdrawal amount' });
  }
  if (amount === null) {
    return res.status(400).json({ message: 'Withdrawal amount must be a valid number (up to 2 decimal places)' });
  }
  if (amount <= 0) {
    return res.status(400).json({ message: 'Withdrawal amount must be greater than zero' });
  }

  const reason = body.reason === undefined || body.reason === null ? '' : String(body.reason).trim();
  const notes = body.notes === undefined || body.notes === null ? '' : String(body.notes).trim();
  if (reason.length > MAX_REASON) {
    return res.status(400).json({ message: `Reason must be ${MAX_REASON} characters or fewer` });
  }
  if (notes.length > MAX_NOTES) {
    return res.status(400).json({ message: `Notes must be ${MAX_NOTES} characters or fewer` });
  }

  let requestId = null;
  if (body.requestId !== undefined && body.requestId !== null && body.requestId !== '') {
    if (typeof body.requestId !== 'string' || !REQUEST_ID_RE.test(body.requestId)) {
      return res.status(400).json({ message: 'Invalid request id' });
    }
    requestId = body.requestId;
  }

  const now = new Date();
  const when = entryDateFromDay(body.date, now);
  if (!when) {
    return res.status(400).json({ message: 'Withdrawal date must be a valid date that is not in the future' });
  }

  try {
    const db = admin.firestore();
    const goalRef = db.collection('savingsGoals').doc(req.params.id);

    const outcome = await db.runTransaction(async (tx) => {
      const doc = await tx.get(goalRef);
      if (!doc.exists) return { status: 404, body: { message: 'Savings goal not found' } };

      const goal = doc.data();
      if (goal.user !== req.user.id) {
        return { status: 401, body: { message: 'Not authorized to withdraw from this goal' } };
      }

      // Same requestId again (double click, retry after a dropped response) -> return the
      // original result and write nothing.
      const entryRef = requestId
        ? goalRef.collection('contributions').doc(`wd_${requestId}`)
        : goalRef.collection('contributions').doc();
      if (requestId) {
        const existing = await tx.get(entryRef);
        if (existing.exists) {
          const { user: _u, ...g } = goal;
          return { status: 200, body: { goal: { _id: doc.id, ...g }, entry: { id: entryRef.id, ...existing.data() }, duplicate: true } };
        }
      }

      const saved = round2(Number(goal.currentAmount) || 0);
      if (amount > saved) {
        return {
          status: 400,
          body: { message: `Withdrawal of ${inr(amount)} exceeds the saved amount of ${inr(saved)}` },
        };
      }


      const newBalance = round2(saved - amount);
      if (newBalance < 0) {
        return { status: 400, body: { message: 'Savings balance cannot become negative' } };
      }

      // Entries are ordered by date and carry a running balance, so a withdrawal may not be dated
      // before the latest entry (or, with none yet, before the goal was opened).
      const floorAt = goal.lastEntryAt || goal.createdAt;
      if (floorAt && !Number.isNaN(new Date(floorAt).getTime()) && istDay(when) < istDay(new Date(floorAt))) {
        return {
          status: 400,
          body: { message: 'Withdrawal date cannot be earlier than the latest passbook entry for this goal' },
        };
      }

      // Validation passed: only now start the ledger for old goals (a rejected request writes nothing).
      const patch = ensureLedgerStarted(tx, goalRef, goal, now);

      const wdDay = istDay(when);
      const [wdYearStr, wdMonthStr] = wdDay.split('-');
      const wdYear = Number(wdYearStr);
      const wdMonthName = MONTH_NAMES[Number(wdMonthStr) - 1] || MONTH_NAMES[when.getMonth()];
      const transactionId = `WD-${wdDay.replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      // Record the withdrawn amount as income for that month with the exact withdrawal date.
      const salaryRef = requestId
        ? db.collection('salaries').doc(`sal_wd_${requestId}`)
        : db.collection('salaries').doc();
      const salaryData = {
        user: req.user.id,
        amount,
        month: wdMonthName,
        year: wdYear,
        date: wdDay,
        source: 'savings_withdrawal',
        incomeCategory: 'Savings Goal Withdrawal',
        goalId: doc.id,
        goalName: goal.name || '',
        description: reason
          ? `Withdrawn from ${goal.name || 'Savings Goal'} - ${reason}`
          : `Withdrawn from ${goal.name || 'Savings Goal'}`,
        transactionId,
        withdrawalEntryId: entryRef.id,
        createdAt: now.toISOString(),
      };

      const entryData = makeEntry({
        type: 'withdrawal',
        amount: -amount,
        balanceAfter: newBalance,
        note: reason || 'Savings withdrawal',
        now,
        date: when,
        extra: {
          transactionType: 'Savings Withdrawal',
          category: 'Savings Goal Withdrawal',
          goalId: doc.id,
          goalName: goal.name || '',
          reason,
          notes,
          balanceBefore: saved,
          deductedAmount: amount,
          deductionDate: wdDay,
          salaryId: salaryRef.id,
          addedToIncome: true,
          transactionId,
          status: 'Completed',
          ...(requestId ? { requestId } : {}),
        },
      });

      const updateData = { ...patch, currentAmount: newBalance };
      if (!goal.lastEntryAt || entryData.date > goal.lastEntryAt) updateData.lastEntryAt = entryData.date;

      tx.update(goalRef, updateData);
      tx.set(entryRef, entryData);
      tx.set(salaryRef, salaryData);

      const { user: _u, ...merged } = { ...goal, ...updateData };
      const { user: _su, ...safeSalary } = salaryData;
      return {
        status: 201,
        body: {
          goal: { _id: doc.id, ...merged },
          entry: { id: entryRef.id, ...entryData },
          income: { _id: salaryRef.id, ...safeSalary },
        },
      };
    });

    res.status(outcome.status).json(outcome.body);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get full passbook details & ledger entries for a savings goal
// @route   GET /api/savings/:id/passbook
// @access  Private
const getPassbook = async (req, res) => {
  try {
    const db = admin.firestore();
    const goalRef = db.collection('savingsGoals').doc(req.params.id);

    const outcome = await db.runTransaction(async (tx) => {
      const doc = await tx.get(goalRef);
      if (!doc.exists) return { status: 404, body: { message: 'Savings goal not found' } };

      const goal = doc.data();
      if (goal.user !== req.user.id) {
        return { status: 401, body: { message: 'Not authorized to view this passbook' } };
      }

      const now = new Date();
      const patch = ensureLedgerStarted(tx, goalRef, goal, now);
      if (Object.keys(patch).length > 0) {
        tx.update(goalRef, patch);
      }

      const { user: _u, ...safeGoal } = { ...goal, ...patch };
      return { status: 200, goal: { _id: doc.id, ...safeGoal } };
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    const [entriesSnap, userDoc] = await Promise.all([
      goalRef.collection('contributions').get(),
      db.collection('users').doc(req.user.id).get(),
    ]);

    const entries = sortEntries(
      entriesSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    );

    const userData = userDoc.exists ? userDoc.data() : null;
    const holderName = userData?.name || userData?.email || req.user.name || req.user.email || '-';
    const openedOn = outcome.goal.createdAt || entries[0]?.date || null;
    const openedYear = openedOn ? new Date(openedOn).getFullYear() : new Date().getFullYear();
    const accountNumber = `RR${openedYear}${String(req.params.id).slice(-6).toUpperCase()}`;

    res.json({
      goal: outcome.goal,
      holderName,
      accountNumber,
      openedOn,
      entries,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete a savings goal
// @route   DELETE /api/savings/:id
// @access  Private
const deleteSavingsGoal = async (req, res) => {
  try {
    const db = admin.firestore();
    const goalRef = db.collection('savingsGoals').doc(req.params.id);
    const doc = await goalRef.get();

    if (!doc.exists) {
      return res.status(404).json({ message: 'Savings goal not found' });
    }

    if (doc.data().user !== req.user.id) {
      return res.status(401).json({ message: 'Not authorized to delete this goal' });
    }

    if (typeof db.recursiveDelete === 'function') {
      await db.recursiveDelete(goalRef);
    } else {
      const sub = await goalRef.collection('contributions').get();
      await Promise.all(sub.docs.map((d) => d.ref?.delete ? d.ref.delete() : Promise.resolve()));
      await goalRef.delete();
    }

    res.json({ message: 'Savings goal removed' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = {
  getSavingsGoals,
  createSavingsGoal,
  updateSavingsGoal,
  deleteSavingsGoal,
  addContribution,
  withdrawFromGoal,
  getPassbook,
};
