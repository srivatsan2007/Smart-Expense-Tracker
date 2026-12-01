'use strict';

// Pure validation + normalisation for UPI payment-reference records.
// No database / framework dependencies, so it is trivially unit-testable.
//
// IMPORTANT: everything here validates what the USER TYPED. RupeeRise does not verify a payment
// with any bank or UPI network (see docs/UPI_TRACKER.md, "Integration limitation").

const PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Other'];
// Records created before this feature may carry 'Net Banking'. It stays readable/filterable.
const LEGACY_PAYMENT_METHODS = ['Net Banking'];

const UPI_APPS = ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Other'];
const UPI_STATUSES = ['success', 'pending', 'failed'];
const DIRECTIONS = ['outgoing', 'incoming'];

const MAX_AMOUNT = 10000000; // ₹1 crore: same sanity ceiling used for OCR amounts elsewhere
const MAX_NOTES = 500;
const MAX_NAME = 100;
const MAX_CATEGORY = 60;

// UPI transaction ids / UTRs / RRNs differ per app and bank (12-digit RRNs, "T2611…" ids, 20-35 char refs).
// Accept 6-35 letters/digits, with a few separators that apps print inside references.
const REF_PATTERN = /^[A-Z0-9][A-Z0-9\-_/.]{5,34}$/;
// Virtual payment address: handle@psp
const UPI_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

// "  utr 4123 4567 8901 " -> "UTR412345678901". Used for storage AND duplicate comparison.
const normalizeReference = (value) => {
  if (isBlank(value)) return null;
  return String(value).replace(/\s+/g, '').toUpperCase();
};

const normalizeUpiId = (value) => {
  if (isBlank(value)) return null;
  return String(value).trim().toLowerCase();
};

const cleanText = (value) => String(value).replace(/\s+/g, ' ').trim();

// Rounds to paise and rejects anything that is not a finite positive amount
const parseAmount = (value) => {
  if (value === '' || value === null || value === undefined || typeof value === 'boolean') return NaN;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100) / 100;
};

const parseDateTime = (value) => {
  if (isBlank(value)) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Validate a UPI record payload.
 * @param {object} input   raw request body (or the `upi` sub-object of an expense/income body)
 * @param {object} opts    { partial: bool (PUT: only validate supplied fields), now: Date, requireAmount: bool }
 * @returns {{ errors: object, value: object }}  errors is {} when valid; value holds clean fields
 */
const validateUpiInput = (input, { partial = false, now = new Date(), requireAmount = true } = {}) => {
  const errors = {};
  const value = {};
  if (!isPlainObject(input)) return { errors: { body: 'Request body must be an object' }, value };
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);
  const want = (k) => !partial || has(k);

  // Direction
  if (want('direction')) {
    const d = isBlank(input.direction) && !partial ? 'outgoing' : String(input.direction || '').toLowerCase();
    if (!DIRECTIONS.includes(d)) errors.direction = `Direction must be one of: ${DIRECTIONS.join(', ')}`;
    else value.direction = d;
  }

  // Reference number: OPTIONAL
  if (has('upiRef')) {
    const ref = normalizeReference(input.upiRef);
    if (ref === null) {
      value.upiRef = null;
      value.upiRefNormalized = null;
    } else if (!REF_PATTERN.test(ref)) {
      errors.upiRef = 'Reference must be 6-35 characters (letters, digits, - _ / . only)';
    } else {
      value.upiRef = ref;
      value.upiRefNormalized = ref;
    }
  } else if (!partial) {
    value.upiRef = null;
    value.upiRefNormalized = null;
  }

  // App
  if (want('app')) {
    const raw = isBlank(input.app) ? 'Other' : String(input.app).trim();
    const match = UPI_APPS.find((a) => a.toLowerCase() === raw.toLowerCase());
    if (!match) errors.app = `UPI app must be one of: ${UPI_APPS.join(', ')}`;
    else value.app = match;
  }

  // Counterparty (Paid To / Received From)
  if (has('counterparty') || !partial) {
    if (isBlank(input.counterparty)) {
      value.counterparty = '';
    } else {
      const c = cleanText(input.counterparty);
      if (c.length > MAX_NAME || CONTROL_CHARS.test(c)) errors.counterparty = `Name must be at most ${MAX_NAME} characters`;
      else value.counterparty = c;
    }
  }

  // UPI ID: optional
  if (has('upiId') || !partial) {
    const id = normalizeUpiId(input.upiId);
    if (id === null) value.upiId = null;
    else if (!UPI_ID_PATTERN.test(id)) errors.upiId = 'UPI ID looks invalid (expected something like name@bank)';
    else value.upiId = id;
  }

  // Amount
  if (requireAmount && want('amount')) {
    const amt = parseAmount(input.amount);
    if (Number.isNaN(amt)) errors.amount = 'Amount must be a number';
    else if (amt <= 0) errors.amount = 'Amount must be greater than 0';
    else if (amt > MAX_AMOUNT) errors.amount = `Amount cannot exceed ₹${MAX_AMOUNT.toLocaleString('en-IN')}`;
    else value.amount = amt;
  }

  // Date & time
  if (want('transactionAt')) {
    const d = parseDateTime(input.transactionAt);
    if (!d) errors.transactionAt = 'Transaction date/time is invalid';
    else if (d.getTime() > now.getTime() + 5 * 60 * 1000) errors.transactionAt = 'Transaction date/time cannot be in the future';
    else if (d.getUTCFullYear() < 2016) errors.transactionAt = 'Transaction date is too old (UPI launched in 2016)';
    else value.transactionAt = d.toISOString();
  }

  // Status
  if (want('status')) {
    const s = isBlank(input.status) ? 'success' : String(input.status).trim().toLowerCase();
    if (!UPI_STATUSES.includes(s)) errors.status = `Status must be one of: ${UPI_STATUSES.join(', ')}`;
    else value.status = s;
  }

  // Notes
  if (has('notes') || !partial) {
    if (isBlank(input.notes)) value.notes = '';
    else {
      const n = String(input.notes).trim();
      if (n.length > MAX_NOTES) errors.notes = `Notes must be at most ${MAX_NOTES} characters`;
      else value.notes = n;
    }
  }

  // Category
  if (has('category') || !partial) {
    if (isBlank(input.category)) value.category = '';
    else {
      const c = cleanText(input.category);
      if (c.length > MAX_CATEGORY || CONTROL_CHARS.test(c)) errors.category = `Category must be at most ${MAX_CATEGORY} characters`;
      else value.category = c;
    }
  }

  return { errors, value };
};

const isValidPaymentMethod = (m, { allowLegacy = true } = {}) =>
  PAYMENT_METHODS.includes(m) || (allowLegacy && LEGACY_PAYMENT_METHODS.includes(m));

module.exports = {
  PAYMENT_METHODS,
  LEGACY_PAYMENT_METHODS,
  UPI_APPS,
  UPI_STATUSES,
  DIRECTIONS,
  MAX_AMOUNT,
  normalizeReference,
  normalizeUpiId,
  parseAmount,
  parseDateTime,
  validateUpiInput,
  isValidPaymentMethod,
};
