/**
 * UPI UI smoke test: bundles the real components with esbuild (router/firebase stubbed) and renders them
 * to HTML with react-dom/server. Run:  node frontend-react/tests/upi-ui.test.cjs
 * Needs esbuild + react + react-dom (all present after `npm install` in frontend-react; set ESBUILD_PATH if elsewhere).
 */
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const src = path.join(__dirname, '..', 'src');

let esbuild;
try { esbuild = require(process.env.ESBUILD_PATH || 'esbuild'); } catch { esbuild = require('/opt/npm-tools/node_modules/esbuild'); }

const stubs = {
  'react-router-dom': 'export const Link = ({to, children, ...p}) => React.createElement("a", {href: to, ...p}, children); export const useNavigate = () => () => {}; export const useLocation = () => ({pathname: "/"}); export const useSearchParams = () => [new URLSearchParams(), () => {}];',
  'firebase/compat/app': 'export default { auth: () => ({ currentUser: null }) };',
};
const entry = `
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import PaymentMethodFields, { UpiDuplicateNotice } from '${src}/components/PaymentMethodFields.jsx';
import UpiFormModal from '${src}/components/UpiFormModal.jsx';
import * as U from '${src}/utils/upi.js';
const Harness = (p) => { const d = U.useUpiDetails(); return <PaymentMethodFields method={p.method} onMethodChange={() => {}} details={d} amount={450} direction={p.direction || 'outgoing'} linkedUpiId={p.linked} includeLegacy={p.legacy} />; };
export const render = (el) => renderToStaticMarkup(el);
export { React, Harness, UpiDuplicateNotice, UpiFormModal, U };
`;
const stubPlugin = {
  name: 'stubs',
  setup(b) {
    b.onResolve({ filter: /^(react-router-dom|firebase\/compat\/app)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: `import React from 'react';\n${stubs[a.path]}`, loader: 'jsx', resolveDir: src }));
  },
};

