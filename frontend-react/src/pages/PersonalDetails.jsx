import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../css/style.css';
import '../css/auth.css';
import {
  ArrowLeft,
  User,
  Phone,
  Calendar,
  ArrowRight,
  AlertCircle,
} from '../components/Icons.jsx';

export default function PersonalDetails() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', mobileNumber: '', age: '' });
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Personal Details - RupeeRise';
    // restore preserved details
    try {
      const saved = JSON.parse(sessionStorage.getItem('rr_reg_personal') || 'null');
      if (saved) setForm((f) => ({ ...f, ...saved }));
    } catch { /* ignore */ }
  }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!/^\+?[0-9]{10,13}$/.test(form.mobileNumber.trim())) {
      setError('Please enter a valid mobile number.');
      return;
    }
    const age = Number(form.age);
    if (!age || age < 1 || age > 120) {
      setError('Please enter a valid age.');
      return;
    }
    sessionStorage.setItem('rr_reg_personal', JSON.stringify(form));
    navigate('/register/account');
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
          <button
            type="button"
            onClick={() => navigate('/login')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--primary-color)', display: 'flex' }}
          >
            <ArrowLeft size={20} />
          </button>
          <img src="/images/rupeerise-logo.png" alt="RupeeRise" style={{ width: 34, height: 34, objectFit: 'contain' }} />
        </div>

        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>💼</div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--color-forest)', margin: 0 }}>
            Let's Get Started!
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: 4 }}>Tell us about yourself.</p>
        </div>

        {error && (
          <div className="error-msg">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={submit}>
          <div className="form-group">
            <label className="form-label">Full Name</label>
            <div style={{ position: 'relative' }}>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Rahul Sharma"
                required
                value={form.name}
                onChange={set('name')}
                autoFocus
                style={{ paddingLeft: 40 }}
              />
              <User size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Mobile Number</label>
            <div style={{ position: 'relative' }}>
              <input
                type="tel"
                className="form-control"
                placeholder="+91 9876543210"
                required
                value={form.mobileNumber}
                onChange={set('mobileNumber')}
                style={{ paddingLeft: 40 }}
              />
              <Phone size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Age</label>
            <div style={{ position: 'relative' }}>
              <input
                type="number"
                className="form-control"
                placeholder="25"
                required
                min="1"
                max="120"
                value={form.age}
                onChange={set('age')}
                style={{ paddingLeft: 40 }}
              />
              <Calendar size={18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            </div>
          </div>

          <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', gap: 8 }}>
            <span>Continue</span>
            <ArrowRight size={18} />
          </button>
        </form>

        <p style={{ textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 16 }}>
          By continuing, you agree to our{' '}
          <Link to="/terms" style={{ color: 'var(--primary-color)', fontWeight: 600 }}>Terms & Conditions</Link>
        </p>

        <div className="auth-links">
          <p>
            Already have an account? <Link to="/login">Sign In</Link>
          </p>
        </div>
      </div>
    </div>
  );
}