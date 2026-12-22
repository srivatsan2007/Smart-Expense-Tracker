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

// Rounds to paise without floating-point drift.
const roundCurrency = (n) => Math.round(Number(n) * 100) / 100;

// Strict Indian/standard number validator (rejects malformed comma clusters like "12,34").
function parseCurrencyNumber(rawStr) {
  const raw = String(rawStr || '').trim().replace(/,+$/, '');
  if (!raw) return null;
  if (raw.includes(',')) {
    // Allow Indian grouping (1,25,000.50) or international grouping (1,250,000.50).
    if (!/^(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) {
      return null;
    }
  } else if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
    return null;
  }
  const val = parseFloat(raw.replace(/,/g, ''));
  if (!Number.isFinite(val) || val <= 0 || val >= 10000000) return null;
  return roundCurrency(val);
}

// Exclusions: lines whose numbers are unrelated to the completed payment amount.
const BALANCE_LINE_RE = /\b(balance|bal\.?|avail(?:able)?|closing|opening|wallet\s+bal|credit\s+limit|remaining\s+limit|limit)\b/i;
const REWARD_LINE_RE = /\b(reward|cashback|cash\s*back|offer|promo|promotion|coupon|voucher|discount|scratch\s*card|scratch|you\s+won|won|win\s+up|earn(?:ed)?|up\s*to|upto|save\s+(?:up|₹|rs|inr|\d)|bonus|points|coins|supercoins|flat\s+₹|get\s+₹)\b/i;
const FEE_LINE_RE = /\b(convenience\s*fee|platform\s*fee|processing\s*fee|handling\s*fee|service\s*fee|late\s*fee|gateway\s*fee|charges?\b|gst\b|cgst\b|sgst\b|igst\b|tax\b)\b/i;
const ACCOUNT_LINE_RE = /\b(using|paid\s+from|paid\s+via|debited\s+from|credited\s+to|sent\s+from|from\s+bank|a\/c|acct\.?|account|bank|card|ifsc|branch)\b/i;
const CONTACT_LINE_RE = /\b(mobile|phone|mob\.?|contact|tel\.?|upi\s*id|vpa|calling)\b/i;
const ID_LINE_RE = /\b(utr|rrn|ref(?:erence)?|txn|transaction\s*(?:id|no\.?|ref)|order\s*(?:id|no\.?)|invoice\s*(?:id|no\.?)|bill\s*(?:id|no\.?)|receipt\s*(?:id|no\.?)|google\s+transaction\s+id|phonepe\s+transaction\s+id|upi\s+ref)\b/i;
const HISTORY_SECTION_RE = /\b(recent\s+transactions?|other\s+transactions?|transaction\s+history|past\s+payments?|previous\s+payments?|latest\s+transactions?|similar\s+payments?|paid\s+earlier)\b/i;
const OTHER_TXN_LINE_RE = /\b(yesterday|last\s+week|last\s+month|days?\s+ago)\b/i;

