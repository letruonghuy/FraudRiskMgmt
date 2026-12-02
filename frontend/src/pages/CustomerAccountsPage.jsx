import { useEffect, useState } from 'react';
import { ExternalLink, Lock, RefreshCw, Search, ShieldCheck, Unlock, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { formatDate, getErrorMessage } from './alertShared';

const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;

const STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'Locked', label: 'Đang bị khóa' },
  { value: 'Restricted', label: 'Hạn chế giao dịch' },
  { value: 'Active', label: 'Hoạt động bình thường' },
];

const STATUS_BADGE = {
  Active: {
    label: 'Hoạt động bình thường',
    color: '#22c55e',
    bg: 'rgba(34, 197, 94, 0.12)',
    border: 'rgba(34, 197, 94, 0.3)',
  },
  Restricted: {
    label: 'Hạn chế giao dịch',
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.13)',
    border: 'rgba(245, 158, 11, 0.35)',
  },
  Locked: {
    label: 'Đang bị khóa',
    color: '#ef4444',
    bg: 'rgba(239, 68, 68, 0.14)',
    border: 'rgba(239, 68, 68, 0.38)',
  },
};

export default function CustomerAccountsPage() {
  const [customers, setCustomers] = useState([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [unlockTarget, setUnlockTarget] = useState(null);
  const [unlockReason, setUnlockReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text }

  const queryKey = `${statusFilter}|${debouncedSearch}|${reloadKey}`;
  const loading = loadedKey !== queryKey;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;

    const params = {};
    if (statusFilter) params.status = statusFilter;
    if (debouncedSearch) params.search = debouncedSearch;

    axiosClient.get('/Customer', { params })
      .then((res) => {
        if (!active) return;
        setCustomers(Array.isArray(res.data) ? res.data : []);
        setError('');
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoadedKey(queryKey);
      });

    return () => { active = false; };
  }, [statusFilter, debouncedSearch, reloadKey, queryKey]);

  const lockedCount = customers.filter((c) => c.status === 'Locked').length;
  const restrictedCount = customers.filter((c) => c.status === 'Restricted').length;

  const handleConfirmUnlock = async (event) => {
    event.preventDefault();
    const reason = unlockReason.trim();
    if (!unlockTarget || reason.length < MIN_REASON_LENGTH || busy) return;

    setBusy(true);
    setFeedback(null);
    try {
      const res = await axiosClient.put(`/Customer/${unlockTarget.customerId}/unlock`, { reason });
      setFeedback({
        type: 'success',
        text: res.data?.message || `Đã mở khóa tài khoản ${unlockTarget.accountNumber}.`,
      });
      setUnlockTarget(null);
      setUnlockReason('');
      setReloadKey((k) => k + 1);
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fade-in">
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 16,
          flexWrap: 'wrap',
          marginBottom: 20,
        }}
      >
        <div>
          <p className="detail-eyebrow">Quản lý phong tỏa</p>
          <h1 className="page-title">Tài khoản khách hàng</h1>
          <p className="page-subtitle">
            Tra cứu nhanh theo số tài khoản hoặc trạng thái để rà soát và mở khóa kịp thời
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="sort-toggle"
            onClick={() => setStatusFilter(statusFilter === 'Locked' ? '' : 'Locked')}
            style={{
              borderColor: statusFilter === 'Locked' ? 'rgba(239, 68, 68, 0.5)' : undefined,
              color: '#fca5a5',
            }}
          >
            <Lock size={14} aria-hidden="true" />
            Đang khóa: <strong>{lockedCount}</strong>
          </button>
          <button
            type="button"
            className="sort-toggle"
            onClick={() => setStatusFilter(statusFilter === 'Restricted' ? '' : 'Restricted')}
            style={{
              borderColor: statusFilter === 'Restricted' ? 'rgba(245, 158, 11, 0.5)' : undefined,
              color: '#fcd34d',
            }}
          >
            Hạn chế: <strong>{restrictedCount}</strong>
          </button>
        </div>
      </header>

      {/* Thanh tìm kiếm & lọc */}
      <div
        style={{
          display: 'flex',
          gap: 12,
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: '14px 16px',
          borderRadius: 12,
          backgroundColor: 'rgba(15, 23, 42, 0.55)',
          border: '1px solid rgba(148, 163, 184, 0.16)',
          marginBottom: 18,
        }}
      >
        <div style={{ position: 'relative', flex: '1 1 280px' }}>
          <Search
            size={15}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              color: '#64748b',
            }}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Tìm theo số tài khoản (VD: C1098333645) hoặc tên khách hàng..."
            style={{
              width: '100%',
              padding: '9px 12px 9px 36px',
              borderRadius: 8,
              backgroundColor: 'rgba(15, 23, 42, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.22)',
              color: '#f8fafc',
              fontSize: 13.5,
            }}
          />
        </div>

        <select
          className="select-dark"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Lọc theo trạng thái tài khoản"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="sort-toggle"
          onClick={() => setReloadKey((k) => k + 1)}
          disabled={loading}
          title="Làm mới danh sách"
        >
          <RefreshCw size={14} aria-hidden="true" />
          Làm mới
        </button>
      </div>

      {feedback && (
        <p
          className={`case-message ${feedback.type === 'error' ? 'error' : 'success'}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
          style={{ marginBottom: 14 }}
        >
          {feedback.text}
        </p>
      )}

      {error && (
        <p className="case-message error" role="alert" style={{ marginBottom: 14 }}>
          {error}
        </p>
      )}

      {/* Bảng danh sách tài khoản */}
      <div
        style={{
          overflowX: 'auto',
          borderRadius: 12,
          backgroundColor: 'rgba(15, 23, 42, 0.55)',
          border: '1px solid rgba(148, 163, 184, 0.16)',
        }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
          <thead>
            <tr
              style={{
                borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
                color: '#94a3b8',
                fontSize: 11.5,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              <th style={{ textAlign: 'left', padding: '13px 16px' }}>Số tài khoản</th>
              <th style={{ textAlign: 'left', padding: '13px 16px' }}>Khách hàng</th>
              <th style={{ textAlign: 'left', padding: '13px 16px' }}>Trạng thái</th>
              <th style={{ textAlign: 'left', padding: '13px 16px' }}>Hồ sơ liên quan</th>
              <th style={{ textAlign: 'left', padding: '13px 16px' }}>Lý do / Ghi chú gần nhất</th>
              <th style={{ textAlign: 'right', padding: '13px 16px' }}>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: '#94a3b8' }}>
                  Đang tải danh sách tài khoản...
                </td>
              </tr>
            ) : customers.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: '#94a3b8' }}>
                  Không tìm thấy tài khoản nào khớp bộ lọc hiện tại.
                </td>
              </tr>
            ) : (
              customers.map((c) => {
                const badge = STATUS_BADGE[c.status] || STATUS_BADGE.Active;
                const canUnlock = c.status === 'Locked' || c.status === 'Restricted';

                return (
                  <tr
                    key={c.customerId}
                    style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}
                  >
                    <td style={{ padding: '13px 16px', fontFamily: 'monospace', fontWeight: 600, color: '#f8fafc' }}>
                      {c.accountNumber}
                    </td>
                    <td style={{ padding: '13px 16px', color: '#e2e8f0', fontWeight: 500 }}>
                      {c.fullName}
                    </td>
                    <td style={{ padding: '13px 16px' }}>
                      <span
                        className="badge"
                        style={{
                          color: badge.color,
                          backgroundColor: badge.bg,
                          borderColor: badge.border,
                        }}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td style={{ padding: '13px 16px' }}>
                      {c.lockedByCaseId ? (
                        <Link
                          className="cell-id alert-detail-link"
                          to={`/cases/${c.lockedByCaseId}`}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          #{c.lockedByCaseId} <ExternalLink size={12} aria-hidden="true" />
                        </Link>
                      ) : (
                        <span style={{ color: '#64748b' }}>—</span>
                      )}
                    </td>
                    <td style={{ padding: '13px 16px', maxWidth: 340, color: '#cbd5e1' }}>
                      {canUnlock && c.lockReason ? (
                        <div>
                          <div style={{ lineHeight: 1.4 }}>{c.lockReason}</div>
                          {c.lockedAt && (
                            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                              Áp dụng lúc {formatDate(c.lockedAt)}
                            </div>
                          )}
                        </div>
                      ) : c.unlockReason ? (
                        <div>
                          <div style={{ lineHeight: 1.4, color: '#94a3b8' }}>Mở khóa: {c.unlockReason}</div>
                          {c.unlockedAt && (
                            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                              Mở lúc {formatDate(c.unlockedAt)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: '#64748b' }}>Chưa có lịch sử khóa</span>
                      )}
                    </td>
                    <td style={{ padding: '13px 16px', textAlign: 'right' }}>
                      {canUnlock ? (
                        <button
                          type="button"
                          className="sort-toggle"
                          onClick={() => {
                            setUnlockTarget(c);
                            setUnlockReason('');
                          }}
                          style={{
                            color: '#86efac',
                            borderColor: 'rgba(34, 197, 94, 0.35)',
                            padding: '6px 12px',
                          }}
                        >
                          <Unlock size={14} aria-hidden="true" />
                          Mở khóa
                        </button>
                      ) : (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 12,
                            color: '#64748b',
                          }}
                        >
                          <ShieldCheck size={14} aria-hidden="true" /> Bình thường
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal xác nhận mở khóa tài khoản */}
      {unlockTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-unlock-modal-title"
          onClick={() => { if (!busy) setUnlockTarget(null); }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            backgroundColor: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 480,
              backgroundColor: '#0f172a',
              border: '1px solid rgba(148, 163, 184, 0.24)',
              borderRadius: 14,
              padding: 20,
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div>
                <p className="detail-eyebrow">Thao tác phê duyệt của Manager</p>
                <h2 id="quick-unlock-modal-title" style={{ margin: '4px 0 0', fontSize: 18, color: '#f8fafc' }}>
                  Mở khóa tài khoản {unlockTarget.accountNumber}
                </h2>
              </div>
              <button
                type="button"
                className="sort-toggle"
                onClick={() => setUnlockTarget(null)}
                disabled={busy}
                aria-label="Đóng"
                style={{ padding: '6px 8px' }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <p style={{ marginTop: 10, fontSize: 13.5, color: '#cbd5e1', lineHeight: 1.5 }}>
              Khách hàng <strong>{unlockTarget.fullName}</strong> ({unlockTarget.accountNumber}) sẽ được khôi phục trạng thái{' '}
              <strong>Hoạt động bình thường</strong>.
            </p>

            <form className="case-form" onSubmit={handleConfirmUnlock} style={{ marginTop: 12 }}>
              <label htmlFor="quick-unlock-reason">
                Lý do mở khóa (bắt buộc, {MIN_REASON_LENGTH}–{MAX_REASON_LENGTH} ký tự)
              </label>
              <textarea
                id="quick-unlock-reason"
                rows={3}
                maxLength={MAX_REASON_LENGTH}
                placeholder="Ví dụ: Đã liên hệ xác minh chủ tài khoản và hoàn tất đối soát..."
                value={unlockReason}
                onChange={(e) => setUnlockReason(e.target.value)}
                disabled={busy}
                required
              />
              <div className="case-form-actions" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <button
                  type="button"
                  className="sort-toggle"
                  onClick={() => setUnlockTarget(null)}
                  disabled={busy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="detail-primary-action"
                  disabled={busy || unlockReason.trim().length < MIN_REASON_LENGTH}
                >
                  <Unlock size={14} aria-hidden="true" />
                  {busy ? 'Đang mở khóa...' : 'Xác nhận mở khóa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}