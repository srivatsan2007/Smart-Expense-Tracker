import { useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { notify } from './Toast.jsx';
import { formatINR, formatDate } from '../utils/formatters.js';
import { getAuthHeaders, getFreshAuthHeaders } from '../hooks/useAuth.js';

// Shared "Withdraw Money" dialog. It is used for EVERY savings goal (existing and newly created):
// the page just renders <WithdrawMoneyModal goal={anyGoal} ... />, nothing here is per-goal.
// All the rules (balance, validation, passbook entry, security) are enforced by the server in
// POST /api/savings/:id/withdrawals; this component only collects and checks the input.
//
// Props:
//   goal             the savings goal to withdraw from (null = closed)
//   onClose()        called when the dialog should close
//   onWithdrawn(g)   called with the server's updated goal after a successful withdrawal
//   onGoalsRefreshed(list)  optional: called with the fresh goal list if the balance changed elsewhere

// Today's calendar date in India (IST), as YYYY-MM-DD. The server validates dates in IST too.
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const emptyWithdrawForm = () => ({ amount: '', date: todayIST(), reason: '', notes: '' });
const newRequestId = () =>
  (typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);


export default function WithdrawMoneyModal({ goal, onClose, onWithdrawn, onGoalsRefreshed = () => {} }) {
  const [withdrawGoal, setWithdrawGoal] = useState(goal);
  const [wdForm, setWdForm] = useState(emptyWithdrawForm());
  const [wdStep, setWdStep] = useState('form'); // 'form' | 'confirm'
  const [wdError, setWdError] = useState('');
  const [wdSubmitting, setWdSubmitting] = useState(false);
  const wdInFlight = useRef(false); // blocks double clicks before React re-renders
  const wdRequestId = useRef(''); // idempotency key: the server posts one request id only once

  /* ---------- Withdraw Money ---------- */
  const closeWithdrawModal = () => {
    if (wdInFlight.current) return; // don't close mid-request
    onClose();
  };

  // Editing any field starts a new request id, so a changed amount is never mistaken for a replay.
  const handleWdChange = (field) => (e) => {
    const value = e.target.value;
    wdRequestId.current = '';
    setWdError('');
    setWdForm((f) => ({ ...f, [field]: value }));
  };

  const withdrawSaved = Number(withdrawGoal?.currentAmount) || 0;
  const wdAmountNum = /^\d+(\.\d{1,2})?$/.test(wdForm.amount.trim()) ? Number(wdForm.amount.trim()) : null;

  const validateWithdrawal = () => {
    const raw = wdForm.amount.trim();
    if (!raw) return 'Please enter the withdrawal amount.';
    if (wdAmountNum === null) return 'Enter a valid amount (numbers only, up to 2 decimal places).';
    if (wdAmountNum <= 0) return 'Withdrawal amount must be greater than zero.';
    if (wdAmountNum > withdrawSaved) {
      return `You can withdraw at most ${formatINR(withdrawSaved)} (the amount saved in this goal).`;
    }
    if (!wdForm.date) return 'Please choose the withdrawal date.';
    if (wdForm.date > todayIST()) return 'Withdrawal date cannot be in the future.';
    return '';
  };

  const handleWithdrawReview = (e) => {
    e.preventDefault();
    const problem = validateWithdrawal();
    if (problem) {
      setWdError(problem);
      return;
    }
    setWdError('');
    setWdStep('confirm');
  };

  const handleConfirmWithdraw = async () => {
    if (!withdrawGoal || wdInFlight.current) return;
    const problem = validateWithdrawal();
    if (problem) {
      setWdError(problem);
      setWdStep('form');
      return;
    }
    wdInFlight.current = true;
    setWdSubmitting(true);
    if (!wdRequestId.current) wdRequestId.current = newRequestId();
    try {
      const headers = await getFreshAuthHeaders();
      const res = await fetch(`/api/savings/${withdrawGoal._id}/withdrawals`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amount: wdAmountNum,
          date: wdForm.date,
          reason: wdForm.reason.trim(),
          notes: wdForm.notes.trim(),
          requestId: wdRequestId.current
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        // Refresh the card right away from the server's updated goal (balance, remaining, progress).
        onWithdrawn(data.goal || null);
        notify(`Withdrew ${formatINR(wdAmountNum)} from "${withdrawGoal.name}"`, 'success');
        wdInFlight.current = false;
        wdRequestId.current = '';
        onClose();
      } else {
        setWdError(data.message || 'Withdrawal failed. Nothing was changed.');
        setWdStep('form');
        if (res.status === 400) {
          // The balance may have changed elsewhere (another tab/device): quietly refresh it.
          try {
            const fresh = await fetch('/api/savings', { headers: getAuthHeaders() });
            if (fresh.ok) {
              const list = await fresh.json();
              if (Array.isArray(list)) {
                onGoalsRefreshed(list);
                const updated = list.find((g) => g._id === withdrawGoal._id);
                if (updated) setWithdrawGoal(updated);
              }
            }
          } catch {
            /* the error message above is enough */
          }
        }
      }
    } catch (err) {
      console.error('Error withdrawing:', err);
      // The request may or may not have reached the server. Keep the same request id: pressing
      // Confirm again is safe, the server will not post it twice.
      setWdError('Network error. Nothing was lost: press Confirm Withdrawal again to retry safely.');
      setWdStep('confirm');
    } finally {
      wdInFlight.current = false;
      setWdSubmitting(false);
    }
  };


  return (
    <>
            <Modal
        isOpen={!!withdrawGoal}
        onClose={closeWithdrawModal}
        title={withdrawGoal ? `Withdraw Money — ${withdrawGoal.name}` : 'Withdraw Money'}
      >
        {withdrawGoal && (() => {
          const target = Number(withdrawGoal.targetAmount) || 0;
          const after = wdAmountNum !== null && wdAmountNum <= withdrawSaved ? withdrawSaved - wdAmountNum : null;
          const remainingAfter = after !== null ? Math.max(0, target - after) : null;
          const progressAfter = after !== null && target > 0 ? Math.min(100, (after / target) * 100) : null;
          const rowStyle = { display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 6, gap: 12 };
          const summaryBox = {
            padding: '14px 16px',
            borderRadius: 14,
            background: 'var(--bg-main)',
            border: '1px solid var(--border-color)',
            marginBottom: 18
          };

          if (wdStep === 'confirm') {
            return (
              <div>
                <div style={summaryBox}>
                  <div style={rowStyle}>
                    <span style={{ color: 'var(--text-muted)' }}>Goal</span>
                    <strong>{withdrawGoal.name}</strong>
                  </div>
                  <div style={rowStyle}>
                    <span style={{ color: 'var(--text-muted)' }}>Withdrawal amount</span>
                    <strong style={{ color: 'var(--danger-color)' }}>− {formatINR(wdAmountNum)}</strong>
                  </div>
                  <div style={rowStyle}>
                    <span style={{ color: 'var(--text-muted)' }}>Date</span>
                    <strong>{formatDate(wdForm.date)}</strong>
                  </div>
                  {wdForm.reason.trim() && (
                    <div style={rowStyle}>
                      <span style={{ color: 'var(--text-muted)' }}>Reason</span>
                      <strong style={{ textAlign: 'right' }}>{wdForm.reason.trim()}</strong>
                    </div>
                  )}
                  <div style={{ ...rowStyle, paddingTop: 8, marginBottom: 0, borderTop: '1px dashed var(--border-color)' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Saved after withdrawal</span>
                    <strong>{formatINR(after ?? 0)}</strong>
                  </div>
                </div>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: '0 0 16px', lineHeight: 1.5 }}>
                  This will reduce the amount saved in this goal and add a “Savings Goal Withdrawal” entry to its
                  passbook. Please confirm.
                </p>
                {wdError && (
                  <div role="alert" style={{ color: 'var(--danger-color)', fontSize: '0.85rem', marginBottom: 14 }}>
                    {wdError}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 12 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => setWdStep('form')}
                    disabled={wdSubmitting}
                  >
                    Go back
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1.5, justifyContent: 'center', background: '#24372D' }}
                    onClick={handleConfirmWithdraw}
                    disabled={wdSubmitting}
                  >
                    {wdSubmitting ? 'Withdrawing...' : 'Confirm Withdrawal'}
                  </button>
                </div>
              </div>
            );
          }

          return (
            <form onSubmit={handleWithdrawReview} noValidate>
              <div style={summaryBox}>
                <div style={rowStyle}>
                  <span style={{ color: 'var(--text-muted)' }}>Savings goal</span>
                  <strong>{withdrawGoal.name}</strong>
                </div>
                <div style={{ ...rowStyle, marginBottom: after !== null ? 10 : 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Current saved</span>
                  <strong>{formatINR(withdrawSaved)}</strong>
                </div>
                {after !== null && wdAmountNum > 0 && (
                  <div style={{ paddingTop: 8, borderTop: '1px dashed var(--border-color)' }}>
                    <div style={rowStyle}>
                      <span style={{ color: 'var(--text-muted)' }}>Saved after withdrawal</span>
                      <strong>{formatINR(after)}</strong>
                    </div>
                    <div style={rowStyle}>
                      <span style={{ color: 'var(--text-muted)' }}>Remaining to target</span>
                      <strong>{formatINR(remainingAfter)}</strong>
                    </div>
                    <div style={{ ...rowStyle, marginBottom: 0 }}>
                      <span style={{ color: 'var(--text-muted)' }}>Progress</span>
                      <strong>{progressAfter !== null ? `${progressAfter.toFixed(1)}%` : '—'}</strong>
                    </div>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="wd-amount">
                  Withdrawal Amount (₹) <span style={{ color: 'var(--danger-color)' }}>*</span>
                </label>
                <input
                  id="wd-amount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  className="form-control"
                  placeholder="e.g. 2000"
                  value={wdForm.amount}
                  onChange={handleWdChange('amount')}
                  autoFocus
                  aria-invalid={!!wdError}
                />
                <div style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '4px 12px', fontSize: '0.8rem', fontWeight: 600 }}
                    onClick={() => {
                      wdRequestId.current = '';
                      setWdError('');
                      setWdForm((f) => ({ ...f, amount: String(withdrawSaved) }));
                    }}
                  >
                    Withdraw all ({formatINR(withdrawSaved)})
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="wd-date">
                  Withdrawal Date <span style={{ color: 'var(--danger-color)' }}>*</span>
                </label>
                <input
                  id="wd-date"
                  type="date"
                  className="form-control"
                  max={todayIST()}
                  value={wdForm.date}
                  onChange={handleWdChange('date')}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="wd-reason">Withdrawal Reason (optional)</label>
                <input
                  id="wd-reason"
                  type="text"
                  className="form-control"
                  placeholder="e.g. Emergency expense"
                  maxLength={120}
                  value={wdForm.reason}
                  onChange={handleWdChange('reason')}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="wd-notes">Notes (optional)</label>
                <textarea
                  id="wd-notes"
                  className="form-control"
                  rows={2}
                  maxLength={500}
                  placeholder="Anything else to remember about this withdrawal"
                  value={wdForm.notes}
                  onChange={handleWdChange('notes')}
                />
              </div>

              {wdError && (
                <div role="alert" style={{ color: 'var(--danger-color)', fontSize: '0.85rem', marginBottom: 14 }}>
                  {wdError}
                </div>
              )}

              <div style={{ display: 'flex', gap: 12 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={closeWithdrawModal}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1.5, justifyContent: 'center', background: '#24372D' }}
                >
                  Review Withdrawal
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

    </>
  );
}
