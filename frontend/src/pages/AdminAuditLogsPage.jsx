import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowRight, Download, Eye, FileText,
  ScrollText, Search, ShieldCheck, SlidersHorizontal, UserCog, X,
} from 'lucide-react';
import axiosClient from '../api/axiosClient';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import { getErrorMessage } from './alertShared';

const PAGE_SIZE = 15;

const PROPOSAL_ENTITY_META = {
  label: 'Đề xuất xử lý',
  color: '#fb923c',
  bg: 'rgba(249, 115, 22, 0.16)',
  border: 'rgba(251, 146, 60, 0.42)',
};

const ENTITY_META = {
  User: {
    label: 'Tài khoản',
    color: '#a3e635',
    bg: 'rgba(132, 204, 22, 0.15)',
    border: 'rgba(163, 230, 53, 0.38)',
  },
  RiskPolicy: {
    label: 'Ngưỡng rủi ro',
    color: '#fbbf24',
    bg: 'rgba(245, 158, 11, 0.15)',
    border: 'rgba(251, 191, 36, 0.38)',
  },
  Alert: {
    label: 'Cảnh báo',
    color: '#60a5fa',
    bg: 'rgba(59, 130, 246, 0.15)',
    border: 'rgba(96, 165, 250, 0.38)',
  },
  Case: {
    label: 'Hồ sơ điều tra',
    color: '#34d399',
    bg: 'rgba(16, 185, 129, 0.15)',
    border: 'rgba(52, 211, 153, 0.38)',
  },
  Proposal: PROPOSAL_ENTITY_META,
  CaseActionProposal: PROPOSAL_ENTITY_META,
  AuditLog: {
    label: 'Nhật ký hệ thống',
    color: '#93c5fd',
    bg: 'rgba(59, 130, 246, 0.15)',
    border: 'rgba(147, 197, 253, 0.38)',
  },
};

const ACTION_LABELS = {
  // Xác thực & Tài khoản
  LoginSuccess: 'Đăng nhập thành công',
  LoginFailed: 'Đăng nhập thất bại',
  ChangePassword: 'Đổi mật khẩu cá nhân',
  CreateUser: 'Tạo tài khoản mới',
  ChangeUserRole: 'Điều chuyển vai trò',
  UpdateUserRole: 'Điều chuyển vai trò',
  LockUser: 'Khóa tài khoản',
  UnlockUser: 'Mở khóa tài khoản',
  ResetUserPassword: 'Đặt lại mật khẩu tạm',
  ResetPassword: 'Đặt lại mật khẩu tạm',

  // Ngưỡng rủi ro (Maker-Checker & Direct)
  ProposeRiskPolicy: 'Đề xuất ngưỡng rủi ro',
  ApproveRiskPolicy: 'Phê duyệt ngưỡng rủi ro',
  RejectRiskPolicy: 'Từ chối đề xuất ngưỡng',
  CancelRiskPolicyProposal: 'Hủy đề xuất ngưỡng',
  UpdateRiskPolicy: 'Cập nhật ngưỡng rủi ro',

  // Kiểm toán
  ExportAuditLogs: 'Xuất nhật ký CSV',

  // Cảnh báo & Hồ sơ điều tra
  AssignAlert: 'Phân công cảnh báo',
  AcceptAlert: 'Tiếp nhận cảnh báo',
  SubmitForApproval: 'Gửi duyệt cảnh báo',
  ApproveAlert: 'Phê duyệt cảnh báo',
  RejectAlert: 'Từ chối cảnh báo',
  ResolveAlert: 'Xử lý xong cảnh báo',
  CloseAlert: 'Đóng cảnh báo',
  CreateCase: 'Tạo hồ sơ điều tra',
  AddAlertToCase: 'Thêm cảnh báo vào hồ sơ',
  MergeAlertsToCase: 'Gộp cảnh báo vào hồ sơ',
  UnmergeAlertFromCase: 'Tách cảnh báo khỏi hồ sơ',
  InvestigateCase: 'Bắt đầu điều tra',
  AddInvestigationNote: 'Thêm ghi chú điều tra',
  AddActionProposal: 'Gửi đề xuất biện pháp',
  ProposeAction: 'Gửi đề xuất biện pháp',
  ApproveProposal: 'Phê duyệt đề xuất',
  RejectProposal: 'Từ chối đề xuất',
  CloseCase: 'Đóng hồ sơ điều tra',
};

