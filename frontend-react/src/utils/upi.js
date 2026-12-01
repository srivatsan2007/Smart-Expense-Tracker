// Shared constants + helpers for the UPI Payment Reference Tracker.
// NOTE: RupeeRise stores only what the user types/attaches. It cannot verify a payment with any bank
// or UPI network, and nothing here claims otherwise.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getFreshAuthHeaders, getFreshToken } from '../hooks/useAuth.js';

export const PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Other'];
export const LEGACY_PAYMENT_METHODS = ['Net Banking']; // old records only
export const UPI_APPS = ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Other'];
export const UPI_STATUSES = [
  { value: 'success', label: 'Successful' },
  { value: 'pending', label: 'Pending' },
  { value: 'failed', label: 'Failed' },
];
export const OUTGOING_CATEGORIES = [
  'Grocery', 'Petrol', 'Milk', 'Medical', 'Shopping', 'Entertainment', 'Travel', 'Rent', 'EMI',
  'Electricity', 'Water Bill', 'Internet', 'Education', 'Home Tax', 'Insurance', 'Subscriptions', 'Others',
];
export const INCOMING_CATEGORIES = ['Salary', 'Freelance', 'Refund', 'Rent Received', 'Gift', 'Interest', 'Other'];

export const REF_PATTERN = /^[A-Z0-9][A-Z0-9\-_/.]{5,34}$/;
export const UPI_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/;
export const normalizeRef = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();

// <input type="datetime-local"> value for a Date, in the user's local time
export const toLocalInput = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// For forms that already have a date field: that day + the current time (or noon for past days)
export const defaultTransactionAt = (dateStr) => {
  const now = new Date();
  if (!dateStr) return toLocalInput(now);
  const todayStr = toLocalInput(now).slice(0, 10);
  if (dateStr >= todayStr) return toLocalInput(now);
  return `${dateStr}T12:00`;
};

export const emptyUpi = (dateStr) => ({
  upiRef: '', app: 'Google Pay', counterparty: '', upiId: '', transactionAt: defaultTransactionAt(dateStr),
  status: 'success', notes: '', category: '', receipt: null, touched: false,
});

export const hasUpiDetails = (u) =>
  Boolean(u.touched || u.upiRef.trim() || u.counterparty.trim() || u.upiId.trim() || u.notes.trim() || u.receipt);

export const validateUpiFields = (u) => {
  const errors = {};
  const ref = normalizeRef(u.upiRef);
  if (ref && !REF_PATTERN.test(ref)) errors.upiRef = 'Reference must be 6-35 characters (letters, digits, - _ / . only)';
  const id = u.upiId.trim().toLowerCase();
  if (id && !UPI_ID_PATTERN.test(id)) errors.upiId = 'UPI ID looks invalid (e.g. name@bank)';
  if (u.notes.length > 500) errors.notes = 'Notes must be at most 500 characters';
  if (u.counterparty.length > 100) errors.counterparty = 'Name must be at most 100 characters';
  if (!u.transactionAt || Number.isNaN(new Date(u.transactionAt).getTime())) errors.transactionAt = 'Enter a valid date and time';
  else if (new Date(u.transactionAt).getTime() > Date.now() + 5 * 60 * 1000) errors.transactionAt = 'Date/time cannot be in the future';
  return errors;
};

// Body fragment the backend expects. Blank optional fields are sent as empty and stored as null.
export const toUpiPayload = (u) => ({
  upiRef: u.upiRef,
  app: u.app,
  counterparty: u.counterparty,
  upiId: u.upiId,
  transactionAt: new Date(u.transactionAt).toISOString(),
  status: u.status,
  notes: u.notes,
  ...(u.category ? { category: u.category } : {}),
});

// ---- API ------------------------------------------------------------------------------------------

const jsonOrEmpty = async (res) => { try { return await res.json(); } catch { return {}; } };

export class ApiError extends Error {
  constructor(message, { status, code, fields, existing } = {}) {
    super(message); this.status = status; this.code = code; this.fields = fields; this.existing = existing;
  }
  get isDuplicate() { return this.code === 'DUPLICATE_REFERENCE'; }
}

const request = async (url, options = {}) => {
  const res = await fetch(url, { headers: await getFreshAuthHeaders(), ...options });
  if (res.ok) return res;
  const body = await jsonOrEmpty(res);
  throw new ApiError(body.message || `Request failed (${res.status})`, { status: res.status, ...body });
};

