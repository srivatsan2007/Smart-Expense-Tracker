'use strict';

const assert = require('assert');
const ExcelJS = require('exceljs');

const { buildInsights } = require('../services/insightsService');
const { parseUpiScreenshot } = require('../services/upiScreenshotParser');
const { parseStatementFile, parseCsvText, parsePdfText, parseDateValue, parseAmountValue } = require('../services/statementParser');
const { parseSmsMessage, parseSmsList } = require('../services/smsParser');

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

  console.log('=== SMS parser ===');
  test('HDFC debit SMS is parsed and can be auto-recorded', () => {
    const sms = 'Sent Rs.450.00 from HDFC Bank A/c *1234 to SURABHI KITCHEN on 12-12-26. UPI Ref 418273650192. Not you? Call 18001234.';
    const p = parseSmsMessage(sms, Date.UTC(2026, 11, 12, 10, 0));
    assert.strictEqual(p.amount, 450);
    assert.strictEqual(p.direction, 'debit');
    assert.strictEqual(p.date, '2026-12-12');
    assert.strictEqual(p.reference, '418273650192');
    assert.strictEqual(p.canAutoRecord, true);
    assert.ok(/surabhi/i.test(p.merchant), `merchant: ${p.merchant}`);
    assert.strictEqual(p.category, 'Food & Dining');
  });

  test('credit SMS is not recorded as an expense', () => {
    const p = parseSmsMessage('Rs.50000.00 credited to A/c XX1234 on 01-12-2026 by NEFT SALARY. Ref 123456789.', Date.UTC(2026, 11, 1));
    assert.strictEqual(p.direction, 'credit');
    assert.strictEqual(p.canAutoRecord, false);
  });

  test('OTP and marketing SMS are skipped', () => {
    const otp = parseSmsMessage('123456 is your OTP for login. Do not share it with anyone.', Date.now());
    assert.strictEqual(otp.canAutoRecord, false);
    const promo = parseSmsMessage('Great offer! Get 50% off on your next purchase at MyStore.', Date.now());
    assert.strictEqual(promo.canAutoRecord, false);
  });

  test('SMS without amount is skipped, not guessed', () => {
    const p = parseSmsMessage('Your A/c XX1234 has been debited. Ref 998877665544.', Date.now());
    assert.strictEqual(p.canAutoRecord, false);
  });

  test('parseSmsList gives stable importRef for dedupe', () => {
    const msg = [{ body: 'Sent Rs.450.00 from HDFC Bank A/c *1234 to SURABHI KITCHEN on 12-12-26. UPI Ref 418273650192.', date: Date.UTC(2026, 11, 12) }];
    const a = parseSmsList(msg)[0];
    const b = parseSmsList(msg)[0];
    assert.strictEqual(a.importRef, b.importRef);
    assert.ok(a.importRef.startsWith('sms:'));
  });

  if (process.exitCode) {
    console.log(`\n${passed} passed, some failed`);
  } else {
    console.log(`\nALL SMART IMPORT TESTS PASSED (${passed} tests)`);
  }
})();
