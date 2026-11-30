import { useEffect } from 'react';
import {
  isNativeApp,
  getReminderFlag,
  enableReminders,
  syncBillReminders,
} from '../utils/localReminders.js';
import { checkAndDownloadMonthlyReport } from '../utils/autoMonthlyReport.js';

/**
 * Keeps the phone's bill reminders in sync and triggers automatic monthly
 * expense PDF download + mobile notification at the start of each new month.
 * Mounted once inside <Layout>, i.e. only for signed-in pages.
 */
export default function BillReminderSync() {
  useEffect(() => {
    // Check once on mount if the previous month's expense PDF should be auto-downloaded
    const reportTimer = setTimeout(() => {
      checkAndDownloadMonthlyReport();
    }, 2500);

    if (!isNativeApp()) {
      return () => clearTimeout(reportTimer);
    }

    let timer = null;
    const scheduleSync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => syncBillReminders(), 1500); // debounce bursts of changes
    };

    // First launch: ask for notification permission once, then turn reminders on.
    if (getReminderFlag() === null) {
      enableReminders();
    } else {
      scheduleSync();
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        scheduleSync();
        checkAndDownloadMonthlyReport();
      }
    };
    window.addEventListener('rupeerise:bills-changed', scheduleSync);
    window.addEventListener('rupeerise:prefs-changed', scheduleSync);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearTimeout(reportTimer);
      clearTimeout(timer);
      window.removeEventListener('rupeerise:bills-changed', scheduleSync);
      window.removeEventListener('rupeerise:prefs-changed', scheduleSync);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return null;
}
