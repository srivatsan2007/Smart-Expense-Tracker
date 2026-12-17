'use strict';

const crypto = require('crypto');
const { admin } = require('../db');
const { sanitizeText } = require('../services/financialValidation');
const { createReceiptStorage } = require('../services/upi/receiptStorage');

const MAX_DAILY_LOGIN_ATTEMPTS = 5;
const LOGIN_ATTEMPTS_COLLECTION = 'loginAttempts';

// Test/DI hooks so unit tests can run with a fake Firestore and mock password verifier
let deps = { db: null, auth: null, verifyPassword: null };
const getDb = () => deps.db || admin.firestore();
const getAuth = () => deps.auth || admin.auth();
const __setDeps = (d) => {
  deps = { ...deps, ...d };
};

const getIstDayKey = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

const attemptDocId = (normalizedLoginId) =>
  crypto.createHash('sha256').update(normalizedLoginId).digest('hex');

async function verifyFirebasePassword(email, password) {
  if (deps.verifyPassword) {
    return deps.verifyPassword(email, password);
  }
  const apiKey = process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY;
  if (!apiKey) {
    const err = new Error('FIREBASE_WEB_API_KEY is not configured on the server.');
    err.code = 'AUTH_NOT_CONFIGURED';
    throw err;
  }

  const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || 'INVALID_LOGIN_CREDENTIALS';
    const err = new Error(msg);
    err.code = msg;
    throw err;
  }
  return data;
}

// @desc    Sync user after Firebase client registration
// @route   POST /api/auth/register
// @access  Private (requires valid Firebase ID token)
const registerUser = async (req, res) => {
  const uid = req.user.id;
  const email = req.user.email || sanitizeText(req.body?.email, 160);
  const name = sanitizeText(req.body?.name, 100) || (email ? email.split('@')[0] : 'User');
  const mobileNumber = sanitizeText(req.body?.mobileNumber, 20);
  const role = 'user'; // Never accept role from client body

  try {
    const db = getDb();
    await db.collection('users').doc(uid).set(
      {
        name,
        email,
        mobileNumber,
        role,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    res.status(201).json({
      _id: uid,
      name,
      email,
      mobileNumber,
      role,
    });
  } catch (error) {
    console.error('registerUser error:', error.message);
    res.status(500).json({ message: 'Unable to complete registration.' });
  }
};

// @desc    Server-enforced login with 5-attempts-per-day lockout
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
  try {
    const rawLoginId = sanitizeText(req.body?.loginId, 160);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawLoginId || !password) {
      return res.status(400).json({ message: 'Email/mobile number and password are required.' });
    }

    const db = getDb();
    const todayKey = getIstDayKey();
    const normalizedKey = rawLoginId.toLowerCase();
    const attemptRef = db.collection(LOGIN_ATTEMPTS_COLLECTION).doc(attemptDocId(normalizedKey));

    // 1. Atomically check if already locked out for today
    const preCheck = await db.runTransaction(async (tx) => {
      const snap = await tx.get(attemptRef);
      const data = snap.exists ? snap.data() : null;
      const currentCount = data && data.dateKey === todayKey ? Number(data.attempts) || 0 : 0;
      if (currentCount >= MAX_DAILY_LOGIN_ATTEMPTS) {
        return { locked: true, attempts: currentCount };
      }
      return { locked: false, attempts: currentCount };
    });

    if (preCheck.locked) {
      return res.status(429).json({
        locked: true,
        remainingAttempts: 0,
        message: 'Daily login limit (5 failed attempts) reached. Please try again tomorrow or reset your password.',
      });
    }

    // 2. Resolve email(s) if user entered a mobile number
    let emails = [rawLoginId];
    if (!rawLoginId.includes('@')) {
      const snap = await db.collection('users').where('mobileNumber', '==', rawLoginId).get();
      emails = snap.empty ? [] : snap.docs.map((d) => d.data().email).filter(Boolean);
    }

    // 3. Verify credentials against Firebase Auth
    let authResult = null;
    let lastError = null;
    for (const email of emails) {
      try {
        authResult = await verifyFirebasePassword(email, password);
        break;
      } catch (err) {
        if (err.code === 'AUTH_NOT_CONFIGURED') {
          return res.status(503).json({
            code: 'AUTH_NOT_CONFIGURED',
            message: 'Server login verification is not configured.',
          });
        }
        lastError = err;
      }
    }

    // 4. Failed login -> atomically increment daily counter
    if (!authResult) {
      const failOutcome = await db.runTransaction(async (tx) => {
        const snap = await tx.get(attemptRef);
        const data = snap.exists ? snap.data() : null;
        const prevCount = data && data.dateKey === todayKey ? Number(data.attempts) || 0 : 0;
        const nextCount = prevCount + 1;
        tx.set(attemptRef, {
          dateKey: todayKey,
          attempts: nextCount,
          updatedAt: new Date().toISOString(),
        });
        const remaining = Math.max(0, MAX_DAILY_LOGIN_ATTEMPTS - nextCount);
        return { nextCount, remaining, locked: remaining === 0 };
      });

      const status = failOutcome.locked ? 429 : 401;
      const msg = failOutcome.locked
        ? 'Daily login limit (5 failed attempts) reached. Account locked for today. Please reset your password or try again tomorrow.'
        : `Invalid credentials. ${failOutcome.remaining} attempt${failOutcome.remaining === 1 ? '' : 's'} remaining today.`;

      return res.status(status).json({
        message: msg,
        remainingAttempts: failOutcome.remaining,
        locked: failOutcome.locked,
        code: lastError?.code || 'INVALID_CREDENTIALS',
      });
    }

    // 5. Success -> reset daily failed counter and issue customToken for client SDK sync
    await attemptRef.set({
      dateKey: todayKey,
      attempts: 0,
      updatedAt: new Date().toISOString(),
    });

    const uid = authResult.localId;
    const customToken = await getAuth().createCustomToken(uid);
    const userDoc = await db.collection('users').doc(uid).get();
    const profile = userDoc.exists
      ? { _id: userDoc.id, ...userDoc.data() }
      : { _id: uid, email: authResult.email, role: 'user' };

    return res.json({
      customToken,
      idToken: authResult.idToken,
      profile,
    });
  } catch (error) {
    console.error('loginUser error:', error.message);
    return res.status(500).json({ message: 'Unable to process login request.' });
  }
};

