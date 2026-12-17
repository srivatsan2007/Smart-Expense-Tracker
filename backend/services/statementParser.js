'use strict';

const zlib = require('zlib');
const ExcelJS = require('exceljs');

// Bank statement parsers for CSV, XLSX and text-based PDF files.
// Every row is returned for preview. Nothing is saved until the user confirms.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

function validDate(y, m, d) {
  const yi = Number(y), mi = Number(m), di = Number(d);
  if (yi < 2000 || yi > 2099 || mi < 1 || mi > 12 || di < 1 || di > 31) return null;
  const dt = new Date(Date.UTC(yi, mi - 1, di));
  if (dt.getUTCFullYear() !== yi || dt.getUTCMonth() + 1 !== mi || dt.getUTCDate() !== di) return null;
  return `${yi}-${pad(mi)}-${pad(di)}`;
}

function parseDateValue(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const s = String(value || '').trim();
  if (!s) return null;
  let m = s.match(/\b(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/);
  if (m) return validDate(m[1], m[2], m[3]);
  m = s.match(/\b(\d{1,2})[\s\/\-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\/\-,]+(20\d{2}|\d{2})\b/i);
  if (m) {
    const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    return validDate(yr, MONTHS[m[2].toLowerCase()], m[1]);
  }
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    // Indian statements use DD/MM/YYYY. Swap only when the first number cannot be a day.
    return validDate(yr, m[2], m[1]) || validDate(yr, m[1], m[2]);
  }
  return null;
}

function parseAmountValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value === 0) return null;
    return { amount: Math.abs(value), negative: value < 0 };
  }
  let s = String(value || '').trim();
  if (!s || !/\d/.test(s)) return null;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /\b(dr|debit)\b/i.test(s);
  s = s.replace(/[₹$]|rs\.?|inr|,/gi, '').replace(/\b(cr|dr)\b/gi, '').trim();
  const m = s.match(/-?\d+(?:\.\d{1,2})?/);
  if (!m) return null;
  const val = parseFloat(m[0]);
  if (!Number.isFinite(val) || val === 0) return null;
  return { amount: Math.abs(val), negative };
}

function guessCategory(desc) {
  const d = String(desc || '');
  if (/salary|payroll|stipend/i.test(d)) return 'Salary';
  if (/swiggy|zomato|restaurant|cafe|food|hotel|dining|bakery/i.test(d)) return 'Food & Dining';
  if (/mart|supermarket|grocery|grocer|kirana|blinkit|zepto|instamart|bigbasket|dmart|milk|dairy|vegetable/i.test(d)) return 'Groceries';
  if (/uber|ola|rapido|petrol|fuel|diesel|hpcl|bpcl|metro|irctc|rail|bus|flight|toll|fastag|parking/i.test(d)) return 'Transportation';
  if (/pharmacy|medical|chemist|apollo|medplus|hospital|clinic|doctor|health|diagnostic/i.test(d)) return 'Healthcare';
  if (/electricity|bescom|tneb|water bill|gas bill|broadband|jio|airtel|recharge|dth|wifi|postpaid/i.test(d)) return 'Utilities';
  if (/amazon|flipkart|myntra|ajio|mall|store|fashion|electronics|croma|meesho|nykaa|shopping/i.test(d)) return 'Shopping';
  if (/movie|cinema|pvr|inox|bookmyshow|netflix|spotify|game|hotstar|prime video/i.test(d)) return 'Entertainment';
  if (/rent|landlord/i.test(d)) return 'Rent';
  if (/emi|loan|bajaj|credit card payment/i.test(d)) return 'EMI';
  if (/transfer|neft|imps|rtgs|upi/i.test(d)) return 'UPI / Transfer';
  if (/interest|dividend|refund|cashback/i.test(d)) return 'Income';
  return 'Other';
}

