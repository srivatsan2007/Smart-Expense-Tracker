import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout.jsx';
import ChartCanvas from '../components/ChartCanvas.jsx';
import Modal from '../components/Modal.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { notify } from '../components/Toast.jsx';
import { getAuthHeaders } from '../hooks/useAuth.js';
import PaymentMethodFields from '../components/PaymentMethodFields.jsx';
import InsightsCard from '../components/InsightsCard.jsx';
import DailySpendingLimitCard from '../components/DailySpendingLimitCard.jsx';
import StudentFinanceWidget from '../components/StudentFinanceWidget.jsx';
import { useUpiDetails, errorFromResponse } from '../utils/upi.js';
import { formatINR, formatDate, CATEGORY_COLORS } from '../utils/formatters.js';
import { readDataCache, writeDataCache } from '../utils/dataCache.js';
import {
  Wallet,
  Receipt,
  PiggyBank,
  TrendingUp,
  Plus,
  CalendarCheck,
  FileText,
  AlertTriangle,
  ArrowRight,
  Sparkles,
  Target,
  Archive,
  Bell,
  Eye,
  EyeOff,
  ArrowUpRight,
  ArrowDownLeft,
  IndianRupee,
  Briefcase,
  X,
} from '../components/Icons.jsx';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const EXPENSE_CATEGORIES = [
  'Medical', 'Petrol', 'Grocery', 'Milk', 'Education', 'Home Tax',
  'Electricity', 'Water Bill', 'Internet', 'Rent', 'EMI', 'Shopping',
  'Entertainment', 'Travel', 'Snacks', 'Saloon', 'Others',
];

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning!';
  if (hour < 17) return 'Good Afternoon!';
  return 'Good Evening!';
}

