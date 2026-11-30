import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowRight, CheckCircle2, Clock, Cpu,
  Database, History, Send, ShieldCheck, SlidersHorizontal,
  Sparkles, X, XCircle,
} from 'lucide-react';
import axiosClient from '../api/axiosClient';
import { useAuth } from '../contexts/AuthContext';
import Modal from '../components/Modal';
import { formatDate, getErrorMessage } from './alertShared';

const MIN_REASON_LEN = 5;
const MAX_REASON_LEN = 500;

const REASON_PRESETS = [
  'Điều chỉnh độ nhạy cảnh báo theo lưu lượng giao dịch thực tế',
  'Giảm cảnh báo nhiễu cho nhóm giao dịch giá trị nhỏ',
  'Siết chặt ngưỡng giám sát cao điểm cuối tháng',
];

const RISK_LEVEL_META = [
  { key: 'critical', label: 'Nghiêm trọng (Critical)', color: '#fca5a5', bg: 'rgba(220, 38, 38, 0.22)', border: 'rgba(248, 113, 113, 0.5)' },
  { key: 'high', label: 'Cao (High)', color: '#fb923c', bg: 'rgba(234, 88, 12, 0.20)', border: 'rgba(251, 146, 60, 0.48)' },
  { key: 'medium', label: 'Trung bình (Medium)', color: '#fde047', bg: 'rgba(234, 179, 8, 0.10)', border: 'rgba(250, 204, 21, 0.26)' },
  { key: 'low', label: 'Thấp (Low)', color: '#93c5fd', bg: 'rgba(59, 130, 246, 0.10)', border: 'rgba(96, 165, 250, 0.25)' },
];

const DIFF_FIELD_META = {
  alertThreshold: { label: 'AlertThreshold', fmt: (v) => Number(v).toFixed(2) },
  highConfidenceScore: { label: 'HighConfidenceScore', fmt: (v) => Number(v).toFixed(2) },
  largeAmount: { label: 'LargeAmount', fmt: (v) => formatNumberDots(v) },
};

const ACTION_BADGE_META = {
  ProposeRiskPolicy: { label: 'Đề xuất thay đổi', color: '#fde047', bg: 'rgba(234, 179, 8, 0.15)', border: 'rgba(250, 204, 21, 0.35)' },
  ApproveRiskPolicy: { label: 'Đã phê duyệt', color: '#86efac', bg: 'rgba(34, 197, 94, 0.15)', border: 'rgba(74, 222, 128, 0.35)' },
  RejectRiskPolicy: { label: 'Từ chối đề xuất', color: '#fca5a5', bg: 'rgba(239, 68, 68, 0.15)', border: 'rgba(248, 113, 113, 0.35)' },
  CancelRiskPolicyProposal: { label: 'Hủy đề xuất', color: '#cbd5e1', bg: 'rgba(148, 163, 184, 0.14)', border: 'rgba(148, 163, 184, 0.3)' },
  UpdateRiskPolicy: { label: 'Cập nhật trực tiếp', color: '#fb923c', bg: 'rgba(249, 115, 22, 0.16)', border: 'rgba(251, 146, 60, 0.42)' },
};

function formatNumberDots(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return Math.round(num).toLocaleString('vi-VN');
}

function parseDigitsAmount(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return 0;
  return Number(digits);
}

function formatPct(value, digits = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return `${(num * 100).toFixed(digits).replace('.', ',')}%`;
}

function parsePolicyDiff(details) {
  if (!details) return { items: [], fallbackText: '' };
  try {
    const parsed = JSON.parse(details);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const items = Object.entries(parsed)
        .filter(([, val]) => val && typeof val === 'object' && 'old' in val && 'new' in val)
        .map(([key, val]) => {
          const meta = DIFF_FIELD_META[key];
          const fmt = meta?.fmt || ((x) => String(x));
          return {
            key,
            label: meta?.label || key,
            oldVal: fmt(val.old),
            newVal: fmt(val.new),
          };
        });
      if (items.length > 0) return { items, fallbackText: '' };
    }
  } catch {
    // Bản ghi cũ lưu dạng chuỗi thuần
  }
  return { items: [], fallbackText: details };
}