const DIFF_LABELS = {
  alertThreshold: 'AlertThreshold',
  highConfidenceScore: 'HighConfidenceScore',
  largeAmount: 'LargeAmount',
};

function parseUtcDate(value) {
  if (!value) return null;
  const raw = String(value);
  const normalized = /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Thống nhất múi giờ UTC+7 (Việt Nam) giữa giao diện và file CSV
function formatVnDateTime(value, withSeconds = false) {
  const date = parseUtcDate(value);
  if (!date) return '—';
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const time = withSeconds
    ? `${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}:${pad(vn.getUTCSeconds())}`
    : `${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}`;
  return `${time} ${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`;
}

function getActionTitle(action) {
  return ACTION_LABELS[action] || action || 'Thao tác hệ thống';
}

function getEntityBadge(entityType) {
  return ENTITY_META[entityType] || {
    label: entityType || 'Hệ thống',
    color: '#cbd5e1',
    bg: 'rgba(148, 163, 184, 0.14)',
    border: 'rgba(148, 163, 184, 0.35)',
  };
}

function parseDetailsToRows(details) {
  if (!details) return { rows: [], rawText: '' };

  // Dạng 1: JSON diff {"alertThreshold":{"old":0.32,"new":0.30}}
  try {
    const parsed = JSON.parse(details);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rows = Object.entries(parsed)
        .filter(([, v]) => v && typeof v === 'object' && 'old' in v && 'new' in v)
        .map(([k, v]) => ({
          field: DIFF_LABELS[k] || k,
          oldVal: String(v.old),
          newVal: String(v.new),
        }));
      if (rows.length > 0) return { rows, rawText: '' };
    }
  } catch {
    // Thử parse dạng chuỗi phân tách "Field: old → new"
  }

  const parts = String(details).split('|').map((s) => s.trim()).filter(Boolean);
  const parsedRows = [];
  for (const part of parts) {
    const match = part.match(/^([^:]+):\s*(.+?)\s*(?:→|->)\s*(.+)$/);
    if (match) {
      parsedRows.push({
        field: match[1].trim(),
        oldVal: match[2].trim(),
        newVal: match[3].trim(),
      });
    }
  }

  if (parsedRows.length > 0 && parsedRows.length === parts.length) {
    return { rows: parsedRows, rawText: '' };
  }

  return { rows: [], rawText: String(details) };
}

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState([]);
  const [counts, setCounts] = useState({ all: 0, user: 0, policy: 0, ops: 0 });
  const [actors, setActors] = useState([]);
  const [actions, setActions] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState('');

  // Filters
  const [scope, setScope] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Read-only detail modal
  const [selectedLog, setSelectedLog] = useState(null);

  const seqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);


  const [summaryError, setSummaryError] = useState('');

  const fetchSummary = useCallback(async (signal) => {
    setSummaryError('');
    try {
      const res = await axiosClient.get('/admin/audit-logs/summary', {
        params: {
          actorId: actorFilter || undefined,
          action: actionFilter || undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          search: search || undefined,
        },
        signal,
      });
      const data = res.data || {};
      setCounts(data.counts || {
        all: data.all ?? 0,
        user: data.user ?? 0,
        policy: data.policy ?? 0,
        ops: data.ops ?? 0,
      });
      setActors(Array.isArray(data.actors) ? data.actors : []);
      setActions(Array.isArray(data.actions) ? data.actions : []);
    } catch (err) {
      if (err.name === 'CanceledError' || err.code === 'ERR_CANCELED') return;
      setCounts({ all: 0, user: 0, policy: 0, ops: 0 });
      setSummaryError(getErrorMessage(err));
    }
  }, [actorFilter, actionFilter, fromDate, toDate, search]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { fetchSummary(controller.signal); }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchSummary]);

  const buildParams = useCallback((overridePage) => ({
    page: overridePage ?? page,
    pageSize: PAGE_SIZE,
    scope: scope !== 'all' ? scope : undefined,
    action: actionFilter || undefined,
    actorId: actorFilter || undefined,
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    search: search || undefined,
  }), [page, scope, actionFilter, actorFilter, fromDate, toDate, search]);

  const fetchLogs = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const res = await axiosClient.get('/admin/audit-logs', { params: buildParams() });
      if (seq !== seqRef.current) return;

      const data = res.data || {};
      const total = data.totalCount || 0;
      const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if ((data.items || []).length === 0 && page > lastPage) {
        setPage(lastPage);
        return;
      }

      setLogs(Array.isArray(data.items) ? data.items : []);
      setTotalCount(total);
      setError('');
    } catch (err) {
      if (seq === seqRef.current) {
        setError(getErrorMessage(err));
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [buildParams, page]);

  useEffect(() => {
    const timer = setTimeout(() => { fetchLogs(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchLogs]);

  const handleExportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    setExportNotice('');
    try {
      const res = await axiosClient.get('/admin/audit-logs/export', {
        params: buildParams(1),
        responseType: 'blob',
      });

      const truncated = res.headers?.['x-export-truncated'] === 'true';
      const exportedCount = Number(res.headers?.['x-export-count'] || 0);

      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `audit_logs_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      if (truncated) {
        setExportNotice(
          `Lưu ý: Tệp CSV chỉ xuất tối đa 5.000 bản ghi mới nhất (trên tổng ${totalCount.toLocaleString('vi-VN')} bản ghi khớp bộ lọc). Hãy thu hẹp khoảng ngày để xuất đầy đủ.`
        );
      } else if (exportedCount > 0) {
        setExportNotice(`Đã xuất thành công ${exportedCount.toLocaleString('vi-VN')} bản ghi ra tệp CSV (múi giờ UTC+7).`);
      }

      fetchSummary();
      fetchLogs();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setActorFilter('');
    setActionFilter('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const hasFilter = Boolean(searchInput || actorFilter || actionFilter || fromDate || toDate);
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const selectedDetails = selectedLog ? parseDetailsToRows(selectedLog.details) : { rows: [], rawText: '' };

  return (
    <div className="fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Nhật ký kiểm toán hệ thống</h1>
          <p className="page-subtitle">
            Truy vết mọi hoạt động xác thực, phân quyền, điều chỉnh ngưỡng rủi ro và quyết định xử lý nghiệp vụ
          </p>
        </div>
      </div>

      {/* Hàng tab phân nhóm + nút Xuất CSV nằm ngang hàng */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 14,
        }}
      >
        <div
          className="scope-tabs"
          role="group"
          aria-label="Nhóm nhật ký kiểm toán"
          style={{ marginBottom: 0 }}
        >
          <button
            type="button"
            className={`scope-tab ${scope === 'all' ? 'active' : ''}`}
            onClick={() => { setScope('all'); setPage(1); }}
          >
            Tất cả nhật ký
            <span className="scope-count">{counts.all}</span>
          </button>

          <button
            type="button"
            className={`scope-tab ${scope === 'user' ? 'active' : ''}`}
            onClick={() => { setScope('user'); setPage(1); }}
          >
            <UserCog size={14} aria-hidden="true" />
            Tài khoản &amp; Đăng nhập
            <span className="scope-count">{counts.user}</span>
          </button>

          <button
            type="button"
            className={`scope-tab ${scope === 'policy' ? 'active' : ''}`}
            onClick={() => { setScope('policy'); setPage(1); }}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            Ngưỡng rủi ro
            <span className="scope-count">{counts.policy}</span>
          </button>

          <button
            type="button"
            className={`scope-tab ${scope === 'ops' ? 'active' : ''}`}
            onClick={() => { setScope('ops'); setPage(1); }}
          >
            
            <ShieldCheck size={14} aria-hidden="true" />
            Nghiệp vụ &amp; Hệ thống
            <span className="scope-count">{counts.ops}</span>
          </button>
        </div>

        <button
          type="button"
          className="sort-toggle"
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          onClick={handleExportCsv}
          disabled={exporting || totalCount === 0}
          title="Xuất danh sách nhật ký theo bộ lọc hiện tại ra file CSV"
        >
          <Download size={14} aria-hidden="true" />
          {exporting ? 'Đang xuất...' : 'Xuất CSV'}
        </button>
      </div>
{exportNotice && (
        <p className="case-message success" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1 }}>{exportNotice}</span>
          <button
            type="button"
            onClick={() => setExportNotice('')}
            aria-label="Đóng thông báo"
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex', padding: 2 }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </p>
      )}

      {/* Thanh công cụ lọc thu gọn trên 1 hàng */}
      <div
        className="toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div
          className="toolbar-left"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            flex: '1 1 auto',
            minWidth: 0,
          }}
        >
          <label
            className="search-box"
            style={{ width: 190, minWidth: 150, flex: '1 1 160px', maxWidth: 220 }}
          >
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="Tìm lý do, chi tiết, #ID..."
              aria-label="Tìm kiếm nhật ký kiểm toán"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </label>

          <select
            className="select-dark"
            style={{ width: 160, minWidth: 135 }}
            aria-label="Lọc theo người thực hiện"
            value={actorFilter}
            onChange={(e) => { setActorFilter(e.target.value); setPage(1); }}
          >
            <option value="">Tất cả người thực hiện</option>
            {actors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.fullName} ({a.email})
              </option>
            ))}
          </select>

          <select
            className="select-dark"
            style={{ width: 160, minWidth: 135 }}
            aria-label="Lọc theo loại hành động"
            value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); setPage(1); }}
          >
            <option value="">Tất cả hành động</option>
            {actions.map((act) => (
              <option key={act} value={act}>
                {getActionTitle(act)} ({act})
              </option>
            ))}
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            <input
              type="date"
              className="select-dark"
              style={{
                backgroundImage: 'none',
                width: 150,
                minWidth: 150,
                padding: '0 10px',
                colorScheme: 'dark',
              }}
              aria-label="Từ ngày"
              title="Từ ngày"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
            />
            <span className="cell-time">→</span>
            <input
              type="date"
              className="select-dark"
              style={{
                backgroundImage: 'none',
                width: 150,
                minWidth: 150,
                padding: '0 10px',
                colorScheme: 'dark',
              }}
              aria-label="Đến ngày"
              title="Đến ngày"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); setPage(1); }}
            />
          </div>

          {hasFilter && (
            <button
              type="button"
              className="sort-toggle"
              style={{ padding: '0 10px', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={clearFilters}
              title="Xóa toàn bộ bộ lọc đang chọn"
            >
              <X size={14} aria-hidden="true" />
              Xóa lọc
            </button>
          )}
        </div>
        
        <div className="toolbar-right" style={{ flexShrink: 0, marginLeft: 'auto' }}>
          <span className="header-badge" style={{ whiteSpace: 'nowrap' }}>
            <ScrollText size={14} aria-hidden="true" />
            {totalCount.toLocaleString('vi-VN')} bản ghi
          </span>
        </div>
      </div>

      {summaryError && (
        <p
          className="case-message error"
          role="alert"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
        >
          <span>Không tải được thống kê nhóm nhật ký: {summaryError}</span>
          <button
            type="button"
            className="sort-toggle"
            style={{ minHeight: 30, padding: '4px 10px', fontSize: '0.8rem' }}
            onClick={() => fetchSummary()}
          >
            Thử lại
          </button>
        </p>
      )}

      {/* Bảng dữ liệu nhật ký */}
      <div className="page-card" aria-busy={loading}>
        {error ? (
          <div className="empty-state" role="alert">
            <AlertTriangle size={42} aria-hidden="true" />
            <h3>Không tải được nhật ký kiểm toán</h3>
            <p>{error}</p>
            <button type="button" className="sort-toggle" onClick={fetchLogs}>Thử lại</button>
          </div>
        ) : loading && logs.length === 0 ? (
          <div className="table-loading" role="status">
            <div className="spin" aria-hidden="true" style={{ width: 28, height: 28, border: '3px solid rgba(59,130,246,0.2)', borderTopColor: '#3b82f6', borderRadius: '50%' }} />
            Đang tải nhật ký kiểm toán...
          </div>
        ) : logs.length === 0 ? (
          <div className="empty-state">
            <FileText size={48} aria-hidden="true" />
            <h3>Chưa có bản ghi kiểm toán phù hợp</h3>
            <p>Thử nới rộng khoảng thời gian hoặc xóa bộ lọc đang áp dụng.</p>
          </div>
        ) : (
          <>
            <div className="alert-table-scroll" role="region" aria-label="Bảng nhật ký kiểm toán" tabIndex={0}>
              <table className="data-table" style={{ width: '100%', minWidth: 0 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '6%', padding: '12px 10px' }}>ID</th>
                    <th scope="col" style={{ width: '13%', padding: '12px 10px' }}>Thời gian</th>
                    <th scope="col" style={{ width: '18%', padding: '12px 10px' }}>Người thực hiện</th>
                    <th scope="col" style={{ width: '14%', padding: '12px 10px' }}>Đối tượng</th>
                    <th scope="col" style={{ width: '17%', padding: '12px 10px' }}>Hành động</th>
                    <th scope="col" style={{ width: '23%', padding: '12px 10px' }}>Biến động & Lý do</th>
                    <th scope="col" style={{ width: '8%', padding: '12px 10px', textAlign: 'center' }}>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((item) => {
                    const entityCfg = getEntityBadge(item.entityType);
                    const hasStatusDiff = Boolean(item.oldStatus || item.newStatus);
                    const parsedDiff = parseDetailsToRows(item.details);

                    return (
                      <tr
                        key={item.auditLogId}
                        className="clickable-row"
                        tabIndex={0}
                        aria-label={`Xem chi tiết bản ghi kiểm toán #${item.auditLogId}: ${getActionTitle(item.action)}`}
                        onClick={() => setSelectedLog(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedLog(item);
                          }
                        }}
                      >
                        <td style={{ padding: '12px 10px', whiteSpace: 'nowrap' }}>
                          <span className="cell-id">#{item.auditLogId}</span>
                        </td>

                        <td style={{ padding: '12px 10px', whiteSpace: 'nowrap' }}>
                          <span className="cell-time">{formatVnDateTime(item.createdAt, false)}</span>
                        </td>

                        <td style={{ padding: '12px 10px' }}>
                          <div className="cell-name" style={{ fontSize: '0.86rem' }}>{item.actorName}</div>
                          <div className="cell-time" style={{ fontSize: '0.76rem', marginTop: 2 }}>
                            {item.actorEmail || (item.userId ? `ID #${item.userId}` : '—')}
                          </div>
                        </td>

                        <td style={{ padding: '12px 10px', whiteSpace: 'nowrap' }}>
                          <span
                            className="badge"
                            style={{
                              color: entityCfg.color,
                              backgroundColor: entityCfg.bg,
                              borderColor: entityCfg.border,
                            }}
                          >
                            {entityCfg.label}{item.entityId > 0 ? ` #${item.entityId}` : ''}
                          </span>
                        </td>

                        <td style={{ padding: '12px 10px' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--text)' }}>
                            {getActionTitle(item.action)}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-soft)', fontFamily: 'monospace', marginTop: 2 }}>
                            {item.action}
                          </div>
                        </td>

                        <td style={{ padding: '12px 10px' }}>
                          {hasStatusDiff && (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', fontWeight: 600, color: '#93c5fd', marginBottom: 3 }}>
                              <span>{item.oldStatus || '—'}</span>
                              <ArrowRight size={12} aria-hidden="true" />
                              <span>{item.newStatus || '—'}</span>
                            </div>
                          )}

                          {parsedDiff.rows.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 3 }}>
                              {parsedDiff.rows.map((r) => (
                                <span
                                  key={r.field}
                                  style={{
                                    fontSize: '0.74rem',
                                    padding: '2px 6px',
                                    borderRadius: 5,
                                    background: 'rgba(59, 130, 246, 0.12)',
                                    color: '#93c5fd',
                                    fontWeight: 600,
                                  }}
                                >
                                  {r.field}: {r.oldVal} → {r.newVal}
                                </span>
                              ))}
                            </div>
                          ) : parsedDiff.rawText ? (
                            <div style={{ fontSize: '0.8rem', color: '#93c5fd', fontWeight: 600, lineHeight: 1.35 }}>
                              {parsedDiff.rawText}
                            </div>
                          ) : null}

                          {item.reason ? (
                            <div
                              style={{
                                fontSize: '0.78rem',
                                color: 'var(--text-soft)',
                                marginTop: 2,
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                              }}
                            >
                              Lý do: {item.reason}
                            </div>
                          ) : (
                            !hasStatusDiff && !item.details && <span className="cell-time">—</span>
                          )}
                        </td>

                        <td style={{ padding: '12px 10px', textAlign: 'center', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="sort-toggle"
                            style={{ minHeight: 30, padding: '4px 8px', fontSize: '0.77rem' }}
                            onClick={() => setSelectedLog(item)}
                            title="Xem đầy đủ bản ghi kiểm toán"
                          >
                            <Eye size={13} aria-hidden="true" />
                            Xem
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              itemLabel="bản ghi"
              onPageChange={setPage}
              disabled={loading}
              ariaLabel="Phân trang nhật ký kiểm toán"
            />
          </>
        )}
      </div>

      {/* Modal xem chi tiết bản ghi kiểm toán dùng component Modal chung */}
      <Modal
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        maxWidth={560}
        title={selectedLog ? getActionTitle(selectedLog.action) : ''}
        subtitle={selectedLog ? `Hồ sơ truy vết kiểm toán · Bản ghi #${selectedLog.auditLogId}` : ''}
        footer={
          <button type="button" className="sort-toggle" onClick={() => setSelectedLog(null)}>
            Đóng
          </button>
        }
      >
        {selectedLog && (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div className="cell-time" style={{ fontSize: '0.74rem' }}>Thời điểm ghi nhận</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text)', marginTop: 3 }}>
                  {formatVnDateTime(selectedLog.createdAt, true)}
                </div>
              </div>

              <div style={{ padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div className="cell-time" style={{ fontSize: '0.74rem' }}>Người thực hiện</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text)', marginTop: 3 }}>
                  {selectedLog.actorName} {selectedLog.actorRole ? `(${selectedLog.actorRole})` : ''}
                </div>
                <div className="cell-time" style={{ fontSize: '0.75rem', marginTop: 1 }}>{selectedLog.actorEmail}</div>
              </div>

              <div style={{ padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div className="cell-time" style={{ fontSize: '0.74rem' }}>Đối tượng tác động</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text)', marginTop: 3 }}>
                  {selectedLog.entityType}{selectedLog.entityId > 0 ? ` #${selectedLog.entityId}` : ''}
                </div>
              </div>

              <div style={{ padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div className="cell-time" style={{ fontSize: '0.74rem' }}>Mã hành động kỹ thuật</div>
                <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#93c5fd', fontFamily: 'monospace', marginTop: 3 }}>
                  {selectedLog.action}
                </div>
              </div>
            </div>

            {(selectedLog.oldStatus || selectedLog.newStatus) && (
              <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div className="cell-time" style={{ fontSize: '0.74rem', marginBottom: 6 }}>Chuyển đổi trạng thái</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', fontWeight: 600 }}>
                  <span style={{ color: 'var(--text-soft)' }}>{selectedLog.oldStatus || 'Trống'}</span>
                  <ArrowRight size={14} color="#60a5fa" aria-hidden="true" />
                  <span style={{ color: '#60a5fa' }}>{selectedLog.newStatus || 'Trống'}</span>
                </div>
              </div>
            )}

            {/* Bảng biến động Giá trị cũ → Giá trị mới */}
            {selectedDetails.rows.length > 0 ? (
              <div style={{ marginTop: 12 }}>
                <div className="cell-time" style={{ fontSize: '0.74rem', marginBottom: 6 }}>Bảng đối chiếu thay đổi</div>
                <table className="data-table" style={{ width: '100%', minWidth: 0, fontSize: '0.82rem' }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ padding: '7px 10px' }}>Thuộc tính</th>
                      <th scope="col" style={{ padding: '7px 10px' }}>Giá trị cũ</th>
                      <th scope="col" style={{ padding: '7px 10px' }}>Giá trị mới</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedDetails.rows.map((r) => (
                      <tr key={r.field}>
                        <td style={{ padding: '7px 10px', fontWeight: 600 }}>{r.field}</td>
                        <td style={{ padding: '7px 10px', color: 'var(--text-soft)' }}>{r.oldVal}</td>
                        <td style={{ padding: '7px 10px', color: '#60a5fa', fontWeight: 700 }}>{r.newVal}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : selectedDetails.rawText ? (
              <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div className="cell-time" style={{ fontSize: '0.74rem', marginBottom: 4 }}>Chi tiết ghi nhận</div>
                <div style={{ fontSize: '0.86rem', color: '#93c5fd', fontWeight: 600, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                  {selectedDetails.rawText}
                </div>
              </div>
            ) : null}

            <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
              <div className="cell-time" style={{ fontSize: '0.74rem', marginBottom: 4 }}>Lý do / Căn cứ nghiệp vụ</div>
              <div style={{ fontSize: '0.86rem', color: 'var(--text)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                {selectedLog.reason || 'Không có ghi chú lý do kèm theo.'}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}