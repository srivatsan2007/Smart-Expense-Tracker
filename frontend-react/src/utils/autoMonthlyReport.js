import { LocalNotifications } from '@capacitor/local-notifications';
import { fetchArchives, downloadArchiveFile } from './archiveApi.js';
import { isNativeApp, checkReminderPermission, requestReminderPermission } from './localReminders.js';
import { notify } from '../components/Toast.jsx';

const REPORT_CHANNEL_ID = 'monthly-reports';
const STORAGE_PREFIX = 'rr_auto_pdf_';
let inFlight = false;

function getPreviousMonthKeyIST(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  let year = ist.getUTCFullYear();
  let month = ist.getUTCMonth(); // 0-indexed current month -> previous month is 1..12
  if (month === 0) {
    year -= 1;
    month = 12;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

function formatMonthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });
}

function getUserKey() {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    return u?._id || u?.uid || u?.email || 'default';
  } catch {
    return 'default';
  }
}

async function notifyMobileReportDownloaded(monthLabel, monthKey) {
  const title = 'Expenses Report Generated & Downloaded';
  const body = `Your expenses report for ${monthLabel} has been generated and downloaded.`;

  notify(body, 'success');

  if (isNativeApp()) {
    try {
      let perm = await checkReminderPermission();
      if (perm === 'prompt') {
        perm = await requestReminderPermission();
      }
      if (perm === 'granted') {
        try {
          await LocalNotifications.createChannel({
            id: REPORT_CHANNEL_ID,
            name: 'Monthly expense reports',
            description: 'Notifications when monthly expense PDFs are generated and downloaded',
            importance: 4,
            visibility: 1,
            vibration: true,
          });
        } catch {
          // Channel creation not supported on older Android
        }

        const notifId = 900000 + (parseInt(monthKey.replace('-', ''), 10) % 90000);
        await LocalNotifications.schedule({
          notifications: [
            {
              id: notifId,
              title,
              body,
              channelId: REPORT_CHANNEL_ID,
              schedule: { at: new Date(Date.now() + 1000) },
              extra: { route: '/history', monthKey },
            },
          ],
        });
      }
    } catch (err) {
      console.warn('Mobile notification for monthly report failed:', err);
    }
  } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        icon: '/images/rupeerise-logo.png',
      });
    } catch {
      // Ignore browser notification errors
    }
  }
}

/**
 * Checks once per month if the previous month's expense archive exists.
 * If it hasn't been auto-downloaded yet, generates & downloads the PDF and notifies the mobile device.
 */
export async function checkAndDownloadMonthlyReport() {
  if (inFlight) return;
  const token = localStorage.getItem('token');
  if (!token) return;

  const prevMonthKey = getPreviousMonthKeyIST();
  const doneKey = `${STORAGE_PREFIX}${getUserKey()}_${prevMonthKey}`;
  if (localStorage.getItem(doneKey) === 'done') return;

  inFlight = true;
  try {
    const archives = await fetchArchives();
    if (!Array.isArray(archives)) return;

    const match = archives.find((a) => a.monthKey === prevMonthKey);
    if (!match) return;

    await downloadArchiveFile(prevMonthKey, 'pdf');
    localStorage.setItem(doneKey, 'done');
    await notifyMobileReportDownloaded(match.label || formatMonthLabel(prevMonthKey), prevMonthKey);
  } catch (err) {
    console.warn('Auto monthly report check skipped:', err.message);
  } finally {
    inFlight = false;
  }
}
