/**
 * Security Regression Test Suite
 * Run: node backend/tests/security.test.js
 */
'use strict';

const assert = require('assert');
const { createFakeFirestore } = require('./helpers/fakeFirestore');
const authController = require('../controllers/authController');
const { parsePositiveAmount } = require('../services/financialValidation');

function createRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(obj) { this.body = obj; return this; },
  };
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  PASS  ' + name);
  } catch (err) {
    console.error('  FAIL  ' + name);
    console.error(err);
    process.exitCode = 1;
  }
}

async function main() {
  console.log('================================================================');
  console.log('RUPEERISE SECURITY REGRESSION TEST SUITE');
  console.log('================================================================');

  await test('parsePositiveAmount rejects negative, NaN, Infinity, zero, and oversized amounts', async () => {
    assert.strictEqual(parsePositiveAmount(-100), null);
    assert.strictEqual(parsePositiveAmount(0), null);
    assert.strictEqual(parsePositiveAmount(0, { allowZero: true }), 0);
    assert.strictEqual(parsePositiveAmount(NaN), null);
    assert.strictEqual(parsePositiveAmount(Infinity), null);
    assert.strictEqual(parsePositiveAmount('abc'), null);
    assert.strictEqual(parsePositiveAmount(2e9), null);
    assert.strictEqual(parsePositiveAmount('1234.567'), 1234.57);
  });

  await test('registerUser ignores body.uid and body.role, deriving uid from req.user.id', async () => {
    const db = createFakeFirestore();
    authController.__setDeps({ db });

    const req = {
      user: { id: 'real_uid_123', email: 'real@example.com' },
      body: { uid: 'victim_uid_999', role: 'admin', name: 'Alice', mobileNumber: '9876543210' },
    };
    const res = createRes();
    await authController.registerUser(req, res);

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body._id, 'real_uid_123');
    assert.strictEqual(res.body.role, 'user');
    assert.strictEqual(db.store.users.victim_uid_999, undefined);
    assert.strictEqual(db.store.users.real_uid_123.role, 'user');
  });

  await test('loginUser enforces 5-attempt daily lockout, tracks remaining attempts, and resets on success', async () => {
    const db = createFakeFirestore({
      users: {
        u1: { name: 'Test User', email: 'user@example.com', role: 'user' },
      },
    });
    let verifierCalls = 0;
    authController.__setDeps({
      db,
      auth: {
        async createCustomToken(uid) {
          return `custom_tok_${uid}`;
        },
      },
      async verifyPassword(email, password) {
        verifierCalls += 1;
        if (email === 'user@example.com' && password === 'Correct123') {
          return { localId: 'u1', email, idToken: 'id_tok_u1' };
        }
        if (email === 'other@example.com' && password === 'Correct123') {
          return { localId: 'u2', email, idToken: 'id_tok_u2' };
        }
        const err = new Error('INVALID_LOGIN_CREDENTIALS');
        err.code = 'INVALID_LOGIN_CREDENTIALS';
        throw err;
      },
    });

    // 4 failed attempts -> 4, 3, 2, 1 remaining
    for (let i = 1; i <= 4; i++) {
      const res = createRes();
      await authController.loginUser({ body: { loginId: 'user@example.com', password: 'Wrong' } }, res);
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.body.remainingAttempts, 5 - i);
      assert.strictEqual(res.body.locked, false);
    }

    // 5th failed attempt -> locked (429)
    const res5 = createRes();
    await authController.loginUser({ body: { loginId: 'user@example.com', password: 'Wrong' } }, res5);
    assert.strictEqual(res5.statusCode, 429);
    assert.strictEqual(res5.body.remainingAttempts, 0);
    assert.strictEqual(res5.body.locked, true);

    // 6th attempt even with correct password -> blocked BEFORE calling verifyPassword
    const callsBefore6 = verifierCalls;
    const res6 = createRes();
    await authController.loginUser({ body: { loginId: 'user@example.com', password: 'Correct123' } }, res6);
    assert.strictEqual(res6.statusCode, 429);
    assert.strictEqual(res6.body.locked, true);
    assert.strictEqual(verifierCalls, callsBefore6);

    // Different user can still log in and resets their counter on success
    const resOther = createRes();
    await authController.loginUser({ body: { loginId: 'other@example.com', password: 'Wrong' } }, resOther);
    assert.strictEqual(resOther.statusCode, 401);
    assert.strictEqual(resOther.body.remainingAttempts, 4);

    const resSuccess = createRes();
    // Simulate u2 existing
    db.store.users.u2 = { name: 'Other', email: 'other@example.com', role: 'user' };
    await authController.loginUser({ body: { loginId: 'other@example.com', password: 'Correct123' } }, resSuccess);
    assert.strictEqual(resSuccess.statusCode, 200);
    assert.strictEqual(resSuccess.body.customToken, 'custom_tok_u2');
  });

  console.log(`\n${passed} security tests passed`);
}

main();
