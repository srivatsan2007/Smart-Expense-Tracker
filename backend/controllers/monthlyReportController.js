'use strict';

const { admin } = require('../db');
const { isValidMonthKey, currentMonthKey } = require('../services/monthUtils');
const {
  reportDocId,
  previousMonthKey,
  buildMonthlyReportPdfBuffer,
  generateMonthlyReportForUser,
} = require('../services/monthlyReportService');

const toSummary = (doc) => {
  const s = doc.report?.summary || {};
  return {
    key: doc.key,
    label: doc.label,
    filename: doc.filename,
    status: doc.status,
    downloaded: Boolean(doc.downloaded),
    downloadedAt: doc.downloadedAt || null,
    notificationRead: Boolean(doc.notificationRead),
    generatedAt: doc.generatedAt || null,
    lastError: doc.lastError || null,
    totalIncome: s.totalIncome || 0,
    totalExpenses: s.totalExpenses || 0,
    totalBillsPaid: s.totalBillsPaid || 0,
    totalSavingsContributed: s.totalSavingsContributed || 0,
    totalSavingsWithdrawn: s.totalSavingsWithdrawn || 0,
    remainingBalance: s.remainingBalance || 0,
    savingsRate: s.savingsRate ?? null,
  };
};

// @route GET /api/monthly-reports
const listMonthlyReports = async (req, res) => {
  try {
    const db = admin.firestore();
    // Catch-up: ensure previous month report exists if server was asleep at month-end
    const prevKey = previousMonthKey(currentMonthKey());
    const prevRef = db.collection('monthlyReports').doc(reportDocId(req.user.id, prevKey));
    const prevDoc = await prevRef.get();
    if (!prevDoc.exists || prevDoc.data().status === 'failed') {
      try {
        await generateMonthlyReportForUser(db, req.user.id, prevKey);
      } catch (e) {
        console.warn('[MonthlyReport] Catch-up generation warning:', e.message);
      }
    }

    const snap = await db
      .collection('monthlyReports')
      .where('user', '==', req.user.id)
      .get();

    const list = snap.docs
      .map((d) => toSummary(d.data()))
      .sort((a, b) => (a.key < b.key ? 1 : -1));

    res.json(list);
  } catch (error) {
    console.error('listMonthlyReports error:', error.message);
    res.status(500).json({ message: 'Could not load monthly reports.' });
  }
};

// @route GET /api/monthly-reports/pending
const getPendingReports = async (req, res) => {
  try {
    const db = admin.firestore();
    const prevKey = previousMonthKey(currentMonthKey());
    const prevRef = db.collection('monthlyReports').doc(reportDocId(req.user.id, prevKey));
    const prevDoc = await prevRef.get();
    if (!prevDoc.exists || prevDoc.data().status === 'failed') {
      try {
        await generateMonthlyReportForUser(db, req.user.id, prevKey);
      } catch (e) {
        console.warn('[MonthlyReport] Pending catch-up warning:', e.message);
      }
    }

    const snap = await db
      .collection('monthlyReports')
      .where('user', '==', req.user.id)
      .get();

    const pending = snap.docs
      .map((d) => d.data())
      .filter((d) => d.status === 'generated' && (!d.downloaded || !d.notificationRead))
      .map(toSummary)
      .sort((a, b) => (a.key < b.key ? 1 : -1));

    res.json(pending);
  } catch (error) {
    console.error('getPendingReports error:', error.message);
    res.status(500).json({ message: 'Could not check pending monthly reports.' });
  }
};

// @route GET /api/monthly-reports/:key
const getMonthlyReport = async (req, res) => {
  try {
    if (!isValidMonthKey(req.params.key)) {
      return res.status(400).json({ message: 'Invalid month. Use YYYY-MM.' });
    }
    const db = admin.firestore();
    const ref = db.collection('monthlyReports').doc(reportDocId(req.user.id, req.params.key));
    let doc = await ref.get();
    if (!doc.exists) {
      await generateMonthlyReportForUser(db, req.user.id, req.params.key);
      doc = await ref.get();
    }
    const data = doc.data();
    if (!data || data.user !== req.user.id) {
      return res.status(404).json({ message: 'Monthly report not found.' });
    }
    const { user: _u, ...safe } = data;
    res.json(safe);
  } catch (error) {
    console.error('getMonthlyReport error:', error.message);
    res.status(500).json({ message: 'Could not load monthly report.' });
  }
};

// @route GET /api/monthly-reports/:key/pdf
const downloadMonthlyReportPdf = async (req, res) => {
  try {
    if (!isValidMonthKey(req.params.key)) {
      return res.status(400).json({ message: 'Invalid month. Use YYYY-MM.' });
    }
    const db = admin.firestore();
    const ref = db.collection('monthlyReports').doc(reportDocId(req.user.id, req.params.key));
    let doc = await ref.get();
    if (!doc.exists || !doc.data().report) {
      await generateMonthlyReportForUser(db, req.user.id, req.params.key, { force: true });
      doc = await ref.get();
    }
    const data = doc.data();
    if (!data?.report) {
      return res.status(404).json({ message: 'Monthly report not found.' });
    }

    const pdfBuffer = await buildMonthlyReportPdfBuffer(data.report);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${data.filename}"`);
    res.send(pdfBuffer);
  } catch (error) {
    console.error('downloadMonthlyReportPdf error:', error.message);
    res.status(500).json({ message: 'Could not generate monthly PDF.' });
  }
};

// @route POST /api/monthly-reports/:key/ack
const acknowledgeMonthlyReport = async (req, res) => {
  try {
    if (!isValidMonthKey(req.params.key)) {
      return res.status(400).json({ message: 'Invalid month. Use YYYY-MM.' });
    }
    const { downloaded = false, notificationRead = true } = req.body || {};
    const db = admin.firestore();
    const ref = db.collection('monthlyReports').doc(reportDocId(req.user.id, req.params.key));
    const doc = await ref.get();
    if (!doc.exists) {
      return res.status(404).json({ message: 'Monthly report not found.' });
    }

    const patch = { notificationRead: Boolean(notificationRead) };
    if (downloaded) {
      patch.downloaded = true;
      patch.downloadedAt = new Date().toISOString();
    }
    await ref.update(patch);

    const notifRef = db.collection('notifications').doc(`monthly_report_${req.user.id}_${req.params.key}`);
    await notifRef.set(
      {
        read: Boolean(notificationRead),
        downloaded: Boolean(downloaded || doc.data().downloaded),
      },
      { merge: true }
    );

    res.json({ success: true, ...patch });
  } catch (error) {
    console.error('acknowledgeMonthlyReport error:', error.message);
    res.status(500).json({ message: 'Could not update report status.' });
  }
};

// @route POST /api/monthly-reports/:key/retry
const retryMonthlyReport = async (req, res) => {
  try {
    if (!isValidMonthKey(req.params.key)) {
      return res.status(400).json({ message: 'Invalid month. Use YYYY-MM.' });
    }
    const db = admin.firestore();
    const result = await generateMonthlyReportForUser(db, req.user.id, req.params.key, { force: true });
    res.json(toSummary(result.doc));
  } catch (error) {
    console.error('retryMonthlyReport error:', error.message);
    res.status(500).json({ message: 'Retry failed: ' + error.message });
  }
};

module.exports = {
  listMonthlyReports,
  getPendingReports,
  getMonthlyReport,
  downloadMonthlyReportPdf,
  acknowledgeMonthlyReport,
  retryMonthlyReport,
};
