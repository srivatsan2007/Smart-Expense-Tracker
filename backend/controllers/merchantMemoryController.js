'use strict';

const { admin } = require('../db');
const {
  getAutoSuggestEnabled,
  setAutoSuggestEnabled,
  suggestMerchantCategory,
  listMerchantMemories,
  updateMerchantPreference,
  deleteMerchantMemory,
  clearAllMerchantMemories,
  learnMerchantCategory,
} = require('../services/merchantMemoryService');

const getMemories = async (req, res) => {
  try {
    const db = admin.firestore();
    const search = String(req.query.search || '');
    const [items, autoSuggestEnabled] = await Promise.all([
      listMerchantMemories(db, req.user.id, search),
      getAutoSuggestEnabled(db, req.user.id),
    ]);
    res.json({ success: true, autoSuggestEnabled, items });
  } catch (err) {
    console.error('getMemories error:', err);
    res.status(500).json({ success: false, message: 'Failed to load merchant memory.' });
  }
};

const getSuggestion = async (req, res) => {
  try {
    const db = admin.firestore();
    const merchant = String(req.query.merchant || req.body?.merchant || '');
    const description = String(req.query.description || req.body?.description || '');
    const upiId = String(req.query.upiId || req.body?.upiId || '');
    const receiptText = String(req.query.receiptText || req.body?.receiptText || '');
    const suggestion = await suggestMerchantCategory(db, req.user.id, {
      merchant,
      description,
      upiId,
      receiptText,
    });
    res.json({ success: true, suggestion });
  } catch (err) {
    console.error('getSuggestion error:', err);
    res.status(500).json({ success: false, message: 'Failed to suggest category.' });
  }
};

const updateSettings = async (req, res) => {
  try {
    const db = admin.firestore();
    const enabled = req.body && req.body.autoSuggestEnabled !== undefined
      ? Boolean(req.body.autoSuggestEnabled)
      : true;
    const out = await setAutoSuggestEnabled(db, req.user.id, enabled);
    res.json({ success: true, ...out });
  } catch (err) {
    console.error('updateSettings error:', err);
    res.status(500).json({ success: false, message: 'Failed to update merchant memory settings.' });
  }
};

const updateMemory = async (req, res) => {
  try {
    const db = admin.firestore();
    const updated = await updateMerchantPreference(db, req.user.id, req.params.id, {
      preferredCategory: req.body?.preferredCategory,
      preferredSubcategory: req.body?.preferredSubcategory,
    });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Merchant memory not found.' });
    }
    res.json({ success: true, item: updated });
  } catch (err) {
    console.error('updateMemory error:', err);
    res.status(500).json({ success: false, message: 'Failed to update merchant memory.' });
  }
};

const removeMemory = async (req, res) => {
  try {
    const db = admin.firestore();
    const ok = await deleteMerchantMemory(db, req.user.id, req.params.id);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Merchant memory not found.' });
    }
    res.json({ success: true, message: 'Merchant memory deleted.' });
  } catch (err) {
    console.error('removeMemory error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete merchant memory.' });
  }
};

const clearMemories = async (req, res) => {
  try {
    const db = admin.firestore();
    const deleted = await clearAllMerchantMemories(db, req.user.id);
    res.json({ success: true, deleted, message: 'All merchant memories cleared.' });
  } catch (err) {
    console.error('clearMemories error:', err);
    res.status(500).json({ success: false, message: 'Failed to clear merchant memories.' });
  }
};

const confirmLearning = async (req, res) => {
  try {
    const db = admin.firestore();
    const item = await learnMerchantCategory(db, req.user.id, req.body || {});
    res.json({ success: true, item });
  } catch (err) {
    console.error('confirmLearning error:', err);
    res.status(500).json({ success: false, message: 'Failed to save merchant memory.' });
  }
};

module.exports = {
  getMemories,
  getSuggestion,
  updateSettings,
  updateMemory,
  removeMemory,
  clearMemories,
  confirmLearning,
};
