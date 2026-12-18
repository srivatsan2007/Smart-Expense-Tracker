import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../css/style.css';
import '../css/auth.css';
import { registerUser } from '../hooks/useAuth.js';
import { recordTermsAcceptance } from '../utils/terms.js';
import firebase from 'firebase/compat/app';
import {
  ArrowLeft,
  Mail,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  ArrowRight,
  Shield,
} from '../components/Icons.jsx';

export default function CreateAccount() {
  const navigate = useNavigate();
  const [personal, setPersonal] = useState(null);
  const [form, setForm] = useState({ email: '', password: '', confirmPassword: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Create Account - RupeeRise';
    try {
      const saved = JSON.parse(sessionStorage.getItem('rr_reg_personal') || 'null');
      setPersonal(saved);
      if (!saved) navigate('/register');
    } catch {
      navigate('/register');
    }
  }, [navigate]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (form.password.length < 8 || !/[A-Z]/.test(form.password) || !/[a-z]/.test(form.password) || !/[0-9]/.test(form.password)) {
      setError('Password must be at least 8 characters and include uppercase, lowercase, and a number.');
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!acceptedTerms) {
      setError('Please accept the Terms & Conditions to continue.');
      return;
    }
    setLoading(true);
    try {
      const profile = await registerUser(
        personal?.name?.trim() || form.email.split('@')[0],
        form.email.trim(),
        personal?.mobileNumber?.trim() || '',
        form.password
      );
      // send verification email
      try {
        const user = firebase.auth().currentUser;
        if (user) await user.sendEmailVerification();
      } catch { /* ignore */ }
      sessionStorage.setItem('rr_reg_email', form.email.trim());
      recordTermsAcceptance();
      navigate('/register/verify');
    } catch (err) {
      setError(err.message || 'Registration failed, please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
          <button
            type="button"
            onClick={() => navigate('/register')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--primary-color)', display: 'flex' }}
          >
            <ArrowLeft size={20} />
          </button>
          <img src="/images/rupeerise-logo.png" alt="RupeeRise" style={{ width: 34, height: 34, objectFit: 'contain' }} />
        </div>

        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>🔒</div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--color-forest)', margin: 0 }}>
            Create Your Account
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: 4 }}>Secure your account with email.</p>
        </div>

        {error && (
          <div className="error-msg">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={submit}>
          <div className="form-group">
            <label className="form-label">Email Address</label>
            <div style={{ position: 'relative' }}>
              <input
                type="email"
                className="form-control"
                placeholder="rahul@example.com"
                required
                value={form.email}
                onChange={set('email')}
                autoFocus
                style={{ paddingLeft: 40 }}
              />
              <Mail size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                className="form-control"
                placeholder="Choose a strong password"
                required
                value={form.password}
                onChange={set('password')}
                style={{ paddingLeft: 40, paddingRight: 40 }}
              />
              <Lock size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                tabIndex="-1"
                style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Confirm Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showConfirm ? 'text' : 'password'}
                className="form-control"
                placeholder="Re-enter password"
                required
                value={form.confirmPassword}
                onChange={set('confirmPassword')}
                style={{ paddingLeft: 40, paddingRight: 40 }}
              />
              <Lock size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <button
                type="button"
                onClick={() => setShowConfirm(!showConfirm)}
                tabIndex="-1"
                style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
              >
                {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <label className="terms-check" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
            />
            <span>
              By continuing, you agree to our{' '}
              <Link to="/terms" style={{ color: 'var(--primary-color)', fontWeight: 600 }}>Terms & Conditions</Link>
            </span>
          </label>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading || !acceptedTerms}
            style={{ justifyContent: 'center', gap: 8, marginTop: 14 }}
          >
            {loading ? (
              <>
                <div className="loading-spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
                <span>Creating Account...</span>
              </>
            ) : (
              <>
                <span>Create Account</span>
                <ArrowRight size={18} />
              </>
            )}
          </button>
        </form>

        <div className="auth-links">
          <p>
            Already have an account? <Link to="/login">Sign In</Link>
          </p>
        </div>
      </div>
    </div>
  );
}