export default function AdminRiskConfigPage() {
  
  const { user } = useAuth();
  const currentUserId = Number(user?.userId || 0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [savedPolicy, setSavedPolicy] = useState(null);
  const [pendingProposal, setPendingProposal] = useState(null);
  const [mlHealth, setMlHealth] = useState(null);
  //const [pingingMl, setPingingMl] = useState(false);
  const [modelMetadata, setModelMetadata] = useState(null);
  const [recentHistory, setRecentHistory] = useState([]);
  const [showAllBenchmarks, setShowAllBenchmarks] = useState(false);

  // Draft values
  const [alertThreshold, setAlertThreshold] = useState(0.32);
  const [highConfidenceScore, setHighConfidenceScore] = useState(0.85);
  const [largeAmountText, setLargeAmountText] = useState('1.500.000');

  // What-if simulation
  const [simulation, setSimulation] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState('');
  const simSeqRef = useRef(0);

  // Propose modal
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Checker decision modal (approve / reject / cancel)
  const [decisionMode, setDecisionMode] = useState(null); // 'approve' | 'reject' | 'cancel' | null
  const [decisionComment, setDecisionComment] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [decisionError, setDecisionError] = useState('');

  const largeAmount = useMemo(() => parseDigitsAmount(largeAmountText), [largeAmountText]);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/admin/risk-config');
      const data = res.data || {};
      const p = data.policy;

      setSavedPolicy(p);
      setPendingProposal(data.pendingProposal || null);
      setMlHealth(data.mlHealth || null);
      setModelMetadata(data.modelMetadata || null);
      setRecentHistory(Array.isArray(data.recentHistory) ? data.recentHistory : []);

      if (p) {
        setAlertThreshold(Number(p.alertThreshold));
        setHighConfidenceScore(Number(p.highConfidenceScore));
        setLargeAmountText(formatNumberDots(p.largeAmount));
      }
      setError('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { loadConfig(); }, 0);
    return () => clearTimeout(timer);
  }, [loadConfig]);

  const validationError = useMemo(() => {
    if (!Number.isFinite(alertThreshold) || alertThreshold < 0.01 || alertThreshold > 0.98) {
      return 'Ngưỡng kích hoạt cảnh báo (AlertThreshold) phải từ 0,01 đến 0,98.';
    }
    if (!Number.isFinite(highConfidenceScore) || highConfidenceScore <= alertThreshold || highConfidenceScore > 0.99) {
      return 'Ngưỡng tin cậy cao (HighConfidenceScore) phải lớn hơn AlertThreshold và ≤ 0,99.';
    }
    if (!Number.isFinite(largeAmount) || largeAmount <= 0) {
      return 'Ngưỡng giao dịch giá trị lớn (LargeAmount) phải lớn hơn 0.';
    }
    return '';
  }, [alertThreshold, highConfidenceScore, largeAmount]);

  const changes = useMemo(() => {
    if (!savedPolicy) return [];
    const list = [];
    if (Math.abs(Number(savedPolicy.alertThreshold) - alertThreshold) >= 0.0001) {
      list.push({
        label: 'Ngưỡng kích hoạt cảnh báo (AlertThreshold)',
        oldVal: Number(savedPolicy.alertThreshold).toFixed(2),
        newVal: Number(alertThreshold).toFixed(2),
      });
    }
    if (Math.abs(Number(savedPolicy.highConfidenceScore) - highConfidenceScore) >= 0.0001) {
      list.push({
        label: 'Ngưỡng tin cậy cao (HighConfidenceScore)',
        oldVal: Number(savedPolicy.highConfidenceScore).toFixed(2),
        newVal: Number(highConfidenceScore).toFixed(2),
      });
    }
    if (Math.abs(Number(savedPolicy.largeAmount) - largeAmount) >= 1) {
      list.push({
        label: 'Ngưỡng giao dịch giá trị lớn (LargeAmount)',
        oldVal: formatNumberDots(savedPolicy.largeAmount),
        newVal: formatNumberDots(largeAmount),
      });
    }
    return list;
  }, [savedPolicy, alertThreshold, highConfidenceScore, largeAmount]);

  useEffect(() => {
    if (!savedPolicy || validationError) return undefined;

    const timer = setTimeout(async () => {
      const seq = ++simSeqRef.current;
      setSimulating(true);
      setSimError('');
      try {
        const res = await axiosClient.post('/admin/risk-config/simulate', {
          alertThreshold,
          highConfidenceScore,
          largeAmount,
        });
        if (seq === simSeqRef.current) {
          setSimulation(res.data || null);
        }
      } catch (err) {
        if (seq === simSeqRef.current) {
          setSimError(getErrorMessage(err));
        }
      } finally {
        if (seq === simSeqRef.current) {
          setSimulating(false);
        }
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [savedPolicy, alertThreshold, highConfidenceScore, largeAmount, validationError]);

  // const handlePingMl = async () => {
  //   if (pingingMl) return;
  //   setPingingMl(true);
  //   try {
  //     const res = await axiosClient.get('/admin/risk-config/ml-health');
  //     setMlHealth(res.data || null);
  //   } catch (err) {
  //     setMlHealth({
  //       online: false,
  //       latencyMs: null,
  //       endpoint: mlHealth?.endpoint || 'http://localhost:8000/predict',
  //       detail: getErrorMessage(err),
  //     });
  //   } finally {
  //     setPingingMl(false);
  //   }
  // };

  const handleResetDraft = () => {
    if (!savedPolicy) return;
    setAlertThreshold(Number(savedPolicy.alertThreshold));
    setHighConfidenceScore(Number(savedPolicy.highConfidenceScore));
    setLargeAmountText(formatNumberDots(savedPolicy.largeAmount));
  };

  const handleSubmitProposal = async (event) => {
    event.preventDefault();
    if (saving || validationError || changes.length === 0 || reason.trim().length < MIN_REASON_LEN) return;

    setSaving(true);
    setSaveError('');
    try {
      const res = await axiosClient.post('/admin/risk-config/propose', {
        alertThreshold,
        highConfidenceScore,
        largeAmount,
        reason: reason.trim(),
        rowVersion: savedPolicy?.rowVersion,
      });
      setConfirmOpen(false);
      setReason('');
      setFeedback(res.data?.message || 'Đã gửi đề xuất thay đổi ngưỡng rủi ro.');
      await loadConfig();
    } catch (err) {
      setSaveError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDecision = async (event) => {
    event.preventDefault();
    if (!decisionMode || deciding) return;

    setDeciding(true);
    setDecisionError('');
    try {
      const res = await axiosClient.post(`/admin/risk-config/${decisionMode}`, {
        rowVersion: savedPolicy?.rowVersion,
        comment: decisionComment.trim() || null,
      });
      setDecisionMode(null);
      setDecisionComment('');
      setFeedback(res.data?.message || 'Đã xử lý đề xuất thay đổi ngưỡng.');
      await loadConfig();
    } catch (err) {
      setDecisionError(getErrorMessage(err));
    } finally {
      setDeciding(false);
    }
  };

  if (loading && !savedPolicy) {
    return (
      <div className="page-card">
        <div className="table-loading" role="status">
          <div className="spin" aria-hidden="true" style={{ width: 28, height: 28, border: '3px solid rgba(59,130,246,0.2)', borderTopColor: '#3b82f6', borderRadius: '50%' }} />
          Đang tải tham số ngưỡng rủi ro...
        </div>
      </div>
    );
  }

  if (error && !savedPolicy) {
    return (
      <div className="page-card">
        <div className="empty-state" role="alert">
          <AlertTriangle size={42} aria-hidden="true" />
          <h3>Không tải được cấu hình ngưỡng rủi ro</h3>
          <p>{error}</p>
          <button type="button" className="sort-toggle" onClick={loadConfig}>Thử lại</button>
        </div>
      </div>
    );
  }

  const activeModel = modelMetadata?.activeModel || {};
  const benchmarks = Array.isArray(modelMetadata?.benchmarks) ? modelMetadata.benchmarks : [];
  const topFeatures = Array.isArray(modelMetadata?.topFeatures) ? modelMetadata.topFeatures : [];
  const histogram = Array.isArray(simulation?.histogram) ? simulation.histogram : [];
  const maxBucketCount = Math.max(1, ...histogram.map((b) => Number(b.count) || 0));
  // const maxBucketCount = useMemo(
  //   () => Math.max(1, ...histogram.map((b) => Number(b.count) || 0)),
  //   [histogram]
  // );

  const isOwnProposal = pendingProposal && Number(pendingProposal.requestedByUserId) === currentUserId;

  return (
    <div className="fade-in">
      <div className="page-header">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 className="page-title">Ngưỡng rủi ro</h1>
          <p className="page-subtitle">
            Thiết lập ngưỡng cảnh báo PaySim và phê duyệt hai bước
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span
            className="badge"
            title="Trạng thái dịch vụ ML được kiểm tra tự động định kỳ"
            style={{
              padding: '6px 12px',
              whiteSpace: 'nowrap',
              color: mlHealth?.online ? '#4ade80' : '#f87171',
              backgroundColor: mlHealth?.online
                ? 'rgba(34, 197, 94, 0.14)'
                : 'rgba(239, 68, 68, 0.14)',
              borderColor: mlHealth?.online
                ? 'rgba(34, 197, 94, 0.35)'
                : 'rgba(239, 68, 68, 0.35)',
            }}
          >
            <Activity size={14} aria-hidden="true" />
            {mlHealth == null
              ? 'ML Service: Đang kiểm tra...'
              : mlHealth.online
                ? `ML Service: Online (${mlHealth.latencyMs ?? 0} ms)`
                : 'ML Service: Offline'}
          </span>
        </div>
      </div>

      {feedback && (
        <p className="case-message success" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <CheckCircle2 size={16} aria-hidden="true" />
          <span style={{ flex: 1 }}>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback('')}
            aria-label="Đóng thông báo"
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex', padding: 2 }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </p>
      )}

      {/* BANNER ĐỀ XUẤT CHỜ DUYỆT (MAKER-CHECKER) */}
      {pendingProposal && (
        <section
          className="page-card"
          aria-label="Đề xuất thay đổi ngưỡng đang chờ phê duyệt"
          style={{
            padding: 18,
            marginBottom: 16,
            borderColor: 'rgba(245, 158, 11, 0.45)',
            background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.08), rgba(15, 23, 42, 0.96))',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <span
                className="badge"
                style={{ color: '#fbbf24', background: 'rgba(245, 158, 11, 0.16)', borderColor: 'rgba(245, 158, 11, 0.4)', marginBottom: 8 }}
              >
                <Clock size={13} aria-hidden="true" />
                Chờ phê duyệt Maker-Checker
              </span>
              <h2 style={{ margin: '4px 0', fontSize: 16, color: '#f8fafc' }}>
                Đề xuất bởi <strong>{pendingProposal.requestedByName}</strong> lúc {formatDate(pendingProposal.requestedAt)}
              </h2>
              {pendingProposal.reason && (
                <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: 'var(--text-soft)' }}>
                  Lý do: <strong style={{ color: 'var(--text)' }}>{pendingProposal.reason}</strong>
                </p>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {isOwnProposal ? (
                <button
                  type="button"
                  className="sort-toggle"
                  onClick={() => { setDecisionError(''); setDecisionComment(''); setDecisionMode('cancel'); }}
                >
                  <XCircle size={14} aria-hidden="true" />
                  Hủy đề xuất của tôi
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="sort-toggle"
                    style={{ color: '#fca5a5', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                    onClick={() => { setDecisionError(''); setDecisionComment(''); setDecisionMode('reject'); }}
                  >
                    <XCircle size={14} aria-hidden="true" />
                    Từ chối
                  </button>
                  <button
                    type="button"
                    className="detail-primary-action"
                    style={{ width: 'auto', minHeight: 38, padding: '6px 16px' }}
                    onClick={() => { setDecisionError(''); setDecisionComment(''); setDecisionMode('approve'); }}
                  >
                    <ShieldCheck size={15} aria-hidden="true" />
                    Phê duyệt & Áp dụng
                  </button>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
            {[
              {
                label: 'AlertThreshold',
                oldV: Number(savedPolicy?.alertThreshold).toFixed(2),
                newV: Number(pendingProposal.alertThreshold).toFixed(2),
                changed: Math.abs(Number(savedPolicy?.alertThreshold) - Number(pendingProposal.alertThreshold)) >= 0.0001,
              },
              {
                label: 'HighConfidenceScore',
                oldV: Number(savedPolicy?.highConfidenceScore).toFixed(2),
                newV: Number(pendingProposal.highConfidenceScore).toFixed(2),
                changed: Math.abs(Number(savedPolicy?.highConfidenceScore) - Number(pendingProposal.highConfidenceScore)) >= 0.0001,
              },
              {
                label: 'LargeAmount',
                oldV: formatNumberDots(savedPolicy?.largeAmount),
                newV: formatNumberDots(pendingProposal.largeAmount),
                changed: Math.abs(Number(savedPolicy?.largeAmount) - Number(pendingProposal.largeAmount)) >= 1,
              },
            ].filter((x) => x.changed).map((item) => (
              <div
                key={item.label}
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'var(--panel)',
                  border: '1px solid var(--border)',
                  fontSize: '0.82rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span style={{ color: 'var(--text-soft)' }}>{item.label}:</span>
                <span style={{ color: '#94a3b8' }}>{item.oldV}</span>
                <ArrowRight size={13} color="#fbbf24" aria-hidden="true" />
                <strong style={{ color: '#fbbf24' }}>{item.newV}</strong>
              </div>
            ))}
          </div>

          {isOwnProposal && (
            <p className="cell-time" style={{ marginTop: 10, fontSize: '0.78rem' }}>
              Bạn là người tạo đề xuất này — cần một Quản trị viên khác kiểm tra và phê duyệt trước khi thông số mới có hiệu lực.
            </p>
          )}
        </section>
      )}

      <div className="dash-grid">
        {/* CỘT TRÁI: 3 THAM SỐ CHÍNH SÁCH + MÔ PHỎNG WHAT-IF & HISTOGRAM */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="page-card" style={{ padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
              <div>
                <p className="detail-eyebrow">Chính sách phân loại rủi ro · RiskPolicy</p>
                <h2 style={{ margin: '4px 0 0', fontSize: 18, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <SlidersHorizontal size={18} color="#60a5fa" aria-hidden="true" />
                  Tham số ngưỡng vận hành
                </h2>
              </div>
              {savedPolicy?.updatedAt && (
                <span className="cell-time" style={{ textAlign: 'right', fontSize: '0.78rem' }}>
                  Áp dụng lúc: {formatDate(savedPolicy.updatedAt)}<br />
                  bởi <strong>{savedPolicy.updatedByName}</strong>
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Tham số 1: AlertThreshold (dải slider đồng bộ 0.01 - 0.98) */}
              <div style={{ padding: 14, borderRadius: 12, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <label htmlFor="cfg-alert-threshold" style={{ fontWeight: 600, color: 'var(--text)', fontSize: '0.9rem' }}>
                    1. Ngưỡng kích hoạt cảnh báo (AlertThreshold)
                  </label>
                  <input
                    id="cfg-alert-threshold"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="0.98"
                    className="page-input"
                    style={{ width: 78 }}
                    value={alertThreshold}
                    onChange={(e) => setAlertThreshold(Number(e.target.value))}
                  />
                </div>
                <input
                  type="range"
                  min="0.01"
                  max="0.98"
                  step="0.01"
                  aria-label="Thanh trượt AlertThreshold"
                  style={{ width: '100%', marginTop: 10, accentColor: '#3b82f6' }}
                  value={Number.isFinite(alertThreshold) ? Math.min(0.98, Math.max(0.01, alertThreshold)) : 0.32}
                  onChange={(e) => setAlertThreshold(Number(e.target.value))}
                />
                <p style={{ color: 'var(--text-soft)', fontSize: '0.78rem', lineHeight: 1.45, margin: '6px 0 0' }}>
                  Giao dịch có điểm xác suất ML ≥ <strong>{Number(alertThreshold || 0).toFixed(2)}</strong> ({formatPct(alertThreshold, 0)}) sẽ tự động sinh Alert cho Điều tra viên.
                  Ngưỡng tối ưu trên tập validation là <strong>{Number(activeModel.optimalThreshold || 0.3794).toFixed(4)}</strong>.
                </p>
              </div>

              {/* Tham số 2: HighConfidenceScore (dải slider đồng bộ 0.02 - 0.99) */}
              <div style={{ padding: 14, borderRadius: 12, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <label htmlFor="cfg-high-confidence" style={{ fontWeight: 600, color: 'var(--text)', fontSize: '0.9rem' }}>
                    2. Ngưỡng tin cậy cao (HighConfidenceScore)
                  </label>
                  <input
                    id="cfg-high-confidence"
                    type="number"
                    step="0.01"
                    min="0.02"
                    max="0.99"
                    className="page-input"
                    style={{ width: 78 }}
                    value={highConfidenceScore}
                    onChange={(e) => setHighConfidenceScore(Number(e.target.value))}
                  />
                </div>
                <input
                  type="range"
                  min="0.02"
                  max="0.99"
                  step="0.01"
                  aria-label="Thanh trượt HighConfidenceScore"
                  style={{ width: '100%', marginTop: 10, accentColor: '#f59e0b' }}
                  value={Number.isFinite(highConfidenceScore) ? Math.min(0.99, Math.max(0.02, highConfidenceScore)) : 0.85}
                  onChange={(e) => setHighConfidenceScore(Number(e.target.value))}
                />
                <p style={{ color: 'var(--text-soft)', fontSize: '0.78rem', lineHeight: 1.45, margin: '6px 0 0' }}>
                  Ranh giới phân tách cảnh báo mức <strong>Thấp / Trung bình</strong> với nhóm <strong>Cao / Nghiêm trọng</strong> (bắt buộc lớn hơn AlertThreshold).
                </p>
              </div>

              {/* Tham số 3: LargeAmount */}
              <div style={{ padding: 14, borderRadius: 12, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <label htmlFor="cfg-large-amount" style={{ fontWeight: 600, color: 'var(--text)', fontSize: '0.9rem' }}>
                    3. Ngưỡng giao dịch giá trị lớn (LargeAmount)
                  </label>
                  <input
                    id="cfg-large-amount"
                    type="text"
                    inputMode="numeric"
                    className="page-input"
                    style={{ width: 145, textAlign: 'right', paddingRight: 10 }}
                    value={largeAmountText}
                    onChange={(e) => setLargeAmountText(formatNumberDots(parseDigitsAmount(e.target.value)))}
                  />
                </div>
                <p style={{ color: 'var(--text-soft)', fontSize: '0.78rem', lineHeight: 1.45, margin: '8px 0 0' }}>
                  Kết hợp với điểm xác suất để nâng mức độ nghiêm trọng (cũng áp dụng khi Officer tạo cảnh báo hậu kiểm thủ công).
                </p>
              </div>
            </div>

            {/* Ma trận phân tầng */}
            <div style={{ marginTop: 16 }}>
              <p className="detail-eyebrow" style={{ marginBottom: 8 }}>Quy tắc phân tầng hiện hành · RiskPolicy.Classify</p>
              <table className="data-table" style={{ width: '100%', minWidth: 0, fontSize: '0.8rem' }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ padding: '8px 10px' }}>Khoảng điểm ML</th>
                    <th scope="col" style={{ padding: '8px 10px' }}>Số tiền &lt; {formatNumberDots(largeAmount)}</th>
                    <th scope="col" style={{ padding: '8px 10px' }}>Số tiền ≥ {formatNumberDots(largeAmount)}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ padding: '8px 10px' }}>Điểm &lt; {Number(alertThreshold || 0).toFixed(2)}</td>
                    <td colSpan={2} style={{ padding: '8px 10px', color: 'var(--text-soft)' }}>An toàn (Safe) — Không sinh cảnh báo</td>
                  </tr>
                  <tr>
                    <td style={{ padding: '8px 10px' }}>{Number(alertThreshold || 0).toFixed(2)} – &lt; {Number(highConfidenceScore || 0).toFixed(2)}</td>
                    <td style={{ padding: '8px 10px', color: '#60a5fa', fontWeight: 600 }}>Thấp (Low)</td>
                    <td style={{ padding: '8px 10px', color: '#fbbf24', fontWeight: 600 }}>Trung bình (Medium)</td>
                  </tr>
                  <tr>
                    <td style={{ padding: '8px 10px' }}>Điểm ≥ {Number(highConfidenceScore || 0).toFixed(2)}</td>
                    <td style={{ padding: '8px 10px', color: '#fb923c', fontWeight: 600 }}>Cao (High)</td>
                    <td style={{ padding: '8px 10px', color: '#f87171', fontWeight: 600 }}>Nghiêm trọng (Critical)</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {validationError && (
              <p className="detail-action-error" role="alert" style={{ marginTop: 12 }}>{validationError}</p>
            )}

            <div className="case-form-actions" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                type="button"
                className="sort-toggle"
                onClick={handleResetDraft}
                disabled={changes.length === 0}
              >
                Hoàn tác thay đổi
              </button>
              <button
                type="button"
                className="detail-primary-action"
                style={{ width: 'auto', minHeight: 40, padding: '8px 18px' }}
                disabled={Boolean(validationError) || changes.length === 0 || Boolean(pendingProposal)}
                title={pendingProposal ? 'Đang có đề xuất chờ duyệt, không thể gửi đề xuất mới' : ''}
                onClick={() => { setSaveError(''); setReason(''); setConfirmOpen(true); }}
              >
                <Send size={15} aria-hidden="true" />
                Gửi đề xuất thay đổi ({changes.length})
              </button>
            </div>
          </section>

          {/* MÔ PHỎNG TÁC ĐỘNG & HISTOGRAM ĐIỂM RỦI RO */}
          <section className="page-card" style={{ padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <p className="detail-eyebrow">Mô phỏng tác động trước khi đề xuất · What-if</p>
                <h2 style={{ margin: '4px 0 0', fontSize: 17, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={17} color="#fbbf24" aria-hidden="true" />
                  Phân phối điểm rủi ro & Dự báo cảnh báo
                </h2>
              </div>
              {simulating && <span className="cell-time" style={{ fontSize: '0.78rem' }}>Đang tính toán...</span>}
            </div>

            {simError ? (
              <p className="detail-action-error" style={{ marginTop: 12 }}>{simError}</p>
            ) : simulation ? (
              <div style={{ marginTop: 12 }}>
                <p className="cell-time" style={{ fontSize: '0.8rem', marginBottom: 10 }}>
                  Phạm vi dữ liệu: <strong>{simulation.windowLabel}</strong> ({simulation.totalScoredTransactions.toLocaleString('vi-VN')} giao dịch TRANSFER / CASH_OUT).
                </p>

                {/* BIỂU ĐỒ HISTOGRAM ĐIỂM RỦI RO + VẠCH NGƯỠNG */}
                {histogram.length > 0 && (
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 12,
                      background: 'var(--panel-alt)',
                      border: '1px solid var(--border)',
                      marginBottom: 12,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text)' }}>
                        Phân bổ mật độ điểm xác suất ML (0,00 – 1,00)
                      </span>
                      <div style={{ display: 'flex', gap: 12, fontSize: '0.75rem' }}>
                        <span style={{ color: '#60a5fa', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ width: 8, height: 8, borderRadius: 2, background: '#3b82f6' }} />
                          Alert ({Number(alertThreshold).toFixed(2)})
                        </span>
                        <span style={{ color: '#fbbf24', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ width: 8, height: 8, borderRadius: 2, background: '#f59e0b' }} />
                          HighConf ({Number(highConfidenceScore).toFixed(2)})
                        </span>
                      </div>
                    </div>

                    <div style={{ position: 'relative', height: 112, paddingTop: 18, paddingBottom: 4 }}>
                      {/* Vạch dọc AlertThreshold */}
                      <div
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          top: 4,
                          bottom: 0,
                          left: `${Math.min(100, Math.max(0, alertThreshold * 100))}%`,
                          borderLeft: '2px dashed #3b82f6',
                          zIndex: 2,
                          pointerEvents: 'none',
                        }}
                      />
                      {/* Vạch dọc HighConfidenceScore */}
                      <div
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          top: 4,
                          bottom: 0,
                          left: `${Math.min(100, Math.max(0, highConfidenceScore * 100))}%`,
                          borderLeft: '2px dashed #f59e0b',
                          zIndex: 2,
                          pointerEvents: 'none',
                        }}
                      />

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 4, height: '100%', alignItems: 'end' }}>
                        {histogram.map((bucket) => {
                          const mid = (bucket.minScore + bucket.maxScore) / 2;
                          let barColor = 'rgba(148, 163, 184, 0.32)';
                          if (mid >= highConfidenceScore) barColor = 'rgba(248, 113, 113, 0.78)';
                          else if (mid >= alertThreshold) barColor = 'rgba(96, 165, 250, 0.78)';

                          const scaleY = bucket.count > 0
                            ? Math.max(0.08, bucket.count / maxBucketCount)
                            : 0.03;

                          return (
                            <div
                              key={bucket.range}
                              title={`Khoảng điểm ${bucket.range}: ${bucket.count.toLocaleString('vi-VN')} giao dịch`}
                              style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }}
                            >
                              {bucket.count > 0 && (
                                <span style={{ fontSize: '0.75rem', color: 'var(--text-soft)', marginBottom: 2, fontVariantNumeric: 'tabular-nums' }}>
                                  {bucket.count}
                                </span>
                              )}
                              <div
                                style={{
                                  width: '100%',
                                  flex: 1,
                                  transform: `scaleY(${scaleY})`,
                                  transformOrigin: 'bottom',
                                  backgroundColor: barColor,
                                  borderRadius: '4px 4px 0 0',
                                  transition: 'transform 0.2s ease, background-color 0.2s ease',
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 4, marginTop: 4, textAlign: 'center', fontSize: '0.75rem', color: 'var(--text-soft)', fontVariantNumeric: 'tabular-nums' }}>
                      {histogram.map((b) => (
                        <span key={b.range}>{b.minScore.toFixed(1)}</span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tóm tắt số lượng cảnh báo */}
                <div style={{ padding: 14, borderRadius: 12, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: '0.96rem', color: 'var(--text)', lineHeight: 1.5 }}>
                    Với bộ ngưỡng đang chọn, hệ thống sẽ sinh{' '}
                    <strong style={{ color: '#60a5fa', fontSize: '1.1rem' }}>
                      {simulation.proposedAlerts.toLocaleString('vi-VN')}
                    </strong>{' '}
                    cảnh báo thay vì{' '}
                    <strong>{simulation.currentAlerts.toLocaleString('vi-VN')}</strong> cảnh báo hiện tại
                    {simulation.deltaAlerts !== 0 && (
                      <span
                        style={{
                          marginLeft: 8,
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          color: simulation.deltaAlerts > 0 ? '#fca5a5' : '#86efac',
                          background: simulation.deltaAlerts > 0 ? 'rgba(239, 68, 68, 0.16)' : 'rgba(34, 197, 94, 0.14)',
                        }}
                      >
                        {simulation.deltaAlerts > 0 ? `+${simulation.deltaAlerts}` : simulation.deltaAlerts}
                        {simulation.deltaPercent != null ? ` (${simulation.deltaPercent > 0 ? '+' : ''}${simulation.deltaPercent}%)` : ''}
                      </span>
                    )}
                    .
                  </div>

                  {(simulation.newlyTriggeredCount > 0 || simulation.suppressedCount > 0) && (
                    <div className="cell-time" style={{ fontSize: '0.78rem', marginTop: 8, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                      <span>• Cảnh báo mới phát sinh thêm: <strong style={{ color: '#fca5a5' }}>+{simulation.newlyTriggeredCount}</strong></span>
                      <span>• Cảnh báo được giảm bớt: <strong style={{ color: '#86efac' }}>-{simulation.suppressedCount}</strong></span>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                  {RISK_LEVEL_META.map(({ key, label, color, bg, border }) => {
                    const curVal = simulation.currentBreakdown?.[key] ?? 0;
                    const propVal = simulation.proposedBreakdown?.[key] ?? 0;
                    return (
                      <div key={key} style={{ padding: '10px 12px', borderRadius: 10, background: bg, border: `1px solid ${border}` }}>
                        <div style={{ fontSize: '0.76rem', color, fontWeight: 600 }}>{label}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: '0.9rem', color: 'var(--text)', fontWeight: 700 }}>
                          <span>{curVal}</span>
                          <ArrowRight size={13} color="var(--text-soft)" aria-hidden="true" />
                          <span style={{ color }}>{propVal}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* CỘT PHẢI: HỒ SƠ MÔ HÌNH ML (CHỈ ĐỌC) & LỊCH SỬ CẤU HÌNH */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="page-card" style={{ padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div>
                <p className="detail-eyebrow">Thông tin mô hình ML · Chỉ đọc từ báo cáo huấn luyện</p>
                <h2 style={{ margin: '4px 0 0', fontSize: 18, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Cpu size={18} color="#60a5fa" aria-hidden="true" />
                  {activeModel.model || 'Random Forest'} ({activeModel.imbalanceMethod || 'Trọng số lớp'})
                </h2>
              </div>
              <span className="badge" style={{ color: '#93c5fd', background: 'rgba(59, 130, 246, 0.14)', borderColor: 'rgba(96, 165, 250, 0.38)' }}>
                <Database size={12} aria-hidden="true" />
                {modelMetadata?.sourceAvailable ? modelMetadata.sourceFile : 'Số liệu tham khảo'}
              </span>
            </div>

            <div style={{ marginTop: 12, fontSize: '0.82rem', color: 'var(--text-soft)', lineHeight: 1.55 }}>
              <div><strong style={{ color: 'var(--text)' }}>Phạm vi dữ liệu:</strong> {modelMetadata?.datasetScope}</div>
              <div><strong style={{ color: 'var(--text)' }}>Tập kiểm thử:</strong> {modelMetadata?.evaluationSplit}</div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 14 }}>
              {[
                { label: 'Precision', val: formatPct(activeModel.precision) },
                { label: 'Recall', val: formatPct(activeModel.recall) },
                { label: 'F1-Score', val: formatPct(activeModel.f1) },
                { label: 'ROC-AUC', val: formatPct(activeModel.rocAuc) },
                { label: 'PR-AUC', val: formatPct(activeModel.prAuc) },
                { label: 'Ngưỡng Val tối ưu', val: Number(activeModel.optimalThreshold || 0.3794).toFixed(4) },
              ].map((m) => (
                <div key={m.label} style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}>
                  <div className="cell-time" style={{ fontSize: '0.74rem' }}>{m.label}</div>
                  <div style={{ fontSize: '1rem', fontWeight: 700, color: '#f8fafc', marginTop: 2 }}>{m.val}</div>
                </div>
              ))}
            </div>

            {topFeatures.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 }}>
                  <p className="detail-eyebrow" style={{ margin: 0 }}>Đặc trưng đóng góp chính (Feature Importance)</p>
                  <span className="cell-time" style={{ fontSize: '0.72rem' }}>
                    {modelMetadata?.featureSourceAvailable ? modelMetadata.featureSourceFile : 'Số liệu tham khảo'}
                  </span>
                </div>
                <div className="bar-list">
                  {topFeatures.map((f) => (
                    <div key={f.key} className="bar-row" style={{ gridTemplateColumns: '155px 1fr 56px' }}>
                      <span className="bar-label" style={{ fontSize: '0.8rem' }}>{f.label}</span>
                      <div className="bar-track">
                        <div
                          className="bar-fill"
                          style={{
                            width: `${Math.min(100, Math.round(f.importance * 100 * 2))}%`,
                            background: 'linear-gradient(90deg, #2563eb, #60a5fa)',
                          }}
                        />
                      </div>
                      <span className="bar-value" style={{ fontSize: '0.78rem' }}>{formatPct(f.importance)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {benchmarks.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="sort-toggle"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => setShowAllBenchmarks((prev) => !prev)}
                >
                  {showAllBenchmarks ? 'Thu gọn bảng đối chiếu thực nghiệm' : `Xem bảng đối chiếu ${benchmarks.length} cấu hình huấn luyện`}
                </button>

                {showAllBenchmarks && (
                  <div className="alert-table-scroll" style={{ marginTop: 10 }}>
                    <table className="data-table" style={{ width: '100%', minWidth: 0, fontSize: '0.76rem' }}>
                      <thead>
                        <tr>
                          <th scope="col" style={{ padding: '6px 8px' }}>Mô hình</th>
                          <th scope="col" style={{ padding: '6px 8px' }}>Cân bằng</th>
                          <th scope="col" style={{ padding: '6px 8px' }}>F1</th>
                          <th scope="col" style={{ padding: '6px 8px' }}>PR-AUC</th>
                        </tr>
                      </thead>
                      <tbody>
                        {benchmarks.map((b, idx) => (
                          <tr key={`${b.model}-${b.imbalanceMethod}-${idx}`}>
                            <td style={{ padding: '6px 8px', fontWeight: idx === 0 ? 700 : 400 }}>{b.model}</td>
                            <td style={{ padding: '6px 8px' }}>{b.imbalanceMethod}</td>
                            <td style={{ padding: '6px 8px' }}>{formatPct(b.f1)}</td>
                            <td style={{ padding: '6px 8px' }}>{formatPct(b.prAuc)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* LỊCH SỬ ĐIỀU CHỈNH CẤU HÌNH GẦN ĐÂY (HIỂN THỊ DIFF CŨ → MỚI) */}
          <section className="page-card" style={{ padding: 20 }}>
            <div style={{ marginBottom: 12 }}>
              <p className="detail-eyebrow">Kiểm soát thay đổi · Audit Trail</p>
              <h2 style={{ margin: '4px 0 0', fontSize: 17, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                <History size={17} color="#94a3b8" aria-hidden="true" />
                Lịch sử đề xuất & phê duyệt ngưỡng
              </h2>
            </div>

            {recentHistory.length === 0 ? (
              <p className="case-empty">Chưa có lần điều chỉnh cấu hình nào được ghi nhận.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {recentHistory.map((item) => {
                  const actionMeta = ACTION_BADGE_META[item.action] ;
                  const diff = parsePolicyDiff(item.details);
                  return (
                    <div
                      key={item.auditLogId}
                      style={{ padding: 12, borderRadius: 10, background: 'var(--panel-alt)', border: '1px solid var(--border)' }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: '0.84rem', color: 'var(--text)' }}>{item.actorName}</strong>
                          {actionMeta && (
                            <span
                              style={{
                                fontSize: '0.72rem',
                                padding: '2px 7px',
                                borderRadius: 999,
                                color: actionMeta.color,
                                background: actionMeta.bg,
                                fontWeight: 600,
                              }}
                            >
                              {actionMeta.label}
                            </span>
                          )}
                        </div>
                        <span className="cell-time" style={{ fontSize: '0.75rem' }}>{formatDate(item.createdAt)}</span>
                      </div>

                      {diff.items.length > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                          {diff.items.map((d) => (
                            <span
                              key={d.key}
                              style={{
                                fontSize: '0.76rem',
                                padding: '3px 8px',
                                borderRadius: 6,
                                background: 'rgba(15, 23, 42, 0.7)',
                                border: '1px solid var(--border)',
                                color: 'var(--text-soft)',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                              }}
                            >
                              <span>{d.label}:</span>
                              <span>{d.oldVal}</span>
                              <ArrowRight size={11} color="#94a3b8" aria-hidden="true" />
                              <strong style={{ color: '#f8fafc' }}>{d.newVal}</strong>
                            </span>
                          ))}
                        </div>
                      ) : diff.fallbackText ? (
                        <div style={{ marginTop: 6, fontSize: '0.8rem', color: '#93c5fd', fontWeight: 600 }}>
                          {diff.fallbackText}
                        </div>
                      ) : null}

                      {item.reason && (
                        <div className="cell-time" style={{ marginTop: 6, fontSize: '0.78rem' }}>
                          Lý do: {item.reason}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* MODAL GỬI ĐỀ XUẤT THAY ĐỔI (MAKER) */}
      <Modal
        open={confirmOpen}
        onClose={() => !saving && setConfirmOpen(false)}
        title="Gửi đề xuất điều chỉnh ngưỡng rủi ro"
        subtitle="Thay đổi sẽ chuyển sang trạng thái chờ Quản trị viên thứ hai phê duyệt trước khi áp dụng."
      >
        <table className="data-table" style={{ width: '100%', minWidth: 0, fontSize: '0.82rem' }}>
          <thead>
            <tr>
              <th scope="col" style={{ padding: '8px 10px' }}>Tham số</th>
              <th scope="col" style={{ padding: '8px 10px' }}>Hiện hành</th>
              <th scope="col" style={{ padding: '8px 10px' }}>Đề xuất mới</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.label}>
                <td style={{ padding: '8px 10px' }}>{c.label}</td>
                <td style={{ padding: '8px 10px', color: 'var(--text-soft)' }}>{c.oldVal}</td>
                <td style={{ padding: '8px 10px', color: '#60a5fa', fontWeight: 700 }}>{c.newVal}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <form className="case-form" onSubmit={handleSubmitProposal} style={{ marginTop: 14 }}>
          <label htmlFor="policy-change-reason">
            Lý do đề xuất điều chỉnh (bắt buộc, {MIN_REASON_LEN}–{MAX_REASON_LEN} ký tự)
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
            {REASON_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                style={{
                  padding: '3px 9px',
                  fontSize: '0.74rem',
                  borderRadius: 999,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  color: '#cbd5e1',
                  background: 'rgba(148, 163, 184, 0.1)',
                  border: '1px solid rgba(148, 163, 184, 0.25)',
                }}
                onClick={() => setReason(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <textarea
            id="policy-change-reason"
            rows={3}
            maxLength={MAX_REASON_LEN}
            placeholder="Ghi rõ căn cứ điều chỉnh ngưỡng cảnh báo để trình duyệt..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />

          {saveError && <p className="detail-action-error" role="alert">{saveError}</p>}

          <div className="case-form-actions" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
            <button type="button" className="sort-toggle" onClick={() => setConfirmOpen(false)} disabled={saving}>
              Hủy
            </button>
            <button
              type="submit"
              className="detail-primary-action"
              style={{ minHeight: 40, padding: '8px 18px' }}
              disabled={saving || reason.trim().length < MIN_REASON_LEN}
            >
              {saving ? 'Đang gửi...' : 'Gửi đề xuất duyệt'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL PHÊ DUYỆT / TỪ CHỐI / HỦY ĐỀ XUẤT (CHECKER / MAKER) */}
      <Modal
        open={Boolean(decisionMode)}
        onClose={() => !deciding && setDecisionMode(null)}
        title={
          decisionMode === 'approve'
            ? 'Phê duyệt & Áp dụng ngưỡng rủi ro mới'
            : decisionMode === 'reject'
              ? 'Từ chối đề xuất điều chỉnh ngưỡng'
              : 'Hủy đề xuất của bạn'
        }
        subtitle={
          decisionMode === 'approve'
            ? 'Thông số mới sẽ có hiệu lực ngay cho toàn bộ luồng chấm điểm giao dịch.'
            : decisionMode === 'reject'
              ? 'Hệ thống giữ nguyên bộ ngưỡng đang vận hành và ghi nhận lý do từ chối vào nhật ký.'
              : 'Rút lại đề xuất đang chờ duyệt.'
        }
      >
        <form className="case-form" onSubmit={handleConfirmDecision}>
          {decisionMode !== 'cancel' && (
            <>
              <label htmlFor="decision-comment">
                {decisionMode === 'approve' ? 'Ghi chú phê duyệt (không bắt buộc)' : 'Lý do từ chối (khuyến nghị)'}
              </label>
              <textarea
                id="decision-comment"
                rows={3}
                maxLength={MAX_REASON_LEN}
                placeholder={
                  decisionMode === 'approve'
                    ? 'Nhập ghi chú kiểm tra trước khi áp dụng...'
                    : 'Nêu rõ lý do chưa đồng ý điều chỉnh ngưỡng...'
                }
                value={decisionComment}
                onChange={(e) => setDecisionComment(e.target.value)}
              />
            </>
          )}

          {decisionError && <p className="detail-action-error" role="alert">{decisionError}</p>}

          <div className="case-form-actions" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" className="sort-toggle" onClick={() => setDecisionMode(null)} disabled={deciding}>
              Đóng
            </button>
            <button
              type="submit"
              className="detail-primary-action"
              style={{
                minHeight: 40,
                padding: '8px 18px',
                backgroundColor: decisionMode === 'reject' ? '#dc2626' : undefined,
              }}
              disabled={deciding}
            >
              {deciding
                ? 'Đang xử lý...'
                : decisionMode === 'approve'
                  ? 'Xác nhận áp dụng'
                  : decisionMode === 'reject'
                    ? 'Xác nhận từ chối'
                    : 'Xác nhận hủy'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}