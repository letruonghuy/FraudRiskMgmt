using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.DTOs;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FraudRiskMgmt.API.Controllers
{
    [Route("api/admin/risk-config")]
    [ApiController]
    [Authorize(Roles = "Admin")]
    public class AdminRiskConfigController : ControllerBase
    {
        private static readonly string[] ScoredTypes = { "TRANSFER", "CASH_OUT" };

        private static readonly Dictionary<string, string> FeatureViLabels = new(StringComparer.OrdinalIgnoreCase)
        {
            ["errorBalanceOrig"] = "Sai lệch số dư nguồn",
            ["oldbalanceOrg"] = "Số dư nguồn trước GD",
            ["newbalanceOrig"] = "Số dư nguồn sau GD",
            ["newbalanceDest"] = "Số dư đích sau GD",
            ["oldbalanceDest"] = "Số dư đích trước GD",
            ["errorBalanceDest"] = "Sai lệch số dư đích",
            ["amount"] = "Số tiền giao dịch",
            ["hour"] = "Khung giờ giao dịch",
            ["isMerchant"] = "Tài khoản đích Merchant",
            ["type_TRANSFER"] = "Loại GD Chuyển khoản",
            ["type_CASH_OUT"] = "Loại GD Rút tiền",
        };

        private readonly AppDbContext _db;
        private readonly MLService _mlService;
        private readonly RiskPolicy _riskPolicy;
        private readonly AuditLogService _auditLogService;
        private readonly IConfiguration _config;
        private readonly IWebHostEnvironment _env;

        public AdminRiskConfigController(
            AppDbContext db,
            MLService mlService,
            RiskPolicy riskPolicy,
            AuditLogService auditLogService,
            IConfiguration config,
            IWebHostEnvironment env)
        {
            _db = db;
            _mlService = mlService;
            _riskPolicy = riskPolicy;
            _auditLogService = auditLogService;
            _config = config;
            _env = env;
        }

        private int GetCurrentUserId()
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier)
                      ?? User.FindFirstValue("userId")
                      ?? User.FindFirstValue("sub");
            return int.TryParse(raw, out var id) ? id : 0;
        }

        private async Task<RiskPolicyConfig> GetOrCreateActiveConfigAsync()
        {
            var cfg = await _db.RiskPolicyConfigs
                .Include(c => c.UpdatedByUser)
                .Include(c => c.PendingRequestedByUser)
                .OrderBy(c => c.RiskPolicyConfigId)
                .FirstOrDefaultAsync();

            if (cfg != null) return cfg;

            cfg = new RiskPolicyConfig
            {
                AlertThreshold = _config.GetValue<double?>("RiskPolicy:AlertThreshold") ?? 0.32,
                HighConfidenceScore = _config.GetValue<double?>("RiskPolicy:HighConfidenceScore") ?? 0.85,
                LargeAmount = _config.GetValue<double?>("RiskPolicy:LargeAmount") ?? 1_500_000,
                UpdatedAt = DateTime.UtcNow,
                LastChangeReason = "Khởi tạo tham số mặc định"
            };
            _db.RiskPolicyConfigs.Add(cfg);
            await _db.SaveChangesAsync();
            return cfg;
        }

        // GET /api/admin/risk-config
        [HttpGet]
        public async Task<IActionResult> GetRiskConfig(CancellationToken ct)
        {
            var cfg = await GetOrCreateActiveConfigAsync();
            var mlHealth = await _mlService.CheckHealthAsync(ct);
            var modelMetadata = ReadModelMetadataFromCsv();

            var recentHistory = await _db.AuditLogs
                .AsNoTracking()
                .Include(a => a.User)
                .Where(a => a.EntityType == "RiskPolicy")
                .OrderByDescending(a => a.CreatedAt)
                .Take(8)
                .Select(a => new
                {
                    a.AuditLogId,
                    a.Action,
                    a.Details,
                    a.Reason,
                    a.CreatedAt,
                    ActorName = a.User != null ? a.User.FullName : $"User #{a.UserId}",
                    ActorEmail = a.User != null ? a.User.Email : string.Empty
                })
                .ToListAsync(ct);

            object? pendingProposal = null;
            if (cfg.PendingRequestedByUserId.HasValue
                && cfg.PendingAlertThreshold.HasValue
                && cfg.PendingHighConfidenceScore.HasValue
                && cfg.PendingLargeAmount.HasValue)
            {
                pendingProposal = new
                {
                    alertThreshold = cfg.PendingAlertThreshold.Value,
                    highConfidenceScore = cfg.PendingHighConfidenceScore.Value,
                    largeAmount = cfg.PendingLargeAmount.Value,
                    reason = cfg.PendingReason,
                    requestedByUserId = cfg.PendingRequestedByUserId.Value,
                    requestedByName = cfg.PendingRequestedByUser != null
                        ? cfg.PendingRequestedByUser.FullName
                        : $"User #{cfg.PendingRequestedByUserId.Value}",
                    requestedAt = cfg.PendingRequestedAt
                };
            }

            return Ok(new
            {
                policy = new
                {
                    cfg.RiskPolicyConfigId,
                    cfg.AlertThreshold,
                    cfg.HighConfidenceScore,
                    cfg.LargeAmount,
                    cfg.UpdatedAt,
                    UpdatedByName = cfg.UpdatedByUser != null ? cfg.UpdatedByUser.FullName : "Hệ thống (Mặc định)",
                    cfg.LastChangeReason,
                    RowVersion = Convert.ToBase64String(cfg.RowVersion)
                },
                pendingProposal,
                mlHealth,
                modelMetadata,
                recentHistory
            });
        }

        // GET /api/admin/risk-config/ml-health
        [HttpGet("ml-health")]
        public async Task<IActionResult> PingMlService(CancellationToken ct)
            => Ok(await _mlService.CheckHealthAsync(ct));

        // POST /api/admin/risk-config/simulate (Gom nhóm ngay trong SQL, không kéo vào RAM)
        [HttpPost("simulate")]
        public async Task<IActionResult> SimulateImpact([FromBody] RiskPolicyPayloadDto candidate, CancellationToken ct)
        {
            var validationError = ValidatePolicyValues(candidate);
            if (validationError != null)
                return BadRequest(new { message = validationError });

            var currentCfg = await GetOrCreateActiveConfigAsync();
            double curAlert = currentCfg.AlertThreshold;
            double curHigh = currentCfg.HighConfidenceScore;
            double curLarge = currentCfg.LargeAmount;

            double propAlert = Math.Round(candidate.AlertThreshold, 4);
            double propHigh = Math.Round(candidate.HighConfidenceScore, 4);
            double propLarge = Math.Round(candidate.LargeAmount, 2);

            var cutoff = DateTime.UtcNow.AddDays(-30);
            var windowLabel = "30 ngày gần nhất";

            var query = _db.Transactions
                .AsNoTracking()
                .Where(t => t.DeletedAt == null
                            && ScoredTypes.Contains(t.TransactionType)
                            && t.TransactionTime >= cutoff);

            if (!await query.AnyAsync(ct))
            {
                query = _db.Transactions
                    .AsNoTracking()
                    .Where(t => t.DeletedAt == null && ScoredTypes.Contains(t.TransactionType));

                windowLabel = await query.AnyAsync(ct)
                    ? "Toàn bộ giao dịch đã nạp (chưa có giao dịch mới trong 30 ngày qua)"
                    : "30 ngày gần nhất";
            }

            var agg = await query
                .GroupBy(_ => 1)
                .Select(g => new
                {
                    Total = g.Count(),
                    CurLow = g.Count(t => t.RiskScore >= curAlert && t.RiskScore < curHigh && t.Amount < curLarge),
                    CurMed = g.Count(t => t.RiskScore >= curAlert && t.RiskScore < curHigh && t.Amount >= curLarge),
                    CurHigh = g.Count(t => t.RiskScore >= curHigh && t.Amount < curLarge),
                    CurCrit = g.Count(t => t.RiskScore >= curHigh && t.Amount >= curLarge),

                    PropLow = g.Count(t => t.RiskScore >= propAlert && t.RiskScore < propHigh && t.Amount < propLarge),
                    PropMed = g.Count(t => t.RiskScore >= propAlert && t.RiskScore < propHigh && t.Amount >= propLarge),
                    PropHigh = g.Count(t => t.RiskScore >= propHigh && t.Amount < propLarge),
                    PropCrit = g.Count(t => t.RiskScore >= propHigh && t.Amount >= propLarge),

                    NewlyTriggered = g.Count(t => t.RiskScore < curAlert && t.RiskScore >= propAlert),
                    Suppressed = g.Count(t => t.RiskScore >= curAlert && t.RiskScore < propAlert),

                    Bin0 = g.Count(t => t.RiskScore < 0.1),
                    Bin1 = g.Count(t => t.RiskScore >= 0.1 && t.RiskScore < 0.2),
                    Bin2 = g.Count(t => t.RiskScore >= 0.2 && t.RiskScore < 0.3),
                    Bin3 = g.Count(t => t.RiskScore >= 0.3 && t.RiskScore < 0.4),
                    Bin4 = g.Count(t => t.RiskScore >= 0.4 && t.RiskScore < 0.5),
                    Bin5 = g.Count(t => t.RiskScore >= 0.5 && t.RiskScore < 0.6),
                    Bin6 = g.Count(t => t.RiskScore >= 0.6 && t.RiskScore < 0.7),
                    Bin7 = g.Count(t => t.RiskScore >= 0.7 && t.RiskScore < 0.8),
                    Bin8 = g.Count(t => t.RiskScore >= 0.8 && t.RiskScore < 0.9),
                    Bin9 = g.Count(t => t.RiskScore >= 0.9),
                })
                .FirstOrDefaultAsync(ct);

            int total = agg?.Total ?? 0;
            int curAlerts = (agg?.CurLow ?? 0) + (agg?.CurMed ?? 0) + (agg?.CurHigh ?? 0) + (agg?.CurCrit ?? 0);
            int propAlerts = (agg?.PropLow ?? 0) + (agg?.PropMed ?? 0) + (agg?.PropHigh ?? 0) + (agg?.PropCrit ?? 0);
            int delta = propAlerts - curAlerts;

            double? deltaPct = curAlerts > 0
                ? Math.Round((double)delta / curAlerts * 100, 1)
                : null;

            int[] bins = agg == null
                ? new int[10]
                : new[] { agg.Bin0, agg.Bin1, agg.Bin2, agg.Bin3, agg.Bin4, agg.Bin5, agg.Bin6, agg.Bin7, agg.Bin8, agg.Bin9 };

            var histogram = Enumerable.Range(0, 10)
                .Select(i => new ScoreBucketDto
                {
                    Range = $"{(i * 0.1):0.0}–{((i + 1) * 0.1):0.0}",
                    MinScore = Math.Round(i * 0.1, 1),
                    MaxScore = Math.Round((i + 1) * 0.1, 1),
                    Count = bins[i]
                })
                .ToList();

            return Ok(new RiskSimulationResultDto
            {
                WindowLabel = windowLabel,
                TotalScoredTransactions = total,
                CurrentAlerts = curAlerts,
                ProposedAlerts = propAlerts,
                DeltaAlerts = delta,
                DeltaPercent = deltaPct,
                NewlyTriggeredCount = agg?.NewlyTriggered ?? 0,
                SuppressedCount = agg?.Suppressed ?? 0,
                CurrentBreakdown = new RiskLevelBreakdownDto
                {
                    Safe = Math.Max(0, total - curAlerts),
                    Low = agg?.CurLow ?? 0,
                    Medium = agg?.CurMed ?? 0,
                    High = agg?.CurHigh ?? 0,
                    Critical = agg?.CurCrit ?? 0
                },
                ProposedBreakdown = new RiskLevelBreakdownDto
                {
                    Safe = Math.Max(0, total - propAlerts),
                    Low = agg?.PropLow ?? 0,
                    Medium = agg?.PropMed ?? 0,
                    High = agg?.PropHigh ?? 0,
                    Critical = agg?.PropCrit ?? 0
                },
                Histogram = histogram
            });
        }

        // POST /api/admin/risk-config/propose (Maker: gửi đề xuất điều chỉnh ngưỡng)
        // POST /api/admin/risk-config/propose (Maker: gửi đề xuất điều chỉnh ngưỡng)
        [HttpPost("propose")]
        public async Task<IActionResult> ProposeRiskConfig([FromBody] UpdateRiskPolicyRequest request, CancellationToken ct)
        {
            var validationError = ValidatePolicyValues(request);
            if (validationError != null)
                return BadRequest(new { message = validationError });

            var cfg = await GetOrCreateActiveConfigAsync();
            if (!TryApplyRowVersion(cfg, request.RowVersion))
                return BadRequest(new { message = "Thiếu mã phiên bản cấu hình (RowVersion)." });

            if (cfg.PendingRequestedByUserId.HasValue)
                return Conflict(new { message = "Đang có một đề xuất thay đổi ngưỡng chờ phê duyệt. Vui lòng xử lý đề xuất hiện tại trước." });

            var nextAlert = Math.Round(request.AlertThreshold, 4);
            var nextHighConf = Math.Round(request.HighConfidenceScore, 4);
            var nextLargeAmt = Math.Round(request.LargeAmount, 2);

            var diffJson = BuildDiffJson(
                cfg.AlertThreshold, nextAlert,
                cfg.HighConfidenceScore, nextHighConf,
                cfg.LargeAmount, nextLargeAmt);

            if (diffJson == null)
                return BadRequest(new { message = "Chưa có tham số nào thay đổi so với cấu hình hiện tại." });

            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            var trimmedReason = request.Reason.Trim();

            cfg.PendingAlertThreshold = nextAlert;
            cfg.PendingHighConfidenceScore = nextHighConf;
            cfg.PendingLargeAmount = nextLargeAmt;
            cfg.PendingReason = trimmedReason;
            cfg.PendingRequestedByUserId = actorId;
            cfg.PendingRequestedAt = DateTime.UtcNow;

            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateConcurrencyException)
            {
                return Conflict(new { message = "Cấu hình vừa được Quản trị viên khác cập nhật. Vui lòng tải lại trang để lấy dữ liệu mới nhất." });
            }

            await _auditLogService.LogAsync(
                userId: actorId,
                action: "ProposeRiskPolicy",
                entityType: "RiskPolicy",
                entityId: cfg.RiskPolicyConfigId,
                oldStatus: null,
                newStatus: "PendingApproval",
                reason: trimmedReason,
                details: diffJson);

            await tx.CommitAsync(ct);

            return Ok(new { message = "Đã gửi đề xuất thay đổi ngưỡng rủi ro. Cần một Quản trị viên khác phê duyệt để chính thức áp dụng." });
        }

        // POST /api/admin/risk-config/approve (Checker: Admin thứ hai phê duyệt & áp dụng)
        [HttpPost("approve")]
        public async Task<IActionResult> ApproveProposal([FromBody] PolicyDecisionRequest request, CancellationToken ct)
        {
            var cfg = await GetOrCreateActiveConfigAsync();
            if (!TryApplyRowVersion(cfg, request.RowVersion))
                return BadRequest(new { message = "Thiếu mã phiên bản cấu hình (RowVersion)." });

            if (!cfg.PendingRequestedByUserId.HasValue
                || !cfg.PendingAlertThreshold.HasValue
                || !cfg.PendingHighConfidenceScore.HasValue
                || !cfg.PendingLargeAmount.HasValue)
            {
                return BadRequest(new { message = "Hiện không có đề xuất thay đổi ngưỡng nào đang chờ duyệt." });
            }

            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            if (actorId == cfg.PendingRequestedByUserId.Value)
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Nguyên tắc Maker-Checker: Quản trị viên tạo đề xuất không được tự phê duyệt thay đổi của chính mình."
                });

            var nextAlert = cfg.PendingAlertThreshold.Value;
            var nextHighConf = cfg.PendingHighConfidenceScore.Value;
            var nextLargeAmt = cfg.PendingLargeAmount.Value;
            var reason = cfg.PendingReason ?? "Phê duyệt điều chỉnh ngưỡng rủi ro";

            var diffJson = BuildDiffJson(
                cfg.AlertThreshold, nextAlert,
                cfg.HighConfidenceScore, nextHighConf,
                cfg.LargeAmount, nextLargeAmt) ?? "{}";

            cfg.AlertThreshold = nextAlert;
            cfg.HighConfidenceScore = nextHighConf;
            cfg.LargeAmount = nextLargeAmt;
            cfg.UpdatedAt = DateTime.UtcNow;
            cfg.UpdatedByUserId = actorId;
            cfg.LastChangeReason = reason;

            ClearPendingFields(cfg);

            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateConcurrencyException)
            {
                return Conflict(new { message = "Đề xuất này vừa được xử lý bởi phiên làm việc khác. Vui lòng tải lại trang." });
            }

            await _auditLogService.LogAsync(
                userId: actorId,
                action: "ApproveRiskPolicy",
                entityType: "RiskPolicy",
                entityId: cfg.RiskPolicyConfigId,
                oldStatus: "PendingApproval",
                newStatus: "Applied",
                reason: string.IsNullOrWhiteSpace(request.Comment) ? reason : $"{reason} | Ghi chú duyệt: {request.Comment.Trim()}",
                details: diffJson);

            await tx.CommitAsync(ct);
            _riskPolicy.InvalidateCache();

            return Ok(new { message = "Đã phê duyệt và áp dụng chính sách ngưỡng rủi ro mới." });
        }

        // POST /api/admin/risk-config/reject (Checker: Admin thứ hai từ chối đề xuất)
        [HttpPost("reject")]
        public async Task<IActionResult> RejectProposal([FromBody] PolicyDecisionRequest request, CancellationToken ct)
        {
            var cfg = await GetOrCreateActiveConfigAsync();
            if (!TryApplyRowVersion(cfg, request.RowVersion))
                return BadRequest(new { message = "Thiếu mã phiên bản cấu hình (RowVersion)." });

            if (!cfg.PendingRequestedByUserId.HasValue)
                return BadRequest(new { message = "Hiện không có đề xuất nào đang chờ duyệt." });

            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            if (actorId == cfg.PendingRequestedByUserId.Value)
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Người tạo đề xuất hãy dùng chức năng Hủy đề xuất thay vì Từ chối."
                });

            var diffJson = BuildDiffJson(
                cfg.AlertThreshold, cfg.PendingAlertThreshold ?? cfg.AlertThreshold,
                cfg.HighConfidenceScore, cfg.PendingHighConfidenceScore ?? cfg.HighConfidenceScore,
                cfg.LargeAmount, cfg.PendingLargeAmount ?? cfg.LargeAmount) ?? "{}";

            var rejectReason = string.IsNullOrWhiteSpace(request.Comment)
                ? "Từ chối đề xuất điều chỉnh ngưỡng"
                : request.Comment.Trim();

            ClearPendingFields(cfg);

            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateConcurrencyException)
            {
                return Conflict(new { message = "Đề xuất này vừa được xử lý bởi phiên làm việc khác." });
            }

            await _auditLogService.LogAsync(
                userId: actorId,
                action: "RejectRiskPolicy",
                entityType: "RiskPolicy",
                entityId: cfg.RiskPolicyConfigId,
                oldStatus: "PendingApproval",
                newStatus: "Rejected",
                reason: rejectReason,
                details: diffJson);

            await tx.CommitAsync(ct);

            return Ok(new { message = "Đã từ chối đề xuất thay đổi ngưỡng." });
        }

        // POST /api/admin/risk-config/cancel (Maker: tự rút lại đề xuất của mình)
        [HttpPost("cancel")]
        public async Task<IActionResult> CancelOwnProposal([FromBody] PolicyDecisionRequest request, CancellationToken ct)
        {
            var cfg = await GetOrCreateActiveConfigAsync();
            if (!TryApplyRowVersion(cfg, request.RowVersion))
                return BadRequest(new { message = "Thiếu mã phiên bản cấu hình (RowVersion)." });

            if (!cfg.PendingRequestedByUserId.HasValue)
                return BadRequest(new { message = "Hiện không có đề xuất nào để hủy." });

            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            if (actorId != cfg.PendingRequestedByUserId.Value)
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Chỉ Quản trị viên đã tạo đề xuất mới có quyền tự hủy đề xuất này."
                });

            ClearPendingFields(cfg);

            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateConcurrencyException)
            {
                return Conflict(new { message = "Đề xuất này vừa được xử lý bởi phiên làm việc khác." });
            }

            await _auditLogService.LogAsync(
                userId: actorId,
                action: "CancelRiskPolicyProposal",
                entityType: "RiskPolicy",
                entityId: cfg.RiskPolicyConfigId,
                oldStatus: "PendingApproval",
                newStatus: "Cancelled",
                reason: "Người đề xuất tự hủy yêu cầu điều chỉnh ngưỡng",
                details: null);

            await tx.CommitAsync(ct);

            return Ok(new { message = "Đã hủy đề xuất thay đổi ngưỡng của bạn." });
        }

        private bool TryApplyRowVersion(RiskPolicyConfig cfg, string? base64RowVersion)
        {
            if (string.IsNullOrWhiteSpace(base64RowVersion)) return false;
            try
            {
                var clientBytes = Convert.FromBase64String(base64RowVersion);
                _db.Entry(cfg).Property(c => c.RowVersion).OriginalValue = clientBytes;
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void ClearPendingFields(RiskPolicyConfig cfg)
        {
            cfg.PendingAlertThreshold = null;
            cfg.PendingHighConfidenceScore = null;
            cfg.PendingLargeAmount = null;
            cfg.PendingReason = null;
            cfg.PendingRequestedByUserId = null;
            cfg.PendingRequestedAt = null;
        }

        private static string? BuildDiffJson(
            double oldAlert, double newAlert,
            double oldHigh, double newHigh,
            double oldLarge, double newLarge)
        {
            var diff = new Dictionary<string, object>();

            if (Math.Abs(oldAlert - newAlert) >= 0.0001)
                diff["alertThreshold"] = new { old = oldAlert, @new = newAlert };

            if (Math.Abs(oldHigh - newHigh) >= 0.0001)
                diff["highConfidenceScore"] = new { old = oldHigh, @new = newHigh };

            if (Math.Abs(oldLarge - newLarge) >= 0.01)
                diff["largeAmount"] = new { old = oldLarge, @new = newLarge };

            return diff.Count == 0 ? null : JsonSerializer.Serialize(diff);
        }

        private static string? ValidatePolicyValues(RiskPolicyPayloadDto p)
        {
            if (double.IsNaN(p.AlertThreshold) || p.AlertThreshold < 0.01 || p.AlertThreshold > 0.98)
                return "Ngưỡng kích hoạt cảnh báo (AlertThreshold) phải nằm trong khoảng 0,01 đến 0,98.";

            if (double.IsNaN(p.HighConfidenceScore) || p.HighConfidenceScore <= p.AlertThreshold || p.HighConfidenceScore > 0.99)
                return "Ngưỡng tin cậy cao (HighConfidenceScore) phải lớn hơn AlertThreshold và không vượt quá 0,99.";

            if (double.IsNaN(p.LargeAmount) || p.LargeAmount <= 0)
                return "Ngưỡng giao dịch giá trị lớn (LargeAmount) phải lớn hơn 0.";

            return null;
        }

        private string? ResolveReportFilePath(string configKey, string fileName)
        {
            var configuredPath = _config[configKey];
            if (!string.IsNullOrWhiteSpace(configuredPath))
            {
                var candidate = Path.GetFullPath(Path.Combine(_env.ContentRootPath, configuredPath));
                if (System.IO.File.Exists(candidate)) return candidate;
            }

            var dir = new DirectoryInfo(_env.ContentRootPath);
            for (int depth = 0; depth < 4 && dir != null; depth++, dir = dir.Parent)
            {
                var probe = Path.Combine(dir.FullName, "fraud-detection-ml", "reports", fileName);
                if (System.IO.File.Exists(probe)) return probe;
            }
            return null;
        }

        private object ReadModelMetadataFromCsv()
        {
            var compPath = ResolveReportFilePath("ModelMetadata:ComparisonCsvPath", "model_comparison.csv");
            var rows = new List<Dictionary<string, object>>();
            var sourceAvailable = false;

            if (compPath != null)
            {
                try
                {
                    var lines = System.IO.File.ReadAllLines(compPath)
                        .Where(l => !string.IsNullOrWhiteSpace(l))
                        .ToArray();

                    if (lines.Length > 1)
                    {
                        sourceAvailable = true;
                        for (int i = 1; i < lines.Length; i++)
                        {
                            var cols = lines[i].Split(',');
                            if (cols.Length < 9) continue;

                            rows.Add(new Dictionary<string, object>
                            {
                                ["model"] = cols[0].Trim(),
                                ["imbalanceMethod"] = cols[1].Trim(),
                                ["precision"] = ParseDoubleSafe(cols[2]),
                                ["recall"] = ParseDoubleSafe(cols[3]),
                                ["f1"] = ParseDoubleSafe(cols[4]),
                                ["rocAuc"] = ParseDoubleSafe(cols[5]),
                                ["prAuc"] = ParseDoubleSafe(cols[6]),
                                ["optimalThreshold"] = ParseDoubleSafe(cols[7]),
                                ["trainSeconds"] = ParseDoubleSafe(cols[8]),
                            });
                        }
                    }
                }
                catch
                {
                    sourceAvailable = false;
                }
            }

            var activeModel = rows.FirstOrDefault(r =>
                                  string.Equals(r["model"]?.ToString(), "Random Forest", StringComparison.OrdinalIgnoreCase) &&
                                  string.Equals(r["imbalanceMethod"]?.ToString(), "Trọng số lớp", StringComparison.OrdinalIgnoreCase))
                              ?? new Dictionary<string, object>
                              {
                                  ["model"] = "Random Forest",
                                  ["imbalanceMethod"] = "Trọng số lớp",
                                  ["precision"] = 0.999390,
                                  ["recall"] = 0.996957,
                                  ["f1"] = 0.998172,
                                  ["rocAuc"] = 0.998741,
                                  ["prAuc"] = 0.997570,
                                  ["optimalThreshold"] = 0.379446,
                                  ["trainSeconds"] = 42.4,
                              };

            var (topFeatures, featureSourceAvailable) = ReadTopFeaturesFromCsv();

            return new
            {
                sourceAvailable,
                sourceFile = "model_comparison.csv",
                featureSourceAvailable,
                featureSourceFile = "feature_importance.csv",
                datasetScope = "PaySim (6,36 triệu giao dịch) — chỉ huấn luyện và chấm điểm TRANSFER & CASH_OUT",
                evaluationSplit = "Tập test 554.082 giao dịch (1.643 gian lận); chọn ngưỡng tối ưu trên tập validation độc lập",
                activeModel,
                benchmarks = rows,
                topFeatures
            };
        }

        private (List<object> Features, bool FromCsv) ReadTopFeaturesFromCsv()
        {
            var featPath = ResolveReportFilePath("ModelMetadata:FeatureImportanceCsvPath", "feature_importance.csv");
            if (featPath != null)
            {
                try
                {
                    var lines = System.IO.File.ReadAllLines(featPath)
                        .Where(l => !string.IsNullOrWhiteSpace(l))
                        .ToArray();

                    if (lines.Length > 1)
                    {
                        var parsed = new List<object>();
                        for (int i = 1; i < lines.Length && parsed.Count < 6; i++)
                        {
                            var cols = lines[i].Split(',');
                            if (cols.Length < 2) continue;
                            var key = cols[0].Trim().Trim('"');
                            var imp = ParseDoubleSafe(cols[1]);
                            var label = FeatureViLabels.TryGetValue(key, out var vi) ? vi : key;
                            parsed.Add(new { key, label, importance = imp });
                        }
                        if (parsed.Count > 0) return (parsed, true);
                    }
                }
                catch
                {
                    // Fallback bên dưới
                }
            }

            var fallback = new List<object>
            {
                new { key = "errorBalanceOrig", label = "Sai lệch số dư nguồn", importance = 0.4518 },
                new { key = "oldbalanceOrg", label = "Số dư nguồn trước GD", importance = 0.1959 },
                new { key = "newbalanceOrig", label = "Số dư nguồn sau GD", importance = 0.1074 },
                new { key = "newbalanceDest", label = "Số dư đích sau GD", importance = 0.0799 },
                new { key = "amount", label = "Số tiền giao dịch", importance = 0.0513 },
            };
            return (fallback, false);
        }

        private static double ParseDoubleSafe(string raw)
            => double.TryParse(raw.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var val) ? val : 0;
    }
}