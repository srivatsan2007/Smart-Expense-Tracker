// Monthly Financial Report API helpers for RupeeRise
import { getFreshAuthHeaders } from '../hooks/useAuth.js';

/**
 * Fetch all monthly reports for the current user.
 * Also triggers catch-up generation on the server for the previous month.
 * @returns {Promise<Array>}
 */
export async function fetchMonthlyReports() {
  const headers = await getFreshAuthHeaders();
  const res = await fetch('/api/monthly-reports', { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to fetch monthly reports');
  }
  const data = await res.json();
  return Array.isArray(data.reports) ? data.reports : [];
}

/**
 * Fetch reports that are generated but not yet downloaded / notification not read.
 * @returns {Promise<Array>}
 */
export async function fetchPendingMonthlyReports() {
  const headers = await getFreshAuthHeaders();
  const res = await fetch('/api/monthly-reports/pending', { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to fetch pending reports');
  }
  const data = await res.json();
  return Array.isArray(data.reports) ? data.reports : [];
}

/**
 * Fetch a single monthly report's full detail.
 * @param {string} key - e.g. "2026-11"
 * @returns {Promise<Object>}
 */
export async function fetchMonthlyReport(key) {
  const headers = await getFreshAuthHeaders();
  const res = await fetch(`/api/monthly-reports/${key}`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to fetch report');
  }
  return res.json();
}

/**
 * Download the PDF for a monthly report as a browser file download.
 * @param {string} key    - e.g. "2026-11"
 * @param {string} label  - e.g. "November 2026" (used as filename)
 * @returns {Promise<boolean>} true if download was initiated
 */
export async function downloadMonthlyReportPdf(key, label) {
  const headers = await getFreshAuthHeaders();
  const res = await fetch(`/api/monthly-reports/${key}/pdf`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to download PDF');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const filename = `Monthly_Financial_Report_${(label || key).replace(/\s+/g, '_')}.pdf`;

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

/**
 * Acknowledge that a report was downloaded and / or its notification was read.
 * @param {string} key
 * @param {{ downloaded?: boolean, notificationRead?: boolean }} opts
 */
export async function acknowledgeMonthlyReport(key, opts = {}) {
  const headers = await getFreshAuthHeaders();
  await fetch(`/api/monthly-reports/${key}/ack`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
}

/**
 * Force-regenerate a monthly report (e.g. after a failure).
 * @param {string} key
 */
export async function retryMonthlyReport(key) {
  const headers = await getFreshAuthHeaders();
  const res = await fetch(`/api/monthly-reports/${key}/retry`, {
    method: 'POST',
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Retry failed');
  }
  return res.json();
}