// @desc    Get user profile
// @route   GET /api/auth/profile
// @access  Private
const getUserProfile = async (req, res) => {
  try {
    const db = getDb();
    const doc = await db.collection('users').doc(req.user.id).get();

    if (doc.exists) {
      res.json({
        _id: doc.id,
        ...doc.data(),
      });
    } else {
      res.json({
        _id: req.user.id,
        email: req.user.email,
      });
    }
  } catch (error) {
    console.error('getUserProfile error:', error.message);
    res.status(500).json({ message: 'Unable to fetch user profile.' });
  }
};

// @desc    Get email by mobile number (Helper for login)
// @route   POST /api/auth/get-email
// @access  Public (rate-limited)
const getEmailByMobile = async (req, res) => {
  try {
    const loginId = sanitizeText(req.body?.loginId, 20);
    if (!loginId) {
      return res.status(400).json({ message: 'Mobile number is required' });
    }

    const db = getDb();
    const snapshot = await db.collection('users').where('mobileNumber', '==', loginId).get();

    if (snapshot.empty) {
      return res.status(404).json({ message: 'No account found with this mobile number' });
    }

    const emails = [];
    snapshot.forEach((doc) => {
      if (doc.data().email) emails.push(doc.data().email);
    });

    res.json({ emails });
  } catch (error) {
    console.error('getEmailByMobile error:', error.message);
    res.status(500).json({ message: 'Unable to look up account.' });
  }
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
const updateUserProfile = async (req, res) => {
  try {
    const name = sanitizeText(req.body?.name, 100);
    const mobileNumber = sanitizeText(req.body?.mobileNumber, 20);
    if (!name) {
      return res.status(400).json({ message: 'Name is required.' });
    }

    const db = getDb();
    const userRef = db.collection('users').doc(req.user.id);

    await userRef.set(
      {
        name,
        mobileNumber,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    const updatedDoc = await userRef.get();
    res.json({
      _id: updatedDoc.id,
      ...updatedDoc.data(),
    });
  } catch (error) {
    console.error('updateUserProfile error:', error.message);
    res.status(500).json({ message: 'Unable to update user profile.' });
  }
};

async function deleteRefsInChunks(db, refs) {
  const CHUNK = 400;
  for (let i = 0; i < refs.length; i += CHUNK) {
    const batch = db.batch();
    refs.slice(i, i + CHUNK).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

// Every Firestore collection that holds user data, with the field that links it to the user id.
// Keep this list up to date when a new user-owned collection is added.
const USER_OWNED_COLLECTIONS = [
  { collection: 'expenses', field: 'user' },
  { collection: 'salaries', field: 'user' },
  { collection: 'bills', field: 'user' },
  { collection: 'budgets', field: 'user' },
  { collection: 'upiTransactions', field: 'user' },
  { collection: 'upiRefIndex', field: 'user' },
  { collection: 'monthlyReports', field: 'user' },
  { collection: 'monthlyArchives', field: 'user' },
  { collection: 'archiveShares', field: 'user' },
  { collection: 'pushSubscriptions', field: 'user' },
  { collection: 'notifications', field: 'user' },
  { collection: 'reminderLogs', field: 'user' },
  { collection: 'qrShares', field: 'userId' },
  { collection: 'signedDocuments', field: 'userId' },
];

// @desc    Delete user account and cascade delete all their data
// @route   DELETE /api/auth/profile
// @access  Private
const deleteMyAccount = async (req, res) => {
  try {
    const userId = req.user.id;
    const db = getDb();

    const refsToDelete = [
      db.collection('users').doc(userId),
      db.collection('userPreferences').doc(userId),
      db.collection('rolloverState').doc(userId),
    ];

    // 1. Find every user-owned document
    const ownedSnapshots = await Promise.all(
      USER_OWNED_COLLECTIONS.map(({ collection, field }) =>
        db.collection(collection).where(field, '==', userId).get()
      )
    );
    const goalsSnap = await db.collection('savingsGoals').where('user', '==', userId).get();
    const snapshots = [...ownedSnapshots, goalsSnap];

    // UPI receipts are stored files, not Firestore docs. Remember their metadata so the files
    // can be removed after the records are gone.
    const attachmentMeta = [];
    snapshots.forEach((snap) => {
      snap.docs.forEach((doc) => {
        const data = doc.data() || {};
        if (Array.isArray(data.attachments)) {
          data.attachments.forEach((a) => {
            if (a && a.storageKey) attachmentMeta.push(a);
          });
        }
        refsToDelete.push(doc.ref);
      });
    });

    // 2. Delete contributions subcollection of each savings goal
    for (const goalDoc of goalsSnap.docs) {
      const contribSnap = await goalDoc.ref.collection('contributions').get();
      contribSnap.docs.forEach((cDoc) => refsToDelete.push(cDoc.ref));
    }

    // 3. Delete all Firestore data
    await deleteRefsInChunks(db, refsToDelete);

    // 4. Delete stored receipt files (best effort: missing files must not block account deletion)
    if (attachmentMeta.length > 0) {
      try {
        const storage = createReceiptStorage();
        await Promise.all(
          attachmentMeta.map((a) =>
            storage.remove(a).catch((e) => console.warn('Receipt cleanup failed:', e.message))
          )
        );
      } catch (e) {
        console.warn('Receipt storage not available during account deletion:', e.message);
      }
    }

    // 5. Delete the Firebase Auth user last, so a failure above can still be retried.
    try {
      await getAuth().deleteUser(userId);
    } catch (authErr) {
      if (authErr.code !== 'auth/user-not-found') {
        console.error(`Firebase Auth delete failed for ${userId}:`, authErr.message);
        return res.status(500).json({
          message: 'Your data was deleted, but the login could not be removed. Please try again.',
        });
      }
    }

    res.json({ message: 'Your account and all associated data have been permanently deleted.' });
  } catch (error) {
    console.error('Delete Account Error:', error.message);
    res.status(500).json({ message: 'Unable to delete account.' });
  }
};

module.exports = {
  registerUser,
  loginUser,
  getUserProfile,
  getEmailByMobile,
  updateUserProfile,
  deleteMyAccount,
  __setDeps,
  MAX_DAILY_LOGIN_ATTEMPTS,
};
