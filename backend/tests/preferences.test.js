'use strict';

const assert = require('assert');
const { createFakeFirestore } = require('./helpers/fakeFirestore');
const {
  WIDGET_SPECS,
  NAV_SPECS,
  buildDefaultPreferences,
  sanitizePreferences,
  getUserPreferences,
  saveUserPreferences,
  resetUserPreferences,
} = require('../services/preferencesService');

async function run() {
  let passed = 0;
  const test = async (name, fn) => {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      console.error(`  ✗ ${name}\n    ${err.stack || err.message}`);
      process.exitCode = 1;
    }
  };

  console.log('Preferences Service Tests');

  await test('returns safe defaults when user has no stored document', async () => {
    const db = createFakeFirestore();
    const prefs = await getUserPreferences('user-a', db);
    assert.strictEqual(prefs.userId, 'user-a');
    assert.strictEqual(prefs.isDefault, true);
    assert.strictEqual(prefs.dashboard.layoutPreset, 'comfortable');
    assert.strictEqual(prefs.appearance.theme, 'light');
    assert.strictEqual(prefs.appearance.accent, 'rupeerise-green');
    assert.strictEqual(prefs.sidebar.defaultState, 'expanded');
    assert.ok(prefs.dashboard.widgets.length === Object.keys(WIDGET_SPECS).length);
    assert.ok(prefs.sidebar.items.length === Object.keys(NAV_SPECS).length);
  });

  await test('rejects unknown widget IDs, duplicates, and unsupported sizes', () => {
    const clean = sanitizePreferences({
      dashboard: {
        layoutPreset: 'custom',
        columns: 3,
        widgets: [
          { id: 'fake-family-wallet', visible: true, size: 'full' },
          { id: 'total-balance', visible: true, size: 'full' }, // full not supported on total-balance
          { id: 'total-balance', visible: false, size: 'sm' }, // duplicate
          { id: 'spending-trend', visible: true, size: 'lg' },
        ],
      },
    });
    const ids = clean.dashboard.widgets.map((w) => w.id);
    assert.ok(!ids.includes('fake-family-wallet'), 'unknown widget excluded');
    assert.strictEqual(new Set(ids).size, ids.length, 'no duplicates');
    const tb = clean.dashboard.widgets.find((w) => w.id === 'total-balance');
    assert.strictEqual(tb.size, 'sm', 'unsupported size fell back to default sm');
    assert.strictEqual(tb.visible, true, 'kept first valid entry');
    const st = clean.dashboard.widgets.find((w) => w.id === 'spending-trend');
    assert.strictEqual(st.size, 'lg');
    assert.strictEqual(clean.dashboard.columns, 3);
  });

  await test('rejects invalid nav items and locks essential routes visible', () => {
    const clean = sanitizePreferences({
      sidebar: {
        defaultState: 'collapsed',
        collapsedGroups: ['personal', 'invalid-group'],
        items: [
          { id: 'unknown-page', visible: true, pinned: true },
          { id: 'dashboard', visible: false, pinned: true }, // essential -> forced true
          { id: 'settings', visible: false, pinned: false }, // essential -> forced true
          { id: 'reports', visible: false, pinned: true },   // optional -> allowed false
        ],
      },
    });
    assert.strictEqual(clean.sidebar.defaultState, 'collapsed');
    assert.deepStrictEqual(clean.sidebar.collapsedGroups, ['personal']);
    const map = Object.fromEntries(clean.sidebar.items.map((i) => [i.id, i]));
    assert.ok(!map['unknown-page']);
    assert.strictEqual(map.dashboard.visible, true);
    assert.strictEqual(map.dashboard.pinned, true);
    assert.strictEqual(map.settings.visible, true);
    assert.strictEqual(map.reports.visible, false);
  });

  await test('validates hex customAccent color & fallback for invalid inputs', () => {
    const cleanValid = sanitizePreferences({
      appearance: {
        theme: 'system',
        accent: 'custom',
        customAccent: '#1a2b3c',
        cardStyle: 'compact',
        spacing: 'compact',
        typography: 'large',
        animations: 'reduced',
      },
    });
    assert.strictEqual(cleanValid.appearance.customAccent, '#1A2B3C');
    assert.strictEqual(cleanValid.appearance.theme, 'system');
    assert.strictEqual(cleanValid.appearance.typography, 'large');
    assert.strictEqual(cleanValid.appearance.animations, 'reduced');

    const cleanInvalid = sanitizePreferences({
      appearance: {
        theme: 'neon',
        accent: 'custom',
        customAccent: 'javascript:alert(1)',
        typography: 'huge',
      },
    });
    assert.strictEqual(cleanInvalid.appearance.theme, 'light');
    assert.strictEqual(cleanInvalid.appearance.customAccent, '#426343');
    assert.strictEqual(cleanInvalid.appearance.typography, 'default');
  });

  await test('persists per-user preferences and isolates between users', async () => {
    const db = createFakeFirestore();
    await saveUserPreferences('user-1', {
      user: 'user-2', // spoofed in body — must be ignored
      appearance: { theme: 'dark', accent: 'blue' },
      dashboard: { layoutPreset: 'compact', columns: 4 },
    }, db);

    const p1 = await getUserPreferences('user-1', db);
    const p2 = await getUserPreferences('user-2', db);
    assert.strictEqual(p1.appearance.theme, 'dark');
    assert.strictEqual(p1.appearance.accent, 'blue');
    assert.strictEqual(p1.dashboard.layoutPreset, 'compact');
    assert.strictEqual(p1.dashboard.columns, 4);
    assert.strictEqual(p2.isDefault, true, 'user-2 unaffected');
    assert.strictEqual(p2.appearance.theme, 'light');
  });

  await test('resets single section or all preferences cleanly', async () => {
    const db = createFakeFirestore();
    await saveUserPreferences('user-r', {
      appearance: { theme: 'dark', accent: 'purple' },
      sidebar: { defaultState: 'collapsed' },
      dashboard: { layoutPreset: 'wide-analytics', columns: 2 },
    }, db);

    const afterDashReset = await resetUserPreferences('user-r', 'dashboard', db);
    assert.strictEqual(afterDashReset.dashboard.layoutPreset, 'comfortable');
    assert.strictEqual(afterDashReset.appearance.theme, 'dark', 'appearance kept');
    assert.strictEqual(afterDashReset.sidebar.defaultState, 'collapsed', 'sidebar kept');

    const afterAllReset = await resetUserPreferences('user-r', 'all', db);
    const defaults = buildDefaultPreferences();
    assert.strictEqual(afterAllReset.appearance.theme, defaults.appearance.theme);
    assert.strictEqual(afterAllReset.sidebar.defaultState, defaults.sidebar.defaultState);
    assert.strictEqual(afterAllReset.isDefault, true);
  });

  console.log(`${passed} preferences tests passed`);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
