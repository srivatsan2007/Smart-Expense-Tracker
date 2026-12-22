import { useCallback, useEffect, useState } from 'react';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { formatINR } from '../utils/formatters.js';
import { notify } from './Toast.jsx';
import { GraduationCap, Plus, Trash2, Check } from './Icons.jsx';
import './StudentFinanceSection.css';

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
      if (patch.budgets || patch.semester) load();
    } catch {
      notify('Failed to save student settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const addAllowance = async (e) => {
    e.preventDefault();
    const amt = Number(allowanceAmount);
    if (!amt || amt <= 0) {
      notify('Enter a valid pocket money amount.', 'warning');
      return;
    }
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
    if (!feeName.trim() || !feeAmount || !feeDue) {
      notify('Please fill fee name, amount, and due date.', 'warning');
      return;
    }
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
      <div className="sf-card">
        <div className="skeleton" style={{ height: 68, borderRadius: 12 }} />
      </div>
    );
  }

  const remaining = Number(pocketMoney?.remainingAllowance || 0);
  const semSpent = Number(report?.totalSemesterExpenses || 0);
  const semBudget = Number(settings.budgets?.semesterLimit || 0);
  const semPct = semBudget > 0 ? Math.min(100, Math.round((semSpent / semBudget) * 100)) : 0;

  return (
    <div className="sf-card">
      <div className={`sf-header${settings.enabled ? ' sf-header-open' : ''}`}>
        <div className="sf-brand">
          <div className="sf-icon-badge">
            <GraduationCap size={22} />
          </div>
          <div>
            <h3 className="sf-title">Student Finance Mode</h3>
            <p className="sf-subtitle">
              Optional mode with pocket money tracker, semester budgets &amp; college fee reminders.
            </p>
          </div>
        </div>
        <label className="sf-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.enabled)}
            disabled={saving}
            onChange={(e) => saveSettings({ enabled: e.target.checked })}
          />
          <span className="sf-switch" aria-hidden="true" />
          <span>{settings.enabled ? 'Enabled' : 'Disabled'}</span>
        </label>
      </div>

      {settings.enabled && (
        <div className="sf-body">
          {/* Semester Summary Stat Cards */}
          <div className="sf-stats-grid">
            <div className="sf-stat sf-stat-primary">
              <div className="sf-stat-label">Semester Total</div>
              <div className="sf-stat-value">{formatINR(semSpent)}</div>
            </div>
            <div className="sf-stat">
              <div className="sf-stat-label">Transport</div>
              <div className="sf-stat-value">{formatINR(report?.transportExpenses || 0)}</div>
            </div>
            <div className="sf-stat">
              <div className="sf-stat-label">Food &amp; Snacks</div>
              <div className="sf-stat-value">{formatINR(report?.foodExpenses || 0)}</div>
            </div>
            <div className="sf-stat">
              <div className="sf-stat-label">Education</div>
              <div className="sf-stat-value">{formatINR(report?.educationExpenses || 0)}</div>
            </div>
          </div>

          {semBudget > 0 && (
            <div className="sf-progress-wrap" style={{ marginTop: -4 }}>
              <div className="sf-progress-meta">
                <span>Semester budget used: <strong>{semPct}%</strong></span>
                <span>{formatINR(semSpent)} / {formatINR(semBudget)}</span>
              </div>
              <div className="sf-progress-track">
                <div
                  className="sf-progress-bar"
                  style={{
                    width: `${semPct}%`,
                    background: semSpent > semBudget ? '#dc2626' : semPct >= 80 ? '#d97706' : '#174c37',
                  }}
                />
              </div>
            </div>
          )}

          {/* Budgets & Semester Dates */}
          <div className="sf-panel">
            <div className="sf-panel-head">
              <div>
                <h4 className="sf-panel-title">Budgets &amp; Semester Period</h4>
                <p className="sf-panel-sub">Set your spending limits and active semester date range.</p>
              </div>
            </div>

            <div className="sf-grid-3">
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-weekly">Weekly Budget</label>
                <div className="sf-input-wrap">
                  <span className="sf-rupee">₹</span>
                  <input
                    id="sf-weekly"
                    type="number"
                    className="sf-input"
                    placeholder="0"
                    value={settings.budgets.weeklyLimit || ''}
                    onChange={(e) => setSettings((s) => ({ ...s, budgets: { ...s.budgets, weeklyLimit: Number(e.target.value) || 0 } }))}
                  />
                </div>
              </div>
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-monthly">Monthly Budget</label>
                <div className="sf-input-wrap">
                  <span className="sf-rupee">₹</span>
                  <input
                    id="sf-monthly"
                    type="number"
                    className="sf-input"
                    placeholder="0"
                    value={settings.budgets.monthlyLimit || ''}
                    onChange={(e) => setSettings((s) => ({ ...s, budgets: { ...s.budgets, monthlyLimit: Number(e.target.value) || 0 } }))}
                  />
                </div>
              </div>
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-semester">Semester Budget</label>
                <div className="sf-input-wrap">
                  <span className="sf-rupee">₹</span>
                  <input
                    id="sf-semester"
                    type="number"
                    className="sf-input"
                    placeholder="0"
                    value={settings.budgets.semesterLimit || ''}
                    onChange={(e) => setSettings((s) => ({ ...s, budgets: { ...s.budgets, semesterLimit: Number(e.target.value) || 0 } }))}
                  />
                </div>
              </div>
            </div>

            <div className="sf-grid-2">
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-start">Semester Start</label>
                <input
                  id="sf-start"
                  type="date"
                  className="sf-input"
                  value={settings.semester.startDate || ''}
                  onChange={(e) => setSettings((s) => ({ ...s, semester: { ...s.semester, startDate: e.target.value } }))}
                />
              </div>
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-end">Semester End</label>
                <input
                  id="sf-end"
                  type="date"
                  className="sf-input"
                  value={settings.semester.endDate || ''}
                  onChange={(e) => setSettings((s) => ({ ...s, semester: { ...s.semester, endDate: e.target.value } }))}
                />
              </div>
            </div>

            <div className="sf-save-row">
              <button
                type="button"
                className="sf-btn-primary"
                disabled={saving}
                onClick={() => saveSettings({ budgets: settings.budgets, semester: settings.semester })}
              >
                <Check size={15} />
                {saving ? 'Saving...' : 'Save Budgets & Semester'}
              </button>
            </div>
          </div>

          {/* Pocket Money Tracker */}
          <div className="sf-panel">
            <div className="sf-panel-head">
              <div>
                <h4 className="sf-panel-title">Pocket Money Tracker</h4>
                <p className="sf-panel-sub">Log weekly, monthly, or extra allowance received.</p>
              </div>
              {pocketMoney && (
                <span className={`sf-badge ${remaining < 0 ? 'sf-badge-neg' : 'sf-badge-ok'}`}>
                  Remaining: {formatINR(remaining)}
                </span>
              )}
            </div>
            <form onSubmit={addAllowance} className="sf-inline-form">
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-allowance-type">Frequency</label>
                <select
                  id="sf-allowance-type"
                  className="sf-select"
                  value={allowanceType}
                  onChange={(e) => setAllowanceType(e.target.value)}
                >
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="extra">Extra</option>
                </select>
              </div>
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-allowance-amt">Amount</label>
                <div className="sf-input-wrap">
                  <span className="sf-rupee">₹</span>
                  <input
                    id="sf-allowance-amt"
                    type="number"
                    className="sf-input"
                    placeholder="Enter allowance amount"
                    value={allowanceAmount}
                    onChange={(e) => setAllowanceAmount(e.target.value)}
                  />
                </div>
              </div>
              <button type="submit" className="sf-btn-soft">
                <Plus size={15} /> Add
              </button>
            </form>
          </div>

          {/* College Fee Reminders */}
          <div className="sf-panel">
            <div className="sf-panel-head">
              <div>
                <h4 className="sf-panel-title">College Fee Reminders</h4>
                <p className="sf-panel-sub">Track tuition, exam, hostel, and lab fee due dates.</p>
              </div>
            </div>
            <form onSubmit={addFee} className="sf-fee-form">
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-fee-name">Fee Name</label>
                <input
                  id="sf-fee-name"
                  type="text"
                  className="sf-input"
                  placeholder="e.g. Semester 5 Tuition"
                  value={feeName}
                  onChange={(e) => setFeeName(e.target.value)}
                />
              </div>
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-fee-amt">Amount</label>
                <div className="sf-input-wrap">
                  <span className="sf-rupee">₹</span>
                  <input
                    id="sf-fee-amt"
                    type="number"
                    className="sf-input"
                    placeholder="0"
                    value={feeAmount}
                    onChange={(e) => setFeeAmount(e.target.value)}
                  />
                </div>
              </div>
              <div className="sf-field">
                <label className="sf-label" htmlFor="sf-fee-due">Due Date</label>
                <input
                  id="sf-fee-due"
                  type="date"
                  className="sf-input"
                  value={feeDue}
                  onChange={(e) => setFeeDue(e.target.value)}
                />
              </div>
              <button type="submit" className="sf-btn-soft">
                <Plus size={15} /> Add Fee
              </button>
            </form>

            {fees.length > 0 ? (
              <div className="sf-fee-list">
                {fees.map((f) => (
                  <div key={f._id} className="sf-fee-item">
                    <div>
                      <div className="sf-fee-name">{f.name}</div>
                      <div className="sf-fee-meta">{formatINR(f.amount)} &bull; Due {f.dueDate}</div>
                    </div>
                    <button
                      type="button"
                      className="sf-icon-del"
                      onClick={() => removeFee(f._id)}
                      aria-label={`Delete ${f.name}`}
                      title="Delete fee reminder"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="sf-empty">No upcoming college fees added yet.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
