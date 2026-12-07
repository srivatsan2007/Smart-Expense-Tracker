import { jsPDF } from 'jspdf';
import 'jspdf-autotable';
import QRCode from 'qrcode';
import firebase from 'firebase/compat/app';
import { requestReportSignature, buildVerifyUrl, shortFingerprint } from './signing.js';
import {
  formatIndianCurrency,
  resolveBudgetPeriod,
  filterSalariesByPeriod,
  aggregateExpensesByCategory,
  renderExpenseDonutChart,
} from './pdfCharts.js';

/**
 * RupeeRise — Premium Personal Finance Statement PDF Generator
 *
 * Design System:
 * - Primary Green:  #176B45 (23, 107, 69)
 * - Dark Green:     #103D2B (16, 61, 43)
 * - Light Green:    #EAF5EE (234, 245, 238)
 * - Background:     #F8FAF8 (248, 250, 248)
 * - Primary Text:   #202B25 (32, 43, 37)
 * - Secondary Text: #66756C (102, 117, 108)
 * - Expense Color:  #E56B5F (229, 107, 95)
 * - Income Color:   #16A36A (22, 163, 106)
 * - Savings Color:  #3478C8 (52, 120, 200)
 */

const PALETTE = {
  primaryGreen: [23, 107, 69],
  darkGreen: [16, 61, 43],
  lightGreen: [234, 245, 238],
  background: [248, 250, 248],
  primaryText: [32, 43, 37],
  secondaryText: [102, 117, 108],
  expenseColor: [229, 107, 95],
  incomeColor: [22, 163, 106],
  savingsColor: [52, 120, 200],
  white: [255, 255, 255],
  border: [212, 229, 218],
  tableBorder: [228, 238, 232],
};

const TAGLINE = 'Track Smarter. Save Better. Rise Higher.';

// Module-level cache for embedded fonts and logo
let cachedFonts = null;
let cachedLogo = null;

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return window.btoa(binary);
}

async function loadNotoSansFonts(doc) {
  try {
    if (!cachedFonts) {
      const [regRes, boldRes] = await Promise.all([
        fetch('/fonts/NotoSans-Regular.ttf'),
        fetch('/fonts/NotoSans-Bold.ttf'),
      ]);
      if (!regRes.ok || !boldRes.ok) {
        return false;
      }
      const [regBuf, boldBuf] = await Promise.all([regRes.arrayBuffer(), boldRes.arrayBuffer()]);
      cachedFonts = {
        regular: arrayBufferToBase64(regBuf),
        bold: arrayBufferToBase64(boldBuf),
      };
    }

    doc.addFileToVFS('NotoSans-Regular.ttf', cachedFonts.regular);
    doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
    doc.addFileToVFS('NotoSans-Bold.ttf', cachedFonts.bold);
    doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
    doc.setFont('NotoSans', 'normal');
    return true;
  } catch (err) {
    console.warn('Could not load bundled Noto Sans fonts:', err);
    return false;
  }
}

