'use strict';

// Reads text from a UPI payment screenshot (GPay, PhonePe, Paytm, BHIM, bank apps).
// Pure function: send OCR text in, get expense fields out.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

const pad = (n) => String(n).padStart(2, '0');

function validDate(y, m, d) {
  const yi = Number(y), mi = Number(m), di = Number(d);
  if (yi < 2000 || yi > 2099 || mi < 1 || mi > 12 || di < 1 || di > 31) return null;
  const dt = new Date(Date.UTC(yi, mi - 1, di));
  if (dt.getUTCFullYear() !== yi || dt.getUTCMonth() + 1 !== mi || dt.getUTCDate() !== di) return null;
  return `${yi}-${pad(mi)}-${pad(di)}`;
}

function parseUpiDate(text, fallbackDate) {
  const t = String(text || '');
  // 12 Dec 2026, 4:30 PM
  let m = t.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s,\-]+(20\d{2})\b/i);
  if (m) {
    const d = validDate(m[3], MONTHS[m[2].toLowerCase()], m[1]);
    if (d) return d;
  }
  // 12/12/2026 or 12-12-2026 or 12/12/26
  m = t.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2}|\d{2})\b/);
  if (m) {
    const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    const d = validDate(yr, m[2], m[1]) || validDate(yr, m[1], m[2]);
    if (d) return d;
  }
  // 2026-12-12
  m = t.match(/\b(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/);
  if (m) {
    const d = validDate(m[1], m[2], m[3]);
    if (d) return d;
  }
  // "Today" / "Yesterday"
  if (/\byesterday\b/i.test(t) && fallbackDate) {
    const dt = new Date(fallbackDate);
    dt.setDate(dt.getDate() - 1);
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }
  if (fallbackDate) {
    const dt = new Date(fallbackDate);
    if (!Number.isNaN(dt.getTime())) return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }
  return null;
}

function parseUpiAmount(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const amountsOn = (line) => {
    const out = [];
    const re = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:₹|rs\.?|inr)/gi;
    let m;
    while ((m = re.exec(line)) !== null) {
      const val = parseFloat((m[1] || m[2]).replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && val < 10000000) out.push(val);
    }
    return out;
  };
  const isBalanceLine = /\b(balance|bal\.|available|limit|reward|cashback|wallet balance)\b/i;
  const strongLine = /\b(paid|sent|received|debited|credited|transferred|amount|you paid|you sent)\b/i;
  const strong = [];
  const normal = [];
  for (const line of lines) {
    if (isBalanceLine.test(line)) continue;
    const vals = amountsOn(line);
    if (!vals.length) continue;
    if (strongLine.test(line)) strong.push(...vals);
    else normal.push(...vals);
  }
  if (strong.length) return Math.max(...strong);
  // A lone amount with no currency symbol (e.g. big number "₹ 749" lost the symbol in OCR)
  if (normal.length) return Math.max(...normal);
  const bare = [];
  for (const line of lines) {
    if (/^\s*[\d,]+(?:\.\d{1,2})?\s*$/.test(line)) {
      const val = parseFloat(line.replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && val < 10000000) bare.push(val);
    }
  }
  return bare.length ? Math.max(...bare) : null;
}

function detectDirection(text) {
  const t = String(text || '');
  const credited = /\b(credited|received|you got|money received|received from|deposited|refund(ed)?)\b/i.test(t);
  const debited = /\b(debited|paid|sent|transferred|spent|withdrawn|payment (made|successful|to))\b/i.test(t);
  if (credited && !debited) return 'incoming';
  if (debited) return 'outgoing';
  if (credited) return 'incoming';
  return 'unknown';
}

