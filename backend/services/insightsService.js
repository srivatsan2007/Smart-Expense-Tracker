'use strict';

// Rule-based spending insights. No external AI service and no private data leaves the server.
// Pure function so it is easy to unit test.

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const inr = (n) => `₹${round2(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const sum = (list, pick) => round2(list.reduce((s, x) => s + (Number(pick ? pick(x) : x) || 0), 0));

const CATEGORY_KEYWORDS = [
  ['Food', /food|restaurant|swiggy|zomato|hotel|cafe|tea|bakery|snack/i],
  ['Grocery', /grocery|grocer|mart|supermarket|blinkit|zepto|instamart|bigbasket|dmart|milk|vegetable|kirana/i],
  ['Travel', /uber|ola|rapido|petrol|fuel|diesel|metro|irctc|train|bus|flight|toll|parking/i],
  ['Health', /medical|pharmacy|apollo|medplus|hospital|clinic|doctor|health|diagnostic/i],
  ['Shopping', /amazon|flipkart|myntra|ajio|mall|croma|store|fashion|electronics/i],
  ['Entertainment', /movie|cinema|pvr|inox|bookmyshow|netflix|spotify|game|concert/i],
  ['EMI/Bill', /emi|bill|electricity|water|internet|broadband|recharge|dth|insurance|rent/i],
];

function guessCategory(text, fallback = 'Others') {
  const s = String(text || '');
  for (const [name, re] of CATEGORY_KEYWORDS) {
    if (re.test(s)) return name;
  }
  return fallback;
}

function nextMonthKey(now) {
  const d = new Date(now);
  const y = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
  const m = d.getMonth() === 11 ? 1 : d.getMonth() + 2;
  return `${y}-${String(m).padStart(2, '0')}`;
}

function inMonth(dateValue, year, month) {
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() === year && d.getMonth() === month;
}

/**
 * @param {object} input
 * @param {Array} input.expenses current-month expenses
 * @param {Array} input.salaries current-month salaries
 * @param {Array} input.bills all bills (status pending/paid)
 * @param {object|null} input.budget current-month budget doc
 * @param {Array} input.archives archive summaries (optional, newest first)
 * @param {object} [input.lastMonth] last month's archive with expenses list (optional)
 * @param {Date} [input.now]
 */
function buildInsights({ expenses = [], salaries = [], bills = [], budget = null, lastMonth = null, now = new Date() } = {}) {
  const insights = [];
  const ref = new Date(now);
  const year = ref.getFullYear();
  const month = ref.getMonth();
  const dayOfMonth = ref.getDate();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysLeft = Math.max(daysInMonth - dayOfMonth, 0);

  const current = expenses.filter((e) => inMonth(e.date, year, month));
  const spent = sum(current, (e) => e.amount);
  const income = sum(salaries, (s) => s.amount);

  // 1. Budget pace
  const limit = Number(budget?.monthlyLimit) || 0;
  if (limit > 0) {
    const expected = limit * (dayOfMonth / daysInMonth);
    const diff = round2(spent - expected);
    const remaining = round2(limit - spent);
    if (remaining < 0) {
      insights.push({
        id: 'budget-over',
        tone: 'warning',
        title: 'Budget crossed',
        message: `You spent ${inr(spent)} this month. That is ${inr(Math.abs(remaining))} over your ${inr(limit)} budget.`,
      });
    } else if (diff > limit * 0.05) {
      insights.push({
        id: 'budget-ahead',
        tone: 'warning',
        title: 'Spending faster than plan',
        message: `You spent ${inr(spent)} by day ${dayOfMonth}. Your budget pace is ${inr(expected)} so far. Slow down a little to stay on track.`,
      });
    } else if (diff < -limit * 0.05) {
      insights.push({
        id: 'budget-behind',
        tone: 'positive',
        title: 'Under budget pace',
        message: `You spent ${inr(spent)} by day ${dayOfMonth}. You are ${inr(Math.abs(diff))} under your budget pace. Good job.`,
      });
    }

    if (daysLeft > 0 && remaining > 0) {
      insights.push({
        id: 'safe-daily',
        tone: 'info',
        title: 'Safe daily spend',
        message: `You have ${inr(remaining)} left for ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Keep daily spend near ${inr(remaining / daysLeft)}.`,
      });
    } else if (daysLeft > 0 && remaining <= 0) {
      insights.push({
        id: 'safe-daily-zero',
        tone: 'warning',
        title: 'No budget left for the month',
        message: `Your budget is used up. There are ${daysLeft} day${daysLeft === 1 ? '' : 's'} left in this month.`,
      });
    }
  } else if (spent > 0) {
    insights.push({
      id: 'no-budget',
      tone: 'info',
      title: 'Set a monthly budget',
      message: `You spent ${inr(spent)} this month. Set a budget to get daily safe-spend advice.`,
    });
  }

  // 2. Top category share
  const byCat = {};
  for (const e of current) {
    const c = e.category || 'Others';
    byCat[c] = round2((byCat[c] || 0) + (Number(e.amount) || 0));
  }
  const ranked = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  if (ranked.length && spent > 0) {
    const [topCat, topAmt] = ranked[0];
    const share = (topAmt / spent) * 100;
    if (share >= 35) {
      insights.push({
        id: 'top-category',
        tone: 'info',
        title: `${topCat} is your top category`,
        message: `${inr(topAmt)} of ${inr(spent)} (${share.toFixed(0)}%) went to ${topCat} this month.`,
      });
    }
  }

  // 3. Change against last month's archive
  if (lastMonth && Array.isArray(lastMonth.expenses)) {
    const prevByCat = {};
    for (const e of lastMonth.expenses) {
      const c = e.category || 'Others';
      prevByCat[c] = round2((prevByCat[c] || 0) + (Number(e.amount) || 0));
    }
    for (const [cat, amt] of ranked) {
      const prev = prevByCat[cat] || 0;
      if (prev > 0 && amt - prev >= 500 && (amt - prev) / prev >= 0.25) {
        const pct = Math.round(((amt - prev) / prev) * 100);
        insights.push({
          id: `cat-up-${cat}`,
          tone: 'warning',
          title: `${cat} spending is up`,
          message: `${cat} is ${inr(amt)} this month. It was ${inr(prev)} last month (${pct}% more).`,
        });
        break;
      }
    }
    const prevTotal = sum(lastMonth.expenses, (e) => e.amount);
    if (prevTotal > 0 && spent > 0) {
      const change = ((spent - prevTotal) / prevTotal) * 100;
      if (Math.abs(change) >= 15) {
        insights.push({
          id: 'month-diff',
          tone: change > 0 ? 'warning' : 'positive',
          title: change > 0 ? 'Total spending is up' : 'Total spending is down',
          message: `You spent ${inr(spent)} so far this month. Last month's total was ${inr(prevTotal)} (${Math.abs(change).toFixed(0)}% ${change > 0 ? 'more' : 'less'} pace).`,
        });
      }
    }
  }

  // 4. Biggest expense this month
  if (current.length) {
    const biggest = current.reduce((a, b) => (Number(b.amount) > Number(a.amount) ? b : a));
    insights.push({
      id: 'biggest-expense',
      tone: 'info',
      title: 'Largest expense',
      message: `${inr(biggest.amount)} on ${biggest.category || 'Others'}${biggest.description ? ` — ${String(biggest.description).slice(0, 40)}` : ''}.`,
    });
  }

  // 5. Bills due soon or overdue
  const today = new Date(year, month, dayOfMonth);
  const pending = bills.filter((b) => b && b.status !== 'paid');
  let overdue = 0;
  let dueSoonAmount = 0;
  let dueSoonCount = 0;
  for (const b of pending) {
    const due = new Date(b.dueDate);
    if (Number.isNaN(due.getTime())) continue;
    const diff = Math.round((due.setHours(0, 0, 0, 0) - today.getTime()) / 86400000);
    if (diff < 0) overdue += 1;
    else if (diff <= 7) { dueSoonCount += 1; dueSoonAmount += Number(b.amount) || 0; }
  }
  if (overdue > 0) {
    insights.push({
      id: 'bills-overdue',
      tone: 'warning',
      title: `${overdue} bill${overdue === 1 ? '' : 's'} overdue`,
      message: `You have ${overdue} unpaid bill${overdue === 1 ? '' : 's'} past the due date. Open Bills to review.`,
    });
  }
  if (dueSoonCount > 0) {
    insights.push({
      id: 'bills-due-soon',
      tone: 'info',
      title: 'Bills due in the next 7 days',
      message: `${dueSoonCount} bill${dueSoonCount === 1 ? '' : 's'} totalling ${inr(dueSoonAmount)} ${dueSoonCount === 1 ? 'is' : 'are'} due soon.`,
    });
  }

  // 6. Income vs spending
  if (income > 0 && spent > income) {
    insights.push({
      id: 'over-income',
      tone: 'warning',
      title: 'Spending is more than income',
      message: `You spent ${inr(spent)} but recorded income is ${inr(income)} this month.`,
    });
  } else if (income > 0 && spent > 0 && spent <= income * 0.5) {
    insights.push({
      id: 'good-savings',
      tone: 'positive',
      title: 'Good savings rate',
      message: `You kept ${inr(income - spent)} of ${inr(income)} income so far this month.`,
    });
  }

  if (!insights.length) {
    insights.push({
      id: 'welcome',
      tone: 'info',
      title: 'Add some expenses',
      message: 'Add a few expenses to get personal spending insights here.',
    });
  }

  return { generatedAt: new Date().toISOString(), insights: insights.slice(0, 6) };
}

module.exports = { buildInsights, guessCategory, nextMonthKey, inr };
