import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, CircleAlert, Eye, EyeOff, KeyRound, LogOut, ShieldCheck, Circle } from 'lucide-react';
import axiosClient from '../api/axiosClient';
import logoImg from '../assets/logo.png';
import { useAuth } from '../contexts/AuthContext';
import { getHomePath } from '../contexts/authUtils';

const MIN_PASSWORD_LEN = 8;

function checkPasswordRules(pwd) {
  return {
    minLen: pwd.length >= MIN_PASSWORD_LEN,
    hasLetter: /[A-Za-z]/.test(pwd),
    hasDigit: /\d/.test(pwd),
  };
}

function Rule({ ok, children }) {
  return (
    <span style={{ color: ok ? '#86efac' : '#94a3b8', display: 'flex', alignItems: 'center', gap: 6 }}>
      {ok ? <Check size={13} aria-hidden="true" /> : <Circle size={13} aria-hidden="true" />}
      {children}
    </span>
  );
}

export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const { user, role, completePasswordChange, logout } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const rules = checkPasswordRules(newPassword);
  const isNewValid = rules.minLen && rules.hasLetter && rules.hasDigit;
  const isMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const isDifferent = newPassword.length > 0 && newPassword !== currentPassword;
  const canSubmit = !submitting && currentPassword.length > 0 && isNewValid && isDifferent && isMatch;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;

    setError('');
    setSubmitting(true);

    try {
      const res = await axiosClient.post('/Auth/change-password', {
        currentPassword,
        newPassword,
      });
      const payload = res.data?.data || res.data;
      completePasswordChange(payload?.token);
      navigate(getHomePath(role), { replace: true });
    } catch (err) {
      const data = err.response?.data;
      const firstValidationError = Array.isArray(data?.errors) ? data.errors[0] : null;
      setError(firstValidationError || data?.message || 'Không thể đổi mật khẩu. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 44px 12px 14px',
    backgroundColor: '#111827',
    border: '1.5px solid #1f2d47',
    borderRadius: 10,
    color: '#f1f5f9',
    fontSize: 15,
    outline: 'none',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
    caretColor: '#f1f5f9',
    colorScheme: 'dark'
  };

  const eyeBtnStyle = {
    position: 'absolute',
    right: 6,
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'transparent',
    border: 0,
    color: '#94a3b8',
    cursor: 'pointer',
    padding: 8,
    display: 'grid',
    placeItems: 'center',
  };

  return (
    <main
      style={{
        minHeight: '100dvh',
        backgroundColor: 'var(--bg)',
        color: 'var(--text)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
      }}
      
    >
      <style>{`
        .cp-input:-webkit-autofill,
        .cp-input:-webkit-autofill:hover,
        .cp-input:-webkit-autofill:focus,
        .cp-input:-webkit-autofill:active,
        .cp-input:autofill,
        .cp-input:autofill:hover,
        .cp-input:autofill:focus,
        .cp-input:autofill:active {
          -webkit-box-shadow: 0 0 0 1000px #111827 inset !important;
          box-shadow: 0 0 0 1000px #111827 inset !important;
          -webkit-text-fill-color: #f1f5f9 !important;
          color: #f1f5f9 !important;
          caret-color: #f1f5f9 !important;
          color-scheme: dark;
          transition: background-color 9999s ease-in-out 0s;
        }
      `}</style>
      <div
        style={{
          width: '100%',
          maxWidth: 460,
          backgroundColor: '#0d1526',
          border: '1px solid var(--border)',
          borderRadius: 16,
          padding: '28px 28px 24px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src={logoImg} alt="FraudRiskMgmt" style={{ width: 38, height: 38, objectFit: 'contain' }} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, color: '#f8fafc' }}>
                Fraud<span style={{ color: '#f59e0b' }}>Risk</span>Mgmt
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8', letterSpacing: '1px', textTransform: 'uppercase' }}>
                Thiết lập bảo mật
              </div>
            </div>
          </div>

          <button
            type="button"
            className="sort-toggle"
            style={{ padding: '6px 10px', fontSize: 13 }}
            onClick={handleLogout}
          >
            <LogOut size={14} aria-hidden="true" />
            Đăng xuất
          </button>
        </div>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 10,
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
            marginBottom: 18,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fbbf24', fontWeight: 600, fontSize: 14 }}>
            <KeyRound size={16} aria-hidden="true" />
            Yêu cầu đổi mật khẩu tạm thời
          </div>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: '#e2e8f0', lineHeight: 1.5 }}>
            Xin chào <strong>{user?.fullName || 'nhân sự'}</strong>. Tài khoản của bạn đang sử dụng mật khẩu tạm do quản trị viên cấp. Vui lòng thiết lập mật khẩu riêng trước khi truy cập các chức năng nghiệp vụ.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              background: 'rgba(239,68,68,0.1)',
              border: '1px solid rgba(239,68,68,0.28)',
              borderRadius: 10,
              padding: '10px 12px',
              color: '#fecaca',
              fontSize: 13.5,
              marginBottom: 16,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <CircleAlert size={17} style={{ flexShrink: 0 }} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 16 }}>
            <label htmlFor="cur-pwd" style={{ display: 'block', fontSize: 13.5, color: '#94a3b8', marginBottom: 6 }}>
              Mật khẩu tạm thời hiện tại
            </label>
            <div style={{ position: 'relative' }}>
              <input
                className="cp-input"
                id="cur-pwd"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Nhập mật khẩu tạm quản trị viên đã cấp"
                value={currentPassword}
                onChange={(e) => { setCurrentPassword(e.target.value); setError(''); }}
                style={inputStyle}
                required
                autoFocus
              />
              <button
                type="button"
                style={eyeBtnStyle}
                onClick={() => setShowCurrent((v) => !v)}
                aria-label={showCurrent ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showCurrent ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <div style={{ marginBottom: 14 }}>
            <label htmlFor="new-pwd" style={{ display: 'block', fontSize: 13.5, color: '#94a3b8', marginBottom: 6 }}>
              Mật khẩu riêng mới
            </label>
            <div style={{ position: 'relative' }}>
              <input
                className="cp-input"
                id="new-pwd"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Tối thiểu 8 ký tự, gồm chữ và số"
                value={newPassword}
                onChange={(e) => { setNewPassword(e.target.value); setError(''); }}
                style={inputStyle}
                required
              />
              <button
                type="button"
                style={eyeBtnStyle}
                onClick={() => setShowNew((v) => !v)}
                aria-label={showNew ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showNew ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8, fontSize: 12.5 }}>
              <Rule ok={rules.minLen}>Ít nhất 8 ký tự</Rule>
              <Rule ok={rules.hasLetter && rules.hasDigit}>Bao gồm cả chữ cái và chữ số</Rule>
              <Rule ok={isDifferent}>Khác mật khẩu tạm thời hiện tại</Rule>
              <span style={{ fontSize: 12, color: '#94a3b8' }}>
                Khi lưu, hệ thống còn kiểm tra không trùng mật khẩu bạn dùng trước khi được cấp lại.
              </span>
            </div>
          </div>

          <div style={{ marginBottom: 20 }}>
            <label htmlFor="confirm-pwd" style={{ display: 'block', fontSize: 13.5, color: '#94a3b8', marginBottom: 6 }}>
              Xác nhận mật khẩu mới
            </label>
            <div style={{ position: 'relative' }}>
              <input
                className="cp-input"
                id="confirm-pwd"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }}
                style={inputStyle}
                required
              />
              <button
                type="button"
                style={eyeBtnStyle}
                onClick={() => setShowConfirm((v) => !v)}
                aria-label={showConfirm ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            {confirmPassword.length > 0 && !isMatch && (
              <p style={{ margin: '6px 0 0', fontSize: 12.5, color: '#fca5a5' }}>
                Mật khẩu xác nhận chưa khớp.
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="detail-primary-action"
            style={{ width: '100%', minHeight: 44, fontSize: 15 }}
          >
            {submitting ? 'Đang cập nhật...' : 'Lưu mật khẩu mới & Tiếp tục'}
          </button>
        </form>

        <div
          style={{
            marginTop: 18,
            paddingTop: 14,
            borderTop: '1px solid #1e293b',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            fontSize: 12.5,
            color: '#94a3b8',
          }}
        >
          <ShieldCheck size={15} color="#fbbf24" aria-hidden="true" />
          <span>Mật khẩu mới chỉ thuộc quyền sở hữu của cá nhân bạn</span>
        </div>
      </div>
    </main>
  );
}