'use strict';

// Parses bank transaction SMS text. Only outgoing (debited) messages are auto-recorded.
// Unclear messages are returned as "skipped" so they are never guessed wrongly.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

function parseSmsAmount(body) {
  const t = String(body || '');
  const patterns = [
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i,
    /([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|₹)/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0 && val < 10000000) return val;
    }
  }
  return null;
}

function parseSmsDirection(body) {
  const t = String(body || '');
  const debit = /\b(debited|debit|withdrawn|withdrawal|spent|paid|purchase|sent|transferred)\b/i.test(t);
  const credit = /\b(credited|credit|received|deposited|refund(ed)?|cashback)\b/i.test(t);
  if (debit && !credit) return 'debit';
  if (credit && !debit) return 'credit';
  // Words like "sent" and "received" in one message: use the first clear word
  const dPos = t.search(/\b(debited|withdrawn|spent|paid|purchase)\b/i);
  const cPos = t.search(/\b(credited|deposited|refund(ed)?|cashback)\b/i);
  if (dPos >= 0 && (cPos < 0 || dPos < cPos)) return 'debit';
  if (cPos >= 0 && (dPos < 0 || cPos < dPos)) return 'credit';
  return 'unknown';
}

function parseSmsMerchant(body) {
  const t = String(body || '');
  const clean = (s) => s.replace(/[^a-zA-Z0-9 &'._*-]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[*]+/g, ' ').trim().slice(0, 60);
  const patterns = [
    /\b(?:paid|sent|spent|debited(?:\s+for)?)\s+(?:rs\.?\s*[\d,.]+\s+)?(?:to|at)\s+([A-Za-z0-9][A-Za-z0-9 &'._*-]{1,50})/i,
    /\b(?:at|to)\s+([A-Za-z0-9][A-Za-z0-9 &'._*-]{1,50})\s+(?:on|using|via|from|\.|,)/i,
    /\b(?:txn|transaction)\s+(?:at|with)\s+([A-Za-z0-9][A-Za-z0-9 &'._*-]{1,50})/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m) {
      const name = clean(m[1]);
      if (name.length >= 2 && !/^(your|the|a\/c|account|bank|upi|card|rs|inr|ref|utr)$/i.test(name)) return name;
    }
  }
  return '';
}

function parseSmsDate(body, smsDateMs) {
  const t = String(body || '');
  let m = t.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (m) {
    let yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    const d = /^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/.test(m[0]) ? `${yr}-${pad(m[2])}-${pad(m[1])}` : null;
    if (d && Number(m[2]) <= 12 && Number(m[1]) <= 31) return d;
  }
  m = t.match(/\b(\d{1,2})[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s,-]+(\d{2,4})\b/i);
  if (m) {
    const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yr}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  }
  if (smsDateMs) {
    const dt = new Date(smsDateMs);
    if (!Number.isNaN(dt.getTime())) return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }
  return null;
}

function parseSmsReference(body) {
  const t = String(body || '');
  const m = t.match(/\b(?:ref(?:erence)?|utr|txn|transaction|rrn|cheque|chq)\s*(?:no\.?|id|number)?\s*[:#-]?\s*([A-Za-z0-9]{6,24})\b/i);
  if (m && !/^\d{1,2}$/.test(m[1])) return m[1];
  const last4 = t.match(/\b(?:a\/c|account|card)\s*(?:no\.?|ending|xx+|x+)?\s*(\d{4})\b/i);
  const long = t.match(/\b\d{9,18}\b/);
  if (long) return long[0];
  return last4 ? `acct${last4[1]}` : '';
}

function guessCategory(desc) {
  const d = String(desc || '');
  if (/swiggy|zomato|restaurant|cafe|food|hotel|dining|bakery|kitchen|dhaba|pizza|burger/i.test(d)) return 'Food & Dining';
  if (/mart|supermarket|grocery|grocer|kirana|blinkit|zepto|instamart|bigbasket|dmart|milk|dairy|vegetable/i.test(d)) return 'Groceries';
  if (/uber|ola|rapido|petrol|fuel|diesel|hpcl|bpcl|metro|irctc|rail|bus|flight|toll|fastag|parking/i.test(d)) return 'Transportation';
  if (/pharmacy|medical|chemist|apollo|medplus|hospital|clinic|doctor|health|diagnostic/i.test(d)) return 'Healthcare';
  if (/electricity|bescom|tneb|water|gas|broadband|jio|airtel|vi\b|recharge|dth|wifi|postpaid/i.test(d)) return 'Utilities';
  if (/amazon|flipkart|myntra|ajio|mall|store|fashion|electronics|croma|meesho|nykaa/i.test(d)) return 'Shopping';
  if (/movie|cinema|pvr|inox|bookmyshow|netflix|spotify|game|hotstar/i.test(d)) return 'Entertainment';
  if (/rent|landlord/i.test(d)) return 'Rent';
  if (/emi|loan|bajaj|credit card/i.test(d)) return 'EMI';
  return 'Other';
}

function parseSmsMessage(body, smsDateMs) {
  const text = String(body || '').trim();
  const amount = parseSmsAmount(text);
  const direction = parseSmsDirection(text);
  const merchant = parseSmsMerchant(text);
  const date = parseSmsDate(text, smsDateMs);
  const reference = parseSmsReference(text);
  const category = guessCategory(merchant || text);
  const looksLikeBank = /\b(a\/c|acct|account|card|upi|bank|debited|credited|txn|transaction|neft|imps|utr)\b/i.test(text);
  const canAutoRecord = Boolean(looksLikeBank && amount && direction === 'debit' && date);
  let reason = '';
  if (!looksLikeBank) reason = 'Not a bank transaction message.';
  else if (direction === 'credit') reason = 'Money received (credit), not a payment.';
  else if (!amount) reason = 'No amount found in the message.';
  else if (!date) reason = 'No date found in the message.';
  else if (direction !== 'debit') reason = 'Could not confirm this is a payment.';
  return { amount, direction, merchant, date, reference, category, canAutoRecord, reason };
}

function parseSmsList(messages = []) {
  return messages.map((m, i) => {
    const body = typeof m === 'string' ? m : m.body;
    const ms = typeof m === 'object' ? m.date : undefined;
    const parsed = parseSmsMessage(body, ms);
    const key = `${parsed.date}|${parsed.amount}|${parsed.reference || parsed.merchant.toLowerCase()}`;
    return { index: i, body: String(body || ''), sender: typeof m === 'object' ? (m.sender || '') : '', ...parsed, importRef: 'sms:' + require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 32) };
  });
}

module.exports = { parseSmsMessage, parseSmsList, parseSmsAmount, parseSmsDirection, parseSmsMerchant, parseSmsDate, parseSmsReference };
