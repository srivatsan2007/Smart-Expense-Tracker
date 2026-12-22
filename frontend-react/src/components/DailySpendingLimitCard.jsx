import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { formatINR } from '../utils/formatters.js';
import { AlertTriangle, CalendarCheck, RefreshCw } from './Icons.jsx';

export default function DailySpendingLimitCard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!localStorage.getItem('token')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/budget/daily-limit', { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Failed to load daily spending limit');
      const json = await res.json();
      setData(json);
    } catch {
      setError('Could not load daily spending limit.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const onChange = () => load();
    window.addEventListener('rupeerise:expenses-changed', onChange);
    window.addEventListener('rupeerise:bills-changed', onChange);
    window.addEventListener('rupeerise:budget-changed', onChange);
    return () => {
      window.removeEventListener('rupeerise:expenses-changed', onChange);
      window.removeEventListener('rupeerise:bills-changed', onChange);
      window.removeEventListener('rupeerise:budget-changed', onChange);
    };
  }, [load]);

  if (loading) {
    return (
      <div className="glass-card" style={{ marginBottom: 20 }}>
        <div className="skeleton" style={{ width: '100%', height: 76, borderRadius: 10 }} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="glass-card" style={{ marginBottom: 20 }}>
        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          {error || 'Set a monthly budget in Settings to see your daily spending limit.'}
        </p>
      </div>
    );
  }

  const pct = Math.min(100, Math.max(0, Number(data.utilizationPercent) || 0));
  const barColor = data.isOverspent ? 'var(--danger-color, #ef4444)' : pct >= 80 ? '#f59e0b' : 'var(--primary-color, #16a34a)';

  return (
    <div className="glass-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 10,
            background: 'var(--primary-light)', color: 'var(--primary-color)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <CalendarCheck size={19} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.02rem' }}>Daily Spending Limit</h3>
            <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              {data.month} {data.year} • {data.daysRemaining} day{data.daysRemaining === 1 ? '' : 's'} left (incl. today, IST)
            </p>
          </div>
        </div>
        <button type="button" className="btn btn-ghost" onClick={load} aria-label="Refresh daily limit" style={{ padding: 8 }}>
          <RefreshCw size={15} />
        </button>
      </div>

      {data.monthlyBudget <= 0 ? (
        <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>
          No monthly budget set yet.{' '}
          <Link to="/settings" style={{ color: 'var(--primary-color)', fontWeight: 600 }}>Set budget in Settings</Link>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Suggested daily limit</div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, color: data.isOverspent ? 'var(--danger-color, #ef4444)' : 'var(--text-color)' }}>
                {formatINR(data.dailySpendingLimit)}
                <span style={{ fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-muted)' }}> / day</span>
              </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              <div>Spent: <strong style={{ color: 'var(--text-color)' }}>{formatINR(data.amountSpent)}</strong> / {formatINR(data.monthlyBudget)}</div>
              <div>
                {data.isOverspent
                  ? <span style={{ color: 'var(--danger-color, #ef4444)', fontWeight: 600 }}>Overspent by {formatINR(data.overspentAmount)}</span>
                  : <>Remaining: <strong style={{ color: 'var(--success-color, #10b981)' }}>{formatINR(data.remainingBudget)}</strong></>}
              </div>
            </div>
          </div>

          <div style={{ height: 8, borderRadius: 99, background: 'var(--border-color)', overflow: 'hidden', marginBottom: 8 }}>
            <div style={{ width: `${pct}%`, height: '100%', background: barColor, transition: 'width 0.3s ease' }} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
            <span>Utilization: {data.utilizationPercent}%</span>
            <span>Today: {formatINR(data.spentToday)}</span>
          </div>

          {Array.isArray(data.alerts) && data.alerts.length > 0 && (
            <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
              {data.alerts.map((a) => (
                <div key={a.type} style={{
                  display: 'flex', gap: 8, alignItems: 'center',
                  fontSize: '0.78rem', padding: '6px 10px', borderRadius: 8,
                  background: a.severity === 'danger' ? 'rgba(239,68,68,0.1)' : 'rgba(245,158,11,0.1)',
                  color: a.severity === 'danger' ? '#dc2626' : '#b45309',
                }}>
                  <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                  <span>{a.message}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
