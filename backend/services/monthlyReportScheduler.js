'use strict';

const cron = require('node-cron');
const { admin } = require('../db');
const { DEFAULT_TZ, currentMonthKey } = require('./monthUtils');
const {
  datePartsInZone,
  isLastDayOfMonth,
  previousMonthKey,
  generateMonthlyReportForUser,
} = require('./monthlyReportService');
const { sendPushToUser } = require('./reminderScheduler');

async function runMonthlyReportCycle(now = new Date()) {
  try {
    const db = admin.firestore();
    const usersSnap = await db.collection('users').get();
    let generated = 0;

    for (const uDoc of usersSnap.docs) {
      const userId = uDoc.id;
      const userData = uDoc.data() || {};
      const tz = userData.timeZone || DEFAULT_TZ;
      const curKey = currentMonthKey(now, tz);
      const prevKey = previousMonthKey(curKey);
      const { hour } = datePartsInZone(now, tz);

      // 1. Catch up previous month if missed due to downtime
      const targets = [prevKey];

      // 2. On the last calendar day of the month (from 20:00 onwards in user's timezone), generate current month
      if (isLastDayOfMonth(now, tz) && hour >= 20) {
        targets.push(curKey);
      }

      for (const key of targets) {
        try {
          const res = await generateMonthlyReportForUser(db, userId, key, { tz, now });
          if (!res.skipped) {
            generated++;
            await sendPushToUser(userId, {
              title: 'Your Monthly Financial Report is Ready!',
              body: `Your ${res.doc.label} financial report is ready to download.`,
              icon: '/images/rupeerise-logo.png',
              badge: '/favicon.png',
              url: '/history',
              data: { type: 'monthly_report', monthKey: key, url: '/history' },
            }).catch(() => {});
          }
        } catch (err) {
          console.error(`[MonthlyReportScheduler] Failed for ${userId} (${key}):`, err.message);
        }
      }
    }

    if (generated > 0) {
      console.log(`[MonthlyReportScheduler] Generated ${generated} monthly report(s).`);
    }
    return { generated };
  } catch (err) {
    console.error('[MonthlyReportScheduler] Cycle error:', err.message);
    return { error: err.message };
  }
}

function initMonthlyReportScheduler() {
  console.log('[MonthlyReportScheduler] Initialized (Cron: 0 * * * *)');
  cron.schedule('0 * * * *', () => {
    runMonthlyReportCycle();
  });
  setTimeout(() => {
    runMonthlyReportCycle();
  }, 15000);
}

module.exports = {
  runMonthlyReportCycle,
  initMonthlyReportScheduler,
};
