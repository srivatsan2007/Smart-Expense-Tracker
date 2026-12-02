// Central client-side metadata, defaults, layout presets, and WCAG contrast helpers
// Strictly mirrors backend/services/preferencesService.js allowlists.

export const ACCENT_PRESETS = {
  'rupeerise-green': { id: 'rupeerise-green', label: 'RupeeRise Green', hex: '#426343', hover: '#2F4F32', darkHex: '#80A66A' },
  'olive-green':     { id: 'olive-green',     label: 'Dark Olive',      hex: '#24372D', hover: '#1A2921', darkHex: '#6F997A' },
  'blue':            { id: 'blue',            label: 'Fintech Blue',    hex: '#2563EB', hover: '#1D4ED8', darkHex: '#60A5FA' },
  'purple':          { id: 'purple',          label: 'Royal Purple',    hex: '#7C3AED', hover: '#6D28D9', darkHex: '#A78BFA' },
  'custom':          { id: 'custom',          label: 'Custom Color',    hex: '#426343', hover: '#2F4F32', darkHex: '#80A66A' },
};

export const LAYOUT_PRESETS = [
  {
    id: 'compact',
    label: 'Compact Layout',
    desc: 'Dense 4-column summary strip and compact chart spacing to see more data at once.',
    columns: 4,
  },
  {
    id: 'comfortable',
    label: 'Comfortable Layout',
    desc: 'Balanced RupeeRise spacing with clear visual hierarchy across KPIs, charts, and lists.',
    columns: 'auto',
  },
  {
    id: 'wide-analytics',
    label: 'Wide Analytics Layout',
    desc: 'Prioritizes full-width trend, cash flow, and category analytics up front.',
    columns: 'auto',
  },
  {
    id: 'custom',
    label: 'Custom Layout',
    desc: 'Full control over widget visibility, drag-and-drop ordering, sizes, and grid columns.',
    columns: 'auto',
  },
];

export const COLUMN_OPTIONS = [
  { id: 'auto', label: 'Adaptive (12-Col)' },
  { id: 2, label: '2 Columns' },
  { id: 3, label: '3 Columns' },
  { id: 4, label: '4 Columns' },
];

export const SIZE_LABELS = {
  sm: 'Small',
  md: 'Medium',
  lg: 'Large',
  full: 'Full Width',
};

