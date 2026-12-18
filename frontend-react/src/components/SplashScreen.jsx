import { useEffect, useState } from 'react';

export default function SplashScreen({ forceShow = false, onFinish }) {
  const [visible, setVisible] = useState(true);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFading(true), 1500);
    const finishTimer = setTimeout(() => {
      setVisible(false);
      if (onFinish) onFinish();
    }, 2000);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(finishTimer);
    };
  }, [onFinish]);

  if (!visible) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background: 'linear-gradient(180deg, #FAFCF7 0%, #DDF1DF 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        opacity: fading ? 0 : 1,
        transition: 'opacity 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
        pointerEvents: fading ? 'none' : 'auto',
        overflow: 'hidden',
      }}
    >
      {/* Botanical leaves bottom corners */}
      <svg
        aria-hidden="true"
        viewBox="0 0 200 200"
        style={{ position: 'absolute', bottom: -20, left: -30, width: 160, height: 160, opacity: 0.35 }}
      >
        <path d="M10 190 C 60 150, 120 120, 190 10" stroke="#26834F" strokeWidth="2" fill="none" />
        <path d="M10 190 C 40 160, 90 140, 150 60" stroke="#174C37" strokeWidth="1.5" fill="none" />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 200 200"
        style={{ position: 'absolute', bottom: -20, right: -30, width: 160, height: 160, opacity: 0.35, transform: 'scaleX(-1)' }}
      >
        <path d="M10 190 C 60 150, 120 120, 190 10" stroke="#26834F" strokeWidth="2" fill="none" />
        <path d="M10 190 C 40 160, 90 140, 150 60" stroke="#174C37" strokeWidth="1.5" fill="none" />
      </svg>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          animation: 'splashFadeIn 0.7s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        }}
      >
        <div
          style={{
            width: 104,
            height: 104,
            borderRadius: 26,
            overflow: 'hidden',
            background: '#FFFFFF',
            padding: 8,
            marginBottom: 18,
            boxShadow: '0 16px 40px rgba(23, 76, 55, 0.18)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <img
            src="/images/rupeerise-logo.png"
            alt="RupeeRise Logo"
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        </div>

        <h1
          style={{
            fontSize: 'clamp(2rem, 5vw, 2.6rem)',
            fontWeight: 800,
            letterSpacing: '-0.02em',
            color: '#174C37',
            margin: '0 0 6px 0',
          }}
        >
          Rupee<span style={{ color: '#26834F' }}>Rise</span>
        </h1>

        <p
          style={{
            fontSize: 'clamp(0.85rem, 2.5vw, 0.95rem)',
            color: '#26834F',
            letterSpacing: '0.04em',
            margin: '0 0 8px 0',
            fontWeight: 600,
          }}
        >
          Track • Plan • Grow
        </p>

        <p
          style={{
            fontSize: 'clamp(0.8rem, 2.2vw, 0.9rem)',
            color: '#778078',
            margin: '0 0 28px 0',
          }}
        >
          Your Smart Expense Tracker
        </p>

        <div
          style={{
            width: 180,
            height: 4,
            borderRadius: 999,
            background: 'rgba(23, 76, 55, 0.12)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              borderRadius: 999,
              background: 'linear-gradient(90deg, #174C37, #26834F)',
              animation: 'splashBar 1.4s cubic-bezier(0.16, 1, 0.3, 1) forwards',
            }}
          />
        </div>
      </div>

      <style>{`
        @keyframes splashFadeIn {
          from { opacity: 0; transform: scale(0.92) translateY(12px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes splashBar {
          0% { width: 0%; }
          60% { width: 75%; }
          100% { width: 100%; }
        }
      `}</style>
    </div>
  );
}