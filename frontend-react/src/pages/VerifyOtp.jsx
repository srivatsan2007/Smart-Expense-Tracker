import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../css/style.css';
import '../css/auth.css';
import firebase from 'firebase/compat/app';
import {
  ArrowLeft,
  Mail,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
} from '../components/Icons.jsx';

export default function VerifyOtp() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [seconds, setSeconds] = useState(45);

  useEffect(() => {
    document.title = 'Verify Email - RupeeRise';
    const saved = sessionStorage.getItem('rr_reg_email') || '';
    setEmail(saved);
  }, []);

  useEffect(() => {
    if (seconds <= 0) return;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);

  const checkVerification = async () => {
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const user = firebase.auth().currentUser;
      if (!user) {
        setError('No active session. Please sign in again.');
        return;
      }
      await user.reload();
      if (user.emailVerified) {
        navigate('/register/success');
      } else {
        setError('Email not verified yet. Open the verification link in your email, then try again.');
      }
    } catch (err) {
      setError(err.message || 'Could not check verification status.');
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError('');
    setInfo('');
    setResendLoading(true);
    try {
      const user = firebase.auth().currentUser;
      if (!user) {
        setError('No active session. Please sign in again.');
        return;
      }
      await user.sendEmailVerification();
      setInfo('Verification email sent. Check your inbox (and spam folder).');
      setSeconds(45);
    } catch (err) {
      setError(err.message || 'Could not resend verification email.');
    } finally {
      setResendLoading(false);
    }
  };

  const pad = (n) => String(n).padStart(2, '0');
  const mm = Math.floor(seconds / 60);
  const ss = seconds % 60;

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
          <button
            type="button"
            onClick={() => navigate('/register/account')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--primary-color)', display: 'flex' }}
          >
            <ArrowLeft size={20} />
          </button>
          <img src="/images/rupeerise-logo.png" alt="RupeeRise" style={{ width: 34, height: 34, objectFit: 'contain' }} />
        </div>

        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>✉️</div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--color-forest)', margin: 0 }}>
            Verify Your Email
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: 4 }}>
            We sent a verification link to your email address.
          </p>
          {email && (
            <p style={{ color: 'var(--primary-color)', fontSize: '0.82rem', marginTop: 6, fontWeight: 600 }}>
              {email}
            </p>
          )}
        </div>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            background: 'rgba(23, 76, 55, 0.06)',
            border: '1px solid rgba(23, 76, 55, 0.18)',
            fontSize: '0.85rem',
            color: 'var(--text-secondary)',
            marginBottom: 16,
            textAlign: 'left',
          }}
        >
          Open the email and click the verification link. Then come back here and tap "I have verified".
        </div>

        {error && (
          <div className="error-msg">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(22, 163, 106, 0.12)', color: '#166534', fontSize: '0.84rem', marginBottom: 10 }}>
            {info}
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary"
          onClick={checkVerification}
          disabled={loading}
          style={{ justifyContent: 'center', gap: 8, width: '100%' }}
        >
          {loading ? (
            <>
              <div className="loading-spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Checking...</span>
            </>
          ) : (
            <>
              <CheckCircle2 size={18} />
              <span>I have verified</span>
            </>
          )}
        </button>

        <div style={{ textAlign: 'center', marginTop: 16, fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          {seconds > 0 ? (
            <span>Resend email ({pad(mm)}:{pad(ss)})</span>
          ) : (
            <button
              type="button"
              onClick={resend}
              disabled={resendLoading}
              style={{ background: 'none', border: 'none', color: 'var(--primary-color)', fontWeight: 600, cursor: 'pointer' }}
            >
              {resendLoading ? 'Sending...' : 'Resend email'}
            </button>
          )}
        </div>

        <p style={{ textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 16 }}>
          Terms & Conditions available on{' '}
          <Link to="/terms" style={{ color: 'var(--primary-color)', fontWeight: 600 }}>this page</Link>.
        </p>
      </div>
    </div>
  );
}