'use strict';

const { admin } = require('../db');

const COLLECTION = 'userPreferences';
const SCHEMA_VERSION = 1;

// Supported dashboard widgets (strictly backed by real existing RupeeRise features)
const WIDGET_SPECS = {
  'total-balance':      { group: 'summary',   defaultSize: 'sm',   supportedSizes: ['sm', 'md'],             defaultVisible: true },
  'monthly-income':     { group: 'summary',   defaultSize: 'sm',   supportedSizes: ['sm', 'md'],             defaultVisible: true },
  'monthly-expenses':   { group: 'summary',   defaultSize: 'sm',   supportedSizes: ['sm', 'md'],             defaultVisible: true },
  'remaining-balance':  { group: 'summary',   defaultSize: 'sm',   supportedSizes: ['sm', 'md'],             defaultVisible: false },
  'savings-rate':       { group: 'summary',   defaultSize: 'sm',   supportedSizes: ['sm', 'md'],             defaultVisible: true },
  'spending-trend':     { group: 'analytics', defaultSize: 'lg',   supportedSizes: ['md', 'lg', 'full'],     defaultVisible: true },
  'expenses-by-category': { group: 'analytics', defaultSize: 'md', supportedSizes: ['sm', 'md', 'lg'],       defaultVisible: true },
  'cash-flow':          { group: 'analytics', defaultSize: 'lg',   supportedSizes: ['md', 'lg', 'full'],     defaultVisible: false },
  'budget-progress':    { group: 'analytics', defaultSize: 'full', supportedSizes: ['md', 'lg', 'full'],     defaultVisible: true },
  'quick-actions':      { group: 'tools',     defaultSize: 'full', supportedSizes: ['md', 'lg', 'full'],     defaultVisible: true },
  'upcoming-bills':     { group: 'personal',  defaultSize: 'md',   supportedSizes: ['sm', 'md', 'lg'],       defaultVisible: true },
  'recent-transactions':{ group: 'personal',  defaultSize: 'md',   supportedSizes: ['sm', 'md', 'lg'],       defaultVisible: true },
  'savings-goals':      { group: 'personal',  defaultSize: 'md',   supportedSizes: ['sm', 'md', 'lg'],       defaultVisible: true },
  'smart-insights':     { group: 'personal',  defaultSize: 'md',   supportedSizes: ['sm', 'md', 'lg', 'full'], defaultVisible: true },
  'upi-summary':        { group: 'tools',     defaultSize: 'md',   supportedSizes: ['sm', 'md', 'lg'],       defaultVisible: false },
  'monthly-history':    { group: 'tools',     defaultSize: 'md',   supportedSizes: ['sm', 'md', 'lg'],       defaultVisible: false },
};

const DEFAULT_WIDGET_ORDER = [
  'total-balance',
  'monthly-income',
  'monthly-expenses',
  'savings-rate',
  'remaining-balance',
  'quick-actions',
  'budget-progress',
  'spending-trend',
  'expenses-by-category',
  'cash-flow',
  'upcoming-bills',
  'recent-transactions',
  'savings-goals',
  'smart-insights',
  'upi-summary',
  'monthly-history',
];

// Supported sidebar navigation items (locked essential routes stay accessible)
const NAV_SPECS = {
  'dashboard':        { group: 'personal', route: '/dashboard',        essential: true,  defaultVisible: true, defaultPinned: false },
  'calendar':         { group: 'personal', route: '/calendar',         essential: false, defaultVisible: true, defaultPinned: false },
  'expenses':         { group: 'personal', route: '/expenses',         essential: true,  defaultVisible: true, defaultPinned: false },
  'salary':           { group: 'personal', route: '/salary',           essential: false, defaultVisible: true, defaultPinned: false },
  'bills':            { group: 'personal', route: '/bills',            essential: false, defaultVisible: true, defaultPinned: false },
  'savings-goals':    { group: 'personal', route: '/savings-goals',    essential: false, defaultVisible: true, defaultPinned: false },
  'history':          { group: 'personal', route: '/history',          essential: false, defaultVisible: true, defaultPinned: false },
  'reports':          { group: 'personal', route: '/reports',          essential: false, defaultVisible: true, defaultPinned: false },
  'upi-transactions': { group: 'tools',    route: '/upi-transactions', essential: false, defaultVisible: true, defaultPinned: false },
  'settings':         { group: 'settings', route: '/settings',         essential: true,  defaultVisible: true, defaultPinned: false },
  'personalization':  { group: 'settings', route: '/personalization',  essential: true,  defaultVisible: true, defaultPinned: false },
};

const DEFAULT_NAV_ORDER = [
  'dashboard',
  'calendar',
  'expenses',
  'salary',
  'bills',
  'savings-goals',
  'history',
  'reports',
  'upi-transactions',
  'settings',
  'personalization',
];