async function loadLogoDataUrl() {
  if (cachedLogo !== null) return cachedLogo;
  try {
    const res = await fetch('/images/rupeerise-logo.png');
    if (!res.ok) {
      cachedLogo = '';
      return '';
    }
    const blob = await res.blob();
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result || '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
    cachedLogo = dataUrl;
    return dataUrl;
  } catch {
    return '';
  }
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return PALETTE.primaryGreen;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function drawCardIcon(doc, type, cx, cy, color) {
  doc.setFillColor(...PALETTE.lightGreen);
  doc.circle(cx, cy, 3.6, 'F');
  doc.setDrawColor(...color);
  doc.setFillColor(...color);
  doc.setLineWidth(0.45);

  if (type === 'expense') {
    // Down-right / outward arrow inside badge
    doc.line(cx - 1.3, cy + 1.3, cx + 1.3, cy - 1.3);
    doc.line(cx - 0.1, cy - 1.3, cx + 1.3, cy - 1.3);
    doc.line(cx + 1.3, cy - 1.3, cx + 1.3, cy + 0.1);
  } else if (type === 'savings') {
    // Shield / vault outline
    doc.roundedRect(cx - 1.5, cy - 1.3, 3.0, 2.6, 0.5, 0.5, 'S');
    doc.circle(cx, cy, 0.55, 'F');
  } else if (type === 'balance') {
    // Wallet / scale lines
    doc.line(cx - 1.6, cy - 0.8, cx + 1.6, cy - 0.8);
    doc.line(cx - 1.6, cy + 0.8, cx + 1.6, cy + 0.8);
    doc.line(cx, cy - 1.5, cx, cy + 1.5);
  } else {
    // Budget target ring
    doc.circle(cx, cy, 1.6, 'S');
    doc.circle(cx, cy, 0.55, 'F');
  }
}

function drawSectionHeading(doc, fontFamily, title, rightLabel, x, y, width) {
  doc.setFillColor(...PALETTE.primaryGreen);
  doc.roundedRect(x, y - 3.3, 1.4, 4.2, 0.5, 0.5, 'F');

  doc.setFont(fontFamily, 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...PALETTE.darkGreen);
  doc.text(title, x + 3.2, y);

  if (rightLabel) {
    doc.setFont(fontFamily, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...PALETTE.secondaryText);
    doc.text(rightLabel, x + width, y, { align: 'right' });
  }
}

function drawContinuationBar(doc, fontFamily, periodLabel, pageWidth, margin) {
  doc.setFont(fontFamily, 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...PALETTE.primaryGreen);
  doc.text('RupeeRise', margin, 11);

  const w = doc.getTextWidth('RupeeRise');
  doc.setFont(fontFamily, 'normal');
  doc.setTextColor(...PALETTE.secondaryText);
  doc.text('  |  Personal Finance Statement', margin + w, 11);

  doc.text(`Period: ${periodLabel}`, pageWidth - margin, 11, { align: 'right' });
  doc.setDrawColor(...PALETTE.border);
  doc.setLineWidth(0.25);
  doc.line(margin, 13.5, pageWidth - margin, 13.5);
}

/**
 * Generates a fintech-grade RupeeRise Personal Finance Statement PDF.
 */
export async function generatePremiumPDF(options = {}) {
  try {
    let token = localStorage.getItem('token') || '';
    try {
      const user = firebase.auth().currentUser;
      if (user) {
        token = await user.getIdToken();
        localStorage.setItem('token', token);
      }
    } catch {
      // Ignore auth refresh issues; proceed with cached token
    }

    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const { month: budgetMonth, year: budgetYear } = resolveBudgetPeriod(options.startDate, options.endDate);

    // Fetch financial metrics in parallel
    const [expRes, savRes, salRes, budRes] = await Promise.all([
      options.expenses ? Promise.resolve(null) : fetch('/api/expenses?includeArchived=true', { headers }).catch(() => null),
      fetch('/api/savings', { headers }).catch(() => null),
      fetch('/api/salaries?includeArchived=true', { headers }).catch(() => null),
      fetch(`/api/budget?month=${encodeURIComponent(budgetMonth)}&year=${encodeURIComponent(budgetYear)}`, { headers }).catch(() => null),
    ]);

    let expenses = Array.isArray(options.expenses) ? options.expenses : [];
    if (!options.expenses && expRes && expRes.ok) {
      const parsedExp = await expRes.json();
      expenses = Array.isArray(parsedExp) ? parsedExp : [];
    }

    const rawSavings = savRes && savRes.ok ? await savRes.json() : [];
    const savings = Array.isArray(rawSavings) ? rawSavings : [];

    const rawSalaries = salRes && salRes.ok ? await salRes.json() : [];
    const allSalaries = Array.isArray(rawSalaries) ? rawSalaries : [];
    const matchedSalaries = filterSalariesByPeriod(allSalaries, options.startDate, options.endDate);

    let budgetObj = { amount: 0 };
    if (budRes && budRes.ok) {
      const b = await budRes.json();
      if (b && (b.monthlyLimit || b.amount)) budgetObj = b;
      else if (Array.isArray(b) && b.length > 0) budgetObj = b[0];
    }

    // Apply period filtering if explicit dates were provided and expenses were not pre-filtered
    if (!options.expenses) {
      if (options.startDate) {
        const s = new Date(options.startDate);
        s.setHours(0, 0, 0, 0);
        expenses = expenses.filter((e) => e.date && new Date(e.date) >= s);
      }
      if (options.endDate) {
        const end = new Date(options.endDate);
        end.setHours(23, 59, 59, 999);
        expenses = expenses.filter((e) => e.date && new Date(e.date) <= end);
      }
    }

    // Core financial calculations from actual records
    const totalExp = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalSav = savings.reduce((sum, s) => sum + (Number(s.currentAmount) || 0), 0);
    const hasIncomeData = matchedSalaries.length > 0;
    const totalInc = matchedSalaries.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
    const remaining = totalInc - totalExp;
    const budAmt = Number(budgetObj.monthlyLimit || budgetObj.amount || 0);

    // Server-side X.509 RSA-SHA256 digital signature
    const signature = await requestReportSignature({
      startDate: options.startDate,
      endDate: options.endDate,
      periodLabel: options.periodLabel,
    });
    if (signature && Math.abs((Number(signature.total) || 0) - totalExp) > 0.01) {
      console.warn('Signed total differs from the on-screen total; the signed (server) total is authoritative.');
    }

    const reportId =
      signature?.docId ||
      options.reportId ||
      `RR-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    const periodLabel = options.periodLabel || 'All Time';
    const nowStr = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    // Create A4 portrait PDF and embed Noto Sans Unicode fonts
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentW = pageWidth - margin * 2;
    const pageBottom = pageHeight - 17;

    const hasNotoFont = await loadNotoSansFonts(doc);
    const fontFamily = hasNotoFont ? 'NotoSans' : 'helvetica';
    const formatINR = (val) => formatIndianCurrency(val, hasNotoFont);

    const ensureSpace = (neededHeight) => {
      if (cursorY + neededHeight > pageBottom) {
        doc.addPage();
        drawContinuationBar(doc, fontFamily, periodLabel, pageWidth, margin);
        cursorY = 20;
      }
    };

    // =========================================================================
    // 1. PREMIUM REPORT HEADER
    // =========================================================================
    const logoData = await loadLogoDataUrl();
    if (logoData) {
      doc.addImage(logoData, 'PNG', margin, 10, 14, 14);
    } else {
      doc.setFillColor(...PALETTE.primaryGreen);
      doc.roundedRect(margin, 10, 14, 14, 2.5, 2.5, 'F');
      doc.setFillColor(...PALETTE.lightGreen);
      doc.circle(margin + 7, 17, 4.5, 'F');
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...PALETTE.primaryGreen);
      doc.text('RR', margin + 7, 18.2, { align: 'center' });
    }

    // Brand wordmark
    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(17.5);
    doc.setTextColor(...PALETTE.primaryGreen);
    doc.text('Rupee', margin + 17.5, 16.5);
    const rupeeW = doc.getTextWidth('Rupee');
    doc.setTextColor(...PALETTE.darkGreen);
    doc.text('Rise', margin + 17.5 + rupeeW, 16.5);

    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...PALETTE.primaryText);
    doc.text('Personal Finance Statement', margin + 17.5, 21.5);

    doc.setFont(fontFamily, 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...PALETTE.secondaryText);
    doc.text(TAGLINE, margin + 17.5, 25.5);

    // Right metadata pill
    doc.setFillColor(...PALETTE.background);
    doc.setDrawColor(...PALETTE.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(pageWidth - margin - 66, 10, 66, 16.5, 2, 2, 'FD');

    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...PALETTE.darkGreen);
    doc.text(`Period: ${periodLabel}`, pageWidth - margin - 3, 14.5, { align: 'right' });

    doc.setFont(fontFamily, 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...PALETTE.secondaryText);
    doc.text(`Report ID: ${reportId}`, pageWidth - margin - 3, 19.2, { align: 'right' });
    doc.text(`Generated: ${nowStr}`, pageWidth - margin - 3, 23.7, { align: 'right' });

    // Clean header divider
    doc.setFillColor(...PALETTE.primaryGreen);
    doc.rect(margin, 29, contentW, 0.5, 'F');
    doc.setFillColor(...PALETTE.lightGreen);
    doc.rect(margin, 29.5, 48, 1.1, 'F');

    let cursorY = 35;

    // =========================================================================
    // 2. FINANCIAL SUMMARY CARDS (4-Card Fintech Grid)
    // =========================================================================
    const cardGap = 3.5;
    const cardW = (contentW - cardGap * 3) / 4;
    const cardH = 23.5;

    const budgetPct = budAmt > 0 ? (totalExp / budAmt) * 100 : 0;
    const cards = [
      {
        title: 'TOTAL EXPENSES',
        value: formatINR(totalExp),
        sub: `${expenses.length} transaction${expenses.length === 1 ? '' : 's'}`,
        accent: PALETTE.expenseColor,
        icon: 'expense',
      },
      {
        title: 'TOTAL SAVINGS',
        value: formatINR(totalSav),
        sub: `${savings.length} active goal${savings.length === 1 ? '' : 's'}`,
        accent: PALETTE.savingsColor,
        icon: 'savings',
      },
      {
        title: 'REMAINING BALANCE',
        value: hasIncomeData ? formatINR(remaining) : 'Unavailable',
        sub: hasIncomeData
          ? remaining >= 0
            ? 'Net Positive Flow'
            : 'Expenses Exceeded'
          : 'No income records',
        accent: !hasIncomeData
          ? PALETTE.secondaryText
          : remaining >= 0
          ? PALETTE.incomeColor
          : PALETTE.expenseColor,
        icon: 'balance',
      },
      {
        title: 'BUDGET STATUS',
        value: budAmt > 0 ? `${budgetPct.toFixed(1)}% Used` : 'No Budget Set',
        sub: budAmt > 0 ? `Limit: ${formatINR(budAmt)}` : 'Monthly limit not set',
        accent: budAmt > 0 && totalExp > budAmt ? PALETTE.expenseColor : PALETTE.primaryGreen,
        icon: 'budget',
      },
    ];

    cards.forEach((c, idx) => {
      const cx = margin + idx * (cardW + cardGap);

      doc.setFillColor(...PALETTE.white);
      doc.setDrawColor(...PALETTE.border);
      doc.setLineWidth(0.3);
      doc.roundedRect(cx, cursorY, cardW, cardH, 2.2, 2.2, 'FD');

      // Top colored accent bar
      doc.setFillColor(...c.accent);
      doc.roundedRect(cx, cursorY, cardW, 1.5, 1, 1, 'F');

      // Icon badge
      drawCardIcon(doc, c.icon, cx + cardW - 6, cursorY + 7, c.accent);

      // Card heading
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(6.4);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(c.title, cx + 3.2, cursorY + 7.2);

      // Prominent amount/status
      const valFontSize = c.value.length > 13 ? 8.8 : 10.2;
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(valFontSize);
      doc.setTextColor(...PALETTE.primaryText);
      doc.text(c.value, cx + 3.2, cursorY + 14.5);

      // Supporting description
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(c.sub, cx + 3.2, cursorY + 19.8);
    });

    cursorY += cardH + 8;

    // =========================================================================
    // 3. EXPENSE ANALYTICS SECTION
    // =========================================================================
    const analytics = aggregateExpensesByCategory(expenses);
    const displayedCats = analytics.categories.slice(0, 6);
    const extraCatCount = Math.max(0, analytics.categories.length - 6);
    const analyticsBoxH = analytics.categories.length > 0 ? Math.max(48, 22 + displayedCats.length * 5.2 + (extraCatCount > 0 ? 5 : 0)) : 26;

    ensureSpace(analyticsBoxH + 10);
    drawSectionHeading(
      doc,
      fontFamily,
      'Expense Analytics',
      `${expenses.length} Transaction${expenses.length === 1 ? '' : 's'}  |  Total: ${formatINR(totalExp)}`,
      margin,
      cursorY,
      contentW
    );
    cursorY += 3.5;

    doc.setFillColor(...PALETTE.background);
    doc.setDrawColor(...PALETTE.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, cursorY, contentW, analyticsBoxH, 2.5, 2.5, 'FD');

    if (analytics.categories.length === 0) {
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text('No expense transactions recorded for this period.', margin + contentW / 2, cursorY + 14, {
        align: 'center',
      });
    } else {
      const donutDataUrl = renderExpenseDonutChart(
        analytics.categories,
        analytics.totalAmount,
        'Total Spent',
        formatINR(analytics.totalAmount)
      );
      const chartSize = 40;
      const chartX = margin + 6;
      const chartY = cursorY + (analyticsBoxH - chartSize) / 2;

      if (donutDataUrl) {
        doc.addImage(donutDataUrl, 'PNG', chartX, chartY, chartSize, chartSize);
      }

      // Summary KPI strip on top-right of analytics box
      const rightX = chartX + chartSize + 8;
      const rightW = contentW - chartSize - 20;

      const topCat = analytics.highestCategory;
      const kpiText = topCat
        ? `Highest Category: ${topCat.category} (${formatINR(topCat.amount)}, ${topCat.percentage.toFixed(1)}%)`
        : 'Highest Category: N/A';

      doc.setFillColor(...PALETTE.lightGreen);
      doc.roundedRect(rightX, cursorY + 4, rightW, 8, 1.5, 1.5, 'F');
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...PALETTE.darkGreen);
      doc.text(kpiText, rightX + 3, cursorY + 9.2);

      // Category Legend Rows
      let legY = cursorY + 17;
      displayedCats.forEach((cat) => {
        const rgb = hexToRgb(cat.color);
        doc.setFillColor(...rgb);
        doc.circle(rightX + 2, legY - 1.1, 1.4, 'F');

        doc.setFont(fontFamily, 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(...PALETTE.primaryText);
        doc.text(cat.category, rightX + 5.5, legY);

        doc.setFont(fontFamily, 'normal');
        doc.setTextColor(...PALETTE.secondaryText);
        doc.text(`${cat.percentage.toFixed(1)}%`, rightX + rightW - 28, legY, { align: 'right' });

        doc.setFont(fontFamily, 'bold');
        doc.setTextColor(...PALETTE.primaryText);
        doc.text(formatINR(cat.amount), rightX + rightW, legY, { align: 'right' });

        legY += 5.2;
      });

      if (extraCatCount > 0) {
        doc.setFont(fontFamily, 'normal');
        doc.setFontSize(7);
        doc.setTextColor(...PALETTE.secondaryText);
        doc.text(`+ ${extraCatCount} additional categor${extraCatCount === 1 ? 'y' : 'ies'} included in total`, rightX + 5.5, legY);
      }
    }

    cursorY += analyticsBoxH + 8;

    // =========================================================================
    // 4. INCOME VS EXPENSE ANALYSIS SECTION
    // =========================================================================
    const iveH = hasIncomeData ? 38 : 24;
    ensureSpace(iveH + 10);
    drawSectionHeading(
      doc,
      fontFamily,
      'Income vs Expense Analysis',
      hasIncomeData ? `${matchedSalaries.length} Income Record${matchedSalaries.length === 1 ? '' : 's'}` : 'Income Data Unavailable',
      margin,
      cursorY,
      contentW
    );
    cursorY += 3.5;

    doc.setFillColor(...PALETTE.white);
    doc.setDrawColor(...PALETTE.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, cursorY, contentW, iveH, 2.5, 2.5, 'FD');

    if (!hasIncomeData) {
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...PALETTE.primaryText);
      doc.text('Income data unavailable for this period.', margin + 6, cursorY + 9.5);

      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(
        `No salary or income records were found for "${periodLabel}". Recorded expenses for this period total ${formatINR(totalExp)}.`,
        margin + 6,
        cursorY + 15.5
      );
    } else {
      const netFlow = totalInc - totalExp;
      const isPositive = netFlow >= 0;

      // Top metrics row
      const colW = (contentW - 12) / 3;
      const mY = cursorY + 6.5;

      // Income Metric
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text('TOTAL INCOME', margin + 6, mY);
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...PALETTE.incomeColor);
      doc.text(formatINR(totalInc), margin + 6, mY + 5);

      // Expense Metric
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text('TOTAL EXPENSES', margin + 6 + colW, mY);
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...PALETTE.expenseColor);
      doc.text(formatINR(totalExp), margin + 6 + colW, mY + 5);

      // Net Cash Flow + Indicator
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text('NET CASH FLOW', margin + 6 + colW * 2, mY);
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...(isPositive ? PALETTE.incomeColor : PALETTE.expenseColor));
      doc.text(formatINR(netFlow), margin + 6 + colW * 2, mY + 5);

      // Positive / Negative pill badge
      const badgeText = isPositive ? 'POSITIVE CASH FLOW' : 'NEGATIVE CASH FLOW';
      doc.setFillColor(...(isPositive ? PALETTE.lightGreen : [253, 237, 236]));
      doc.roundedRect(margin + contentW - 40, cursorY + 4, 34, 5.5, 1.2, 1.2, 'F');
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(5.8);
      doc.setTextColor(...(isPositive ? PALETTE.incomeColor : PALETTE.expenseColor));
      doc.text(badgeText, margin + contentW - 23, cursorY + 7.7, { align: 'center' });

      // Comparison horizontal bars
      const maxVal = Math.max(totalInc, totalExp, 1);
      const barTrackX = margin + 32;
      const barTrackW = contentW - 72;

      // Income Bar
      const incBarY = cursorY + 19.5;
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...PALETTE.primaryText);
      doc.text('Income', margin + 6, incBarY + 3.2);
      doc.setFillColor(...PALETTE.background);
      doc.roundedRect(barTrackX, incBarY, barTrackW, 4.2, 1.5, 1.5, 'F');
      const incW = Math.max(totalInc > 0 ? 3 : 0, (totalInc / maxVal) * barTrackW);
      if (incW > 0) {
        doc.setFillColor(...PALETTE.incomeColor);
        doc.roundedRect(barTrackX, incBarY, incW, 4.2, 1.5, 1.5, 'F');
      }
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(formatINR(totalInc), margin + contentW - 6, incBarY + 3.2, { align: 'right' });

      // Expense Bar
      const expBarY = cursorY + 26.5;
      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...PALETTE.primaryText);
      doc.text('Expenses', margin + 6, expBarY + 3.2);
      doc.setFillColor(...PALETTE.background);
      doc.roundedRect(barTrackX, expBarY, barTrackW, 4.2, 1.5, 1.5, 'F');
      const expW = Math.max(totalExp > 0 ? 3 : 0, (totalExp / maxVal) * barTrackW);
      if (expW > 0) {
        doc.setFillColor(...PALETTE.expenseColor);
        doc.roundedRect(barTrackX, expBarY, expW, 4.2, 1.5, 1.5, 'F');
      }
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(formatINR(totalExp), margin + contentW - 6, expBarY + 3.2, { align: 'right' });
    }

    cursorY += iveH + 8;

    // =========================================================================
    // 5. SAVINGS GOAL PROGRESS SECTION
    // =========================================================================
    ensureSpace(26);
    drawSectionHeading(
      doc,
      fontFamily,
      'Savings Goal Progress',
      `Total Savings: ${formatINR(totalSav)}  |  ${savings.length} Active Goal${savings.length === 1 ? '' : 's'}`,
      margin,
      cursorY,
      contentW
    );
    cursorY += 3.5;

    if (savings.length === 0) {
      doc.setFillColor(...PALETTE.background);
      doc.setDrawColor(...PALETTE.border);
      doc.setLineWidth(0.25);
      doc.roundedRect(margin, cursorY, contentW, 18, 2.5, 2.5, 'FD');
      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(
        `No active savings goals configured. Verified total savings: ${formatINR(totalSav)}.`,
        margin + 6,
        cursorY + 10.5
      );
      cursorY += 24;
    } else {
      const validGoals = savings.filter(
        (g) => g && g.name && Number.isFinite(Number(g.targetAmount)) && Number(g.targetAmount) > 0
      );

      if (validGoals.length === 0) {
        doc.setFillColor(...PALETTE.background);
        doc.setDrawColor(...PALETTE.border);
        doc.setLineWidth(0.25);
        doc.roundedRect(margin, cursorY, contentW, 20, 2.5, 2.5, 'FD');
        doc.setFont(fontFamily, 'normal');
        doc.setFontSize(8);
        doc.setTextColor(...PALETTE.secondaryText);
        doc.text(
          `Goal-level target details are unavailable. Verified total savings: ${formatINR(totalSav)} across ${savings.length} active goal(s).`,
          margin + 6,
          cursorY + 11.5
        );
        cursorY += 26;
      } else {
        validGoals.forEach((goal) => {
          const goalH = 16.5;
          ensureSpace(goalH + 3);

          const target = Number(goal.targetAmount) || 0;
          const saved = Number(goal.currentAmount) || 0;
          const rem = Math.max(0, target - saved);
          const pct = target > 0 ? Math.min(100, (saved / target) * 100) : 0;

          doc.setFillColor(...PALETTE.background);
          doc.setDrawColor(...PALETTE.border);
          doc.setLineWidth(0.2);
          doc.roundedRect(margin, cursorY, contentW, goalH, 2, 2, 'FD');

          // Goal Name & Percentage
          doc.setFont(fontFamily, 'bold');
          doc.setFontSize(8.2);
          doc.setTextColor(...PALETTE.primaryText);
          doc.text(String(goal.name), margin + 4.5, cursorY + 5.5);

          doc.setFont(fontFamily, 'bold');
          doc.setFontSize(8);
          doc.setTextColor(...PALETTE.primaryGreen);
          doc.text(`${pct.toFixed(1)}%`, margin + contentW - 4.5, cursorY + 5.5, { align: 'right' });

          // Progress bar
          const barX = margin + 4.5;
          const barW = contentW - 9;
          const barY = cursorY + 7.5;
          doc.setFillColor(...PALETTE.lightGreen);
          doc.roundedRect(barX, barY, barW, 2.8, 1.2, 1.2, 'F');
          const fillW = pct > 0 ? Math.max(2.5, (pct / 100) * barW) : 0;
          if (fillW > 0) {
            doc.setFillColor(...PALETTE.primaryGreen);
            doc.roundedRect(barX, barY, fillW, 2.8, 1.2, 1.2, 'F');
          }

          // Saved / Remaining / Target row
          doc.setFont(fontFamily, 'normal');
          doc.setFontSize(6.8);
          doc.setTextColor(...PALETTE.secondaryText);
          doc.text(`Saved: ${formatINR(saved)}`, barX, cursorY + 14);
          doc.text(`Remaining: ${formatINR(rem)}`, barX + barW / 2, cursorY + 14, { align: 'center' });
          doc.text(`Target: ${formatINR(target)}`, barX + barW, cursorY + 14, { align: 'right' });

          cursorY += goalH + 2.5;
        });
        cursorY += 4.5;
      }
    }

    // =========================================================================
    // 6. TRANSACTION HISTORY TABLE (Adaptive Page 2 / Multi-Page)
    // =========================================================================
    if (cursorY > pageHeight - 75) {
      doc.addPage();
      drawContinuationBar(doc, fontFamily, periodLabel, pageWidth, margin);
      cursorY = 20;
    } else {
      ensureSpace(32);
    }

    drawSectionHeading(
      doc,
      fontFamily,
      'Transaction History',
      `${expenses.length} Record${expenses.length === 1 ? '' : 's'}`,
      margin,
      cursorY,
      contentW
    );
    cursorY += 3.5;

    const tableRows =
      expenses.length > 0
        ? expenses.map((exp) => {
            const txType = String(exp.type || 'expense').toLowerCase();
            const prefix = txType === 'income' || txType === 'credit' ? '+ ' : '';
            return [
              exp.date
                ? new Date(exp.date).toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })
                : '-',
              exp.category || 'General',
              exp.description || 'Expense entry',
              exp.paymentMethod || 'UPI / Online',
              `${prefix}${formatINR(exp.amount)}`,
            ];
          })
        : [['No expense records found for this period.', '', '', '', '']];

    doc.autoTable({
      startY: cursorY,
      head: [['Date', 'Category', 'Description', 'Payment Method', 'Amount']],
      body: tableRows,
      theme: 'plain',
      styles: {
        font: fontFamily,
        fontSize: 7.8,
        textColor: PALETTE.primaryText,
        cellPadding: { top: 3, bottom: 3, left: 2.8, right: 2.8 },
        lineColor: PALETTE.tableBorder,
        lineWidth: 0.15,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: PALETTE.darkGreen,
        textColor: PALETTE.white,
        font: fontFamily,
        fontStyle: 'bold',
        fontSize: 8.2,
        cellPadding: { top: 3.4, bottom: 3.4, left: 2.8, right: 2.8 },
      },
      alternateRowStyles: {
        fillColor: PALETTE.background,
      },
      columnStyles: {
        0: { cellWidth: 25 },
        1: { cellWidth: 32 },
        2: { cellWidth: 66 },
        3: { cellWidth: 29 },
        4: { cellWidth: 30, halign: 'right', font: fontFamily, fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 4 && expenses.length > 0) {
          const valStr = String(data.cell.raw || '');
          if (valStr.startsWith('+')) {
            data.cell.styles.textColor = PALETTE.incomeColor;
          } else {
            data.cell.styles.textColor = PALETTE.primaryText;
          }
        }
      },
      margin: { left: margin, right: margin, top: 20, bottom: 20 },
      showHead: 'everyPage',
    });

    // =========================================================================
    // 7. DIGITAL VERIFICATION CERTIFICATE
    // =========================================================================
    cursorY = doc.lastAutoTable.finalY + 7;
    const certH = signature ? 46 : 34;
    ensureSpace(certH);

    // Certificate Card
    doc.setFillColor(...PALETTE.lightGreen);
    doc.setDrawColor(...PALETTE.primaryGreen);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, cursorY, contentW, certH, 2.5, 2.5, 'FD');

    // Left dark green accent bar
    doc.setFillColor(...PALETTE.darkGreen);
    doc.roundedRect(margin, cursorY, 3.2, certH, 1.2, 1.2, 'F');

    // Verification Seal Badge
    const sealX = margin + 10.5;
    const sealY = cursorY + 8.5;
    doc.setFillColor(...PALETTE.primaryGreen);
    doc.circle(sealX, sealY, 4, 'F');
    doc.setDrawColor(...PALETTE.white);
    doc.setLineWidth(0.55);
    doc.line(sealX - 1.5, sealY, sealX - 0.3, sealY + 1.2);
    doc.line(sealX - 0.3, sealY + 1.2, sealX + 1.8, sealY - 1.3);

    // Certificate Headings
    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...PALETTE.darkGreen);
    doc.text(
      signature ? 'Digitally Verified Financial Statement' : 'Statement Not Digitally Signed',
      margin + 17,
      cursorY + 7.5
    );

    doc.setFont(fontFamily, 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...PALETTE.primaryGreen);
    doc.text('RupeeRise Financial Verification Seal', margin + 17, cursorY + 12);

    const textMaxW = signature ? contentW - 52 : contentW - 22;
    doc.setFont(fontFamily, 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...PALETTE.secondaryText);
    const certDesc = doc.splitTextToSize(
      signature
        ? 'Signed server-side with an X.509 digital certificate (RSA-SHA256). Scan the QR code to verify authenticity and financial integrity online.'
        : 'This statement was generated by RupeeRise without server-side signing (signing service unavailable). Regenerate when connected for online verification.',
      textMaxW
    );
    doc.text(certDesc, margin + 17, cursorY + 16.5);

    if (signature) {
      const algoLabel = String(signature.algorithm || 'sha256').toUpperCase();
      const signedAt = new Date(signature.issuedAt).toLocaleString('en-IN');
      const detailLines = [
        `Document ID: ${reportId}   |   Algorithm: ${signature.scheme || algoLabel}   |   Signed: ${signedAt}`,
        `SHA-256 Digest (${algoLabel}): ${signature.hash}`,
        `Certificate SHA-256 Fingerprint: ${shortFingerprint(signature.certFingerprint)}`,
        `Signed Financial Total: ${formatINR(signature.total || 0)} across ${signature.count} transaction(s)`,
      ];

      doc.setFont(fontFamily, 'normal');
      doc.setFontSize(6);
      doc.setTextColor(...PALETTE.primaryText);
      let dY = cursorY + 25.5;
      detailLines.forEach((line) => {
        const wrapped = doc.splitTextToSize(line, textMaxW);
        doc.text(wrapped, margin + 8, dY);
        dY += 3.8 * wrapped.length;
      });

      // Real QR code pointing to the public verification endpoint
      const verifyUrl = buildVerifyUrl(signature.docId, signature.hash);
      const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
        width: 260,
        margin: 1,
        color: { dark: '#103D2B', light: '#FFFFFF' },
      });
      const qrSize = 25;
      const qrX = margin + contentW - qrSize - 6;
      const qrY = cursorY + 6;

      doc.setFillColor(...PALETTE.white);
      doc.setDrawColor(...PALETTE.border);
      doc.roundedRect(qrX - 1.5, qrY - 1.5, qrSize + 3, qrSize + 3, 1.5, 1.5, 'FD');
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(6);
      doc.setTextColor(...PALETTE.darkGreen);
      doc.text('Scan to verify', qrX + qrSize / 2, qrY + qrSize + 5, { align: 'center' });
    }

    // =========================================================================
    // 8. MULTI-PAGE FOOTER WITH TAGLINE & PAGE NUMBERS
    // =========================================================================
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      if (i > 1) {
        drawContinuationBar(doc, fontFamily, periodLabel, pageWidth, margin);
      }

      doc.setDrawColor(...PALETTE.border);
      doc.setLineWidth(0.25);
      doc.line(margin, pageHeight - 11.5, pageWidth - margin, pageHeight - 11.5);

      doc.setFont(fontFamily, 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(...PALETTE.primaryGreen);
      doc.text('RupeeRise', margin, pageHeight - 6.8);

      const brandW = doc.getTextWidth('RupeeRise');
      doc.setFont(fontFamily, 'normal');
      doc.setTextColor(...PALETTE.secondaryText);
      doc.text(` — ${TAGLINE}`, margin + brandW, pageHeight - 6.8);

      doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6.8, { align: 'right' });
    }

    const periodSlug = periodLabel.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const filename = `RupeeRise_Statement_${periodSlug}_${reportId}.pdf`;
    doc.save(filename);
  } catch (err) {
    console.error('Error generating Premium PDF:', err);
    throw err;
  }
}

/**
 * Universal report exporter (PDF, Excel, CSV)
 */
export async function downloadReport(type, options = {}) {
  if (type === 'pdf') {
    await generatePremiumPDF(options);
    return;
  }

  const expenses = options.expenses || [];

  if (type === 'csv') {
    const headers = ['Date', 'Category', 'Description', 'Payment Method', 'Amount (INR)'];
    const rows = expenses.map((e) => [
      e.date ? new Date(e.date).toLocaleDateString('en-IN') : '',
      `"${String(e.category || 'Other').replace(/"/g, '""')}"`,
      `"${String(e.description || '').replace(/"/g, '""')}"`,
      `"${String(e.paymentMethod || 'UPI').replace(/"/g, '""')}"`,
      Number(e.amount || 0).toFixed(2),
    ]);
    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RupeeRise_Expense_Report_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();
    return;
  }

  const params = new URLSearchParams();
  if (options.startDate) params.set('startDate', options.startDate);
  if (options.endDate) params.set('endDate', options.endDate);
  const queryStr = params.toString() ? `?${params.toString()}` : '';

  let token = localStorage.getItem('token') || '';
  try {
    const user = firebase.auth().currentUser;
    if (user) {
      token = await user.getIdToken();
      localStorage.setItem('token', token);
    }
  } catch {
    // Ignore auth refresh failure
  }

  try {
    const res = await fetch(`/api/reports/excel${queryStr}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.ok) {
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `RupeeRise_Expense_Report_${Date.now()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      a.remove();
      return;
    }
  } catch (err) {
    console.warn('Backend excel route failed, using client-side export fallback:', err);
  }

  const headers = ['Date', 'Category', 'Description', 'Payment Method', 'Amount (INR)'];
  const rows = expenses.map((e) => [
    e.date ? new Date(e.date).toLocaleDateString('en-IN') : '',
    `"${String(e.category || 'Other').replace(/"/g, '""')}"`,
    `"${String(e.description || '').replace(/"/g, '""')}"`,
    `"${String(e.paymentMethod || 'UPI').replace(/"/g, '""')}"`,
    Number(e.amount || 0).toFixed(2),
  ]);
  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `RupeeRise_Expense_Report_${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  a.remove();
}
