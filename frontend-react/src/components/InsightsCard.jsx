import { useEffect, useState, useCallback, useRef } from 'react';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { Sparkles, AlertTriangle, CheckCircle2, Info, RefreshCw, X } from './Icons.jsx';

const TONE_STYLE = {
  positive: { color: '#10b981', bg: 'rgba(16, 185, 129, 0.12)', Icon: CheckCircle2 },
  warning: { color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)', Icon: AlertTriangle },
  info: { color: 'var(--primary-color)', bg: 'var(--primary-light)', Icon: Info },
};

export default function InsightsCard({ initialInsights = null }) {
  const hadInitial = useRef(Array.isArray(initialInsights)).current;
  const [loading, setLoading] = useState(!hadInitial);
  const [insights, setInsights] = useState(hadInitial ? initialInsights : []);
  const [error, setError] = useState('');
  const [dismissed, setDismissed] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('rr_dismissed_insights') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });

  const dismissInsight = (id) => {
    setDismissed((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id];
      try { localStorage.setItem('rr_dismissed_insights', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  // When the Dashboard sends fresh insights, show them without another request
  useEffect(() => {
    if (Array.isArray(initialInsights)) {
      setInsights(initialInsights);
      setError('');
      setLoading(false);
    }
  }, [initialInsights]);

  const load = useCallback(async () => {
    if (!localStorage.getItem('token')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/insights', { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Failed to load insights');
      const data = await res.json();
      setInsights(Array.isArray(data.insights) ? data.insights : []);
    } catch {
      setError('Could not load insights right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!hadInitial) load();
    const onChange = () => load();
    window.addEventListener('rupeerise:expenses-changed', onChange);
    window.addEventListener('rupeerise:bills-changed', onChange);
    return () => {
      window.removeEventListener('rupeerise:expenses-changed', onChange);
      window.removeEventListener('rupeerise:bills-changed', onChange);
    };
  }, [load, hadInitial]);

  return (
    <div className="glass-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'var(--primary-light)',
              color: 'var(--primary-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Sparkles size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Spending Insights</h3>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Smart tips from your own data. Nothing is sent outside RupeeRise.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={load}
          disabled={loading}
          aria-label="Refresh insights"
          style={{ padding: 8 }}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {loading ? (
        <div className="skeleton" style={{ width: '100%', height: 60, borderRadius: 10 }} />
      ) : error ? (
        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)' }}>{error}</p>
      ) : insights.filter((i) => !dismissed.includes(i.id)).length === 0 ? (
        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)' }}>No active insights.</p>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {insights.filter((i) => !dismissed.includes(i.id)).map((item) => {
            const style = TONE_STYLE[item.tone] || TONE_STYLE.info;
            const Icon = style.Icon;
            return (
              <div
                key={item.id}
                style={{
                  display: 'flex',
                  gap: 10,
                  alignItems: 'flex-start',
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-main)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    background: style.bg,
                    color: style.color,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Icon size={15} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-color)' }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    {item.message}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => dismissInsight(item.id)}
                  aria-label="Dismiss insight"
                  style={{ padding: 4, minHeight: 0, flexShrink: 0, color: 'var(--text-muted)' }}
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
