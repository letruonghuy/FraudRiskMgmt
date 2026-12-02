import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import LoginPage from './pages/LoginPage';
import ChangePasswordPage from './pages/ChangePasswordPage';
import AlertListPage from './pages/AlertListPage';
import AlertDetailPage from './pages/AlertDetailPage';
import CaseListPage from './pages/CaseListPage';
import DashboardPage from './pages/DashboardPage';
import ManagerTasksPage from './pages/ManagerTasksPage';
import NotFoundPage from './pages/NotFoundPage';
import PrivateRoute from './components/PrivateRoute';
import MainLayout from './layouts/MainLayout';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { getHomePath } from './contexts/authUtils';
import CaseDetailPage from './pages/CaseDetailPage';
import AdminUsersPage from './pages/AdminUsersPage';
import AdminRiskConfigPage from './pages/AdminRiskConfigPage';
import AdminAuditLogsPage from './pages/AdminAuditLogsPage';
import CustomerAccountsPage from './pages/CustomerAccountsPage';

const ALL_ROLES = ['Officer', 'Manager'];
const EVERY_ROLE = ['Officer', 'Manager', 'Admin'];

// Trang yêu cầu đăng nhập + đã hoàn tất đổi mật khẩu tạm + đúng vai trò
function Protected({ roles = ALL_ROLES, children }) {
  const { mustChangePassword } = useAuth();

  return (
    <PrivateRoute allowedRoles={roles}>
      {mustChangePassword ? (
        <Navigate to="/change-password" replace />
      ) : (
        <MainLayout>{children}</MainLayout>
      )}
    </PrivateRoute>
  );
}

// Trang đổi mật khẩu bắt buộc: chỉ cho vào khi mustChangePassword === true
function ChangePasswordRoute({ children }) {
  const { mustChangePassword, role } = useAuth();

  return (
    <PrivateRoute allowedRoles={EVERY_ROLE}>
      {mustChangePassword ? children : <Navigate to={getHomePath(role)} replace />}
    </PrivateRoute>
  );
}

// "/" → ép đổi mật khẩu nếu đang dùng MK tạm, ngược lại về trang chủ theo vai trò
function HomeRedirect() {
  const { isAuthenticated, role, mustChangePassword } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={getHomePath(role)} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/change-password"
            element={<ChangePasswordRoute><ChangePasswordPage /></ChangePasswordRoute>}
          />

          <Route path="/alerts/:id" element={<Protected><AlertDetailPage /></Protected>} />
          <Route path="/alerts" element={<Protected><AlertListPage /></Protected>} />
          <Route path="/cases/:id" element={<Protected><CaseDetailPage /></Protected>} />
          <Route path="/cases" element={<Protected><CaseListPage /></Protected>} />
          <Route path="/customers" element={<Protected roles={['Manager']}><CustomerAccountsPage /></Protected>} />
          <Route path="/dashboard" element={<Protected roles={['Manager']}><DashboardPage /></Protected>} />
          <Route path="/dashboard/tasks" element={<Protected roles={['Manager']}><ManagerTasksPage /></Protected>} />
          <Route path="/admin/users" element={<Protected roles={['Admin']}><AdminUsersPage /></Protected>} />
          <Route path="/admin/risk-config" element={<Protected roles={['Admin']}><AdminRiskConfigPage /></Protected>} />
          <Route path="/admin/audit-logs" element={<Protected roles={['Admin']}><AdminAuditLogsPage /></Protected>} />

          <Route path="/" element={<HomeRedirect />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}