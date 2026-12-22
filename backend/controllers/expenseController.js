const { admin } = require('../db');
const { rolloverUser } = require('../services/monthlyRollover');
const { currentMonthKey, monthKeyOfDate } = require('../services/monthUtils');
const upiSvc = require('../services/upi/upiService');
const { parsePositiveAmount, sanitizeText } = require('../services/financialValidation');
const { learnMerchantCategory, unlearnMerchantCategory } = require('../services/merchantMemoryService');

// If a record is dated in a past month it belongs in that month's archive right away
const archiveIfPastMonth = async (userId, dateValue) => {
  const key = monthKeyOfDate(dateValue);
  if (key && key < currentMonthKey()) {
    try {
      await rolloverUser(admin.firestore(), userId, { force: true });
      return key;
    } catch (err) {
      console.error('Immediate archive failed:', err.message);
    }
  }
  return null;
};

// Same JSON shape the /api/upi controller uses, so forms can show field errors / the duplicate warning
const sendUpiError = (res, error) => {
  const body = { message: error.message };
  if (error.code) body.code = error.code;
  if (error.fields) body.fields = error.fields;
  if (error.existing) body.existing = error.existing;
  return res.status(error.status).json(body);
};

// @desc    Get all expenses for a user
// @route   GET /api/expenses
// @access  Private
const getExpenses = async (req, res) => {
  try {
    const db = admin.firestore();
    const snapshot = await db.collection('expenses')
      .where('user', '==', req.user.id)
      .get();
      
    let expenses = snapshot.docs.map(doc => ({ _id: doc.id, ...doc.data() }));

    // Past months live in the archive; only the current month is shown unless asked otherwise
    if (req.query.includeArchived !== 'true') {
      expenses = expenses.filter(e => !e.archived);
    }
    
    // Sort in memory (descending by date)
    expenses.sort((a, b) => new Date(b.date) - new Date(a.date));
    
    res.json(expenses);
  } catch (error) {
    console.error('getExpenses error:', error.message);
    res.status(500).json({ message: error.message });
  }
};

// @desc    Create a new expense
// @route   POST /api/expenses
// @access  Private
const createExpense = async (req, res) => {
  const { amount, category, subcategory, description, date, paymentMethod, receiptUrl, expenseType, isMonthly } = req.body;

  const validAmount = parsePositiveAmount(amount);
  if (validAmount === null) {
    return res.status(400).json({ message: 'Expense amount must be a valid positive number.' });
  }
  const cleanCategory = sanitizeText(category, 60);
  if (!cleanCategory) {
    return res.status(400).json({ message: 'Category is required.' });
  }

  try {
    const db = admin.firestore();
    const resolvedType = expenseType || (isMonthly ? 'monthly' : 'daily');
    const expenseData = {
      user: req.user.id,
      amount: validAmount,
      category: cleanCategory,
      ...(subcategory ? { subcategory: sanitizeText(subcategory, 60) } : {}),
      description: sanitizeText(description, 500),
      date: date || Date.now(),
      paymentMethod: sanitizeText(paymentMethod, 40) || 'UPI',
      receiptUrl: receiptUrl || null,
      expenseType: resolvedType, // 'daily' or 'monthly'
      isMonthly: resolvedType === 'monthly',
      createdAt: new Date().toISOString()
    };

    // UPI payment reference supplied: save the expense AND its UPI record in one transaction.
    // A duplicate reference is rejected (409) before anything is written.
    if (req.body.upi) {
      if (expenseData.paymentMethod !== 'UPI') {
        return res.status(400).json({ message: 'UPI details can only be saved when the payment method is UPI' });
      }
      const input = upiSvc.upiInputFor(req.body.upi, {
        direction: 'outgoing', amount: expenseData.amount, defaultAt: new Date().toISOString(),
      });
      const { id, data } = await upiSvc.createUpi(db, req.user.id, input, { createLinked: { type: 'expense', data: expenseData } });
      const archivedMonth = await archiveIfPastMonth(req.user.id, expenseData.date);
      return res.status(201).json({
        _id: data.linkedId, ...expenseData, upiTransactionId: id, upi: upiSvc.toPublic(id, data),
        ...(archivedMonth && { archivedMonth }),
      });
    }

    const docRef = await db.collection('expenses').add(expenseData);
    const archivedMonth = await archiveIfPastMonth(req.user.id, expenseData.date);
    if (expenseData.description) {
      try {
        await learnMerchantCategory(db, req.user.id, {
          merchant: expenseData.description,
          category: expenseData.category,
          subcategory: expenseData.subcategory || '',
          date: expenseData.date,
          upiId: req.body.upi?.upiId || '',
        });
      } catch { /* non-blocking */ }
    }
    res.status(201).json({ _id: docRef.id, ...expenseData, ...(archivedMonth && { archivedMonth }) });
  } catch (error) {
    if (error instanceof upiSvc.UpiError) return sendUpiError(res, error);
    console.error('createExpense error:', error.message);
    res.status(500).json({ message: 'Unable to create expense.' });
  }
};

