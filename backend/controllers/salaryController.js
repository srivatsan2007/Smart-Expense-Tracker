const { admin } = require('../db');
const { rolloverUser } = require('../services/monthlyRollover');
const { currentMonthKey, monthKeyOfSalary } = require('../services/monthUtils');
const upiSvc = require('../services/upi/upiService');
const { isValidPaymentMethod } = require('../services/upi/validation');
const { parsePositiveAmount, sanitizeText } = require('../services/financialValidation');

// If a salary is recorded for a past month it belongs in that month's archive right away
const archiveIfPastMonth = async (userId, record) => {
  const key = monthKeyOfSalary(record);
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

// @desc    Get all salaries for a user
// @route   GET /api/salaries
// @access  Private
const getSalaries = async (req, res) => {
  try {
    const db = admin.firestore();
    const snapshot = await db.collection('salaries')
      .where('user', '==', req.user.id)
      .get();
      
    let salaries = snapshot.docs.map(doc => ({ _id: doc.id, ...doc.data() }));

    // Past months live in the archive; only the current month is shown unless asked otherwise
    if (req.query.includeArchived !== 'true') {
      salaries = salaries.filter(s => !s.archived);
    }
    
    // Sort in memory to avoid requiring Firestore composite indexes
    salaries.sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year; // Descending year
      const months = { "January":1, "February":2, "March":3, "April":4, "May":5, "June":6, "July":7, "August":8, "September":9, "October":10, "November":11, "December":12 };
      return months[b.month] - months[a.month]; // Descending month
    });
    
    res.json(salaries);
  } catch (error) {
    console.error('getSalaries error:', error.message);
    res.status(500).json({ message: error.message });
  }
};

// @desc    Add a new salary
// @route   POST /api/salaries
// @access  Private
const createSalary = async (req, res) => {
  const { amount, month, year, paymentMethod } = req.body;

  const validAmount = parsePositiveAmount(amount);
  if (validAmount === null) {
    return res.status(400).json({ message: 'Salary amount must be a valid positive number.' });
  }
  const cleanMonth = sanitizeText(month, 20);
  const parsedYear = Number(year);
  if (!cleanMonth || !Number.isInteger(parsedYear) || parsedYear < 1970 || parsedYear > 2100) {
    return res.status(400).json({ message: 'Valid month and year are required.' });
  }

  try {
    const db = admin.firestore();
    const salaryData = {
      user: req.user.id,
      amount: validAmount,
      month: cleanMonth,
      year: parsedYear
    };

    // Optional payment method (additive field). Without it the document is exactly what it always was.
    if (paymentMethod !== undefined) {
      if (!isValidPaymentMethod(paymentMethod)) {
        return res.status(400).json({ message: 'Invalid payment method' });
      }
      salaryData.paymentMethod = paymentMethod;
    }
    if (req.body.incomeCategory) salaryData.incomeCategory = String(req.body.incomeCategory).slice(0, 60);

    if (req.body.upi) {
      if (paymentMethod !== 'UPI') {
        return res.status(400).json({ message: 'UPI details can only be saved when the payment method is UPI' });
      }
      const input = upiSvc.upiInputFor(req.body.upi, {
        direction: 'incoming', amount: salaryData.amount, defaultAt: new Date().toISOString(),
      });
      const { id, data } = await upiSvc.createUpi(db, req.user.id, input, { createLinked: { type: 'income', data: salaryData } });
      const archivedMonth = await archiveIfPastMonth(req.user.id, salaryData);
      return res.status(201).json({
        _id: data.linkedId, ...salaryData, upiTransactionId: id, upi: upiSvc.toPublic(id, data),
        ...(archivedMonth && { archivedMonth }),
      });
    }

    const docRef = await db.collection('salaries').add(salaryData);
    const archivedMonth = await archiveIfPastMonth(req.user.id, salaryData);
    res.status(201).json({ _id: docRef.id, ...salaryData, ...(archivedMonth && { archivedMonth }) });
  } catch (error) {
    if (error instanceof upiSvc.UpiError) {
      const body = { message: error.message };
      if (error.code) body.code = error.code;
      if (error.fields) body.fields = error.fields;
      if (error.existing) body.existing = error.existing;
      return res.status(error.status).json(body);
    }
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update a salary
// @route   PUT /api/salaries/:id
// @access  Private
const updateSalary = async (req, res) => {
  const { amount, month, year } = req.body;

  try {
    const db = admin.firestore();
    const salaryRef = db.collection('salaries').doc(req.params.id);
    const doc = await salaryRef.get();

    if (doc.exists) {
      if (doc.data().user !== req.user.id) {
        return res.status(403).json({ message: 'Not authorized to update this salary' });
      }

      const updateData = {};
      if (amount !== undefined) {
        const validAmount = parsePositiveAmount(amount);
        if (validAmount === null) {
          return res.status(400).json({ message: 'Salary amount must be a valid positive number.' });
        }
        updateData.amount = validAmount;
      }
      if (month !== undefined) updateData.month = sanitizeText(month, 20);
      if (year !== undefined) {
        const parsedYear = Number(year);
        if (!Number.isInteger(parsedYear) || parsedYear < 1970 || parsedYear > 2100) {
          return res.status(400).json({ message: 'Valid year is required.' });
        }
        updateData.year = parsedYear;
      }

      await salaryRef.update(updateData);
      if (updateData.amount !== undefined && doc.data().upiTransactionId) {
        await upiSvc.syncLinkedAmount(db, req.user.id, doc.data().upiTransactionId, updateData.amount);
      }
      
      const archivedMonth = (month !== undefined || year !== undefined)
        ? await archiveIfPastMonth(req.user.id, { ...doc.data(), ...updateData })
        : null;
      const updatedDoc = await salaryRef.get();
      res.json({ _id: updatedDoc.id, ...updatedDoc.data(), ...(archivedMonth && { archivedMonth }) });
    } else {
      res.status(404).json({ message: 'Salary not found' });
    }
  } catch (error) {
    console.error('salaryController error:', error.message);
    res.status(500).json({ message: 'Unable to process salary request.' });
  }
};

// @desc    Delete a salary
// @route   DELETE /api/salaries/:id
// @access  Private
const deleteSalary = async (req, res) => {
  try {
    const db = admin.firestore();
    const salaryRef = db.collection('salaries').doc(req.params.id);
    const doc = await salaryRef.get();

    if (doc.exists) {
      if (doc.data().user !== req.user.id) {
        return res.status(403).json({ message: 'Not authorized to delete this salary' });
      }
      const upiLinked = doc.data().upiTransactionId;
      await salaryRef.delete();
      if (upiLinked) {
        try { await upiSvc.detachLinked(db, req.user.id, 'income', req.params.id); }
        catch (err) { console.warn('Could not detach UPI record after income delete:', err.message); }
      }
      res.json({ message: 'Salary removed' });
    } else {
      res.status(404).json({ message: 'Salary not found' });
    }
  } catch (error) {
    console.error('salaryController error:', error.message);
    res.status(500).json({ message: 'Unable to process salary request.' });
  }
};

module.exports = {
  getSalaries,
  createSalary,
  updateSalary,
  deleteSalary
};
