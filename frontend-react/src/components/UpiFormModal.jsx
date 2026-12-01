import { useEffect, useState } from 'react';
import Modal from './Modal.jsx';
import { UpiDuplicateNotice } from './PaymentMethodFields.jsx';
import { notify } from './Toast.jsx';
import {
  upiApi, useUpiDetails, toUpiPayload, UPI_APPS, UPI_STATUSES, OUTGOING_CATEGORIES, INCOMING_CATEGORIES, toLocalInput,
} from '../utils/upi.js';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

/** Add / edit a UPI record from the UPI Transactions page. */
export default function UpiFormModal({ isOpen, onClose, record, onSaved, onInspect }) {
  const editing = Boolean(record);
  const linked = Boolean(record && record.linkedId);
  const details = useUpiDetails({ excludeId: record ? record._id : null });
  const { upi, patch, errors, duplicate } = details;
  const [direction, setDirection] = useState('outgoing');
  const [amount, setAmount] = useState('');
  const [alsoRecord, setAlsoRecord] = useState(true);
  const [saving, setSaving] = useState(false);
  const [amountError, setAmountError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSaving(false); setAmountError('');
    if (record) {
      setDirection(record.direction); setAmount(String(record.amount)); setAlsoRecord(false);
      details.load({
        upiRef: record.upiRef || '', app: record.app, counterparty: record.counterparty || '', upiId: record.upiId || '',
        transactionAt: toLocalInput(new Date(record.transactionAt)), status: record.status, notes: record.notes || '', category: record.category || '',
      });
    } else {
      setDirection('outgoing'); setAmount(''); setAlsoRecord(true); details.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, record]);

  const incoming = direction === 'incoming';
  const categories = incoming ? INCOMING_CATEGORIES : OUTGOING_CATEGORIES;
  const failed = upi.status === 'failed';

  const onFile = (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (!ACCEPT.split(',').includes(f.type)) return details.setError('receipt', 'Only JPG, PNG, WEBP or PDF files');
    if (f.size > MAX_BYTES) return details.setError('receipt', 'File must be 5 MB or smaller');
    details.setError('receipt', null); patch({ receipt: f });
  };

  const submit = async (e) => {
    e.preventDefault();
    const amt = Number(amount);
    if (!editing || !linked) {
      if (!Number.isFinite(amt) || amt <= 0) { setAmountError('Enter an amount greater than 0'); return; }
    }
    setAmountError('');
    if (!details.validate()) return;
    setSaving(true);
    try {
      const body = { ...toUpiPayload(upi), category: upi.category, direction, ...(linked ? {} : { amount: amt }) };
      let saved;
      if (editing) {
        saved = await upiApi.update(record._id, body);
      } else {
        saved = await upiApi.create({ ...body, alsoRecord: alsoRecord && !failed });
        if (upi.receipt) {
          const r = await details.afterSave(saved._id);
          if (!r.ok) notify(`Saved, but the receipt could not be uploaded: ${r.message}`, 'warning');
        }
      }
      notify(editing ? 'UPI transaction updated' : 'UPI transaction saved');
      onSaved(saved);
    } catch (err) {
      if (!details.applyError(err)) notify(err.message || 'Could not save the UPI transaction', 'error');
      else if (err.isDuplicate) notify('That reference number is already recorded', 'warning');
      else notify('Please correct the highlighted fields', 'warning');
    } finally { setSaving(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={editing ? 'Edit UPI Transaction' : 'Add UPI Transaction'} maxWidth={560}>
      <form onSubmit={submit}>
        <div className="form-group">
          <label className="form-label">Type</label>
          <div className="upi-tabs" style={{ display: 'flex' }}>
            {[['outgoing', 'Payment made'], ['incoming', 'Money received']].map(([v, l]) => (
              <button type="button" key={v} className={`upi-tab${direction === v ? ' active' : ''}`} style={{ flex: 1, justifyContent: 'center' }}
                disabled={linked} onClick={() => { setDirection(v); patch({ category: '' }); }}>{l}</button>
            ))}
          </div>
          {linked && <span className="upi-hint">Unlink the {record.linkedType} to change the type.</span>}
        </div>

        <div className="upi-grid">
          <div className="form-group">
            <label className="form-label">Amount (₹) *</label>
            <input type="number" step="0.01" min="0.01" className={`form-control${amountError ? ' has-error' : ''}`} value={amount}
              disabled={linked} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus />
            {amountError && <span className="upi-error">{amountError}</span>}
            {linked && <span className="upi-hint">Amount follows the linked {record.linkedType}. Edit it there.</span>}
          </div>
          <div className="form-group">
            <label className="form-label">Date &amp; Time *</label>
            <input type="datetime-local" className={`form-control${errors.transactionAt ? ' has-error' : ''}`} value={upi.transactionAt}
              max={new Date(Date.now() + 5 * 60000).toISOString().slice(0, 16)} onChange={(e) => patch({ transactionAt: e.target.value })} />
            {errors.transactionAt && <span className="upi-error">{errors.transactionAt}</span>}
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">UPI Transaction ID / UTR / Reference No. <span className="upi-opt">(optional)</span></label>
          <input type="text" className={`form-control mono${errors.upiRef ? ' has-error' : ''}`} value={upi.upiRef} maxLength={40}
            autoComplete="off" spellCheck={false} placeholder="e.g. 412345678901" onChange={(e) => patch({ upiRef: e.target.value })} />
          {errors.upiRef && <span className="upi-error">{errors.upiRef}</span>}
        </div>
        <UpiDuplicateNotice existing={duplicate} onInspect={onInspect} />

        <div className="upi-grid">
          <div className="form-group">
            <label className="form-label">UPI App</label>
            <select className="form-control" value={upi.app} onChange={(e) => patch({ app: e.target.value })}>
              {UPI_APPS.map((a) => <option key={a}>{a}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Status</label>
            <select className="form-control" value={upi.status} onChange={(e) => patch({ status: e.target.value })}>
              {UPI_STATUSES.map((s) => <option key={s.value} value={s.value} disabled={linked && s.value === 'failed'}>{s.label}</option>)}
            </select>
          </div>
        </div>

        <div className="upi-grid">
          <div className="form-group">
            <label className="form-label">{incoming ? 'Received From' : 'Paid To'}</label>
            <input type="text" className={`form-control${errors.counterparty ? ' has-error' : ''}`} value={upi.counterparty} maxLength={100}
              onChange={(e) => patch({ counterparty: e.target.value })} />
            {errors.counterparty && <span className="upi-error">{errors.counterparty}</span>}
          </div>
          <div className="form-group">
            <label className="form-label">UPI ID <span className="upi-opt">(optional)</span></label>
            <input type="text" className={`form-control${errors.upiId ? ' has-error' : ''}`} value={upi.upiId} maxLength={100}
              placeholder="name@bank" autoComplete="off" onChange={(e) => patch({ upiId: e.target.value })} />
            {errors.upiId && <span className="upi-error">{errors.upiId}</span>}
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">{incoming ? 'Income category' : 'Expense category'}</label>
          <select className="form-control" value={upi.category} onChange={(e) => patch({ category: e.target.value })}>
            <option value="">Select a category</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
            {upi.category && !categories.includes(upi.category) && <option>{upi.category}</option>}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Notes <span className="upi-opt">(optional)</span></label>
          <textarea className="form-control" rows={2} maxLength={500} value={upi.notes} onChange={(e) => patch({ notes: e.target.value })} />
          {errors.notes && <span className="upi-error">{errors.notes}</span>}
        </div>

        {!editing && (
          <>
            <div className="form-group">
              <label className="form-label">Payment screenshot / receipt <span className="upi-opt">(optional)</span></label>
              {upi.receipt ? (
                <div className="upi-file-chip"><span>{upi.receipt.name}</span>
                  <button type="button" aria-label="Remove file" onClick={() => patch({ receipt: null })}>✕</button></div>
              ) : <input type="file" className="form-control" accept={ACCEPT} onChange={onFile} />}
              {errors.receipt && <span className="upi-error">{errors.receipt}</span>}
              <span className="upi-hint" style={{ display: 'block' }}>Stored privately, visible only to you. Nothing is read or extracted from it.</span>
            </div>

            <label className="upi-hint" style={{ alignItems: 'center', cursor: failed ? 'not-allowed' : 'pointer', opacity: failed ? 0.6 : 1 }}>
              <input type="checkbox" checked={alsoRecord && !failed} disabled={failed} onChange={(e) => setAlsoRecord(e.target.checked)} />
              <span>Also record this in my {incoming ? 'Income' : 'Expenses'} {failed ? '(not available for failed payments: no money moved)' : '(keeps both in sync)'}</span>
            </label>
          </>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save Changes' : 'Save Transaction'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}
