/**
 * RupeeRise PDF Analytics & Chart Helpers
 * Renders crisp high-DPI Canvas charts (data URLs) and computes period-accurate
 * financial metrics for the RupeeRise Personal Finance Statement PDF.
 */

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const CHART_COLORS = [
  '#176B45', // Primary Green
  '#3478C8', // Savings Blue
  '#E56B5F', // Coral Expense
  '#16A36A', // Emerald Income
  '#D97706', // Amber
  '#0D9488', // Teal
  '#6366F1', // Indigo
  '#8B5CF6', // Violet
  '#66756C', // Muted Slate
];

/**
 * Formats a numeric value using Indian Rupee grouping (e.g. ₹1,00,000.00).
 * Always uses Unicode U+20B9 when `useUnicodeSymbol` is true.
 */
export function formatIndianCurrency(val, useUnicodeSymbol = true) {
  const num = Number(val);
  const safeNum = Number.isFinite(num) ? num : 0;
  const isNegative = safeNum < 0;
  const absNum = Math.abs(safeNum);
  const [intPart, decPart] = absNum.toFixed(2).split('.');

  let lastThree = intPart.slice(-3);
  const otherNumbers = intPart.slice(0, -3);
  if (otherNumbers !== '') {
    lastThree = `,${lastThree}`;
  }
  const formattedInt = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + lastThree;
  const symbol = useUnicodeSymbol ? '\u20B9' : 'Rs. ';
  return `${isNegative ? '-' : ''}${symbol}${formattedInt}.${decPart}`;
}

/**
 * Resolves the budget month name and year from report options.
 */
export function resolveBudgetPeriod(startDate, endDate) {
  const ref = startDate ? new Date(startDate) : endDate ? new Date(endDate) : new Date();
  const valid = Number.isNaN(ref.getTime()) ? new Date() : ref;
  return {
    month: MONTH_NAMES[valid.getMonth()],
    year: valid.getFullYear(),
  };
}

/**
 * Filters salary records to those whose (month, year) overlaps [startDate, endDate].
 * If no date bounds are provided, returns all salary records.
 */
export function filterSalariesByPeriod(salaries = [], startDate, endDate) {
  if (!Array.isArray(salaries)) return [];
  const hasStart = Boolean(startDate);
  const hasEnd = Boolean(endDate);
  if (!hasStart && !hasEnd) return salaries;

  const sBound = hasStart ? new Date(startDate) : null;
  const eBound = hasEnd ? new Date(endDate) : null;
  if (sBound && !Number.isNaN(sBound.getTime())) sBound.setHours(0, 0, 0, 0);
  if (eBound && !Number.isNaN(eBound.getTime())) eBound.setHours(23, 59, 59, 999);

  return salaries.filter((sal) => {
    const mIdx = MONTH_NAMES.findIndex(
      (m) => m.toLowerCase() === String(sal.month || '').trim().toLowerCase()
    );
    const yr = Number(sal.year);
    if (mIdx === -1 || !Number.isFinite(yr)) return false;

    const monthStart = new Date(yr, mIdx, 1, 0, 0, 0, 0);
    const monthEnd = new Date(yr, mIdx + 1, 0, 23, 59, 59, 999);

    if (sBound && !Number.isNaN(sBound.getTime()) && monthEnd < sBound) return false;
    if (eBound && !Number.isNaN(eBound.getTime()) && monthStart > eBound) return false;
    return true;
  });
}

/**
 * Aggregates expenses by category from actual transaction records.
 * Never fabricates categories; a single-category dataset produces one 100% entry.
 */
export function aggregateExpensesByCategory(expenses = []) {
  const totals = new Map();
  let grandTotal = 0;

  expenses.forEach((exp) => {
    const amt = Number(exp.amount) || 0;
    if (amt <= 0) return;
    const cat = String(exp.category || 'Uncategorized').trim() || 'Uncategorized';
    totals.set(cat, (totals.get(cat) || 0) + amt);
    grandTotal += amt;
  });

  const sorted = Array.from(totals.entries())
    .map(([category, amount], idx) => ({
      category,
      amount,
      percentage: grandTotal > 0 ? (amount / grandTotal) * 100 : 0,
      color: CHART_COLORS[idx % CHART_COLORS.length],
    }))
    .sort((a, b) => b.amount - a.amount)
    .map((item, idx) => ({
      ...item,
      color: CHART_COLORS[idx % CHART_COLORS.length],
    }));

  return {
    categories: sorted,
    totalAmount: grandTotal,
    highestCategory: sorted.length > 0 ? sorted[0] : null,
  };
}

/**
 * Renders a high-DPI Donut Chart onto an offscreen canvas and returns a PNG Data URL.
 * Returns null if Canvas is unavailable (e.g. non-DOM environment) or no data exists.
 */
export function renderExpenseDonutChart(categories, totalAmount, centerLabel = 'Total Spent', formattedTotal = '') {
  if (typeof document === 'undefined' || !Array.isArray(categories) || categories.length === 0 || totalAmount <= 0) {
    return null;
  }

  const size = 480;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.42;
  const innerR = size * 0.27;

  ctx.clearRect(0, 0, size, size);

  if (categories.length === 1) {
    // Single category = full 360 degree ring (100%)
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.arc(cx, cy, innerR, Math.PI * 2, 0, true);
    ctx.closePath();
    ctx.fillStyle = categories[0].color;
    ctx.fill();
  } else {
    let startAngle = -Math.PI / 2;
    const gapAngle = 0.025; // subtle white gap between slices

    categories.forEach((cat) => {
      const sliceAngle = (cat.amount / totalAmount) * (Math.PI * 2);
      const drawAngle = Math.max(0.01, sliceAngle - gapAngle);
      const endAngle = startAngle + drawAngle;

      ctx.beginPath();
      ctx.arc(cx, cy, outerR, startAngle, endAngle);
      ctx.arc(cx, cy, innerR, endAngle, startAngle, true);
      ctx.closePath();
      ctx.fillStyle = cat.color;
      ctx.fill();

      startAngle += sliceAngle;
    });
  }

  // Center text
  ctx.fillStyle = '#66756C';
  ctx.font = '600 22px "Noto Sans", "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(centerLabel.toUpperCase(), cx, cy - 18);

  ctx.fillStyle = '#202B25';
  const totalText = formattedTotal || formatIndianCurrency(totalAmount, true);
  const fontSize = totalText.length > 13 ? 28 : totalText.length > 10 ? 32 : 36;
  ctx.font = `700 ${fontSize}px "Noto Sans", "Segoe UI", Arial, sans-serif`;
  ctx.fillText(totalText, cx, cy + 16);

  return canvas.toDataURL('image/png');
}
