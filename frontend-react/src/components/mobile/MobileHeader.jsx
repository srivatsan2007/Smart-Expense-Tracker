import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getAuthHeaders } from '../../hooks/useAuth.js';
import { formatINR, formatDate } from '../../utils/formatters.js';
import { Bell, X, AlertTriangle, CalendarCheck, CheckCircle2, ArrowRight } from '../Icons.jsx';

export default function MobileHeader({ user }) {
  const navigate = useNavigate();
  const [notifOpen, setNotifOpen] = useState(false);
  const [billAlerts, setBillAlerts] = useState([]);
  const [serverNotifs, setServerNotifs] = useState([]);

  const firstName = user?.name ? user.name.trim().split(/\s+/)[0] : '';
  const initials = user?.name
    ? user.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
    : 'RR';

  const loadAlerts = async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      const headers = getAuthHeaders();
      const [billRes, notifRes] = await Promise.all([
        fetch('/api/bills', { headers }).catch(() => null),
        fetch('/api/notifications', { headers }).catch(() => null),
      ]);

      if (billRes && billRes.ok) {
        const bills = await billRes.json();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const upcoming = (Array.isArray(bills) ? bills : [])
          .filter((b) => b.status !== 'paid')
          .map((b) => {
            const d = new Date(b.dueDate);
            d.setHours(0, 0, 0, 0);
            const diffDays = Math.ceil((d - today) / (1000 * 60 * 60 * 24));
            return { ...b, diffDays };
          })
          .filter((b) => b.diffDays <= 5)
          .sort((a, b) => a.diffDays - b.diffDays);
        setBillAlerts(upcoming);
      }

      if (notifRes && notifRes.ok) {
        const list = await notifRes.json();
        setServerNotifs(Array.isArray(list) ? list.filter((n) => !n.read).slice(0, 6) : []);
      }
    } catch {
      // Fail quietly if offline
    }
  };

  useEffect(() => {
    loadAlerts();
    const onChange = () => loadAlerts();
    window.addEventListener('rupeerise:bills-changed', onChange);
    return () => window.removeEventListener('rupeerise:bills-changed', onChange);
  }, []);

  const alertCount = billAlerts.length + serverNotifs.length;

  return (
    <>
      <header className="mobile-header">
        <Link to="/dashboard" className="mobile-header-brand">
          <img
            src="/images/rupeerise-logo.png"
            alt="RupeeRise"
            className="mobile-header-logo"
          />
          <div className="mobile-header-titles">
            <div className="mobile-header-appname">
              Rupee<span>Rise</span>
            </div>
            <div className="mobile-header-welcome">
              {firstName ? `Welcome back, ${firstName}` : 'Welcome to RupeeRise'}
            </div>
          </div>
        </Link>

        <div className="mobile-header-actions">
          <button
            type="button"
            className="mobile-header-bell"
            onClick={() => setNotifOpen(true)}
            aria-label="Notifications"
          >
            <Bell size={18} />
            {alertCount > 0 && (
              <span className="mobile-header-bell-badge">
                {alertCount > 9 ? '9+' : alertCount}
              </span>
            )}
          </button>

          <Link
            to="/settings#profile"
            className="mobile-header-avatar"
            aria-label="Profile and Settings"
            title={user?.name || 'Profile'}
          >
            {initials}
          </Link>
        </div>
      </header>

      {notifOpen && (
        <>
          <div className="mobile-sheet-backdrop" onClick={() => setNotifOpen(false)} />
          <div className="mobile-sheet" role="dialog" aria-label="Notifications">
            <div className="mobile-sheet-handle" />
            <div className="mobile-sheet-header">
              <div>
                <h3 className="mobile-sheet-title">Notifications</h3>
                <p className="mobile-sheet-subtitle">
                  {alertCount > 0 ? `${alertCount} active alert${alertCount > 1 ? 's' : ''}` : 'You are all caught up'}
                </p>
              </div>
              <button
                type="button"
                className="mobile-sheet-close"
                onClick={() => setNotifOpen(false)}
                aria-label="Close notifications"
              >
                <X size={16} />
              </button>
            </div>

            {alertCount === 0 ? (
              <div style={{ textAlign: 'center', padding: '26px 12px', color: 'var(--text-muted)' }}>
                <CheckCircle2 size={32} color="var(--success-color)" style={{ marginBottom: 8 }} />
                <div style={{ fontWeight: 600, fontSize: '0.92rem', color: 'var(--text-color)' }}>
                  No urgent reminders
                </div>
                <p style={{ fontSize: '0.8rem', marginTop: 4 }}>
                  Upcoming bill due dates and monthly report alerts will appear here.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {billAlerts.map((b) => (
                  <div
                    key={b._id}
                    className="mobile-tx-card"
                    style={{
                      borderColor: b.diffDays < 0 ? 'var(--danger-border)' : 'var(--warning-border)',
                      background: b.diffDays < 0 ? 'var(--danger-light)' : 'var(--warning-light)',
                    }}
                  >
                    <div className="mobile-tx-top">
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <AlertTriangle
                          size={17}
                          color={b.diffDays < 0 ? 'var(--danger-color)' : '#B45309'}
                          style={{ marginTop: 2, flexShrink: 0 }}
                        />
                        <div>
                          <div className="mobile-tx-title">{b.billName}</div>
                          <div className="mobile-tx-sub">
                            {b.diffDays < 0
                              ? `Overdue by ${Math.abs(b.diffDays)} day(s)`
                              : b.diffDays === 0
                              ? 'Due today'
                              : `Due in ${b.diffDays} day(s)`}{' '}
                            • {formatDate(b.dueDate)}
                          </div>
                        </div>
                      </div>
                      <div className="mobile-tx-amount">{formatINR(b.amount)}</div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('/bills');
                        }}
                      >
                        <span>Pay Now</span>
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                ))}

                {serverNotifs.map((n) => (
                  <div key={n.id || n._id} className="mobile-tx-card">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <CalendarCheck size={17} color="var(--primary-color)" style={{ marginTop: 2, flexShrink: 0 }} />
                      <div>
                        <div className="mobile-tx-title">{n.title || 'RupeeRise Alert'}</div>
                        <div className="mobile-tx-sub">{n.message || n.body}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