export const WIDGET_CATALOG = [
  // FINANCIAL SUMMARY
  {
    id: 'total-balance',
    category: 'summary',
    categoryLabel: 'Financial Summary',
    title: 'Total Balance',
    description: 'Net balance across your recorded income and expenses.',
    iconName: 'Wallet',
    defaultVisible: true,
    defaultSize: 'sm',
    supportedSizes: ['sm', 'md'],
    previewMetric: '₹28,450',
    previewTag: 'Net Worth',
  },
  {
    id: 'monthly-income',
    category: 'summary',
    categoryLabel: 'Financial Summary',
    title: 'Monthly Income',
    description: 'Total salary and incoming funds logged this month.',
    iconName: 'IndianRupee',
    defaultVisible: true,
    defaultSize: 'sm',
    supportedSizes: ['sm', 'md'],
    previewMetric: '₹75,000',
    previewTag: 'Income',
  },
  {
    id: 'monthly-expenses',
    category: 'summary',
    categoryLabel: 'Financial Summary',
    title: 'Monthly Expenses',
    description: 'Cumulative expenses tracked in the current month.',
    iconName: 'Receipt',
    defaultVisible: true,
    defaultSize: 'sm',
    supportedSizes: ['sm', 'md'],
    previewMetric: '₹46,550',
    previewTag: 'Spent',
  },
  {
    id: 'remaining-balance',
    category: 'summary',
    categoryLabel: 'Financial Summary',
    title: 'Remaining Balance',
    description: 'Live monthly surplus or deficit against monthly income.',
    iconName: 'PiggyBank',
    defaultVisible: false,
    defaultSize: 'sm',
    supportedSizes: ['sm', 'md'],
    previewMetric: '₹28,450',
    previewTag: 'Surplus',
  },
  {
    id: 'savings-rate',
    category: 'summary',
    categoryLabel: 'Financial Summary',
    title: 'Savings Rate',
    description: 'Percentage of monthly income retained after expenses.',
    iconName: 'TrendingUp',
    defaultVisible: true,
    defaultSize: 'sm',
    supportedSizes: ['sm', 'md'],
    previewMetric: '37.9%',
    previewTag: 'Healthy',
  },

  // ANALYTICS
  {
    id: 'spending-trend',
    category: 'analytics',
    categoryLabel: 'Analytics',
    title: 'Monthly Spending Trend',
    description: 'Interactive bar chart comparing monthly expenses (ALL / 6M / 3M).',
    iconName: 'TrendingUp',
    defaultVisible: true,
    defaultSize: 'lg',
    supportedSizes: ['md', 'lg', 'full'],
    previewMetric: 'Bar Chart',
    previewTag: 'Trend',
  },
  {
    id: 'expenses-by-category',
    category: 'analytics',
    categoryLabel: 'Analytics',
    title: 'Expenses by Category',
    description: 'Doughnut distribution showing top spending categories and share.',
    iconName: 'PieChartIcon',
    defaultVisible: true,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg'],
    previewMetric: 'Donut Chart',
    previewTag: 'Breakdown',
  },
  {
    id: 'cash-flow',
    category: 'analytics',
    categoryLabel: 'Analytics',
    title: 'Cash Flow',
    description: 'Side-by-side comparison of Income vs Expenses across months.',
    iconName: 'ArrowUpDown',
    defaultVisible: false,
    defaultSize: 'lg',
    supportedSizes: ['md', 'lg', 'full'],
    previewMetric: 'In vs Out',
    previewTag: 'Cash Flow',
  },
  {
    id: 'budget-progress',
    category: 'analytics',
    categoryLabel: 'Analytics',
    title: 'Monthly Budget',
    description: 'Real-time monthly spending progress bar against your budget cap.',
    iconName: 'Target',
    defaultVisible: true,
    defaultSize: 'full',
    supportedSizes: ['md', 'lg', 'full'],
    previewMetric: '64% Used',
    previewTag: 'Budget Cap',
  },

  // PERSONAL FINANCE
  {
    id: 'upcoming-bills',
    category: 'personal',
    categoryLabel: 'Personal Finance',
    title: 'Upcoming Bills',
    description: 'Overdue and approaching bill reminders with due dates and amounts.',
    iconName: 'CalendarCheck',
    defaultVisible: true,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg'],
    previewMetric: 'Due Soon',
    previewTag: 'Bills',
  },
  {
    id: 'recent-transactions',
    category: 'personal',
    categoryLabel: 'Personal Finance',
    title: 'Recent Transactions',
    description: 'Latest expenses and income credits sorted chronologically.',
    iconName: 'Receipt',
    defaultVisible: true,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg'],
    previewMetric: '5 Recent',
    previewTag: 'Ledger',
  },
  {
    id: 'savings-goals',
    category: 'personal',
    categoryLabel: 'Personal Finance',
    title: 'Savings Goals',
    description: 'Active savings milestones, saved vs target progress indicators.',
    iconName: 'Target',
    defaultVisible: true,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg'],
    previewMetric: 'Goals',
    previewTag: 'Progress',
  },
  {
    id: 'smart-insights',
    category: 'personal',
    categoryLabel: 'Personal Finance',
    title: 'Smart Insights',
    description: 'Data-driven observations from your live expenses, bills, and savings.',
    iconName: 'Sparkles',
    defaultVisible: true,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg', 'full'],
    previewMetric: 'Live Tips',
    previewTag: 'Insights',
  },

  // TOOLS
  {
    id: 'quick-actions',
    category: 'tools',
    categoryLabel: 'Tools',
    title: 'Quick Actions',
    description: 'One-click buttons for New Expense, Add Bill, Record Salary, and Reports.',
    iconName: 'Plus',
    defaultVisible: true,
    defaultSize: 'full',
    supportedSizes: ['md', 'lg', 'full'],
    previewMetric: '4 Actions',
    previewTag: 'Shortcuts',
  },
  {
    id: 'upi-summary',
    category: 'tools',
    categoryLabel: 'Tools',
    title: 'UPI Summary',
    description: 'Live count and totals of your tracked UPI payment references.',
    iconName: 'Smartphone',
    defaultVisible: false,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg'],
    previewMetric: 'UPI Ledger',
    previewTag: 'References',
  },
  {
    id: 'monthly-history',
    category: 'tools',
    categoryLabel: 'Tools',
    title: 'Monthly Reports & History',
    description: 'Archived previous months with income, spending, balance, and PDF links.',
    iconName: 'Archive',
    defaultVisible: false,
    defaultSize: 'md',
    supportedSizes: ['sm', 'md', 'lg'],
    previewMetric: 'Archives',
    previewTag: 'PDF / Excel',
  },
];

