import { useCallback, useEffect, useState } from 'react';
import { getAuthHeaders } from '../hooks/useAuth.js';
import { notify } from './Toast.jsx';
import { Search, Sparkles, Trash2 } from './Icons.jsx';

export default function MerchantMemorySection() {
  const [items, setItems] = useState([]);
  const [autoSuggest, setAutoSuggest] = useState(true);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (q = '') => {
    setLoading(true);
    try {
      const res = await fetch(`/api/merchant-memory${q ? `?search=${encodeURIComponent(q)}` : ''}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setItems(Array.isArray(data.items) ? data.items : []);
        setAutoSuggest(data.autoSuggestEnabled !== false);
      }
    } catch {
      notify('Could not load merchant memory.', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const toggleAutoSuggest = async () => {
    const next = !autoSuggest;
    setAutoSuggest(next);
    try {
      const res = await fetch('/api/merchant-memory/settings', {
        method: 'PUT',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSuggestEnabled: next }),
      });
      if (!res.ok) throw new Error();
      notify(`Merchant suggestions ${next ? 'enabled' : 'disabled'}.`, 'success');
    } catch {
      setAutoSuggest(!next);
      notify('Failed to update suggestion setting.', 'error');
    }
  };

  const deleteOne = async (id) => {
    try {
      const res = await fetch(`/api/merchant-memory/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        setItems((prev) => prev.filter((m) => m._id !== id));
        notify('Merchant memory deleted. Your expenses were kept.');
      }
    } catch {
      notify('Failed to delete merchant memory.', 'error');
    }
  };

  const clearAll = async () => {
    if (!window.confirm('Clear all remembered merchants? Your expense records will NOT be deleted.')) return;
    try {
      const res = await fetch('/api/merchant-memory', {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        setItems([]);
        notify('All merchant memories cleared.');
      }
    } catch {
      notify('Failed to clear merchant memory.', 'error');
    }
  };

  return (
    <div className="glass-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10,
            background: 'var(--primary-light)', color: 'var(--primary-color)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Sparkles size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Smart Merchant Memory</h3>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Remembers categories you confirm for each merchant. Deleting memory never deletes expenses.
            </p>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer' }}>
          <input type="checkbox" checked={autoSuggest} onChange={toggleAutoSuggest} />
          Auto-suggest
        </label>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input
            type="text"
            className="form-input"
            placeholder="Search remembered merchants..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); load(e.target.value); }}
            style={{ paddingLeft: 32 }}
          />
        </div>
        {items.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={clearAll} style={{ color: 'var(--danger-color)' }}>
            Clear all
          </button>
        )}
      </div>

      {loading ? (
        <div className="skeleton" style={{ height: 54, borderRadius: 10 }} />
      ) : items.length === 0 ? (
        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          No merchants remembered yet. Confirm categories on your expenses to build memory automatically.
        </p>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {items.map((m) => (
            <div key={m._id} style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
              padding: '10px 12px', borderRadius: 10,
              background: 'var(--bg-main)', border: '1px solid var(--border-color)',
            }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{m.displayName || m.normalizedName}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {(m.associations || []).map((a, idx) => (
                    <span key={idx} className="badge badge-default" style={{ fontSize: '0.72rem' }}>
                      {a.category}{a.subcategory ? ` → ${a.subcategory}` : ''} ({a.count})
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={() => deleteOne(m._id)}
                title="Delete merchant memory"
                style={{ color: 'var(--danger-color)', flexShrink: 0 }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