function extractReference(desc) {
  const m = String(desc || '').match(/\b(?:utr|ref|txn|transaction|neft|imps|rtgs|chq|cheque)[\s:.#-]*([A-Za-z0-9]{6,24})\b/i);
  return m ? m[1] : '';
}

function splitCsvLine(line, delimiter) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i += 1; }
      else inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function detectDelimiter(lines) {
  const sample = lines.slice(0, 10).join('\n');
  const counts = [',', '\t', ';', '|'].map((d) => [d, (sample.match(new RegExp(`\\${d}`, 'g')) || []).length]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function headerIndexes(cells) {
  const low = cells.map((c) => String(c || '').toLowerCase().replace(/[^a-z]/g, ''));
  const find = (res) => low.findIndex((c) => res.some((r) => r.test(c)));
  const date = find([/^date$/, /txndate/, /transactiondate/, /valuedate/, /postingdate/, /^date/]);
  const desc = find([/narration/, /particulars/, /description/, /details/, /remarks/, /narrative/]);
  const debit = find([/debit/, /withdrawal/, /withdrawalamt/, /dr$/]);
  const credit = find([/credit/, /deposit/, /depositamt/, /cr$/]);
  const amount = find([/^amount$/, /amount/, /transactionamount/]);
  const type = find([/type$/, /drcr/, /^crdr$/, /transactiontype/]);
  const balance = find([/balance/]);
  const ref = find([/ref/, /chequeno/, /chno/, /utr/]);
  return { date, desc, debit, credit, amount, type, balance, ref };
}

function rowsToTransactions(rows) {
  const cleanRows = rows.map((r) => (Array.isArray(r) ? r : [])).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (!cleanRows.length) return [];

  let headerRow = -1;
  let idx = null;
  for (let i = 0; i < Math.min(cleanRows.length, 25); i += 1) {
    const cand = headerIndexes(cleanRows[i]);
    if (cand.date >= 0 && (cand.amount >= 0 || cand.debit >= 0 || cand.credit >= 0)) {
      headerRow = i;
      idx = cand;
      break;
    }
  }

  const out = [];
  if (headerRow >= 0) {
    for (let i = headerRow + 1; i < cleanRows.length; i += 1) {
      const cells = cleanRows[i];
      const dateStr = parseDateValue(cells[idx.date]);
      if (!dateStr) continue;
      let desc = idx.desc >= 0 ? String(cells[idx.desc] ?? '').trim() : '';
      if (!desc) desc = cells.map((c) => String(c ?? '').trim()).filter((c) => c && !/^[\d.,\-/]+$/.test(c)).join(' ').trim();
      let amount = null;
      let direction = 'debit';
      if (idx.debit >= 0 || idx.credit >= 0) {
        const dr = idx.debit >= 0 ? parseAmountValue(cells[idx.debit]) : null;
        const cr = idx.credit >= 0 ? parseAmountValue(cells[idx.credit]) : null;
        if (cr && cr.amount) { amount = cr.amount; direction = 'credit'; }
        else if (dr && dr.amount) { amount = dr.amount; direction = 'debit'; }
      }
      if (amount === null && idx.amount >= 0) {
        const a = parseAmountValue(cells[idx.amount]);
        if (a) {
          amount = a.amount;
          const typeCell = idx.type >= 0 ? String(cells[idx.type] ?? '').toLowerCase() : '';
          if (/cr|credit/.test(typeCell)) direction = 'credit';
          else if (/dr|debit/.test(typeCell)) direction = 'debit';
          else if (a.negative) direction = 'debit';
          else if (/credited|credit|received|refund|deposit/i.test(desc)) direction = 'credit';
          else direction = 'debit';
        }
      }
      if (!amount) continue;
      out.push(makeRow(dateStr, desc, amount, direction, extractReference(desc)));
    }
    return out;
  }

  // No header: use the first line that starts with a date
  for (const cells of cleanRows) {
    let dateCol = -1;
    let dateStr = null;
    for (let c = 0; c < Math.min(cells.length, 3); c += 1) {
      dateStr = parseDateValue(cells[c]);
      if (dateStr) { dateCol = c; break; }
    }
    if (!dateStr) continue;
    const rest = cells.filter((_, i) => i !== dateCol).map((c) => String(c ?? '').trim());
    const descParts = rest.filter((c) => c && !/^-?[\d,]+(?:\.\d{1,2})?$/.test(c.replace(/[₹rs.,\s]/gi, '')) && !/^(dr|cr)$/i.test(c));
    const nums = rest.map(parseAmountValue).filter((x) => x && x.amount);
    if (!nums.length) continue;
    const pick = nums.length >= 2 ? nums[nums.length - 2] : nums[0];
    const direction = pick.negative || nums.length < 2 ? (/credited|received|refund|deposit/i.test(descParts.join(' ')) ? 'credit' : 'debit') : 'debit';
    out.push(makeRow(dateStr, descParts.join(' ').slice(0, 200), pick.amount, direction, extractReference(descParts.join(' '))));
  }
  return out;
}

function makeRow(date, description, amount, direction, reference) {
  const cleanDesc = String(description || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const ref = reference || '';
  const key = `${date}|${amount}|${direction}|${ref || cleanDesc.toLowerCase().slice(0, 60)}`;
  return {
    date,
    description: cleanDesc || 'Bank transaction',
    amount: Math.round(amount * 100) / 100,
    direction,
    reference: ref,
    category: guessCategory(cleanDesc),
    importRef: 'stmt:' + require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 32),
  };
}

function parseCsvText(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const delimiter = detectDelimiter(lines);
  const rows = lines.map((l) => splitCsvLine(l, delimiter));
  return rowsToTransactions(rows);
}

async function parseXlsxBuffer(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const all = [];
  for (const sheet of wb.worksheets) {
    const rows = [];
    sheet.eachRow((row) => {
      rows.push(row.values.slice(1).map((v) => {
        if (v && typeof v === 'object') {
          if (v instanceof Date) return v;
          if (v.text != null) return v.text;
          if (v.result != null) return v.result;
          if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
        }
        return v;
      }));
    });
    const parsed = rowsToTransactions(rows);
    if (parsed.length) return parsed;
    all.push(...parsed);
  }
  return all;
}

function decodePdfString(s) {
  return s
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

// Minimal text extraction for text-based PDFs (FlateDecode streams). Scanned image PDFs have no text.
function extractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const chunks = [];
  const streamRe = /stream\r?\n/g;
  let m;
  while ((m = streamRe.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end === -1) break;
    const data = buffer.subarray(start, end);
    let text = null;
    try {
      text = zlib.inflateSync(data).toString('latin1');
    } catch {
      try { text = zlib.inflateRawSync(data).toString('latin1'); } catch { text = null; }
    }
    if (text && /\(.*\)\s*Tj|\[.*\]\s*TJ|Td|TD|T\*/s.test(text)) {
      chunks.push(text);
    }
    streamRe.lastIndex = end + 9;
  }
  let textOut = '';
  for (const chunk of chunks) {
    // Grab text-showing operators, in order
    const opRe = /\((?:\\.|[^\\)])*\)\s*Tj|\[(?:[^\]]|\\.)*\]\s*TJ|T\*|TD|Td/g;
    let op;
    while ((op = opRe.exec(chunk)) !== null) {
      const piece = op[0];
      if (/T\*|TD|Td$/.test(piece)) {
        textOut += '\n';
      } else if (piece.startsWith('[')) {
        const parts = piece.match(/\((?:\\.|[^\\)])*\)/g) || [];
        textOut += parts.map((p) => decodePdfString(p.slice(1, -1))).join('');
      } else {
        const inner = piece.match(/^\(((?:\\.|[^\\)])*)\)/);
        if (inner) textOut += decodePdfString(inner[1]);
      }
    }
    textOut += '\n';
  }
  return textOut;
}

