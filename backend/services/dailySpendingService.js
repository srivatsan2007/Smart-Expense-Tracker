'use strict';

const { MONTH_NAMES } = require('./monthUtils');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function istDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year').value);
  const month = Number(parts.find((p) => p.type === 'month').value); // 1..12
  const day = Number(parts.find((p) => p.type === 'day').value); // 1..31
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${year}-${pad(month)}-${pad(day)}`;
  const monthKey = `${year}-${pad(month)}`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysRemaining = Math.max(0, daysInMonth - day + 1); // includes today
  return { year, month, day, dateStr, monthKey, daysInMonth, daysRemaining, monthName: MONTH_NAMES[month - 1] };
}

function dateKeyOf(val) {
  if (!val) return '';
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
    return val.trim().slice(0, 10);
  }
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

function isEligibleExpense(exp) {
  if (!exp) return false;
  if (exp.archived) return false;
  if (exp.isTransfer === true || String(exp.category || '').toLowerCase() === 'transfer') return false;
  if (exp.isSharedSettlement === true) return false; // avoid double-counting shared wallet settlements
  const amt = Number(exp.amount);
  return Number.isFinite(amt) && amt > 0;
}

/**
 * Pure calculation for daily spending limit.
 * Today IS included in daysRemaining (so on Dec 22 of a 31-day month, daysRemaining = 10; on Dec 31, daysRemaining = 1).
 */
function calculateDailySpendingLimit({
  monthlyBudget = 0,
  expenses = [],
  upcomingBills = [],
  now = new Date(),
  overrideDaysRemaining = null,
}) {
  const ist = istDateParts(now);
  const budget = Math.max(0, round2(monthlyBudget));

  const monthExpenses = (Array.isArray(expenses) ? expenses : []).filter((e) => {
    if (!isEligibleExpense(e)) return false;
    const dk = dateKeyOf(e.date);
    return dk.startsWith(ist.monthKey);
  });

  const amountSpent = round2(monthExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0));
  const spentToday = round2(
    monthExpenses
      .filter((e) => dateKeyOf(e.date) === ist.dateStr)
      .reduce((sum, e) => sum + Number(e.amount || 0), 0)
  );

  // Include unpaid upcoming bills due within this month only if not already counted as an expense
  const expenseBillIds = new Set(monthExpenses.map((e) => e.billId).filter(Boolean));
  const pendingBills = (Array.isArray(upcomingBills) ? upcomingBills : []).filter((b) => {
    if (!b || b.paid === true || b.status === 'paid' || b.status === 'completed') return false;
    if (expenseBillIds.has(b._id || b.id)) return false;
    const dk = dateKeyOf(b.dueDate);
    return dk >= ist.dateStr && dk.startsWith(ist.monthKey);
  });
  const upcomingBillsTotal = round2(pendingBills.reduce((sum, b) => sum + (Number(b.amount) || 0), 0));

  const totalCommitted = round2(amountSpent + upcomingBillsTotal);
  const remainingBudget = round2(budget - totalCommitted);
  const daysRemaining = overrideDaysRemaining !== null
    ? Math.max(0, Math.floor(Number(overrideDaysRemaining) || 0))
    : ist.daysRemaining;

  const isOverspent = budget > 0 && remainingBudget < 0;
  const overspentAmount = isOverspent ? round2(Math.abs(remainingBudget)) : 0;
  const dailySpendingLimit = (remainingBudget > 0 && daysRemaining > 0)
    ? round2(remainingBudget / daysRemaining)
    : 0;

  const utilizationPercent = budget > 0
    ? round2((totalCommitted / budget) * 100)
    : 0;

  // Projected end-of-month spending based on elapsed days in the month (estimate)
  const elapsedDays = Math.max(1, ist.day);
  const dailyAverage = round2(amountSpent / elapsedDays);
  const projectedMonthSpend = round2(dailyAverage * ist.daysInMonth + upcomingBillsTotal);
  const projectedToExceed = budget > 0 && projectedMonthSpend > budget;

  const alerts = [];
  if (budget > 0) {
    if (utilizationPercent >= 100) {
      alerts.push({ type: 'budget_100', severity: 'danger', message: `You have reached ${utilizationPercent}% of your monthly budget.` });
    } else if (utilizationPercent >= 80) {
      alerts.push({ type: 'budget_80', severity: 'warning', message: `You have used ${utilizationPercent}% of your monthly budget.` });
    } else if (utilizationPercent >= 50) {
      alerts.push({ type: 'budget_50', severity: 'info', message: `You have used ${utilizationPercent}% of your monthly budget.` });
    }
    if (dailySpendingLimit > 0 && spentToday > dailySpendingLimit) {
      alerts.push({
        type: 'daily_exceeded',
        severity: 'warning',
        message: `Today's spending (₹${spentToday}) exceeds your daily limit (₹${dailySpendingLimit}).`,
      });
    }
    if (projectedToExceed && utilizationPercent < 100) {
      alerts.push({
        type: 'projected_exceed',
        severity: 'warning',
        message: `At your current spending rate, estimated month-end spending is ₹${projectedMonthSpend}, which may exceed your ₹${budget} budget.`,
      });
    }
  }

  return {
    date: ist.dateStr,
    month: ist.monthName,
    year: ist.year,
    timezone: 'Asia/Kolkata',
    includesToday: true,
    monthlyBudget: budget,
    amountSpent,
    upcomingBillsTotal,
    remainingBudget,
    spentToday,
    daysInMonth: ist.daysInMonth,
    daysRemaining,
    dailySpendingLimit,
    utilizationPercent,
    isOverspent,
    overspentAmount,
    projectedMonthSpend,
    projectedToExceed,
    alerts,
  };
}

async function getDailySpendingLimitForUser(db, userId, now = new Date()) {
  const ist = istDateParts(now);
  const [budgetSnap, expSnap, billSnap] = await Promise.all([
    db.collection('budgets')
      .where('user', '==', userId)
      .where('month', '==', ist.monthName)
      .where('year', '==', String(ist.year))
      .limit(1)
      .get(),
    db.collection('expenses').where('user', '==', userId).get(),
    db.collection('bills').where('user', '==', userId).get(),
  ]);

  const budgetDoc = budgetSnap.empty ? null : budgetSnap.docs[0].data();
  const monthlyBudget = budgetDoc ? Number(budgetDoc.monthlyLimit || 0) : 0;
  const expenses = expSnap.docs.map((d) => ({ _id: d.id, ...d.data() }));
  const bills = billSnap.docs.map((d) => ({ _id: d.id, ...d.data() }));

  return calculateDailySpendingLimit({
    monthlyBudget,
    expenses,
    upcomingBills: bills,
    now,
  });
}

module.exports = {
  istDateParts,
  calculateDailySpendingLimit,
  getDailySpendingLimitForUser,
};
