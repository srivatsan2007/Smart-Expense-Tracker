import { Link } from 'react-router-dom';
import {
  Calendar,
  Wallet,
  Target,
  Archive,
  FileText,
  Smartphone,
  Settings,
  User,
  Sun,
  Moon,
  LogOut,
  ChevronRight,
  X,
} from '../Icons.jsx';

export default function MobileMoreSheet({
  isOpen,
  onClose,
  currentPath,
  dark,
  onToggleTheme,
  onLogout,
  user,
}) {
  if (!isOpen) return null;

  const financialItems = [
    { path: 'calendar', label: 'Calendar', icon: Calendar },
    { path: 'salary', label: 'Salary', icon: Wallet },
    { path: 'savings-goals', label: 'Savings Goals', icon: Target },
    { path: 'history', label: 'Monthly History', icon: Archive },
    { path: 'reports', label: 'Reports', icon: FileText },
    { path: 'statement-import', label: 'Statement Import', icon: FileText },
    { path: 'upi-transactions', label: 'UPI Transactions', icon: Smartphone },
  ];

  return (
    <>
      <div className="mobile-sheet-backdrop" onClick={onClose} />
      <div className="mobile-sheet" role="dialog" aria-label="More options">
        <div className="mobile-sheet-handle" />
        <div className="mobile-sheet-header">
          <div>
            <h3 className="mobile-sheet-title">More Options</h3>
            <p className="mobile-sheet-subtitle">
              {user?.name ? `${user.name} • RupeeRise` : 'Explore all RupeeRise tools'}
            </p>
          </div>
          <button type="button" className="mobile-sheet-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* FINANCIAL MANAGEMENT */}
        <div className="mobile-more-section">
          <div className="mobile-more-section-label">Financial Management</div>
          <div className="mobile-more-group">
            {financialItems.map(({ path, label, icon: IconComp }) => (
              <Link
                key={path}
                to={`/${path}`}
                onClick={onClose}
                className={`mobile-more-row${currentPath === path ? ' active' : ''}`}
              >
                <span className="mobile-more-row-left">
                  <span className="mobile-more-icon">
                    <IconComp size={17} />
                  </span>
                  <span>{label}</span>
                </span>
                <ChevronRight size={16} color="var(--text-muted)" />
              </Link>
            ))}
          </div>
        </div>

        {/* APPLICATION */}
        <div className="mobile-more-section">
          <div className="mobile-more-section-label">Application</div>
          <div className="mobile-more-group">
            <Link
              to="/settings"
              onClick={onClose}
              className={`mobile-more-row${currentPath === 'settings' ? ' active' : ''}`}
            >
              <span className="mobile-more-row-left">
                <span className="mobile-more-icon">
                  <Settings size={17} />
                </span>
                <span>Settings</span>
              </span>
              <ChevronRight size={16} color="var(--text-muted)" />
            </Link>

            <Link
              to="/settings#profile"
              onClick={onClose}
              className="mobile-more-row"
            >
              <span className="mobile-more-row-left">
                <span className="mobile-more-icon">
                  <User size={17} />
                </span>
                <span>Profile</span>
              </span>
              <ChevronRight size={16} color="var(--text-muted)" />
            </Link>

            <button
              type="button"
              className="mobile-more-row"
              onClick={onToggleTheme}
            >
              <span className="mobile-more-row-left">
                <span className="mobile-more-icon">
                  {dark ? <Sun size={17} /> : <Moon size={17} />}
                </span>
                <span>{dark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}</span>
              </span>
              <span
                className="badge badge-primary"
                style={{ fontSize: '0.72rem' }}
              >
                {dark ? 'Dark' : 'Light'}
              </span>
            </button>
          </div>
        </div>

        {/* ACCOUNT */}
        <div className="mobile-more-section" style={{ marginBottom: 4 }}>
          <div className="mobile-more-section-label">Account</div>
          <div className="mobile-more-group">
            <button
              type="button"
              className="mobile-more-row danger"
              onClick={() => {
                onClose();
                onLogout();
              }}
            >
              <span className="mobile-more-row-left">
                <span className="mobile-more-icon">
                  <LogOut size={17} />
                </span>
                <span>Logout</span>
              </span>
              <ChevronRight size={16} color="var(--danger-color)" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
