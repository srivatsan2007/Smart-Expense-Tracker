'use strict';

const crypto = require('crypto');

const COL = 'merchantMemory';
const PREFS_COL = 'merchantMemoryPrefs';

function normalizeMerchantKey(raw) {
  if (!raw) return '';
  return String(raw)
    .toLowerCase()
    .replace(/^(paid\s+to|sent\s+to|transferred\s+to|money\s+sent\s+to)\s+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function normalizeUpiId(raw) {
  if (!raw) return '';
  const cleaned = String(raw).trim().toLowerCase();
  return /^[a-z0-9._-]+@[a-z0-9.-]+$/.test(cleaned) ? cleaned : '';
}

function docIdFor(userId, normalizedName) {
  const hash = crypto.createHash('sha256').update(`${userId}:${normalizedName}`).digest('hex').slice(0, 28);
  return `${String(userId).replace(/[^A-Za-z0-9_-]/g, '_')}_${hash}`;
}

function assocKey(category, subcategory) {
  return `${String(category || '').trim().toLowerCase()}||${String(subcategory || '').trim().toLowerCase()}`;
}

const KEYWORD_RULES = [
  { pattern: /\bbus\s*(ticket|pass|fare)?\b/i, category: 'Travel', subcategory: 'Bus', keyword: 'bus' },
  { pattern: /\b(train|metro|rail|irctc|local)\s*(ticket|pass|fare)?\b/i, category: 'Travel', subcategory: 'Train', keyword: 'train' },
  { pattern: /\bauto\s*(rickshaw|fare|ride)?\b/i, category: 'Travel', subcategory: 'Auto', keyword: 'auto' },
  { pattern: /\b(snack|snacks|samosa|tea|coffee|chai|biscuit|bakery)\b/i, category: 'Snacks', subcategory: '', keyword: 'snacks' },
  { pattern: /\b(grocery|groceries|vegetables|fruits|supermarket|mart)\b/i, category: 'Grocery', subcategory: '', keyword: 'grocery' },
  { pattern: /\b(book|stationery|notebook|pen|tuition|course|exam\s*fee|semester\s*fee|college\s*fee)\b/i, category: 'Education', subcategory: '', keyword: 'education' },
  { pattern: /\b(medicine|pharmacy|medical|tablet|clinic|doctor|hospital)\b/i, category: 'Medical', subcategory: '', keyword: 'medical' },
  { pattern: /\b(petrol|diesel|fuel)\b/i, category: 'Petrol', subcategory: '', keyword: 'fuel' },
  { pattern: /\b(milk|dairy|curd)\b/i, category: 'Milk', subcategory: '', keyword: 'milk' },
  { pattern: /\b(electricity|eb\s*bill|power\s*bill)\b/i, category: 'Electricity', subcategory: '', keyword: 'electricity' },
  { pattern: /\b(recharge|broadband|wifi|internet)\b/i, category: 'Internet', subcategory: '', keyword: 'internet' },
  { pattern: /\b(saloon|salon|haircut|barber|parlour|parlor|grooming)\b/i, category: 'Saloon', subcategory: '', keyword: 'saloon' },
];

function detectKeywordHint(text) {
  const s = String(text || '');
  if (!s.trim()) return null;
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(s)) {
      return { category: rule.category, subcategory: rule.subcategory, keyword: rule.keyword };
    }
  }
  return null;
}

function extractDisplayName(raw) {
  return String(raw || '')
    .replace(/^(paid\s+to|sent\s+to|transferred\s+to|money\s+sent\s+to)\s+/i, '')
    .trim()
    .slice(0, 80);
}

async function getAutoSuggestEnabled(db, userId) {
  const snap = await db.collection(PREFS_COL).doc(userId).get();
  if (!snap.exists) return true;
  const d = snap.data() || {};
  return d.autoSuggestEnabled !== false;
}

async function setAutoSuggestEnabled(db, userId, enabled) {
  const val = Boolean(enabled);
  await db.collection(PREFS_COL).doc(userId).set({
    user: userId,
    autoSuggestEnabled: val,
    updatedAt: new Date().toISOString(),
  });
  return { autoSuggestEnabled: val };
}

/**
 * Learns a confirmed merchant -> category/subcategory mapping.
 * Keeps multiple valid associations for the same merchant (e.g. Travel->Train and Travel->Bus).
 */
