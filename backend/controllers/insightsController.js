'use strict';

const { admin } = require('../db');
const { buildInsights } = require('../services/insightsService');
const { archiveDocId } = require('../services/monthlyRollover');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// @desc    Smart spending insights for the current month (rule based, no external AI service)
// @route   GET /api/insights
// @access  Private
const getInsights = async (req, res) => {
  try {
    const db = admin.firestore();
    const now = new Date();
    const monthName = MONTHS[now.getMonth()];
    const year = String(now.getFullYear());

    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevKey = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;

    const [expSnap, salSnap, billSnap, budgetSnap, lastArchiveSnap] = await Promise.all([
      db.collection('expenses').where('user', '==', req.user.id).get(),
      db.collection('salaries').where('user', '==', req.user.id).get(),
      db.collection('bills').where('user', '==', req.user.id).get(),
      db.collection('budgets').where('user', '==', req.user.id).where('month', '==', monthName).where('year', '==', year).limit(1).get(),
      db.collection('monthlyArchives').doc(archiveDocId(req.user.id, prevKey)).get(),
    ]);

    const expenses = expSnap.docs.map((d) => ({ _id: d.id, ...d.data() })).filter((e) => !e.archived);
    const salaries = salSnap.docs.map((d) => ({ _id: d.id, ...d.data() })).filter((s) => !s.archived);
    const bills = billSnap.docs.map((d) => ({ _id: d.id, ...d.data() }));
    const budget = budgetSnap.empty ? null : budgetSnap.docs[0].data();
    const lastMonth = lastArchiveSnap.exists ? lastArchiveSnap.data() : null;

    const result = buildInsights({ expenses, salaries, bills, budget, lastMonth, now });
    res.json(result);
  } catch (error) {
    console.error('getInsights error:', error.message);
    res.status(500).json({ message: 'Unable to build insights right now.' });
  }
};

module.exports = { getInsights };
