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
  // Dec 12, 2026 (month first, some bank apps)
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i);
  if (m) {
    const d = validDate(m[3], MONTHS[m[1].toLowerCase()], m[2]);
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

// Reads a time such as "3:18 PM", "3:18PM" or "15:42" and returns "HH:MM" (24 hour).
function parseUpiTime(text) {
  const t = String(text || '');
  const re = /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\s*([ap]\.?\s?m\.?)?(?![a-z0-9])/gi;
  let m;
  let first = '';
  while ((m = re.exec(t)) !== null) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    const ampm = m[3] ? m[3].toLowerCase().replace(/[^apm]/g, '') : '';
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;
    const value = `${pad(h)}:${pad(min)}`;
    if (ampm) return value; // a time with AM/PM is the most reliable
    if (!first) first = value;
  }
  return first;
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
  // Remove dates, times and reference ids so their digits are not read as money.
  const stripNoise = (line) => line
    .replace(/\b20\d{2}[\/\-.]\d{1,2}[\/\-.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*(?:[,\-\/])?\s*(?:20\d{2})?\b/gi, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\b(?:utr|ref(?:erence)?|txn|transaction|order)\s*(?:id|no\.?|number)?\s*[:#-]?\s*[A-Za-z0-9]{4,}\b/gi, ' ');
  // Numbers with no rupee symbol, e.g. "Paid 450 to Shop" or a lone "450" line.
  const bareOn = (line) => {
    const out = [];
    const clean = stripNoise(line);
    const re = /(?<![A-Za-z0-9.,:\/])(\d[\d,]*(?:\.\d{1,2})?)(?![A-Za-z0-9:\/])/g;
    let m;
    while ((m = re.exec(clean)) !== null) {
      const raw = m[1].replace(/,+$/, '');
      const digits = raw.replace(/[^\d]/g, '');
      // Skip long ids (transaction / UTR numbers).
      if (digits.length >= 7) continue;
      const val = parseFloat(raw.replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && val < 10000000) out.push(val);
    }
    return out;
  };
  const isBalanceLine = /\b(balance|bal\.|available|limit|reward|cashback|wallet balance)\b/i;
  const isAccountLine = /\b(using|a\/c|account|bank|card)\b/i;
  const strongLine = /\b(paid|sent|received|debited|credited|transferred|amount|you paid|you sent)\b/i;
  const idLine = /\b(utr|ref(?:erence)?|txn|transaction|order)\s*(?:id|no\.?|number)?\b/i;
  const strong = [];
  const normal = [];
  const strongBare = [];
  const bare = [];
  for (const line of lines) {
    if (isBalanceLine.test(line)) continue;
    const currencyVals = amountsOn(line);
    const bareVals = (idLine.test(line) || isAccountLine.test(line)) ? [] : bareOn(line);
    if (strongLine.test(line)) {
      if (currencyVals.length) strong.push(...currencyVals);
      else strongBare.push(...bareVals);
    } else if (currencyVals.length) {
      normal.push(...currencyVals);
    }
    if (bareVals.length) bare.push(...bareVals);
  }
  if (strong.length) return Math.max(...strong);
  if (normal.length) return Math.max(...normal);
  // Bare numbers near a payment word (e.g. "Paid 450 to Shop" when the ₹ symbol was lost)
  if (strongBare.length) return Math.max(...strongBare);
  // Last fallback: a bare number with no payment word nearby (e.g. big amount lost the ₹ symbol)
  if (bare.length) return Math.max(...bare);
  return null;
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
  // A label such as "UTR", "Transaction ID", "Ref No", "Txn ID", "RRN" or "Order No".
  // The value may be on the same line or on the next line, and may contain spaces or dashes.
  const labelRe = /\b(?:utr|rrn|ref(?:erence)?|txn|transaction|order)\b[\s.]*(?:id|no\.?|number|ref(?:erence)?)?\s*[:#-]?/gi;
  let m;
  while ((m = labelRe.exec(t)) !== null) {
    const after = t.slice(m.index + m[0].length).replace(/^[\s:.#-]+/, '');
    const tokenMatch = after.match(/^([A-Za-z0-9][A-Za-z0-9\s-]{5,45})/);
    if (!tokenMatch) continue;
    const token = tokenMatch[1]
      .split(/\r?\n/)[0]
      .replace(/[\s-]+/g, '')
      .replace(/[.,;:]+$/, '');
    // Reference values contain a long digit run. This skips words like "Transaction Successful".
    if (!/\d{6,}/.test(token)) continue;
    if (/^[A-Za-z0-9/._]{6,35}$/.test(token)) return token.toUpperCase();
  }
  // A 12-digit UTR printed without a label (GPay / PhonePe), spaces allowed.
  const bare = t.match(/(?<!\d)(\d{4})[ -]?(\d{4})[ -]?(\d{4})(?!\d)/);
  if (bare) return `${bare[1]}${bare[2]}${bare[3]}`;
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
  const time = parseUpiTime(cleanText);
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
    time,
    merchant,
    category,
    direction,
    reference,
    app,
    canAutoRecord,
    reason,
  };
}

module.exports = { parseUpiScreenshot, parseUpiAmount, parseUpiDate, parseUpiTime, parseUpiMerchant, detectDirection, parseUpiReference, detectUpiApp, guessUpiCategory };
