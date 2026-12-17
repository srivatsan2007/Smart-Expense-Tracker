'use strict';

const multer = require('multer');
const crypto = require('crypto');
const { admin } = require('../db');
const { parseStatementFile } = require('../services/statementParser');
const { findExistingImport, recordImportedExpense } = require('../services/importRecorder');
const { parsePositiveAmount, sanitizeText } = require('../services/financialValidation');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(new Date(v).getTime());

// @desc    Preview transactions from a bank statement file (CSV, XLSX, PDF). Nothing is saved.
// @route   POST /api/statements/preview
// @access  Private
const previewStatement = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'Please choose a bank statement file.' });
  }
  try {
    let rows;
    try {
      rows = await parseStatementFile({ buffer: req.file.buffer, filename: req.file.originalname, mimetype: req.file.mimetype });
    } catch (err) {
      return res.status(err.status || 400).json({ message: err.message || 'Could not read this statement file.' });
    }

    if (!rows.length) {
      return res.status(422).json({ message: 'No transactions were found in this file. Check that it is a bank statement CSV, XLSX or text PDF.' });
    }

    const db = admin.firestore();
    const limited = rows.slice(0, 500);
    const checked = [];
    for (const row of limited) {
      const existing = await findExistingImport(db, req.user.id, row.importRef);
      checked.push({ ...row, duplicate: Boolean(existing) });
    }

    res.json({
      success: true,
      fileName: req.file.originalname,
      total: rows.length,
      truncated: rows.length > limited.length,
      rows: checked,
    });
  } catch (error) {
    console.error('previewStatement error:', error.message);
    res.status(500).json({ message: 'Could not read this statement file.' });
  }
};

// @desc    Import chosen statement rows as expenses. Only outgoing rows are accepted.
// @route   POST /api/statements/import
// @access  Private
const importStatement = async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
  if (!rows || !rows.length) {
    return res.status(400).json({ message: 'No transactions selected for import.' });
  }
  if (rows.length > 500) {
    return res.status(400).json({ message: 'You can import up to 500 transactions at one time.' });
  }

  try {
    const db = admin.firestore();
    let imported = 0;
    let duplicates = 0;
    const skipped = [];

    for (const raw of rows) {
      const amount = parsePositiveAmount(raw.amount);
      const category = sanitizeText(raw.category, 60) || 'Other';
      const description = sanitizeText(raw.description, 500) || 'Bank transaction';
      if (!amount || !isDate(raw.date)) {
        skipped.push({ description, reason: 'Invalid date or amount' });
        continue;
      }
      if (raw.direction === 'credit') {
        skipped.push({ description, reason: 'Money received (not an expense)' });
        continue;
      }
      const importRef = raw.importRef && /^stmt:[a-f0-9]{32}$/.test(String(raw.importRef))
        ? raw.importRef
        : 'stmt:' + crypto.createHash('sha256').update(`${raw.date}|${amount}|${description.toLowerCase()}`).digest('hex').slice(0, 32);

      const result = await recordImportedExpense(db, req.user.id, {
        amount,
        category,
        description,
        date: raw.date,
        paymentMethod: sanitizeText(raw.paymentMethod, 40) || 'Bank Transfer',
        importSource: 'bank_statement',
        importRef,
      });
      if (result.status === 'imported') imported += 1;
      else duplicates += 1;
    }

    res.status(imported ? 201 : 200).json({ success: true, imported, duplicates, skipped });
  } catch (error) {
    console.error('importStatement error:', error.message);
    res.status(500).json({ message: 'Could not import the selected transactions.' });
  }
};

module.exports = { upload, previewStatement, importStatement };