function parseUpiMerchant(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const clean = (s) => s.replace(/[^a-zA-Z0-9 &'._-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const patterns = [
    /\bpaid\s+to\s+(.+)/i,
    /\bsent\s+to\s+(.+)/i,
    /\btransferred\s+to\s+(.+)/i,
    /\bmoney\s+sent\s+to\s+(.+)/i,
    /\breceived\s+from\s+(.+)/i,
    /\bto\s+(?:a\/c\s+)?(.+)/i,
  ];
  for (const re of patterns) {
    for (const line of lines) {
      const m = line.match(re);
      if (m) {
        let name = m[1].split(/\b(using|via|from|on|for|ref|utr|txn|transaction)\b/i)[0];
        name = clean(name);
        // Drop common junk / labels
        if (name.length >= 2 && !/^(upi|bank|account|a\/c|the|your|payment|amount)$/i.test(name)) {
          return name;
        }
      }
    }
  }
  // Fallback: first line that looks like a person or shop name
  const skip = /^(upi|lite|paytm|phonepe|gpay|google pay|transaction|payment|successful|success|paid|sent|received|money|transfer|details|banking|id|ref|utr|utr no|amount|₹|rs)/i;
  for (const line of lines) {
    if (line.length < 3 || line.length > 50) continue;
    if (/^\d/.test(line) || /@/.test(line) || skip.test(line)) continue;
    if (/\b(balance|balance updated|credited|debited|from|to|account|account no|date|time)\b/i.test(line)) continue;
    const name = clean(line);
    if (name.length >= 3 && /[a-zA-Z]{3}/.test(name)) return name;
  }
  return '';
}

function parseUpiReference(text) {
  const t = String(text || '');
  const re = /\b(?:utr|ref(?:erence)?|txn|transaction|order)\s*(?:id|no\.?|number)?\s*[:#-]?\s*([A-Za-z0-9]{8,24})\b/gi;
  let m;
  while ((m = re.exec(t)) !== null) {
    const token = m[1];
    // Reference values contain a long digit run. This skips words like "Transaction Successful".
    if (/\d{6,}/.test(token)) return token;
  }
  const long = t.match(/\b\d{12}\b/);
  if (long) return long[0];
  return '';
}

function detectUpiApp(text) {
  const t = String(text || '').toLowerCase();
  if (/google pay|gpay|tez/.test(t)) return 'Google Pay';
  if (/phonepe/.test(t)) return 'PhonePe';
  if (/paytm/.test(t)) return 'Paytm';
  if (/amazon pay|amazonpay/.test(t)) return 'Amazon Pay';
  if (/bhim/.test(t)) return 'BHIM';
  if (/cred\b/.test(t)) return 'CRED';
  if (/navi|slice|fi money|jupiter/.test(t)) return 'Bank App';
  return '';
}

function guessUpiCategory(text) {
  const t = String(text || '');
  if (/swiggy|zomato|restaurant|cafe|coffee|pizza|burger|biryani|hotel|bakery|tea|food|kitchen|dhaba|dining/i.test(t)) return 'Food & Dining';
  if (/mart|supermarket|grocery|grocer|kirana|bigbasket|blinkit|zepto|instamart|dmart|reliance fresh|vegetables|milk|dairy/i.test(t)) return 'Groceries';
  if (/uber|ola|rapido|petrol|diesel|fuel|hpcl|bpcl|ioc|indian oil|metro|irctc|rail|bus|flight|parking|toll|fastag/i.test(t)) return 'Transportation';
  if (/pharmacy|medical|chemist|apollo|medplus|hospital|clinic|doctor|health|diagnostic|1mg|netmeds|pharmeasy/i.test(t)) return 'Healthcare';
  if (/electricity|bescom|tneb|water|gas|broadband|jio|airtel|vi\b|recharge|mobile bill|dth|wifi/i.test(t)) return 'Utilities';
  if (/amazon|flipkart|myntra|ajio|mall|store|fashion|apparel|electronics|croma|reliance digital|meesho|nykaa/i.test(t)) return 'Shopping';
  if (/movie|cinema|pvr|inox|bookmyshow|netflix|spotify|game|concert|hotstar|prime video/i.test(t)) return 'Entertainment';
  if (/rent|landlord/i.test(t)) return 'Rent';
  if (/emi|loan|bajaj|hdfc bank|icici|sbi/i.test(t)) return 'EMI';
  return 'Other';
}

/**
 * @param {string} text OCR text from the screenshot
 * @param {object} [opts] { fallbackDate: 'YYYY-MM-DD', now }
 */
function parseUpiScreenshot(text, opts = {}) {
  const cleanText = String(text || '').trim();
  const amount = parseUpiAmount(cleanText);
  const direction = detectDirection(cleanText);
  const merchant = parseUpiMerchant(cleanText);
  const date = parseUpiDate(cleanText, opts.fallbackDate || null);
  const reference = parseUpiReference(cleanText);
  const app = detectUpiApp(cleanText);
  const category = guessUpiCategory(cleanText);

  // Auto-record only when the screen clearly shows an outgoing payment with an amount.
  const canAutoRecord = Boolean(amount && amount > 0 && direction === 'outgoing');
  let reason = '';
  if (!cleanText) reason = 'No text was found in the image.';
  else if (direction === 'incoming') reason = 'This looks like money received, not money paid. Add it as income if needed.';
  else if (!amount) reason = 'The amount was not clear in this screenshot.';
  else if (direction === 'unknown') reason = 'This image does not clearly show a payment. It was not recorded.';

  return {
    amount,
    date,
    merchant,
    category,
    direction,
    reference,
    app,
    canAutoRecord,
    reason,
  };
}

module.exports = { parseUpiScreenshot, parseUpiAmount, parseUpiDate, parseUpiMerchant, detectDirection, parseUpiReference, detectUpiApp, guessUpiCategory };