function parsePdfText(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4}|20\d{2}[\/\-]\d{1,2}[\/\-]\d{1,2})\s+(.+)$/);
    if (!m) continue;
    const date = parseDateValue(m[1]);
    if (!date) continue;
    let rest = m[2];
    const amounts = rest.match(/(?:₹|rs\.?|inr)?\s*-?\(?[\d,]+(?:\.\d{1,2})?\)?\s*(?:cr|dr)?/gi) || [];
    const parsed = amounts.map(parseAmountValue).filter((x) => x && x.amount && x.amount < 100000000);
    if (!parsed.length) continue;
    // Last number is usually balance; pick the one before it when there are 2+
    const pick = parsed.length >= 2 ? parsed[parsed.length - 2] : parsed[0];
    const direction = pick.negative || /\b(dr|debit|withdrawn|paid|purchase|transfer)\b/i.test(rest) ? 'debit' : (/credited|credit|received|deposit|refund/i.test(rest) ? 'credit' : 'debit');
    const desc = rest.replace(/(?:₹|rs\.?|inr)?\s*-?\(?[\d,]+(?:\.\d{1,2})?\)?\s*(?:cr|dr)?/gi, ' ').replace(/\s+/g, ' ').trim();
    if (!desc) continue;
    out.push(makeRow(date, desc, pick.amount, direction, extractReference(desc)));
  }
  return out;
}

async function parseStatementFile({ buffer, filename = '', mimetype = '' }) {
  const name = String(filename || '').toLowerCase();
  const type = String(mimetype || '').toLowerCase();
  if (!buffer || !buffer.length) throw Object.assign(new Error('The file is empty.'), { status: 400 });

  if (name.endsWith('.csv') || type.includes('csv')) {
    return parseCsvText(buffer.toString('utf8'));
  }
  if (name.endsWith('.xlsx') || type.includes('spreadsheetml')) {
    return parseXlsxBuffer(buffer);
  }
  if (name.endsWith('.xls')) {
    throw Object.assign(new Error('Old .xls files are not supported. Save the file as .xlsx or .csv and try again.'), { status: 400 });
  }
  if (name.endsWith('.pdf') || type.includes('pdf')) {
    const text = extractPdfText(buffer);
    if (!text.trim()) {
      throw Object.assign(new Error('This PDF has no readable text (it may be a scanned image). Download the statement as CSV or Excel from your bank and try again.'), { status: 422 });
    }
    return parsePdfText(text);
  }
  throw Object.assign(new Error('Please upload a CSV, XLSX or PDF bank statement.'), { status: 400 });
}

module.exports = {
  parseStatementFile,
  parseCsvText,
  parseXlsxBuffer,
  parsePdfText,
  extractPdfText,
  parseDateValue,
  parseAmountValue,
  guessCategory,
  rowsToTransactions,
};
