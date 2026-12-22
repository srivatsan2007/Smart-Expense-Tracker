import { useEffect, useState, useMemo } from 'react';
import Layout from '../components/Layout.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import Modal from '../components/Modal.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { notify } from '../components/Toast.jsx';
import { formatINR } from '../utils/formatters.js';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { readDataCache, writeDataCache } from '../utils/dataCache.js';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import PaymentMethodFields from '../components/PaymentMethodFields.jsx';
import { useUpiDetails, errorFromResponse } from '../utils/upi.js';
import {
  Wallet,
  Plus,
  Trash2,
  CalendarCheck,
  TrendingUp,
  IndianRupee,
  AlertCircle
} from '../components/Icons.jsx';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const emptyForm = () => ({
  amount: '',
  month: MONTHS[new Date().getMonth()],
  year: new Date().getFullYear(),
  paymentMethod: 'Bank Transfer'
});

export default function Salary() {
  const location = useLocation();
  const navigate = useNavigate();
  const [salaries, setSalaries] = useState(() => {
    const cached = readDataCache('salaries');
    return Array.isArray(cached) ? cached : [];
  });
  const [lastMonth, setLastMonth] = useState(() => {
    const cached = readDataCache('archives');
    if (!Array.isArray(cached)) return null;
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const key = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
    return cached.find((a) => a.key === key) || null;
  });
  const [loading, setLoading] = useState(() => !Array.isArray(readDataCache('salaries')));
  const [form, setForm] = useState(emptyForm());
  const [submitting, setSubmitting] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const upiDetails = useUpiDetails();
  useEffect(() => { if (isAddOpen) upiDetails.reset(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAddOpen]);
  const [deleteId, setDeleteId] = useState(null);

  const fetchSalaries = async () => {
    try {
      const res = await fetch('/api/salaries', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const clean = Array.isArray(data) ? data : [];
        setSalaries(clean);
        writeDataCache('salaries', clean);
      } else {
        notify('Failed to load salary history', 'error');
      }
    } catch (error) {
      console.error('Error fetching salaries:', error);
      notify('Network error loading salaries', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSalaries();
    (async () => {
      try {
        const res = await fetch('/api/archives', { headers: getAuthHeaders() });
        if (!res.ok) return;
        const list = await res.json();
        const cleanList = Array.isArray(list) ? list : [];
        writeDataCache('archives', cleanList);
        const now = new Date();
        const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const key = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
        setLastMonth(cleanList.find((a) => a.key === key) || null);
      } catch { /* optional */ }
    })();
  }, []);

  // Open existing Record Monthly Income modal via ?open=add-salary / add-income or Central (+) Quick Add
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const open = p.get('open');
    if (open === 'add-salary' || open === 'add-income' || open === 'add') {
      setForm(emptyForm());
      setIsAddOpen(true);
      p.delete('open');
      navigate({ pathname: location.pathname, search: p.toString() }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  useEffect(() => {
    const onQuickAction = (ev) => {
      const action = ev?.detail?.action;
      if (action === 'add-salary' || action === 'add-income') {
        setForm(emptyForm());
        setIsAddOpen(true);
      }
    };
    window.addEventListener('rupeerise:quick-action', onQuickAction);
    return () => window.removeEventListener('rupeerise:quick-action', onQuickAction);
  }, []);

  const stats = useMemo(() => {
    const total = salaries.reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
    const count = salaries.length;
    const max = count > 0 ? Math.max(...salaries.map((s) => Number(s.amount) || 0)) : 0;
    return { total, count, max };
  }, [salaries]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.amount || Number(form.amount) <= 0) {
      notify('Please enter a valid salary amount', 'warning');
      return;
    }
    if (!form.month) {
      notify('Please select a month', 'warning');
      return;
    }

    // UPI reference details are optional: only sent when the user filled something in
    let upiPayload;
    if (form.paymentMethod === 'UPI') {
      upiPayload = upiDetails.payload();
      if (upiPayload && !upiDetails.validate()) {
        notify('Please correct the UPI details', 'warning');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/salaries', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          amount: Number(form.amount),
          month: form.month,
          year: Number(form.year),
          paymentMethod: form.paymentMethod,
          ...(upiPayload ? { upi: upiPayload } : {})
        })
      });

      if (res.ok) {
        const saved = await res.json().catch(() => ({}));
        if (upiPayload && upiDetails.upi.receipt) {
          const r = await upiDetails.afterSave(saved.upiTransactionId);
          if (!r.ok) notify(`Income saved, but the receipt could not be uploaded: ${r.message}`, 'warning');
        }
        if (saved.archivedMonth) {
          notify('Saved to your Monthly History (it belongs to a past month)', 'success');
        } else {
          notify('Salary recorded successfully!', 'success');
        }
        setForm(emptyForm());
        setIsAddOpen(false);
        fetchSalaries();
      } else {
        const err = await errorFromResponse(res, 'Failed to record salary');
        if (upiDetails.applyError(err)) {
          notify(err.isDuplicate ? 'That UPI reference is already recorded' : 'Please correct the UPI details', 'warning');
        } else {
          notify(err.message || 'Failed to record salary', 'error');
        }
      }
    } catch (error) {
      console.error('Error adding salary:', error);
      notify('Error saving salary record', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    try {
      const res = await fetch(`/api/salaries/${deleteId}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        notify('Salary record deleted successfully', 'success');
        setDeleteId(null);
        fetchSalaries();
      } else {
        notify('Failed to delete salary record', 'error');
      }
    } catch (err) {
      console.error('Error deleting salary:', err);
      notify('Network error deleting record', 'error');
    }
  };

  const latestSalary = useMemo(() => {
    const list = [...salaries].sort((a, b) => {
      const ya = Number(a.year) || 0;
      const yb = Number(b.year) || 0;
      if (ya !== yb) return yb - ya;
      return (MONTHS.indexOf(b.month) || 0) - (MONTHS.indexOf(a.month) || 0);
    });
    return list[0] || null;
  }, [salaries]);

  return (
    <Layout title="Salary - RupeeRise" active="salary">
      <PageHeader
        title="Salary Records"
        subtitle="Your salary history"
        action={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setForm(emptyForm());
              setIsAddOpen(true);
            }}
          >
            <Plus size={18} />
            <span>Record Income</span>
          </button>
        }
      />

      {/* Last Salary Hero Card (from the latest backend salary record) */}
      {!loading && latestSalary && (
        <div className="rr-salary-hero">
          <div>
            <span className="rr-salary-hero-label">Last Salary</span>
            <strong>{formatINR(latestSalary.amount)}</strong>
            <span className="rr-salary-hero-date">{latestSalary.month} {latestSalary.year}</span>
          </div>
          <span className="rr-salary-hero-icon"><Wallet size={26} /></span>
        </div>
      )}

      {/* Stats Overview */}
      <div className="stats-grid">
        <StatCard
          label="Income This Month"
          value={formatINR(stats.total)}
          sub="Recorded so far this month"
          icon={<Wallet size={22} />}
          badge="This Month"
          variant="success"
        />
        <StatCard
          label="Last Month"
          value={lastMonth ? formatINR(lastMonth.salaryTotal) : '-'}
          sub={lastMonth ? `${lastMonth.label} (archived)` : 'No archived month yet'}
          icon={<TrendingUp size={22} />}
          badge="Previous"
          variant="primary"
        />
        <StatCard
          label="Largest Credit"
          value={formatINR(stats.max)}
          sub="Highest single entry this month"
          icon={<IndianRupee size={22} />}
          badge="High Mark"
          variant="default"
        />
        <StatCard
          label="Pay Records"
          value={`${stats.count} ${stats.count === 1 ? 'Entry' : 'Entries'}`}
          sub="Income entries this month"
          icon={<CalendarCheck size={22} />}
          badge="Entries"
          variant="default"
        />
      </div>

      {/* Main Income History Table */}
      <div className="glass-card" style={{ marginTop: 24 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 20,
            flexWrap: 'wrap',
            gap: 12
          }}
        >
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 600 }}>This Month's Income</h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: 2 }}>
              Past months are saved automatically in <Link to="/history" style={{ color: 'var(--primary-color)', fontWeight: 600 }}>Monthly History</Link>
            </p>
          </div>
          {salaries.length > 0 && (
            <span className="badge badge-primary" style={{ padding: '6px 12px' }}>
              {salaries.length} {salaries.length === 1 ? 'Record' : 'Records'}
            </span>
          )}
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
            <div className="loading-spinner" style={{ margin: '0 auto 12px auto' }}></div>
            <p>Loading salary history...</p>
          </div>
        ) : salaries.length === 0 ? (
          <EmptyState
            icon={<Wallet size={36} />}
            title="No Income Recorded This Month"
            description="A new month has started with a clean slate. Record this month's salary to compute your savings rate, remaining cashflow and net balance."
            actionLabel="Record First Income"
            onAction={() => {
              setForm(emptyForm());
              setIsAddOpen(true);
            }}
          />
        ) : (
          <>
            <div className="table-wrapper desktop-only">
              <table>
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>Month</th>
                    <th>Year</th>
                    <th>Amount</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {salaries.map((s) => (
                    <tr key={s._id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: '50%',
                              background: 'rgba(16, 185, 129, 0.1)',
                              color: 'var(--success-color)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                          >
                            <IndianRupee size={18} />
                          </div>
                          <div>
                            <span style={{ fontWeight: 600 }}>{s.month} {s.year}</span>
                            {s.source === 'savings_withdrawal' && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                                <span className="badge badge-info" style={{ fontSize: '0.68rem', marginRight: 6 }}>Savings Withdrawal</span>
                                {s.description || `From ${s.goalName || 'Savings Goal'}`}
                                {s.date ? ` • ${s.date}` : ''}
                              </div>
                            )}
                            {s.source !== 'savings_withdrawal' && s.date && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                                {s.date}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-default">{s.month}</span>
                      </td>
                      <td style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                        {s.year}
                      </td>
                      <td>
                        <span
                          style={{
                            fontWeight: 700,
                            fontSize: '1rem',
                            color: 'var(--success-color)'
                          }}
                        >
                          +{formatINR(s.amount)}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={() => setDeleteId(s._id)}
                          className="btn btn-secondary btn-icon"
                          title="Delete record"
                          style={{
                            color: 'var(--danger-color)',
                            borderColor: 'rgba(239, 68, 68, 0.25)',
                            background: 'rgba(239, 68, 68, 0.05)'
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Salary Cards */}
            <div className="mobile-only mobile-cards-list" style={{ padding: 0 }}>
              {salaries.map((s) => (
                <div key={s._id} className="mobile-tx-card">
                  <div className="mobile-tx-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: '50%',
                          background: 'var(--success-light)',
                          color: 'var(--success-color)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <IndianRupee size={17} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="mobile-tx-title">{s.month} {s.year}</div>
                        <div className="mobile-tx-sub">
                          {s.source === 'savings_withdrawal'
                            ? `${s.description || `Withdrawn from ${s.goalName || 'Savings Goal'}`}${s.date ? ` • ${s.date}` : ''}`
                            : `${s.paymentMethod || 'Bank Transfer'}${s.date ? ` • ${s.date}` : ''}`}
                        </div>
                      </div>
                    </div>
                    <div className="mobile-tx-amount" style={{ color: 'var(--success-color)' }}>
                      +{formatINR(s.amount)}
                    </div>
                  </div>
                  <div className="mobile-tx-footer">
                    <div className="mobile-tx-badges">
                      <span className="badge badge-success" style={{ fontSize: '0.7rem' }}>{s.month}</span>
                      <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>{s.year}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeleteId(s._id)}
                      className="btn btn-secondary"
                      style={{
                        padding: '5px 10px',
                        minHeight: 0,
                        borderRadius: 8,
                        color: 'var(--danger-color)',
                        borderColor: 'rgba(239, 68, 68, 0.25)',
                      }}
                      aria-label="Delete salary record"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Savings Tip Card */}
      <div className="rr-card rr-tip-card">
        <span className="rr-tip-icon"><TrendingUp size={18} /></span>
        <div>
          <strong>Tip</strong>
          <p>Save a portion of your salary to reach your goals faster.</p>
        </div>
        <Link to="/savings-goals" className="rr-view-all">Goals</Link>
      </div>

      {/* Add Salary Modal */}
      <Modal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title="Record Monthly Income"
      >
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label">
              Monthly Salary / Income Amount (₹) <span style={{ color: 'var(--danger-color)' }}>*</span>
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type="number"
                className="form-control"
                placeholder="e.g. 75000"
                required
                min="1"
                step="0.01"
                value={form.amount}
                onChange={set('amount')}
                autoFocus
              />
            </div>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Net take-home pay or credited salary for the selected month.
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div className="form-group">
              <label className="form-label">
                Month <span style={{ color: 'var(--danger-color)' }}>*</span>
              </label>
              <select
                className="form-control"
                required
                value={form.month}
                onChange={set('month')}
              >
                {MONTHS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">
                Year <span style={{ color: 'var(--danger-color)' }}>*</span>
              </label>
              <input
                type="number"
                className="form-control"
                required
                min="2000"
                max="2100"
                value={form.year}
                onChange={set('year')}
              />
            </div>
          </div>

          <PaymentMethodFields
            method={form.paymentMethod}
            onMethodChange={(m) => setForm({ ...form, paymentMethod: m })}
            details={upiDetails}
            direction="incoming"
            amount={form.amount ? Number(form.amount) : 0}
            label="Received Via"
          />

          <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setIsAddOpen(false)}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ flex: 1.5 }}
              disabled={submitting}
            >
              {submitting ? 'Saving...' : 'Save Income Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        title="Delete Salary Record"
      >
        <div style={{ textAlign: 'center', padding: '10px 0' }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'rgba(239, 68, 68, 0.1)',
              color: 'var(--danger-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px auto'
            }}
          >
            <AlertCircle size={28} />
          </div>
          <h4 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: 8 }}>
            Are you sure you want to delete this record?
          </h4>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: 24, lineHeight: 1.5 }}>
            This will permanently remove this income entry from your records and will update your dashboard's balance and savings rate calculations.
          </p>
          <div style={{ display: 'flex', gap: 12 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setDeleteId(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              style={{ flex: 1 }}
              onClick={confirmDelete}
            >
              Delete Record
            </button>
          </div>
        </div>
      </Modal>
    </Layout>
  );
}