const VALID_NAV_GROUPS = new Set(['personal', 'tools', 'settings']);
const VALID_LAYOUT_PRESETS = new Set(['compact', 'comfortable', 'wide-analytics', 'custom']);
const VALID_COLUMNS = new Set(['auto', 2, 3, 4]);
const VALID_SIZES = new Set(['sm', 'md', 'lg', 'full']);
const VALID_THEMES = new Set(['light', 'dark', 'system']);
const VALID_ACCENTS = new Set(['rupeerise-green', 'olive-green', 'blue', 'purple', 'custom']);
const VALID_CARD_STYLES = new Set(['rounded', 'compact', 'comfortable']);
const VALID_SPACING = new Set(['compact', 'comfortable']);
const VALID_TYPOGRAPHY = new Set(['small', 'default', 'large']);
const VALID_ANIMATIONS = new Set(['enabled', 'reduced', 'disabled']);
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function buildDefaultPreferences() {
  return {
    schemaVersion: SCHEMA_VERSION,
    dashboard: {
      layoutPreset: 'comfortable',
      columns: 'auto',
      widgets: DEFAULT_WIDGET_ORDER.map((id, idx) => ({
        id,
        visible: WIDGET_SPECS[id].defaultVisible,
        size: WIDGET_SPECS[id].defaultSize,
        order: idx,
      })),
    },
    sidebar: {
      defaultState: 'expanded',
      collapsedGroups: [],
      items: DEFAULT_NAV_ORDER.map((id, idx) => ({
        id,
        visible: NAV_SPECS[id].defaultVisible,
        pinned: NAV_SPECS[id].defaultPinned,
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
}

function sanitizeDashboard(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const layoutPreset = VALID_LAYOUT_PRESETS.has(src.layoutPreset) ? src.layoutPreset : fallback.layoutPreset;
  const rawCols = src.columns === 'auto' ? 'auto' : Number(src.columns);
  const columns = VALID_COLUMNS.has(rawCols) ? rawCols : fallback.columns;

  const seen = new Set();
  const widgets = [];
  const rawWidgets = Array.isArray(src.widgets) ? src.widgets : fallback.widgets;

  for (const w of rawWidgets) {
    if (!w || typeof w !== 'object' || !WIDGET_SPECS[w.id] || seen.has(w.id)) continue;
    seen.add(w.id);
    const spec = WIDGET_SPECS[w.id];
    const requestedSize = VALID_SIZES.has(w.size) ? w.size : spec.defaultSize;
    const safeSize = spec.supportedSizes.includes(requestedSize) ? requestedSize : spec.defaultSize;
    widgets.push({
      id: w.id,
      visible: typeof w.visible === 'boolean' ? w.visible : spec.defaultVisible,
      size: safeSize,
      order: widgets.length,
    });
  }

  // Ensure any newly supported widgets are appended safely
  for (const id of DEFAULT_WIDGET_ORDER) {
    if (!seen.has(id)) {
      const spec = WIDGET_SPECS[id];
      widgets.push({
        id,
        visible: spec.defaultVisible,
        size: spec.defaultSize,
        order: widgets.length,
      });
    }
  }

  return { layoutPreset, columns, widgets };
}

function sanitizeSidebar(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const defaultState = src.defaultState === 'collapsed' ? 'collapsed' : 'expanded';

  const collapsedGroups = Array.isArray(src.collapsedGroups)
    ? [...new Set(src.collapsedGroups.filter((g) => VALID_NAV_GROUPS.has(g)))]
    : fallback.collapsedGroups;

  const seen = new Set();
  const items = [];
  const rawItems = Array.isArray(src.items) ? src.items : fallback.items;

  for (const it of rawItems) {
    if (!it || typeof it !== 'object' || !NAV_SPECS[it.id] || seen.has(it.id)) continue;
    seen.add(it.id);
    const spec = NAV_SPECS[it.id];
    items.push({
      id: it.id,
      visible: spec.essential ? true : (typeof it.visible === 'boolean' ? it.visible : spec.defaultVisible),
      pinned: Boolean(it.pinned),
      order: items.length,
    });
  }

  for (const id of DEFAULT_NAV_ORDER) {
    if (!seen.has(id)) {
      const spec = NAV_SPECS[id];
      items.push({
        id,
        visible: spec.defaultVisible,
        pinned: spec.defaultPinned,
        order: items.length,
      });
    }
  }

  return { defaultState, collapsedGroups, items };
}

function sanitizeAppearance(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const customAccent = typeof src.customAccent === 'string' && HEX_COLOR_RE.test(src.customAccent.trim())
    ? src.customAccent.trim().toUpperCase()
    : fallback.customAccent;

  return {
    theme: VALID_THEMES.has(src.theme) ? src.theme : fallback.theme,
    accent: VALID_ACCENTS.has(src.accent) ? src.accent : fallback.accent,
    customAccent,
    cardStyle: VALID_CARD_STYLES.has(src.cardStyle) ? src.cardStyle : fallback.cardStyle,
    spacing: VALID_SPACING.has(src.spacing) ? src.spacing : fallback.spacing,
    typography: VALID_TYPOGRAPHY.has(src.typography) ? src.typography : fallback.typography,
    animations: VALID_ANIMATIONS.has(src.animations) ? src.animations : fallback.animations,
  };
}

function sanitizeDeviceOverrides(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const cleanDevice = (d, fb) => {
    const o = d && typeof d === 'object' ? d : {};
    const cols = o.columns === null || o.columns === undefined
      ? null
      : VALID_COLUMNS.has(o.columns === 'auto' ? 'auto' : Number(o.columns))
      ? (o.columns === 'auto' ? 'auto' : Number(o.columns))
      : fb.columns;
    const sidebarState = o.sidebarState === 'expanded' || o.sidebarState === 'collapsed'
      ? o.sidebarState
      : fb.sidebarState;
    return { columns: cols, sidebarState };
  };
  return {
    desktop: cleanDevice(src.desktop, fallback.desktop),
    tablet: cleanDevice(src.tablet, fallback.tablet),
  };
}

function sanitizePreferences(payload = {}, existing = null) {
  const defaults = buildDefaultPreferences();
  const base = existing ? sanitizePreferencesRaw(existing, defaults) : defaults;
  const src = payload && typeof payload === 'object' ? payload : {};

  return {
    schemaVersion: SCHEMA_VERSION,
    dashboard: sanitizeDashboard(src.dashboard, base.dashboard),
    sidebar: sanitizeSidebar(src.sidebar, base.sidebar),
    appearance: sanitizeAppearance(src.appearance, base.appearance),
    deviceOverrides: sanitizeDeviceOverrides(src.deviceOverrides, base.deviceOverrides),
  };
}

function sanitizePreferencesRaw(raw, defaults) {
  return {
    schemaVersion: SCHEMA_VERSION,
    dashboard: sanitizeDashboard(raw.dashboard, defaults.dashboard),
    sidebar: sanitizeSidebar(raw.sidebar, defaults.sidebar),
    appearance: sanitizeAppearance(raw.appearance, defaults.appearance),
    deviceOverrides: sanitizeDeviceOverrides(raw.deviceOverrides, defaults.deviceOverrides),
  };
}

async function getUserPreferences(userId, db = admin.firestore()) {
  const docRef = db.collection(COLLECTION).doc(userId);
  const snap = await docRef.get();
  const defaults = buildDefaultPreferences();

  if (!snap.exists) {
    return {
      userId,
      ...defaults,
      isDefault: true,
      updatedAt: null,
    };
  }

  const data = snap.data() || {};
  const sanitized = sanitizePreferences(data, null);
  return {
    userId,
    ...sanitized,
    isDefault: false,
    updatedAt: data.updatedAt || null,
  };
}

async function saveUserPreferences(userId, payload, db = admin.firestore()) {
  const docRef = db.collection(COLLECTION).doc(userId);
  const existingSnap = await docRef.get();
  const existingData = existingSnap.exists ? existingSnap.data() : null;

  const clean = sanitizePreferences(payload, existingData);
  const now = new Date().toISOString();
  const record = {
    user: userId,
    ...clean,
    updatedAt: now,
  };

  await docRef.set(record);
  return {
    userId,
    ...clean,
    isDefault: false,
    updatedAt: now,
  };
}

async function resetUserPreferences(userId, section = 'all', db = admin.firestore()) {
  const docRef = db.collection(COLLECTION).doc(userId);
  const defaults = buildDefaultPreferences();
  const now = new Date().toISOString();

  if (section === 'all' || !section) {
    const record = { user: userId, ...defaults, updatedAt: now };
    await docRef.set(record);
    return { userId, ...defaults, isDefault: true, updatedAt: now };
  }

  const existing = await getUserPreferences(userId, db);
  const next = {
    schemaVersion: SCHEMA_VERSION,
    dashboard: section === 'dashboard' ? defaults.dashboard : existing.dashboard,
    sidebar: section === 'sidebar' ? defaults.sidebar : existing.sidebar,
    appearance: section === 'appearance' ? defaults.appearance : existing.appearance,
    deviceOverrides: existing.deviceOverrides,
  };
  await docRef.set({ user: userId, ...next, updatedAt: now });
  return { userId, ...next, isDefault: false, updatedAt: now };
}

module.exports = {
  COLLECTION,
  SCHEMA_VERSION,
  WIDGET_SPECS,
  NAV_SPECS,
  DEFAULT_WIDGET_ORDER,
  DEFAULT_NAV_ORDER,
  buildDefaultPreferences,
  sanitizePreferences,
  getUserPreferences,
  saveUserPreferences,
  resetUserPreferences,
};
