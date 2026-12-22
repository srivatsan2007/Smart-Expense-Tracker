import { useCallback, useEffect, useState } from 'react';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { formatINR } from '../utils/formatters.js';
import { notify } from './Toast.jsx';
import { GraduationCap, Plus, Trash2 } from './Icons.jsx';

export default function StudentFinanceSection() {
  const [settings, setSettings] = useState(null);
  const [pocketMoney, setPocketMoney] = useState(null);
  const [fees, setFees] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [allowanceAmount, setAllowanceAmount] = useState('');
  const [allowanceType, setAllowanceType] = useState('monthly');
  const [feeName, setFeeName] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [feeDue, setFeeDue] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/student-finance/overview', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setSettings(data.settings);
        setPocketMoney(data.pocketMoney);
        setFees(Array.isArray(data.fees) ? data.fees : []);
        setReport(data.semesterReport || null);
      }
    } catch {
      notify('Could not load student finance settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const saveSettings = async (patch) => {
    setSaving(true);
    try {
      const res = await fetch('/api/student-finance/settings', {
        method: 'PUT',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setSettings(data.settings);
      window.dispatchEvent(new Event('rupeerise:student-mode-changed'));
      notify('Student Finance settings saved.', 'success');
    } catch {
      notify('Failed to save student settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const addAllowance = async (e) => {
    e.preventDefault();
    const amt = Number(allowanceAmount);
    if (!amt || amt <= 0) return;
    try {
      const res = await fetch('/api/student-finance/allowance', {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: allowanceType, amount: amt }),
      });
      if (!res.ok) throw new Error();
      setAllowanceAmount('');
      notify('Pocket money recorded.', 'success');
      load();
    } catch {
      notify('Failed to record pocket money.', 'error');
    }
  };

  const addFee = async (e) => {
    e.preventDefault();
    if (!feeName.trim() || !feeAmount || !feeDue) return;
    try {
      const res = await fetch('/api/student-finance/fees', {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: feeName.trim(), amount: Number(feeAmount), dueDate: feeDue }),
      });
      if (!res.ok) throw new Error();
      setFeeName('');
      setFeeAmount('');
      setFeeDue('');
      notify('College fee reminder added.', 'success');
      load();
    } catch {
      notify('Failed to add fee reminder.', 'error');
    }
  };

  const removeFee = async (id) => {
    try {
      const res = await fetch(`/api/student-finance/fees/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        setFees((prev) => prev.filter((f) => f._id !== id));
        notify('Fee reminder deleted.');
      }
    } catch {
      notify('Failed to delete fee reminder.', 'error');
    }
  };

  if (loading || !settings) {
    return (
      <div className="glass-card" style={{ marginBottom: 20 }}>
        <div className="skeleton" style={{ height: 64, borderRadius: 10 }} />
      </div>
    );
  }

  return (
    <div className="glass-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: settings.enabled ? 16 : 0, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10,
            background: 'var(--primary-light)', color: 'var(--primary-color)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <GraduationCap size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Student Finance Mode</h3>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Optional mode with pocket money tracker, semester budgets, and college fee reminders.
            </p>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 600, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={Boolean(settings.enabled)}
            disabled={saving}
            onChange={(e) => saveSettings({ enabled: e.target.checked })}
          />
          {settings.enabled ? 'Enabled' : 'Disabled'}
        </label>
      </div>

      {settings.enabled && (
        <div style={{ display: 'grid', gap: 16 }}>
          {/* Budgets & Semester Dates */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>Weekly Budget (₹)</label>
              <input
                type="number"
                className="form-input"
                value={settings.budgets.weeklyLimit || ''}
                onChange={(e) => setSettings((s) => ({ ...s, budgets: { ...s.budgets, weeklyLimit: Number(e.target.value) || 0 } }))}
              />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>Monthly Budget (₹)</label>
              <input
                type="number"
                className="form-input"
                value={settings.budgets.monthlyLimit || ''}
                onChange={(e) => setSettings((s) => ({ ...s, budgets: { ...s.budgets, monthlyLimit: Number(e.target.value) || 0 } }))}
              />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>Semester Budget (₹)</label>
              <input
                type="number"
                className="form-input"
                value={settings.budgets.semesterLimit || ''}
                onChange={(e) => setSettings((s) => ({ ...s, budgets: { ...s.budgets, semesterLimit: Number(e.target.value) || 0 } }))}
              />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>Semester Start</label>
              <input
                type="date"
                className="form-input"
                value={settings.semester.startDate || ''}
                onChange={(e) => setSettings((s) => ({ ...s, semester: { ...s.semester, startDate: e.target.value } }))}
              />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>Semester End</label>
              <input
                type="date"
                className="form-input"
                value={settings.semester.endDate || ''}
                onChange={(e) => setSettings((s) => ({ ...s, semester: { ...s.semester, endDate: e.target.value } }))}
              />
            </div>
          </div>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => saveSettings({ budgets: settings.budgets, semester: settings.semester })}
            >
              {saving ? 'Saving...' : 'Save Budgets & Semester'}
            </button>
          </div>

          {/* Pocket Money Tracker */}
          <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-main)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ fontSize: '0.9rem' }}>Pocket Money Tracker</strong>
              {pocketMoney && (
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Remaining this month: <strong style={{ color: 'var(--success-color)' }}>{formatINR(pocketMoney.remainingAllowance)}</strong>
                </span>
              )}
            </div>
            <form onSubmit={addAllowance} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select className="form-input" value={allowanceType} onChange={(e) => setAllowanceType(e.target.value)} style={{ maxWidth: 140 }}>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="extra">Extra</option>
              </select>
              <input
                type="number"
                className="form-input"
                placeholder="Amount (₹)"
                value={allowanceAmount}
                onChange={(e) => setAllowanceAmount(e.target.value)}
                style={{ flex: 1, minWidth: 120 }}
              />
              <button type="submit" className="btn btn-secondary"><Plus size={14} /> Add</button>
            </form>
          </div>

          {/* College Fee Reminders */}
          <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-main)', border: '1px solid var(--border-color)' }}>
            <strong style={{ fontSize: '0.9rem', display: 'block', marginBottom: 8 }}>College Fee Reminders</strong>
            <form onSubmit={addFee} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <input type="text" className="form-input" placeholder="Fee name" value={feeName} onChange={(e) => setFeeName(e.target.value)} style={{ flex: 2, minWidth: 140 }} />
              <input type="number" className="form-input" placeholder="Amount" value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} style={{ flex: 1, minWidth: 100 }} />
              <input type="date" className="form-input" value={feeDue} onChange={(e) => setFeeDue(e.target.value)} style={{ flex: 1, minWidth: 130 }} />
              <button type="submit" className="btn btn-secondary"><Plus size={14} /> Add Fee</button>
            </form>
            {fees.length > 0 && (
              <div style={{ display: 'grid', gap: 6 }}>
                {fees.map((f) => (
                  <div key={f._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem' }}>
                    <span><strong>{f.name}</strong> • {formatINR(f.amount)} • Due {f.dueDate}</span>
                    <button type="button" className="btn btn-ghost" onClick={() => removeFee(f._id)} style={{ padding: 4, color: 'var(--danger-color)' }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Semester Summary */}
          {report && (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              <span>Semester total: <strong style={{ color: 'var(--text-color)' }}>{formatINR(report.totalSemesterExpenses)}</strong></span>
              <span>Transport: <strong>{formatINR(report.transportExpenses)}</strong></span>
              <span>Food: <strong>{formatINR(report.foodExpenses)}</strong></span>
              <span>Education: <strong>{formatINR(report.educationExpenses)}</strong></span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
