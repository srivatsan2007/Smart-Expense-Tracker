'use strict';

// HTTP handlers for /api/upi. All data access is scoped to req.user.id (the verified Firebase uid);
// a record that belongs to someone else is indistinguishable from a missing one (404).

const svc = require('../services/upi/upiService');
const reports = require('../services/upi/upiReports');
const { createReceiptStorage, StorageError } = require('../services/upi/receiptStorage');
const { normalizeReference } = require('../services/upi/validation');
const { rolloverUser } = require('../services/monthlyRollover');
const { currentMonthKey, monthKeyOfDate, MONTH_NAMES } = require('../services/monthUtils');

// Lazy so this file loads (and is testable) without firebase-admin credentials
let deps = { db: null, storage: null };
const getDb = () => deps.db || require('../db').admin.firestore();
const getStorage = () => (deps.storage = deps.storage || createReceiptStorage());
const __setDeps = (d) => { deps = { ...deps, ...d }; };

const istDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

const fail = (res, error) => {
  if (error instanceof svc.UpiError) {
    const body = { message: error.message };
    if (error.code) body.code = error.code;
    if (error.fields) body.fields = error.fields;
    if (error.existing) body.existing = error.existing;
    return res.status(error.status).json(body);
  }
  if (error instanceof StorageError) return res.status(error.status).json({ message: error.message });
  console.error('UPI controller error:', error && error.message);
  return res.status(500).json({ message: 'Something went wrong while handling the UPI transaction' });
};

// If the new record belongs to a past month it must go straight to that month's archive (same as expenses)
const archiveIfPast = async (db, userId, iso) => {
  const key = monthKeyOfDate(iso);
  if (key && key < currentMonthKey()) {
    try { await rolloverUser(db, userId, { force: true }); return key; } catch (e) { console.error('Immediate archive failed:', e.message); }
  }
  return null;
};

// ---- queries -------------------------------------------------------------------------------------

const list = async (req, res) => {
  try { res.json(await svc.listUpi(getDb(), req.user.id, req.query)); } catch (e) { fail(res, e); }
};

const summary = async (req, res) => {
  try { res.json(await svc.summaryUpi(getDb(), req.user.id)); } catch (e) { fail(res, e); }
};

// Live "is this reference already recorded?" check used while typing in the form
const checkReference = async (req, res) => {
  try {
    const ref = normalizeReference(req.query.ref);
    if (!ref) return res.json({ duplicate: false });
    const hit = await svc.findByReference(getDb(), req.user.id, ref, { excludeId: req.query.excludeId || null });
    res.json(hit ? { duplicate: true, existing: svc.toPublic(hit.id, hit.data) } : { duplicate: false });
  } catch (e) { fail(res, e); }
};

const getOne = async (req, res) => {
  try { res.json(await svc.getUpi(getDb(), req.user.id, req.params.id)); } catch (e) { fail(res, e); }
};

const linkable = async (req, res) => {
  try { res.json(await svc.linkableTargets(getDb(), req.user.id, req.params.id)); } catch (e) { fail(res, e); }
};

// ---- create / update / delete ----------------------------------------------------------------------

// POST /api/upi
// body: UPI fields + optional { alsoRecord: true } (create the matching expense/income too)
//                  or { linkTo: { type, id } } (link an expense/income that already exists)
const create = async (req, res) => {
  try {
    const db = getDb();
    const body = req.body || {};
    let opts = {};

    if (body.linkTo && body.alsoRecord) return res.status(400).json({ message: 'Choose either alsoRecord or linkTo, not both' });

    if (body.linkTo) {
      opts = { linkExisting: { type: body.linkTo.type, id: body.linkTo.id } };
    } else if (body.alsoRecord) {
      const incoming = String(body.direction || 'outgoing').toLowerCase() === 'incoming';
      const amount = Number(String(body.amount ?? '').replace(/,/g, ''));
      const when = new Date(body.transactionAt);
      if (!Number.isFinite(amount) || Number.isNaN(when.getTime())) {
        return res.status(400).json({ message: 'Please correct the highlighted fields', fields: { amount: 'Enter a valid amount', transactionAt: 'Enter a valid date and time' } });
      }
      const date = istDate(when);
      const label = String(body.counterparty || '').trim();
      if (incoming) {
        const [y, m] = date.split('-').map(Number);
        opts = { createLinked: { type: 'income', data: {
          amount: Math.round(amount * 100) / 100, month: MONTH_NAMES[m - 1], year: y,
          paymentMethod: 'UPI', incomeCategory: String(body.category || 'Other').slice(0, 60),
          incomeSource: label.slice(0, 100), createdAt: new Date().toISOString(),
        } } };
      } else {
        opts = { createLinked: { type: 'expense', data: {
          amount: Math.round(amount * 100) / 100, category: String(body.category || 'Others').slice(0, 60),
          description: label ? `UPI payment to ${label}` : 'UPI payment', date, paymentMethod: 'UPI',
          receiptUrl: null, expenseType: 'daily', isMonthly: false, createdAt: new Date().toISOString(),
        } } };
      }
    }

    const { id, data } = await svc.createUpi(db, req.user.id, body, opts);
    const archivedMonth = opts.createLinked ? await archiveIfPast(db, req.user.id, data.transactionAt) : null;
    res.status(201).json({ ...svc.toPublic(id, data), ...(archivedMonth && { archivedMonth }) });
  } catch (e) { fail(res, e); }
};