async function learnMerchantCategory(db, userId, payload = {}) {
  const rawMerchant = payload.merchant || payload.description || '';
  const normalizedName = normalizeMerchantKey(rawMerchant);
  const category = String(payload.category || '').trim().slice(0, 60);
  const subcategory = String(payload.subcategory || '').trim().slice(0, 60);
  if (!userId || !normalizedName || !category) return null;

  const displayName = extractDisplayName(rawMerchant) || normalizedName;
  const upiId = normalizeUpiId(payload.upiId);
  const txDate = String(payload.date || '').slice(0, 10) || null;
  const now = new Date().toISOString();
  const ref = db.collection(COL).doc(docIdFor(userId, normalizedName));

  const updateFn = (existing) => {
    const base = existing || {
      user: userId,
      normalizedName,
      displayName,
      upiIds: [],
      associations: [],
      preferredCategory: null,
      preferredSubcategory: null,
      lastConfirmedCategory: null,
      lastConfirmedSubcategory: null,
      lastTransactionDate: null,
      keywords: [],
      createdAt: now,
    };

    const associations = Array.isArray(base.associations) ? [...base.associations] : [];
    const targetKey = assocKey(category, subcategory);
    const idx = associations.findIndex((a) => assocKey(a.category, a.subcategory) === targetKey);
    if (idx >= 0) {
      associations[idx] = {
        ...associations[idx],
        count: (Number(associations[idx].count) || 0) + 1,
        lastConfirmedAt: now,
      };
    } else {
      associations.push({
        category,
        subcategory,
        count: 1,
        lastConfirmedAt: now,
      });
    }

    const upiIds = Array.isArray(base.upiIds) ? [...base.upiIds] : [];
    if (upiId && !upiIds.includes(upiId)) upiIds.push(upiId);

    const keywords = Array.isArray(base.keywords) ? [...base.keywords] : [];
    const kwHint = detectKeywordHint(payload.receiptText || payload.description || '');
    if (kwHint && kwHint.keyword && !keywords.includes(kwHint.keyword)) {
      keywords.push(kwHint.keyword);
    }

    return {
      ...base,
      displayName: base.displayName || displayName,
      upiIds: upiIds.slice(0, 10),
      associations,
      keywords: keywords.slice(0, 20),
      lastConfirmedCategory: category,
      lastConfirmedSubcategory: subcategory,
      lastTransactionDate: txDate && (!base.lastTransactionDate || txDate >= base.lastTransactionDate)
        ? txDate
        : base.lastTransactionDate,
      updatedAt: now,
    };
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      const next = updateFn(snap.exists ? snap.data() : null);
      t.set(ref, next);
      return { _id: ref.id, ...next };
    });
  }

  const snap = await ref.get();
  const next = updateFn(snap.exists ? snap.data() : null);
  await ref.set(next);
  return { _id: ref.id, ...next };
}

/**
 * Adjusts merchant memory counts when a confirmed expense is deleted or edited,
 * avoiding double-counting.
 */
async function unlearnMerchantCategory(db, userId, payload = {}) {
  const normalizedName = normalizeMerchantKey(payload.merchant || payload.description || '');
  const category = String(payload.category || '').trim();
  const subcategory = String(payload.subcategory || '').trim();
  if (!userId || !normalizedName || !category) return null;

  const ref = db.collection(COL).doc(docIdFor(userId, normalizedName));
  const snap = await ref.get();
  if (!snap.exists || snap.data().user !== userId) return null;

  const data = snap.data();
  const targetKey = assocKey(category, subcategory);
  const nextAssociations = (Array.isArray(data.associations) ? data.associations : [])
    .map((a) => (assocKey(a.category, a.subcategory) === targetKey
      ? { ...a, count: Math.max(0, (Number(a.count) || 0) - 1) }
      : a))
    .filter((a) => a.count > 0);

  const next = {
    ...data,
    associations: nextAssociations,
    updatedAt: new Date().toISOString(),
  };
  await ref.set(next);
  return { _id: ref.id, ...next };
}

/**
 * Suggests category & possible subcategories for a merchant/receipt.
 * NEVER uses amount to guess category.
 * Returns { enabled, suggestedCategory, suggestedSubcategory, subcategories, categories, source, confidence, needsSubcategoryConfirmation }.
 */
