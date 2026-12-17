import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { notify } from '../components/Toast.jsx';
import { getFreshToken } from '../hooks/useAuth.js';
import { formatINR } from '../utils/formatters.js';
import { FileText, RefreshCw, CheckCircle2, AlertTriangle } from '../components/Icons.jsx';

const CATEGORY_OPTIONS = [
  'Food & Dining', 'Groceries', 'Transportation', 'Healthcare', 'Utilities',
  'Shopping', 'Entertainment', 'Rent', 'EMI', 'Education', 'Medical', 'Petrol',
  'Travel', 'Salary', 'UPI / Transfer', 'Income', 'Other', 'Others',
];

export default function StatementImport() {
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null); // { rows, fileName, total, truncated }
  const [selected, setSelected] = useState({}); // importRef -> bool
  const [categories, setCategories] = useState({}); // importRef -> category
  const [result, setResult] = useState(null);

  const rows = preview?.rows || [];

  const selectedCount = useMemo(
    () => rows.filter((r) => selected[r.importRef] && r.direction !== 'credit' && !r.duplicate).length,
    [rows, selected]
  );

  const handleFile = (f) => {
    setError('');
    setPreview(null);
    setResult(null);
    setFile(f || null);
  };

  const handlePreview = async () => {
    if (!file) {
      notify('Choose a CSV, XLSX or PDF bank statement first.', 'warning');
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const token = await getFreshToken();
      const fd = new FormData();
      fd.append('statement', file);
      const res = await fetch('/api/statements/preview', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Could not read this statement file.');
      }
      const sel = {};
      const cats = {};
      for (const row of data.rows) {
        sel[row.importRef] = row.direction !== 'credit' && !row.duplicate;
        cats[row.importRef] = row.category || 'Other';
      }
      setPreview(data);
      setSelected(sel);
      setCategories(cats);
      notify(`Found ${data.rows.length} transaction${data.rows.length === 1 ? '' : 's'}. Check the list before you import.`, 'info');
    } catch (err) {
      setError(err.message || 'Could not read this statement file.');
    } finally {
      setLoading(false);
    }
  };

  const toggleRow = (ref) => {
    setSelected((s) => ({ ...s, [ref]: !s[ref] }));
  };

  const selectAll = (on) => {
    const next = {};
    for (const row of rows) {
      if (row.direction === 'credit' || row.duplicate) next[row.importRef] = false;
      else next[row.importRef] = on;
    }
    setSelected(next);
  };

  const handleImport = async () => {
    const chosen = rows
      .filter((r) => selected[r.importRef] && r.direction !== 'credit' && !r.duplicate)
      .map((r) => ({ ...r, category: categories[r.importRef] || r.category || 'Other' }));
    if (!chosen.length) {
      notify('Select at least one expense row to import.', 'warning');
      return;
    }
    setImporting(true);
    setResult(null);
    try {
      const token = await getFreshToken();
      const res = await fetch('/api/statements/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ rows: chosen }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Import failed.');
      }
      setResult(data);
      notify(`Imported ${data.imported} expense${data.imported === 1 ? '' : 's'}.`, data.imported ? 'success' : 'info');
      if (data.imported) window.dispatchEvent(new Event('rupeerise:expenses-changed'));
      // Mark imported rows as duplicate so they cannot be imported again on this screen
      setPreview((p) => p ? {
        ...p,
        rows: p.rows.map((r) => (selected[r.importRef] && r.direction !== 'credit' && !r.duplicate ? { ...r, duplicate: true } : r)),
      } : p);
    } catch (err) {
      setError(err.message || 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Layout title="Bank Statement Import - RupeeRise">
      <div className="dashboard-grid">
        <PageHeader
          title="Bank Statement Import"
          description="Upload a CSV, Excel (.xlsx) or text PDF bank statement. Check every row, then import the expenses you want."
          actions={
            <Link to="/expenses" className="btn btn-secondary">
              <FileText size={16} /> Expenses
            </Link>
          }
        />

        <div className="glass-card" style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,.pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf"
              onChange={(e) => handleFile(e.target.files?.[0])}
              style={{ display: 'none' }}
            />
            <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
              <FileText size={16} /> Choose file
            </button>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
              {file ? file.name : 'No file chosen'}
            </span>
            <button type="button" className="btn btn-primary" onClick={handlePreview} disabled={!file || loading} style={{ marginLeft: 'auto' }}>
              {loading ? 'Reading...' : <><RefreshCw size={15} /> Read statement</>}
            </button>
          </div>
          <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '10px 0 0 0' }}>
            Nothing is saved until you press Import. Credit rows (money received) and duplicates are not imported.
          </p>
          {error && (
            <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, background: 'rgba(239,68,68,0.1)', color: 'var(--danger-color)', fontSize: '0.84rem' }}>
              <AlertTriangle size={14} /> {error}
            </div>
          )}
        </div>

        {preview && (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0 }}>Check before import</h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  {preview.rows.length} rows from {preview.fileName}. {selectedCount} selected.
                  {preview.truncated ? ' Only the first 500 rows are shown.' : ''}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => selectAll(true)}>Select all expenses</button>
                <button type="button" className="btn btn-ghost" onClick={() => selectAll(false)}>Clear</button>
                <button type="button" className="btn btn-primary" onClick={handleImport} disabled={importing || selectedCount === 0}>
                  {importing ? 'Importing...' : `Import ${selectedCount} expense${selectedCount === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ padding: '6px 8px' }}>Use</th>
                    <th style={{ padding: '6px 8px' }}>Date</th>
                    <th style={{ padding: '6px 8px' }}>Description</th>
                    <th style={{ padding: '6px 8px' }}>Type</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right' }}>Amount</th>
                    <th style={{ padding: '6px 8px' }}>Category</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isCredit = row.direction === 'credit';
                    const disabled = isCredit || row.duplicate;
                    return (
                      <tr key={row.importRef} style={{ borderBottom: '1px solid var(--border-color)', opacity: disabled ? 0.55 : 1 }}>
                        <td style={{ padding: '6px 8px' }}>
                          <input
                            type="checkbox"
                            checked={Boolean(selected[row.importRef]) && !disabled}
                            disabled={disabled}
                            onChange={() => toggleRow(row.importRef)}
                            aria-label={`Select ${row.description}`}
                          />
                        </td>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{row.date}</td>
                        <td style={{ padding: '6px 8px', maxWidth: 320 }}>{row.description}</td>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                          {row.duplicate ? (
                            <span className="badge badge-neutral">Already saved</span>
                          ) : isCredit ? (
                            <span className="badge badge-success">Money in</span>
                          ) : (
                            <span className="badge badge-warning">Expense</span>
                          )}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600 }}>{formatINR(row.amount)}</td>
                        <td style={{ padding: '6px 8px' }}>
                          <select
                            value={categories[row.importRef] || row.category || 'Other'}
                            disabled={disabled}
                            onChange={(e) => setCategories((c) => ({ ...c, [row.importRef]: e.target.value }))}
                            style={{ padding: '4px 6px', borderRadius: 6, fontSize: '0.8rem', maxWidth: 170 }}
                          >
                            {CATEGORY_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {result && (
          <div className="glass-card" style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--success-color)', fontWeight: 600 }}>
              <CheckCircle2 size={18} /> Import finished
            </div>
            <p style={{ margin: '8px 0 0 0', fontSize: '0.86rem', color: 'var(--text-muted)' }}>
              Imported: {result.imported}. Already saved before: {result.duplicates}. Skipped: {result.skipped?.length || 0} (money received or unclear rows).
            </p>
            <Link to="/expenses" className="btn btn-secondary" style={{ marginTop: 12 }}>View expenses</Link>
          </div>
        )}
      </div>
    </Layout>
  );
}
