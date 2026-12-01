import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Modal from '../components/Modal.jsx';
import EmptyState from '../components/EmptyState.jsx';
import UpiFormModal from '../components/UpiFormModal.jsx';
import UpiDetailDrawer, { STATUS_BADGE } from '../components/UpiDetailDrawer.jsx';
import { notify } from '../components/Toast.jsx';
import {
  Plus, Search, Download, Smartphone, ArrowUpRight, ArrowDownLeft, Paperclip, Link2, Info, Clock, AlertTriangle,
} from '../components/Icons.jsx';
import { upiApi, UPI_APPS, UPI_STATUSES } from '../utils/upi.js';
import { formatINR } from '../utils/formatters.js';
import '../css/page-upi.css';

const PAGE_SIZE = 20;
const emptyFilters = { q: '', app: 'all', status: 'all', from: '', to: '', minAmount: '', maxAmount: '', linked: 'all', sort: 'date-desc' };
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function StatusBadge({ status }) {
  const [cls, label] = STATUS_BADGE[status] || ['badge-neutral', status];
  return <span className={`badge ${cls}`} style={{ fontSize: '0.72rem' }}>{label}</span>;
}

export default function UpiTransactions() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const isLoggedIn = Boolean(localStorage.getItem('token'));

  const [view, setView] = useState('transactions'); // transactions | reports
  const [direction, setDirection] = useState('all'); // all | outgoing | incoming
  const [filters, setFilters] = useState(emptyFilters);
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0 });
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);

  const [drawerId, setDrawerId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);

  // deep link from forms: /upi-transactions?open=<id>
  useEffect(() => {
    const open = params.get('open');
    if (open) { setDrawerId(open); params.delete('open'); setParams(params, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { const t = setTimeout(() => setDebouncedQ(filters.q), 300); return () => clearTimeout(t); }, [filters.q]);
  useEffect(() => { setPage(1); }, [direction, debouncedQ, filters.app, filters.status, filters.from, filters.to, filters.minAmount, filters.maxAmount, filters.linked, filters.sort]);

  const query = useMemo(() => ({ ...filters, q: debouncedQ, direction, limit: PAGE_SIZE, page }), [filters, debouncedQ, direction, page]);

  const refreshSummary = useCallback(async () => { try { setSummary(await upiApi.summary()); } catch { /* cards are optional */ } }, []);
  const refreshList = useCallback(async () => {
    if (!isLoggedIn) { setLoading(false); return; }
    try { setLoading(true); setData(await upiApi.list(query)); }
    catch (e) { notify(e.message || 'Failed to load UPI transactions', 'error'); }
    finally { setLoading(false); }
  }, [query, isLoggedIn]);

  useEffect(() => { refreshList(); }, [refreshList]);
  useEffect(() => { refreshSummary(); }, [refreshSummary]);
  const refreshAll = () => { refreshList(); refreshSummary(); };

  const setF = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const filtersActive = JSON.stringify({ ...filters, sort: '' }) !== JSON.stringify({ ...emptyFilters, sort: '' });

  const openAdd = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (rec) => { setEditing(rec); setFormOpen(true); };
  const onSaved = (saved) => { setFormOpen(false); setEditing(null); refreshAll(); if (drawerId) setDrawerId(drawerId); else if (!editing) setDrawerId(null); return saved; };

  const confirmDelete = async () => {
    const rec = deleting; setDeleting(null);
    try {
      await upiApi.remove(rec._id); notify('UPI transaction deleted'); setDrawerId(null); refreshAll();
    } catch (e) { notify(e.message, 'error'); }
  };

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const showIncomingCols = direction !== 'outgoing';

  const rowAmount = (r) => <span className={r.direction === 'incoming' ? 'amt-in' : 'amt-out'}>{r.direction === 'incoming' ? '+' : '-'}{formatINR(r.amount)}</span>;
  const linkIcons = (r) => (
    <>
      {r.linkedId && <span title={`Linked to ${r.linkedType}`} style={{ color: 'var(--primary-color)', marginRight: 6 }}><Link2 size={14} /></span>}
      {r.attachments.length > 0 && <span title={`${r.attachments.length} receipt(s)`} style={{ color: 'var(--text-muted)' }}><Paperclip size={14} /></span>}
    </>
  );

  if (!isLoggedIn) {
    return (
      <Layout title="UPI Transactions - RupeeRise" active="upi-transactions">
        <PageHeader title="UPI Transactions" description="Record and organise your UPI payment references." />
        <div className="glass-card"><EmptyState icon={Smartphone} title="Sign in to track UPI payments" description="Your UPI references and receipts are stored privately against your account."
          actionLabel="Sign in" onAction={() => navigate('/login')} /></div>
      </Layout>
    );
  }

  return (
    <Layout title="UPI Transactions - RupeeRise" active="upi-transactions">
      <div className="dashboard-grid">
        <PageHeader
          title="UPI Transactions"
          description="Your own record of UPI payment references and receipts, kept next to your expenses and income."
          actions={
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div className="upi-tabs">
                <button className={`upi-tab${view === 'transactions' ? ' active' : ''}`} onClick={() => setView('transactions')}>Transactions</button>
                <button className={`upi-tab${view === 'reports' ? ' active' : ''}`} onClick={() => setView('reports')}>Reports</button>
              </div>
              <button className="btn btn-primary" onClick={openAdd}><Plus size={16} /><span>Add UPI Transaction</span></button>
            </div>
          }
        />

        {/* Summary cards */}
        <div className="upi-summary">
          <div className="glass-card" style={{ borderLeft: '4px solid var(--danger-color)' }}>
            <div className="label">Total UPI payments</div>
            <div className="value" style={{ color: 'var(--danger-color)' }}>{formatINR(summary ? summary.totalPaid : 0)}</div>
            <div className="sub">{summary ? summary.paidCount : 0} successful · {formatINR(summary ? summary.thisMonthPaid : 0)} this month</div>
          </div>
          <div className="glass-card" style={{ borderLeft: '4px solid var(--success-color)' }}>
            <div className="label">Total UPI income</div>
            <div className="value" style={{ color: 'var(--success-color)' }}>{formatINR(summary ? summary.totalReceived : 0)}</div>
            <div className="sub">{summary ? summary.receivedCount : 0} received · {formatINR(summary ? summary.thisMonthReceived : 0)} this month</div>
          </div>
          <div className="glass-card" style={{ borderLeft: '4px solid var(--warning-color)' }}>
            <div className="label"><Clock size={12} /> Pending</div>
            <div className="value">{formatINR(summary ? summary.pendingAmount : 0)}</div>
            <div className="sub">{summary ? summary.pendingCount : 0} recorded as pending</div>
          </div>
          <div className="glass-card" style={{ borderLeft: '4px solid var(--text-muted)' }}>
            <div className="label"><AlertTriangle size={12} /> Failed</div>
            <div className="value">{summary ? summary.failedCount : 0}</div>
            <div className="sub">{formatINR(summary ? summary.failedAmount : 0)} · not counted in totals</div>
          </div>
        </div>

        {view === 'reports' ? <ReportsView /> : (
          <div className="glass-card">
            {/* Direction tabs: incoming and outgoing shown separately */}
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div className="upi-tabs" role="tablist">
                {[['all', 'All', null], ['outgoing', 'Payments made', ArrowUpRight], ['incoming', 'Money received', ArrowDownLeft]].map(([v, l, Ic]) => (
                  <button key={v} role="tab" aria-selected={direction === v} className={`upi-tab${direction === v ? ' active' : ''}`} onClick={() => setDirection(v)}>
                    {Ic && <Ic size={14} />}{l}
                  </button>
                ))}
              </div>
              <div style={{ position: 'relative', minWidth: 240, flex: '1 1 260px', maxWidth: 420 }}>
                <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input type="search" className="form-control" style={{ paddingLeft: 36, fontSize: '0.84rem' }} placeholder="Search by transaction ID, name, UPI ID, notes…"
                  value={filters.q} onChange={setF('q')} aria-label="Search by transaction ID" />
              </div>
            </div>

            {/* Filters */}
            <div className="upi-filters">
              <div><label>UPI app</label><select className="form-control" value={filters.app} onChange={setF('app')}>
                <option value="all">All apps</option>{UPI_APPS.map((a) => <option key={a}>{a}</option>)}</select></div>
              <div><label>Status</label><select className="form-control" value={filters.status} onChange={setF('status')}>
                <option value="all">All statuses</option>{UPI_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
              <div><label>From date</label><input type="date" className="form-control" value={filters.from} max={filters.to || undefined} onChange={setF('from')} /></div>
              <div><label>To date</label><input type="date" className="form-control" value={filters.to} min={filters.from || undefined} onChange={setF('to')} /></div>
              <div><label>Min amount (₹)</label><input type="number" min="0" className="form-control" value={filters.minAmount} onChange={setF('minAmount')} /></div>
              <div><label>Max amount (₹)</label><input type="number" min="0" className="form-control" value={filters.maxAmount} onChange={setF('maxAmount')} /></div>
              <div><label>Linked</label><select className="form-control" value={filters.linked} onChange={setF('linked')}>
                <option value="all">Any</option><option value="yes">Linked</option><option value="no">Not linked</option></select></div>
              <div><label>Sort</label><select className="form-control" value={filters.sort} onChange={setF('sort')}>
                <option value="date-desc">Newest first</option><option value="date-asc">Oldest first</option>
                <option value="amount-desc">Amount high → low</option><option value="amount-asc">Amount low → high</option></select></div>
            </div>
            {filtersActive && <button className="btn btn-ghost" style={{ marginTop: 8, fontSize: '0.8rem' }} onClick={() => setFilters(emptyFilters)}>Clear filters</button>}

            <div style={{ marginTop: 16 }}>
              {loading && data.items.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 40 }}><div className="loading-spinner" style={{ margin: '0 auto' }} /></div>
              ) : data.items.length === 0 ? (
                <EmptyState icon={Smartphone}
                  title={filtersActive ? 'No transactions match your filters' : 'No UPI transactions yet'}
                  description={filtersActive ? 'Try clearing a filter or searching a different reference.' : 'Record a UPI payment reference, attach the receipt, and link it to an expense or income.'}
                  actionLabel={filtersActive ? undefined : 'Add UPI Transaction'} onAction={filtersActive ? undefined : openAdd} />
              ) : (
                <>
                  {/* Desktop table */}
                  <div className="table-wrapper upi-table-wrap">
                    <table className="upi-table">
                      <thead><tr>
                        <th>Date &amp; time</th><th>Reference</th><th>{direction === 'incoming' ? 'Received from' : direction === 'outgoing' ? 'Paid to' : 'Party'}</th>
                        <th>App</th><th>Category</th><th>Status</th><th style={{ textAlign: 'right' }}>Amount</th><th /></tr></thead>
                      <tbody>
                        {data.items.map((r) => (
                          <tr key={r._id} className="upi-row" onClick={() => setDrawerId(r._id)}>
                            <td>{showIncomingCols && <span className={`upi-dir ${r.direction === 'incoming' ? 'in' : 'out'}`}>{r.direction === 'incoming' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}</span>}{fmtWhen(r.transactionAt)}</td>
                            <td className="upi-ref mono">{r.upiRef || <span style={{ color: 'var(--text-muted)' }}>-</span>}</td>
                            <td className="wrap"><strong style={{ fontWeight: 600 }}>{r.counterparty || '-'}</strong>{r.upiId && <span className="upi-sub">{r.upiId}</span>}</td>
                            <td>{r.app}</td>
                            <td>{r.category || '-'}</td>
                            <td><StatusBadge status={r.status} /></td>
                            <td style={{ textAlign: 'right' }}>{rowAmount(r)}</td>
                            <td style={{ textAlign: 'right' }}>{linkIcons(r)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile cards */}
                  <div className="upi-cards">
                    {data.items.map((r) => (
                      <div key={r._id} className="upi-card" onClick={() => setDrawerId(r._id)} role="button" tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter') setDrawerId(r._id); }}>
                        <div className="upi-card-top">
                          <div>
                            <strong>{r.counterparty || (r.direction === 'incoming' ? 'Received' : 'Payment')}</strong>
                            <span className="upi-sub">{fmtWhen(r.transactionAt)}</span>
                          </div>
                          <div style={{ fontSize: '1.05rem' }}>{rowAmount(r)}</div>
                        </div>
                        {r.upiRef && <div className="mono upi-sub" style={{ marginTop: 6 }}>{r.upiRef}</div>}
                        <div className="upi-card-meta">
                          <StatusBadge status={r.status} />
                          <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>{r.app}</span>
                          {r.category && <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>{r.category}</span>}
                          <span style={{ marginLeft: 'auto' }}>{linkIcons(r)}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="upi-pager">
                    <span>{data.total} transaction{data.total === 1 ? '' : 's'}</span>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <button className="btn btn-secondary" style={{ padding: '5px 12px', minHeight: 0 }} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                      <span>Page {page} of {totalPages}</span>
                      <button className="btn btn-secondary" style={{ padding: '5px 12px', minHeight: 0 }} disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <UpiFormModal isOpen={formOpen} onClose={() => setFormOpen(false)} record={editing} onSaved={onSaved}
        onInspect={(existing) => setDrawerId(existing._id)} />

      {drawerId && (
        <UpiDetailDrawer key={drawerId} id={drawerId} onClose={() => setDrawerId(null)} onChanged={refreshAll}
          onEdit={(rec) => openEdit(rec)} onDelete={(rec) => setDeleting(rec)} />
      )}

      <Modal isOpen={Boolean(deleting)} onClose={() => setDeleting(null)} title="Delete UPI transaction?" maxWidth={440}>
        {deleting && (
          <>
            <p style={{ lineHeight: 1.55, marginBottom: 12 }}>
              {deleting.upiRef ? <>Reference <span className="mono">{deleting.upiRef}</span> for </> : null}{formatINR(deleting.amount)} will be permanently deleted
              {deleting.attachments.length > 0 && <>, along with its {deleting.attachments.length} attached receipt{deleting.attachments.length > 1 ? 's' : ''}</>}.
            </p>
            {deleting.linkedId && <p className="upi-hint" style={{ marginBottom: 12 }}><Info size={14} /> The linked {deleting.linkedType} is kept; only its UPI reference is removed.</p>}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 10 }}>
              <button className="btn btn-secondary" onClick={() => setDeleting(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={confirmDelete}>Delete</button>
            </div>
          </>
        )}
      </Modal>
    </Layout>
  );
}

// -------------------------------------------------------------------------------------------------
function ReportsView() {
  const [range, setRange] = useState({ from: '', to: '' });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    upiApi.report(range).then((r) => alive && setReport(r)).catch((e) => notify(e.message, 'error')).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [range]);

  const exportAs = async (format) => {
    setBusy(format);
    try { await upiApi.downloadReport(format, range); notify(`${format.toUpperCase()} report downloaded`); }
    catch (e) { notify(e.message, 'error'); } finally { setBusy(''); }
  };

  const maxMonth = report ? Math.max(1, ...report.monthly.map((m) => Math.max(m.paid, m.received))) : 1;

  return (
    <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div className="upi-filters" style={{ margin: 0, gridTemplateColumns: 'repeat(2, minmax(150px, 1fr))', flex: '1 1 320px', maxWidth: 420 }}>
          <div><label>From date</label><input type="date" className="form-control" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
          <div><label>To date</label><input type="date" className="form-control" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['pdf', 'PDF'], ['excel', 'Excel'], ['csv', 'CSV']].map(([f, l]) => (
            <button key={f} className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => exportAs(f)}><Download size={15} /> {busy === f ? 'Preparing…' : l}</button>
          ))}
        </div>
      </div>

      <div className="upi-notice"><Info size={16} style={{ flexShrink: 0 }} /> {report ? report.notice : 'Based on the references and receipts you entered. RupeeRise has not verified these payments with any bank or UPI network.'}</div>

      {loading && !report ? <div className="loading-spinner" style={{ margin: '20px auto' }} /> : report && (
        <>
          <div className="upi-summary">
            <div><div className="label">Payments</div><div className="value amt-out">{formatINR(report.totals.totalPaid)}</div><div className="sub">{report.totals.paidCount} successful</div></div>
            <div><div className="label">Income</div><div className="value amt-in">{formatINR(report.totals.totalReceived)}</div><div className="sub">{report.totals.receivedCount} received</div></div>
            <div><div className="label">Pending</div><div className="value">{formatINR(report.totals.pendingAmount)}</div><div className="sub">{report.totals.pendingCount} recorded</div></div>
            <div><div className="label">Failed</div><div className="value">{report.totals.failedCount}</div><div className="sub">{formatINR(report.totals.failedAmount)} (excluded)</div></div>
          </div>

          <div>
            <h4 style={{ marginBottom: 10 }}>Monthly UPI spending</h4>
            {report.monthly.length === 0 ? <p className="upi-hint">No completed transactions in this period.</p> : (
              <div className="table-wrapper"><table><thead><tr><th>Month</th><th style={{ minWidth: 160 }}>Spending</th><th style={{ textAlign: 'right' }}>Paid</th><th style={{ textAlign: 'right' }}>Received</th></tr></thead>
                <tbody>{report.monthly.map((m) => (
                  <tr key={m.key}><td>{m.label}</td>
                    <td><div className="upi-bar"><div style={{ width: `${Math.max(3, (m.paid / maxMonth) * 100)}%` }} /></div></td>
                    <td style={{ textAlign: 'right' }} className="amt-out">{formatINR(m.paid)} <span className="upi-sub">{m.paidCount} txn</span></td>
                    <td style={{ textAlign: 'right' }} className="amt-in">{formatINR(m.received)}</td></tr>))}</tbody></table></div>
            )}
          </div>

          <div>
            <h4 style={{ marginBottom: 10 }}>Payments by UPI app</h4>
            {report.byApp.length === 0 ? <p className="upi-hint">No completed transactions in this period.</p> : (
              <div className="table-wrapper"><table><thead><tr><th>App</th><th style={{ textAlign: 'right' }}>Paid</th><th style={{ textAlign: 'right' }}>Received</th><th style={{ textAlign: 'right' }}>Transactions</th></tr></thead>
                <tbody>{report.byApp.map((a) => (
                  <tr key={a.app}><td>{a.app}</td><td style={{ textAlign: 'right' }}>{formatINR(a.paid)}</td><td style={{ textAlign: 'right' }}>{formatINR(a.received)}</td><td style={{ textAlign: 'right' }}>{a.count}</td></tr>))}</tbody></table></div>
            )}
          </div>

          <div>
            <h4 style={{ marginBottom: 10 }}>Pending &amp; failed (as you recorded them)</h4>
            {report.attention.length === 0 ? <p className="upi-hint">None in this period.</p> : (
              <div className="table-wrapper"><table><thead><tr><th>Date</th><th>Reference</th><th>Party</th><th>Status</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
                <tbody>{report.attention.map((r) => (
                  <tr key={r.id}><td>{r.dateTime}</td><td className="mono">{r.reference || '-'}</td><td>{r.counterparty || '-'}</td><td><StatusBadge status={r.rawStatus} /></td><td style={{ textAlign: 'right' }}>{formatINR(r.amount)}</td></tr>))}</tbody></table></div>
            )}
          </div>
          <p className="upi-hint" style={{ margin: 0 }}>The exported PDF, Excel and CSV files also include every transaction’s reference details ({report.rows.length} in this period).</p>
        </>
      )}
    </div>
  );
}
