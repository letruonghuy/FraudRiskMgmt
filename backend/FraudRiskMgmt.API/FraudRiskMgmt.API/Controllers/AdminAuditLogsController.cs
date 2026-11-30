using System.Globalization;
using System.Security.Claims;
using System.Text;
using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace FraudRiskMgmt.API.Controllers
{
    [Route("api/admin/audit-logs")]
    [ApiController]
    [Authorize(Roles = "Admin")]
    public class AdminAuditLogsController : ControllerBase
    {
        private const string SummaryCacheKey = "AuditLogs:SummaryMeta";
        private const int MaxExportRows = 5000;

        private readonly AppDbContext _db;
        private readonly IMemoryCache _cache;
        private readonly AuditLogService _auditLogService;

        public AdminAuditLogsController(
            AppDbContext db,
            IMemoryCache cache,
            AuditLogService auditLogService)
        {
            _db = db;
            _cache = cache;
            _auditLogService = auditLogService;
        }

        private int? GetCurrentUserId()
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier)
                      ?? User.FindFirstValue("userId")
                      ?? User.FindFirstValue("sub");
            return int.TryParse(raw, out var id) && id > 0 ? id : null;
        }

        // GET /api/admin/audit-logs/summary (Cache 30s cho số đếm tab & dropdown lọc)
        [HttpGet("summary")]
        public async Task<IActionResult> GetSummary(CancellationToken ct = default)
        {
            if (_cache.TryGetValue(SummaryCacheKey, out object? cached) && cached != null)
                return Ok(cached);

            var typeGroups = await _db.AuditLogs
                .AsNoTracking()
                .GroupBy(a => a.EntityType)
                .Select(g => new { EntityType = g.Key, Count = g.Count() })
                .ToListAsync(ct);

            var userCount = typeGroups
                .Where(g => string.Equals(g.EntityType, "User", StringComparison.OrdinalIgnoreCase))
                .Sum(g => g.Count);
            var policyCount = typeGroups
                .Where(g => string.Equals(g.EntityType, "RiskPolicy", StringComparison.OrdinalIgnoreCase))
                .Sum(g => g.Count);
            var totalAllCount = typeGroups.Sum(g => g.Count);
            var opsCount = Math.Max(0, totalAllCount - userCount - policyCount);

            var actors = await _db.AuditLogs
                .AsNoTracking()
                .Where(a => a.User != null)
                .Select(a => new
                {
                    a.UserId,
                    FullName = a.User!.FullName,
                    Email = a.User!.Email
                })
                .Distinct()
                .OrderBy(u => u.FullName)
                .ToListAsync(ct);

            var actions = await _db.AuditLogs
                .AsNoTracking()
                .Select(a => a.Action)
                .Distinct()
                .OrderBy(x => x)
                .ToListAsync(ct);

            var payload = new
            {
                counts = new
                {
                    all = totalAllCount,
                    user = userCount,
                    policy = policyCount,
                    ops = opsCount
                },
                actors,
                actions
            };

            _cache.Set(SummaryCacheKey, payload, TimeSpan.FromSeconds(30));
            return Ok(payload);
        }

        // GET /api/admin/audit-logs (Chỉ truy vấn dữ liệu phân trang)
        [HttpGet]
        public async Task<IActionResult> GetAuditLogs(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 15,
            [FromQuery] string? scope = null,
            [FromQuery] string? action = null,
            [FromQuery] int? actorId = null,
            [FromQuery] string? fromDate = null,
            [FromQuery] string? toDate = null,
            [FromQuery] string? search = null,
            CancellationToken ct = default)
        {
            page = Math.Max(1, page);
            pageSize = Math.Clamp(pageSize, 5, 100);

            var query = BuildFilteredQuery(scope, action, actorId, fromDate, toDate, search);
            var totalCount = await query.CountAsync(ct);

            var items = await query
                .OrderByDescending(a => a.CreatedAt)
                .ThenByDescending(a => a.AuditLogId)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .Select(a => new
                {
                    a.AuditLogId,
                    a.UserId,
                    ActorName = a.User != null
                        ? a.User.FullName
                        : (a.UserId.HasValue ? $"User #{a.UserId}" : "Khách chưa xác thực"),
                    ActorEmail = a.User != null ? a.User.Email : string.Empty,
                    ActorRole = a.User != null ? a.User.Role.ToString() : string.Empty,
                    a.Action,
                    a.EntityType,
                    a.EntityId,
                    a.OldStatus,
                    a.NewStatus,
                    a.Reason,
                    a.Details,
                    a.CreatedAt
                })
                .ToListAsync(ct);

            return Ok(new
            {
                page,
                pageSize,
                totalCount,
                items
            });
        }

        // GET /api/admin/audit-logs/export
        [HttpGet("export")]
        public async Task<IActionResult> ExportCsv(
            [FromQuery] string? scope = null,
            [FromQuery] string? action = null,
            [FromQuery] int? actorId = null,
            [FromQuery] string? fromDate = null,
            [FromQuery] string? toDate = null,
            [FromQuery] string? search = null,
            CancellationToken ct = default)
        {
            var query = BuildFilteredQuery(scope, action, actorId, fromDate, toDate, search);

            var rawRows = await query
                .OrderByDescending(a => a.CreatedAt)
                .ThenByDescending(a => a.AuditLogId)
                .Take(MaxExportRows + 1)
                .Select(a => new
                {
                    a.AuditLogId,
                    a.CreatedAt,
                    ActorName = a.User != null
                        ? a.User.FullName
                        : (a.UserId.HasValue ? $"User #{a.UserId}" : "Khách chưa xác thực"),
                    ActorEmail = a.User != null ? a.User.Email : string.Empty,
                    ActorRole = a.User != null ? a.User.Role.ToString() : string.Empty,
                    a.EntityType,
                    a.EntityId,
                    a.Action,
                    a.OldStatus,
                    a.NewStatus,
                    a.Details,
                    a.Reason
                })
                .ToListAsync(ct);

            var isTruncated = rawRows.Count > MaxExportRows;
            var rows = isTruncated ? rawRows.Take(MaxExportRows).ToList() : rawRows;

            var sb = new StringBuilder();
            sb.AppendLine("AuditLogId,ThoiGian_UTC+7,NguoiThucHien,Email,VaiTro,DoiTuong,MaDoiTuong,HanhDong,TrangThaiCu,TrangThaiMoi,ChiTietThayDoi,LyDo");

            foreach (var r in rows)
            {
                var vnTime = r.CreatedAt.AddHours(7).ToString("HH:mm:ss dd/MM/yyyy", CultureInfo.InvariantCulture);
                sb.AppendLine(string.Join(",",
                    r.AuditLogId,
                    EscapeCsv(vnTime),
                    EscapeCsv(r.ActorName),
                    EscapeCsv(r.ActorEmail),
                    EscapeCsv(r.ActorRole),
                    EscapeCsv(r.EntityType),
                    r.EntityId,
                    EscapeCsv(r.Action),
                    EscapeCsv(r.OldStatus),
                    EscapeCsv(r.NewStatus),
                    EscapeCsv(r.Details),
                    EscapeCsv(r.Reason)));
            }

            // Ghi lại dấu vết hành động xuất dữ liệu kiểm toán
            await _auditLogService.LogAsync(
                userId: GetCurrentUserId(),
                action: "ExportAuditLogs",
                entityType: "AuditLog",
                entityId: 0,
                oldStatus: null,
                newStatus: null,
                reason: "Xuất nhật ký kiểm toán ra tệp CSV",
                details: $"Đã xuất {rows.Count} bản ghi (scope={scope ?? "all"}, truncated={isTruncated})");

            _cache.Remove(SummaryCacheKey);

            Response.Headers["X-Export-Count"] = rows.Count.ToString(CultureInfo.InvariantCulture);
            Response.Headers["X-Export-Truncated"] = isTruncated ? "true" : "false";

            var bytes = Encoding.UTF8.GetPreamble()
                .Concat(Encoding.UTF8.GetBytes(sb.ToString()))
                .ToArray();

            var fileName = $"audit_logs_{DateTime.UtcNow.AddHours(7):yyyyMMdd_HHmm}.csv";
            return File(bytes, "text/csv; charset=utf-8", fileName);
        }

        private IQueryable<Models.AuditLog> BuildFilteredQuery(
            string? scope,
            string? action,
            int? actorId,
            string? fromDate,
            string? toDate,
            string? search)
        {
            var query = _db.AuditLogs
                .AsNoTracking()
                .Include(a => a.User)
                .AsQueryable();

            if (!string.IsNullOrWhiteSpace(scope))
            {
                switch (scope.Trim().ToLowerInvariant())
                {
                    case "user":
                        query = query.Where(a => a.EntityType == "User");
                        break;
                    case "policy":
                        query = query.Where(a => a.EntityType == "RiskPolicy");
                        break;
                    case "ops":
                        query = query.Where(a => a.EntityType != "User" && a.EntityType != "RiskPolicy");
                        break;
                }
            }

            if (!string.IsNullOrWhiteSpace(action))
            {
                var act = action.Trim();
                query = query.Where(a => a.Action == act);
            }

            if (actorId.HasValue && actorId.Value > 0)
            {
                query = query.Where(a => a.UserId == actorId.Value);
            }

            if (DateTime.TryParseExact(fromDate?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedFrom))
            {
                var utcFrom = DateTime.SpecifyKind(parsedFrom, DateTimeKind.Utc).AddHours(-7);
                query = query.Where(a => a.CreatedAt >= utcFrom);
            }

            if (DateTime.TryParseExact(toDate?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedTo))
            {
                var utcToExclusive = DateTime.SpecifyKind(parsedTo.AddDays(1), DateTimeKind.Utc).AddHours(-7);
                query = query.Where(a => a.CreatedAt < utcToExclusive);
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim();
                var numericRaw = term.TrimStart('#');
                if (int.TryParse(numericRaw, out var idVal))
                {
                    query = query.Where(a =>
                        a.AuditLogId == idVal ||
                        a.EntityId == idVal ||
                        (a.Reason != null && a.Reason.Contains(term)) ||
                        (a.Details != null && a.Details.Contains(term)));
                }
                else
                {
                    query = query.Where(a =>
                        a.Action.Contains(term) ||
                        a.EntityType.Contains(term) ||
                        (a.Reason != null && a.Reason.Contains(term)) ||
                        (a.Details != null && a.Details.Contains(term)) ||
                        (a.OldStatus != null && a.OldStatus.Contains(term)) ||
                        (a.NewStatus != null && a.NewStatus.Contains(term)) ||
                        (a.User != null && (a.User.FullName.Contains(term) || a.User.Email.Contains(term))));
                }
            }

            return query;
        }

        private static string EscapeCsv(string? value)
        {
            if (string.IsNullOrEmpty(value)) return string.Empty;
            var trimmed = value.TrimStart();
            var safe = trimmed.Length > 0 && "=+-@\t\r".Contains(trimmed[0])
                ? "'" + value
                : value;
            return $"\"{safe.Replace("\"", "\"\"")}\"";
        }
    }
}