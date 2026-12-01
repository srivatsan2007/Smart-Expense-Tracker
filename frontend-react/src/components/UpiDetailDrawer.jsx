import { useCallback, useEffect, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { notify } from './Toast.jsx';
import { X, Edit2, Trash2, Paperclip, Link2, Copy } from './Icons.jsx';
import { upiApi } from '../utils/upi.js';
import { formatINR } from '../utils/formatters.js';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
export const STATUS_BADGE = { success: ['badge-success', 'Successful'], pending: ['badge-warning', 'Pending'], failed: ['badge-danger', 'Failed'] };

const when = (iso) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/** Right-hand drawer (full-screen on phones) showing one UPI record, its receipts and its link. */
export default function UpiDetailDrawer({ id, onClose, onEdit, onDelete, onChanged }) {
  const [rec, setRec] = useState(null);
  const [error, setError] = useState('');
  const [thumbs, setThumbs] = useState({}); // attId -> object URL
  const [preview, setPreview] = useState(null); // { url, name, mimeType }
  const [removing, setRemoving] = useState(null); // attachment pending delete confirmation
  const [uploading, setUploading] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [targets, setTargets] = useState(null);
  const urls = useRef({});

  const load = useCallback(async () => {
    try { setError(''); setRec(await upiApi.get(id)); }
    catch (e) { setError(e.status === 404 ? 'This transaction no longer exists.' : e.message); }
  }, [id]);

  useEffect(() => { setRec(null); setLinkOpen(false); setTargets(null); load(); }, [load]);

  // Receipts are fetched with the auth header and shown through object URLs (never public links)
  useEffect(() => {
    if (!rec) return undefined;
    let cancelled = false;
    (async () => {
      for (const a of rec.attachments) {
        if (urls.current[a.id]) continue;
        try {
          const blob = await upiApi.receiptBlob(rec._id, a.id);
          if (cancelled) return;
          urls.current[a.id] = URL.createObjectURL(blob);
          setThumbs({ ...urls.current });
        } catch { /* shown as unavailable */ }
      }
    })();
    return () => { cancelled = true; };
  }, [rec]);

  useEffect(() => () => { Object.values(urls.current).forEach((u) => URL.revokeObjectURL(u)); urls.current = {}; }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !preview && !removing) onClose(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [onClose, preview, removing]);

  const upload = async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (!ACCEPT.split(',').includes(f.type)) return notify('Only JPG, PNG, WEBP or PDF files are allowed', 'warning');
    if (f.size > MAX_BYTES) return notify('File must be 5 MB or smaller', 'warning');
    setUploading(true);
    try { setRec(await upiApi.uploadReceipt(rec._id, f)); notify('Receipt attached'); onChanged(); }
    catch (err) { notify(err.message, 'error'); } finally { setUploading(false); }
  };

  const confirmRemove = async () => {
    const a = removing; setRemoving(null);
    try {
      setRec(await upiApi.deleteReceipt(rec._id, a.id));
      if (urls.current[a.id]) { URL.revokeObjectURL(urls.current[a.id]); delete urls.current[a.id]; setThumbs({ ...urls.current }); }
      notify('Receipt deleted'); onChanged();
    } catch (err) { notify(err.message, 'error'); }
  };

  const openLinker = async () => {
    setLinkOpen(true); setTargets(null);
    try { setTargets(await upiApi.linkable(rec._id)); } catch (err) { notify(err.message, 'error'); setLinkOpen(false); }
  };
  const doLink = async (t) => {
    try { setRec(await upiApi.link(rec._id, t.type, t._id)); setLinkOpen(false); notify(`Linked to ${t.type}`); onChanged(); }
    catch (err) { notify(err.message, 'error'); }
  };
  const doUnlink = async () => {
    try { setRec(await upiApi.unlink(rec._id)); notify('Unlinked'); onChanged(); } catch (err) { notify(err.message, 'error'); }
  };
  const copyRef = async () => {
    try { await navigator.clipboard.writeText(rec.upiRef); notify('Reference copied'); } catch { notify('Could not copy', 'warning'); }
  };

  const incoming = rec && rec.direction === 'incoming';
  const [badgeCls, badgeLabel] = rec ? (STATUS_BADGE[rec.status] || ['badge-neutral', rec.status]) : [];

  return (
    <>
      <div className="upi-drawer-overlay" onClick={onClose} />
      <aside className="upi-drawer" role="dialog" aria-label="UPI transaction details">
        <div className="upi-drawer-head">
          <h3>Transaction details</h3>
          <button className="modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="upi-drawer-body">
          {error && <p style={{ color: 'var(--danger-color)' }}>{error}</p>}
          {!rec && !error && <div className="loading-spinner" style={{ margin: '40px auto' }} />}
          {rec && (
            <>
              <span className={`badge ${badgeCls}`}>{badgeLabel}</span>{' '}
              <span className="badge badge-neutral">{incoming ? 'Money received' : 'Payment made'}</span>
              <div className={`upi-amount-big ${incoming ? 'amt-in' : 'amt-out'}`} style={{ marginTop: 10 }}>
                {incoming ? '+' : '-'}{formatINR(rec.amount)}
              </div>

              <dl className="upi-dl">
                <dt>Reference</dt>
                <dd>{rec.upiRef ? (<><span className="mono">{rec.upiRef}</span>{' '}
                  <button className="btn btn-ghost" style={{ padding: 2, minHeight: 0 }} onClick={copyRef} title="Copy"><Copy size={14} /></button></>) : <span style={{ color: 'var(--text-muted)' }}>Not recorded</span>}</dd>
                <dt>{incoming ? 'Received from' : 'Paid to'}</dt><dd>{rec.counterparty || '-'}</dd>
                <dt>UPI ID</dt><dd>{rec.upiId || '-'}</dd>
                <dt>UPI app</dt><dd>{rec.app}</dd>
                <dt>Date &amp; time</dt><dd>{when(rec.transactionAt)}</dd>
                <dt>Category</dt><dd>{rec.category || '-'}</dd>
                <dt>Notes</dt><dd>{rec.notes || '-'}</dd>
                <dt>Recorded</dt><dd>{when(rec.createdAt)}</dd>
              </dl>
              <p className="upi-hint" style={{ margin: 0 }}>Entered by you. Not verified with any bank or UPI network.</p>

              {/* Link to expense / income */}
              <div className="upi-section">
                <h4>{incoming ? 'Linked income' : 'Linked expense'}</h4>
                {rec.linkedId ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <span className="badge badge-primary"><Link2 size={12} /> Linked to {rec.linkedType}</span>
                    <button className="btn btn-secondary" style={{ fontSize: '0.78rem', padding: '5px 12px', minHeight: 0 }} onClick={doUnlink}>Unlink</button>
                  </div>
                ) : rec.status === 'failed' ? (
                  <p className="upi-hint" style={{ margin: 0 }}>Failed payments can’t be linked because no money moved.</p>
                ) : !linkOpen ? (
                  <button className="btn btn-secondary" style={{ fontSize: '0.8rem' }} onClick={openLinker}><Link2 size={14} /> Link to an existing {incoming ? 'income' : 'expense'}</button>
                ) : targets === null ? <div className="loading-spinner" /> : targets.length === 0 ? (
                  <p className="upi-hint" style={{ margin: 0 }}>
                    No unlinked {incoming ? 'income' : 'expense'} with exactly {formatINR(rec.amount)} was found. Amounts must match.
                    Add or correct the {incoming ? 'income' : 'expense'} first.
                  </p>
                ) : (
                  <div className="upi-link-list">
                    {targets.map((t) => (
                      <div className="upi-link-item" key={t._id}>
                        <div><strong>{t.label}</strong><span className="upi-sub">{t.category ? `${t.category} · ` : ''}{t.date ? String(t.date).slice(0, 10) : ''}</span></div>
                        <button className="btn btn-primary" style={{ fontSize: '0.75rem', padding: '4px 10px', minHeight: 0 }} onClick={() => doLink(t)}>Link</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Receipts */}
              <div className="upi-section">
                <h4>Receipts &amp; proof ({rec.attachments.length}/3)</h4>
                {rec.attachments.length > 0 && (
                  <div className="upi-thumbs">
                    {rec.attachments.map((a) => (
                      <div className="upi-thumb" key={a.id}>
                        <button className="open" onClick={() => thumbs[a.id] && setPreview({ url: thumbs[a.id], name: a.name, mimeType: a.mimeType })} title="Preview">
                          {a.mimeType === 'application/pdf' ? <div className="pdf">PDF</div>
                            : thumbs[a.id] ? <img src={thumbs[a.id]} alt={a.name} /> : <div className="pdf" style={{ color: 'var(--text-muted)' }}>…</div>}
                        </button>
                        <div className="cap" title={a.name}>{a.name}</div>
                        <button className="del" onClick={() => setRemoving(a)} aria-label={`Delete ${a.name}`}><X size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}
                {rec.attachments.length < 3 && (
                  <label className="btn btn-secondary" style={{ marginTop: rec.attachments.length ? 12 : 0, fontSize: '0.8rem', cursor: uploading ? 'wait' : 'pointer' }}>
                    <Paperclip size={14} /> {uploading ? 'Uploading…' : 'Attach screenshot / receipt'}
                    <input type="file" accept={ACCEPT} onChange={upload} disabled={uploading} style={{ display: 'none' }} />
                  </label>
                )}
                <p className="upi-hint" style={{ marginTop: 8 }}>JPG, PNG, WEBP or PDF, up to 5 MB. Private to you. RupeeRise never reads or extracts data from these files.</p>
              </div>
            </>
          )}
        </div>

        {rec && (
          <div className="upi-drawer-foot">
            <button className="btn btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => onEdit(rec)}><Edit2 size={15} /> Edit</button>
            <button className="btn btn-danger" style={{ flex: 1, justifyContent: 'center' }} onClick={() => onDelete(rec)}><Trash2 size={15} /> Delete</button>
          </div>
        )}
      </aside>

      <Modal isOpen={Boolean(preview)} onClose={() => setPreview(null)} title={preview ? preview.name : ''} maxWidth={720}>
        {preview && (
          <div className="upi-preview">
            {preview.mimeType === 'application/pdf'
              ? <iframe src={preview.url} title={preview.name} sandbox="" />
              : <img src={preview.url} alt={preview.name} />}
          </div>
        )}
      </Modal>

      <Modal isOpen={Boolean(removing)} onClose={() => setRemoving(null)} title="Delete receipt?" maxWidth={400}>
        <p style={{ marginBottom: 18, lineHeight: 1.5 }}>“{removing && removing.name}” will be permanently deleted. This can’t be undone.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="btn btn-secondary" onClick={() => setRemoving(null)}>Cancel</button>
          <button className="btn btn-danger" onClick={confirmRemove}>Delete receipt</button>
        </div>
      </Modal>
    </>
  );
}