export const WIDGET_BY_ID = Object.fromEntries(WIDGET_CATALOG.map((w) => [w.id, w]));

export const NAV_GROUPS = [
  { id: 'personal', label: 'Personal Finance' },
  { id: 'tools', label: 'Tools & References' },
  { id: 'settings', label: 'Settings' },
];

export const NAV_CATALOG = [
  { id: 'dashboard',        path: 'dashboard',        label: 'Dashboard',        group: 'personal', iconName: 'LayoutDashboard', essential: true },
  { id: 'calendar',         path: 'calendar',         label: 'Calendar',         group: 'personal', iconName: 'Calendar',        essential: false },
  { id: 'expenses',         path: 'expenses',         label: 'Expenses',         group: 'personal', iconName: 'Receipt',         essential: true },
  { id: 'salary',           path: 'salary',           label: 'Income & Salary',  group: 'personal', iconName: 'Wallet',          essential: false },
  { id: 'bills',            path: 'bills',            label: 'Bills',            group: 'personal', iconName: 'CalendarCheck',   essential: false },
  { id: 'savings-goals',    path: 'savings-goals',    label: 'Savings Goals',    group: 'personal', iconName: 'Target',          essential: false },
  { id: 'history',          path: 'history',          label: 'Monthly History',  group: 'personal', iconName: 'Archive',         essential: false },
  { id: 'reports',          path: 'reports',          label: 'Reports',          group: 'personal', iconName: 'FileText',        essential: false },
  { id: 'upi-transactions', path: 'upi-transactions', label: 'UPI References',   group: 'tools',    iconName: 'Smartphone',      essential: false },
  { id: 'settings',         path: 'settings',         label: 'Settings',         group: 'settings', iconName: 'Settings',        essential: true },
  { id: 'personalization',  path: 'personalization',  label: 'Personalization',  group: 'settings', iconName: 'Sparkles',        essential: true },
];

export const NAV_BY_ID = Object.fromEntries(NAV_CATALOG.map((n) => [n.id, n]));

export const DEFAULT_PREFERENCES = {
  schemaVersion: 1,
  dashboard: {
    layoutPreset: 'comfortable',
    columns: 'auto',
    widgets: WIDGET_CATALOG.map((w, idx) => ({
      id: w.id,
      visible: w.defaultVisible,
      size: w.defaultSize,
      order: idx,
    })),
  },
  sidebar: {
    defaultState: 'expanded',
    collapsedGroups: [],
    items: NAV_CATALOG.map((n, idx) => ({
      id: n.id,
      visible: true,
      pinned: false,
      order: idx,
    })),
  },
  appearance: {
    theme: 'light',
    accent: 'rupeerise-green',
    customAccent: '#426343',
    cardStyle: 'rounded',
    spacing: 'comfortable',
    typography: 'default',
    animations: 'enabled',
  },
  deviceOverrides: {
    desktop: { columns: null, sidebarState: null },
    tablet: { columns: null, sidebarState: 'collapsed' },
  },
};

