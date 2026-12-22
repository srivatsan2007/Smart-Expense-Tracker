const multer = require('multer');
const os = require('os');
const path = require('path');
const fs = require('fs');
const tesseract = require('tesseract.js');
const Jimp = require('jimp');
const {
  parseUpiScreenshot, reconcileOcrResults, parseUpiDate, parseUpiTime, parseUpiReference, detectUpiApp,
} = require('../services/upiScreenshotParser');
const { recordImportedExpense } = require('../services/importRecorder');
const {
  normalizeTransactionRef,
  buildImportRef,
  checkDuplicateUpiTransaction,
  buildDuplicateMessage,
} = require('../services/duplicateTransactionService');
const { suggestMerchantCategory } = require('../services/merchantMemoryService');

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
    const allowedExt = /\.(jpe?g|png|webp|bmp|gif)$/i;
    const mime = String(file.mimetype || '').toLowerCase();
    // The real type is checked later from the file bytes.
    if (mime.startsWith('image/') || allowedExt.test(file.originalname || '')) {
      return cb(null, true);
    }
    return cb(new Error('Only image files (JPG, PNG, WEBP, BMP, GIF) are supported'));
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
    // GIF: GIF87a / GIF89a
    if (bytesRead >= 6 && buf.slice(0, 3).toString('latin1') === 'GIF') return true;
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
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const excludeLine = /\b(sub\s*-?\s*total|subtotal|tax|gst|cgst|sgst|igst|discount|savings?|save\s|qty|items?|change|tender|balance|bal\.?|available|limit|reward|cashback|cash\s*back|offer|promo|coupon|voucher|points|coins|bonus|mobile|phone|tel\.?|upi\s*id|vpa|a\/c|account|acct\.?|ifsc|utr|rrn|ref(?:erence)?|txn|transaction\s*id|order\s*id|invoice\s*no|bill\s*no)\b/i;
  const strongTotal = /\b(grand\s*total|net\s*(?:amount|payable)|amount\s*payable|total\s*payable|bill\s*amount|total\s*amount|amount\s*paid|payment\s*amount|total\s*paid|you\s*paid|paid\s*amount)\b/i;
  const generalTotal = /\btotal\b/i;

  const stripReceiptNoise = (line) => line
    .replace(/\b20\d{2}[\/\-.]\d{1,2}[\/\-.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?\s*m\.?)?\b/gi, ' ')
    .replace(/\b[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\b/g, ' ')
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, ' ')
    .replace(/(?:[xX*•]{2,})\s*\d{2,6}\b/g, ' ');

  const extractIndianNums = (line) => {
    const clean = stripReceiptNoise(line);
    const out = [];
    const currRe = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:₹|rs\.?|inr)/gi;
    let m;
    while ((m = currRe.exec(clean)) !== null) {
      const raw = (m[1] || m[2]).replace(/,/g, '');
      const val = parseFloat(raw);
      if (Number.isFinite(val) && val > 0 && val < 10000000) {
        out.push({ val: Math.round(val * 100) / 100, hasCurrency: true, hasDecimal: raw.includes('.') });
      }
    }
    if (out.length) return out;
    const bareRe = /(?<![A-Za-z0-9.,:\/@*•+-])(\d[\d,]*(?:\.\d{1,2})?)(?![A-Za-z0-9:\/@])/g;
    while ((m = bareRe.exec(clean)) !== null) {
      const raw = m[1].replace(/,/g, '');
      if (!raw.includes('.') && raw.length >= 7) continue;
      if (/^20\d{2}$/.test(raw)) continue;
      const val = parseFloat(raw);
      if (Number.isFinite(val) && val > 0 && val < 10000000) {
        out.push({ val: Math.round(val * 100) / 100, hasCurrency: false, hasDecimal: raw.includes('.') });
      }
    }
    return out;
  };

  // Prefer the exact labeled total line (never blind Math.max across unrelated lines).
  const strongMatches = [];
  const generalMatches = [];
  const currencyMatches = [];
  const decimals = [];

  for (const line of lines) {
    if (excludeLine.test(line)) continue;
    const nums = extractIndianNums(line);
    if (!nums.length) continue;

    if (strongTotal.test(line)) {
      strongMatches.push(nums[nums.length - 1].val);
    } else if (generalTotal.test(line)) {
      generalMatches.push(nums[nums.length - 1].val);
    } else {
      for (const n of nums) {
        if (n.hasCurrency) currencyMatches.push(n.val);
        else if (n.hasDecimal) decimals.push(n.val);
      }
    }
  }

  if (strongMatches.length) return strongMatches[strongMatches.length - 1];
  if (generalMatches.length) return generalMatches[generalMatches.length - 1];
  if (currencyMatches.length === 1) return currencyMatches[0];
  if (currencyMatches.length > 1) return currencyMatches[0];
  if (decimals.length === 1) return decimals[0];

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
    const date = parseReceiptDate(cleanText) || parseUpiDate(cleanText);
    const time = parseUpiTime(cleanText);
    const reference = parseUpiReference(cleanText);
    const app = detectUpiApp(cleanText);
    const { merchant, category } = parseMerchantAndCategory(cleanText);

    res.json({
      success: true,
      text: cleanText,
      extracted: {
        amount,
        date,
        time,
        reference,
        app,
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

// Runs OCR on an image file and returns plain text plus line/word layout metadata
// (bounding boxes, confidence, symbol confidence) for accurate amount detection.
async function readOcrResult(imagePath) {
  const { data } = await tesseract.recognize(imagePath, 'eng');
  const text = String((data && data.text) || '').trim();
  const rawLines = Array.isArray(data && data.lines) ? data.lines : [];
  let maxY = 0;
  let maxX = 0;
  const lines = rawLines.map((line) => {
    const bbox = line && line.bbox ? {
      x0: Number(line.bbox.x0) || 0,
      y0: Number(line.bbox.y0) || 0,
      x1: Number(line.bbox.x1) || 0,
      y1: Number(line.bbox.y1) || 0,
    } : null;
    if (bbox) {
      if (bbox.y1 > maxY) maxY = bbox.y1;
      if (bbox.x1 > maxX) maxX = bbox.x1;
    }
    const words = Array.isArray(line && line.words)
      ? line.words.map((w) => ({
          text: String((w && w.text) || ''),
          confidence: Number.isFinite(Number(w && w.confidence)) ? Number(w.confidence) : null,
          bbox: w && w.bbox ? {
            x0: Number(w.bbox.x0) || 0,
            y0: Number(w.bbox.y0) || 0,
            x1: Number(w.bbox.x1) || 0,
            y1: Number(w.bbox.y1) || 0,
          } : null,
          symbols: Array.isArray(w && w.symbols)
            ? w.symbols.map((s) => ({
                text: String((s && s.text) || ''),
                confidence: Number.isFinite(Number(s && s.confidence)) ? Number(s.confidence) : 0,
              }))
            : [],
        }))
      : [];
    return {
      text: String((line && line.text) || '').trim(),
      confidence: Number.isFinite(Number(line && line.confidence)) ? Number(line.confidence) : null,
      bbox,
      words,
    };
  }).filter((l) => l.text.length > 0);

  return {
    text,
    ocrLayout: lines.length ? { lines, width: maxX, height: maxY } : null,
  };
}

// Converts image types that OCR may not read (GIF, BMP, etc.) to a PNG copy.
// Returns null when the file is already JPEG or PNG.
async function toOcrPng(imagePath) {
  try {
    const fd = fs.openSync(imagePath, 'r');
    const head = Buffer.alloc(8);
    const n = fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    const isJpeg = n >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const isPng = n >= 8 && head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (isJpeg || isPng) return null;
    const pngPath = `${imagePath}.png`;
    const img = await Jimp.read(imagePath);
    await img.writeAsync(pngPath);
    return pngPath;
  } catch {
    return null;
  }
}

// Builds the ISO time of the payment from the date and time read on the screen.
// Times on UPI screens are India time (IST, UTC+5:30). A future time is clamped to now.
function buildTransactionAtIso(dateStr, timeStr, now = new Date()) {
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''));
  const timeOk = /^\d{2}:\d{2}$/.test(String(timeStr || ''));
  let iso;
  if (dateOk && timeOk) {
    iso = new Date(`${dateStr}T${timeStr}:00+05:30`).toISOString();
  } else if (dateOk) {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
    iso = dateStr === todayIst ? now.toISOString() : new Date(`${dateStr}T12:00:00+05:30`).toISOString();
  } else {
    iso = now.toISOString();
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || ms > now.getTime() + 5 * 60 * 1000) return now.toISOString();
  return iso;
}

// Saves a parsed UPI receipt and sends the reply. Used by image OCR and shared text.
async function recordParsedUpi(req, res, parsed, cleanText, fallbackDate) {
  const db = require('../db').admin.firestore();

  // Suggest category/subcategory from Smart Merchant Memory without touching amount/date/ref/recipient.
  let merchantSuggestion = null;
  if (parsed.merchant) {
    try {
      merchantSuggestion = await suggestMerchantCategory(db, req.user.id, {
        merchant: parsed.merchant,
        receiptText: cleanText,
      });
    } catch {
      merchantSuggestion = null;
    }
  }

  if (!parsed.canAutoRecord) {
    return res.status(200).json({
      success: true,
      recorded: false,
      needsConfirmation: Boolean(parsed.ambiguous),
      amountCandidates: Array.isArray(parsed.amountCandidates) ? parsed.amountCandidates : [],
      message: cleanText ? parsed.reason : 'Could not read any text from this screenshot.',
      extracted: parsed,
      merchantSuggestion,
    });
  }

  const expenseDate = parsed.date || fallbackDate;
  const normRef = normalizeTransactionRef(parsed.reference);

  // Check for confirmed duplicates (by reference across active + archived + UPI tracker)
  // or possible duplicates (when reference is missing, matching amount + merchant + date).
  const dupCheck = await checkDuplicateUpiTransaction(db, req.user.id, {
    reference: normRef,
    amount: parsed.amount,
    merchant: parsed.merchant,
    date: expenseDate,
  });

  if (dupCheck.status === 'duplicate') {
    return res.status(200).json({
      success: true,
      recorded: false,
      duplicate: true,
      possibleDuplicate: false,
      matchType: dupCheck.matchType,
      message: buildDuplicateMessage(dupCheck.existing, { possible: false }),
      expense: dupCheck.existing,
      extracted: parsed,
    });
  }

  if (dupCheck.status === 'possible_duplicate') {
    return res.status(200).json({
      success: true,
      recorded: false,
      duplicate: false,
      possibleDuplicate: true,
      needsConfirmation: true,
      matchType: dupCheck.matchType,
      message: buildDuplicateMessage(dupCheck.existing, { possible: true }),
      existingExpense: dupCheck.existing,
      extracted: parsed,
    });
  }

  // The normalized UPI reference makes a stable atomic key so the same payment is not saved twice.
  const importRef = buildImportRef(normRef, {
    date: expenseDate,
    amount: parsed.amount,
    merchant: parsed.merchant,
  });

  const description = parsed.merchant ? `Paid to ${parsed.merchant}` : 'UPI payment';
  const result = await recordImportedExpense(db, req.user.id, {
    amount: parsed.amount,
    category: parsed.category,
    description,
    date: expenseDate,
    paymentMethod: 'UPI',
    upiRef: normRef || undefined,
    importSource: 'upi_screenshot',
    importRef,
  });

  if (result.status === 'duplicate') {
    return res.status(200).json({
      success: true,
      recorded: false,
      duplicate: true,
      possibleDuplicate: false,
      message: buildDuplicateMessage(result.expense, { possible: false }),
      expense: result.expense,
      extracted: parsed,
    });
  }

  // Save the transaction ID, date and time from the screen as a UPI record linked to the expense.
  let upiTransactionId = null;
  if (parsed.reference) {
    try {
      const { createUpi } = require('../services/upi/upiService');
      const APP_MAP = { 'Google Pay': 'Google Pay', PhonePe: 'PhonePe', Paytm: 'Paytm', BHIM: 'BHIM' };
      const created = await createUpi(
        db,
        req.user.id,
        {
          direction: 'outgoing',
          amount: parsed.amount,
          app: APP_MAP[parsed.app] || 'Other',
          counterparty: parsed.merchant || '',
          transactionAt: buildTransactionAtIso(expenseDate, parsed.time),
          status: 'success',
          upiRef: parsed.reference,
        },
        { linkExisting: { type: 'expense', id: result.expense._id } }
      );
      upiTransactionId = created.id;
    } catch (linkErr) {
      // A duplicate or unusual reference must not undo the saved expense.
      console.warn('UPI details were not linked for the imported receipt:', linkErr.message);
    }
  }

  return res.status(201).json({
    success: true,
    recorded: true,
    duplicate: false,
    message: `Recorded ₹${parsed.amount}${parsed.merchant ? ` paid to ${parsed.merchant}` : ''}.`,
    expense: result.expense,
    upiTransactionId,
    extracted: parsed,
    merchantSuggestion,
  });
}

// Makes a gentle, capped grayscale copy for the second OCR try (Render free-tier safe).
async function makeBiggerImage(imagePath) {
  const ext = path.extname(imagePath);
  const bigPath = `${imagePath.slice(0, imagePath.length - ext.length)}-big.png`;
  const img = await Jimp.read(imagePath);
  const { width, height } = img.bitmap;
  const maxDim = Math.max(width, height);
  // Upscale smaller screenshots up to 2x, capping the longest side at 2400px to avoid distorting glyphs or wasting RAM.
  if (maxDim < 2400) {
    const scale = Math.min(2, 2400 / maxDim);
    img.resize(Math.round(width * scale), Math.round(height * scale), Jimp.RESIZE_BICUBIC);
  }
  img.grayscale().contrast(0.15);
  await img.writeAsync(bigPath);
  return bigPath;
}

function todayIst(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

// @desc    Read a UPI payment screenshot and record the expense automatically
// @route   POST /api/ocr/upi-screenshot
// @access  Private
const scanUpiScreenshot = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No screenshot image uploaded' });
  }

  const imagePath = req.file.path;
  let ocrPath = imagePath;
  try {
    if (!hasValidImageMagicBytes(imagePath)) {
      return res.status(400).json({ success: false, message: 'Uploaded file is not a valid image.' });
    }
    const converted = await toOcrPng(imagePath);
    if (converted) ocrPath = converted;
    const firstOcr = await readOcrResult(ocrPath);
    let cleanText = firstOcr.text;

    const fallbackDate = todayIst();
    let parsed = parseUpiScreenshot(cleanText, { fallbackDate, ocrLayout: firstOcr.ocrLayout });

    // Second try with gentle preprocessing when the first try had no clear amount or needs cross-checking.
    if (!parsed.amount || parsed.ambiguous || parsed.amountConfidence === 'low') {
      let bigPath = null;
      try {
        bigPath = await makeBiggerImage(ocrPath);
        const secondOcr = await readOcrResult(bigPath);
        const second = parseUpiScreenshot(secondOcr.text, { fallbackDate, ocrLayout: secondOcr.ocrLayout });
        const reconciled = reconcileOcrResults(parsed, second);
        if (reconciled) {
          parsed = reconciled;
          if (!cleanText && secondOcr.text) cleanText = secondOcr.text;
        }
      } catch (err) {
        console.error('UPI screenshot retry error:', err);
      } finally {
        if (bigPath) fs.unlink(bigPath, () => {});
      }
    }

    return await recordParsedUpi(req, res, parsed, cleanText, fallbackDate);
  } catch (error) {
    console.error('UPI screenshot error:', error);
    res.status(500).json({ success: false, recorded: false, message: 'Could not read this screenshot right now.' });
  } finally {
    fs.unlink(imagePath, () => {});
    if (ocrPath !== imagePath) fs.unlink(ocrPath, () => {});
  }
};

// @desc    Read UPI payment text shared from another app and record the expense
// @route   POST /api/ocr/upi-text
// @access  Private
const scanUpiText = async (req, res) => {
  const cleanText = String((req.body && req.body.text) || '').trim().slice(0, 4000);
  if (!cleanText) {
    return res.status(400).json({ success: false, recorded: false, message: 'No receipt text was shared.' });
  }
  try {
    const fallbackDate = todayIst();
    const parsed = parseUpiScreenshot(cleanText, { fallbackDate });
    return await recordParsedUpi(req, res, parsed, cleanText, fallbackDate);
  } catch (error) {
    console.error('UPI text error:', error);
    res.status(500).json({ success: false, recorded: false, message: 'Could not read this receipt right now.' });
  }
};

module.exports = {
  upload,
  scanReceipt,
  scanUpiScreenshot,
  scanUpiText,
};
