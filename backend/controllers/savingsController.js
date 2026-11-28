const { admin } = require('../db');
const { round2, makeEntry, sortEntries, ensureLedgerStarted } = require('../services/passbookLedger');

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
  getPassbook,
};
