import { Link } from 'react-router-dom';
import { Home, Receipt, Plus, CalendarCheck, LayoutGrid } from '../Icons.jsx';

const MORE_ROUTES = [
  'calendar',
  'salary',
  'savings-goals',
  'history',
  'reports',
  'settings',
  'upi-transactions',
];

export default function MobileBottomNav({
  currentPath,
  quickAddOpen,
  moreOpen,
  onToggleQuickAdd,
  onToggleMore,
}) {
  const isHome = currentPath === 'dashboard';
  const isExpenses = currentPath === 'expenses';
  const isBills = currentPath === 'bills';
  const isMoreActive = moreOpen || MORE_ROUTES.includes(currentPath);

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      <Link
        to="/dashboard"
        className={`mobile-nav-item${isHome && !moreOpen ? ' active' : ''}`}
      >
        <Home size={19} />
        <span className="mobile-nav-label">Home</span>
      </Link>

      <Link
        to="/expenses"
        className={`mobile-nav-item${isExpenses && !moreOpen ? ' active' : ''}`}
      >
        <Receipt size={19} />
        <span className="mobile-nav-label">Expenses</span>
      </Link>

      <div className="mobile-nav-add-wrap">
        <button
          type="button"
          className={`mobile-nav-add-btn${quickAddOpen ? ' open' : ''}`}
          onClick={onToggleQuickAdd}
          aria-label="Quick add transaction"
          aria-expanded={quickAddOpen}
        >
          <Plus size={26} />
        </button>
      </div>

      <Link
        to="/bills"
        className={`mobile-nav-item${isBills && !moreOpen ? ' active' : ''}`}
      >
        <CalendarCheck size={19} />
        <span className="mobile-nav-label">Bills</span>
      </Link>

      <button
        type="button"
        className={`mobile-nav-item${isMoreActive ? ' active' : ''}`}
        onClick={onToggleMore}
        aria-label="More options"
        aria-expanded={moreOpen}
      >
        <LayoutGrid size={19} />
        <span className="mobile-nav-label">More</span>
      </button>
    </nav>
  );
}
