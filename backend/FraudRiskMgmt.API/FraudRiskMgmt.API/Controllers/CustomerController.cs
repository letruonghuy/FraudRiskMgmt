using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.Extensions;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;

namespace FraudRiskMgmt.API.Controllers
{
    [Authorize(Roles = "Officer,Manager")]
    [Route("api/[controller]")]
    [ApiController]
    public class CustomerController : ControllerBase
    {
        private readonly AppDbContext _db;
        private readonly AuditLogService _auditLogService;

        public record UnlockCustomerRequest(string Reason);

        public CustomerController(AppDbContext db, AuditLogService auditLogService)
        {
            _db = db;
            _auditLogService = auditLogService;
        }

        [HttpGet]
        public async Task<IActionResult> GetCustomers(
            [FromQuery] string? status = null,
            [FromQuery] string? search = null)
        {
            var query = _db.Customers
                .AsNoTracking()
                .Where(c => c.DeletedAt == null);

            if (!string.IsNullOrWhiteSpace(status))
                query = query.Where(c => c.Status == status.Trim());

            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim();
                query = query.Where(c => c.AccountNumber.Contains(term) || c.FullName.Contains(term));
            }

            var items = await query
                .OrderByDescending(c => c.LockedAt ?? c.CreatedAt)
                .Take(100)
                .Select(c => new
                {
                    c.CustomerId,
                    c.FullName,
                    c.AccountNumber,
                    c.Status,
                    c.LockedAt,
                    c.LockReason,
                    c.LockedByCaseId,
                    c.UnlockedAt,
                    c.UnlockReason,
                    c.CreatedAt
                })
                .ToListAsync();

            return Ok(items);
        }

        [HttpGet("{id:int}")]
        public async Task<IActionResult> GetCustomerById(int id)
        {
            var customer = await _db.Customers
                .AsNoTracking()
                .Where(c => c.CustomerId == id && c.DeletedAt == null)
                .Select(c => new
                {
                    c.CustomerId,
                    c.FullName,
                    c.AccountNumber,
                    c.Status,
                    c.LockedAt,
                    c.LockReason,
                    c.LockedByCaseId,
                    c.UnlockedAt,
                    c.UnlockReason,
                    c.CreatedAt
                })
                .SingleOrDefaultAsync();

            if (customer == null) return this.ApiNotFound("Khách hàng không tồn tại");
            return Ok(customer);
        }

        [HttpPut("{id:int}/unlock")]
        [Authorize(Roles = "Manager")]
        public async Task<IActionResult> UnlockCustomer(int id, [FromBody] UnlockCustomerRequest request)
        {
            var reason = request?.Reason?.Trim() ?? string.Empty;
            if (reason.Length < 5 || reason.Length > 500)
                return this.ApiBadRequest("Lý do mở khóa là bắt buộc và phải từ 5 đến 500 ký tự.");

            var customer = await _db.Customers
                .SingleOrDefaultAsync(c => c.CustomerId == id && c.DeletedAt == null);
            if (customer == null) return this.ApiNotFound("Khách hàng không tồn tại");

            if (customer.Status == CustomerStatuses.Active)
                return this.ApiConflict("Tài khoản khách hàng hiện đang hoạt động bình thường.");

            var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
            var oldStatus = customer.Status;
            var now = DateTime.UtcNow;

            customer.Status = CustomerStatuses.Active;
            customer.UnlockedAt = now;
            customer.UnlockReason = reason;

            await _db.SaveChangesAsync();

            await _auditLogService.LogAsync(
                userId: userId,
                action: "UnlockCustomer",
                entityType: "Customer",
                entityId: customer.CustomerId,
                oldStatus: oldStatus,
                newStatus: CustomerStatuses.Active,
                reason: reason
            );

            return Ok(new
            {
                Message = $"Đã mở khóa tài khoản {customer.AccountNumber}",
                customer.CustomerId,
                customer.AccountNumber,
                customer.Status,
                customer.UnlockedAt,
                customer.UnlockReason
            });
        }
    }
}