// Apply a preset layout cleanly to a widget list
export function applyLayoutPresetToDashboard(presetId, currentDashboard) {
  const baseWidgets = WIDGET_CATALOG.map((spec, idx) => {
    const existing = currentDashboard?.widgets?.find((w) => w.id === spec.id);
    return {
      id: spec.id,
      visible: existing ? existing.visible : spec.defaultVisible,
      size: existing ? existing.size : spec.defaultSize,
      order: existing ? existing.order : idx,
    };
  });

  if (presetId === 'compact') {
    const compactShow = new Set([
      'total-balance', 'monthly-income', 'monthly-expenses', 'savings-rate',
      'quick-actions', 'spending-trend', 'expenses-by-category',
      'upcoming-bills', 'recent-transactions', 'savings-goals',
    ]);
    return {
      layoutPreset: 'compact',
      columns: 4,
      widgets: baseWidgets.map((w) => ({
        ...w,
        visible: compactShow.has(w.id),
        size: w.id === 'spending-trend' || w.id === 'expenses-by-category' || w.id === 'upcoming-bills' || w.id === 'recent-transactions'
          ? 'md'
          : w.id === 'quick-actions'
          ? 'full'
          : WIDGET_BY_ID[w.id]?.defaultSize || w.size,
      })),
    };
  }

  if (presetId === 'wide-analytics') {
    const wideOrder = [
      'total-balance', 'monthly-income', 'monthly-expenses', 'savings-rate',
      'spending-trend', 'cash-flow', 'expenses-by-category', 'budget-progress',
      'smart-insights', 'upcoming-bills', 'recent-transactions', 'savings-goals',
      'quick-actions', 'upi-summary', 'monthly-history', 'remaining-balance',
    ];
    const rank = Object.fromEntries(wideOrder.map((id, i) => [id, i]));
    return {
      layoutPreset: 'wide-analytics',
      columns: 'auto',
      widgets: [...baseWidgets]
        .sort((a, b) => (rank[a.id] ?? 99) - (rank[b.id] ?? 99))
        .map((w, idx) => ({
          ...w,
          order: idx,
          visible: [
            'total-balance', 'monthly-income', 'monthly-expenses', 'savings-rate',
            'spending-trend', 'cash-flow', 'expenses-by-category', 'budget-progress',
            'smart-insights', 'upcoming-bills', 'recent-transactions',
          ].includes(w.id),
          size: w.id === 'spending-trend' ? 'full' : w.id === 'cash-flow' ? 'lg' : w.id === 'expenses-by-category' ? 'md' : WIDGET_BY_ID[w.id]?.defaultSize || w.size,
        })),
    };
  }

  if (presetId === 'comfortable') {
    return {
      layoutPreset: 'comfortable',
      columns: 'auto',
      widgets: WIDGET_CATALOG.map((spec, idx) => ({
        id: spec.id,
        visible: spec.defaultVisible,
        size: spec.defaultSize,
        order: idx,
      })),
    };
  }

  // 'custom' preserves existing widget visibility/order/sizes
  return {
    layoutPreset: 'custom',
    columns: currentDashboard?.columns || 'auto',
    widgets: baseWidgets,
  };
}

// Color utilities for WCAG accessible contrast on custom accent
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  if (!m) return { r: 66, g: 99, b: 67 };
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

export function darkenHex(hex, factor = 0.22) {
  const { r, g, b } = hexToRgb(hex);
  const d = (v) => Math.max(0, Math.round(v * (1 - factor))).toString(16).padStart(2, '0');
  return `#${d(r)}${d(g)}${d(b)}`;
}

export function getAccessibleContrast(hex) {
  const { r, g, b } = hexToRgb(hex);
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  // White has lum = 1.0, #14221B has lum ~ 0.015
  const contrastWhite = 1.05 / (lum + 0.05);
  return contrastWhite >= 4.5 ? '#FFFFFF' : '#14221B';
}
