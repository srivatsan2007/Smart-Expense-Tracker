const { admin } = require('../db');
const { parsePositiveAmount, sanitizeText } = require('../services/financialValidation');
const { getDailySpendingLimitForUser } = require('../services/dailySpendingService');

// @desc    Get budget for a specific month and year
// @route   GET /api/budget
// @access  Private
const getBudget = async (req, res) => {
  const { month, year } = req.query;

  try {
    const db = admin.firestore();
    const snapshot = await db.collection('budgets')
      .where('user', '==', req.user.id)
      .where('month', '==', String(month))
      .where('year', '==', String(year))
      .limit(1)
      .get();

    if (!snapshot.empty) {
      const doc = snapshot.docs[0];
      res.json({ _id: doc.id, ...doc.data() });
    } else {
      res.json({ message: 'No budget set for this month' });
    }
  } catch (error) {
    console.error('getBudget error:', error.message);
    res.status(500).json({ message: 'Unable to fetch budget.' });
  }
};

// @desc    Create or update budget
// @route   POST /api/budget
// @access  Private
const setBudget = async (req, res) => {
  const { monthlyLimit, categoryLimits, month, year } = req.body;

  if (monthlyLimit !== undefined) {
    const validLimit = parsePositiveAmount(monthlyLimit, { allowZero: true });
    if (validLimit === null) {
      return res.status(400).json({ message: 'Monthly limit must be a valid non-negative number.' });
    }
  }

  const cleanMonth = sanitizeText(month, 20);
  const cleanYear = sanitizeText(year, 10);
  if (!cleanMonth || !cleanYear) {
    return res.status(400).json({ message: 'Month and year are required.' });
  }

  let validatedCategories;
  if (Array.isArray(categoryLimits)) {
    validatedCategories = [];
    for (const item of categoryLimits.slice(0, 50)) {
      const limit = parsePositiveAmount(item?.limit, { allowZero: true });
      const cat = sanitizeText(item?.category, 60);
      if (limit === null || !cat) {
        return res.status(400).json({ message: 'Each category limit must have a valid category and non-negative amount.' });
      }
      validatedCategories.push({ category: cat, limit });
    }
  }

  try {
    const db = admin.firestore();
    const snapshot = await db.collection('budgets')
      .where('user', '==', req.user.id)
      .where('month', '==', cleanMonth)
      .where('year', '==', cleanYear)
      .limit(1)
      .get();

    if (!snapshot.empty) {
      const doc = snapshot.docs[0];
      const budgetRef = db.collection('budgets').doc(doc.id);

      const updateData = {};
      if (monthlyLimit !== undefined) updateData.monthlyLimit = parsePositiveAmount(monthlyLimit, { allowZero: true });
      if (validatedCategories !== undefined) updateData.categoryLimits = validatedCategories;

      await budgetRef.update(updateData);

      const updatedDoc = await budgetRef.get();
      res.json({ _id: updatedDoc.id, ...updatedDoc.data() });
    } else {
      const budgetData = {
        user: req.user.id,
        monthlyLimit: monthlyLimit !== undefined ? parsePositiveAmount(monthlyLimit, { allowZero: true }) : 0,
        categoryLimits: validatedCategories || [],
        month: cleanMonth,
        year: cleanYear
      };
      const docRef = await db.collection('budgets').add(budgetData);
      res.status(201).json({ _id: docRef.id, ...budgetData });
    }
  } catch (error) {
    console.error('setBudget error:', error.message);
    res.status(500).json({ message: 'Unable to save budget.' });
  }
};

// @desc    Get daily spending limit for current month (Asia/Kolkata)
// @route   GET /api/budget/daily-limit
// @access  Private
const getDailySpendingLimit = async (req, res) => {
  try {
    const db = admin.firestore();
    const summary = await getDailySpendingLimitForUser(db, req.user.id);
    res.json({ success: true, ...summary });
  } catch (error) {
    console.error('getDailySpendingLimit error:', error.message);
    res.status(500).json({ success: false, message: 'Unable to calculate daily spending limit.' });
  }
};

module.exports = {
  getBudget,
  setBudget,
  getDailySpendingLimit,
};
