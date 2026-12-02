'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const {
  MONTH_NAMES,
  DEFAULT_TZ,
  isValidMonthKey,
  makeKey,
  currentMonthKey,
  monthKeyOfDate,
  monthKeyOfSalary,
  parseKey,
  labelOfKey,
  toIso,
} = require('./monthUtils');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const reportDocId = (userId, key) => `${userId}_${key}`;

const LOGO_PATH = path.join(__dirname, '..', '..', 'frontend-react', 'public', 'images', 'rupeerise-logo.png');

function daysInMonth(year, month1to12) {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

function datePartsInZone(date = new Date(), tz = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

function isLastDayOfMonth(date = new Date(), tz = DEFAULT_TZ) {
  const { year, month, day } = datePartsInZone(date, tz);
  return day === daysInMonth(year, month);
}

function previousMonthKey(key) {
  const { year, monthIndex } = parseKey(key); // monthIndex: 0..11
  if (monthIndex === 0) return makeKey(year - 1, 12);
  return makeKey(year, monthIndex); // monthIndex is already 1-based for prev month
}

function reportFilename(key) {
  const { year, monthIndex } = parseKey(key);
  const monthName = MONTH_NAMES[monthIndex] || 'Month';
  return `Monthly_Financial_Report_${monthName}_${year}.pdf`;
}

function dayInZone(value, tz = DEFAULT_TZ) {
  if (!value) return null;
  if (typeof value === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (m) return Number(m[3]);
  }
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return datePartsInZone(d, tz).day;
}

function todayIsoInZone(now = new Date(), tz = DEFAULT_TZ) {
  const { year, month, day } = datePartsInZone(now, tz);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

async function buildMonthlyReportData(db, userId, key, { tz = DEFAULT_TZ, now = new Date() } = {}) {
  if (!isValidMonthKey(key)) throw new Error(`Invalid month key: ${key}`);
  const { year, monthIndex } = parseKey(key);
  const label = labelOfKey(key);
  const prevKey = previousMonthKey(key);

  const [expSnap, salSnap, billSnap, goalSnap, prevReportDoc, prevArchiveDoc] = await Promise.all([
    db.collection('expenses').where('user', '==', userId).get(),
    db.collection('salaries').where('user', '==', userId).get(),
    db.collection('bills').where('user', '==', userId).get(),
    db.collection('savingsGoals').where('user', '==', userId).get(),
    db.collection('monthlyReports').doc(reportDocId(userId, prevKey)).get(),
    db.collection('monthlyArchives').doc(reportDocId(userId, prevKey)).get(),
  ]);

  // ---- A. Monthly Expenses ----
  const monthExpenses = expSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((e) => monthKeyOfDate(e.date, tz) === key)
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  const totalExpenses = round2(monthExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const byCategory = {};
  const byDay = {};
  const byWeek = { 'Week 1 (1-7)': 0, 'Week 2 (8-14)': 0, 'Week 3 (15-21)': 0, 'Week 4 (22-28)': 0, 'Week 5 (29-31)': 0 };

  for (const e of monthExpenses) {
    const amt = Number(e.amount) || 0;
    const cat = e.category || 'Others';
    if (!byCategory[cat]) byCategory[cat] = { category: cat, total: 0, count: 0 };
    byCategory[cat].total += amt;
    byCategory[cat].count += 1;

    const day = dayInZone(e.date, tz);
    if (day) {
      const dayKey = `${key}-${String(day).padStart(2, '0')}`;
      byDay[dayKey] = (byDay[dayKey] || 0) + amt;
      if (day <= 7) byWeek['Week 1 (1-7)'] += amt;
      else if (day <= 14) byWeek['Week 2 (8-14)'] += amt;
      else if (day <= 21) byWeek['Week 3 (15-21)'] += amt;
      else if (day <= 28) byWeek['Week 4 (22-28)'] += amt;
      else byWeek['Week 5 (29-31)'] += amt;
    }
  }

  const categoryBreakdown = Object.values(byCategory)
    .map((c) => ({
      ...c,
      total: round2(c.total),
      percentage: totalExpenses > 0 ? round2((c.total / totalExpenses) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const highestCategory = categoryBreakdown[0] || null;
  const dailySummary = Object.entries(byDay)
    .map(([date, total]) => ({ date, total: round2(total) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const weeklySummary = Object.entries(byWeek).map(([week, total]) => ({
    week,
    total: round2(total),
  }));

  // ---- B. Salary & Income ----
  const monthSalaries = salSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => (monthKeyOfSalary(s) || monthKeyOfDate(s.date || s.createdAt, tz)) === key);

  let totalSalary = 0;
  let otherIncome = 0;
  for (const s of monthSalaries) {
    const amt = Number(s.amount) || 0;
    const src = String(s.source || s.type || 'salary').toLowerCase();
    if (src.includes('other') || src.includes('bonus') || src.includes('freelance')) {
      otherIncome += amt;
    } else {
      totalSalary += amt;
    }
  }
  totalSalary = round2(totalSalary);
  otherIncome = round2(otherIncome);
  const totalIncome = round2(totalSalary + otherIncome);

  // ---- C. Bills & Payments ----
  const todayIso = todayIsoInZone(now, tz);
  const allBills = billSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const paidBills = [];
  const pendingBills = [];
  const overdueBills = [];

  for (const b of allBills) {
    const dueIso = b.dueDate ? String(b.dueDate).slice(0, 10) : null;
    const paidKey = monthKeyOfDate(b.paidAt || b.updatedAt || b.dueDate, tz);
    const dueKey = monthKeyOfDate(b.dueDate, tz);
    const item = {
      id: b.id,
      billName: b.billName || b.name || 'Bill',
      category: b.category || 'Bills',
      amount: round2(b.amount),
      dueDate: dueIso,
      isPaid: Boolean(b.isPaid),
      paidAt: b.paidAt || null,
    };

    if (b.isPaid) {
      if (paidKey === key) paidBills.push(item);
    } else if (dueKey === key || !dueKey || dueIso < todayIso) {
      if (dueIso && dueIso < todayIso) overdueBills.push(item);
      else pendingBills.push(item);
    }
  }
  const totalBillsPaid = round2(paidBills.reduce((s, b) => s + b.amount, 0));

  // ---- D. Savings Goals ----
  let totalSavingsContributed = 0;
  let totalSavingsWithdrawn = 0;
  const savingsGoals = [];

  for (const gDoc of goalSnap.docs) {
    const g = gDoc.data();
    const contribSnap = await gDoc.ref.collection('contributions').get();
    const monthContribs = contribSnap.docs
      .map((c) => ({ id: c.id, ...c.data() }))
      .filter((c) => (c.monthYear || monthKeyOfDate(c.date, tz)) === key && Number(c.amount) > 0);

    const contributedThisMonth = round2(monthContribs.reduce((s, c) => s + (Number(c.amount) || 0), 0));
    totalSavingsContributed += contributedThisMonth;

    // Withdrawals give the money back to the user's available balance (they reverse an earlier
    // allocation to savings). They are never counted as income.
    const withdrawnThisMonth = round2(
      contribSnap.docs
        .map((c) => c.data())
        .filter((c) => c.type === 'withdrawal' && (c.monthYear || monthKeyOfDate(c.date, tz)) === key)
        .reduce((s, c) => s + Math.abs(Number(c.amount) || 0), 0)
    );
    totalSavingsWithdrawn += withdrawnThisMonth;

    const targetAmount = round2(g.targetAmount);
    const savedSoFar = round2(g.currentAmount);
    const remainingAmount = round2(Math.max(0, targetAmount - savedSoFar));
    const percentAchieved = targetAmount > 0 ? round2(Math.min(100, (savedSoFar / targetAmount) * 100)) : 0;

    savingsGoals.push({
      id: gDoc.id,
      name: g.name || 'Savings Goal',
      targetAmount,
      savedSoFar,
      remainingAmount,
      percentAchieved,
      contributedThisMonth,
      withdrawnThisMonth,
    });
  }
  totalSavingsContributed = round2(totalSavingsContributed);
  totalSavingsWithdrawn = round2(totalSavingsWithdrawn);

  // ---- E. Monthly Financial Summary + Previous Month Comparison ----
  const remainingBalance = round2(
    totalIncome - totalExpenses - totalBillsPaid - totalSavingsContributed + totalSavingsWithdrawn
  );
  const savingsRate = totalIncome > 0
    ? round2(((totalIncome - totalExpenses) / totalIncome) * 100)
    : null;

  let comparison = null;
  const prevSummary = prevReportDoc.exists
    ? prevReportDoc.data()?.report?.summary
    : prevArchiveDoc.exists
    ? {
        totalIncome: prevArchiveDoc.data().salaryTotal,
        totalExpenses: prevArchiveDoc.data().expenseTotal,
      }
    : null;

  if (prevSummary) {
    const prevInc = Number(prevSummary.totalIncome) || 0;
    const prevExp = Number(prevSummary.totalExpenses) || 0;
    comparison = {
      previousMonthKey: prevKey,
      previousMonthLabel: labelOfKey(prevKey),
      previousIncome: round2(prevInc),
      previousExpenses: round2(prevExp),
      incomeDiff: round2(totalIncome - prevInc),
      expenseDiff: round2(totalExpenses - prevExp),
      expenseChangePct: prevExp > 0 ? round2(((totalExpenses - prevExp) / prevExp) * 100) : null,
    };
  }

  return {
    key,
    year,
    monthIndex,
    label,
    filename: reportFilename(key),
    generatedAt: now.toISOString(),
    summary: {
      totalIncome,
      totalSalary,
      otherIncome,
      totalExpenses,
      totalBillsPaid,
      totalSavingsContributed,
      totalSavingsWithdrawn,
      remainingBalance,
      savingsRate,
      comparison,
    },
    expenses: {
      total: totalExpenses,
      count: monthExpenses.length,
      highestCategory,
      categoryBreakdown,
      dailySummary,
      weeklySummary,
      transactions: monthExpenses.map((e) => ({
        id: e.id,
        date: toIso(e.date),
        category: e.category || 'Others',
        description: e.description || '',
        paymentMethod: e.paymentMethod || '',
        amount: round2(e.amount),
      })),
    },
    income: {
      totalSalary,
      otherIncome,
      totalIncome,
      transactions: monthSalaries.map((s) => ({
        id: s.id,
        month: s.month || MONTH_NAMES[monthIndex],
        year: s.year || year,
        source: s.source || s.type || 'Salary',
        amount: round2(s.amount),
        date: toIso(s.date || s.createdAt),
      })),
    },
    bills: {
      totalPaid: totalBillsPaid,
      paid: paidBills,
      pending: pendingBills,
      overdue: overdueBills,
    },
    savings: {
      totalContributed: totalSavingsContributed,
      totalWithdrawn: totalSavingsWithdrawn,
      goals: savingsGoals,
    },
  };
}

const rs = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? String(iso)
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: DEFAULT_TZ });
};

function buildMonthlyReportPdfBuffer(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom - 24;
    const ensureSpace = (needed = 40) => {
      if (doc.y + needed > bottom()) doc.addPage();
    };

    // Header band
    doc.rect(0, 0, doc.page.width, 84).fill('#1F3328');
    let titleX = left;
    if (fs.existsSync(LOGO_PATH)) {
      try {
        doc.image(LOGO_PATH, left, 18, { width: 44, height: 44 });
        titleX = left + 56;
      } catch {
        // Ignore logo decode issues
      }
    }
    doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold').text('RupeeRise', titleX, 22);
    doc.fontSize(11).font('Helvetica').text(`Monthly Financial Report — ${report.label}`, titleX, 48);
    doc.fontSize(8.5).fillColor('#DDF2C1').text(`Generated: ${fmtDate(report.generatedAt)}`, left, 24, {
      width,
      align: 'right',
    });
    doc.fillColor('#0F172A');
    doc.y = 104;

    // 1. Executive Summary
    const s = report.summary;
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1F3328').text('Financial Overview', left, doc.y);
    doc.moveDown(0.4);
    const summaryRows = [
      ['Total Income (Salary + Other)', rs(s.totalIncome)],
      ['Total Expenses', rs(s.totalExpenses)],
      ['Total Bills Paid', rs(s.totalBillsPaid)],
      ['Savings Contributions', rs(s.totalSavingsContributed)],
      ...(s.totalSavingsWithdrawn > 0 ? [['Savings Withdrawals', rs(s.totalSavingsWithdrawn)]] : []),
      ['Remaining Balance', rs(s.remainingBalance)],
      ['Monthly Savings Rate', s.savingsRate === null ? 'N/A' : `${s.savingsRate}%`],
    ];
    if (s.comparison) {
      summaryRows.push([
        `vs ${s.comparison.previousMonthLabel} Expenses`,
        `${s.comparison.expenseDiff >= 0 ? '+' : ''}${rs(s.comparison.expenseDiff)}${
          s.comparison.expenseChangePct !== null ? ` (${s.comparison.expenseChangePct}%)` : ''
        }`,
      ]);
    }
    summaryRows.forEach(([k, v]) => {
      ensureSpace(18);
      const y = doc.y;
      doc.font('Helvetica').fontSize(10).fillColor('#475569').text(k, left, y);
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(v, left, y, { width, align: 'right' });
      doc.moveDown(0.35);
    });

    // Visual Income vs Expense bar chart
    ensureSpace(70);
    doc.moveDown(0.4);
    const maxBarVal = Math.max(s.totalIncome, s.totalExpenses, s.totalBillsPaid, s.totalSavingsContributed, 1);
    const barMaxW = width - 150;
    const bars = [
      ['Income', s.totalIncome, '#10B981'],
      ['Expenses', s.totalExpenses, '#EF4444'],
      ['Bills Paid', s.totalBillsPaid, '#F59E0B'],
      ['Savings', s.totalSavingsContributed, '#3B82F6'],
    ];
    bars.forEach(([lbl, val, color]) => {
      const y = doc.y;
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(lbl, left, y + 2, { width: 70 });
      const bw = Math.max(2, (val / maxBarVal) * barMaxW);
      doc.rect(left + 74, y + 2, bw, 9).fill(color);
      doc.fillColor('#0F172A').text(rs(val), left + 74 + bw + 6, y + 1);
      doc.y = y + 16;
    });

    // 2. Category Breakdown
    doc.moveDown(0.6);
    ensureSpace(45);
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1F3328').text('Category-wise Expenses', left, doc.y);
    doc.moveDown(0.4);
    if (report.expenses.categoryBreakdown.length === 0) {
      doc.font('Helvetica').fontSize(9.5).fillColor('#64748B').text('No expenses recorded for this month.', left, doc.y);
      doc.moveDown(0.5);
    } else {
      report.expenses.categoryBreakdown.forEach((c) => {
        ensureSpace(18);
        const y = doc.y;
        doc.font('Helvetica').fontSize(9.5).fillColor('#0F172A').text(`${c.category} (${c.count})`, left, y);
        doc.font('Helvetica-Bold').text(`${rs(c.total)} (${c.percentage}%)`, left, y, { width, align: 'right' });
        doc.moveDown(0.35);
      });
    }

    // 3. Bills Summary
    doc.moveDown(0.5);
    ensureSpace(45);
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1F3328').text('Bills & Payments', left, doc.y);
    doc.moveDown(0.35);
    doc.font('Helvetica').fontSize(9.5).fillColor('#334155').text(
      `Paid: ${report.bills.paid.length} (${rs(report.bills.totalPaid)})   |   Pending: ${report.bills.pending.length}   |   Overdue: ${report.bills.overdue.length}`,
      left,
      doc.y
    );
    doc.moveDown(0.4);
    [...report.bills.paid, ...report.bills.overdue, ...report.bills.pending].slice(0, 25).forEach((b) => {
      ensureSpace(16);
      const y = doc.y;
      const statusTag = b.isPaid ? 'PAID' : report.bills.overdue.includes(b) ? 'OVERDUE' : 'PENDING';
      doc.font('Helvetica').fontSize(9).fillColor('#0F172A').text(`${b.billName} (${b.category}) — ${statusTag}`, left, y);
      doc.text(rs(b.amount), left, y, { width, align: 'right' });
      doc.moveDown(0.3);
    });

    // 4. Savings Goals Progress
    doc.moveDown(0.5);
    ensureSpace(45);
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1F3328').text('Savings Goals Progress', left, doc.y);
    doc.moveDown(0.35);
    if (report.savings.goals.length === 0) {
      doc.font('Helvetica').fontSize(9.5).fillColor('#64748B').text('No savings goals found.', left, doc.y);
      doc.moveDown(0.5);
    } else {
      report.savings.goals.forEach((g) => {
        ensureSpace(22);
        const y = doc.y;
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(`${g.name} (${g.percentAchieved}%)`, left, y);
        doc.font('Helvetica').text(`Saved: ${rs(g.savedSoFar)} / ${rs(g.targetAmount)}  |  This month: ${rs(g.contributedThisMonth)}${g.withdrawnThisMonth > 0 ? `  |  Withdrawn: ${rs(g.withdrawnThisMonth)}` : ''}`, left, y, {
          width,
          align: 'right',
        });
        doc.moveDown(0.4);
      });
    }

    // 5. Expense Transactions
    doc.moveDown(0.5);
    ensureSpace(45);
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#1F3328').text(`Expense Transactions (${report.expenses.count})`, left, doc.y);
    doc.moveDown(0.4);
    if (report.expenses.transactions.length === 0) {
      doc.font('Helvetica').fontSize(9.5).fillColor('#64748B').text('No expense transactions recorded.', left, doc.y);
    } else {
      report.expenses.transactions.slice(0, 60).forEach((t) => {
        ensureSpace(16);
        const y = doc.y;
        doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(`${fmtDate(t.date)}  •  ${t.category}  •  ${t.description || '-'}`, left, y, {
          width: width - 95,
          ellipsis: true,
        });
        doc.font('Helvetica-Bold').fillColor('#0F172A').text(rs(t.amount), left, y, { width, align: 'right' });
        doc.moveDown(0.28);
      });
    }

    doc.end();
  });
}

async function generateMonthlyReportForUser(db, userId, key, { force = false, tz = DEFAULT_TZ, now = new Date() } = {}) {
  if (!isValidMonthKey(key)) throw new Error(`Invalid month key: ${key}`);
  const ref = db.collection('monthlyReports').doc(reportDocId(userId, key));
  const existing = await ref.get();

  if (existing.exists && existing.data().status === 'generated' && !force) {
    return { skipped: true, doc: existing.data() };
  }

  try {
    const report = await buildMonthlyReportData(db, userId, key, { tz, now });
    const prevData = existing.exists ? existing.data() : {};
    const record = {
      user: userId,
      key,
      label: report.label,
      filename: report.filename,
      status: 'generated',
      downloaded: Boolean(prevData.downloaded),
      downloadedAt: prevData.downloadedAt || null,
      notificationRead: Boolean(prevData.notificationRead),
      generatedAt: report.generatedAt,
      retryCount: prevData.retryCount || 0,
      lastError: null,
      report,
    };
    await ref.set(record);

    // Create persistent in-app notification document
    const notifRef = db.collection('notifications').doc(`monthly_report_${userId}_${key}`);
    await notifRef.set({
      user: userId,
      type: 'monthly_report',
      monthKey: key,
      monthLabel: report.label,
      title: 'Your Monthly Financial Report is Ready!',
      message: `Your ${report.label} financial report is ready to download.`,
      generatedAt: report.generatedAt,
      read: false,
      downloaded: Boolean(prevData.downloaded),
    });

    return { skipped: false, doc: record };
  } catch (err) {
    const prevCount = existing.exists ? (existing.data().retryCount || 0) : 0;
    await ref.set(
      {
        user: userId,
        key,
        label: labelOfKey(key),
        filename: reportFilename(key),
        status: 'failed',
        lastError: err.message,
        retryCount: prevCount + 1,
        updatedAt: now.toISOString(),
      },
      { merge: true }
    );
    throw err;
  }
}

module.exports = {
  daysInMonth,
  datePartsInZone,
  isLastDayOfMonth,
  previousMonthKey,
  reportFilename,
  reportDocId,
  buildMonthlyReportData,
  buildMonthlyReportPdfBuffer,
  generateMonthlyReportForUser,
  currentMonthKey,
};
