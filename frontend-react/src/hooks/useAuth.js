import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import firebase from 'firebase/compat/app';

export const getAuthHeaders = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${localStorage.getItem('token') || ''}`,
});

export const getFreshToken = async () => {
  try {
    const user = firebase.auth().currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) {
        localStorage.setItem('token', token);
        return token;
      }
    }
  } catch (err) {
    console.warn('Could not refresh auth token:', err);
  }
  return localStorage.getItem('token') || '';
};

export const getFreshAuthHeaders = async () => {
  const token = await getFreshToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
};

export function logoutUser(navigate) {
  import('../utils/localReminders.js')
    .then((m) => m.cancelAllReminders())
    .catch(() => {});
  firebase.auth().signOut().then(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('rr_local_reminders');
    localStorage.removeItem('rr_notif_prefs');
    localStorage.removeItem('user');
    localStorage.removeItem('remembered_account');
    try {
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith('rr_prefs_') || k.startsWith('rr_data_')) localStorage.removeItem(k);
      });
    } catch {
      // ignore storage iteration issues
    }
    if (navigate) navigate('/login');
    else window.location.href = '/login';
  }).catch((error) => console.error('Sign out error', error));
}

export async function requestPasswordReset(email) {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  await firebase.auth().sendPasswordResetEmail(cleanEmail);
}

// React version of checkAuth(): redirect to login if signed out, keep the token fresh.
export function useRequireAuth() {
  const navigate = useNavigate();
  useEffect(() => {
    return firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) {
        navigate('/login');
      } else {
        try {
          const t = await user.getIdToken();
          localStorage.setItem('token', t);
        } catch (err) {
          console.error('Failed to update ID token:', err);
        }
      }
    });
  }, [navigate]);
}

// ---- Login / registration (React version of loginUser / registerUser) ----
const AUTH_API = '/api/auth';

const authConfig = async () => {
  const user = firebase.auth().currentUser;
  const token = user ? await user.getIdToken() : localStorage.getItem('token') || '';
  return { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } };
};

// Returns user profile on success; enforces server-side 5-attempts/day lockout
export async function loginUser(loginId, password) {
  const res = await fetch(`${AUTH_API}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginId, password }),
  });

  const data = await res.json().catch(() => ({}));

  if (res.ok && data.customToken) {
    const credential = await firebase.auth().signInWithCustomToken(data.customToken);
    const token = await credential.user.getIdToken();
    localStorage.setItem('token', token);
    const profile = data.profile || {
      _id: credential.user.uid,
      name: credential.user.displayName || credential.user.email?.split('@')[0] || 'User',
      email: credential.user.email,
      role: 'user',
    };
    localStorage.setItem('user', JSON.stringify(profile));
    localStorage.setItem('remembered_account', JSON.stringify({
      email: profile.email || credential.user.email,
      name: profile.name || credential.user.displayName || 'User',
      loginId,
      lastActive: new Date().toISOString(),
    }));
    return profile;
  }

  // Only fall back to direct client SDK if server login verification is unconfigured (503)
  if (res.status !== 503 || data.code !== 'AUTH_NOT_CONFIGURED') {
    const err = new Error(data.message || 'Invalid credentials');
    if (typeof data.remainingAttempts === 'number') err.remainingAttempts = data.remainingAttempts;
    if (typeof data.locked === 'boolean') err.locked = data.locked;
    throw err;
  }

  let emails = [loginId];
  if (!loginId.includes('@')) {
    const emailRes = await fetch(`${AUTH_API}/get-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId }),
    });
    const emailData = await emailRes.json().catch(() => ({}));
    if (emailRes.ok && (emailData.emails || emailData.email)) {
      emails = emailData.emails || [emailData.email];
    } else {
      throw new Error(emailData.message || 'Mobile number not found');
    }
  }

  let credential = null;
  let lastError = null;
  for (const email of emails) {
    try {
      credential = await firebase.auth().signInWithEmailAndPassword(email, password);
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!credential) throw lastError || new Error('Invalid credentials');

  const token = await credential.user.getIdToken();
  localStorage.setItem('token', token);

  let profile = null;
  try {
    const config = await authConfig();
    const profRes = await fetch(`${AUTH_API}/profile`, config);
    if (profRes.ok) profile = await profRes.json();
  } catch (backendErr) {
    console.warn('Backend server unreachable during login, using direct Firebase profile:', backendErr);
  }

  if (!profile) {
    profile = {
      _id: credential.user.uid,
      name: credential.user.displayName || credential.user.email?.split('@')[0] || 'User',
      email: credential.user.email,
      role: 'user',
    };
  }

  localStorage.setItem('user', JSON.stringify(profile));
  localStorage.setItem('remembered_account', JSON.stringify({
    email: profile.email || credential.user.email,
    name: profile.name || credential.user.displayName || 'User',
    loginId,
    lastActive: new Date().toISOString(),
  }));

  return profile;
}

export async function registerUser(name, email, mobileNumber, password) {
  const { user } = await firebase.auth().createUserWithEmailAndPassword(email, password);
  const token = await user.getIdToken();
  localStorage.setItem('token', token);

  let data = null;
  try {
    const config = await authConfig();
    const res = await fetch(`${AUTH_API}/register`, {
      method: 'POST',
      ...config,
      body: JSON.stringify({ name, email, mobileNumber, uid: user.uid, role: 'user' }),
    });
    if (res.ok) {
      data = await res.json();
    }
  } catch (backendErr) {
    console.warn('Backend register sync unreachable, using client profile:', backendErr);
  }

  if (!data) {
    data = { _id: user.uid, name, email, mobileNumber, role: 'user' };
  }

  localStorage.setItem('user', JSON.stringify(data));
  localStorage.setItem('remembered_account', JSON.stringify({
    email,
    name,
    loginId: email,
    lastActive: new Date().toISOString()
  }));
  return data;
}

// Drops a cached session that is no longer backed by a live Firebase Auth user.
// Without this, an expired session makes the app loop between Login and Dashboard.
const clearStaleSession = () => {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
};

// Auto-detects a real, active Firebase Auth session and logs in automatically.
// A cached localStorage token alone is not enough: the backend would answer 401.
export async function autoDetectAndLogin() {
  return new Promise((resolve) => {
    try {
      const unsubscribe = firebase.auth().onAuthStateChanged(async (user) => {
        if (unsubscribe) unsubscribe();

        if (!user) {
          clearStaleSession();
          resolve({ success: false });
          return;
        }

        try {
          const token = await user.getIdToken();
          localStorage.setItem('token', token);
          let profile = null;
          try {
            const res = await fetch(`${AUTH_API}/profile`, {
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
            });
            if (res.status === 401) {
              // Firebase user exists but the server rejects it. Do not fake a login.
              await firebase.auth().signOut().catch(() => {});
              clearStaleSession();
              resolve({ success: false });
              return;
            }
            if (res.ok) {
              profile = await res.json();
            }
          } catch (fetchErr) {
            console.warn('Backend profile fetch failed, using basic session:', fetchErr);
          }

          if (!profile) {
            profile = {
              _id: user.uid,
              name: user.displayName || user.email?.split('@')[0] || 'User',
              email: user.email,
              role: 'user'
            };
          }

          localStorage.setItem('user', JSON.stringify(profile));
          localStorage.setItem('remembered_account', JSON.stringify({
            email: profile.email || user.email,
            name: profile.name || user.displayName || 'User',
            loginId: profile.email || user.email,
            lastActive: new Date().toISOString()
          }));
          resolve({ success: true, profile, user, autoDetected: true });
        } catch (err) {
          console.warn('Auto-login session restoration error:', err);
          clearStaleSession();
          resolve({ success: false });
        }
      });
    } catch (e) {
      console.warn('Auto detect failed:', e);
      resolve({ success: false });
    }
  });
}

// Google Sign-In with 1-click automatic account detection
export async function loginWithGoogle() {
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await firebase.auth().signInWithPopup(provider);
  const user = credential.user;
  const token = await user.getIdToken();
  localStorage.setItem('token', token);

  const config = await authConfig();
  let profile = null;
  const res = await fetch(`${AUTH_API}/profile`, config);

  if (res.ok) {
    profile = await res.json();
  } else {
    // Sync newly authenticated Google user profile to backend
    const regRes = await fetch(`${AUTH_API}/register`, {
      method: 'POST',
      ...config,
      body: JSON.stringify({
        name: user.displayName || user.email.split('@')[0],
        email: user.email,
        mobileNumber: user.phoneNumber || '',
        uid: user.uid,
        role: 'user'
      })
    });
    if (regRes.ok) {
      profile = await regRes.json();
    }
  }

  const finalProfile = profile || { _id: user.uid, name: user.displayName || 'User', email: user.email };
  localStorage.setItem('user', JSON.stringify(finalProfile));
  localStorage.setItem('remembered_account', JSON.stringify({
    email: user.email,
    name: user.displayName || user.email.split('@')[0],
    loginId: user.email,
    lastActive: new Date().toISOString()
  }));

  return finalProfile;
}

