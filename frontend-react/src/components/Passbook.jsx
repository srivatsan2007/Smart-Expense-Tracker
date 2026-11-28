import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getFreshAuthHeaders } from '../hooks/useAuth.js';
import { downloadPassbookPdf } from '../utils/passbookPdf.js';
import '../css/passbook.css';

// Animated savings-goal passbook. Opens for any goal: <Passbook goal={goal} onClose={...} />
// Data comes from GET /api/savings/:id/passbook (goal details + every contribution entry).

const LOGO_URL = '/images/rupeerise-logo.png';
const ROWS_PER_PAGE = 12; // entries per transaction page
const ROW_DELAY = 0.42; // seconds between printed lines
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const toDate = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const fmtDate = (v) => {
  const d = toDate(v);
  return d ? `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : '-';
};
const money = (n) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupees = (n) => `₹${money(n)}`;

function getUserName() {
  try {
    return JSON.parse(localStorage.getItem('user') || 'null')?.name || '-';
  } catch {
    return '-';
  }
}

export default function Passbook({ goal, onClose }) {
  const [detail, setDetail] = useState(null); // goal as returned by the server
  const [entries, setEntries] = useState([]);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [errorMsg, setErrorMsg] = useState('');
  const [page, setPage] = useState(0); // 0 = account details, 1.. = transactions
  const [printKey, setPrintKey] = useState(0); // bump to reprint the current page
  const [soundOn, setSoundOn] = useState(false);
  const [pdfState, setPdfState] = useState('idle'); // idle | busy | error
  const audioRef = useRef(null);
  const closeRef = useRef(null);
  const touchRef = useRef(null);
  const aliveRef = useRef(true);

  const userName = useMemo(getUserName, []);
  const reducedMotion =
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  /* ---------- load data ---------- */
  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const headers = await getFreshAuthHeaders();
      const res = await fetch(`/api/savings/${goal._id}/passbook`, { headers });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Could not load the passbook.');
      }
      const data = await res.json();
      if (!aliveRef.current) return;
      setDetail(data.goal || null);
      setEntries((data.entries || []).map((e) => ({ ...e, date: toDate(e.date) })));
      setStatus('ready');
    } catch (err) {
      console.error('Passbook load failed:', err);
      if (!aliveRef.current) return;
      setErrorMsg(err.message || 'Could not load the passbook.');
      setStatus('error');
    }
  }, [goal._id]);

  useEffect(() => {
    aliveRef.current = true;
    load();
    return () => {
      aliveRef.current = false;
    };
  }, [load]);

  // keep the page behind from scrolling while the passbook is open
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  /* ---------- derived values ---------- */
  const g = detail || goal;
  const txPages = Math.max(1, Math.ceil(entries.length / ROWS_PER_PAGE));
  const totalPages = 1 + txPages;
  const last = entries[entries.length - 1];
  const balance = last ? Number(last.balanceAfter) : Number(g.currentAmount) || 0;
  const target = Number(g.targetAmount) || 0;
  const opened = toDate(g.createdAt) || entries[0]?.date || null;
  const accountNo = `RR${(opened || new Date()).getFullYear()}${String(goal._id).slice(-6).toUpperCase()}`;
  const progress = target > 0 ? Math.min(100, (balance / target) * 100) : 0;

  const detailRows = [
    ['Account holder', userName],
    ['Account number', accountNo],
    ['Opened on', fmtDate(opened)],
    ['Goal', g.name || '-'],
    ['Purpose', g.description || 'Not specified'],
    ['Target amount', rupees(target)],
    ['Target date', g.targetDate ? fmtDate(g.targetDate) : 'Not set'],
    ['Monthly contribution', Number(g.monthlyContribution) > 0 ? rupees(g.monthlyContribution) : 'Not set'],
    ['Balance', `${rupees(balance)} (${progress.toFixed(1)}%)`],
  ];

  const txRows = useMemo(() => {
    if (page < 1) return [];
    const start = (page - 1) * ROWS_PER_PAGE;
    return entries.slice(start, start + ROWS_PER_PAGE);
  }, [entries, page]);

  const broughtForward = page > 1 ? entries[(page - 1) * ROWS_PER_PAGE - 1]?.balanceAfter : null;
  const offset = 1 + (broughtForward != null ? 1 : 0); // header (+ brought forward) lines
  const lineCount = page === 0 ? detailRows.length : offset + txRows.length;
  const isLastPage = page === totalPages - 1;
  const showStamp = page > 0 && isLastPage && entries.length > 0;

  /* ---------- navigation ---------- */
  const go = useCallback(
    (delta) => setPage((p) => Math.min(totalPages - 1, Math.max(0, p + delta))),
    [totalPages]
  );

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  /* ---------- download as PDF ---------- */
  const onPdf = async () => {
    setPdfState('busy');
    try {
      await downloadPassbookPdf({
        goal: {
          name: g.name,
          purpose: g.description,
          targetAmount: target,
          targetDate: toDate(g.targetDate),
          monthlyContribution: Number(g.monthlyContribution) || 0,
          savedAmount: balance,
        },
        userName,
        entries: entries.map((e) => ({
          date: e.date,
          note: e.note,
          amount: e.amount,
          balanceAfter: e.balanceAfter,
        })),
        opened,
        accountNo,
        logoUrl: LOGO_URL,
      });
      setPdfState('idle');
    } catch (err) {
      console.error('PDF failed:', err);
      setPdfState('error');
    }
  };

  /* ---------- swipe to turn pages on touch screens ---------- */
  const onTouchStart = (e) => {
    touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e) => {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const table = e.target.closest?.('.pb-tw');
    if (table && table.scrollWidth > table.clientWidth) return; // let the table scroll
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  };

  /* ---------- printer sound (optional) ---------- */
  const tick = useCallback(() => {
    const ctx = audioRef.current;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = 1500;
    gain.gain.setValueAtTime(0.025, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.04);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.05);
  }, []);

  const toggleSound = () => {
    if (!audioRef.current) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioRef.current = new AC();
    }
    setSoundOn((s) => !s);
  };

  useEffect(() => {
    if (!soundOn || status !== 'ready' || reducedMotion) return undefined;
    const timers = Array.from({ length: lineCount }, (_, i) =>
      setTimeout(tick, i * ROW_DELAY * 1000 + 120)
    );
    return () => timers.forEach(clearTimeout);
  }, [soundOn, status, page, printKey, lineCount, tick, reducedMotion]);

  useEffect(
    () => () => {
      audioRef.current?.close?.().catch(() => {});
    },
    []
  );

  /* ---------- render ---------- */
  const line = (i) => ({ '--i': i });

  return (
    <div className="pb-overlay" onClick={onClose}>
      <div
        className="pb-shell"
        role="dialog"
        aria-modal="true"
        aria-label={`Passbook for ${g.name || 'savings goal'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pb-bar">
          <div className="pb-bar-title">{g.name} passbook</div>
          <div className="pb-bar-actions">
            <button
              type="button"
              className="pb-btn"
              onClick={onPdf}
              disabled={status !== 'ready' || pdfState === 'busy'}
            >
              {pdfState === 'busy' ? 'Preparing PDF…' : 'Download PDF'}
            </button>
            <button type="button" className="pb-btn" onClick={toggleSound} aria-pressed={soundOn}>
              Sound {soundOn ? 'on' : 'off'}
            </button>
            <button
              type="button"
              className="pb-btn"
              onClick={() => setPrintKey((k) => k + 1)}
              disabled={status !== 'ready'}
            >
              Reprint page
            </button>
            <button type="button" className="pb-btn pb-btn-close" onClick={onClose} ref={closeRef}>
              Close
            </button>
          </div>
        </div>

        {pdfState === 'error' && (
          <p className="pb-toast" role="alert">
            Couldn’t create the PDF. Please try again.
          </p>
        )}

        <div className="pb-book" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          {/* key = page, so every page change replays the page-turn */}
          <div className="pb-page" key={page}>
            <div className="pb-letterhead">
              <span className="pb-brand">
                <img src={LOGO_URL} alt="RupeeRise logo" width="42" height="42" />
                <span className="pb-bank">RupeeRise</span>
              </span>
              <span className="pb-sub">Savings goal passbook</span>
            </div>

            {status === 'loading' && <p className="pb-state">Opening your passbook…</p>}
            {status === 'error' && (
              <div className="pb-state">
                <p className="pb-state-text">{errorMsg}</p>
                <button type="button" className="pb-retry" onClick={load}>
                  Try again
                </button>
              </div>
            )}

            {status === 'ready' && (
              // key = printKey, so "Reprint page" replays the printing
              <div className="pb-sheet" key={printKey} style={{ '--n': lineCount }}>
                {page === 0 ? (
                  <div className="pb-details">
                    {detailRows.map(([label, value], i) => (
                      <div className="pb-line pb-detail" style={line(i)} key={label}>
                        <span className="pb-label">{label}</span>
                        <span className="pb-value">{value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="pb-table pb-tw" role="table" aria-label="Contributions">
                    <div className="pb-line pb-row pb-row-head" style={line(0)} role="row">
                      <span role="columnheader">Date</span>
                      <span role="columnheader">Particulars</span>
                      <span role="columnheader" className="pb-num">Amount (₹)</span>
                      <span role="columnheader" className="pb-num">Balance (₹)</span>
                    </div>

                    {broughtForward != null && (
                      <div className="pb-line pb-row" style={line(1)} role="row">
                        <span />
                        <span>Brought forward</span>
                        <span />
                        <span className="pb-num">{money(broughtForward)}</span>
                      </div>
                    )}

                    {txRows.map((e, i) => (
                      <div className="pb-line pb-row" style={line(i + offset)} role="row" key={e.id}>
                        <span>{fmtDate(e.date)}</span>
                        <span className="pb-particulars" title={e.note}>{e.note}</span>
                        <span className="pb-num">{money(e.amount)}</span>
                        <span className="pb-num">{money(e.balanceAfter)}</span>
                      </div>
                    ))}

                    {entries.length === 0 && (
                      <p className="pb-empty">
                        No entries yet. Use “Add Contribution” on the goal card and your first
                        deposit will be printed here.
                      </p>
                    )}
                  </div>
                )}

                {showStamp && (
                  <div
                    className="pb-stamp"
                    style={{ '--stamp-delay': `${lineCount * ROW_DELAY + 0.2}s` }}
                    aria-hidden="true"
                  >
                    <span>RupeeRise</span>
                    <strong>{fmtDate(last.date)}</strong>
                    <span>Entry posted</span>
                  </div>
                )}
              </div>
            )}

            <div className="pb-folio">
              Page {page + 1} of {totalPages}
            </div>
          </div>
        </div>

        <div className="pb-nav">
          <button type="button" className="pb-btn" onClick={() => go(-1)} disabled={page === 0}>
            Previous page
          </button>
          {!isLastPage && entries.length > 0 && (
            <button type="button" className="pb-btn" onClick={() => setPage(totalPages - 1)}>
              Latest entries
            </button>
          )}
          <button
            type="button"
            className="pb-btn pb-btn-primary"
            onClick={() => go(1)}
            disabled={isLastPage}
          >
            Next page
          </button>
        </div>
        <p className="pb-hint">Swipe left or right to turn pages</p>
      </div>
    </div>
  );
}