// Positive payment labels.
const EXACT_AMOUNT_LABEL_RE = /\b(amount\s*paid|payment\s*amount|total\s*paid|paid\s*amount|bill\s*amount|amount\s*debited|amount\s*sent|total\s*amount|net\s*amount|you\s*paid|you\s*sent|amount)\b/i;
const STRONG_PAYMENT_LABEL_RE = /\b(paid|sent|received|debited|credited|transferred|payment\s+successful|transaction\s+successful|completed)\b/i;
const PREV_LINE_PAYMENT_RE = /\b(amount\s*paid|payment\s*amount|total\s*paid|you\s*paid|you\s*sent|paid\s+to|sent\s+to|transferred\s+to|debited|transaction\s+successful|payment\s+successful|payment\s+completed|money\s+received|received\s+from|amount)\b/i;
const PREV_LINE_EXCLUDED_RE = /\b(utr|rrn|ref(?:erence)?|txn\s*id|transaction\s*id|order\s*id|invoice\s*no|account\s*no|a\/c|upi\s*id|mobile|phone|available\s+balance|balance|cashback|reward|offer|promo)\s*[:#-]?\s*$/i;

// Remove dates, times, phone numbers, UPI IDs, masked accounts and reference IDs so their digits are never read as money.
function stripNoise(line) {
  return String(line || '')
    // ISO and slash/dash dates
    .replace(/\b20\d{2}[\/\-.]\d{1,2}[\/\-.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/g, ' ')
    // Named month dates (e.g. "12 Dec 2026", "Dec 12, 2026", "12 Dec")
    .replace(/\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*(?:[,\-\/])?\s*(?:20\d{2})?\b/gi, ' ')
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s*(?:20\d{2})?\b/gi, ' ')
    // Times (e.g. "3:18 PM", "15:42:05")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?\s*m\.?)?\b/gi, ' ')
    // UPI IDs (e.g. "shop210@okaxis", "9876543210@ybl")
    .replace(/\b[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\b/g, ' ')
    // Indian mobile numbers (+91 / spaced / 10-digit)
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, ' ')
    .replace(/(?:\+?91[\s-]?)?\b\d{10}\b/g, ' ')
    // Masked account/card digits (e.g. "XXXX1234", "XX 1234", "****1234", "•••• 1234")
    .replace(/(?:[xX*•]{2,})\s*\d{2,6}\b/g, ' ')
    // Reference / UTR / Transaction IDs (contiguous or 4-4-4 spaced)
    .replace(/\b(?:utr|rrn|ref(?:erence)?|txn|transaction|order|invoice|bill|receipt)\s*(?:id|no\.?|number|ref)?\s*[:#-]?\s*[A-Za-z0-9][A-Za-z0-9\s-]{4,40}\b/gi, ' ')
    .replace(/(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)/g, ' ');
}

function isCurrencyWordText(wordText) {
  return /^(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?$|^[\d,]+(?:\.\d{1,2})?\s*(?:₹|rs\.?|inr)$/i.test(String(wordText || '').trim());
}

// Extract currency-marked amounts (₹, Rs., Rs, INR) from a single line without merging separate regions.
function extractCurrencyAmounts(line) {
  const out = [];
  const re = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:₹|rs\.?|inr)/gi;
  let m;
  while ((m = re.exec(line)) !== null) {
    const raw = m[1] || m[2];
    const val = parseCurrencyNumber(raw);
    if (val !== null) {
      out.push({ value: val, raw, hasCurrency: true, index: m.index });
    }
  }
  return out;
}

// Extract standalone/bare numbers from a single line after stripping noise. Never merges across spaces/lines.
function extractBareAmounts(line) {
  const out = [];
  const clean = stripNoise(line);
  const re = /(?<![A-Za-z0-9.,:\/@*•+-])(\d[\d,]*(?:\.\d{1,2})?)(?![A-Za-z0-9:\/@])/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    const raw = m[1].replace(/,+$/, '');
    const digits = raw.replace(/[^\d]/g, '');
    // Skip long IDs / phone numbers / account numbers (7+ digits without decimal)
    if (!raw.includes('.') && digits.length >= 7) continue;
    // Skip bare 4-digit years (e.g. 2024, 2025, 2026) when no currency symbol is present
    if (/^20\d{2}$/.test(raw)) continue;
    const val = parseCurrencyNumber(raw);
    if (val !== null) {
      out.push({ value: val, raw, hasCurrency: false, index: m.index });
    }
  }
  return out;
}

// Detect Tesseract's common misread of the Rupee symbol "₹" as a leading digit/char (e.g. "210" for "₹10").
function detectMisreadRupeePrefix(word) {
  if (!word || !word.text) return null;
  const raw = String(word.text).trim();
  // Only check standalone numeric tokens starting with a common ₹ lookalike ("2", "7") followed by digits
  if (!/^[27]\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const symbols = Array.isArray(word.symbols) ? word.symbols : [];
  if (symbols.length < 2) return null;
  const firstSym = symbols[0];
  const restSyms = symbols.slice(1).filter((s) => /\d/.test(String(s.text || '')));
  if (!restSyms.length) return null;
  const firstConf = Number(firstSym.confidence);
  const restAvgConf = restSyms.reduce((s, x) => s + Number(x.confidence || 0), 0) / restSyms.length;
  if (Number.isFinite(firstConf) && firstConf < 72 && restAvgConf - firstConf >= 12) {
    const stripped = parseCurrencyNumber(raw.slice(1));
    if (stripped !== null) {
      return { original: parseCurrencyNumber(raw), altValue: stripped, firstConf, restAvgConf };
    }
  }
  return null;
}

// Compute OCR layout metadata (median line height, image height) when Tesseract bbox data is provided.
function computeLayoutStats(ocrLayout) {
  if (!ocrLayout || !Array.isArray(ocrLayout.lines) || !ocrLayout.lines.length) return null;
  const heights = ocrLayout.lines
    .map((l) => (l && l.bbox ? Number(l.bbox.y1) - Number(l.bbox.y0) : 0))
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  if (!heights.length) return null;
  const medianHeight = heights[Math.floor(heights.length / 2)];
  const maxY = ocrLayout.height || Math.max(...ocrLayout.lines.map((l) => (l && l.bbox ? Number(l.bbox.y1) : 0)));
  return { medianHeight, imageHeight: maxY > 0 ? maxY : 1 };
}

// Core scored amount analyzer. Returns { amount, ambiguous, candidates, confidence, reason }.
function analyzeUpiAmount(text, opts = {}) {
  const ocrLayout = opts.ocrLayout || null;
  const layoutStats = computeLayoutStats(ocrLayout);
  const hasLayoutLines = Boolean(layoutStats && Array.isArray(ocrLayout.lines) && ocrLayout.lines.length);

  // Build line entries with optional bbox & confidence metadata from Tesseract.
  const lineEntries = hasLayoutLines
    ? ocrLayout.lines
        .map((l) => ({
          text: String((l && l.text) || '').trim(),
          bbox: l && l.bbox ? l.bbox : null,
          confidence: l && Number.isFinite(Number(l.confidence)) ? Number(l.confidence) : null,
          words: l && Array.isArray(l.words) ? l.words : [],
        }))
        .filter((l) => l.text.length > 0)
    : String(text || '')
        .split(/\r?\n/)
        .map((line) => ({ text: line.trim(), bbox: null, confidence: null, words: [] }))
        .filter((l) => l.text.length > 0);

  const candidates = [];

  for (let i = 0; i < lineEntries.length; i += 1) {
    const entry = lineEntries[i];
    const line = entry.text;
    const prevLine = i > 0 ? lineEntries[i - 1].text : '';

    // Stop reading once a "Recent / Other Transactions" history section starts.
    if (HISTORY_SECTION_RE.test(line)) break;

    // Skip lines that are clearly unrelated to the completed payment amount.
    if (BALANCE_LINE_RE.test(line)) continue;
    if (REWARD_LINE_RE.test(line)) continue;
    if (FEE_LINE_RE.test(line) && !EXACT_AMOUNT_LABEL_RE.test(line)) continue;
    if (CONTACT_LINE_RE.test(line) && !EXACT_AMOUNT_LABEL_RE.test(line)) continue;
    if (/@/.test(line) && !EXACT_AMOUNT_LABEL_RE.test(line) && extractCurrencyAmounts(line).length === 0) continue;

    // If the previous line was purely a label for an ID/balance/reward/contact/account, skip this value line.
    const prevWasExcludedLabel = prevLine.length > 0 && PREV_LINE_EXCLUDED_RE.test(prevLine);
    if (prevWasExcludedLabel && !EXACT_AMOUNT_LABEL_RE.test(line)) continue;

    const isIdLine = ID_LINE_RE.test(line);
    const isAccountLine = ACCOUNT_LINE_RE.test(line);
    const isExactLabel = EXACT_AMOUNT_LABEL_RE.test(line);
    const isStrongLabel = STRONG_PAYMENT_LABEL_RE.test(line);
    const prevWasStandaloneAmount = i > 0 && /^(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?\s*$/i.test(prevLine);
    const prevPrevLine = i > 1 ? lineEntries[i - 2].text : '';
    const prevIsPaymentLabel = !prevWasExcludedLabel && (
      (prevLine.length > 0 && PREV_LINE_PAYMENT_RE.test(prevLine))
      || (prevWasStandaloneAmount && prevPrevLine.length > 0 && PREV_LINE_PAYMENT_RE.test(prevPrevLine))
    );
    const isOtherTxnLine = OTHER_TXN_LINE_RE.test(line) && !isExactLabel;

    // Check currency-marked values first.
    const currencyMatches = extractCurrencyAmounts(line);
    // Check bare values only on safe lines (never on ID/account/contact/UPI-ID lines).
    const bareMatches = (isIdLine || isAccountLine || CONTACT_LINE_RE.test(line) || /@/.test(line))
      ? []
      : extractBareAmounts(line);

    const lineMatches = currencyMatches.length ? currencyMatches : bareMatches;
    if (!lineMatches.length) continue;

    // Detect if this line is cleanly standalone (just the amount and optional currency symbol/punctuation).
    const isStandalone = /^(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d{1,2})?\s*(?:₹|rs\.?|inr)?$/i.test(line.trim());

    // Visual prominence bonus from OCR bounding box height & vertical position.
    let prominenceBonus = 0;
    let positionBonus = 0;
    let isProminent = false;
    if (layoutStats && entry.bbox) {
      const h = Number(entry.bbox.y1) - Number(entry.bbox.y0);
      const ratio = layoutStats.medianHeight > 0 ? h / layoutStats.medianHeight : 1;
      if (ratio >= 1.8) {
        prominenceBonus = 65;
        isProminent = true;
      } else if (ratio >= 1.35) {
        prominenceBonus = 35;
        isProminent = true;
      } else if (ratio < 0.8) {
        prominenceBonus = -15;
      }
      const centerY = (Number(entry.bbox.y0) + Number(entry.bbox.y1)) / 2;
      const relY = centerY / layoutStats.imageHeight;
      if (relY <= 0.55) positionBonus = 15;
      else if (relY >= 0.85) positionBonus = -10;
    }

    // Check OCR word-level confidence and suspected ₹→2 misreads.
    const lineConf = entry.confidence;
    let confPenalty = 0;
    if (lineConf !== null && lineConf < 55) confPenalty = -45;
    else if (lineConf !== null && lineConf < 70) confPenalty = -20;

    // Check if there are multiple distinct numbers on the same line without an exact label.
    const sameLineCurrencyPenalty = isOtherTxnLine ? -50 : 0;

    for (const m of lineMatches) {
      let score = 0;
      let suspectedMisreadPrefix = null;

      if (m.hasCurrency) {
        score += 75;
        if (isExactLabel) score += 120;
        else if (isStrongLabel) score += 80;
        else if (prevIsPaymentLabel) score += 60;
      } else {
        if (isExactLabel) score += 110;
        else if (isStrongLabel) score += 70;
        else if (prevIsPaymentLabel) score += 50;
        else score += 10;
      }

      if (isStandalone) score += 30;
      score += prominenceBonus + positionBonus + confPenalty + sameLineCurrencyPenalty;

      // Check OCR symbol confidence for a misread ₹ glyph (e.g. "210" where "2" has low confidence).
      if (!m.hasCurrency && entry.words.length) {
        const matchingWord = entry.words.find((w) => String((w && w.text) || '').replace(/[^\d.]/g, '') === m.raw.replace(/,/g, ''));
        if (matchingWord) {
          const misread = detectMisreadRupeePrefix(matchingWord);
          if (misread) {
            suspectedMisreadPrefix = misread;
            score -= 55;
          }
        }
      }

      candidates.push({
        value: m.value,
        raw: m.raw,
        hasCurrency: m.hasCurrency,
        isExactLabel,
        isStrongLabel,
        isStandalone,
        isProminent,
        lineIndex: i,
        line,
        score,
        confidence: lineConf,
        suspectedMisreadPrefix,
      });
    }
  }

  if (!candidates.length) {
    return { amount: null, ambiguous: false, candidates: [], confidence: 'none', reason: 'The amount was not clear in this screenshot.' };
  }

  // Consistency check: if a bare candidate looks like "2" + X (or "7" + X) where X appears with an explicit currency symbol
  // in the same screenshot (e.g. "210" on a header line + "₹10" on a detail line), heavily penalize the prefixed bare artifact.
  const currencyValues = new Set(candidates.filter((c) => c.hasCurrency).map((c) => c.value));
  for (const c of candidates) {
    if (!c.hasCurrency && /^[27]\d+(?:\.\d{1,2})?$/.test(c.raw.replace(/,/g, ''))) {
      const stripped = parseCurrencyNumber(c.raw.replace(/,/g, '').slice(1));
      if (stripped !== null && currencyValues.has(stripped)) {
        c.score -= 100;
        c.suspectedMisreadPrefix = c.suspectedMisreadPrefix || { original: c.value, altValue: stripped };
      }
    }
  }

  // Aggregate by distinct monetary value: keep the highest-scoring occurrence and grant a small
  // consistency bonus if the same value appears cleanly on multiple lines (e.g. hero + details row).
  const byValue = new Map();
  for (const c of candidates) {
    const existing = byValue.get(c.value);
    if (!existing) {
      byValue.set(c.value, { best: c, count: 1, hasCurrency: c.hasCurrency });
    } else {
      existing.count += 1;
      existing.hasCurrency = existing.hasCurrency || c.hasCurrency;
      if (c.score > existing.best.score) existing.best = c;
    }
  }

  const ranked = Array.from(byValue.values())
    .map((entry) => ({
      value: entry.best.value,
      score: entry.best.score + Math.min(entry.count - 1, 2) * 20,
      hasCurrency: entry.hasCurrency,
      count: entry.count,
      confidence: entry.best.confidence,
      suspectedMisreadPrefix: entry.best.suspectedMisreadPrefix,
      isProminent: entry.best.isProminent,
      isExactLabel: entry.best.isExactLabel,
      line: entry.best.line,
    }))
    .sort((a, b) => b.score - a.score || (b.hasCurrency ? 1 : 0) - (a.hasCurrency ? 1 : 0));

  const top = ranked[0];
  const runnerUp = ranked[1] || null;

  // Ambiguity & low-confidence guards: never guess blindly.
  if (top.suspectedMisreadPrefix && !top.hasCurrency) {
    return {
      amount: top.suspectedMisreadPrefix.altValue,
      ambiguous: true,
      candidates: [top.suspectedMisreadPrefix.altValue, top.value],
      confidence: 'low',
      reason: `Please confirm the payment amount (detected ₹${top.value} or ₹${top.suspectedMisreadPrefix.altValue}).`,
    };
  }

  if (top.confidence !== null && top.confidence < 55) {
    return {
      amount: top.value,
      ambiguous: true,
      candidates: ranked.slice(0, 3).map((r) => r.value),
      confidence: 'low',
      reason: `The screenshot looks blurry. Please confirm the amount (detected ₹${top.value}).`,
    };
  }

  if (runnerUp && (top.score - runnerUp.score) < 25) {
    return {
      amount: top.value,
      ambiguous: true,
      candidates: ranked.slice(0, 3).map((r) => r.value),
      confidence: 'low',
      reason: `Multiple amounts found (₹${top.value}, ₹${runnerUp.value}). Please confirm the paid amount before saving.`,
    };
  }

  return {
    amount: top.value,
    ambiguous: false,
    candidates: ranked.slice(0, 3).map((r) => r.value),
    confidence: top.score >= 100 ? 'high' : 'medium',
    reason: '',
  };
}

function parseUpiAmount(text, opts = {}) {
  const analysis = analyzeUpiAmount(text, opts);
  if (analysis.ambiguous && !opts.allowAmbiguous) return null;
  return analysis.amount;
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
  const amountAnalysis = analyzeUpiAmount(cleanText, { ocrLayout: opts.ocrLayout || null });
  const amount = amountAnalysis.amount;
  const direction = detectDirection(cleanText);
  const merchant = parseUpiMerchant(cleanText);
  const date = parseUpiDate(cleanText, opts.fallbackDate || null);
  const time = parseUpiTime(cleanText);
  const reference = parseUpiReference(cleanText);
  const app = detectUpiApp(cleanText);
  const category = guessUpiCategory(cleanText);

  // Auto-record only when the screen clearly shows an outgoing payment with an unambiguous amount.
  const canAutoRecord = Boolean(amount && amount > 0 && !amountAnalysis.ambiguous && direction === 'outgoing');
  let reason = '';
  if (!cleanText) reason = 'No text was found in the image.';
  else if (direction === 'incoming') reason = 'This looks like money received, not money paid. Add it as income if needed.';
  else if (amountAnalysis.ambiguous) reason = amountAnalysis.reason || 'Multiple or unclear amounts detected. Please confirm the amount before saving.';
  else if (!amount) reason = amountAnalysis.reason || 'The amount was not clear in this screenshot.';
  else if (direction === 'unknown') reason = 'This image does not clearly show a payment. It was not recorded.';

  return {
    amount,
    ambiguous: amountAnalysis.ambiguous,
    amountCandidates: amountAnalysis.candidates,
    amountConfidence: amountAnalysis.confidence,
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

// Compare original OCR pass vs preprocessed OCR pass so disagreements are never guessed silently.
function reconcileOcrResults(primary, secondary) {
  if (!primary && !secondary) return null;
  if (!secondary) return primary;
  if (!primary) return secondary;

  const pAmt = primary.amount;
  const sAmt = secondary.amount;
  const pClear = Boolean(pAmt && pAmt > 0 && !primary.ambiguous);
  const sClear = Boolean(sAmt && sAmt > 0 && !secondary.ambiguous);

  // Both passes agree on the same clear amount -> high confidence.
  if (pClear && sClear && pAmt === sAmt) {
    return {
      ...primary,
      amountConfidence: 'high',
      ambiguous: false,
      canAutoRecord: primary.direction === 'outgoing',
      reason: primary.reason,
    };
  }

  // Both passes returned different clear amounts -> NEVER silently pick one; ask user to confirm.
  if (pClear && sClear && pAmt !== sAmt) {
    const candidates = Array.from(new Set([pAmt, sAmt]));
    return {
      ...primary,
      amount: pAmt,
      ambiguous: true,
      amountCandidates: candidates,
      amountConfidence: 'low',
      canAutoRecord: false,
      reason: `Conflicting amounts detected (₹${pAmt} vs ₹${sAmt}). Please confirm the paid amount before saving.`,
    };
  }

  // One pass found a clear amount while the other found none.
  if (sClear && !pAmt) return secondary;
  if (pClear && !sAmt) return primary;

  // One pass was ambiguous and the other returned a clear amount:
  // If they agree on the value, accept it; if they disagree, keep it ambiguous for confirmation.
  if (sClear && primary.ambiguous) {
    const pCands = Array.isArray(primary.amountCandidates) ? primary.amountCandidates : [];
    if (pCands.length && pCands[0] === sAmt) {
      return { ...secondary, amountConfidence: 'medium' };
    }
    const candidates = Array.from(new Set([sAmt, ...pCands])).slice(0, 3);
    return {
      ...primary,
      amount: sAmt,
      ambiguous: true,
      amountCandidates: candidates,
      amountConfidence: 'low',
      canAutoRecord: false,
      reason: `Please confirm the payment amount (detected ${candidates.map((v) => `₹${v}`).join(' or ')}).`,
    };
  }

  return pAmt ? primary : secondary;
}

module.exports = { parseUpiScreenshot, parseUpiAmount, analyzeUpiAmount, reconcileOcrResults, parseUpiDate, parseUpiTime, parseUpiMerchant, detectDirection, parseUpiReference, detectUpiApp, guessUpiCategory };