export const upiApi = {
  list: async (params) => (await request(`/api/upi?${new URLSearchParams(clean(params))}`)).json(),
  summary: async () => (await request('/api/upi/summary')).json(),
  get: async (id) => (await request(`/api/upi/${id}`)).json(),
  create: async (body) => (await request('/api/upi', { method: 'POST', body: JSON.stringify(body) })).json(),
  update: async (id, body) => (await request(`/api/upi/${id}`, { method: 'PUT', body: JSON.stringify(body) })).json(),
  remove: async (id) => (await request(`/api/upi/${id}`, { method: 'DELETE' })).json(),
  linkable: async (id) => (await request(`/api/upi/${id}/linkable`)).json(),
  link: async (id, type, targetId) => (await request(`/api/upi/${id}/link`, { method: 'POST', body: JSON.stringify({ type, targetId }) })).json(),
  unlink: async (id) => (await request(`/api/upi/${id}/link`, { method: 'DELETE' })).json(),
  checkReference: async (ref, excludeId) =>
    (await request(`/api/upi/check-reference?${new URLSearchParams(clean({ ref, excludeId }))}`)).json(),
  report: async (params) => (await request(`/api/upi/report?${new URLSearchParams(clean({ ...params, format: 'json' }))}`)).json(),

  // multipart: let the browser set the boundary, send only the auth header
  uploadReceipt: async (id, file) => {
    const fd = new FormData(); fd.append('file', file);
    const token = await getFreshToken();
    const res = await fetch(`/api/upi/${id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
    if (!res.ok) { const b = await jsonOrEmpty(res); throw new ApiError(b.message || 'Receipt upload failed', { status: res.status }); }
    return res.json();
  },
  deleteReceipt: async (id, attId) => (await request(`/api/upi/${id}/attachments/${attId}`, { method: 'DELETE' })).json(),
  // <img src> cannot send an Authorization header, so previews are fetched as blobs and shown via object URLs
  receiptBlob: async (id, attId) => {
    const token = await getFreshToken();
    const res = await fetch(`/api/upi/${id}/attachments/${attId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new ApiError('Could not load the receipt', { status: res.status });
    return res.blob();
  },
  downloadReport: async (format, params) => {
    const token = await getFreshToken();
    const res = await fetch(`/api/upi/report?${new URLSearchParams(clean({ ...params, format }))}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) { const b = await jsonOrEmpty(res); throw new ApiError(b.message || 'Export failed', { status: res.status }); }
    const blob = await res.blob();
    const ext = { csv: 'csv', excel: 'xlsx', pdf: 'pdf' }[format];
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `UPI_Report_${new Date().toISOString().slice(0, 10)}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
};

function clean(o = {}) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== 'all'));
}

// Reads a failed expense/income/bill response into an ApiError (so forms can show the duplicate warning)
export const errorFromResponse = async (res, fallback) => {
  const b = await jsonOrEmpty(res);
  return new ApiError(b.message || fallback, { status: res.status, ...b });
};

// ---- form hook ------------------------------------------------------------------------------------

/**
 * State for the UPI part of an expense / income / bill form.
 *  - live duplicate check (debounced) while the user types the reference
 *  - `validate()`  client-side field checks (the server re-validates everything)
 *  - `payload()`   what to send, or undefined when the user left the UPI section untouched
 *  - `afterSave(upiId)` uploads the chosen receipt once the record exists
 */
export function useUpiDetails({ excludeId = null } = {}) {
  const [upi, setUpi] = useState(() => emptyUpi());
  const [duplicate, setDuplicate] = useState(null); // existing record (public shape) or null
  const [errors, setErrors] = useState({});
  const seq = useRef(0);

  const patch = useCallback((p) => setUpi((u) => ({ ...u, ...p, touched: true })), []);
  const load = useCallback((fields) => { setUpi({ ...emptyUpi(), ...fields, touched: true }); setDuplicate(null); setErrors({}); }, []);
  const reset = useCallback((dateStr) => { setUpi(emptyUpi(dateStr)); setDuplicate(null); setErrors({}); }, []);

  useEffect(() => {
    const ref = normalizeRef(upi.upiRef);
    if (!ref || !REF_PATTERN.test(ref)) { setDuplicate(null); return undefined; }
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const r = await upiApi.checkReference(ref, excludeId);
        if (mine === seq.current) setDuplicate(r.duplicate ? r.existing : null);
      } catch { /* the save path re-checks authoritatively */ }
    }, 450);
    return () => clearTimeout(t);
  }, [upi.upiRef, excludeId]);

  const setError = useCallback((key, message) => setErrors((e) => {
    const next = { ...e };
    if (message) next[key] = message; else delete next[key];
    return next;
  }), []);

  const validate = () => { const e = validateUpiFields(upi); setErrors(e); return Object.keys(e).length === 0; };

  const afterSave = async (upiId) => {
    if (!upi.receipt || !upiId) return { ok: true };
    try { await upiApi.uploadReceipt(upiId, upi.receipt); return { ok: true }; }
    catch (e) { return { ok: false, message: e.message }; }
  };

  // Applies a failed save to the form state; returns true if it was a UPI-specific problem
  const applyError = (err) => {
    if (err && err.isDuplicate) { setDuplicate(err.existing || null); return true; }
    if (err && err.fields) { setErrors(err.fields); return true; }
    return false;
  };

  return { upi, patch, load, reset, duplicate, setDuplicate, errors, setError, validate, afterSave, applyError,
    payload: () => (hasUpiDetails(upi) ? toUpiPayload(upi) : undefined) };
}
