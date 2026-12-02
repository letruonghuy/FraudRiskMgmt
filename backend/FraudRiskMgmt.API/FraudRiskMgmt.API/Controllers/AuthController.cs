using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.DTOs;
using FraudRiskMgmt.API.Extensions;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;

namespace FraudRiskMgmt.API.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class AuthController : ControllerBase
    {
        private readonly AppDbContext _appDbContext;
        private readonly PasswordService _passwordService;
        private readonly JwtService _jwtService;
        private readonly AuditLogService _auditLogService;
        private readonly ILogger<AuthController> _logger;

        public AuthController(
            AppDbContext appDbContext,
            PasswordService passwordService,
            JwtService jwtService,
            AuditLogService auditLogService,
            ILogger<AuthController> logger)
        {
            _appDbContext = appDbContext;
            _passwordService = passwordService;
            _jwtService = jwtService;
            _auditLogService = auditLogService;
            _logger = logger;
        }

        [AllowAnonymous]
        [EnableRateLimiting("LoginLimiter")]
        [HttpPost("login")]
        public async Task<IActionResult> Login([FromBody] LoginRequest request)
        {
            try
            {
                var normalizedEmail = (request.Email ?? string.Empty).Trim().ToLowerInvariant();
                var shownEmail = normalizedEmail.Length > 160
                    ? normalizedEmail[..160] + "…"
                    : normalizedEmail;

                var user = await _appDbContext.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == normalizedEmail);

                if (user == null || !_passwordService.VerifyPassword(user, request.Password, user.PasswordHash))
                {
                    _logger.LogWarning("Login thất bại cho email: {Email}", shownEmail);
                    await _auditLogService.LogAsync(
                        userId: user?.UserId,
                        action: "LoginFailed",
                        entityType: "User",
                        entityId: user?.UserId ?? 0,
                        oldStatus: null,
                        newStatus: null,
                        reason: user == null ? "Email không tồn tại trong hệ thống" : "Mật khẩu không chính xác",
                        details: $"Email thử đăng nhập: {shownEmail}");
                    return Unauthorized(ApiResponse<object>.Fail("Email hoặc mật khẩu không đúng"));
                }

                if (!user.IsActive || user.DeletedAt != null)
                {
                    _logger.LogWarning("Login bị từ chối - Tài khoản đã bị khóa: {Email}", normalizedEmail);
                    await _auditLogService.LogAsync(
                        userId: user.UserId,
                        action: "LoginFailed",
                        entityType: "User",
                        entityId: user.UserId,
                        oldStatus: "Locked",
                        newStatus: "Locked",
                        reason: "Tài khoản đang bị khóa hoặc đã vô hiệu hóa",
                        details: $"Từ chối đăng nhập tài khoản bị khóa: {normalizedEmail}");
                    return Unauthorized(ApiResponse<object>.Fail("Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên."));
                }

                user.LastLoginAt = DateTime.UtcNow;
                await _appDbContext.SaveChangesAsync();

                await _auditLogService.LogAsync(
                    userId: user.UserId,
                    action: "LoginSuccess",
                    entityType: "User",
                    entityId: user.UserId,
                    oldStatus: null,
                    newStatus: null,
                    reason: "Đăng nhập hệ thống thành công",
                    details: $"{normalizedEmail} ({user.Role}) đăng nhập thành công");

                _logger.LogInformation("Login thành công: {Email}, Role: {Role}", normalizedEmail, user.Role);
                return Ok(ApiResponse<LoginResponse>.Ok(new LoginResponse
                {
                    UserId = user.UserId,
                    FullName = user.FullName,
                    Email = user.Email,
                    Role = user.Role.ToString(),
                    MustChangePassword = user.MustChangePassword,
                    Token = _jwtService.GenerateToken(user)
                }));
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Lỗi hệ thống khi đăng nhập: {Email}", request.Email);
                return StatusCode(500, ApiResponse<object>.Fail("Đã xảy ra lỗi trong quá trình đăng nhập"));
            }
        }

        [Authorize]
        [HttpPost("change-password")]
        public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordRequest request)
        {
            var rawUserId = User.FindFirstValue(ClaimTypes.NameIdentifier)
                            ?? User.FindFirstValue("userId")
                            ?? User.FindFirstValue("sub");

            if (!int.TryParse(rawUserId, out var userId) || userId <= 0)
                return Unauthorized(ApiResponse<object>.Fail("Phiên đăng nhập không hợp lệ."));

            var user = await _appDbContext.Users
                .FirstOrDefaultAsync(u => u.UserId == userId && u.DeletedAt == null);

            if (user == null || !user.IsActive)
                return Unauthorized(ApiResponse<object>.Fail("Tài khoản không tồn tại hoặc đã bị khóa."));

            if (!_passwordService.VerifyPassword(user, request.CurrentPassword, user.PasswordHash))
                return BadRequest(ApiResponse<object>.Fail("Mật khẩu hiện tại không chính xác."));

            if (_passwordService.VerifyPassword(user, request.NewPassword, user.PasswordHash))
                return BadRequest(ApiResponse<object>.Fail("Mật khẩu mới không được trùng với mật khẩu tạm thời hiện tại."));

            if (!string.IsNullOrEmpty(user.PreviousPasswordHash)
                && _passwordService.VerifyPassword(user, request.NewPassword, user.PreviousPasswordHash))
            {
                return BadRequest(ApiResponse<object>.Fail("Mật khẩu mới không được trùng với mật khẩu bạn đã sử dụng ở lần trước đó."));
            }

            await using var tx = await _appDbContext.Database.BeginTransactionAsync();

            user.PasswordHash = _passwordService.HashPassword(user, request.NewPassword);
            user.PreviousPasswordHash = null;
            user.MustChangePassword = false;
            user.SecurityStamp = Guid.NewGuid().ToString("N");
            await _appDbContext.SaveChangesAsync();

            await _auditLogService.LogAsync(
                userId: user.UserId,
                action: "ChangePassword",
                entityType: "User",
                entityId: user.UserId,
                oldStatus: null,
                newStatus: null,
                reason: "Nhân sự tự thiết lập mật khẩu cá nhân",
                details: $"{user.Email} đã hoàn tất đổi mật khẩu riêng");

            await tx.CommitAsync();

            return Ok(ApiResponse<LoginResponse>.Ok(new LoginResponse
            {
                UserId = user.UserId,
                FullName = user.FullName,
                Email = user.Email,
                Role = user.Role.ToString(),
                MustChangePassword = false,
                Token = _jwtService.GenerateToken(user)
            }, "Đổi mật khẩu thành công."));
        }
    }
}