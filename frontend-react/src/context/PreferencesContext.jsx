import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import firebase from 'firebase/compat/app';
import { getFreshAuthHeaders } from '../hooks/useAuth.js';
import {
  ACCENT_PRESETS,
  DEFAULT_PREFERENCES,
  darkenHex,
  getAccessibleContrast,
  hexToRgb,
} from '../utils/personalizationConfig.js';

const PreferencesContext = createContext(null);

const cacheKey = (uid) => `rr_prefs_${uid || 'guest'}`;

function getStoredUserId() {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    return u?._id || u?.uid || null;
  } catch {
    return null;
  }
}

function readCachedPreferences(uid) {
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writeCachedPreferences(uid, prefs) {
  try {
    localStorage.setItem(cacheKey(uid), JSON.stringify(prefs));
  } catch {
    // ignore storage quota
  }
}

function resolveSystemDark() {
  return typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyAppearanceToDom(appearance = DEFAULT_PREFERENCES.appearance) {
  if (typeof document === 'undefined') return;
  const body = document.body;
  const root = document.documentElement;

  const isDark =
    appearance.theme === 'dark' ||
    (appearance.theme === 'system' && resolveSystemDark());

  if (isDark) {
    body.setAttribute('data-theme', 'dark');
    localStorage.setItem('theme', 'dark');
  } else {
    body.removeAttribute('data-theme');
    localStorage.setItem('theme', 'light');
  }

  // Accent palette with WCAG accessible contrast
  const preset = ACCENT_PRESETS[appearance.accent] || ACCENT_PRESETS['rupeerise-green'];
  const baseHex =
    appearance.accent === 'custom'
      ? (appearance.customAccent || '#426343')
      : (isDark ? (preset.darkHex || preset.hex) : preset.hex);
  const hoverHex = darkenHex(baseHex, isDark ? 0.14 : 0.22);
  const { r, g, b } = hexToRgb(baseHex);
  const contrastHex = getAccessibleContrast(baseHex);

  root.style.setProperty('--primary-color', baseHex);
  root.style.setProperty('--color-primary', baseHex);
  root.style.setProperty('--primary-hover', hoverHex);
  root.style.setProperty('--color-primary-hover', hoverHex);
  root.style.setProperty('--primary-light', `rgba(${r}, ${g}, ${b}, ${isDark ? 0.18 : 0.11})`);
  root.style.setProperty('--primary-border', `rgba(${r}, ${g}, ${b}, ${isDark ? 0.36 : 0.24})`);
  root.style.setProperty('--primary-ring', `rgba(${r}, ${g}, ${b}, 0.28)`);
  root.style.setProperty('--primary-contrast', contrastHex);

  body.setAttribute('data-card-style', appearance.cardStyle || 'rounded');
  body.setAttribute('data-spacing', appearance.spacing || 'comfortable');
  body.setAttribute('data-typography', appearance.typography || 'default');
  body.setAttribute('data-animations', appearance.animations || 'enabled');
}

export function PreferencesProvider({ children }) {
  const [uid, setUid] = useState(() => getStoredUserId());
  const [preferences, setPreferences] = useState(() => {
    const initialUid = getStoredUserId();
    const cached = readCachedPreferences(initialUid);
    if (cached) return { ...DEFAULT_PREFERENCES, ...cached };
    // Respect legacy theme toggle on first run
    const legacyTheme = localStorage.getItem('theme') === 'dark' ? 'dark' : 'light';
    return {
      ...DEFAULT_PREFERENCES,
      appearance: { ...DEFAULT_PREFERENCES.appearance, theme: legacyTheme },
    };
  });
  const [previewPreferences, setPreviewPreferences] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const effectivePreferences = previewPreferences || preferences;

  // Apply appearance tokens whenever effective appearance changes or OS theme updates
  useEffect(() => {
    applyAppearanceToDom(effectivePreferences.appearance);

    if (effectivePreferences.appearance?.theme !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyAppearanceToDom(effectivePreferences.appearance);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [effectivePreferences.appearance]);

  // Listen for Firebase auth changes so preferences sync per authenticated user across devices
  const refreshFromServer = useCallback(async (activeUid) => {
    const token = localStorage.getItem('token');
    if (!token || !activeUid) return;
    setLoading(true);
    try {
      const headers = await getFreshAuthHeaders();
      const res = await fetch('/api/preferences', { headers });
      if (res.ok) {
        const data = await res.json();
        const merged = {
          schemaVersion: data.schemaVersion || 1,
          dashboard: data.dashboard || DEFAULT_PREFERENCES.dashboard,
          sidebar: data.sidebar || DEFAULT_PREFERENCES.sidebar,
          appearance: data.appearance || DEFAULT_PREFERENCES.appearance,
          deviceOverrides: data.deviceOverrides || DEFAULT_PREFERENCES.deviceOverrides,
          updatedAt: data.updatedAt || null,
        };
        setPreferences(merged);
        writeCachedPreferences(activeUid, merged);
      }
    } catch (err) {
      console.warn('Could not sync preferences from server:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (uid) {
      const cached = readCachedPreferences(uid);
      if (cached) setPreferences({ ...DEFAULT_PREFERENCES, ...cached });
      refreshFromServer(uid);
    }
    const unsub = firebase.auth().onAuthStateChanged((fbUser) => {
      const nextUid = fbUser?.uid || getStoredUserId();
      setUid(nextUid);
      if (nextUid) {
        const cached = readCachedPreferences(nextUid);
        if (cached) setPreferences({ ...DEFAULT_PREFERENCES, ...cached });
        refreshFromServer(nextUid);
      } else {
        setPreviewPreferences(null);
      }
    });
    return () => unsub();
  }, [refreshFromServer]);

  // Listen to mobile/legacy theme toggle events so everything stays in sync
  useEffect(() => {
    const onExternalTheme = () => {
      const isDark = localStorage.getItem('theme') === 'dark';
      setPreferences((prev) => {
        const nextTheme = isDark ? 'dark' : 'light';
        if (prev.appearance.theme === nextTheme) return prev;
        const next = { ...prev, appearance: { ...prev.appearance, theme: nextTheme } };
        writeCachedPreferences(uid, next);
        return next;
      });
    };
    window.addEventListener('rupeerise:theme-changed', onExternalTheme);
    return () => window.removeEventListener('rupeerise:theme-changed', onExternalTheme);
  }, [uid]);

  const savePreferences = useCallback(async (nextPrefs) => {
    setSaving(true);
    const activeUid = uid || getStoredUserId();
    try {
      const headers = await getFreshAuthHeaders();
      const res = await fetch('/api/preferences', {
        method: 'PUT',
        headers,
        body: JSON.stringify(nextPrefs),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to save preferences');
      }
      const saved = await res.json();
      const clean = {
        schemaVersion: saved.schemaVersion || 1,
        dashboard: saved.dashboard,
        sidebar: saved.sidebar,
        appearance: saved.appearance,
        deviceOverrides: saved.deviceOverrides,
        updatedAt: saved.updatedAt || new Date().toISOString(),
      };
      setPreferences(clean);
      setPreviewPreferences(null);
      writeCachedPreferences(activeUid, clean);
      return clean;
    } finally {
      setSaving(false);
    }
  }, [uid]);

  const resetPreferences = useCallback(async (section = 'all') => {
    setSaving(true);
    const activeUid = uid || getStoredUserId();
    try {
      const headers = await getFreshAuthHeaders();
      const res = await fetch('/api/preferences/reset', {
        method: 'POST',
        headers,
        body: JSON.stringify({ section }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to reset preferences');
      }
      const data = await res.json();
      const clean = {
        schemaVersion: data.schemaVersion || 1,
        dashboard: data.dashboard,
        sidebar: data.sidebar,
        appearance: data.appearance,
        deviceOverrides: data.deviceOverrides,
        updatedAt: data.updatedAt || new Date().toISOString(),
      };
      setPreferences(clean);
      setPreviewPreferences(null);
      writeCachedPreferences(activeUid, clean);
      return clean;
    } finally {
      setSaving(false);
    }
  }, [uid]);

  // Quick live updates directly from shell (sidebar collapse, group toggles, quick theme switch)
  const patchPreferencesSilently = useCallback(async (updater) => {
    let nextObj;
    setPreferences((prev) => {
      nextObj = updater(prev);
      writeCachedPreferences(uid || getStoredUserId(), nextObj);
      return nextObj;
    });
    const token = localStorage.getItem('token');
    if (!token || !nextObj) return;
    try {
      const headers = await getFreshAuthHeaders();
      await fetch('/api/preferences', {
        method: 'PUT',
        headers,
        body: JSON.stringify(nextObj),
      });
    } catch {
      // Cached locally even if offline briefly
    }
  }, [uid]);

  const toggleSidebarCollapsed = useCallback(() => {
    return patchPreferencesSilently((prev) => ({
      ...prev,
      sidebar: {
        ...prev.sidebar,
        defaultState: prev.sidebar.defaultState === 'collapsed' ? 'expanded' : 'collapsed',
      },
    }));
  }, [patchPreferencesSilently]);

  const toggleSidebarGroup = useCallback((groupId) => {
    return patchPreferencesSilently((prev) => {
      const curr = Array.isArray(prev.sidebar.collapsedGroups) ? prev.sidebar.collapsedGroups : [];
      const exists = curr.includes(groupId);
      const nextGroups = exists ? curr.filter((g) => g !== groupId) : [...curr, groupId];
      return {
        ...prev,
        sidebar: { ...prev.sidebar, collapsedGroups: nextGroups },
      };
    });
  }, [patchPreferencesSilently]);

  const setThemeMode = useCallback((themeMode) => {
    return patchPreferencesSilently((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, theme: themeMode },
    }));
  }, [patchPreferencesSilently]);

  const value = useMemo(() => ({
    preferences,
    effectivePreferences,
    previewPreferences,
    setPreviewPreferences,
    loading,
    saving,
    savePreferences,
    resetPreferences,
    refreshFromServer,
    toggleSidebarCollapsed,
    toggleSidebarGroup,
    setThemeMode,
  }), [
    preferences,
    effectivePreferences,
    previewPreferences,
    loading,
    saving,
    savePreferences,
    resetPreferences,
    refreshFromServer,
    toggleSidebarCollapsed,
    toggleSidebarGroup,
    setThemeMode,
  ]);

  return (
    <PreferencesContext.Provider value={value}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used within PreferencesProvider');
  }
  return ctx;
}
