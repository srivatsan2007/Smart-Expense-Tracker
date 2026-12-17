const multer = require('multer');
const os = require('os');
const path = require('path');
const fs = require('fs');
const tesseract = require('tesseract.js');
const { parseUpiScreenshot } = require('../services/upiScreenshotParser');
const { recordImportedExpense } = require('../services/importRecorder');

const RECEIPTS_DIR = path.join(os.tmpdir(), 'rupeerise_ocr_uploads');

// Ensure temporary OCR directory exists (never inside a publicly served folder)
fs.mkdirSync(RECEIPTS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
    cb(null, RECEIPTS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    cb(null, `${req.user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB limit
  fileFilter: (req, file, cb) => {
    const allowedExt = /\.(jpe?g|png|webp|bmp)$/i;
    const allowedMime = /^image\/(jpeg|jpg|png|webp|bmp)$/i;
    if (allowedMime.test(file.mimetype || '') && allowedExt.test(file.originalname || '')) {
      return cb(null, true);
    }
    return cb(new Error('Only valid image files (JPG, JPEG, PNG, WEBP, BMP) are supported'));
  },
});

function hasValidImageMagicBytes(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);
    if (bytesRead < 3) return false;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (bytesRead >= 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
    // WEBP: RIFF....WEBP
    if (bytesRead >= 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return true;
    // BMP: BM
    if (buf[0] === 0x42 && buf[1] === 0x4d) return true;
    return false;
  } catch {
    return false;
  }
}

const MONTHS_MAP = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function parseReceiptAmount(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const numPattern = /(?:₹|rs\.?|inr|\$)?\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;

  const extractNums = (line) => {
    const out = [];
    let m;
    numPattern.lastIndex = 0;
    while ((m = numPattern.exec(line)) !== null) {
      const raw = m[1].replace(/,/g, '');
      const val = parseFloat(raw);
      // Ignore 10-digit phone numbers / huge IDs / years if isolated
      if (Number.isFinite(val) && val > 0 && val < 10000000 && !/^\d{10,}$/.test(raw)) {
        out.push({ val, hasDecimal: raw.includes('.'), raw });
      }
    }
    return out;
  };

  // Priority 1: Grand total / Net payable / Total amount lines (excluding subtotal/tax/discount/qty)
  const strongTotal = /(grand\s*total|net\s*(?:amount|payable)|amount\s*payable|total\s*payable|bill\s*amount|total\s*amount|you\s*paid|paid\s*amount)/i;
  const generalTotal = /\btotal\b/i;
  const excludeTotal = /(sub\s*-?\s*total|subtotal|tax|gst|cgst|sgst|igst|discount|savings|qty|items?|change|tender)/i;

  const strongMatches = [];
  const generalMatches = [];

  for (const line of lines) {
    if (strongTotal.test(line)) {
      const nums = extractNums(line);
      if (nums.length) strongMatches.push(nums[nums.length - 1].val);
    } else if (generalTotal.test(line) && !excludeTotal.test(line)) {
      const nums = extractNums(line);
      if (nums.length) generalMatches.push(nums[nums.length - 1].val);
    }
  }

  if (strongMatches.length) return Math.max(...strongMatches);
  if (generalMatches.length) return Math.max(...generalMatches);

  // Priority 2: Currency-prefixed amounts (₹ / Rs / INR) anywhere in text
  const currencyNums = [];
  const currRe = /(?:₹|rs\.?|inr)\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;
  let cm;
  while ((cm = currRe.exec(text)) !== null) {
    const val = parseFloat(cm[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0 && val < 10000000) currencyNums.push(val);
  }
  if (currencyNums.length) return Math.max(...currencyNums);

  // Priority 3: Largest decimal amount (e.g. 249.00)
  const decimals = [];
  for (const line of lines) {
    for (const n of extractNums(line)) {
      if (n.hasDecimal) decimals.push(n.val);
    }
  }
  if (decimals.length) return Math.max(...decimals);

  return null;
}

function parseReceiptDate(text) {
  const pad = (n) => String(n).padStart(2, '0');
  const validIso = (y, m, d) => {
    const yi = Number(y);
    const mi = Number(m);
    const di = Number(d);
    if (yi < 2000 || yi > 2099 || mi < 1 || mi > 12 || di < 1 || di > 31) return null;
    const dt = new Date(Date.UTC(yi, mi - 1, di));
    if (dt.getUTCFullYear() !== yi || dt.getUTCMonth() + 1 !== mi || dt.getUTCDate() !== di) return null;
    return `${yi}-${pad(mi)}-${pad(di)}`;
  };

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/\b(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/);
  if (isoMatch) {
    const res = validIso(isoMatch[1], isoMatch[2], isoMatch[3]);
    if (res) return res;
  }

  // DD Mon YYYY (e.g., 14 Nov 2026)
  const monMatch = text.match(/\b(\d{1,2})[\s\-\/]+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s,\-\/]+(20\d{2}|\d{2})\b/i);
  if (monMatch) {
    const yr = monMatch[3].length === 2 ? `20${monMatch[3]}` : monMatch[3];
    const mo = MONTHS_MAP[monMatch[2].toLowerCase()];
    const res = validIso(yr, mo, monMatch[1]);
    if (res) return res;
  }

  // DD/MM/YYYY or DD-MM-YYYY (Indian standard, fallback to MM/DD/YYYY if middle > 12)
  const dmyMatch = text.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](20\d{2}|\d{2})\b/);
  if (dmyMatch) {
    const p1 = Number(dmyMatch[1]);
    const p2 = Number(dmyMatch[2]);
    const yr = dmyMatch[3].length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3];
    if (p2 > 12) {
      return validIso(yr, p1, p2);
    }
    return validIso(yr, p2, p1) || validIso(yr, p1, p2);
  }

  return null;
}

function parseMerchantAndCategory(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 2);
  const skip = /^(tax\s*invoice|invoice|receipt|bill\s*no|gstin|gst\s*no|phone|tel|mob|date|time|welcome|thank\s*you|cash\s*memo|order\s*#)/i;
  let merchant = '';
  for (const line of lines) {
    const cleaned = line.replace(/[^a-zA-Z0-9 &'.-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 3 && !skip.test(cleaned) && !/^\d+$/.test(cleaned)) {
      merchant = cleaned.slice(0, 40);
      break;
    }
  }

  const lower = text.toLowerCase();
  let category = 'Other';
  if (/swiggy|zomato|restaurant|cafe|coffee|pizza|burger|biryani|hotel|bakery|tea|dine|food|kitchen|dhaba/.test(lower)) {
    category = 'Food & Dining';
  } else if (/mart|supermarket|grocery|kirana|bigbasket|blinkit|zepto|instamart|dmart|reliance\s*fresh|vegetables|milk/.test(lower)) {
    category = 'Groceries';
  } else if (/uber|ola|rapido|petrol|diesel|fuel|hpcl|bpcl|ioc|indian\s*oil|metro|irctc|rail|bus|flight|parking|toll/.test(lower)) {
    category = 'Transportation';
  } else if (/pharmacy|medical|chemist|apollo|medplus|hospital|clinic|doctor|health|diagnostic/.test(lower)) {
    category = 'Healthcare';
  } else if (/electricity|bescom|tneb|water|gas|broadband|jio|airtel|vi\b|recharge|mobile\s*bill|dth/.test(lower)) {
    category = 'Utilities';
  } else if (/amazon|flipkart|myntra|ajio|mall|store|fashion|apparel|electronics|croma|reliance\s*digital/.test(lower)) {
    category = 'Shopping';
  } else if (/movie|cinema|pvr|inox|bookmyshow|netflix|spotify|game|concert/.test(lower)) {
    category = 'Entertainment';
  }

  return { merchant, category };
}

// @desc    Upload and parse receipt via OCR
// @route   POST /api/ocr/scan
// @access  Private
const scanReceipt = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No receipt image uploaded' });
  }

  const imagePath = req.file.path;
  try {
    if (!hasValidImageMagicBytes(imagePath)) {
      return res.status(400).json({ success: false, message: 'Uploaded file is not a valid image.' });
    }
    const { data: { text } } = await tesseract.recognize(imagePath, 'eng');
    const cleanText = String(text || '').trim();

    if (!cleanText) {
      return res.status(422).json({
        success: false,
        message: 'Could not read any text from this image. Try a clearer, well-lit photo.',
      });
    }

    const amount = parseReceiptAmount(cleanText);
    const date = parseReceiptDate(cleanText);
    const { merchant, category } = parseMerchantAndCategory(cleanText);

    res.json({
      success: true,
      text: cleanText,
      extracted: {
        amount,
        date,
        merchant,
        category,
      },
    });
  } catch (error) {
    console.error('OCR scan error:', error);
    res.status(500).json({ success: false, message: error.message || 'OCR processing failed' });
  } finally {
    fs.unlink(imagePath, () => {});
  }
};

// @desc    Read a UPI payment screenshot and record the expense automatically
// @route   POST /api/ocr/upi-screenshot
// @access  Private
const scanUpiScreenshot = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No screenshot image uploaded' });
  }

  const imagePath = req.file.path;
  try {
    if (!hasValidImageMagicBytes(imagePath)) {
      return res.status(400).json({ success: false, message: 'Uploaded file is not a valid image.' });
    }
    const { data: { text } } = await tesseract.recognize(imagePath, 'eng');
    const cleanText = String(text || '').trim();

    const today = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const fallbackDate = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const parsed = parseUpiScreenshot(cleanText, { fallbackDate });

    if (!parsed.canAutoRecord) {
      return res.status(200).json({
        success: true,
        recorded: false,
        message: cleanText ? parsed.reason : 'Could not read any text from this screenshot.',
        extracted: parsed,
      });
    }

    // The UPI reference number makes a stable key, so the same payment is not saved twice
    const crypto = require('crypto');
    const keyPart = parsed.reference
      ? `ref:${parsed.reference}`
      : `${parsed.date}|${parsed.amount}|${(parsed.merchant || '').toLowerCase()}`;
    const importRef = 'upi:' + crypto.createHash('sha256').update(keyPart).digest('hex').slice(0, 32);

    const db = require('../db').admin.firestore();
    const description = parsed.merchant ? `Paid to ${parsed.merchant}` : 'UPI payment';
    const result = await recordImportedExpense(db, req.user.id, {
      amount: parsed.amount,
      category: parsed.category,
      description,
      date: parsed.date || fallbackDate,
      paymentMethod: 'UPI',
      importSource: 'upi_screenshot',
      importRef,
    });

    if (result.status === 'duplicate') {
      return res.status(200).json({
        success: true,
        recorded: false,
        duplicate: true,
        message: 'This UPI payment is already recorded.',
        expense: result.expense,
        extracted: parsed,
      });
    }

    return res.status(201).json({
      success: true,
      recorded: true,
      duplicate: false,
      message: `Recorded ₹${parsed.amount}${parsed.merchant ? ` paid to ${parsed.merchant}` : ''}.`,
      expense: result.expense,
      extracted: parsed,
    });
  } catch (error) {
    console.error('UPI screenshot error:', error);
    res.status(500).json({ success: false, recorded: false, message: 'Could not read this screenshot right now.' });
  } finally {
    fs.unlink(imagePath, () => {});
  }
};

module.exports = {
  upload,
  scanReceipt,
  scanUpiScreenshot,
};
