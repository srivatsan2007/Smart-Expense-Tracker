'use strict';

const {
  getUserPreferences,
  saveUserPreferences,
  resetUserPreferences,
} = require('../services/preferencesService');

const getPreferences = async (req, res) => {
  try {
    const prefs = await getUserPreferences(req.user.id);
    res.json(prefs);
  } catch (err) {
    console.error('Get preferences error:', err);
    res.status(500).json({ message: 'Failed to load preferences' });
  }
};

const updatePreferences = async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ message: 'Invalid preferences payload' });
    }
    const saved = await saveUserPreferences(req.user.id, req.body);
    res.json(saved);
  } catch (err) {
    console.error('Update preferences error:', err);
    res.status(500).json({ message: 'Failed to save preferences' });
  }
};

const resetPreferences = async (req, res) => {
  try {
    const section = req.body && typeof req.body.section === 'string' ? req.body.section : 'all';
    if (!['all', 'dashboard', 'sidebar', 'appearance'].includes(section)) {
      return res.status(400).json({ message: 'Invalid reset section' });
    }
    const reset = await resetUserPreferences(req.user.id, section);
    res.json(reset);
  } catch (err) {
    console.error('Reset preferences error:', err);
    res.status(500).json({ message: 'Failed to reset preferences' });
  }
};

module.exports = {
  getPreferences,
  updatePreferences,
  resetPreferences,
};
