import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import '../css/style.css';
import '../css/auth.css';
import { CheckCircle2, ArrowRight } from '../components/Icons.jsx';

export default function EmailVerified() {
  const navigate = useNavigate();

  useEffect(() => {
    document.title = 'Email Verified - RupeeRise';
  }, []);

  return (
    <div className="auth-container">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <div
          style={{
            width: 96,
            height: 96,
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #174C37 0%, #26834F 100%)',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 18px auto',
            boxShadow: '0 12px 32px rgba(23, 76, 55, 0.25)',
          }}
        >
          <CheckCircle2 size={48} color="#ffffff" />
        </div>

        <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--color-forest)', margin: '0 0 6px 0' }}>
          Email Verified!
        </h2>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginBottom: 24 }}>
          Your account has been successfully verified.
        </p>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => navigate('/dashboard')}
          style={{ justifyContent: 'center', gap: 8, width: '100%' }}
        >
          <span>Go to Dashboard</span>
          <ArrowRight size={18} />
        </button>
      </div>
    </div>
  );
}