'use strict';

/**
 * Shared financial & input validation helpers for RupeeRise controllers.
 */

const DEFAULT_MAX_AMOUNT = 1_000_000_000; // ₹100 Crore upper sanity bound

function parsePositiveAmount(value, { allowZero = false, max = DEFAULT_MAX_AMOUNT } = {}) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return null;

  const num = typeof value === 'string' ? Number(value.trim().replace(/,/g, '')) : Number(value);
  if (!Number.isFinite(num)) return null;
  if (allowZero ? num < 0 : num <= 0) return null;
  if (num > max) return null;

  return Math.round(num * 100) / 100;
}

function sanitizeText(value, maxLen = 200) {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, maxLen);
}

module.exports = {
  parsePositiveAmount,
  sanitizeText,
  DEFAULT_MAX_AMOUNT,
};
