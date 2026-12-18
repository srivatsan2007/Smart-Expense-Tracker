import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

const Bills = lazy(() => import('./pages/Bills.jsx'));
const Calendar = lazy(() => import('./pages/Calendar.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Expenses = lazy(() => import('./pages/Expenses.jsx'));
const History = lazy(() => import('./pages/History.jsx'));
const SharedStatement = lazy(() => import('./pages/SharedStatement.jsx'));
const Index = lazy(() => import('./pages/Index.jsx'));
const Login = lazy(() => import('./pages/Login.jsx'));
const QrGenerator = lazy(() => import('./pages/QrGenerator.jsx'));
const QrScanner = lazy(() => import('./pages/QrScanner.jsx'));
const Receipt = lazy(() => import('./pages/Receipt.jsx'));
const Register = lazy(() => import('./pages/PersonalDetails.jsx'));
const CreateAccount = lazy(() => import('./pages/CreateAccount.jsx'));
const VerifyOtp = lazy(() => import('./pages/VerifyOtp.jsx'));
const EmailVerified = lazy(() => import('./pages/EmailVerified.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Salary = lazy(() => import('./pages/Salary.jsx'));
const SavingsGoals = lazy(() => import('./pages/SavingsGoals.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Verify = lazy(() => import('./pages/Verify.jsx'));
const UpiTransactions = lazy(() => import('./pages/UpiTransactions.jsx'));
const Terms = lazy(() => import('./pages/Terms.jsx'));
const StatementImport = lazy(() => import('./pages/StatementImport.jsx'));

import SplashScreen from './components/SplashScreen.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import UpdatePromptModal from './components/UpdatePromptModal.jsx';

function RouteLoading() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '60vh',
      }}
    >
      <div className="loading-spinner" style={{ width: 36, height: 36 }} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SplashScreen />
      <UpdatePromptModal />
      <ErrorBoundary>
        <Suspense fallback={<RouteLoading />}>
          <Routes>
          {/* Main Clean SPA Routes */}
          <Route path="/" element={<Index />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/bills" element={<Bills />} />
          <Route path="/salary" element={<Salary />} />
          <Route path="/savings-goals" element={<SavingsGoals />} />
          <Route path="/history" element={<History />} />
          <Route path="/upi-transactions" element={<UpiTransactions />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/statement-import" element={<StatementImport />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/register/account" element={<CreateAccount />} />
          <Route path="/register/verify" element={<VerifyOtp />} />
          <Route path="/register/success" element={<EmailVerified />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/terms.html" element={<Navigate to="/terms" replace />} />
          <Route path="/qr-generator" element={<QrGenerator />} />
          <Route path="/qr-scanner" element={<QrScanner />} />
          <Route path="/receipt" element={<Receipt />} />
          {/* Public: anyone can verify a signed statement/receipt from its QR code */}
          <Route path="/verify/:docId" element={<Verify />} />
          {/* Public: a monthly statement shared through a QR code / link */}
          <Route path="/shared/:token" element={<SharedStatement />} />

          {/* Automatic Redirects from legacy .html URLs to modern clean SPA URLs */}
          <Route path="/admin" element={<Navigate to="/dashboard" replace />} />
          <Route path="/admin.html" element={<Navigate to="/dashboard" replace />} />
          <Route path="/calendar.html" element={<Navigate to="/calendar" replace />} />
          <Route path="/dashboard.html" element={<Navigate to="/dashboard" replace />} />
          <Route path="/expenses.html" element={<Navigate to="/expenses" replace />} />
          <Route path="/bills.html" element={<Navigate to="/bills" replace />} />
          <Route path="/salary.html" element={<Navigate to="/salary" replace />} />
          <Route path="/savings-goals.html" element={<Navigate to="/savings-goals" replace />} />
          <Route path="/history.html" element={<Navigate to="/history" replace />} />
          <Route path="/reports.html" element={<Navigate to="/reports" replace />} />
          <Route path="/settings.html" element={<Navigate to="/settings" replace />} />
          <Route path="/index.html" element={<Navigate to="/" replace />} />
          <Route path="/login.html" element={<Navigate to="/login" replace />} />
          <Route path="/register.html" element={<Navigate to="/register" replace />} />
          <Route path="/qr-generator.html" element={<Navigate to="/qr-generator" replace />} />
          <Route path="/qr-scanner.html" element={<Navigate to="/qr-scanner" replace />} />
          <Route path="/receipt.html" element={<Navigate to="/receipt" replace />} />

          <Route path="*" element={<Index />} />
        </Routes>
      </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
