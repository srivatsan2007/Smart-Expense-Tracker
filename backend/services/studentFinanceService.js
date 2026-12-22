'use strict';

const crypto = require('crypto');

const SETTINGS_COL = 'studentFinanceSettings';
const ALLOWANCE_COL = 'studentAllowances';
const FEE_COL = 'studentFees';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const DEFAULT_STUDENT_CATEGORIES = [
  { id: 'college-fees', name: 'College fees', group: 'education', enabled: true },
  { id: 'semester-fees', name: 'Semester fees', group: 'education', enabled: true },
  { id: 'books-stationery', name: 'Books and stationery', group: 'education', enabled: true },
  { id: 'hostel', name: 'Hostel', group: 'living', enabled: true },
  { id: 'mess', name: 'Mess', group: 'food', enabled: true },
  { id: 'bus', name: 'Bus', group: 'transport', enabled: true },
  { id: 'train', name: 'Train', group: 'transport', enabled: true },
  { id: 'auto', name: 'Auto', group: 'transport', enabled: true },
  { id: 'snacks', name: 'Snacks', group: 'food', enabled: true },
  { id: 'canteen', name: 'Canteen', group: 'food', enabled: true },
  { id: 'projects', name: 'Projects', group: 'education', enabled: true },
  { id: 'lab-materials', name: 'Lab materials', group: 'education', enabled: true },
  { id: 'courses-certifications', name: 'Courses and certifications', group: 'education', enabled: true },
  { id: 'exam-fees', name: 'Exam fees', group: 'education', enabled: true },
  { id: 'college-events', name: 'College events', group: 'campus', enabled: true },
  { id: 'software-subscriptions', name: 'Software subscriptions', group: 'education', enabled: true },
];

const DEFAULT_SETTINGS = () => ({
  enabled: false,
  categories: DEFAULT_STUDENT_CATEGORIES.map((c) => ({ ...c })),
  budgets: {
    weeklyLimit: 0,
    monthlyLimit: 0,
    semesterLimit: 0,
    categoryLimits: [],
  },
  semester: {
    name: '',
    startDate: '',
    endDate: '',
  },
  updatedAt: null,
});

function dateKey(val) {
  if (!val) return '';
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) return val.trim().slice(0, 10);
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

async function getStudentSettings(db, userId) {
  const snap = await db.collection(SETTINGS_COL).doc(userId).get();
  if (!snap.exists) return { user: userId, ...DEFAULT_SETTINGS() };
  const d = snap.data() || {};
  return {
    user: userId,
    enabled: Boolean(d.enabled),
    categories: Array.isArray(d.categories) && d.categories.length ? d.categories : DEFAULT_STUDENT_CATEGORIES.map((c) => ({ ...c })),
    budgets: {
      weeklyLimit: Math.max(0, round2(d.budgets?.weeklyLimit || 0)),
      monthlyLimit: Math.max(0, round2(d.budgets?.monthlyLimit || 0)),
      semesterLimit: Math.max(0, round2(d.budgets?.semesterLimit || 0)),
      categoryLimits: Array.isArray(d.budgets?.categoryLimits) ? d.budgets.categoryLimits : [],
    },
    semester: {
      name: String(d.semester?.name || '').slice(0, 60),
      startDate: dateKey(d.semester?.startDate),
      endDate: dateKey(d.semester?.endDate),
    },
    updatedAt: d.updatedAt || null,
  };
}

