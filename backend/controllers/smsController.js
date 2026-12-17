'use strict';

const { admin } = require('../db');
const { parseSmsList } = require('../services/smsParser');
const { recordImportedExpense } = require('../services/importRecorder');

// @desc    Import bank SMS messages as expenses. Only clear outgoing payments are saved.
// @route   POST /api/sms/import
// @access  Private
const importSms = async (req, res) => {
  const input = req.body?.messages;
  const messages = Array.isArray(input) ? input : (typeof req.body?.text === 'string' ? [req.body.text] : []);
  if (!messages.length) {
    return res.status(400).json({ message: 'No SMS messages were sent for import.' });
  }
  if (messages.length > 500) {
    return res.status(400).json({ message: 'You can check up to 500 SMS messages at one time.' });
  }

  try {
    const db = admin.firestore();
    const parsed = parseSmsList(messages.slice(0, 500));
    let imported = 0;
    let duplicates = 0;
    let skipped = 0;
    const importedItems = [];

    for (const sms of parsed) {
      if (!sms.canAutoRecord) {
        skipped += 1;
        continue;
      }
      const result = await recordImportedExpense(db, req.user.id, {
        amount: sms.amount,
        category: sms.category,
        description: sms.merchant || 'Bank payment (SMS)',
        date: sms.date,
        paymentMethod: 'UPI',
        importSource: 'sms',
        importRef: sms.importRef,
      });
      if (result.status === 'imported') {
        imported += 1;
        importedItems.push(result.expense);
      } else {
        duplicates += 1;
      }
    }

    res.json({ success: true, checked: parsed.length, imported, duplicates, skipped, expenses: importedItems });
  } catch (error) {
    console.error('importSms error:', error.message);
    res.status(500).json({ message: 'Could not import SMS transactions.' });
  }
};

module.exports = { importSms };
