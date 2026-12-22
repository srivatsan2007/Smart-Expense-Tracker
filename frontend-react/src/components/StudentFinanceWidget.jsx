import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { formatINR } from '../utils/formatters.js';
import { GraduationCap } from './Icons.jsx';

export default function StudentFinanceWidget() {
  const [overview, setOverview] = useState(null);

  const load = useCallback(async () => {
    if (!localStorage.getItem('token')) return;
    try {
      const res = await fetch('/api/student-finance/overview', { headers: getAuthHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      setOverview(data);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    load();
    const onChange = () => load();
    window.addEventListener('rupeerise:student-mode-changed', onChange);
    window.addEventListener('rupeerise:expenses-changed', onChange);
    return () => {
      window.removeEventListener('rupeerise:student-mode-changed', onChange);
      window.removeEventListener('rupeerise:expenses-changed', onChange);
    };
  }, [load]);

  if (!overview || !overview.settings?.enabled) return null;

  const { pocketMoney, semesterReport, fees } = overview;
  const upcomingFees = (fees || []).filter((f) => f.status !== 'paid').slice(0, 2);

  return (
    <div className="glass-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 10,
            background: 'var(--primary-light)', color: 'var(--primary-color)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <GraduationCap size={19} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.02rem' }}>Student Finance</h3>
            <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              Pocket money & semester snapshot
            </p>
          </div>
        </div>
        <Link to="/settings" style={{ fontSize: '0.78rem', color: 'var(--primary-color)', fontWeight: 600 }}>
          Manage
        </Link>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, fontSize: '0.82rem' }}>
        <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-main)', border: '1px solid var(--border-color)' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Remaining Pocket Money</div>
          <div style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--success-color)' }}>
            {formatINR(pocketMoney?.remainingAllowance || 0)}
          </div>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-main)', border: '1px solid var(--border-color)' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Semester Spending</div>
          <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>
            {formatINR(semesterReport?.totalSemesterExpenses || 0)}
          </div>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-main)', border: '1px solid var(--border-color)' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Transport</div>
          <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>
            {formatINR(semesterReport?.transportExpenses || 0)}
          </div>
        </div>
      </div>

      {upcomingFees.length > 0 && (
        <div style={{ marginTop: 10, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          Upcoming fees: {upcomingFees.map((f) => `${f.name} (${formatINR(f.amount)} due ${f.dueDate})`).join(' • ')}
        </div>
      )}
    </div>
  );
}