async function updateStudentSettings(db, userId, patch = {}) {
  const current = await getStudentSettings(db, userId);
  const next = {
    user: userId,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    categories: Array.isArray(patch.categories)
      ? patch.categories.slice(0, 60).map((c) => ({
          id: String(c.id || c.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || `cat-${crypto.randomBytes(3).toString('hex')}`,
          name: String(c.name || '').trim().slice(0, 60),
          group: String(c.group || 'other').trim().slice(0, 30),
          enabled: c.enabled !== false,
        })).filter((c) => c.name.length > 0)
      : current.categories,
    budgets: patch.budgets ? {
      weeklyLimit: Math.max(0, round2(patch.budgets.weeklyLimit ?? current.budgets.weeklyLimit)),
      monthlyLimit: Math.max(0, round2(patch.budgets.monthlyLimit ?? current.budgets.monthlyLimit)),
      semesterLimit: Math.max(0, round2(patch.budgets.semesterLimit ?? current.budgets.semesterLimit)),
      categoryLimits: Array.isArray(patch.budgets.categoryLimits)
        ? patch.budgets.categoryLimits.slice(0, 40).map((cl) => ({
            category: String(cl.category || '').trim().slice(0, 60),
            limit: Math.max(0, round2(cl.limit || 0)),
          })).filter((cl) => cl.category)
        : current.budgets.categoryLimits,
    } : current.budgets,
    semester: patch.semester ? {
      name: String(patch.semester.name ?? current.semester.name).trim().slice(0, 60),
      startDate: dateKey(patch.semester.startDate ?? current.semester.startDate),
      endDate: dateKey(patch.semester.endDate ?? current.semester.endDate),
    } : current.semester,
    updatedAt: new Date().toISOString(),
  };
  await db.collection(SETTINGS_COL).doc(userId).set(next);
  return next;
}

async function addPocketMoneyEntry(db, userId, input = {}) {
  const amount = round2(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    const err = new Error('Allowance amount must be a positive number.');
    err.status = 400;
    throw err;
  }
  const type = ['weekly', 'monthly', 'extra'].includes(input.type) ? input.type : 'extra';
  const entryDate = dateKey(input.date) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const note = String(input.note || '').trim().slice(0, 200);
  const sourceKey = input.sourceKey
    ? `${userId}_${crypto.createHash('sha256').update(String(input.sourceKey)).digest('hex').slice(0, 24)}`
    : null;

  // Avoid double-recording the exact same allowance
  if (sourceKey) {
    const existing = await db.collection(ALLOWANCE_COL).doc(sourceKey).get();
    if (existing.exists && existing.data().user === userId) {
      return { duplicate: true, entry: { _id: existing.id, ...existing.data() } };
    }
  }

  const data = {
    user: userId,
    type,
    amount,
    date: entryDate,
    note,
    createdAt: new Date().toISOString(),
  };
  if (sourceKey) {
    await db.collection(ALLOWANCE_COL).doc(sourceKey).set(data);
    return { duplicate: false, entry: { _id: sourceKey, ...data } };
  }
  const ref = await db.collection(ALLOWANCE_COL).add(data);
  return { duplicate: false, entry: { _id: ref.id, ...data } };
}

async function getPocketMoneySummary(db, userId, expenses = [], now = new Date()) {
  const snap = await db.collection(ALLOWANCE_COL).where('user', '==', userId).get();
  const entries = snap.docs.map((d) => ({ _id: d.id, ...d.data() })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const totalAllowance = round2(entries.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
  const monthPrefix = todayStr.slice(0, 7);

  const monthExpenses = expenses.filter((e) => !e.archived && !e.isTransfer && dateKey(e.date).startsWith(monthPrefix));
  const totalSpent = round2(monthExpenses.reduce((s, e) => s + Math.max(0, Number(e.amount) || 0), 0));
  const monthAllowance = round2(entries.filter((e) => String(e.date || '').startsWith(monthPrefix)).reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const remainingAllowance = round2(monthAllowance - totalSpent);

  return {
    totalAllowance,
    monthAllowance,
    monthSpent: totalSpent,
    remainingAllowance,
    entries,
  };
}

async function listCollegeFees(db, userId) {
  const snap = await db.collection(FEE_COL).where('user', '==', userId).get();
  return snap.docs.map((d) => ({ _id: d.id, ...d.data() })).sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
}

async function createCollegeFee(db, userId, input = {}) {
  const name = String(input.name || '').trim().slice(0, 100);
  const amount = round2(input.amount);
  const dueDate = dateKey(input.dueDate);
  if (!name || !Number.isFinite(amount) || amount <= 0 || !dueDate) {
    const err = new Error('Fee name, positive amount, and valid due date are required.');
    err.status = 400;
    throw err;
  }
  const data = {
    user: userId,
    name,
    amount,
    dueDate,
    status: ['pending', 'partial', 'paid'].includes(input.status) ? input.status : 'pending',
    installments: Array.isArray(input.installments) ? input.installments.slice(0, 12) : [],
    reminderEnabled: input.reminderEnabled !== false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const ref = await db.collection(FEE_COL).add(data);
  return { _id: ref.id, ...data };
}

async function updateCollegeFee(db, userId, id, patch = {}) {
  const ref = db.collection(FEE_COL).doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().user !== userId) return null;
  const cur = snap.data();
  const next = {
    ...cur,
    ...(patch.name !== undefined ? { name: String(patch.name).trim().slice(0, 100) } : {}),
    ...(patch.amount !== undefined ? { amount: Math.max(0, round2(patch.amount)) } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: dateKey(patch.dueDate) } : {}),
    ...(patch.status !== undefined && ['pending', 'partial', 'paid'].includes(patch.status) ? { status: patch.status } : {}),
    ...(patch.reminderEnabled !== undefined ? { reminderEnabled: Boolean(patch.reminderEnabled) } : {}),
    ...(Array.isArray(patch.installments) ? { installments: patch.installments.slice(0, 12) } : {}),
    updatedAt: new Date().toISOString(),
  };
  await ref.set(next);
  return { _id: ref.id, ...next };
}

async function deleteCollegeFee(db, userId, id) {
  const ref = db.collection(FEE_COL).doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().user !== userId) return false;
  await ref.delete();
  return true;
}

function buildSemesterReport({ expenses = [], semester = {}, semesterLimit = 0 }) {
  const start = dateKey(semester.startDate);
  const end = dateKey(semester.endDate);

  const filtered = expenses.filter((e) => {
    if (!e || e.isTransfer || Number(e.amount) <= 0) return false;
    const dk = dateKey(e.date);
    if (!dk) return false;
    if (start && dk < start) return false;
    if (end && dk > end) return false;
    return true;
  });

  const totalSpent = round2(filtered.reduce((s, e) => s + Number(e.amount || 0), 0));
  const byMonth = {};
  const byCategory = {};
  let transportExpenses = 0;
  let foodExpenses = 0;
  let educationExpenses = 0;

  for (const e of filtered) {
    const dk = dateKey(e.date);
    const mKey = dk.slice(0, 7);
    byMonth[mKey] = round2((byMonth[mKey] || 0) + Number(e.amount || 0));

    const cat = String(e.category || 'Others');
    byCategory[cat] = round2((byCategory[cat] || 0) + Number(e.amount || 0));

    const label = `${e.category || ''} ${e.subcategory || ''} ${e.description || ''}`.toLowerCase();
    if (/\b(bus|train|auto|travel|metro|petrol|transport)\b/.test(label)) {
      transportExpenses = round2(transportExpenses + Number(e.amount));
    } else if (/\b(food|mess|canteen|snack|snacks|tea|coffee|grocery|groceries)\b/.test(label)) {
      foodExpenses = round2(foodExpenses + Number(e.amount));
    } else if (/\b(education|college\s*fee|semester|tuition|fee|fees|book|books|stationery|lab|project|course|exam)\b/.test(label)) {
      educationExpenses = round2(educationExpenses + Number(e.amount));
    }
  }

  const limit = Math.max(0, round2(semesterLimit || 0));
  return {
    semesterName: semester.name || '',
    startDate: start || null,
    endDate: end || null,
    totalSemesterExpenses: totalSpent,
    semesterBudget: limit,
    remainingBudget: limit > 0 ? round2(limit - totalSpent) : null,
    transportExpenses,
    foodExpenses,
    educationExpenses,
    monthlyBreakdown: byMonth,
    categoryBreakdown: byCategory,
    transactionCount: filtered.length,
  };
}

module.exports = {
  SETTINGS_COL,
  ALLOWANCE_COL,
  FEE_COL,
  DEFAULT_STUDENT_CATEGORIES,
  getStudentSettings,
  updateStudentSettings,
  addPocketMoneyEntry,
  getPocketMoneySummary,
  listCollegeFees,
  createCollegeFee,
  updateCollegeFee,
  deleteCollegeFee,
  buildSemesterReport,
};