// @desc    Update an expense
// @route   PUT /api/expenses/:id
// @access  Private
const updateExpense = async (req, res) => {
  const { amount, category, subcategory, description, date, paymentMethod, receiptUrl, expenseType, isMonthly } = req.body;

  try {
    const db = admin.firestore();
    const expenseRef = db.collection('expenses').doc(req.params.id);
    const doc = await expenseRef.get();

    if (doc.exists) {
      if (doc.data().user !== req.user.id) {
        return res.status(401).json({ message: 'Not authorized to update this expense' });
      }

      const updateData = {
        updatedAt: new Date().toISOString()
      };
      if (amount !== undefined) {
        const validAmount = parsePositiveAmount(amount);
        if (validAmount === null) {
          return res.status(400).json({ message: 'Expense amount must be a valid positive number.' });
        }
        updateData.amount = validAmount;
      }
      if (category !== undefined) updateData.category = sanitizeText(category, 60);
      if (subcategory !== undefined) updateData.subcategory = sanitizeText(subcategory, 60);
      if (description !== undefined) updateData.description = sanitizeText(description, 500);
      if (date !== undefined) updateData.date = date;
      if (paymentMethod !== undefined) updateData.paymentMethod = paymentMethod;
      if (receiptUrl !== undefined) updateData.receiptUrl = receiptUrl;
      if (expenseType !== undefined || isMonthly !== undefined) {
        const resolved = expenseType || (isMonthly ? 'monthly' : 'daily');
        updateData.expenseType = resolved;
        updateData.isMonthly = resolved === 'monthly';
      }

      const existing = doc.data();
      const finalMethod = paymentMethod !== undefined ? paymentMethod : existing.paymentMethod;

      if (req.body.upi) {
        // Adding UPI details to an expense that has none yet: edit + link atomically
        if (existing.upiTransactionId) {
          return res.status(400).json({ message: 'This expense already has a UPI reference. Manage it from UPI Transactions.' });
        }
        if (finalMethod !== 'UPI') {
          return res.status(400).json({ message: 'UPI details can only be saved when the payment method is UPI' });
        }
        const finalAmount = updateData.amount !== undefined ? updateData.amount : existing.amount;
        const input = upiSvc.upiInputFor(req.body.upi, {
          direction: 'outgoing', amount: finalAmount, defaultAt: new Date().toISOString(),
        });
        await upiSvc.createUpi(db, req.user.id, input, {
          linkExisting: { type: 'expense', id: req.params.id, patch: updateData },
        });
      } else {
        // Keep an existing UPI link consistent with the edit
        if (existing.upiTransactionId) {
          if (finalMethod !== 'UPI') {
            await upiSvc.detachLinked(db, req.user.id, 'expense', req.params.id);
            updateData.upiTransactionId = null;
          } else if (updateData.amount !== undefined) {
            await upiSvc.syncLinkedAmount(db, req.user.id, existing.upiTransactionId, updateData.amount);
          }
        }
        await expenseRef.update(updateData);
      }
      
      const archivedMonth = date !== undefined ? await archiveIfPastMonth(req.user.id, date) : null;
      const updatedDoc = await expenseRef.get();
      const updatedData = updatedDoc.data();
      // Keep merchant memory counts accurate when category/subcategory/description changes.
      if (category !== undefined || subcategory !== undefined || description !== undefined) {
        const changed = (existing.category !== updatedData.category)
          || ((existing.subcategory || '') !== (updatedData.subcategory || ''))
          || ((existing.description || '') !== (updatedData.description || ''));
        if (changed) {
          try {
            if (existing.description) {
              await unlearnMerchantCategory(db, req.user.id, {
                merchant: existing.description,
                category: existing.category,
                subcategory: existing.subcategory || '',
              });
            }
            if (updatedData.description) {
              await learnMerchantCategory(db, req.user.id, {
                merchant: updatedData.description,
                category: updatedData.category,
                subcategory: updatedData.subcategory || '',
                date: updatedData.date,
              });
            }
          } catch { /* non-blocking */ }
        }
      }
      res.json({ _id: updatedDoc.id, ...updatedData, ...(archivedMonth && { archivedMonth }) });
    } else {
      res.status(404).json({ message: 'Expense not found' });
    }
  } catch (error) {
    if (error instanceof upiSvc.UpiError) return sendUpiError(res, error);
    console.error('updateExpense error:', error.message);
    res.status(500).json({ message: 'Unable to update expense.' });
  }
};

// @desc    Delete an expense
// @route   DELETE /api/expenses/:id
// @access  Private
const deleteExpense = async (req, res) => {
  try {
    const db = admin.firestore();
    const expenseRef = db.collection('expenses').doc(req.params.id);
    const doc = await expenseRef.get();

    if (doc.exists) {
      if (doc.data().user !== req.user.id) {
        return res.status(401).json({ message: 'Not authorized to delete this expense' });
      }
      const prevData = doc.data();
      const upiLinked = prevData.upiTransactionId;
      await expenseRef.delete();
      if (prevData.description) {
        try {
          await unlearnMerchantCategory(db, req.user.id, {
            merchant: prevData.description,
            category: prevData.category,
            subcategory: prevData.subcategory || '',
          });
        } catch { /* non-blocking */ }
      }
      if (upiLinked) {
        // The payment proof is kept; it simply becomes an unlinked UPI record
        try { await upiSvc.detachLinked(db, req.user.id, 'expense', req.params.id); }
        catch (err) { console.warn('Could not detach UPI record after expense delete:', err.message); }
      }
      res.json({ message: 'Expense removed' });
    } else {
      res.status(404).json({ message: 'Expense not found' });
    }
  } catch (error) {
    console.error('deleteExpense error:', error.message);
    res.status(500).json({ message: 'Unable to delete expense.' });
  }
};

module.exports = {
  getExpenses,
  createExpense,
  updateExpense,
  deleteExpense
};
