import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import Layout from '../components/Layout.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Modal from '../components/Modal.jsx';
import EmptyState from '../components/EmptyState.jsx';
import AuthPromptModal from '../components/AuthPromptModal.jsx';
import { notify } from '../components/Toast.jsx';
import { getAuthHeaders } from '../hooks/useAuth.js';
import PaymentMethodFields from '../components/PaymentMethodFields.jsx';
import { PAYMENT_METHODS, LEGACY_PAYMENT_METHODS, useUpiDetails, errorFromResponse } from '../utils/upi.js';
import { formatINR, formatDate, CATEGORY_COLORS } from '../utils/formatters.js';
import { uploadUpiScreenshotFile } from '../utils/upiScreenshotImport.js';
import { readDataCache, writeDataCache } from '../utils/dataCache.js';
import {
  Plus,
  Search,
  Filter,
  Trash2,
  Edit2,
  Camera,
  ArrowUpDown,
  Receipt,
  CreditCard,
  CalendarCheck,
  Calendar,
  Sparkles,
  UserPlus,
  LogIn,
  Link2
} from '../components/Icons.jsx';

const DAILY_CATEGORIES = [
  'Grocery', 'Petrol', 'Milk', 'Medical', 'Shopping',
  'Entertainment', 'Travel', 'Snacks', 'Saloon', 'Savings Goal', 'Others'
];

const MONTHLY_CATEGORIES = [
  'Rent', 'EMI', 'Electricity', 'Water Bill', 'Internet',
  'Education', 'Home Tax', 'Insurance', 'Subscriptions', 'Others'
];

const ALL_CATEGORIES = [
  'Medical', 'Petrol', 'Grocery', 'Milk', 'Education', 'Home Tax',
  'Electricity', 'Water Bill', 'Internet', 'Rent', 'EMI', 'Shopping',
  'Entertainment', 'Travel', 'Snacks', 'Saloon', 'Savings Goal', 'Insurance', 'Subscriptions', 'Others',
];

const TRAVEL_SUBCATEGORIES = ['Bus', 'Train', 'Auto'];


const initialForm = () => {
  const p = new URLSearchParams(window.location.search);
  const ocrAmount = localStorage.getItem('ocr_amount') || '';
  const ocrDate = localStorage.getItem('ocr_date') || '';
  if (ocrAmount) localStorage.removeItem('ocr_amount');
  if (ocrDate) localStorage.removeItem('ocr_date');
  return {
    amount: p.get('amount') || ocrAmount,
    category: p.get('category') || 'Grocery',
    subcategory: '',
    savingsGoalId: '',
    date: p.get('date') || ocrDate || new Date().toISOString().split('T')[0],
    paymentMethod: 'UPI',
    description: p.get('description') || '',
    expenseType: 'daily', // 'daily' or 'monthly'
    isMonthly: false
  };
};

