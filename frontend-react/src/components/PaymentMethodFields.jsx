import { useState } from 'react';
import { Link } from 'react-router-dom';
import Modal from './Modal.jsx';
import { AlertTriangle, Paperclip, X, Info } from './Icons.jsx';
import {
  PAYMENT_METHODS, LEGACY_PAYMENT_METHODS, UPI_APPS, UPI_STATUSES, toLocalInput,
} from '../utils/upi.js';
import { formatINR } from '../utils/formatters.js';
import '../css/page-upi.css';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

/** Warning shown when a reference already exists. Never silently saves a duplicate. */
export function UpiDuplicateNotice({ existing, onInspect }) {
  if (!existing) return null;
  return (
    <div className="upi-dup-warning" role="alert">
      <AlertTriangle size={18} />
      <div style={{ flex: 1 }}>
        <strong>This reference number is already recorded.</strong>
        <p>
          {formatINR(existing.amount)} {existing.direction === 'incoming' ? 'received from' : 'paid to'}{' '}
          {existing.counterparty || 'an unnamed party'} on{' '}
          {new Date(existing.transactionAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}.
          It can’t be saved twice. Check the reference, or inspect the existing record.
        </p>
        <button type="button" className="btn btn-secondary upi-dup-btn" onClick={() => onInspect(existing)}>
          Inspect existing transaction
        </button>
      </div>
    </div>
  );
}

/** Lightweight read-only view used by the Expenses / Salary / Dashboard forms (the UPI page uses its own drawer). */
export function ExistingUpiModal({ record, onClose }) {
  return (
    <Modal isOpen={Boolean(record)} onClose={onClose} title="Existing UPI transaction" maxWidth={440}>
      {record && (
        <div className="upi-existing">
          <dl>
            <dt>Reference</dt><dd className="mono">{record.upiRef}</dd>
            <dt>Amount</dt><dd>{formatINR(record.amount)} ({record.direction === 'incoming' ? 'received' : 'paid'})</dd>
            <dt>{record.direction === 'incoming' ? 'Received from' : 'Paid to'}</dt><dd>{record.counterparty || '-'}</dd>
            <dt>UPI app</dt><dd>{record.app}</dd>
            <dt>Date &amp; time</dt><dd>{new Date(record.transactionAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</dd>
            <dt>Status</dt><dd style={{ textTransform: 'capitalize' }}>{record.status}</dd>
            <dt>Linked</dt><dd>{record.linkedType ? `Yes (${record.linkedType})` : 'Not linked'}</dd>
          </dl>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
            <Link to={`/upi-transactions?open=${record._id}`} className="btn btn-primary">Open in UPI Transactions</Link>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * Payment-method select + (for UPI) the reference-tracking fields.
 *
 * Props
 *  method / onMethodChange   current payment method
 *  details                   object returned by useUpiDetails()
 *  direction                 'outgoing' (expenses, bills) | 'incoming' (income)
 *  amount                    parent form amount (shown read-only: the UPI amount always equals it)
 *  includeLegacy             keep the old "Net Banking" option (only when editing an old record)
 *  linkedUpiId               set when the record is already linked: shows a pointer instead of the fields
 *  showMethodSelect          false when the parent renders its own method select
 */
export default function PaymentMethodFields({
  method, onMethodChange, details, direction = 'outgoing', amount, includeLegacy = false,
  linkedUpiId = null, label = 'Payment Method', showMethodSelect = true,
}) {
  const [inspect, setInspect] = useState(null);
  const { upi, patch, duplicate, errors } = details;
  const incoming = direction === 'incoming';
  const options = includeLegacy ? [...PAYMENT_METHODS, ...LEGACY_PAYMENT_METHODS] : PAYMENT_METHODS;

  const onFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!ACCEPT.split(',').includes(f.type)) { details.setError('receipt', 'Only JPG, PNG, WEBP or PDF files'); return; }
    if (f.size > MAX_BYTES) { details.setError('receipt', 'File must be 5 MB or smaller'); return; }
    details.setError('receipt', null);
    patch({ receipt: f });
  };

  return (
    <>
      {showMethodSelect && (
        <div className="form-group">
          <label className="form-label">{label}</label>
          <select className="form-control" value={method} onChange={(e) => onMethodChange(e.target.value)}>
            {options.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      )}

      {method === 'UPI' && linkedUpiId && (
        <div className="upi-panel">
          <p className="upi-hint" style={{ margin: 0 }}>
            <Info size={14} /> A UPI reference is linked to this record.{' '}
            <Link to={`/upi-transactions?open=${linkedUpiId}`}>View or edit it in UPI Transactions</Link>.
          </p>
        </div>
      )}

      {method === 'UPI' && !linkedUpiId && (
        <div className="upi-panel">
          <div className="upi-panel-title">UPI payment details <span>optional</span></div>
          <p className="upi-hint">
            Enter these yourself from your payment app. RupeeRise cannot verify UPI payments or read your bank history.
            Leave this section blank to save without a UPI record.
          </p>

          <div className="form-group">
            <label className="form-label">UPI Transaction ID / UTR / Reference No.</label>
            <input
              type="text" className={`form-control mono${errors.upiRef ? ' has-error' : ''}`} placeholder="e.g. 412345678901"
              value={upi.upiRef} maxLength={40} autoComplete="off" spellCheck={false}
              onChange={(e) => patch({ upiRef: e.target.value })}
            />
            {errors.upiRef && <span className="upi-error">{errors.upiRef}</span>}
          </div>
          <UpiDuplicateNotice existing={duplicate} onInspect={setInspect} />

          <div className="upi-grid">
            <div className="form-group">
              <label className="form-label">UPI App</label>
              <select className="form-control" value={upi.app} onChange={(e) => patch({ app: e.target.value })}>
                {UPI_APPS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Status</label>
              <select className="form-control" value={upi.status} onChange={(e) => patch({ status: e.target.value })}>
                {UPI_STATUSES.filter((s) => s.value !== 'failed').map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
          </div>

          <div className="upi-grid">
            <div className="form-group">
              <label className="form-label">{incoming ? 'Received From' : 'Paid To'}</label>
              <input type="text" className={`form-control${errors.counterparty ? ' has-error' : ''}`} placeholder={incoming ? 'Payer name' : 'Merchant / person'}
                value={upi.counterparty} maxLength={100} onChange={(e) => patch({ counterparty: e.target.value })} />
              {errors.counterparty && <span className="upi-error">{errors.counterparty}</span>}
            </div>
            <div className="form-group">
              <label className="form-label">UPI ID <span className="upi-opt">(optional)</span></label>
              <input type="text" className={`form-control${errors.upiId ? ' has-error' : ''}`} placeholder="name@bank"
                value={upi.upiId} maxLength={100} autoComplete="off" onChange={(e) => patch({ upiId: e.target.value })} />
              {errors.upiId && <span className="upi-error">{errors.upiId}</span>}
            </div>
          </div>

          <div className="upi-grid">
            <div className="form-group">
              <label className="form-label">Transaction Amount</label>
              <input type="text" className="form-control" readOnly value={amount ? formatINR(amount) : 'Same as the amount above'} />
            </div>
            <div className="form-group">
              <label className="form-label">Date &amp; Time</label>
              <input type="datetime-local" className={`form-control${errors.transactionAt ? ' has-error' : ''}`}
                value={upi.transactionAt} max={toLocalInput(new Date(Date.now() + 5 * 60000))}
                onChange={(e) => patch({ transactionAt: e.target.value })} />
              {errors.transactionAt && <span className="upi-error">{errors.transactionAt}</span>}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Notes <span className="upi-opt">(optional)</span></label>
            <input type="text" className="form-control" placeholder="Anything you want to remember" maxLength={500}
              value={upi.notes} onChange={(e) => patch({ notes: e.target.value })} />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Payment screenshot / receipt <span className="upi-opt">(optional)</span></label>
            {upi.receipt ? (
              <div className="upi-file-chip">
                <Paperclip size={14} /> <span>{upi.receipt.name}</span>
                <button type="button" aria-label="Remove file" onClick={() => patch({ receipt: null })}><X size={14} /></button>
              </div>
            ) : (
              <input type="file" className="form-control" accept={ACCEPT} onChange={onFile} />
            )}
            {errors.receipt && <span className="upi-error">{errors.receipt}</span>}
            <span className="upi-hint" style={{ display: 'block', marginTop: 4 }}>
              JPG, PNG, WEBP or PDF, up to 5 MB. Stored privately and visible only to you. RupeeRise does not read or extract anything from it.
            </span>
          </div>
        </div>
      )}

      <ExistingUpiModal record={inspect} onClose={() => setInspect(null)} />
    </>
  );
}
