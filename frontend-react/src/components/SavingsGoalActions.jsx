import { Plus, BookOpen, ArrowDownCircle } from './Icons.jsx';

// The action row shown on EVERY savings-goal card: Add Contribution, Withdraw, Passbook.
// Because every goal card renders this one component, any goal (old or newly created)
// automatically gets the Withdraw option. Withdraw is disabled only when nothing is saved.
const btnStyle = {
  justifyContent: 'center',
  fontSize: '0.88rem',
  padding: '9px 14px',
  background: 'var(--bg-main)',
  fontWeight: 600
};

export default function SavingsGoalActions({ goal, onContribute, onWithdraw, onPassbook }) {
  const hasSavings = Number(goal.currentAmount) > 0;
  return (
    <div
      style={{
        paddingTop: 12,
        borderTop: '1px solid var(--border-color)',
        marginTop: 6,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8
      }}
    >
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onContribute(goal)}
        style={{ ...btnStyle, flex: 1, gap: 8 }}
      >
        <Plus size={16} />
        <span>Add Contribution</span>
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onWithdraw(goal)}
        disabled={!hasSavings}
        title={hasSavings ? 'Withdraw money from this goal' : 'Nothing saved to withdraw'}
        aria-label={`Withdraw money from ${goal.name}`}
        style={{ ...btnStyle, flex: 1, gap: 8 }}
      >
        <ArrowDownCircle size={16} />
        <span>Withdraw</span>
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onPassbook(goal)}
        title="Open Animated Passbook"
        style={{ ...btnStyle, gap: 6 }}
      >
        <BookOpen size={16} />
        <span>Passbook</span>
      </button>
    </div>
  );
}