const update = async (req, res) => {
  try {
    const { id, data } = await svc.updateUpi(getDb(), req.user.id, req.params.id, req.body || {});
    res.json(svc.toPublic(id, data));
  } catch (e) { fail(res, e); }
};

const remove = async (req, res) => {
  try {
    const { attachments } = await svc.deleteUpi(getDb(), req.user.id, req.params.id);
    const storage = getStorage();
    await Promise.all(attachments.map((a) => storage.remove(a).catch((e) => console.warn('Receipt cleanup failed:', e.message))));
    res.json({ message: 'UPI transaction removed' });
  } catch (e) { fail(res, e); }
};

const link = async (req, res) => {
  try {
    const { type, targetId } = req.body || {};
    const { id, data } = await svc.linkUpi(getDb(), req.user.id, req.params.id, { type, targetId });
    res.json(svc.toPublic(id, data));
  } catch (e) { fail(res, e); }
};

const unlink = async (req, res) => {
  try {
    const { id, data } = await svc.unlinkUpi(getDb(), req.user.id, req.params.id);
    res.json(svc.toPublic(id, data));
  } catch (e) { fail(res, e); }
};

// ---- attachments -------------------------------------------------------------------------------

const uploadAttachment = async (req, res) => {
  const db = getDb();
  const storage = getStorage();
  let meta = null;
  try {
    const { data } = await svc.getOwned(db, req.user.id, req.params.id); // ownership first, before touching the file
    if ((data.attachments || []).length >= svc.MAX_ATTACHMENTS) {
      return res.status(400).json({ message: `You can attach at most ${svc.MAX_ATTACHMENTS} files per transaction` });
    }
    meta = await storage.save(req.user.id, req.file);
    await svc.addAttachmentMeta(db, req.user.id, req.params.id, meta);
    const updated = await svc.getUpi(db, req.user.id, req.params.id);
    res.status(201).json(updated);
  } catch (e) {
    if (meta) await storage.remove(meta).catch(() => {}); // never leave an orphan file behind
    fail(res, e);
  }
};

const downloadAttachment = async (req, res) => {
  try {
    const { data } = await svc.getOwned(getDb(), req.user.id, req.params.id);
    const meta = (data.attachments || []).find((a) => a.id === req.params.attId);
    if (!meta) return res.status(404).json({ message: 'Attachment not found' });
    const bytes = await getStorage().read(meta);
    res.set({
      'Content-Type': meta.mimeType, // set by magic-byte detection at upload time, never by the client
      'Content-Length': String(bytes.length),
      'Content-Disposition': `inline; filename="${encodeURIComponent(meta.name)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(bytes);
  } catch (e) { fail(res, e); }
};

const deleteAttachment = async (req, res) => {
  try {
    const removed = await svc.removeAttachmentMeta(getDb(), req.user.id, req.params.id, req.params.attId);
    await getStorage().remove(removed).catch((e) => console.warn('Receipt cleanup failed:', e.message));
    res.json(await svc.getUpi(getDb(), req.user.id, req.params.id));
  } catch (e) { fail(res, e); }
};

// ---- reports ---------------------------------------------------------------------------------

const report = async (req, res) => {
  try {
    const format = String(req.query.format || 'json').toLowerCase();
    if (!['json', 'csv', 'excel', 'pdf'].includes(format)) return res.status(400).json({ message: 'format must be json, csv, excel or pdf' });
    const all = await svc.fetchAll(getDb(), req.user.id);
    const data = reports.buildReport(all, { from: req.query.from, to: req.query.to });
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'json') return res.json(data);
    if (format === 'csv') {
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename=UPI_Report_${stamp}.csv` });
      return res.status(200).send('\uFEFF' + reports.renderCsv(data)); // BOM so Excel reads ₹/UTF-8 names correctly
    }
    if (format === 'excel') {
      const buf = await reports.renderExcel(data);
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename=UPI_Report_${stamp}.xlsx` });
      return res.status(200).send(Buffer.from(buf));
    }
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename=UPI_Report_${stamp}.pdf` });
    await reports.renderPdf(data, res);
  } catch (e) {
    if (res.headersSent) return res.end();
    fail(res, e);
  }
};

module.exports = {
  list, summary, checkReference, getOne, linkable, create, update, remove, link, unlink,
  uploadAttachment, downloadAttachment, deleteAttachment, report, __setDeps,
};