export default function Expenses() {
  const navigate = useNavigate();
  const location = useLocation();
  const isLoggedIn = Boolean(localStorage.getItem('token'));

  const [expenses, setExpenses] = useState(() => {
    const cached = readDataCache('expenses');
    return Array.isArray(cached) ? cached : [];
  });
  const [loading, setLoading] = useState(() => !Array.isArray(readDataCache('expenses')));

  const [savingsGoals, setSavingsGoals] = useState([]);
  const fetchSavingsGoals = async () => {
    if (!isLoggedIn) return;
    try {
      const res = await fetch('/api/savings', { headers: getAuthHeaders() });
      if (res.ok) {
        const list = await res.json();
        setSavingsGoals(Array.isArray(list) ? list : []);
      }
    } catch {
      // ignore
    }
  };

  // View Mode: 'both' (two-side dual view), 'daily', or 'monthly'
  const [viewMode, setViewMode] = useState('both');

  // Form & Modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(initialForm());
  const upiDetails = useUpiDetails();
  const [linkedUpiId, setLinkedUpiId] = useState(null); // UPI record already linked to the expense being edited
  const [editingLegacyMethod, setEditingLegacyMethod] = useState(false);

  // Delete confirmation
  const [deleteId, setDeleteId] = useState(null);

  // Auth prompt modal state for guests
  const [authPromptOpen, setAuthPromptOpen] = useState(false);
  const [authPromptAction, setAuthPromptAction] = useState('add an expense');

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedMethod, setSelectedMethod] = useState('ALL');
  const [sortBy, setSortBy] = useState('date-desc');
  const [dateFilter, setDateFilter] = useState('ALL'); // ALL | today | 7d | month | custom
  const [customFilterDate, setCustomFilterDate] = useState('');

  const fetchExpenses = async () => {
    if (!isLoggedIn) {
      setLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/expenses', { headers: getAuthHeaders() });
      if (res.ok) {
        const list = await res.json();
        const clean = Array.isArray(list) ? list : [];
        setExpenses(clean);
        writeDataCache('expenses', clean);
      } else {
        notify('Failed to load expenses', 'error');
      }
    } catch {
      notify('Network error loading expenses', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExpenses();
    fetchSavingsGoals();
  }, []);

  // Refresh when an expense was added from a shared UPI screenshot
  useEffect(() => {
    const onChanged = () => fetchExpenses();
    window.addEventListener('rupeerise:expenses-changed', onChanged);
    return () => window.removeEventListener('rupeerise:expenses-changed', onChanged);
  }, []);

  const [ocrConfirm, setOcrConfirm] = useState(null);

  const openOcrConfirmation = (data) => {
    const ext = data?.extracted || {};
    const ms = data?.merchantSuggestion || null;
    const suggestedCat = ms?.suggestedCategory || ext.category || 'Others';
    const validCat = ALL_CATEGORIES.includes(suggestedCat) ? suggestedCat : 'Others';
    setEditingId(null);
    setLinkedUpiId(null);
    setEditingLegacyMethod(false);
    upiDetails.reset(ext.date || new Date().toISOString().split('T')[0]);
    setForm({
      amount: ext.amount ? String(ext.amount) : '',
      category: validCat,
      subcategory: ms?.suggestedSubcategory || '',
      savingsGoalId: '',
      date: ext.date || new Date().toISOString().split('T')[0],
      paymentMethod: 'UPI',
      description: ext.merchant ? `Paid to ${ext.merchant}` : 'UPI payment',
      expenseType: 'daily',
      isMonthly: false,
    });
    setOcrConfirm(data);
    setModalOpen(true);
  };

  useEffect(() => {
    const consumePending = () => {
      try {
        const raw = sessionStorage.getItem('rr_pending_ocr_confirm');
        if (!raw) return;
        sessionStorage.removeItem('rr_pending_ocr_confirm');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.needsConfirmation) openOcrConfirmation(parsed);
      } catch { /* ignore */ }
    };
    consumePending();
    window.addEventListener('rupeerise:ocr-confirm', consumePending);
    return () => window.removeEventListener('rupeerise:ocr-confirm', consumePending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const upiShotRef = useRef(null);
  const handleUpiScreenshot = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isLoggedIn) {
      setAuthPromptAction('import a UPI screenshot');
      setAuthPromptOpen(true);
      return;
    }
    notify('Reading the UPI screenshot...', 'info');
    const { data } = await uploadUpiScreenshotFile(file);
    if (data.recorded) {
      notify(`Expense recorded: ${data.message}`, 'success');
      fetchExpenses();
      window.dispatchEvent(new Event('rupeerise:expenses-changed'));
    } else if (data.needsConfirmation) {
      notify(data.message || 'Please confirm the payment details before saving.', 'warning');
      openOcrConfirmation(data);
    } else if (data.duplicate) {
      notify(data.message || 'Transaction already recorded.', 'info');
    } else {
      notify(data.message || 'Could not record this screenshot.', 'warning');
    }
  };

  // Open existing Add Expense modal via ?open=add-expense or Central (+) Quick Add
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const open = p.get('open');
    if (open === 'add-expense' || open === 'add') {
      openAddDailyModal();
      p.delete('open');
      navigate({ pathname: location.pathname, search: p.toString() }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  useEffect(() => {
    const onQuickAction = (ev) => {
      if (ev?.detail?.action === 'add-expense') openAddDailyModal();
    };
    window.addEventListener('rupeerise:quick-action', onQuickAction);
    return () => window.removeEventListener('rupeerise:quick-action', onQuickAction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn]);

  const openAddDailyModal = () => {
    if (!isLoggedIn) {
      setAuthPromptAction('log daily expenses');
      setAuthPromptOpen(true);
      return;
    }
    setEditingId(null);
    setLinkedUpiId(null); setEditingLegacyMethod(false); upiDetails.reset();
    setForm({
      amount: '',
      category: 'Grocery',
      subcategory: '',
      savingsGoalId: '',
      date: new Date().toISOString().split('T')[0],
      paymentMethod: 'UPI',
      description: '',
      expenseType: 'daily',
      isMonthly: false
    });
    setModalOpen(true);
  };

  const openAddMonthlyModal = () => {
    if (!isLoggedIn) {
      setAuthPromptAction('record monthly recurring expenses');
      setAuthPromptOpen(true);
      return;
    }
    setEditingId(null);
    setLinkedUpiId(null); setEditingLegacyMethod(false); upiDetails.reset();
    setForm({
      amount: '',
      category: 'Rent',
      subcategory: '',
      savingsGoalId: '',
      date: new Date().toISOString().split('T')[0],
      paymentMethod: 'UPI',
      description: '',
      expenseType: 'monthly',
      isMonthly: true
    });
    setModalOpen(true);
  };

  const openEditModal = (exp) => {
    if (!isLoggedIn) {
      setAuthPromptAction('edit this expense');
      setAuthPromptOpen(true);
      return;
    }
    const isM = exp.expenseType === 'monthly' || exp.isMonthly === true;
    setEditingId(exp._id);
    setLinkedUpiId(exp.upiTransactionId || null);
    setEditingLegacyMethod(LEGACY_PAYMENT_METHODS.includes(exp.paymentMethod));
    upiDetails.reset(exp.date ? new Date(exp.date).toISOString().split('T')[0] : undefined);
    setForm({
      amount: exp.amount,
      category: exp.category || 'Grocery',
      subcategory: exp.subcategory || '',
      savingsGoalId: exp.savingsGoalId || '',
      date: exp.date ? new Date(exp.date).toISOString().split('T')[0] : '',
      paymentMethod: exp.paymentMethod || 'UPI',
      description: exp.description || '',
      expenseType: isM ? 'monthly' : 'daily',
      isMonthly: isM
    });
    setModalOpen(true);
  };

  const promptDelete = (id) => {
    if (!isLoggedIn) {
      setAuthPromptAction('delete an expense');
      setAuthPromptOpen(true);
      return;
    }
    setDeleteId(id);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isLoggedIn) {
      setModalOpen(false);
      setAuthPromptOpen(true);
      return;
    }

    try {
      let desc = form.description || '';
      if (form.category === 'Travel' && form.subcategory) {
        desc = desc.trim() ? `${form.subcategory} - ${desc.trim()}` : form.subcategory;
      }
      if (form.category === 'Savings Goal' && form.savingsGoalId) {
        const goal = savingsGoals.find((g) => g._id === form.savingsGoalId);
        const goalName = goal ? goal.name : '';
        desc = desc.trim() ? `Savings Goal: ${goalName} - ${desc.trim()}` : `Savings Goal: ${goalName}`;
      }

      const payload = {
        ...form,
        description: desc,
        subcategory: form.subcategory || '',
        savingsGoalId: form.savingsGoalId || '',
        isMonthly: form.expenseType === 'monthly'
      };

      // UPI reference details: only sent when the user filled something in and the expense has no UPI link yet
      if (form.paymentMethod === 'UPI' && !linkedUpiId) {
        const upiPayload = upiDetails.payload();
        if (upiPayload) {
          if (!upiDetails.validate()) { notify('Please correct the UPI details', 'warning'); return; }
          payload.upi = upiPayload;
        }
      }

      // Shows the duplicate warning / field errors from the server and keeps the form open
      const handleUpiFailure = async (res, fallback) => {
        const err = await errorFromResponse(res, fallback);
        if (upiDetails.applyError(err)) {
          notify(err.isDuplicate ? 'That UPI reference is already recorded' : 'Please correct the UPI details', 'warning');
        } else {
          notify(err.message || fallback, 'error');
        }
      };

      const finishReceipt = async (saved) => {
        if (!payload.upi || !upiDetails.upi.receipt) return;
        const r = await upiDetails.afterSave(saved.upiTransactionId);
        if (!r.ok) notify(`Expense saved, but the receipt could not be uploaded: ${r.message}`, 'warning');
      };

      if (editingId) {
        // Edit expense
        const res = await fetch(`/api/expenses/${editingId}`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const saved = await res.json().catch(() => ({}));
          await finishReceipt(saved);
          notify('Expense updated successfully!');
          setModalOpen(false);
          fetchExpenses();
        } else {
          await handleUpiFailure(res, 'Failed to update expense');
        }
      } else {
        // Create expense
        const res = await fetch('/api/expenses', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const saved = await res.json().catch(() => ({}));
          await finishReceipt(saved);
          if (form.category === 'Savings Goal' && form.savingsGoalId) {
            try {
              const cRes = await fetch(`/api/savings/${form.savingsGoalId}/contributions`, {
                method: 'POST',
                headers: getAuthHeaders(),
                body: JSON.stringify({ amount: Number(form.amount), note: 'Expense contribution', date: form.date }),
              });
              if (cRes.ok) notify('Contribution added to the selected savings goal.', 'success');
              else notify('Expense saved, but the savings goal contribution could not be added.', 'warning');
            } catch {
              notify('Expense saved, but the savings goal contribution could not be added.', 'warning');
            }
          }
          notify(saved.archivedMonth
            ? 'Saved to your Monthly History (it belongs to a past month)'
            : form.expenseType === 'monthly' ? 'Monthly expense recorded!' : 'Daily expense logged successfully!');
          setModalOpen(false);
          fetchExpenses();
        } else {
          await handleUpiFailure(res, 'Failed to add expense');
        }
      }
    } catch {
      notify('An error occurred', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      const res = await fetch(`/api/expenses/${deleteId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        notify('Expense deleted');
        setDeleteId(null);
        fetchExpenses();
      } else {
        notify('Failed to delete expense', 'error');
      }
    } catch {
      notify('Error deleting expense', 'error');
    }
  };

  // Filtered & Sorted list
  const filteredExpenses = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(now.getDate() - 7);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    return expenses
      .filter((e) => {
        const matchesCat = selectedCategory === 'ALL' || e.category === selectedCategory;
        const matchesMethod = selectedMethod === 'ALL' || e.paymentMethod === selectedMethod;
        const query = searchQuery.toLowerCase().trim();
        const matchesQuery =
          !query ||
          (e.description && e.description.toLowerCase().includes(query)) ||
          (e.category && e.category.toLowerCase().includes(query)) ||
          (e.paymentMethod && e.paymentMethod.toLowerCase().includes(query));

        let matchesDate = true;
        if (dateFilter !== 'ALL' && e.date) {
          const d = new Date(e.date);
          const dStr = !isNaN(d.getTime()) ? d.toISOString().split('T')[0] : '';
          if (dateFilter === 'today') matchesDate = dStr === todayStr;
          else if (dateFilter === '7d') matchesDate = !isNaN(d.getTime()) && d >= sevenDaysAgo;
          else if (dateFilter === 'month') {
            matchesDate = !isNaN(d.getTime()) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
          } else if (dateFilter === 'custom' && customFilterDate) {
            matchesDate = dStr === customFilterDate;
          }
        } else if (dateFilter !== 'ALL' && !e.date) {
          matchesDate = false;
        }

        return matchesCat && matchesMethod && matchesQuery && matchesDate;
      })
      .sort((a, b) => {
        if (sortBy === 'date-desc') return new Date(b.date) - new Date(a.date);
        if (sortBy === 'date-asc') return new Date(a.date) - new Date(b.date);
        if (sortBy === 'amount-desc') return Number(b.amount || 0) - Number(a.amount || 0);
        if (sortBy === 'amount-asc') return Number(a.amount || 0) - Number(b.amount || 0);
        return 0;
      });
  }, [expenses, searchQuery, selectedCategory, selectedMethod, sortBy, dateFilter, customFilterDate]);

  // Split into Daily Expenses vs Monthly Expenses
  const dailyExpenses = useMemo(() => {
    return filteredExpenses.filter(e => {
      if (e.expenseType) return e.expenseType === 'daily';
      if (e.isMonthly !== undefined) return !e.isMonthly;
      return true; // Default to daily
    });
  }, [filteredExpenses]);

  const monthlyExpenses = useMemo(() => {
    return filteredExpenses.filter(e => {
      if (e.expenseType) return e.expenseType === 'monthly';
      return e.isMonthly === true;
    });
  }, [filteredExpenses]);

  const totalFiltered = filteredExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const totalDaily = dailyExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const totalMonthly = monthlyExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);

  const categoryBreakdown = useMemo(() => {
    const map = {};
    filteredExpenses.forEach((e) => {
      const key = e.category || 'Others';
      map[key] = (map[key] || 0) + Number(e.amount || 0);
    });
    const total = Object.values(map).reduce((a, b) => a + b, 0) || 1;
    const colors = ['#E9A0A0', '#F0B45A', '#5B9BD5', '#26834F', '#8E7CC3', '#174C37', '#9BB7A4'];
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name, amount], i) => ({ name, amount, pct: Math.round((amount / total) * 100), color: colors[i % colors.length] }));
  }, [filteredExpenses]);

  const recentExpensesMobile = useMemo(() => {
    return [...filteredExpenses]
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
      .slice(0, 4);
  }, [filteredExpenses]);

  // Helper renderer for an expense table
  const renderExpenseTable = (list, typeName, onAddClick) => {
    if (list.length === 0) {
      return (
        <div style={{ padding: '36px 20px', textAlign: 'center' }}>
          <EmptyState
            icon={Receipt}
            title={`No ${typeName.toLowerCase()} recorded`}
            description={`Log your ${typeName.toLowerCase()} details to track them separately.`}
            action={
              <button className="btn btn-primary" onClick={onAddClick} style={{ gap: 6 }}>
                <Plus size={16} />
                <span>Add {typeName}</span>
              </button>
            }
          />
        </div>
      );
    }

    return (
      <>
        <div className="table-wrapper desktop-only" style={{ border: 'none', borderRadius: 0 }}>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Description</th>
                <th>Method</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th style={{ textAlign: 'center', width: 80 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((exp) => {
                const catColor = CATEGORY_COLORS[exp.category] || 'var(--primary-color)';
                return (
                  <tr key={exp._id}>
                    <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                      {formatDate(exp.date)}
                    </td>
                    <td>
                      <span
                        className="badge"
                        style={{
                          backgroundColor: `${catColor}15`,
                          color: catColor,
                          border: `1px solid ${catColor}30`,
                          fontSize: '0.74rem'
                        }}
                      >
                        {exp.category}
                      </span>
                    </td>
                    <td style={{ fontWeight: 500, fontSize: '0.85rem' }}>
                      {exp.description || <span style={{ color: 'var(--text-muted)' }}>-</span>}
                    </td>
                    <td>
                      <span className="badge badge-neutral" style={{ fontSize: '0.72rem' }}>
                        <CreditCard size={11} /> {exp.paymentMethod || 'Cash'}
                      </span>
                      {exp.upiTransactionId && (
                        <Link to={`/upi-transactions?open=${exp.upiTransactionId}`} title="UPI reference linked: view" style={{ marginLeft: 6, color: 'var(--primary-color)', verticalAlign: 'middle' }}>
                          <Link2 size={13} />
                        </Link>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--danger-color)', whiteSpace: 'nowrap' }}>
                      -{formatINR(exp.amount)}
                    </td>
                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <button
                        className="btn btn-ghost"
                        style={{ padding: 6, minHeight: 0 }}
                        onClick={() => openEditModal(exp)}
                        title="Edit"
                      >
                        <Edit2 size={15} color="var(--primary-color)" />
                      </button>
                      <button
                        className="btn btn-ghost"
                        style={{ padding: 6, minHeight: 0 }}
                        onClick={() => promptDelete(exp._id)}
                        title="Delete"
                      >
                        <Trash2 size={15} color="var(--danger-color)" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Touch-Friendly Expense Cards */}
        <div className="mobile-only mobile-cards-list">
          {list.map((exp) => {
            const catColor = CATEGORY_COLORS[exp.category] || 'var(--primary-color)';
            return (
              <div key={exp._id} className="mobile-tx-card">
                <div className="mobile-tx-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="mobile-tx-title">
                      {exp.description || exp.category}
                    </div>
                    <div className="mobile-tx-sub">{formatDate(exp.date)}</div>
                  </div>
                  <div className="mobile-tx-amount" style={{ color: 'var(--danger-color)' }}>
                    -{formatINR(exp.amount)}
                  </div>
                </div>

                <div className="mobile-tx-footer">
                  <div className="mobile-tx-badges">
                    <span
                      className="badge"
                      style={{
                        backgroundColor: `${catColor}15`,
                        color: catColor,
                        border: `1px solid ${catColor}30`,
                        fontSize: '0.7rem',
                      }}
                    >
                      {exp.category}
                    </span>
                    <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>
                      <CreditCard size={10} /> {exp.paymentMethod || 'Cash'}
                    </span>
                    {exp.upiTransactionId && (
                      <Link
                        to={`/upi-transactions?open=${exp.upiTransactionId}`}
                        title="UPI reference linked: view"
                        style={{ color: 'var(--primary-color)', display: 'inline-flex', alignItems: 'center' }}
                      >
                        <Link2 size={13} />
                      </Link>
                    )}
                  </div>

                  <div className="mobile-tx-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '5px 9px', minHeight: 0, fontSize: '0.74rem', borderRadius: 8 }}
                      onClick={() => openEditModal(exp)}
                      aria-label="Edit expense"
                    >
                      <Edit2 size={13} color="var(--primary-color)" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '5px 9px', minHeight: 0, fontSize: '0.74rem', borderRadius: 8 }}
                      onClick={() => promptDelete(exp._id)}
                      aria-label="Delete expense"
                    >
                      <Trash2 size={13} color="var(--danger-color)" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  };

  return (
    <Layout title="Expenses (Daily & Monthly) - RupeeRise">
      <div className="dashboard-grid">
        <PageHeader
          title="Expenses & Transactions"
          description="Manage your day-to-day purchases and monthly recurring commitments in dedicated views."
          actions={
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Link to="/reports" className="btn btn-secondary">
                <Camera size={18} />
                <span>Scan Receipt</span>
              </Link>
              <input
                ref={upiShotRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/bmp,image/gif"
                onChange={handleUpiScreenshot}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => upiShotRef.current?.click()}
                title="Import a UPI payment screenshot. The expense is saved automatically."
              >
                <Sparkles size={16} />
                <span>Import UPI Screenshot</span>
              </button>
              <button className="btn btn-secondary" onClick={openAddDailyModal} style={{ gap: 6 }}>
                <Plus size={16} />
                <span>+ Daily Expense</span>
              </button>
              <button className="btn btn-primary" onClick={openAddMonthlyModal} style={{ gap: 6 }}>
                <Plus size={16} />
                <span>+ Monthly Expense</span>
              </button>
            </div>
          }
        />

        {/* Guest Mode Notice Banner */}
        {!isLoggedIn && (
          <div
            style={{
              padding: '12px 18px',
              borderRadius: 12,
              background: 'rgba(53, 94, 59, 0.08)',
              border: '1px solid rgba(53, 94, 59, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  background: 'var(--color-primary, #355E3B)',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Sparkles size={18} />
              </div>
              <div>
                <strong style={{ color: 'var(--color-forest, #1F3328)', fontSize: '0.88rem' }}>
                  Guest Explorer Mode
                </strong>
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted, #5f7566)' }}>
                  Sign in or create an account to save and track your daily and monthly expenses securely.
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: '0.8rem', padding: '6px 14px', height: 'auto' }}
                onClick={() => navigate('/login')}
              >
                Sign In
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ fontSize: '0.8rem', padding: '6px 14px', height: 'auto' }}
                onClick={() => navigate('/register')}
              >
                Create Account
              </button>
            </div>
          </div>
        )}

        {/* Top Summary Cards */}
        <div className="mobile-summary-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
          {/* Overall Total */}
          <div className="glass-card" style={{ padding: '16px 20px' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600, textTransform: 'uppercase' }}>
              Total Expenses
            </span>
            <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--danger-color)', marginTop: 4 }}>
              {formatINR(totalFiltered)}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Across {filteredExpenses.length} total transaction(s)
            </div>
          </div>

          {/* Daily Expenses Side Summary */}
          <div
            className="glass-card"
            style={{
              padding: '16px 20px',
              borderLeft: '4px solid #355E3B',
              cursor: 'pointer',
              background: viewMode === 'daily' ? 'rgba(53, 94, 59, 0.05)' : 'var(--card-bg)'
            }}
            onClick={() => setViewMode(viewMode === 'daily' ? 'both' : 'daily')}
            title="Click to toggle Daily Expenses view"
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--color-primary)', fontWeight: 700, textTransform: 'uppercase' }}>
                📅 Daily Expenses
              </span>
              <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>
                {dailyExpenses.length} items
              </span>
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--color-forest)', marginTop: 4 }}>
              {formatINR(totalDaily)}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Day-to-day shopping, fuel & food
            </div>
          </div>

          {/* Monthly Expenses Side Summary */}
          <div
            className="glass-card"
            style={{
              padding: '16px 20px',
              borderLeft: '4px solid #3D8B50',
              cursor: 'pointer',
              background: viewMode === 'monthly' ? 'rgba(61, 139, 80, 0.05)' : 'var(--card-bg)'
            }}
            onClick={() => setViewMode(viewMode === 'monthly' ? 'both' : 'monthly')}
            title="Click to toggle Monthly Expenses view"
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.78rem', color: '#3D8B50', fontWeight: 700, textTransform: 'uppercase' }}>
                🗓️ Monthly Expenses
              </span>
              <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>
                {monthlyExpenses.length} items
              </span>
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--color-forest)', marginTop: 4 }}>
              {formatINR(totalMonthly)}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Rent, EMIs, utilities & subscriptions
            </div>
          </div>
        </div>

        {/* Mobile Premium Overview (matches approved reference) */}
        <div className="rr-mobile-only rr-exp-mobile-overview">
          <div className="rr-exp-tabs">
            <button type="button" className={`rr-exp-tab${viewMode === 'daily' ? ' active' : ''}`} onClick={() => setViewMode('daily')}>This Month</button>
            <button type="button" className={`rr-exp-tab${viewMode === 'monthly' ? ' active' : ''}`} onClick={() => setViewMode('monthly')}>Monthly Bills</button>
            <button type="button" className={`rr-exp-tab${viewMode === 'both' ? ' active' : ''}`} onClick={() => setViewMode('both')}>All</button>
          </div>

          <div className="rr-exp-summary-card">
            <div>
              <span className="rr-exp-summary-label">Total Expenses</span>
              <strong>{formatINR(totalFiltered)}</strong>
              <span className="rr-exp-summary-sub">Across {filteredExpenses.length} transaction(s)</span>
            </div>
            <span className="rr-exp-summary-icon">🧾</span>
          </div>

          {categoryBreakdown.length > 0 && (() => {
            let acc = 0;
            const stops = categoryBreakdown.map((c) => {
              const start = acc;
              acc += c.pct;
              return `${c.color} ${start}% ${acc}%`;
            }).join(', ');
            return (
              <div className="rr-exp-overview">
                <div className="rr-exp-split">
                  <div className="rr-exp-donut" style={{ background: `conic-gradient(${stops})` }}>
                    <div className="rr-donut-center">
                      <strong>{formatINR(totalFiltered)}</strong>
                      <span>Total</span>
                    </div>
                  </div>
                  <div className="rr-exp-legend">
                    {categoryBreakdown.map((c) => (
                      <div key={c.name} className="rr-cat-row">
                        <span className="rr-cat-dot" style={{ background: c.color }} />
                        <span className="rr-cat-name">{c.name}</span>
                        <span className="rr-cat-pct">{c.pct}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {recentExpensesMobile.length > 0 && (
            <div className="rr-exp-recent">
              <div className="rr-card-head">
                <h3>Recent Expenses</h3>
                <Link to="/reports" className="rr-view-all">View All →</Link>
              </div>
              {recentExpensesMobile.map((e) => (
                <div key={e._id || `${e.date}-${e.amount}`} className="rr-recent-row">
                  <span className="rr-recent-icon" style={{ background: `${(CATEGORY_COLORS && CATEGORY_COLORS[e.category]) || '#DDE8DC'}22`, color: 'var(--rr-forest)' }}>
                    {(e.category || 'O').slice(0, 1)}
                  </span>
                  <div className="rr-recent-info">
                    <strong>{e.category || 'Others'}</strong>
                    <span>{e.description || e.paymentMethod || 'Expense'}</span>
                  </div>
                  <span className="rr-recent-amt">-{formatINR(e.amount || 0)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* View Switcher Pill & Filters */}
        <div className="glass-card" style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
            {/* Two-Side Segmented View Switcher */}
            <div
              className="mobile-filter-scroll"
              style={{
                display: 'inline-flex',
                background: 'var(--bg-main, #f6faf2)',
                padding: 4,
                borderRadius: 12,
                border: '1px solid var(--border-color, #d1e2cb)',
                gap: 4
              }}
            >
              <button
                type="button"
                style={{
                  padding: '7px 14px',
                  borderRadius: 9,
                  border: 'none',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: viewMode === 'both' ? 'var(--color-primary, #355E3B)' : 'transparent',
                  color: viewMode === 'both' ? '#ffffff' : 'var(--color-forest, #1F3328)',
                  transition: 'all 0.2s ease'
                }}
                onClick={() => setViewMode('both')}
              >
                ↔️ Two-Side View
              </button>

              <button
                type="button"
                style={{
                  padding: '7px 14px',
                  borderRadius: 9,
                  border: 'none',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: viewMode === 'daily' ? 'var(--color-primary, #355E3B)' : 'transparent',
                  color: viewMode === 'daily' ? '#ffffff' : 'var(--color-forest, #1F3328)',
                  transition: 'all 0.2s ease'
                }}
                onClick={() => setViewMode('daily')}
              >
                📅 Daily Expenses ({dailyExpenses.length})
              </button>

              <button
                type="button"
                style={{
                  padding: '7px 14px',
                  borderRadius: 9,
                  border: 'none',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: viewMode === 'monthly' ? 'var(--color-primary, #355E3B)' : 'transparent',
                  color: viewMode === 'monthly' ? '#ffffff' : 'var(--color-forest, #1F3328)',
                  transition: 'all 0.2s ease'
                }}
                onClick={() => setViewMode('monthly')}
              >
                🗓️ Monthly Expenses ({monthlyExpenses.length})
              </button>
            </div>

            {/* Quick Search */}
            <div style={{ position: 'relative', minWidth: 240, flex: '1 1 200px' }}>
              <Search
                size={16}
                style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                className="form-control"
                placeholder="Search description, category..."
                style={{ paddingLeft: 36, paddingRight: 10, fontSize: '0.84rem' }}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          {/* Filters Row */}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 14 }}>
            <div style={{ minWidth: 150 }}>
              <select
                className="form-control"
                style={{ fontSize: '0.82rem' }}
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
              >
                <option value="ALL">All Categories</option>
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 140 }}>
              <select
                className="form-control"
                style={{ fontSize: '0.82rem' }}
                value={selectedMethod}
                onChange={(e) => setSelectedMethod(e.target.value)}
              >
                <option value="ALL">All Methods</option>
                {[...PAYMENT_METHODS, ...LEGACY_PAYMENT_METHODS].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 160 }}>
              <select
                className="form-control"
                style={{ fontSize: '0.82rem' }}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="date-desc">Date (Newest first)</option>
                <option value="date-asc">Date (Oldest first)</option>
                <option value="amount-desc">Amount (High to Low)</option>
                <option value="amount-asc">Amount (Low to High)</option>
              </select>
            </div>

            <div className="mobile-only" style={{ minWidth: 140, flex: '1 1 130px' }}>
              <select
                className="form-control"
                style={{ fontSize: '0.82rem' }}
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter by date"
              >
                <option value="ALL">All Dates</option>
                <option value="today">Today</option>
                <option value="7d">Last 7 Days</option>
                <option value="month">This Month</option>
                <option value="custom">Specific Date</option>
              </select>
            </div>

            {dateFilter === 'custom' && (
              <div className="mobile-only" style={{ minWidth: 150, flex: '1 1 140px' }}>
                <input
                  type="date"
                  className="form-control"
                  style={{ fontSize: '0.82rem' }}
                  value={customFilterDate}
                  onChange={(e) => setCustomFilterDate(e.target.value)}
                  aria-label="Choose specific date"
                />
              </div>
            )}
          </div>
        </div>

        {/* ------------------------------------------------------------- */}
        {/* TWO-SIDE DUAL VIEW OR FOCUSED TABS                            */}
        {/* ------------------------------------------------------------- */}
        {viewMode === 'both' ? (
          <div
            className="expenses-dual-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))',
              gap: 20,
              alignItems: 'start'
            }}
          >
            {/* SIDE 1: DAILY EXPENSES */}
            <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '16px 20px',
                  background: 'rgba(53, 94, 59, 0.05)',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8
                }}
              >
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: 'var(--color-forest)' }}>
                    📅 Daily Expenses
                  </h3>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    Total: <strong>{formatINR(totalDaily)}</strong> ({dailyExpenses.length} items)
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: '0.78rem', padding: '6px 12px', height: 'auto' }}
                  onClick={openAddDailyModal}
                >
                  <Plus size={14} />
                  <span>Add Daily</span>
                </button>
              </div>

              {renderExpenseTable(dailyExpenses, 'Daily Expense', openAddDailyModal)}
            </div>

            {/* SIDE 2: MONTHLY EXPENSES */}
            <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '16px 20px',
                  background: 'rgba(61, 139, 80, 0.05)',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8
                }}
              >
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: 'var(--color-forest)' }}>
                    🗓️ Monthly Expenses
                  </h3>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    Total: <strong>{formatINR(totalMonthly)}</strong> ({monthlyExpenses.length} items)
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ fontSize: '0.78rem', padding: '6px 12px', height: 'auto' }}
                  onClick={openAddMonthlyModal}
                >
                  <Plus size={14} />
                  <span>Add Monthly</span>
                </button>
              </div>

              {renderExpenseTable(monthlyExpenses, 'Monthly Expense', openAddMonthlyModal)}
            </div>
          </div>
        ) : viewMode === 'daily' ? (
          /* FOCUSED DAILY EXPENSES VIEW */
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              style={{
                padding: '16px 20px',
                background: 'rgba(53, 94, 59, 0.05)',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}
            >
              <div>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, color: 'var(--color-forest)' }}>
                  📅 Daily Expenses
                </h3>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Total: <strong>{formatINR(totalDaily)}</strong> ({dailyExpenses.length} items)
                </span>
              </div>
              <button className="btn btn-primary" onClick={openAddDailyModal}>
                <Plus size={16} />
                <span>Add Daily Expense</span>
              </button>
            </div>
            {renderExpenseTable(dailyExpenses, 'Daily Expense', openAddDailyModal)}
          </div>
        ) : (
          /* FOCUSED MONTHLY EXPENSES VIEW */
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              style={{
                padding: '16px 20px',
                background: 'rgba(61, 139, 80, 0.05)',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}
            >
              <div>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, color: 'var(--color-forest)' }}>
                  🗓️ Monthly Expenses
                </h3>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Total: <strong>{formatINR(totalMonthly)}</strong> ({monthlyExpenses.length} items)
                </span>
              </div>
              <button className="btn btn-primary" onClick={openAddMonthlyModal}>
                <Plus size={16} />
                <span>Add Monthly Expense</span>
              </button>
            </div>
            {renderExpenseTable(monthlyExpenses, 'Monthly Expense', openAddMonthlyModal)}
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------- */}
      {/* ADD / EDIT EXPENSE MODAL WITH DUAL TYPE SELECTION              */}
      {/* ------------------------------------------------------------- */}
      <Modal
        isOpen={modalOpen}
        onClose={() => { setModalOpen(false); setOcrConfirm(null); }}
        title={
          editingId
            ? form.expenseType === 'monthly' ? 'Edit Monthly Expense' : 'Edit Daily Expense'
            : ocrConfirm ? 'Confirm UPI Payment' : form.expenseType === 'monthly' ? 'Add Monthly Expense' : 'Add Daily Expense'
        }
      >
        <form onSubmit={handleSubmit}>
          {ocrConfirm && !editingId && (
            <div style={{
              marginBottom: 14,
              padding: '10px 12px',
              borderRadius: 10,
              background: ocrConfirm.possibleDuplicate ? 'rgba(245, 158, 11, 0.12)' : 'var(--primary-light)',
              border: `1px solid ${ocrConfirm.possibleDuplicate ? 'rgba(245, 158, 11, 0.4)' : 'var(--border-color)'}`,
              fontSize: '0.82rem',
            }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                {ocrConfirm.possibleDuplicate ? 'Possible duplicate transaction' : 'Please confirm the payment amount'}
              </div>
              <div style={{ color: 'var(--text-muted)', marginBottom: 6 }}>
                {ocrConfirm.message}
              </div>
              {Array.isArray(ocrConfirm.amountCandidates) && ocrConfirm.amountCandidates.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                  {ocrConfirm.amountCandidates.map((cand) => (
                    <button
                      key={cand}
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '4px 10px', minHeight: 0, fontSize: '0.78rem' }}
                      onClick={() => setForm((f) => ({ ...f, amount: String(cand) }))}
                    >
                      Use ₹{cand}
                    </button>
                  ))}
                </div>
              )}
              {ocrConfirm.merchantSuggestion?.subcategories?.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4 }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Suggested subcategory:</span>
                  {ocrConfirm.merchantSuggestion.subcategories.map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      className={form.subcategory === sub ? 'btn btn-primary' : 'btn btn-secondary'}
                      style={{ padding: '3px 10px', minHeight: 0, fontSize: '0.75rem' }}
                      onClick={() => setForm((f) => ({ ...f, category: ocrConfirm.merchantSuggestion.suggestedCategory || f.category, subcategory: sub }))}
                    >
                      {sub}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* Side / Type Selection Toggle */}
          <div style={{ marginBottom: 18 }}>
            <label className="form-label" style={{ marginBottom: 6, display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>
              Expense Side / Allocation
            </label>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                background: 'var(--bg-main, #f6faf2)',
                padding: 4,
                borderRadius: 10,
                border: '1px solid var(--border-color, #d1e2cb)'
              }}
            >
              <button
                type="button"
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: 'none',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: form.expenseType === 'daily' ? 'var(--color-primary, #355E3B)' : 'transparent',
                  color: form.expenseType === 'daily' ? '#ffffff' : 'var(--color-forest, #1F3328)',
                  transition: 'all 0.2s ease',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6
                }}
                onClick={() => setForm({ ...form, expenseType: 'daily', isMonthly: false, category: 'Grocery', subcategory: '', savingsGoalId: '' })}
              >
                <span>📅 Daily Expense</span>
              </button>

              <button
                type="button"
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: 'none',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: form.expenseType === 'monthly' ? 'var(--color-primary, #355E3B)' : 'transparent',
                  color: form.expenseType === 'monthly' ? '#ffffff' : 'var(--color-forest, #1F3328)',
                  transition: 'all 0.2s ease',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6
                }}
                onClick={() => setForm({ ...form, expenseType: 'monthly', isMonthly: true, category: 'Rent', subcategory: '', savingsGoalId: '' })}
              >
                <span>🗓️ Monthly Expense</span>
              </button>
            </div>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-muted, #5f7566)', marginTop: 4, display: 'block' }}>
              {form.expenseType === 'monthly'
                ? 'Adds to your Monthly Expenses side (Rent, EMIs, utilities & recurring budget commitments).'
                : 'Adds to your Daily Expenses side (day-to-day purchases, groceries, fuel & dining).'}
            </span>
          </div>

          <div className="form-group">
            <label className="form-label">Amount (₹) *</label>
            <input
              type="number"
              step="0.01"
              required
              min="0.01"
              placeholder="0.00"
              className="form-control"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="form-label">Category *</label>
            <select
              className="form-control"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              {form.expenseType === 'monthly' ? (
                <>
                  <optgroup label="Monthly Commitments">
                    {MONTHLY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Other Categories">
                    {DAILY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </optgroup>
                </>
              ) : (
                <>
                  <optgroup label="Daily Categories">
                    {DAILY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Monthly / Fixed Categories">
                    {MONTHLY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </optgroup>
                </>
              )}
            </select>
          </div>

          {form.category === 'Travel' && (
            <div className="form-group">
              <label className="form-label">Travel Subcategory</label>
              <select
                className="form-control"
                value={form.subcategory}
                onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
              >
                <option value="">Select subcategory</option>
                {TRAVEL_SUBCATEGORIES.map((sc) => (
                  <option key={sc} value={sc}>{sc}</option>
                ))}
              </select>
            </div>
          )}

          {form.category === 'Savings Goal' && (
            <div className="form-group">
              <label className="form-label">Savings Goal</label>
              <select
                className="form-control"
                value={form.savingsGoalId}
                onChange={(e) => setForm({ ...form, savingsGoalId: e.target.value })}
              >
                <option value="">Select a savings goal</option>
                {savingsGoals.map((g) => (
                  <option key={g._id} value={g._id}>{g.name}</option>
                ))}
              </select>
              {savingsGoals.length === 0 && (
                <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
                  No savings goals yet. Create one on the Savings Goals page.
                </p>
              )}
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Date *</label>
            <input
              type="date"
              required
              className="form-control"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>

          <PaymentMethodFields
            method={form.paymentMethod}
            onMethodChange={(m) => setForm({ ...form, paymentMethod: m })}
            details={upiDetails}
            direction="outgoing"
            amount={form.amount}
            includeLegacy={editingLegacyMethod}
            linkedUpiId={linkedUpiId}
          />

          <div className="form-group">
            <label className="form-label">Description (Optional)</label>
            <input
              type="text"
              placeholder={form.expenseType === 'monthly' ? 'e.g. 2BHK Apartment Rent or Jio Fiber' : 'e.g. Supermarket grocery or petrol'}
              className="form-control"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 22 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
              {editingId ? 'Save Changes' : form.expenseType === 'monthly' ? 'Record Monthly Expense' : 'Record Daily Expense'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Confirm Deletion"
        maxWidth={420}
      >
        <p style={{ marginBottom: 20, color: 'var(--text-color)', lineHeight: 1.5 }}>
          Are you sure you want to permanently delete this expense? This action cannot be undone.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="btn btn-secondary" onClick={() => setDeleteId(null)}>
            Cancel
          </button>
          <button className="btn btn-danger" onClick={handleDelete}>
            Delete Expense
          </button>
        </div>
      </Modal>

      {/* Auth Prompt Modal for Guests */}
      <AuthPromptModal
        isOpen={authPromptOpen}
        onClose={() => setAuthPromptOpen(false)}
        actionName={authPromptAction}
      />
    </Layout>
  );
}
