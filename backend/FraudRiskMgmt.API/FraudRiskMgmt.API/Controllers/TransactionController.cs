using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.DTOs;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Extensions;

namespace FraudRiskMgmt.API.Controllers
{
    [Authorize(Roles = "Officer")]
    [Route("api/[controller]")]
    [ApiController]
    public class TransactionController : ControllerBase
    {
        private static readonly HashSet<string> MlTypes = new(StringComparer.OrdinalIgnoreCase)
        {
            "TRANSFER",
            "CASH_OUT"
        };

        private readonly MLService _mlService;
        private readonly AppDbContext _appDbContext;
        private readonly RiskPolicy _policy;
        private readonly ILogger<TransactionController> _logger;

        public TransactionController(
            MLService mLService,
            AppDbContext appDbcontext,
            RiskPolicy policy,
            ILogger<TransactionController> logger)
        {
            _mlService = mLService;
            _appDbContext = appDbcontext;
            _policy = policy;
            _logger = logger;
        }

        [HttpPost("predict")]
        [Authorize(Roles = "Officer")]
        public async Task<IActionResult> Predict([FromBody] TransactionRequest request)
        {
            var externalRef = string.IsNullOrWhiteSpace(request.ExternalRef)
                ? null
                : request.ExternalRef.Trim();

            if (externalRef != null)
            {
                var refExists = await _appDbContext.Transactions
                    .AnyAsync(t => t.DeletedAt == null && t.ExternalRef == externalRef);
                if (refExists)
                {
                    return this.ApiConflict($"Giao dịch với mã tham chiếu '{externalRef}' đã được xử lý trước đó.");
                }
            }
            else
            {
                var duplicateWindowStart = DateTime.UtcNow.AddSeconds(-10);
                var isDuplicatePayload = await _appDbContext.Transactions.AnyAsync(t =>
                    t.DeletedAt == null &&
                    t.CustomerId == request.CustomerId &&
                    t.TransactionType == request.TransactionType &&
                    t.NameOrig == request.NameOrig &&
                    t.NameDest == request.NameDest &&
                    t.Amount == request.Amount &&
                    t.OldBalanceOrg == request.OldBalanceOrg &&
                    t.NewBalanceOrig == request.NewBalanceOrig &&
                    t.OldBalanceDest == request.OldBalanceDest &&
                    t.NewBalanceDest == request.NewBalanceDest &&
                    (request.TransactionTime.HasValue
                        ? t.TransactionTime == request.TransactionTime.Value
                        : t.TransactionTime >= duplicateWindowStart));

                if (isDuplicatePayload)
                {
                    return this.ApiConflict("Phát hiện giao dịch trùng lặp đã được gửi trước đó.");
                }
            }

            request.ErrorBalanceOrig = request.OldBalanceOrg - request.NewBalanceOrig - request.Amount;
            request.ErrorBalanceDest = request.NewBalanceDest - request.OldBalanceDest - request.Amount;

            PredictResponse result;
            if (MlTypes.Contains(request.TransactionType))
            {
                try
                {
                    result = await _mlService.PredictAsync(request);
                }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
                {
                    _logger.LogError(ex, "Gọi dịch vụ ML thất bại cho CustomerId {CustomerId}", request.CustomerId);
                    Response.Headers["Retry-After"] = "5";
                    return StatusCode(StatusCodes.Status503ServiceUnavailable, new
                    {
                        success = false,
                        message = "Dịch vụ chấm điểm tạm thời không khả dụng, vui lòng thử lại sau."
                    });
                }
            }
            else
            {
                // PAYMENT, CASH_IN, DEBIT không nằm trong phạm vi huấn luyện ML -> quy về luồng Safe
                result = new PredictResponse
                {
                    RiskScore = 0,
                    IsFraud = false
                };
            }

            using var dbTransaction = await _appDbContext.Database.BeginTransactionAsync();
            try
            {
                var transaction = new Transactions
                {
                    ExternalRef = externalRef,
                    Amount = request.Amount,
                    OldBalanceOrg = request.OldBalanceOrg,
                    NewBalanceOrig = request.NewBalanceOrig,
                    OldBalanceDest = request.OldBalanceDest,
                    NewBalanceDest = request.NewBalanceDest,
                    RiskScore = result.RiskScore,
                    CustomerId = request.CustomerId,
                    TransactionType = request.TransactionType,
                    NameOrig = request.NameOrig,
                    NameDest = request.NameDest,
                    RiskLevel = _policy.Classify(result.RiskScore, request.Amount),
                    TransactionTime = request.TransactionTime ?? DateTime.UtcNow,
                    Hour = request.Hour,
                };

                _appDbContext.Transactions.Add(transaction);
                await _appDbContext.SaveChangesAsync();

                if (_policy.ShouldAlert(result.RiskScore))
                {
                    var alert = new Alert
                    {
                        TransactionId = transaction.TransactionId,
                        RiskScore = result.RiskScore,
                        RiskLevel = transaction.RiskLevel,
                        Status = AlertStatuses.New,
                        CreatedAt = DateTime.UtcNow,
                    };
                    _appDbContext.Alerts.Add(alert);
                    await _appDbContext.SaveChangesAsync();
                }

                await dbTransaction.CommitAsync();
                return Ok(result);
            }
            catch (Exception ex)
            {
                await dbTransaction.RollbackAsync();
                _logger.LogError(ex, "Lỗi khi predict transaction cho CustomerId {CustomerId}", request.CustomerId);
                return this.ApiBadRequest("Không thể xử lý yêu cầu, vui lòng thử lại sau");
            }
        }
    }
}