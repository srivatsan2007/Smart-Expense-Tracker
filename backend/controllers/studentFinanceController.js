'use strict';

const { admin } = require('../db');
const {
  getStudentSettings,
  updateStudentSettings,
  addPocketMoneyEntry,
  getPocketMoneySummary,
  listCollegeFees,
  createCollegeFee,
  updateCollegeFee,
  deleteCollegeFee,
  buildSemesterReport,
} = require('../services/studentFinanceService');

const getOverview = async (req, res) => {
  try {
    const db = admin.firestore();
    const [settings, expSnap, fees] = await Promise.all([
      getStudentSettings(db, req.user.id),
      db.collection('expenses').where('user', '==', req.user.id).get(),
      listCollegeFees(db, req.user.id),
    ]);
    const expenses = expSnap.docs.map((d) => ({ _id: d.id, ...d.data() }));
    const pocketMoney = await getPocketMoneySummary(db, req.user.id, expenses);
    const semesterReport = buildSemesterReport({
      expenses,
      semester: settings.semester,
      semesterLimit: settings.budgets.semesterLimit,
    });
    res.json({ success: true, settings, pocketMoney, fees, semesterReport });
  } catch (err) {
    console.error('student getOverview error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load student finance overview.' });
  }
};

const saveSettings = async (req, res) => {
  try {
    const db = admin.firestore();
    const settings = await updateStudentSettings(db, req.user.id, req.body || {});
    res.json({ success: true, settings });
  } catch (err) {
    console.error('student saveSettings error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to save student settings.' });
  }
};

const addAllowance = async (req, res) => {
  try {
    const db = admin.firestore();
    const result = await addPocketMoneyEntry(db, req.user.id, req.body || {});
    res.status(result.duplicate ? 200 : 201).json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message || 'Failed to record allowance.' });
  }
};

const getFees = async (req, res) => {
  try {
    const db = admin.firestore();
    const fees = await listCollegeFees(db, req.user.id);
    res.json({ success: true, fees });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to load college fees.' });
  }
};

const addFee = async (req, res) => {
  try {
    const db = admin.firestore();
    const fee = await createCollegeFee(db, req.user.id, req.body || {});
    res.status(201).json({ success: true, fee });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message || 'Failed to save fee.' });
  }
};

const editFee = async (req, res) => {
  try {
    const db = admin.firestore();
    const fee = await updateCollegeFee(db, req.user.id, req.params.id, req.body || {});
    if (!fee) return res.status(404).json({ success: false, message: 'Fee reminder not found.' });
    res.json({ success: true, fee });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to update fee.' });
  }
};

const removeFee = async (req, res) => {
  try {
    const db = admin.firestore();
    const ok = await deleteCollegeFee(db, req.user.id, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: 'Fee reminder not found.' });
    res.json({ success: true, message: 'Fee reminder deleted.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to delete fee.' });
  }
};

module.exports = {
  getOverview,
  saveSettings,
  addAllowance,
  getFees,
  addFee,
  editFee,
  removeFee,
};
