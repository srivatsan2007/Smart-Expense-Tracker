'use strict';

// Private storage for UPI payment screenshots / receipts.
//
// Security properties:
//  * Files are NEVER placed under a statically served folder. They are only reachable through the
//    authenticated route GET /api/upi/:id/attachments/:attId, which re-checks record ownership.
//  * Stored names are random (crypto.randomUUID); the user's file name is kept only as display metadata.
//  * Type is decided by MAGIC BYTES, not by the client-supplied MIME type or extension.
//    Allowed: JPEG, PNG, WEBP, PDF. (No SVG/HTML/GIF, so nothing here can carry script.)
//  * Optional AES-256-GCM encryption at rest when UPI_RECEIPT_KEY (32 bytes, hex or base64) is set.
//  * NO OCR and NO content parsing is ever performed on these files. They are stored and shown back to
//    their owner only. (The existing /api/ocr receipt scanner is a separate, explicit user action.)
//
// Drivers: 'local' (default; set UPI_UPLOAD_DIR to a persistent disk) or 'firebase'
// (set UPI_STORAGE_DRIVER=firebase and FIREBASE_STORAGE_BUCKET).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const SIGNATURES = [
  { mime: 'image/jpeg', ext: '.jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: '.png', test: (b) => b.length > 8 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: '.webp', test: (b) => b.length > 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/pdf', ext: '.pdf', test: (b) => b.length > 5 && b.slice(0, 5).toString('latin1') === '%PDF-' },
];

class StorageError extends Error {
  constructor(status, message) { super(message); this.name = 'StorageError'; this.status = status; }
}

const detectType = (buffer) => SIGNATURES.find((s) => s.test(buffer)) || null;

// Display name only: strip any path, control characters and cap the length
const safeDisplayName = (name, fallbackExt) => {
  const base = path.basename(String(name || '')).replace(/[^\w .()\-]/g, '_').slice(0, 80).trim();
  return base || `receipt${fallbackExt}`;
};

const loadKey = () => {
  const raw = process.env.UPI_RECEIPT_KEY;
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('UPI_RECEIPT_KEY must decode to exactly 32 bytes (64 hex chars)');
  return key;
};

const encrypt = (plain, key) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { data, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') };
};

const decrypt = (data, key, ivHex, tagHex) => {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(data), decipher.final()]);
};

// ---- drivers: { put(key, buf), get(key) -> buf, del(key) } -------------------------------------

const localDriver = (rootDir) => {
  const resolve = (key) => {
    const full = path.resolve(rootDir, key);
    if (!full.startsWith(path.resolve(rootDir) + path.sep)) throw new StorageError(400, 'Invalid storage key'); // path traversal guard
    return full;
  };
  return {
    name: 'local',
    async put(key, buf) {
      const full = resolve(key);
      await fs.promises.mkdir(path.dirname(full), { recursive: true });
      await fs.promises.writeFile(full, buf, { mode: 0o600 });
    },
    async get(key) {
      try { return await fs.promises.readFile(resolve(key)); }
      catch (e) { if (e.code === 'ENOENT') throw new StorageError(404, 'File is no longer available'); throw e; }
    },
    async del(key) {
      try { await fs.promises.unlink(resolve(key)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    },
  };
};

// Requires firebase-admin initialised with a storage bucket. Not exercised by the automated tests
// (no credentials in CI); see the report.
const firebaseDriver = (bucketName) => {
  const bucket = () => require('../../db').admin.storage().bucket(bucketName);
  return {
    name: 'firebase',
    async put(key, buf) { await bucket().file(`upi-receipts/${key}`).save(buf, { resumable: false, contentType: 'application/octet-stream' }); },
    async get(key) {
      try { const [buf] = await bucket().file(`upi-receipts/${key}`).download(); return buf; }
      catch (e) { if (e.code === 404) throw new StorageError(404, 'File is no longer available'); throw e; }
    },
    async del(key) { await bucket().file(`upi-receipts/${key}`).delete({ ignoreNotFound: true }); },
  };
};

const defaultDriver = () => {
  if (process.env.UPI_STORAGE_DRIVER === 'firebase') {
    if (!process.env.FIREBASE_STORAGE_BUCKET) throw new Error('FIREBASE_STORAGE_BUCKET is required for UPI_STORAGE_DRIVER=firebase');
    return firebaseDriver(process.env.FIREBASE_STORAGE_BUCKET);
  }
  return localDriver(process.env.UPI_UPLOAD_DIR || path.join(__dirname, '..', '..', 'private_uploads', 'upi'));
};

const createReceiptStorage = ({ driver, key } = {}) => {
  const drv = driver || defaultDriver();
  const encKey = key === undefined ? loadKey() : key;

  return {
    driver: drv.name,
    encrypted: Boolean(encKey),

    /** Validates and stores one file. Returns the metadata to keep on the UPI record. */
    async save(userId, file) {
      if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) throw new StorageError(400, 'No file received');
      if (file.buffer.length > MAX_FILE_BYTES) throw new StorageError(413, 'File is too large (maximum 5 MB)');
      const type = detectType(file.buffer);
      if (!type) throw new StorageError(415, 'Only JPG, PNG, WEBP images or PDF receipts are allowed');

      const id = crypto.randomUUID();
      const storageKey = `${userId}/${id}${type.ext}`;
      let payload = file.buffer; let iv = null; let tag = null;
      if (encKey) ({ data: payload, iv, tag } = encrypt(file.buffer, encKey));
      await drv.put(storageKey, payload);

      return {
        id,
        name: safeDisplayName(file.originalname, type.ext),
        mimeType: type.mime,
        size: file.buffer.length,
        storageKey,
        iv,
        tag,
        uploadedAt: new Date().toISOString(),
      };
    },

    async read(meta) {
      const raw = await drv.get(meta.storageKey);
      if (meta.iv && meta.tag) {
        if (!encKey) throw new StorageError(500, 'Receipt is encrypted but no UPI_RECEIPT_KEY is configured');
        try { return decrypt(raw, encKey, meta.iv, meta.tag); }
        catch { throw new StorageError(500, 'Receipt failed its integrity check'); }
      }
      return raw;
    },

    async remove(meta) {
      if (meta && meta.storageKey) await drv.del(meta.storageKey);
    },
  };
};

module.exports = { createReceiptStorage, localDriver, StorageError, detectType, MAX_FILE_BYTES, safeDisplayName };