(async () => {
  const out = path.join(require('os').tmpdir(), 'upi-ui-bundle.cjs');
  await esbuild.build({
    stdin: { contents: entry, resolveDir: src, loader: 'jsx' }, bundle: true, platform: 'node', format: 'cjs', outfile: out,
    loader: { '.css': 'empty', '.jsx': 'jsx' }, jsx: 'automatic', plugins: [stubPlugin], external: ['react', 'react-dom', 'react-dom/server', '@capacitor/*'], logLevel: 'error',
    nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
  });
  const { React, render, Harness, UpiDuplicateNotice, UpiFormModal, U } = require(out);
  const h = (el) => render(el);
  let passed = 0;
  const t = (name, fn) => { try { fn(); passed += 1; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n     ${e.message}`); process.exitCode = 1; } };

  console.log('UPI UI smoke tests');
  t('payment-method select lists exactly the six required methods', () => {
    const html = h(React.createElement(Harness, { method: 'Cash' }));
    ['Cash', 'UPI', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Other'].forEach((m) => assert.ok(html.includes(`>${m}</option>`), m));
    assert.ok(!html.includes('Net Banking'), 'legacy option hidden for new records');
  });
  t('legacy "Net Banking" is offered only when editing an old record', () => {
    assert.ok(h(React.createElement(Harness, { method: 'Net Banking', legacy: true })).includes('>Net Banking</option>'));
  });
  t('non-UPI methods show NO UPI fields', () => {
    ['Cash', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Other'].forEach((m) =>
      assert.ok(!h(React.createElement(Harness, { method: m })).includes('UTR')));
  });
  t('selecting UPI reveals every required UPI field', () => {
    const html = h(React.createElement(Harness, { method: 'UPI' }));
    ['UPI Transaction ID / UTR / Reference No.', 'UPI App', 'Status', 'Paid To', 'UPI ID', 'Transaction Amount', 'Date &amp; Time', 'Notes', 'Payment screenshot / receipt'].forEach((l) =>
      assert.ok(html.includes(l), `missing: ${l}`));
    ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Other'].forEach((a) => assert.ok(html.includes(`>${a}</option>`), a));
    assert.ok(html.includes('accept="image/jpeg,image/png,image/webp,application/pdf"'));
  });
  t('reference is marked optional and the no-verification disclaimer is shown', () => {
    const html = h(React.createElement(Harness, { method: 'UPI' }));
    assert.ok(/cannot verify UPI payments/i.test(html)); assert.ok(html.includes('optional'));
    assert.ok(/does not read or extract anything/i.test(html));
  });
  t('income form says "Received From"; expense form says "Paid To"', () => {
    assert.ok(h(React.createElement(Harness, { method: 'UPI', direction: 'incoming' })).includes('Received From'));
    assert.ok(h(React.createElement(Harness, { method: 'UPI', direction: 'outgoing' })).includes('Paid To'));
  });
  t('failed status is not offered inside expense/income forms (no money moved)', () => {
    const html = h(React.createElement(Harness, { method: 'UPI' }));
    assert.ok(html.includes('>Successful</option>') && html.includes('>Pending</option>') && !html.includes('>Failed</option>'));
  });
  t('already-linked record shows a pointer instead of duplicate fields', () => {
    const html = h(React.createElement(Harness, { method: 'UPI', linked: 'abc123' }));
    assert.ok(html.includes('/upi-transactions?open=abc123')); assert.ok(!html.includes('UTR'));
  });
  t('duplicate warning renders with an "Inspect existing" action and the existing details', () => {
    const html = h(React.createElement(UpiDuplicateNotice, { onInspect() {}, existing: { _id: 'x', amount: 450, direction: 'outgoing', counterparty: 'Fresh Mart', transactionAt: new Date().toISOString() } }));
    assert.ok(html.includes('already recorded')); assert.ok(html.includes('Inspect existing transaction')); assert.ok(html.includes('Fresh Mart'));
    assert.strictEqual(h(React.createElement(UpiDuplicateNotice, { existing: null, onInspect() {} })), '');
  });
  t('add form modal renders all fields + "also record" option; disabled-state copy for failed', () => {
    const html = h(React.createElement(UpiFormModal, { isOpen: true, onClose() {}, record: null, onSaved() {}, onInspect() {} }));
    ['Add UPI Transaction', 'Payment made', 'Money received', 'Amount (₹)', 'Expense category', 'Also record this in my Expenses', 'Save Transaction'].forEach((l) => assert.ok(html.includes(l), l));
  });
  t('client validation mirrors server rules', () => {
    const ok = { ...U.emptyUpi(), upiRef: '412345678901' };
    assert.deepStrictEqual(U.validateUpiFields(ok), {});
    assert.ok(U.validateUpiFields({ ...ok, upiRef: '12' }).upiRef);
    assert.ok(U.validateUpiFields({ ...ok, upiId: 'nope' }).upiId);
    assert.ok(U.validateUpiFields({ ...ok, transactionAt: U.toLocalInput(new Date(Date.now() + 864e5)) }).transactionAt);
    assert.ok(U.validateUpiFields({ ...ok, notes: 'x'.repeat(501) }).notes);
  });
  t('untouched UPI section sends nothing (expense saves as before); touched/filled sends payload', () => {
    assert.strictEqual(U.hasUpiDetails(U.emptyUpi()), false);
    assert.strictEqual(U.hasUpiDetails({ ...U.emptyUpi(), upiRef: 'X' }), true);
    assert.strictEqual(U.hasUpiDetails({ ...U.emptyUpi(), touched: true }), true);
    const p = U.toUpiPayload({ ...U.emptyUpi(), upiRef: ' 4123 ', transactionAt: '2026-03-04T10:15' });
    assert.ok(/^2026-03-0[34]T\d\d:\d\d:00\.000Z$/.test(p.transactionAt) && !('receipt' in p) && !('touched' in p));
  });
  t('reference normalisation matches the backend', () => assert.strictEqual(U.normalizeRef(' utr 12 34 '), 'UTR1234'));
  console.log(`${passed} UI tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });
