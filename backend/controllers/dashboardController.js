'use strict';

const { admin } = require('../db');
const { rolloverUser, archiveDocId } = require('../services/monthlyRollover');
const { buildInsights } = require('../services/insightsService');

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_NUMBER = {};
MONTHS.forEach((m, i) => { MONTH_NUMBER[m] = i + 1; });

const toArchiveSummary = (a) => ({
  key: a.key,
  label: a.label,
  year: a.year,
  monthIndex: a.monthIndex,
  salaryTotal: a.salaryTotal,
  expenseTotal: a.expenseTotal,
  balance: a.balance,
  savingsRate: a.savingsRate,
  salaryCount: a.salaryCount,
  expenseCount: a.expenseCount,
  archivedAt: a.archivedAt,
});

// @desc    All data the Dashboard needs in one request
// @route   GET /api/dashboard
// @access  Private
const getDashboard = async (req, res) => {
  try {
    const db = admin.firestore();
    const uid = req.user.id;

    // Make sure last month is archived before we read the live data
    try {
      await rolloverUser(db, uid);
    } catch (error) {
      console.error('Dashboard rollover failed:', error.message);
    }

    const now = new Date();
    const monthName = MONTHS[now.getMonth()];
    const year = String(now.getFullYear());
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevKey = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;

    const [expSnap, salSnap, billSnap, budgetSnap, savSnap, archSnap, lastArchiveSnap] = await Promise.all([
      db.collection('expenses').where('user', '==', uid).get(),
      db.collection('salaries').where('user', '==', uid).get(),
      db.collection('bills').where('user', '==', uid).get(),
      db.collection('budgets')
        .where('user', '==', uid)
        .where('month', '==', monthName)
        .where('year', '==', year)
        .limit(1)
        .get(),
      db.collection('savingsGoals').where('user', '==', uid).get(),
      db.collection('monthlyArchives').where('user', '==', uid).get(),
      db.collection('monthlyArchives').doc(archiveDocId(uid, prevKey)).get(),
    ]);

    const expenses = expSnap.docs
      .map((d) => ({ _id: d.id, ...d.data() }))
      .filter((e) => !e.archived)
      .sort((a, b) => new Date(b.date) - new Date(a.date));

    const salaries = salSnap.docs
      .map((d) => ({ _id: d.id, ...d.data() }))
      .filter((s) => !s.archived)
      .sort((a, b) => {
        if (a.year !== b.year) return b.year - a.year;
        return (MONTH_NUMBER[b.month] || 0) - (MONTH_NUMBER[a.month] || 0);
      });

    const bills = billSnap.docs
      .map((d) => ({ _id: d.id, ...d.data() }))
      .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));

    const budget = budgetSnap.empty ? null : { _id: budgetSnap.docs[0].id, ...budgetSnap.docs[0].data() };

    const savingsGoals = savSnap.docs.map((d) => {
      const { user: _u, ...data } = d.data(); // eslint-disable-line no-unused-vars
      return { _id: d.id, ...data };
    });

    const archives = archSnap.docs
      .map((d) => toArchiveSummary(d.data()))
      .sort((a, b) => (a.key < b.key ? 1 : -1));

    const lastMonth = lastArchiveSnap.exists ? lastArchiveSnap.data() : null;

    const insights = buildInsights({ expenses, salaries, bills, budget, lastMonth, now });

    res.json({ expenses, salaries, bills, budget, savingsGoals, archives, insights });
  } catch (error) {
    console.error('getDashboard error:', error.message);
    res.status(500).json({ message: 'Unable to load dashboard data.' });
  }
};

module.exports = { getDashboard };
