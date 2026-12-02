import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import StatCard from '../StatCard.jsx';
import ChartCanvas from '../ChartCanvas.jsx';
import EmptyState from '../EmptyState.jsx';
import { WIDGET_BY_ID, SIZE_LABELS } from '../../utils/personalizationConfig.js';
import { formatINR, formatDate, CATEGORY_COLORS } from '../../utils/formatters.js';
import {
  Wallet,
  IndianRupee,
  Receipt,
  PiggyBank,
  TrendingUp,
  Plus,
  CalendarCheck,
  FileText,
  ArrowRight,
  Sparkles,
  Target,
  Smartphone,
  Archive,
  GripVertical,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
} from '../Icons.jsx';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function DashboardWidgetRenderer({
  widgetPref,
  editMode,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  isDragging,
  isDragOver,
  onChangeSize,
  onHideWidget,
  data,
}) {
  const spec = WIDGET_BY_ID[widgetPref.id];
  if (!spec) return null;

  const {
    loading,
    totalSal,
    totalExp,
    balance,
    thisMonthBalance,
    thisMonthIncome,
    thisMonthSpent,
    savingsRate,
    salariesCount,
    expenses,
    salaries,
    monthlyBudgetLimit,
    budgetUsagePercent,
    currMonthNum,
    currYear,
    timeRange,
    setTimeRange,
    monthlyChartConfig,
    categoryChartConfig,
    billStats,
    recentTransactions,
    savingsGoals,
    archiveSummaries,
    upiSummary,
    categoryBreakdown,
    onOpenExpenseModal,
    onOpenBillModal,
    onOpenSalaryModal,
  } = data;

  // Cash Flow grouped chart (Income vs Expenses across archive + current live month)
  const cashFlowConfig = useMemo(() => {
    const byMonth = {};
    [...(archiveSummaries || [])]
      .sort((a, b) => (a.key < b.key ? -1 : 1))
      .slice(-5)
      .forEach((a) => {
        const label = new Date(a.year, a.monthIndex, 1).toLocaleString('en-IN', { month: 'short', year: '2-digit' });
        byMonth[label] = {
          income: Number(a.salaryTotal || 0),
          expense: Number(a.expenseTotal || 0),
        };
      });

    const currLabel = new Date(currYear, currMonthNum, 1).toLocaleString('en-IN', { month: 'short', year: '2-digit' });
    byMonth[currLabel] = {
      income: Number(totalSal || 0),
      expense: Number(totalExp || 0),
    };

    const labels = Object.keys(byMonth);
    return {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Income',
            data: labels.map((l) => byMonth[l].income),
            backgroundColor: 'rgba(61, 139, 80, 0.85)',
            borderRadius: 6,
          },
          {
            label: 'Expenses',
            data: labels.map((l) => byMonth[l].expense),
            backgroundColor: 'rgba(194, 65, 65, 0.8)',
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: 'var(--text-secondary)', boxWidth: 12 } },
          tooltip: {
            callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${formatINR(ctx.raw)}` },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: 'var(--text-secondary)' } },
          y: {
            grid: { color: 'rgba(224, 232, 220, 0.5)' },
            ticks: { color: 'var(--text-secondary)', callback: (v) => `₹${v}` },
          },
        },
      },
    };
  }, [archiveSummaries, totalSal, totalExp, currMonthNum, currYear]);

  // Real data-driven Smart Insights
  const smartInsights = useMemo(() => {
    const items = [];
    if (categoryBreakdown && categoryBreakdown.length > 0) {
      const top = categoryBreakdown[0];
      items.push({
        tone: 'info',
        text: `Top spending category is ${top.category} (${top.percent}% of expenses, ${formatINR(top.amount)}).`,
      });
    }
    if (billStats?.alerts?.length > 0) {
      items.push({
        tone: 'warning',
        text: billStats.alerts[0].text,
      });
    }
    if (monthlyBudgetLimit > 0) {
      if (budgetUsagePercent >= 100) {
        items.push({
          tone: 'danger',
          text: `Monthly budget exceeded (${budgetUsagePercent.toFixed(0)}% of ${formatINR(monthlyBudgetLimit)}).`,
        });
      } else if (budgetUsagePercent >= 80) {
        items.push({
          tone: 'warning',
          text: `Approaching monthly cap: ${budgetUsagePercent.toFixed(0)}% used (${formatINR(Math.max(0, monthlyBudgetLimit - thisMonthSpent))} left).`,
        });
      } else {
        items.push({
          tone: 'success',
          text: `Budget on track: ${formatINR(Math.max(0, monthlyBudgetLimit - thisMonthSpent))} remaining this month.`,
        });
      }
    }
    if (savingsRate !== null) {
      items.push({
        tone: Number(savingsRate) >= 20 ? 'success' : 'info',
        text: `Current savings rate is ${savingsRate}%${Number(savingsRate) >= 20 ? ' (above 20% benchmark).' : '.'}`,
      });
    }
    if (items.length === 0) {
      items.push({
        tone: 'info',
        text: 'Add expenses, salary, or a monthly budget to unlock personalized financial insights.',
      });
    }
    return items.slice(0, 4);
  }, [categoryBreakdown, billStats, monthlyBudgetLimit, budgetUsagePercent, thisMonthSpent, savingsRate]);

  const renderContent = () => {
    switch (widgetPref.id) {
      case 'total-balance':
        return (
          <StatCard
            title="Total Balance"
            value={formatINR(balance)}
            icon={Wallet}
            iconColor={balance >= 0 ? 'var(--primary-color)' : 'var(--danger-color)'}
            iconBg={balance >= 0 ? 'var(--primary-light)' : 'var(--danger-light)'}
            badgeText={balance >= 0 ? 'Surplus' : 'Deficit'}
            badgeType={balance >= 0 ? 'primary' : 'danger'}
          />
        );

      case 'monthly-income':
        return (
          <StatCard
            title="Income This Month"
            value={formatINR(totalSal)}
            icon={IndianRupee}
            iconColor="var(--success-color)"
            iconBg="var(--success-light)"
            badgeText={salariesCount > 0 ? `${salariesCount} Records` : 'No salary added'}
            badgeType={salariesCount > 0 ? 'success' : 'neutral'}
          />
        );

      case 'monthly-expenses':
        return (
          <StatCard
            title="Expenses This Month"
            value={formatINR(totalExp)}
            icon={Receipt}
            iconColor="var(--danger-color)"
            iconBg="var(--danger-light)"
            badgeText={`${expenses.length} Transactions`}
            badgeType="neutral"
          />
        );

      case 'remaining-balance':
        return (
          <StatCard
            title="Remaining Balance"
            value={formatINR(thisMonthBalance)}
            icon={PiggyBank}
            iconColor={thisMonthBalance >= 0 ? 'var(--success-color)' : 'var(--danger-color)'}
            iconBg={thisMonthBalance >= 0 ? 'var(--success-light)' : 'var(--danger-light)'}
            subtitle={`${MONTH_NAMES[currMonthNum]} net (${formatINR(thisMonthIncome)} - ${formatINR(thisMonthSpent)})`}
            badgeText={thisMonthBalance >= 0 ? 'Available' : 'Overdrawn'}
            badgeType={thisMonthBalance >= 0 ? 'success' : 'danger'}
          />
        );

      case 'savings-rate':
        return (
          <StatCard
            title="Savings Rate"
            value={savingsRate !== null ? `${savingsRate}%` : 'N/A'}
            icon={TrendingUp}
            iconColor="var(--primary-color)"
            iconBg="var(--primary-light)"
            subtitle={totalSal > 0 ? "Of this month's income" : 'Record salary to calculate'}
            badgeText={savingsRate !== null && Number(savingsRate) > 20 ? 'Healthy' : undefined}
            badgeType="success"
          />
        );

      case 'quick-actions':
        return (
          <div className="quick-actions-bar">
            <span className="quick-actions-label">
              <Sparkles size={16} color="var(--primary-color)" /> Quick Actions:
            </span>
            <button className="btn btn-secondary" onClick={onOpenExpenseModal}>
              <Plus size={16} /> New Expense
            </button>
            <button className="btn btn-secondary" onClick={onOpenBillModal}>
              <CalendarCheck size={16} /> Add Bill
            </button>
            <button className="btn btn-secondary" onClick={onOpenSalaryModal}>
              <Wallet size={16} /> Record Salary
            </button>
            <Link to="/reports" className="btn btn-ghost" style={{ marginLeft: 'auto' }}>
              <FileText size={16} /> Generate Report
            </Link>
          </div>
        );

      case 'budget-progress':
        return monthlyBudgetLimit > 0 ? (
          <div className="budget-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <h4 style={{ margin: 0 }}>
                  Monthly Budget — {MONTH_NAMES[currMonthNum]} {currYear}
                </h4>
                <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem' }}>
                  Spent {formatINR(thisMonthSpent)} of {formatINR(monthlyBudgetLimit)} limit
                </p>
              </div>
              <span
                className={`badge ${
                  budgetUsagePercent >= 100
                    ? 'badge-danger'
                    : budgetUsagePercent >= 80
                    ? 'badge-warning'
                    : 'badge-success'
                }`}
              >
                {budgetUsagePercent.toFixed(1)}% Used
              </span>
            </div>
            <div className="budget-progress-bar-bg">
              <div
                className="budget-progress-bar-fill"
                style={{
                  width: `${Math.min(budgetUsagePercent, 100)}%`,
                  background:
                    budgetUsagePercent >= 100
                      ? 'var(--danger-color)'
                      : budgetUsagePercent >= 80
                      ? 'var(--warning-color)'
                      : 'var(--success-color)',
                }}
              />
            </div>
          </div>
        ) : (
          <div className="budget-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h4 style={{ margin: 0 }}>Monthly Budget</h4>
              <p style={{ margin: '4px 0 0 0', fontSize: '0.84rem' }}>
                No monthly limit set for {MONTH_NAMES[currMonthNum]} {currYear}. Spent {formatINR(thisMonthSpent)} so far.
              </p>
            </div>
            <Link to="/settings" className="btn btn-secondary" style={{ fontSize: '0.82rem' }}>
              Set Monthly Budget
            </Link>
          </div>
        );

      case 'spending-trend':
        return (
          <div className="glass-card chart-card">
            <div className="chart-header">
              <div>
                <h3>Monthly Spending Trend</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Expense history over time</p>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {['all', '6m', '3m'].map((range) => (
                  <button
                    key={range}
                    className={`btn ${timeRange === range ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '4px 10px', fontSize: '0.75rem', minHeight: 0 }}
                    onClick={() => setTimeRange(range)}
                  >
                    {range.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="chart-canvas-wrapper">
              {expenses.length > 0 || (archiveSummaries && archiveSummaries.length > 0) ? (
                <ChartCanvas config={monthlyChartConfig} />
              ) : (
                <EmptyState
                  title="No monthly data"
                  description="Add your first expense to visualize spending trends."
                />
              )}
            </div>
          </div>
        );

      case 'expenses-by-category':
        return (
          <div className="glass-card chart-card">
            <div className="chart-header">
              <div>
                <h3>Expenses by Category</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Distribution of expenses</p>
              </div>
            </div>
            <div className="chart-canvas-wrapper">
              {expenses.length > 0 ? (
                <ChartCanvas config={categoryChartConfig} />
              ) : (
                <EmptyState
                  title="No expenses categorized"
                  description="Categorize expenses to see your spending breakdown."
                />
              )}
            </div>
          </div>
        );

      case 'cash-flow':
        return (
          <div className="glass-card chart-card">
            <div className="chart-header">
              <div>
                <h3>Cash Flow</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Monthly Income vs Expenses comparison</p>
              </div>
              <span className={`badge ${balance >= 0 ? 'badge-success' : 'badge-danger'}`}>
                Net {balance >= 0 ? '+' : ''}{formatINR(balance)}
              </span>
            </div>
            <div className="chart-canvas-wrapper">
              {expenses.length > 0 || salaries.length > 0 || (archiveSummaries && archiveSummaries.length > 0) ? (
                <ChartCanvas config={cashFlowConfig} />
              ) : (
                <EmptyState
                  title="No cash flow data yet"
                  description="Record income and expenses to visualize cash flow."
                />
              )}
            </div>
          </div>
        );

      case 'upcoming-bills':
        return (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <h3>Upcoming Bills</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Unpaid bills due soon</p>
              </div>
              <Link to="/bills" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: '0.8rem' }}>
                View All <ArrowRight size={14} />
              </Link>
            </div>
            {billStats.upcoming.length === 0 ? (
              <EmptyState icon={CalendarCheck} title="All caught up!" description="No pending bills at the moment." />
            ) : (
              <div>
                {billStats.upcoming.map((b) => (
                  <div key={b._id} className="widget-item" style={{ gap: 10 }}>
                    <div>
                      <div className="widget-item-title">{b.billName}</div>
                      <div className="widget-item-sub">
                        <span
                          style={{
                            color: b.diffDays < 0 ? 'var(--danger-color)' : b.diffDays === 0 ? '#B45309' : 'inherit',
                            fontWeight: b.diffDays <= 0 ? 600 : 400,
                          }}
                        >
                          {b.diffDays < 0 ? `Overdue by ${Math.abs(b.diffDays)}d` : b.diffDays === 0 ? 'Due Today' : `Due in ${b.diffDays}d`}
                        </span>{' '}
                        • {b.category} • {formatDate(b.dueDate)}
                      </div>
                    </div>
                    <div className="widget-item-amount">{formatINR(b.amount)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      case 'recent-transactions':
        return (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <h3>Recent Transactions</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Latest income &amp; expense activity</p>
              </div>
              <Link to="/expenses" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: '0.8rem' }}>
                View All <ArrowRight size={14} />
              </Link>
            </div>
            {recentTransactions.length === 0 ? (
              <EmptyState icon={Receipt} title="No transactions logged" description="Add an expense or salary to see activity here." />
            ) : (
              <div>
                {recentTransactions.map((tx) => {
                  const isInc = tx.type === 'income';
                  return (
                    <div key={tx.id} className="widget-item">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                        <div
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: isInc ? 'var(--success-light)' : `${CATEGORY_COLORS[tx.category] || '#64748B'}18`,
                            color: isInc ? 'var(--success-color)' : CATEGORY_COLORS[tx.category] || 'var(--primary-color)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            fontSize: '0.85rem',
                            flexShrink: 0,
                          }}
                        >
                          {isInc ? '+' : (tx.category || 'O')[0]}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="widget-item-title" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {tx.title}
                          </div>
                          <div className="widget-item-sub">
                            {tx.category} • {formatDate(tx.date)}
                          </div>
                        </div>
                      </div>
                      <div className="widget-item-amount" style={{ color: isInc ? 'var(--success-color)' : 'var(--danger-color)' }}>
                        {isInc ? '+' : '-'}{formatINR(tx.amount)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );

      case 'savings-goals':
        return (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <h3>Savings Goals</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Active financial milestones</p>
              </div>
              <Link to="/savings-goals" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: '0.8rem' }}>
                Manage <ArrowRight size={14} />
              </Link>
            </div>
            {savingsGoals.length === 0 ? (
              <EmptyState icon={Target} title="No savings goals" description="Set your first savings milestone to track progress." />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {savingsGoals.slice(0, 4).map((g) => {
                  const saved = Number(g.currentAmount) || 0;
                  const target = Number(g.targetAmount) || 0;
                  const pct = target > 0 ? Math.min(100, (saved / target) * 100) : 0;
                  return (
                    <div key={g._id} style={{ padding: 12, borderRadius: 12, background: 'var(--bg-main)', border: '1px solid var(--card-border)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <strong style={{ fontSize: '0.88rem' }}>{g.name}</strong>
                        <span className="badge badge-primary">{pct.toFixed(0)}%</span>
                      </div>
                      <div className="budget-progress-bar-bg" style={{ height: 7, margin: '6px 0' }}>
                        <div
                          className="budget-progress-bar-fill"
                          style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--success-color)' : 'var(--primary-color)' }}
                        />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        <span>Saved: <strong>{formatINR(saved)}</strong></span>
                        <span>Target: <strong>{formatINR(target)}</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );

      case 'smart-insights':
        return (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3>Smart Insights</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Calculated live from your activity</p>
              </div>
              <Sparkles size={18} color="var(--primary-color)" />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {smartInsights.map((ins, i) => (
                <div key={i} className="insight-item">
                  {ins.tone === 'warning' || ins.tone === 'danger' ? (
                    <AlertTriangle size={16} color={ins.tone === 'danger' ? 'var(--danger-color)' : 'var(--warning-color)'} style={{ flexShrink: 0, marginTop: 2 }} />
                  ) : ins.tone === 'success' ? (
                    <CheckCircle2 size={16} color="var(--success-color)" style={{ flexShrink: 0, marginTop: 2 }} />
                  ) : (
                    <Sparkles size={16} color="var(--primary-color)" style={{ flexShrink: 0, marginTop: 2 }} />
                  )}
                  <span style={{ color: 'var(--text-color)' }}>{ins.text}</span>
                </div>
              ))}
            </div>
          </div>
        );

      case 'upi-summary':
        return (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3>UPI Summary</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Tracked payment references</p>
              </div>
              <Link to="/upi-transactions" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: '0.8rem' }}>
                Open Ledger <ArrowRight size={14} />
              </Link>
            </div>
            {upiSummary ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                <div style={{ padding: 12, borderRadius: 12, background: 'var(--bg-main)', border: '1px solid var(--card-border)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Records</div>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, marginTop: 4 }}>{upiSummary.count ?? 0}</div>
                </div>
                <div style={{ padding: 12, borderRadius: 12, background: 'var(--bg-main)', border: '1px solid var(--card-border)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Paid (Out)</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--danger-color)', marginTop: 4 }}>
                    {formatINR(upiSummary.outgoingTotal || 0)}
                  </div>
                </div>
                <div style={{ padding: 12, borderRadius: 12, background: 'var(--bg-main)', border: '1px solid var(--card-border)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Received</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--success-color)', marginTop: 4 }}>
                    {formatINR(upiSummary.incomingTotal || 0)}
                  </div>
                </div>
              </div>
            ) : (
              <EmptyState icon={Smartphone} title="No UPI references yet" description="Attach UTR / UPI details when adding expenses or visit UPI References." />
            )}
          </div>
        );

      case 'monthly-history':
        return (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3>Monthly Reports &amp; History</h3>
                <p style={{ margin: 0, fontSize: '0.8rem' }}>Archived monthly snapshots</p>
              </div>
              <Link to="/history" className="btn btn-ghost" style={{ padding: '4px 8px', fontSize: '0.8rem' }}>
                View All <ArrowRight size={14} />
              </Link>
            </div>
            {!archiveSummaries || archiveSummaries.length === 0 ? (
              <EmptyState icon={Archive} title="No archived months yet" description="Completed calendar months are stored automatically with PDF & Excel exports." />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {archiveSummaries.slice(0, 3).map((m) => (
                  <div key={m.key} style={{ padding: 12, borderRadius: 12, background: 'var(--bg-main)', border: '1px solid var(--card-border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: '0.88rem', marginBottom: 6 }}>
                      <span>{m.label}</span>
                      <span style={{ color: m.balance >= 0 ? 'var(--success-color)' : 'var(--danger-color)' }}>
                        {formatINR(m.balance)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      <span>Income: <strong style={{ color: 'var(--success-color)' }}>{formatINR(m.salaryTotal)}</strong></span>
                      <span>Spent: <strong style={{ color: 'var(--danger-color)' }}>{formatINR(m.expenseTotal)}</strong></span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );

      default:
        return null;
    }
  };

  if (loading && (widgetPref.id === 'spending-trend' || widgetPref.id === 'expenses-by-category' || widgetPref.id === 'cash-flow')) {
    return (
      <div className={`desktop-widget-slot span-${widgetPref.size}`}>
        <div className="glass-card chart-card">
          <div className="skeleton" style={{ width: '45%', height: 22, marginBottom: 16 }} />
          <div className="skeleton" style={{ width: '100%', flex: 1, minHeight: 240 }} />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`desktop-widget-slot span-${widgetPref.size}${editMode ? ' is-editing' : ''}${isDragging ? ' is-dragging' : ''}${isDragOver ? ' is-drag-over' : ''}`}
      draggable={editMode}
      onDragStart={editMode ? onDragStart : undefined}
      onDragOver={editMode ? onDragOver : undefined}
      onDrop={editMode ? onDrop : undefined}
      onDragEnd={editMode ? onDragEnd : undefined}
    >
      {editMode && (
        <div className="widget-edit-bar">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <GripVertical size={14} />
            <span>{spec.title}</span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {spec.supportedSizes.map((sz) => (
              <button
                key={sz}
                type="button"
                className={`widget-size-pill${widgetPref.size === sz ? ' active' : ''}`}
                onClick={() => onChangeSize(widgetPref.id, sz)}
                title={`Set size: ${SIZE_LABELS[sz]}`}
              >
                {sz}
              </button>
            ))}
            <button
              type="button"
              className="widget-size-pill"
              onClick={() => onHideWidget(widgetPref.id)}
              title="Hide widget"
              aria-label={`Hide ${spec.title}`}
            >
              <EyeOff size={12} />
            </button>
          </div>
        </div>
      )}
      {renderContent()}
    </div>
  );
}
