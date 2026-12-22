'use strict';

const assert = require('assert');
const ExcelJS = require('exceljs');

const { buildInsights } = require('../services/insightsService');
const { parseUpiScreenshot, reconcileOcrResults } = require('../services/upiScreenshotParser');
const { recordImportedExpense } = require('../services/importRecorder');
const { createFakeFirestore } = require('./helpers/fakeFirestore');
const { parseStatementFile, parseCsvText, parsePdfText, parseDateValue, parseAmountValue } = require('../services/statementParser');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

(async () => {
  console.log('=== Insights ===');
  const now = new Date(2026, 11, 10); // 10 Dec 2026, 31 days in month
  test('budget pace warning when spending is ahead', () => {
    const res = buildInsights({
      expenses: [{ amount: 5000, category: 'Food', date: '2026-12-03' }],
      budget: { monthlyLimit: 10000 },
      now,
    });
    const ids = res.insights.map((i) => i.id);
    assert.ok(ids.includes('budget-ahead'));
    assert.ok(ids.includes('safe-daily'));
    assert.ok(!ids.includes('budget-over'));
  });

  test('over budget message when limit crossed', () => {
    const res = buildInsights({
      expenses: [{ amount: 12000, category: 'Shopping', date: '2026-12-02' }],
      budget: { monthlyLimit: 10000 },
      now,
    });
    assert.ok(res.insights.some((i) => i.id === 'budget-over'));
    assert.ok(res.insights.some((i) => i.id === 'top-category'));
  });

  test('category jump compared with last month archive', () => {
    const res = buildInsights({
      expenses: [{ amount: 3000, category: 'Grocery', date: '2026-12-02' }],
      lastMonth: { expenses: [{ amount: 1000, category: 'Grocery' }] },
      now,
    });
    assert.ok(res.insights.some((i) => i.id === 'cat-up-Grocery'));
  });

  test('overdue and due-soon bills', () => {
    const res = buildInsights({
      bills: [
        { billName: 'A', amount: 500, dueDate: '2026-12-01T00:00:00.000Z', status: 'pending' },
        { billName: 'B', amount: 700, dueDate: '2026-12-15T00:00:00.000Z', status: 'pending' },
        { billName: 'C', amount: 900, dueDate: '2026-12-05T00:00:00.000Z', status: 'paid' },
      ],
      now,
    });
    assert.ok(res.insights.some((i) => i.id === 'bills-overdue'));
    assert.ok(res.insights.some((i) => i.id === 'bills-due-soon'));
  });

  test('empty data gives a friendly message', () => {
    const res = buildInsights({ now });
    assert.strictEqual(res.insights[0].id, 'welcome');
  });

  console.log('=== UPI screenshot parser ===');
  const gpayText = `Transaction Successful
Paid to
Surabhi Kitchen World
₹1,850
12 Dec 2026, 3:18 PM
Transaction ID 418273650192
Google Pay
Paid using Bank of India - 1234`;
  test('GPay outgoing payment is auto-recorded with amount, merchant, date, category, ref', () => {
    const p = parseUpiScreenshot(gpayText, { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 1850);
    assert.strictEqual(p.direction, 'outgoing');
    assert.strictEqual(p.date, '2026-12-12');
    assert.ok(/surabhi/i.test(p.merchant), `merchant: ${p.merchant}`);
    assert.strictEqual(p.category, 'Food & Dining');
    assert.strictEqual(p.reference, '418273650192');
    assert.strictEqual(p.app, 'Google Pay');
    assert.strictEqual(p.canAutoRecord, true);
  });

  test('received money is not recorded as an expense', () => {
    const p = parseUpiScreenshot('Money Received\n₹2,500\nFrom Rahul Sharma\nPhonePe\nToday', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 2500);
    assert.strictEqual(p.direction, 'incoming');
    assert.strictEqual(p.canAutoRecord, false);
    assert.ok(/received/i.test(p.reason));
  });

  test('balance line is not taken as the payment amount', () => {
    const p = parseUpiScreenshot('Paid to Zepto\n₹320\nAvailable balance ₹15,000', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 320);
    assert.strictEqual(p.direction, 'outgoing');
  });

  test('screenshot without a clear payment is not recorded', () => {
    const p = parseUpiScreenshot('Hello this is a chat screenshot', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.canAutoRecord, false);
    assert.strictEqual(p.amount, null);
  });

  test('yesterday date fallback and UTR extraction', () => {
    const p = parseUpiScreenshot('Paid to Airtel\nRs 599\nYesterday\nUTR 987654321012', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.date, '2026-12-16');
    assert.strictEqual(p.reference, '987654321012');
    assert.strictEqual(p.category, 'Utilities');
  });

  test('bare amount near "paid" without the rupee symbol is found', () => {
    const p = parseUpiScreenshot('Transaction Successful\nPaid 450 to Chai Point\nPhonePe\n12 Dec 2026', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 450);
    assert.strictEqual(p.canAutoRecord, true);
  });

  test('amount on its own line with no rupee symbol is found; ids and dates are ignored', () => {
    const p = parseUpiScreenshot('Paid to Zepto\n320\n12 Dec 2026, 3:18 PM\nTransaction ID 418273650192', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 320);
    assert.strictEqual(p.canAutoRecord, true);
  });

  test('screenshot with only dates and ids gives no amount', () => {
    const p = parseUpiScreenshot('Paid to Shop\n12 Dec 2026, 3:18 PM\nUTR 987654321012', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, null);
    assert.strictEqual(p.canAutoRecord, false);
  });

  test('exact Indian currency values are preserved without extra digits', () => {
    const cases = [
      ['₹1', 1],
      ['₹5', 5],
      ['₹10', 10],
      ['₹10.00', 10],
      ['₹20', 20],
      ['₹210', 210],
      ['₹1,250.50', 1250.5],
      ['₹1,25,000.50', 125000.5],
      ['Rs. 10', 10],
      ['INR 10.00', 10],
    ];
    for (const [label, expected] of cases) {
      const p = parseUpiScreenshot(`Payment Successful\nPaid to Metro\n${label}\nGoogle Pay\nUTR 418273650192`, { fallbackDate: '2026-12-17' });
      assert.strictEqual(p.amount, expected, `${label} should parse as ${expected}, got ${p.amount}`);
      assert.strictEqual(p.ambiguous, false, `${label} should not be ambiguous`);
      assert.strictEqual(p.canAutoRecord, true);
    }
  });

  test('misread ₹ glyph (210) with explicit ₹10 detail row records ₹10, not ₹210', () => {
    const text = `Payment Successful
210
Paid to CUMTA
Amount paid ₹10
12 Dec 2026, 9:15 AM
Transaction ID 4182 7365 0192
Google Pay`;
    const p = parseUpiScreenshot(text, { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 10);
    assert.strictEqual(p.ambiguous, false);
    assert.strictEqual(p.canAutoRecord, true);
    assert.strictEqual(p.reference, '418273650192');
  });

  test('OCR symbol confidence flags low-confidence leading "2" in "210" as ambiguous instead of saving ₹210', () => {
    const ocrLayout = {
      width: 1080,
      height: 2400,
      lines: [
        { text: 'Payment Successful', confidence: 95, bbox: { x0: 200, y0: 200, x1: 880, y1: 260 }, words: [] },
        {
          text: '210',
          confidence: 82,
          bbox: { x0: 420, y0: 360, x1: 660, y1: 480 },
          words: [{
            text: '210',
            confidence: 82,
            bbox: { x0: 420, y0: 360, x1: 660, y1: 480 },
            symbols: [
              { text: '2', confidence: 48 },
              { text: '1', confidence: 96 },
              { text: '0', confidence: 95 },
            ],
          }],
        },
        { text: 'Paid to CUMTA', confidence: 94, bbox: { x0: 300, y0: 540, x1: 780, y1: 590 }, words: [] },
        { text: 'UTR 612345678901', confidence: 92, bbox: { x0: 200, y0: 800, x1: 880, y1: 850 }, words: [] },
      ],
    };
    const p = parseUpiScreenshot('Payment Successful\n210\nPaid to CUMTA\nUTR 612345678901', {
      fallbackDate: '2026-12-17',
      ocrLayout,
    });
    assert.strictEqual(p.ambiguous, true);
    assert.strictEqual(p.canAutoRecord, false);
    assert.strictEqual(p.amount, 10);
  });

  test('unrelated numbers (rewards, cashback, mobile, UPI ID, bank digits, other transactions) are excluded', () => {
    const phonePeText = `Transaction Successful
Paid to Metro Rail
₹10
You earned ₹50 cashback
Scratch card reward up to ₹200
UPI ID: metro210@ybl
Mobile: +91 98765 43210
Debited from Bank XXXX 1234
Available balance ₹12,450.75
PhonePe Transaction ID
T261217123456789012
Recent transactions
Paid to Store ₹450`;
    const p = parseUpiScreenshot(phonePeText, { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 10);
    assert.strictEqual(p.ambiguous, false);
    assert.strictEqual(p.canAutoRecord, true);
    assert.strictEqual(p.app, 'PhonePe');
  });

  test('Paytm and Bank UPI app formats preserve small and decimal amounts', () => {
    const paytm = parseUpiScreenshot('Paid Successfully\nTo Local Bus\n₹20\nPaytm\nUPI Ref No: 501234567890\n12 Dec 2026, 8:05 AM', { fallbackDate: '2026-12-17' });
    assert.strictEqual(paytm.amount, 20);
    assert.strictEqual(paytm.app, 'Paytm');
    assert.strictEqual(paytm.canAutoRecord, true);

    const bank = parseUpiScreenshot('Payment Successful\nAmount Paid: INR 1,250.50\nPaid to Electric Board\nRRN: 601234567890', { fallbackDate: '2026-12-17' });
    assert.strictEqual(bank.amount, 1250.5);
    assert.strictEqual(bank.reference, '601234567890');
    assert.strictEqual(bank.canAutoRecord, true);
  });

  test('hero prominent amount in OCR layout beats smaller unlabelled currency text', () => {
    const ocrLayout = {
      width: 1080,
      height: 2400,
      lines: [
        { text: 'Paid to Station Counter', confidence: 95, bbox: { x0: 200, y0: 200, x1: 880, y1: 250 }, words: [] },
        { text: '₹10', confidence: 94, bbox: { x0: 420, y0: 360, x1: 660, y1: 500 }, words: [] },
        { text: 'Note: Ticket ₹210', confidence: 90, bbox: { x0: 200, y0: 1900, x1: 880, y1: 1940 }, words: [] },
      ],
    };
    const p = parseUpiScreenshot('Paid to Station Counter\n₹10\nNote: Ticket ₹210', {
      fallbackDate: '2026-12-17',
      ocrLayout,
    });
    assert.strictEqual(p.amount, 10);
    assert.strictEqual(p.ambiguous, false);
    assert.strictEqual(p.canAutoRecord, true);
  });

  test('ambiguous screenshot with two competing amounts asks for confirmation instead of guessing', () => {
    const p = parseUpiScreenshot('Payment Successful\nPaid to Vendor\n₹10\n₹210\nGoogle Pay', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.ambiguous, true);
    assert.strictEqual(p.canAutoRecord, false);
    assert.ok(/confirm/i.test(p.reason));
  });

  test('digits on separate lines are never merged together', () => {
    const p = parseUpiScreenshot('Payment Successful\n2\n₹10\nPaid to Shop', { fallbackDate: '2026-12-17' });
    assert.strictEqual(p.amount, 10);
    assert.strictEqual(p.canAutoRecord, true);
  });

  test('expected payment table values and convenience fee exclusion', () => {
    const table = [
      ['₹1', 1],
      ['₹5', 5],
      ['₹10', 10],
      ['₹20', 20],
      ['₹50', 50],
      ['₹100', 100],
      ['₹210', 210],
      ['₹10.50', 10.5],
      ['₹1,250.50', 1250.5],
    ];
    for (const [display, expected] of table) {
      const p = parseUpiScreenshot(`Payment Successful\nAmount paid ${display}\nConvenience fee ₹2.50\nGST ₹0.45\nPaid to Transit`, { fallbackDate: '2026-12-17' });
      assert.strictEqual(p.amount, expected, `${display} -> ${expected}`);
      assert.strictEqual(p.canAutoRecord, true);
    }
  });

  test('OCR pass reconciliation asks for confirmation when original and preprocessed passes disagree', () => {
    const orig = parseUpiScreenshot('Payment Successful\nPaid to Vendor\n₹10', { fallbackDate: '2026-12-17' });
    const retryDisagree = parseUpiScreenshot('Payment Successful\nPaid to Vendor\n₹210', { fallbackDate: '2026-12-17' });
    const conflict = reconcileOcrResults(orig, retryDisagree);
    assert.strictEqual(conflict.ambiguous, true);
    assert.strictEqual(conflict.canAutoRecord, false);
    assert.deepStrictEqual(conflict.amountCandidates, [10, 210]);

    const retryAgree = parseUpiScreenshot('Payment Successful\nPaid to Vendor\n₹10.00', { fallbackDate: '2026-12-17' });
    const agreed = reconcileOcrResults(orig, retryAgree);
    assert.strictEqual(agreed.ambiguous, false);
    assert.strictEqual(agreed.amount, 10);
    assert.strictEqual(agreed.amountConfidence, 'high');
    assert.strictEqual(agreed.canAutoRecord, true);
  });

  await asyncTest('fakeFirestore persists exact parsed amount and prevents duplicate UPI share imports', async () => {
    const db = createFakeFirestore();
    const parsed = parseUpiScreenshot('Payment Successful\nPaid to CUMTA\nAmount paid ₹10\n12 Dec 2026, 9:15 AM\nTransaction ID 418273650192\nGoogle Pay', { fallbackDate: '2026-12-17' });
    assert.strictEqual(parsed.amount, 10);
    assert.strictEqual(parsed.canAutoRecord, true);

    const first = await recordImportedExpense(db, 'user-1', {
      amount: parsed.amount,
      category: parsed.category,
      description: `Paid to ${parsed.merchant}`,
      date: parsed.date,
      paymentMethod: 'UPI',
      importSource: 'upi_screenshot',
      importRef: 'upi:ref418273650192',
    });
    assert.strictEqual(first.status, 'imported');
    assert.strictEqual(first.expense.amount, 10);

    const second = await recordImportedExpense(db, 'user-1', {
      amount: parsed.amount,
      category: parsed.category,
      description: `Paid to ${parsed.merchant}`,
      date: parsed.date,
      paymentMethod: 'UPI',
      importSource: 'upi_screenshot',
      importRef: 'upi:ref418273650192',
    });
    assert.strictEqual(second.status, 'duplicate');
    assert.strictEqual(second.expense.amount, 10);
  });

  console.log('=== Bank statement parser ===');
  test('date and amount parsing (Indian format)', () => {
    assert.strictEqual(parseDateValue('05/12/2026'), '2026-12-05');
    assert.strictEqual(parseDateValue('05-Dec-2026'), '2026-12-05');
    assert.strictEqual(parseDateValue('2026-12-05'), '2026-12-05');
    assert.strictEqual(parseAmountValue('1,250.50').amount, 1250.5);
    assert.strictEqual(parseAmountValue('(500.00)').negative, true);
    assert.strictEqual(parseAmountValue('abc'), null);
  });

  test('CSV with Debit/Credit columns', () => {
    const csv = [
      'Date,Narration,Debit,Credit,Balance',
      '01/12/2026,UPI-SWIGGY ORDER 123,450.00,,14550.00',
      '02/12/2026,SALARY CREDIT ACME PVT LTD,,50000.00,64550.00',
      '03/12/2026,ATM WITHDRAWAL 2000,2000.00,,62550.00',
    ].join('\n');
    const rows = parseCsvText(csv);
    assert.strictEqual(rows.length, 3);
    assert.strictEqual(rows[0].date, '2026-12-01');
    assert.strictEqual(rows[0].amount, 450);
    assert.strictEqual(rows[0].direction, 'debit');
    assert.strictEqual(rows[0].category, 'Food & Dining');
    assert.strictEqual(rows[1].direction, 'credit');
    assert.strictEqual(rows[2].direction, 'debit');
    assert.ok(rows[0].importRef.startsWith('stmt:'));
    assert.strictEqual(rows[0].importRef, parseCsvText(csv)[0].importRef, 'importRef must be stable');
  });

  test('CSV with single Amount + type column (Dr/Cr)', () => {
    const csv = 'Txn Date,Particulars,Amount,Type\n2026-12-04,Amazon Pay,1,299.00,DR\n2026-12-05,Cashback,50.00,CR\n'.replace(',1,299.00', ',"1,299.00"');
    const rows = parseCsvText(csv);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0].amount, 1299);
    assert.strictEqual(rows[0].direction, 'debit');
    assert.strictEqual(rows[1].direction, 'credit');
  });

  await asyncTest('XLSX statement gives the same rows', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Statement');
    ws.addRow(['Date', 'Description', 'Withdrawal Amt', 'Deposit Amt', 'Balance']);
    ws.addRow(['05/12/2026', 'UBER INDIA', 250, '', 9750]);
    ws.addRow(['06/12/2026', 'REFUND AMAZON', '', 500, 10250]);
    const buffer = await wb.xlsx.writeBuffer();
    const rows = await parseStatementFile({ buffer: Buffer.from(buffer), filename: 'statement.xlsx', mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0].amount, 250);
    assert.strictEqual(rows[0].category, 'Transportation');
    assert.strictEqual(rows[1].direction, 'credit');
  });

  test('PDF text lines with date and amounts', () => {
    const text = 'Statement of Account\n12/12/2026 UPI/PAYTM/123456 ZEPTO 320.00 15000.00\n13/12/2026 NEFT SALARY CREDITED 45000.00 60000.00\n';
    const rows = parsePdfText(text);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0].date, '2026-12-12');
    assert.strictEqual(rows[0].amount, 320);
    assert.strictEqual(rows[0].description.includes('ZEPTO'), true);
  });

  await asyncTest('unsupported file type is rejected with a clear message', async () => {
    await assert.rejects(
      parseStatementFile({ buffer: Buffer.from('hello'), filename: 'notes.txt', mimetype: 'text/plain' }),
      (err) => /CSV, XLSX or PDF/.test(err.message)
    );
  });

  if (process.exitCode) {
    console.log(`\n${passed} passed, some failed`);
  } else {
    console.log(`\nALL SMART IMPORT TESTS PASSED (${passed} tests)`);
  }
})();