async function suggestMerchantCategory(db, userId, input = {}) {
  const enabled = await getAutoSuggestEnabled(db, userId);
  if (!enabled) {
    return { enabled: false, suggestedCategory: null, suggestedSubcategory: '', subcategories: [], categories: [], source: 'disabled' };
  }

  const receiptText = String(input.receiptText || '');
  const kwHint = detectKeywordHint(receiptText);
  const normalizedName = normalizeMerchantKey(input.merchant || input.description || '');
  const upiId = normalizeUpiId(input.upiId);

  // Lookup memory by normalized merchant name, then fallback to UPI ID match for this user
  let memory = null;
  if (normalizedName) {
    const snap = await db.collection(COL).doc(docIdFor(userId, normalizedName)).get();
    if (snap.exists && snap.data().user === userId) {
      memory = { _id: snap.id, ...snap.data() };
    }
  }
  if (!memory && upiId) {
    const allSnap = await db.collection(COL).where('user', '==', userId).get();
    const hit = allSnap.docs.find((d) => Array.isArray(d.data().upiIds) && d.data().upiIds.includes(upiId));
    if (hit) memory = { _id: hit.id, ...hit.data() };
  }

  // Build ranked category and subcategory list from memory (never hardcode merchant rules)
  const assoc = memory && Array.isArray(memory.associations) ? memory.associations : [];
  const catTotals = new Map();
  for (const a of assoc) {
    const cur = catTotals.get(a.category) || { category: a.category, count: 0, subcategories: [] };
    cur.count += Number(a.count) || 0;
    if (a.subcategory) {
      cur.subcategories.push({ name: a.subcategory, count: Number(a.count) || 0, lastConfirmedAt: a.lastConfirmedAt || '' });
    }
    catTotals.set(a.category, cur);
  }
  const rankedCategories = Array.from(catTotals.values()).sort((a, b) => b.count - a.count);

  // 1. Explicit receipt keyword takes priority (e.g. "Bus Ticket" -> Travel -> Bus)
  if (kwHint) {
    const matchingCat = catTotals.get(kwHint.category);
    const subOptions = matchingCat
      ? matchingCat.subcategories.sort((a, b) => b.count - a.count).map((s) => s.name)
      : (kwHint.subcategory ? [kwHint.subcategory] : []);
    if (kwHint.subcategory && !subOptions.includes(kwHint.subcategory)) {
      subOptions.unshift(kwHint.subcategory);
    }
    return {
      enabled: true,
      suggestedCategory: kwHint.category,
      suggestedSubcategory: kwHint.subcategory || '',
      subcategories: subOptions,
      categories: rankedCategories.map((c) => c.category),
      source: 'keyword',
      confidence: 'high',
      needsSubcategoryConfirmation: false,
      memoryId: memory ? memory._id : null,
    };
  }

  // 2. User-configured preferred category in Merchant Memory settings
  if (memory && memory.preferredCategory) {
    const catEntry = catTotals.get(memory.preferredCategory);
    const subOptions = catEntry ? catEntry.subcategories.sort((a, b) => b.count - a.count).map((s) => s.name) : [];
    return {
      enabled: true,
      suggestedCategory: memory.preferredCategory,
      suggestedSubcategory: memory.preferredSubcategory || '',
      subcategories: subOptions,
      categories: rankedCategories.map((c) => c.category),
      source: 'preference',
      confidence: 'high',
      needsSubcategoryConfirmation: !memory.preferredSubcategory && subOptions.length > 1,
      memoryId: memory._id,
    };
  }

  // 3. Learned merchant memory (multiple categories & subcategories supported)
  if (rankedCategories.length > 0) {
    const topCat = rankedCategories[0];
    const subOptions = topCat.subcategories
      .sort((a, b) => b.count - a.count || String(b.lastConfirmedAt).localeCompare(String(a.lastConfirmedAt)))
      .map((s) => s.name);

    // If a merchant has multiple subcategories (e.g. Bus & Train), ask the user to confirm!
    const multipleSubs = subOptions.length > 1;
    return {
      enabled: true,
      suggestedCategory: topCat.category,
      suggestedSubcategory: multipleSubs ? '' : (subOptions[0] || ''),
      subcategories: subOptions,
      categories: rankedCategories.map((c) => c.category),
      source: 'memory',
      confidence: multipleSubs ? 'medium' : 'high',
      needsSubcategoryConfirmation: multipleSubs,
      memoryId: memory._id,
    };
  }

  return {
    enabled: true,
    suggestedCategory: null,
    suggestedSubcategory: '',
    subcategories: [],
    categories: [],
    source: 'none',
    confidence: 'none',
    needsSubcategoryConfirmation: false,
    memoryId: memory ? memory._id : null,
  };
}

async function listMerchantMemories(db, userId, search = '') {
  const snap = await db.collection(COL).where('user', '==', userId).get();
  const q = String(search || '').trim().toLowerCase();
  const items = snap.docs
    .map((d) => ({ _id: d.id, ...d.data() }))
    .filter((m) => !q || m.normalizedName.includes(q) || String(m.displayName || '').toLowerCase().includes(q))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return items;
}

async function updateMerchantPreference(db, userId, id, { preferredCategory, preferredSubcategory }) {
  const ref = db.collection(COL).doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().user !== userId) return null;
  const next = {
    ...snap.data(),
    preferredCategory: preferredCategory ? String(preferredCategory).trim().slice(0, 60) : null,
    preferredSubcategory: preferredSubcategory ? String(preferredSubcategory).trim().slice(0, 60) : null,
    updatedAt: new Date().toISOString(),
  };
  await ref.set(next);
  return { _id: ref.id, ...next };
}

async function deleteMerchantMemory(db, userId, id) {
  const ref = db.collection(COL).doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().user !== userId) return false;
  await ref.delete();
  return true;
}

async function clearAllMerchantMemories(db, userId) {
  const snap = await db.collection(COL).where('user', '==', userId).get();
  let deleted = 0;
  for (const d of snap.docs) {
    await d.ref.delete();
    deleted += 1;
  }
  return deleted;
}

module.exports = {
  COL,
  PREFS_COL,
  normalizeMerchantKey,
  normalizeUpiId,
  detectKeywordHint,
  getAutoSuggestEnabled,
  setAutoSuggestEnabled,
  learnMerchantCategory,
  unlearnMerchantCategory,
  suggestMerchantCategory,
  listMerchantMemories,
  updateMerchantPreference,
  deleteMerchantMemory,
  clearAllMerchantMemories,
};