export default function Dashboard() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [expenses, setExpenses] = useState([]);
  const [salaries, setSalaries] = useState([]);
  const [bills, setBills] = useState([]);
  const [savingsGoals, setSavingsGoals] = useState([]);
  const [archiveSummaries, setArchiveSummaries] = useState([]);
  const [budget, setBudget] = useState(null);
  const [insightsData, setInsightsData] = useState(null);
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [flowRange, setFlowRange] = useState('monthly'); // monthly | yearly
  const [notifOpen, setNotifOpen] = useState(false);

  // Quick Action Modal states
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [salaryModalOpen, setSalaryModalOpen] = useState(false);

  // Quick form states
  const [expenseForm, setExpenseForm] = useState({
    amount: '',
    category: 'Grocery',
    date: new Date().toISOString().split('T')[0],
    paymentMethod: 'UPI',
    description: '',
  });

  const [billForm, setBillForm] = useState({
    billName: '',
    amount: '',
    dueDate: new Date().toISOString().split('T')[0],
    category: 'Utilities',
    recurring: 'monthly',
  });

  const [salaryForm, setSalaryForm] = useState({
    amount: '',
    month: MONTH_NAMES[new Date().getMonth()],
    year: new Date().getFullYear(),
    paymentMethod: 'Bank Transfer',
  });

  // UPI reference details for the two quick-add forms
  const expenseUpi = useUpiDetails();
  const salaryUpi = useUpiDetails();
  useEffect(() => { if (expenseModalOpen) expenseUpi.reset(expenseForm.date); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenseModalOpen]);
  useEffect(() => { if (salaryModalOpen) salaryUpi.reset(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salaryModalOpen]);

  const user = JSON.parse(localStorage.getItem('user') || 'null');
  const userName = user?.name || '';
  const initials = userName
    ? userName.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
    : 'RR';

  // One request returns all dashboard data (expenses, salaries, bills, budget, savings, history, insights)
  const fetchData = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const headers = getAuthHeaders();
      const res = await fetch('/api/dashboard', { headers });
      if (!res.ok) throw new Error('Dashboard request failed');
      const data = await res.json();
      const next = {
        expenses: Array.isArray(data.expenses) ? data.expenses : [],
        salaries: Array.isArray(data.salaries) ? data.salaries : [],
        bills: Array.isArray(data.bills) ? data.bills : [],
        budget: data.budget || null,
        savingsGoals: Array.isArray(data.savingsGoals) ? data.savingsGoals : [],
        archives: Array.isArray(data.archives) ? data.archives : [],
        insights: data.insights || null,
      };
      setExpenses(next.expenses);
      setSalaries(next.salaries);
      setBills(next.bills);
      setBudget(next.budget);
      setSavingsGoals(next.savingsGoals);
      setArchiveSummaries(next.archives);
      setInsightsData(next.insights);
      setLoadError(false);
      writeDataCache('dashboard', next);
    } catch (err) {
      console.error('Error fetching dashboard data:', err);
      setLoadError(true);
      notify('Could not load some dashboard data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cached = null;
    try { cached = readDataCache('dashboard'); } catch { cached = null; }
    if (cached) {
      setExpenses(Array.isArray(cached.expenses) ? cached.expenses : []);
      setSalaries(Array.isArray(cached.salaries) ? cached.salaries : []);
      setBills(Array.isArray(cached.bills) ? cached.bills : []);
      setBudget(cached.budget || null);
      setSavingsGoals(Array.isArray(cached.savingsGoals) ? cached.savingsGoals : []);
      setArchiveSummaries(Array.isArray(cached.archives) ? cached.archives : []);
      setInsightsData(cached.insights || null);
      setLoading(false);
      fetchData(true);
    } else {
      fetchData();
    }
    const onExpensesChanged = () => fetchData(true);
    window.addEventListener('rupeerise:expenses-changed', onExpensesChanged);
    window.addEventListener('rupeerise:bills-changed', onExpensesChanged);
    return () => {
      window.removeEventListener('rupeerise:expenses-changed', onExpensesChanged);
      window.removeEventListener('rupeerise:bills-changed', onExpensesChanged);
    };
  }, []);

  // Listen for Central (+) Quick Add Sheet actions while on Dashboard
  useEffect(() => {
    const onQuickAction = (ev) => {
      const action = ev?.detail?.action;
      if (action === 'add-expense') setExpenseModalOpen(true);
      else if (action === 'add-bill') setBillModalOpen(true);
      else if (action === 'add-salary' || action === 'add-income') setSalaryModalOpen(true);
    };
    window.addEventListener('rupeerise:quick-action', onQuickAction);
    return () => window.removeEventListener('rupeerise:quick-action', onQuickAction);
  }, []);

  // Totals & Metrics (same calculations as before, from /api/dashboard records)
  const totalSal = salaries.reduce((acc, s) => acc + Number(s.amount || 0), 0);
  const totalExp = expenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const balance = totalSal - totalExp;

  // Current Month budget metrics
  const currMonthNum = new Date().getMonth();
  const currYear = new Date().getFullYear();
  const thisMonthExpenses = expenses.filter((e) => {
    const d = new Date(e.date);
    return d.getMonth() === currMonthNum && d.getFullYear() === currYear;
  });
  const thisMonthSpent = thisMonthExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const monthlyBudgetLimit = budget?.monthlyLimit ? Number(budget.monthlyLimit) : 0;
  const budgetUsagePercent = monthlyBudgetLimit > 0 ? (thisMonthSpent / monthlyBudgetLimit) * 100 : 0;

  // Previous archived month (for balance growth + spending comparison)
  const sortedArchivesAsc = useMemo(
    () => [...archiveSummaries].sort((a, b) => (a.key < b.key ? -1 : 1)),
    [archiveSummaries]
  );
  const lastArchive = sortedArchivesAsc.length > 0 ? sortedArchivesAsc[sortedArchivesAsc.length - 1] : null;
  const balanceGrowth = lastArchive ? balance - Number(lastArchive.balance || 0) : null;
  const spendingDiff = lastArchive ? thisMonthSpent - Number(lastArchive.expenseTotal || 0) : null;

  // Savings goals totals (from backend savingsGoals records)
  const savingsTotal = savingsGoals.reduce((acc, g) => acc + Number(g.currentAmount || 0), 0);
  const savingsTarget = savingsGoals.reduce((acc, g) => acc + Number(g.targetAmount || 0), 0);
  const savingsProgress = savingsTarget > 0 ? Math.min(100, (savingsTotal / savingsTarget) * 100) : 0;

  // Transaction counts
  const salaryCountThisMonth = salaries.length;
  const thisMonthTxCount = thisMonthExpenses.length + salaryCountThisMonth;

  // Bill alerts logic
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const billStats = useMemo(() => {
    const upcoming = [];
    const paid = [];
    const alerts = [];

    bills.forEach((bill) => {
      if (bill.status === 'paid') {
        paid.push(bill);
        return;
      }
      const dueDate = new Date(bill.dueDate);
      dueDate.setHours(0, 0, 0, 0);
      const diffDays = Math.ceil((dueDate - today) / (1000 * 60 * 60 * 24));
      upcoming.push({ ...bill, diffDays });

      const name = `${bill.billName} (${formatINR(bill.amount)})`;
      if (diffDays < 0) {
        alerts.push({
          type: 'overdue',
          text: `${name} is overdue by ${Math.abs(diffDays)} day(s)!`,
        });
      } else if (diffDays === 0) {
        alerts.push({
          type: 'today',
          text: `${name} is due today!`,
        });
      } else if (diffDays <= 3) {
        alerts.push({
          type: 'soon',
          text: `${name} is due in ${diffDays} day(s).`,
        });
      }
    });

    upcoming.sort((a, b) => a.diffDays - b.diffDays);
    paid.sort((a, b) => new Date(b.paidDate || 0) - new Date(a.paidDate || 0));

    return {
      upcoming: upcoming.slice(0, 5),
      paid: paid.slice(0, 5),
      alerts,
    };
  }, [bills]);

  // Monthly Cash Flow chart: Income vs Expenses (archive + live current month)
  const cashFlowConfig = useMemo(() => {
    const byLabel = {};
    if (flowRange === 'yearly') {
      sortedArchivesAsc.forEach((a) => {
        const year = String(a.year);
        byLabel[year] = byLabel[year] || { income: 0, expense: 0 };
        byLabel[year].income += Number(a.salaryTotal || 0);
        byLabel[year].expense += Number(a.expenseTotal || 0);
      });
      const cy = String(currYear);
      byLabel[cy] = byLabel[cy] || { income: 0, expense: 0 };
      byLabel[cy].income += Number(totalSal || 0);
      byLabel[cy].expense += Number(totalExp || 0);
    } else {
      sortedArchivesAsc.slice(-5).forEach((a) => {
        const label = new Date(a.year, a.monthIndex, 1).toLocaleString('en-IN', { month: 'short', year: '2-digit' });
        byLabel[label] = {
          income: Number(a.salaryTotal || 0),
          expense: Number(a.expenseTotal || 0),
        };
      });
      const currLabel = new Date(currYear, currMonthNum, 1).toLocaleString('en-IN', { month: 'short', year: '2-digit' });
      byLabel[currLabel] = { income: Number(totalSal || 0), expense: Number(totalExp || 0) };
    }

    const labels = Object.keys(byLabel);
    return {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Income',
            data: labels.map((l) => byLabel[l].income),
            backgroundColor: '#174C37',
            hoverBackgroundColor: '#26834F',
            borderRadius: 8,
            borderSkipped: false,
            maxBarThickness: 26,
          },
          {
            label: 'Expenses',
            data: labels.map((l) => byLabel[l].expense),
            backgroundColor: '#E9A0A0',
            hoverBackgroundColor: '#D98080',
            borderRadius: 8,
            borderSkipped: false,
            maxBarThickness: 26,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              padding: 16,
              color: '#4A5550',
              font: { family: 'Poppins', size: 12 },
            },
          },
          tooltip: {
            backgroundColor: '#252D29',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${formatINR(ctx.raw)}`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#7A8580', font: { family: 'Poppins', size: 11 } },
          },
          y: {
            grid: { color: 'rgba(220, 232, 220, 0.7)' },
            border: { display: false },
            ticks: {
              color: '#7A8580',
              font: { family: 'Poppins', size: 11 },
              callback: (val) => `₹${val}`,
            },
          },
        },
      },
    };
  }, [sortedArchivesAsc, flowRange, totalSal, totalExp, currYear, currMonthNum]);

  const hasFlowData =
    expenses.length > 0 || salaries.length > 0 || archiveSummaries.some((a) => Number(a.salaryTotal || 0) > 0 || Number(a.expenseTotal || 0) > 0);

  // Chart: Category Donut
  const categoryChartConfig = useMemo(() => {
    const byCategory = {};
    expenses.forEach((e) => {
      const cat = e.category || 'Other';
      byCategory[cat] = (byCategory[cat] || 0) + Number(e.amount || 0);
    });

    const labels = Object.keys(byCategory);
    const data = Object.values(byCategory);
    const colors = labels.map((c) => CATEGORY_COLORS[c] || '#7A8580');

    return {
      type: 'doughnut',
      data: {
        labels,
        datasets: [
          {
            data,
            backgroundColor: colors,
            borderWidth: 3,
            borderColor: '#FFFFFF',
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#252D29',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (context) => ` ${context.label}: ${formatINR(context.raw)}`,
            },
          },
        },
      },
    };
  }, [expenses]);

  // Category spending breakdown with percentages
  const categoryBreakdown = useMemo(() => {
    const byCategory = {};
    let sum = 0;
    expenses.forEach((e) => {
      const cat = e.category || 'Other';
      const amt = Number(e.amount || 0);
      byCategory[cat] = (byCategory[cat] || 0) + amt;
      sum += amt;
    });
    return Object.entries(byCategory)
      .map(([category, amount]) => ({
        category,
        amount,
        percent: sum > 0 ? ((amount / sum) * 100).toFixed(1) : '0.0',
        color: CATEGORY_COLORS[category] || '#7A8580',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [expenses]);
  const topCategory = categoryBreakdown.length > 0 ? categoryBreakdown[0] : null;

  // Unified Recent Transactions (Expenses + Income/Salary)
  const recentTransactions = useMemo(() => {
    const expItems = expenses.map((e) => ({
      id: `exp-${e._id}`,
      type: 'expense',
      title: e.description || e.category || 'Expense',
      category: e.category || 'Other',
      date: e.date || e.createdAt,
      amount: Number(e.amount || 0),
    }));
    const salItems = salaries.map((s) => ({
      id: `sal-${s._id}`,
      type: 'income',
      title: s.month && s.year ? `Salary (${s.month} ${s.year})` : 'Income / Salary',
      category: s.paymentMethod || 'Income',
      date: s.createdAt || s.date || `${s.year || new Date().getFullYear()}-${String((MONTH_NAMES.indexOf(s.month) + 1) || 1).padStart(2, '0')}-01`,
      amount: Number(s.amount || 0),
    }));
    return [...expItems, ...salItems]
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
      .slice(0, 6);
  }, [expenses, salaries]);

  // Quick Action Handlers
  const handleAddExpense = async (e) => {
    e.preventDefault();
    let upiPayload;
    if (expenseForm.paymentMethod === 'UPI') {
      upiPayload = expenseUpi.payload();
      if (upiPayload && !expenseUpi.validate()) { notify('Please correct the UPI details', 'warning'); return; }
    }
    try {
      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(upiPayload ? { ...expenseForm, upi: upiPayload } : expenseForm),
      });
      if (res.ok) {
        if (upiPayload && expenseUpi.upi.receipt) {
          const saved = await res.json().catch(() => ({}));
          const r = await expenseUpi.afterSave(saved.upiTransactionId);
          if (!r.ok) notify(`Expense saved, but the receipt could not be uploaded: ${r.message}`, 'warning');
        }
        notify('Expense added successfully!');
        setExpenseModalOpen(false);
        setExpenseForm({
          amount: '',
          category: 'Grocery',
          date: new Date().toISOString().split('T')[0],
          paymentMethod: 'UPI',
          description: '',
        });
        fetchData(true);
      } else {
        const err = await errorFromResponse(res, 'Failed to add expense');
        if (expenseUpi.applyError(err)) {
          notify(err.isDuplicate ? 'That UPI reference is already recorded' : 'Please correct the UPI details', 'warning');
        } else {
          notify(err.message || 'Failed to add expense', 'error');
        }
      }
    } catch {
      notify('An error occurred while adding expense', 'error');
    }
  };

  const handleAddBill = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/bills', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(billForm),
      });
      if (res.ok) {
        notify('Bill reminder created!');
        setBillModalOpen(false);
        setBillForm({
          billName: '',
          amount: '',
          dueDate: new Date().toISOString().split('T')[0],
          category: 'Utilities',
          recurring: 'monthly',
        });
        fetchData(true);
      } else {
        notify('Failed to add bill reminder', 'error');
      }
    } catch {
      notify('An error occurred', 'error');
    }
  };

  const handleAddSalary = async (e) => {
    e.preventDefault();
    let upiPayload;
    if (salaryForm.paymentMethod === 'UPI') {
      upiPayload = salaryUpi.payload();
      if (upiPayload && !salaryUpi.validate()) { notify('Please correct the UPI details', 'warning'); return; }
    }
    try {
      const res = await fetch('/api/salaries', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(upiPayload ? { ...salaryForm, upi: upiPayload } : salaryForm),
      });
      if (res.ok) {
        if (upiPayload && salaryUpi.upi.receipt) {
          const saved = await res.json().catch(() => ({}));
          const r = await salaryUpi.afterSave(saved.upiTransactionId);
          if (!r.ok) notify(`Income saved, but the receipt could not be uploaded: ${r.message}`, 'warning');
        }
        notify('Salary income recorded!');
        setSalaryModalOpen(false);
        fetchData(true);
      } else {
        const err = await errorFromResponse(res, 'Failed to record salary');
        if (salaryUpi.applyError(err)) {
          notify(err.isDuplicate ? 'That UPI reference is already recorded' : 'Please correct the UPI details', 'warning');
        } else {
          notify(err.message || 'Failed to record salary', 'error');
        }
      }
    } catch {
      notify('An error occurred', 'error');
    }
  };

  const quickActions = [
    {
      label: 'Add Expense',
      icon: Receipt,
      tone: 'coral',
      onClick: () => setExpenseModalOpen(true),
    },
    {
      label: 'Add Income',
      icon: Wallet,
      tone: 'mint',
      onClick: () => setSalaryModalOpen(true),
    },
    {
      label: 'Add Bill',
      icon: CalendarCheck,
      tone: 'amber',
      onClick: () => setBillModalOpen(true),
    },
    {
      label: 'Record Salary',
      icon: Briefcase,
      tone: 'green',
      onClick: () => setSalaryModalOpen(true),
    },
    {
      label: 'Generate Report',
      icon: FileText,
      tone: 'sage',
      to: '/reports',
    },
  ];

  return (
    <Layout title="Dashboard - RupeeRise">
      <div className="dashboard-grid rr-dash">
        {/* Desktop Premium Header (hidden on mobile, where MobileHeader shows) */}
        <header className="rr-topbar">
          <Link to="/dashboard" className="rr-topbar-brand">
            <img src="/images/rupeerise-logo.png" alt="RupeeRise" />
            <div>
              <span className="rr-topbar-name">Rupee<span>Rise</span></span>
              <span className="rr-topbar-tagline">Track • Plan • Grow</span>
            </div>
          </Link>
          <div className="rr-topbar-actions">
            <button
              type="button"
              className="rr-icon-btn"
              onClick={() => setNotifOpen(true)}
              aria-label="Notifications"
            >
              <Bell size={19} />
              {billStats.alerts.length > 0 && (
                <span className="rr-icon-badge">{billStats.alerts.length > 9 ? '9+' : billStats.alerts.length}</span>
              )}
            </button>
            <Link to="/settings#profile" className="rr-avatar" aria-label="Profile and Settings" title={userName || 'Profile'}>
              {initials}
            </Link>
          </div>
        </header>

        {/* Greeting */}
        <section className="rr-greeting">
          <p className="rr-greeting-hi">{getGreeting()}</p>
          <h1>{userName ? `Welcome back, ${userName}!` : 'Welcome back!'}</h1>
          <p className="rr-greeting-sub">Here is your money at a glance.</p>
        </section>

        {/* Bill Alerts Banner */}
        {billStats.alerts.length > 0 && (
          <div className="rr-alerts">
            {billStats.alerts.map((alert, i) => (
              <div key={i} className={`rr-alert rr-alert-${alert.type === 'overdue' ? 'overdue' : 'soon'}`}>
                <AlertTriangle size={18} />
                <span>{alert.text}</span>
                <Link to="/bills">Pay Now</Link>
              </div>
            ))}
          </div>
        )}

        {loadError && !loading && (
          <div className="rr-alert rr-alert-overdue">
            <AlertTriangle size={18} />
            <span>Could not load your latest dashboard data.</span>
            <button type="button" className="rr-link-btn" onClick={() => fetchData()}>
              Retry
            </button>
          </div>
        )}

        {/* Balance + Summary Cards */}
        <section className="rr-hero-grid">
          {/* Total Available Balance */}
          <div className="rr-balance-card">
            <div className="rr-balance-head">
              <span className="rr-balance-label">Total Available Balance</span>
              <button
                type="button"
                className="rr-eye-btn"
                onClick={() => setBalanceHidden((v) => !v)}
                aria-label={balanceHidden ? 'Show balance' : 'Hide balance'}
              >
                {balanceHidden ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {loading ? (
              <div className="rr-skeleton-dark" />
            ) : (
              <div className="rr-balance-amount">
                {balanceHidden ? '••••••' : formatINR(balance)}
              </div>
            )}

            {!loading && balanceGrowth !== null && (
              <div className={`rr-balance-growth${balanceGrowth < 0 ? ' neg' : ''}`}>
                {balanceGrowth >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                <span>
                  {balanceHidden
                    ? '••••'
                    : `${balanceGrowth >= 0 ? '+' : '-'}${formatINR(Math.abs(balanceGrowth))}`}
                </span>
                <span className="rr-growth-muted">vs last month</span>
              </div>
            )}

            <div className="rr-balance-split">
              <div>
                <span>Monthly Income</span>
                <strong>
                  {loading ? '—' : balanceHidden ? '••••' : formatINR(totalSal)}
                </strong>
              </div>
              <div>
                <span>Monthly Expenses</span>
                <strong>
                  {loading ? '—' : balanceHidden ? '••••' : formatINR(totalExp)}
                </strong>
              </div>
            </div>
          </div>

          {/* Monthly Savings */}
          <div className="rr-summary-card">
            <div className="rr-summary-head">
              <span className="rr-summary-icon mint"><PiggyBank size={18} /></span>
              <span className="rr-summary-title">Monthly Savings</span>
            </div>
            {loading ? (
              <div className="rr-skeleton" />
            ) : savingsGoals.length === 0 ? (
              <div className="rr-summary-empty">
                <strong>No savings goals yet</strong>
                <Link to="/savings-goals">Set a goal</Link>
              </div>
            ) : (
              <>
                <div className="rr-summary-value">{formatINR(savingsTotal)}</div>
                <div className="rr-summary-meta">
                  <span>{savingsProgress.toFixed(0)}% of {formatINR(savingsTarget)}</span>
                  <span>{savingsGoals.length} goal{savingsGoals.length > 1 ? 's' : ''}</span>
                </div>
                <div className="rr-mini-bar"><span style={{ width: `${savingsProgress}%` }} /></div>
              </>
            )}
          </div>

          {/* Transactions */}
          <Link to="/expenses" className="rr-summary-card rr-summary-link">
            <div className="rr-summary-head">
              <span className="rr-summary-icon sage"><Receipt size={18} /></span>
              <span className="rr-summary-title">Transactions</span>
              <ArrowRight size={16} className="rr-summary-arrow" />
            </div>
            {loading ? (
              <div className="rr-skeleton" />
            ) : (
              <>
                <div className="rr-summary-value">{thisMonthTxCount}</div>
                <div className="rr-summary-meta">
                  <span>This month</span>
                  <span>{expenses.length + salaries.length} total</span>
                </div>
              </>
            )}
          </Link>
        </section>

        {/* Quick Actions */}
        <section className="rr-section">
          <div className="rr-section-head">
            <h2>Quick Actions</h2>
          </div>
          <div className="rr-quick-grid">
            {quickActions.map((action) => {
              const Icon = action.icon;
              const inner = (
                <>
                  <span className={`rr-quick-icon ${action.tone}`}><Icon size={20} /></span>
                  <span className="rr-quick-label">{action.label}</span>
                </>
              );
              return action.to ? (
                <Link key={action.label} to={action.to} className="rr-quick-card">
                  {inner}
                </Link>
              ) : (
                <button key={action.label} type="button" className="rr-quick-card" onClick={action.onClick}>
                  {inner}
                </button>
              );
            })}
          </div>
        </section>

        {/* Monthly Cash Flow */}
        <section className="rr-card rr-flow-card">
          <div className="rr-card-head">
            <div>
              <h2>Monthly Cash Flow</h2>
              <p>Income vs expenses over time</p>
            </div>
            <div className="rr-flow-right">
              <span className={`rr-net-pill${balance < 0 ? ' neg' : ''}`}>
                Net {balance >= 0 ? '+' : ''}{formatINR(balance)}
              </span>
              <div className="rr-seg">
                {['monthly', 'yearly'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={flowRange === r ? 'active' : ''}
                    onClick={() => setFlowRange(r)}
                  >
                    {r === 'monthly' ? 'Monthly' : 'Yearly'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rr-flow-canvas">
            {loading ? (
              <div className="skeleton" style={{ width: '100%', height: '100%', borderRadius: 16 }} />
            ) : hasFlowData ? (
              <ChartCanvas config={cashFlowConfig} />
            ) : (
              <EmptyState
                icon={TrendingUp}
                title="No cash flow data yet"
                description="Record income and expenses to see your cash flow chart."
              />
            )}
          </div>
        </section>

        {/* Spending Insights */}
        <section className="rr-section">
          <div className="rr-section-head">
            <h2>Spending Insights</h2>
          </div>

          <div className="rr-insights-grid">
            {/* Donut + breakdown */}
            <div className="rr-card rr-insight-card">
              <div className="rr-card-head">
                <div>
                  <h3>Expenses by Category</h3>
                  <p>Where your money goes</p>
                </div>
              </div>

              {loading ? (
                <div className="skeleton" style={{ width: '100%', height: 220, borderRadius: 16 }} />
              ) : expenses.length === 0 ? (
                <EmptyState
                  icon={Receipt}
                  title="No expenses categorized"
                  description="Add an expense to see your spending breakdown."
                />
              ) : (
                <>
                  <div className="rr-donut-wrap">
                    <ChartCanvas config={categoryChartConfig} />
                    <div className="rr-donut-center">
                      <span>Total</span>
                      <strong>{formatINR(totalExp)}</strong>
                    </div>
                  </div>
                  <div className="rr-cat-list">
                    {categoryBreakdown.slice(0, 6).map((c) => (
                      <div key={c.category} className="rr-cat-row">
                        <span className="rr-cat-left">
                          <span className="rr-cat-dot" style={{ background: c.color }} />
                          <span className="rr-cat-name">{c.category}</span>
                        </span>
                        <span className="rr-cat-right">
                          <strong>{formatINR(c.amount)}</strong>
                          <span className="rr-cat-pct">{c.percent}%</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Highest category + comparison + budget */}
            <div className="rr-insight-side">
              <div className="rr-card rr-insight-stat">
                <span className="rr-insight-label">Highest Spending Category</span>
                {loading ? (
                  <div className="rr-skeleton" />
                ) : topCategory ? (
                  <>
                    <div className="rr-insight-top">
                      <span className="rr-cat-dot" style={{ background: topCategory.color }} />
                      <strong>{topCategory.category}</strong>
                    </div>
                    <div className="rr-insight-amount">{formatINR(topCategory.amount)}</div>
                    <span className="rr-insight-sub">{topCategory.percent}% of total expenses</span>
                  </>
                ) : (
                  <span className="rr-insight-sub">No expense records yet.</span>
                )}
              </div>

              <div className="rr-card rr-insight-stat">
                <span className="rr-insight-label">Monthly Spending Comparison</span>
                {loading ? (
                  <div className="rr-skeleton" />
                ) : spendingDiff === null ? (
                  <span className="rr-insight-sub">No previous month archive yet.</span>
                ) : (
                  <>
                    <div className="rr-insight-top">
                      {spendingDiff > 0 ? <ArrowUpRight size={18} color="#B85555" /> : <ArrowDownLeft size={18} color="#26834F" />}
                      <strong>{spendingDiff > 0 ? 'Spent more' : 'Spent less'} than {lastArchive.label}</strong>
                    </div>
                    <div className="rr-insight-amount">
                      {spendingDiff > 0 ? '+' : '-'}{formatINR(Math.abs(spendingDiff))}
                    </div>
                    <span className="rr-insight-sub">
                      This month {formatINR(thisMonthSpent)} • Last month {formatINR(lastArchive.expenseTotal)}
                    </span>
                  </>
                )}
              </div>

              <div className="rr-card rr-insight-stat">
                <span className="rr-insight-label">Budget Utilization</span>
                {loading ? (
                  <div className="rr-skeleton" />
                ) : monthlyBudgetLimit <= 0 ? (
                  <>
                    <span className="rr-insight-sub">
                      No monthly limit set for {MONTH_NAMES[currMonthNum]} {currYear}. Spent {formatINR(thisMonthSpent)} so far.
                    </span>
                    <Link to="/settings" className="rr-inline-link">Set Monthly Budget <ArrowRight size={14} /></Link>
                  </>
                ) : (
                  <>
                    <div className="rr-insight-top">
                      <strong>{budgetUsagePercent.toFixed(0)}% used</strong>
                      <span className="rr-insight-sub" style={{ marginTop: 0 }}>
                        {formatINR(thisMonthSpent)} of {formatINR(monthlyBudgetLimit)}
                      </span>
                    </div>
                    <div className="rr-mini-bar">
                      <span
                        style={{
                          width: `${Math.min(budgetUsagePercent, 100)}%`,
                          background: budgetUsagePercent >= 100 ? '#D98080' : budgetUsagePercent >= 80 ? '#D9A441' : '#26834F',
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <DailySpendingLimitCard />
          <StudentFinanceWidget />
          <InsightsCard initialInsights={insightsData?.insights || null} />
        </section>

        {/* Recent Transactions + Upcoming Bills */}
        <section className="rr-lower-grid">
          <div className="rr-card">
            <div className="rr-card-head">
              <div>
                <h2>Recent Transactions</h2>
                <p>Latest income and expenses</p>
              </div>
              <Link to="/expenses" className="rr-view-all">View All <ArrowRight size={14} /></Link>
            </div>

            {loading ? (
              <div className="rr-list-skeleton">
                <div className="skeleton" style={{ height: 54 }} />
                <div className="skeleton" style={{ height: 54 }} />
                <div className="skeleton" style={{ height: 54 }} />
              </div>
            ) : recentTransactions.length === 0 ? (
              <EmptyState
                icon={Receipt}
                title="No recent transactions"
                description="Record an expense or salary to view recent transactions."
              />
            ) : (
              <div className="rr-tx-list">
                {recentTransactions.map((tx) => {
                  const isInc = tx.type === 'income';
                  return (
                    <div key={tx.id} className="rr-tx-row">
                      <div className="rr-tx-left">
                        <span
                          className="rr-tx-icon"
                          style={{
                            background: isInc ? '#D9F0DF' : `${CATEGORY_COLORS[tx.category] || '#B85555'}1F`,
                            color: isInc ? '#174C37' : CATEGORY_COLORS[tx.category] || '#B85555',
                          }}
                        >
                          {isInc ? <IndianRupee size={17} /> : (tx.category || 'E')[0]}
                        </span>
                        <div className="rr-tx-info">
                          <div className="rr-tx-title">{tx.title}</div>
                          <div className="rr-tx-sub">
                            <span>{tx.category}</span>
                            <span>•</span>
                            <span>{formatDate(tx.date)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="rr-tx-right">
                        <span className={`rr-tx-amount${isInc ? ' inc' : ' exp'}`}>
                          {isInc ? '+' : '-'}{formatINR(tx.amount)}
                        </span>
                        <span className={`rr-tx-tag${isInc ? ' inc' : ' exp'}`}>
                          {isInc ? 'Income' : 'Expense'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rr-card">
            <div className="rr-card-head">
              <div>
                <h2>Upcoming Bills</h2>
                <p>Unpaid bills due soon</p>
              </div>
              <Link to="/bills" className="rr-view-all">View All <ArrowRight size={14} /></Link>
            </div>

            {loading ? (
              <div className="rr-list-skeleton">
                <div className="skeleton" style={{ height: 54 }} />
                <div className="skeleton" style={{ height: 54 }} />
              </div>
            ) : billStats.upcoming.length === 0 ? (
              <EmptyState
                icon={CalendarCheck}
                title="All caught up!"
                description="No pending bills at the moment."
              />
            ) : (
              <div className="rr-tx-list">
                {billStats.upcoming.map((b) => (
                  <div key={b._id} className="rr-tx-row">
                    <div className="rr-tx-left">
                      <span className="rr-tx-icon bill"><CalendarCheck size={17} /></span>
                      <div className="rr-tx-info">
                        <div className="rr-tx-title">{b.billName}</div>
                        <div className="rr-tx-sub">
                          <span
                            style={{
                              color: b.diffDays < 0 ? '#B85555' : b.diffDays === 0 ? '#A66A12' : 'inherit',
                              fontWeight: b.diffDays <= 0 ? 600 : 400,
                            }}
                          >
                            {b.diffDays < 0 ? `Overdue by ${Math.abs(b.diffDays)}d` : b.diffDays === 0 ? 'Due Today' : `Due in ${b.diffDays}d`}
                          </span>
                          <span>•</span>
                          <span>{b.category}</span>
                          <span>•</span>
                          <span>{formatDate(b.dueDate)}</span>
                        </div>
                      </div>
                    </div>
                    <div className="rr-tx-right">
                      <span className="rr-tx-amount">{formatINR(b.amount)}</span>
                      <Link to="/bills" className="rr-pay-link">Pay Now</Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Mobile-only extras kept from the previous dashboard */}
        <div className="rr-lower-grid mobile-only">
          {/* Savings Goals Summary */}
          <div className="rr-card">
            <div className="rr-card-head">
              <div>
                <h2>Savings Goals</h2>
                <p>Target &amp; progress overview</p>
              </div>
              <Link to="/savings-goals" className="rr-view-all">Manage <ArrowRight size={14} /></Link>
            </div>
            {loading ? (
              <div className="skeleton" style={{ height: 74 }} />
            ) : savingsGoals.length === 0 ? (
              <EmptyState
                icon={Target}
                title="No savings goals yet"
                description="Set a target in Savings Goals to track your savings."
              />
            ) : (
              <div className="rr-goal-list">
                {savingsGoals.slice(0, 4).map((g) => {
                  const saved = Number(g.currentAmount) || 0;
                  const target = Number(g.targetAmount) || 0;
                  const pct = target > 0 ? Math.min(100, (saved / target) * 100) : 0;
                  return (
                    <div key={g._id} className="rr-goal-item">
                      <div className="rr-goal-head">
                        <strong>{g.name}</strong>
                        <span className="rr-cat-pct">{pct.toFixed(0)}%</span>
                      </div>
                      <div className="rr-mini-bar">
                        <span style={{ width: `${pct}%`, background: pct >= 100 ? '#26834F' : '#174C37' }} />
                      </div>
                      <div className="rr-goal-meta">
                        <span>Saved: <strong>{formatINR(saved)}</strong></span>
                        <span>Target: <strong>{formatINR(target)}</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Monthly History Summary */}
          <div className="rr-card">
            <div className="rr-card-head">
              <div>
                <h2>Monthly History</h2>
                <p>Past months income, spend &amp; balance</p>
              </div>
              <Link to="/history" className="rr-view-all">View All <ArrowRight size={14} /></Link>
            </div>
            {loading ? (
              <div className="skeleton" style={{ height: 74 }} />
            ) : archiveSummaries.length === 0 ? (
              <EmptyState
                icon={Archive}
                title="No past months archived"
                description="Completed calendar months appear here automatically."
              />
            ) : (
              <div className="rr-goal-list">
                {archiveSummaries.slice(0, 3).map((m) => (
                  <div key={m.key} className="rr-goal-item">
                    <div className="rr-goal-head">
                      <strong>{m.label}</strong>
                      <span style={{ color: m.balance >= 0 ? '#26834F' : '#B85555', fontWeight: 700 }}>
                        {formatINR(m.balance)}
                      </span>
                    </div>
                    <div className="rr-goal-meta">
                      <span>Income: <strong>{formatINR(m.salaryTotal)}</strong></span>
                      <span>Expenses: <strong>{formatINR(m.expenseTotal)}</strong></span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Notifications (desktop header bell) */}
      {notifOpen && (
        <div className="rr-notif-pop" role="dialog" aria-label="Notifications">
          <div className="rr-notif-head">
            <strong>Notifications</strong>
            <button type="button" onClick={() => setNotifOpen(false)} aria-label="Close notifications">
              <X size={16} />
            </button>
          </div>
          {billStats.upcoming.length === 0 && billStats.alerts.length === 0 ? (
            <p className="rr-notif-empty">You are all caught up.</p>
          ) : (
            <div className="rr-notif-list">
              {billStats.upcoming.map((b) => (
                <div key={b._id} className="rr-notif-item">
                  <CalendarCheck size={16} color="#174C37" />
                  <div>
                    <strong>{b.billName}</strong>
                    <span>
                      {b.diffDays < 0
                        ? `Overdue by ${Math.abs(b.diffDays)} day(s)`
                        : b.diffDays === 0
                        ? 'Due today'
                        : `Due in ${b.diffDays} day(s)`}{' '}
                      • {formatINR(b.amount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quick Add Expense Modal */}
      <Modal
        isOpen={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        title="Add New Expense"
      >
        <form onSubmit={handleAddExpense}>
          <div className="form-group">
            <label>Amount (₹)</label>
            <input
              type="number"
              step="0.01"
              required
              placeholder="e.g. 450.00"
              className="form-control"
              value={expenseForm.amount}
              onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Category</label>
            <select
              className="form-control"
              value={expenseForm.category}
              onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label>Date</label>
            <input
              type="date"
              required
              className="form-control"
              value={expenseForm.date}
              onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })}
            />
          </div>

          <PaymentMethodFields
            method={expenseForm.paymentMethod}
            onMethodChange={(m) => setExpenseForm({ ...expenseForm, paymentMethod: m })}
            details={expenseUpi}
            direction="outgoing"
            amount={expenseForm.amount}
          />

          <div className="form-group">
            <label>Description (Optional)</label>
            <input
              type="text"
              placeholder="e.g. Weekly family groceries"
              className="form-control"
              value={expenseForm.description}
              onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
            />
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
              Save Expense
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setExpenseModalOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Add Bill Modal */}
      <Modal
        isOpen={billModalOpen}
        onClose={() => setBillModalOpen(false)}
        title="Add Bill Reminder"
      >
        <form onSubmit={handleAddBill}>
          <div className="form-group">
            <label>Bill Name</label>
            <input
              type="text"
              required
              placeholder="e.g. WiFi Fiber Internet"
              className="form-control"
              value={billForm.billName}
              onChange={(e) => setBillForm({ ...billForm, billName: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Amount (₹)</label>
            <input
              type="number"
              step="0.01"
              required
              placeholder="e.g. 999.00"
              className="form-control"
              value={billForm.amount}
              onChange={(e) => setBillForm({ ...billForm, amount: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Due Date</label>
            <input
              type="date"
              required
              className="form-control"
              value={billForm.dueDate}
              onChange={(e) => setBillForm({ ...billForm, dueDate: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Recurring Cycle</label>
            <select
              className="form-control"
              value={billForm.recurring}
              onChange={(e) => setBillForm({ ...billForm, recurring: e.target.value })}
            >
              <option value="none">One-time (No recurring)</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
              Create Bill Reminder
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setBillModalOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Record Salary Modal */}
      <Modal
        isOpen={salaryModalOpen}
        onClose={() => setSalaryModalOpen(false)}
        title="Record Monthly Salary"
      >
        <form onSubmit={handleAddSalary}>
          <div className="form-group">
            <label>Salary Amount (₹)</label>
            <input
              type="number"
              step="0.01"
              required
              placeholder="e.g. 75000.00"
              className="form-control"
              value={salaryForm.amount}
              onChange={(e) => setSalaryForm({ ...salaryForm, amount: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label>Month</label>
            <select
              className="form-control"
              value={salaryForm.month}
              onChange={(e) => setSalaryForm({ ...salaryForm, month: e.target.value })}
            >
              {MONTH_NAMES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label>Year</label>
            <input
              type="number"
              required
              min="2000"
              max="2100"
              className="form-control"
              value={salaryForm.year}
              onChange={(e) => setSalaryForm({ ...salaryForm, year: e.target.value })}
            />
          </div>

          <PaymentMethodFields
            method={salaryForm.paymentMethod}
            onMethodChange={(m) => setSalaryForm({ ...salaryForm, paymentMethod: m })}
            details={salaryUpi}
            direction="incoming"
            amount={salaryForm.amount ? Number(salaryForm.amount) : 0}
            label="Received Via"
          />

          <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
              Save Salary
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setSalaryModalOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>
    </Layout>
  );
}
