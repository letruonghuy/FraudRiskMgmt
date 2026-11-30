using System.Security.Claims;
using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.DTOs;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FraudRiskMgmt.API.Controllers
{
    [Route("api/admin/users")]
    [ApiController]
    [Authorize(Roles = "Admin")]
    public class AdminUsersController : ControllerBase
    {
        private readonly AppDbContext _db;
        private readonly PasswordService _passwordService;
        private readonly AuditLogService _auditLogService;

        public AdminUsersController(
            AppDbContext db,
            PasswordService passwordService,
            AuditLogService auditLogService)
        {
            _db = db;
            _passwordService = passwordService;
            _auditLogService = auditLogService;
        }

        private int GetCurrentUserId()
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier)
                      ?? User.FindFirstValue("userId")
                      ?? User.FindFirstValue("sub");
            return int.TryParse(raw, out var id) ? id : 0;
        }

        private static readonly string[] ReleasableAlertStatuses =
    { AlertStatuses.Assigned, AlertStatuses.UnderReview, AlertStatuses.Reopened };

        private static readonly string[] ActiveCaseStatuses =
            { CaseStatuses.Open, CaseStatuses.Investigating, CaseStatuses.Rework, CaseStatuses.PendingApproval };

        // Chỉ nhận đúng tên role; chặn "99" và "Admin,Officer"
        private static bool TryParseRole(string? raw, out UserRole role)
        {
            role = default;
            var name = raw?.Trim();
            return !string.IsNullOrEmpty(name)
                && Enum.GetNames<UserRole>().Contains(name, StringComparer.OrdinalIgnoreCase)
                && Enum.TryParse(name, true, out role);
        }

        // Trả alert đang xử lý của Officer về hàng đợi, trả về danh sách AlertId đã trả
        private async Task<List<int>> ReleaseInProgressAlertsAsync(int userId)
        {
            var ids = await _db.Alerts
                .Where(a => a.DeletedAt == null && a.AssignedTo == userId && ReleasableAlertStatuses.Contains(a.Status))
                .Select(a => a.AlertId)
                .ToListAsync();

            if (ids.Count > 0)
            {
                await _db.Alerts
                    .Where(a => ids.Contains(a.AlertId))
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(a => a.AssignedTo, (int?)null)
                        .SetProperty(a => a.Status, AlertStatuses.New));
            }
            return ids;
        }

        private Task<int> CountOpenCasesAsync(int userId) =>
            _db.Cases.CountAsync(c => c.DeletedAt == null && c.OpenedBy == userId && ActiveCaseStatuses.Contains(c.Status));

        private static string ReleaseNote(List<int> ids) =>
            ids.Count == 0
                ? string.Empty
                : $" | Trả {ids.Count} cảnh báo về hàng đợi: "
                  + string.Join(", ", ids.Take(20).Select(i => "#" + i))
                  + (ids.Count > 20 ? ", …" : "");

        // GET /api/admin/users?page=1&pageSize=10&search=&role=&status=
        [HttpGet]
        public async Task<IActionResult> GetUsers(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? search = null,
            [FromQuery] string? role = null,
            [FromQuery] string? status = null)
        {
            page = Math.Max(1, page);
            pageSize = Math.Clamp(pageSize, 1, 50);

            var query = _db.Users.AsNoTracking().Where(u => u.DeletedAt == null);

            if (!string.IsNullOrWhiteSpace(search))
            {
                var keyword = search.Trim().ToLower();
                query = query.Where(u =>
                    u.FullName.ToLower().Contains(keyword) ||
                    u.Email.ToLower().Contains(keyword) ||
                    u.UserId.ToString() == keyword);
            }
            if (!string.IsNullOrWhiteSpace(role) && TryParseRole(role, out var parsedRole))
            {
                query = query.Where(u => u.Role == parsedRole);
            }

            if (!string.IsNullOrWhiteSpace(status))
            {
                if (status.Equals("active", StringComparison.OrdinalIgnoreCase))
                    query = query.Where(u => u.IsActive);
                else if (status.Equals("locked", StringComparison.OrdinalIgnoreCase))
                    query = query.Where(u => !u.IsActive);
            }

            var totalCount = await query.CountAsync();
            var items = await query
                .OrderByDescending(u => u.CreatedAt)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .Select(u => new AdminUserDto
                {
                    UserId = u.UserId,
                    FullName = u.FullName,
                    Email = u.Email,
                    Role = u.Role.ToString(),
                    IsActive = u.IsActive,
                    MustChangePassword = u.MustChangePassword,
                    CreatedAt = u.CreatedAt,
                    LastLoginAt = u.LastLoginAt
                })
                .ToListAsync();

            var activeCount = await _db.Users.CountAsync(u => u.DeletedAt == null && u.IsActive);
            var lockedCount = await _db.Users.CountAsync(u => u.DeletedAt == null && !u.IsActive);

            return Ok(new
            {
                items,
                page,
                pageSize,
                totalCount,
                activeCount,
                lockedCount
            });
        }

        // POST /api/admin/users
        // POST /api/admin/users
        [HttpPost]
        public async Task<IActionResult> CreateUser([FromBody] CreateUserRequest request)
        {
            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            if (!TryParseRole(request.Role, out var targetRole))
                return BadRequest(new { message = "Vai trò không hợp lệ (chỉ chấp nhận Admin, Officer, Manager)." });

            var normalizedEmail = request.Email.Trim().ToLowerInvariant();
            if (await _db.Users.AnyAsync(u => u.Email.ToLower() == normalizedEmail))
                return Conflict(new { message = $"Email '{normalizedEmail}' đã tồn tại trong hệ thống." });

            var user = new User
            {
                FullName = request.FullName.Trim(),
                Email = normalizedEmail,
                Role = targetRole,
                IsActive = true,
                MustChangePassword = true,
                CreatedAt = DateTime.UtcNow
            };
            user.PasswordHash = _passwordService.HashPassword(user, request.Password);

            await using var tx = await _db.Database.BeginTransactionAsync();

            _db.Users.Add(user);
            await _db.SaveChangesAsync(); // sinh UserId

            await _auditLogService.LogAsync(
                userId: actorId, action: "CreateUser", entityType: "User", entityId: user.UserId,
                oldStatus: null, newStatus: "Active",
                reason: $"Cấp mới tài khoản {user.Email} ({user.Role})",
                details: $"Email: {user.Email} | Vai trò: {user.Role}");

            await tx.CommitAsync();

            return Ok(new AdminUserDto
            {
                UserId = user.UserId,
                FullName = user.FullName,
                Email = user.Email,
                Role = user.Role.ToString(),
                IsActive = user.IsActive,
                CreatedAt = user.CreatedAt,
                LastLoginAt = user.LastLoginAt,
                MustChangePassword = user.MustChangePassword
            });
        }

        // PUT /api/admin/users/{id}/role
        [HttpPut("{id:int}/role")]
        public async Task<IActionResult> UpdateUserRole(int id, [FromBody] UpdateUserRoleRequest request)
        {
            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            if (!TryParseRole(request.Role, out var nextRole))
                return BadRequest(new { message = "Vai trò mới không hợp lệ." });

            if (actorId == id)
                return BadRequest(new { message = "Không thể tự thay đổi vai trò của chính tài khoản đang đăng nhập." });

            var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == id && u.DeletedAt == null);
            if (user == null)
                return NotFound(new { message = "Không tìm thấy người dùng." });

            if (user.Role == nextRole)
                return BadRequest(new { message = $"Người dùng hiện đã giữ vai trò {nextRole}." });

            if (user.Role == UserRole.Admin && user.IsActive && nextRole != UserRole.Admin)
            {
                var otherActiveAdmins = await _db.Users.CountAsync(u =>
                    u.DeletedAt == null && u.IsActive && u.Role == UserRole.Admin && u.UserId != id);
                if (otherActiveAdmins == 0)
                    return BadRequest(new { message = "Hệ thống phải có ít nhất 1 tài khoản Admin đang hoạt động." });
            }

            var prevRole = user.Role;

            await using var tx = await _db.Database.BeginTransactionAsync();

            user.Role = nextRole;
            user.SecurityStamp = Guid.NewGuid().ToString("N");
            await _db.SaveChangesAsync();

            var released = new List<int>();
            var openCases = 0;
            if (prevRole == UserRole.Officer)
            {
                released = await ReleaseInProgressAlertsAsync(user.UserId);
                openCases = await CountOpenCasesAsync(user.UserId);
            }

            await _auditLogService.LogAsync(
                userId: actorId, action: "ChangeUserRole", entityType: "User", entityId: user.UserId,
                oldStatus: prevRole.ToString(), newStatus: nextRole.ToString(),
                reason: request.Reason.Trim(),
                details: $"{user.Email}: {prevRole} → {nextRole}{ReleaseNote(released)}");

            await tx.CommitAsync();

            return Ok(new { message = "Đã cập nhật vai trò người dùng.", releasedAlerts = released.Count, openCases });
        }

        // PUT /api/admin/users/{id}/status
        [HttpPut("{id:int}/status")]
        public async Task<IActionResult> ToggleUserStatus(int id, [FromBody] ToggleUserStatusRequest request)
        {
            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            if (actorId == id)
                return BadRequest(new { message = "Không thể tự khóa hoặc vô hiệu hóa chính tài khoản đang đăng nhập." });

            var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == id && u.DeletedAt == null);
            if (user == null)
                return NotFound(new { message = "Không tìm thấy người dùng." });

            if (user.IsActive == request.IsActive)
                return BadRequest(new { message = request.IsActive ? "Tài khoản này đang hoạt động." : "Tài khoản này đã bị khóa." });

            if (!request.IsActive && user.Role == UserRole.Admin)
            {
                var otherActiveAdmins = await _db.Users.CountAsync(u =>
                    u.DeletedAt == null && u.IsActive && u.Role == UserRole.Admin && u.UserId != id);
                if (otherActiveAdmins == 0)
                    return BadRequest(new { message = "Không thể khóa tài khoản Admin hoạt động cuối cùng của hệ thống." });
            }

            var oldStatus = user.IsActive ? "Active" : "Locked";
            var newStatus = request.IsActive ? "Active" : "Locked";

            await using var tx = await _db.Database.BeginTransactionAsync();

            user.IsActive = request.IsActive;
            user.SecurityStamp = Guid.NewGuid().ToString("N");
            await _db.SaveChangesAsync();

            var released = new List<int>();
            var openCases = 0;
            if (!request.IsActive && user.Role == UserRole.Officer)
            {
                released = await ReleaseInProgressAlertsAsync(user.UserId);
                openCases = await CountOpenCasesAsync(user.UserId);
            }

            await _auditLogService.LogAsync(
                userId: actorId, action: request.IsActive ? "UnlockUser" : "LockUser",
                entityType: "User", entityId: user.UserId,
                oldStatus: oldStatus, newStatus: newStatus,
                reason: request.Reason.Trim(),
                details: $"{user.Email}: {oldStatus} → {newStatus}{ReleaseNote(released)}");

            await tx.CommitAsync();

            return Ok(new
            {
                message = request.IsActive ? "Đã mở khóa tài khoản." : "Đã khóa tài khoản.",
                releasedAlerts = released.Count,
                openCases
            });
        }

        // PUT /api/admin/users/{id}/reset-password
        [HttpPut("{id:int}/reset-password")]
        public async Task<IActionResult> ResetPassword(int id, [FromBody] ResetUserPasswordRequest request)
        {
            var actorId = GetCurrentUserId();
            if (actorId <= 0) return Unauthorized();

            var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == id && u.DeletedAt == null);
            if (user == null)
                return NotFound(new { message = "Không tìm thấy người dùng." });

            if (user.MustChangePassword && _passwordService.VerifyPassword(user, request.NewPassword, user.PasswordHash))
            {
                return BadRequest(new { message = "Mật khẩu tạm mới không được trùng mật khẩu tạm hiện tại." });
            }

            await using var tx = await _db.Database.BeginTransactionAsync();

            if (!user.MustChangePassword)
            {
                user.PreviousPasswordHash = user.PasswordHash;
            }

            user.PasswordHash = _passwordService.HashPassword(user, request.NewPassword);
            user.MustChangePassword = true;
            user.SecurityStamp = Guid.NewGuid().ToString("N");
            await _db.SaveChangesAsync();

            await _auditLogService.LogAsync(
                userId: actorId, action: "ResetUserPassword", entityType: "User", entityId: user.UserId,
                oldStatus: null, newStatus: null,
                reason: request.Reason.Trim(),
                details: $"Đặt lại mật khẩu tạm thời cho {user.Email} (yêu cầu đổi khi đăng nhập)");

            await tx.CommitAsync();

            return Ok(new { message = "Đã đặt lại mật khẩu tạm thời. Nhân viên sẽ phải đổi mật khẩu khi đăng nhập." });
        }
    }
}