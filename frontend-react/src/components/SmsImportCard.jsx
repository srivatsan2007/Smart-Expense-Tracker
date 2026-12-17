import { useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { notify } from './Toast.jsx';
import { getFreshToken } from '../hooks/useAuth.js';
import { Smartphone, RefreshCw, CheckCircle2, AlertTriangle } from './Icons.jsx';

const SmsReader = Capacitor.isNativePlatform() ? registerPlugin('SmsReader') : null;

// Android only: reads bank SMS messages from the phone inbox and sends them to the backend.
// The backend saves only clear outgoing payments and skips OTP / promo / unclear messages.
export default function SmsImportCard() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const native = Boolean(SmsReader);

  const handleSync = async () => {
    setError('');
    setResult(null);
    setBusy(true);
    try {
      const perm = await SmsReader.requestSmsPermission();
      if (!perm || perm.granted !== true) {
        setError('SMS permission was not allowed. Allow it in phone settings to use SMS sync.');
        return;
      }
      const inbox = await SmsReader.readInbox({ sinceDays: 30 });
      const messages = Array.isArray(inbox?.messages) ? inbox.messages : [];
      if (!messages.length) {
        setResult({ checked: 0, imported: 0, duplicates: 0, skipped: 0 });
        return;
      }
      const token = await getFreshToken();
      const res = await fetch('/api/sms/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || 'SMS import failed.');
      setResult(data);
      notify(data.imported ? `Added ${data.imported} expense${data.imported === 1 ? '' : 's'} from SMS.` : 'No new payment SMS to add.', data.imported ? 'success' : 'info');
      if (data.imported) window.dispatchEvent(new Event('rupeerise:expenses-changed'));
    } catch (err) {
      setError(err.message || 'Could not read SMS messages.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <div
          style={{
            width: 42,
            height: 42,
            borderRadius: 12,
            background: 'var(--primary-light)',
            color: 'var(--primary-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Smartphone size={22} />
        </div>
        <div>
          <h3 style={{ fontSize: '1.05rem', fontWeight: 600, margin: 0 }}>SMS Expense Sync (Android)</h3>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
            Read bank payment SMS from the last 30 days and add them as expenses. OTP and offer messages are ignored.
          </p>
        </div>
      </div>

      {!native ? (
        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
          SMS sync works only in the RupeeRise Android app. On the web you can use Bank Statement Import or share a UPI screenshot instead.
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" onClick={handleSync} disabled={busy}>
              {busy ? 'Checking SMS...' : <><RefreshCw size={15} /> Sync bank SMS now</>}
            </button>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Messages are read on the phone. Only payment details are sent to your account.
            </span>
          </div>
          {error && (
            <div style={{ marginTop: 10, fontSize: '0.84rem', color: 'var(--danger-color)' }}>
              <AlertTriangle size={14} /> {error}
            </div>
          )}
          {result && (
            <div style={{ marginTop: 10, fontSize: '0.84rem', color: 'var(--text-color)', display: 'flex', gap: 8, alignItems: 'center' }}>
              <CheckCircle2 size={16} color="var(--success-color)" />
              Checked {result.checked} messages. Added {result.imported}, already saved {result.duplicates}, skipped {result.skipped}.
            </div>
          )}
        </>
      )}
    </div>
  );
}
