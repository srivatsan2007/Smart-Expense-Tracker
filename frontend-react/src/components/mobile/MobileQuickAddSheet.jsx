import { useNavigate } from 'react-router-dom';
import { Receipt, TrendingUp, CalendarCheck, Wallet, X } from '../Icons.jsx';

export default function MobileQuickAddSheet({ isOpen, onClose, currentPath }) {
  const navigate = useNavigate();

  if (!isOpen) return null;

  const triggerAction = (actionType, targetRoute, inlineRoutes) => {
    onClose();
    if (inlineRoutes.includes(currentPath)) {
      window.dispatchEvent(new CustomEvent('rupeerise:quick-action', { detail: { action: actionType } }));
    } else {
      navigate(`${targetRoute}?open=${actionType}`);
    }
  };

  const actions = [
    {
      id: 'add-expense',
      label: 'Add Expense',
      desc: 'Log daily or monthly spend',
      icon: Receipt,
      color: '#C24141',
      bg: 'rgba(194, 65, 65, 0.12)',
      onClick: () => triggerAction('add-expense', '/expenses', ['dashboard', 'expenses']),
    },
    {
      id: 'add-income',
      label: 'Add Income',
      desc: 'Record incoming earnings',
      icon: TrendingUp,
      color: '#3D8B50',
      bg: 'rgba(61, 139, 80, 0.12)',
      onClick: () => triggerAction('add-income', '/salary', ['dashboard', 'salary']),
    },
    {
      id: 'add-bill',
      label: 'Add Bill',
      desc: 'Schedule due-date reminder',
      icon: CalendarCheck,
      color: '#B7791F',
      bg: 'rgba(183, 121, 31, 0.12)',
      onClick: () => triggerAction('add-bill', '/bills', ['dashboard', 'bills']),
    },
    {
      id: 'add-salary',
      label: 'Record Salary',
      desc: 'Add monthly paycheck entry',
      icon: Wallet,
      color: '#355E3B',
      bg: 'rgba(53, 94, 59, 0.12)',
      onClick: () => triggerAction('add-salary', '/salary', ['dashboard', 'salary']),
    },
  ];

  return (
    <>
      <div className="mobile-sheet-backdrop" onClick={onClose} />
      <div className="mobile-sheet" role="dialog" aria-label="Quick add menu">
        <div className="mobile-sheet-handle" />
        <div className="mobile-sheet-header">
          <div>
            <h3 className="mobile-sheet-title">Quick Add</h3>
            <p className="mobile-sheet-subtitle">Choose what you want to record</p>
          </div>
          <button type="button" className="mobile-sheet-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mobile-quick-add-grid">
          {actions.map((item) => {
            const IconComp = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="mobile-quick-add-btn"
                onClick={item.onClick}
              >
                <div
                  className="mobile-quick-add-icon"
                  style={{ background: item.bg, color: item.color }}
                >
                  <IconComp size={20} />
                </div>
                <div>
                  <div className="mobile-quick-add-label">{item.label}</div>
                  <div className="mobile-quick-add-desc">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
