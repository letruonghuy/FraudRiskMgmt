using System.Reflection;
using FraudRiskMgmt.API.Controllers;
using FraudRiskMgmt.API.DTOs;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace FraudRiskMgmt.Tests;

public class WorkflowAndIntegrationTests
{
    private static TransactionController CreateTransactionController(SqliteTestContext ctx, User user)
        => SqliteTestContext.AttachUser(
            new TransactionController(ctx.MlService, ctx.Db, ctx.Policy, NullLogger<TransactionController>.Instance),
            user);

    private static AlertController CreateAlertController(SqliteTestContext ctx, User user)
        => SqliteTestContext.AttachUser(
            new AlertController(ctx.Db, ctx.AuditLogs, NullLogger<AlertController>.Instance),
            user);

    private static CaseController CreateCaseController(SqliteTestContext ctx, User user)
        => SqliteTestContext.AttachUser(
            new CaseController(ctx.Db, ctx.AuditLogs, NullLogger<CaseController>.Instance),
            user);

    private static CustomerController CreateCustomerController(SqliteTestContext ctx, User user)
        => SqliteTestContext.AttachUser(
            new CustomerController(ctx.Db, ctx.AuditLogs),
            user);

    private static AuthController CreateAuthController(SqliteTestContext ctx, PasswordService passwordService)
    {
        var jwtConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:SecretKey"] = "FraudRiskMgmt_SuperSecretTestKey_AtLeast64CharactersLong_2026_TDMU!",
                ["JwtSettings:Issuer"] = "FraudRiskMgmt.API",
                ["JwtSettings:Audience"] = "FraudRiskMgmt.Client",
                ["JwtSettings:ExpiryMinutes"] = "60"
            })
            .Build();

        return new AuthController(
            ctx.Db,
            passwordService,
            new JwtService(jwtConfig),
            ctx.AuditLogs,
            NullLogger<AuthController>.Instance);
    }

    private static int GetStatusCode(IActionResult result) => result switch
    {
        ForbidResult => 403,
        ObjectResult obj => obj.StatusCode ?? 200,
        StatusCodeResult sc => sc.StatusCode,
        _ => throw new InvalidOperationException($"Unexpected result type: {result.GetType().Name}")
    };

    // ── 1. KIỂM TRA PHÂN QUYỀN THEO ROLE & QUYỀN SỞ HỮU (RBAC) ──────────────

    [Theory]
    [InlineData(typeof(TransactionController), nameof(TransactionController.Predict), "Officer")]
    [InlineData(typeof(AlertController), nameof(AlertController.AssignAlert), "Manager")]
    [InlineData(typeof(AlertController), nameof(AlertController.AcceptAlert), "Officer")]
    [InlineData(typeof(AlertController), nameof(AlertController.CloseAlert), "Officer")]
    [InlineData(typeof(CaseController), nameof(CaseController.CreatedCase), "Officer")]
    [InlineData(typeof(CaseController), nameof(CaseController.MergeAlertsIntoCase), "Officer")]
    [InlineData(typeof(CaseController), nameof(CaseController.ApproveProposal), "Manager")]
    [InlineData(typeof(CaseController), nameof(CaseController.RejectProposal), "Manager")]
    [InlineData(typeof(CustomerController), nameof(CustomerController.UnlockCustomer), "Manager")]
    public void Endpoints_DeclareExpectedAuthorizeRoleAttributes(Type controllerType, string methodName, string expectedRole)
    {
        var method = controllerType.GetMethod(methodName, BindingFlags.Public | BindingFlags.Instance);
        Assert.NotNull(method);

        var authorize = method!.GetCustomAttribute<AuthorizeAttribute>()
            ?? controllerType.GetCustomAttribute<AuthorizeAttribute>();

        Assert.NotNull(authorize);
        Assert.Equal(expectedRole, authorize!.Roles);
    }

    [Fact]
    public async Task Officer_CannotCloseOrOpenCase_ForAlertAssignedToAnotherOfficer()
    {
        using var ctx = new SqliteTestContext();
        var tx = new Transactions
        {
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C1001",
            NameDest = "M2002",
            Amount = 600_000,
            RiskScore = 0.45,
            RiskLevel = RiskLevels.Low,
            TransactionTime = DateTime.UtcNow
        };
        ctx.Db.Transactions.Add(tx);
        await ctx.Db.SaveChangesAsync();

        var alert = new Alert
        {
            TransactionId = tx.TransactionId,
            RiskScore = 0.45,
            RiskLevel = RiskLevels.Low,
            Status = AlertStatuses.Assigned,
            AssignedTo = ctx.Officer1.UserId,
            CreatedAt = DateTime.UtcNow
        };
        ctx.Db.Alerts.Add(alert);
        await ctx.Db.SaveChangesAsync();

        // Officer2 cố tình xử lý Alert của Officer1 -> bị chặn 403 Forbid
        var alertCtrl = CreateAlertController(ctx, ctx.Officer2);
        var closeRes = await alertCtrl.CloseAlert(alert.AlertId, new CloseAlertRequest
        {
            Resolution = "FalsePositive",
            Note = "Thử đóng cảnh báo của người khác"
        });
        Assert.IsType<ForbidResult>(closeRes);

        var caseCtrl = CreateCaseController(ctx, ctx.Officer2);
        var createCaseRes = await caseCtrl.CreatedCase(new CreateCaseRequest { AlertId = alert.AlertId });
        Assert.IsType<ForbidResult>(createCaseRes);
    }

    // ── 2. CHỐNG TẠO GIAO DỊCH TRÙNG (IDEMPOTENCY) ─────────────────────────

    [Fact]
    public async Task Predict_RejectsDuplicateExternalRef_AndSkipsSecondMlCall()
    {
        using var ctx = new SqliteTestContext();
        ctx.MlHandler.NextRiskScore = 0.88;
        var txCtrl = CreateTransactionController(ctx, ctx.Officer1);

        var req = new TransactionRequest
        {
            ExternalRef = "FT202611270001",
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C19038811",
            NameDest = "M99887766",
            Amount = 2_000_000,
            Hour = 14,
            OldBalanceOrg = 5_000_000,
            NewBalanceOrig = 3_000_000,
            OldBalanceDest = 0,
            NewBalanceDest = 2_000_000
        };

        var first = await txCtrl.Predict(req);
        Assert.Equal(200, GetStatusCode(first));
        Assert.Equal(1, ctx.MlHandler.CallCount);

        // Gửi lại đúng ExternalRef do retry mạng -> chặn 409 Conflict, không gọi ML thêm lần 2
        var second = await txCtrl.Predict(req);
        Assert.Equal(409, GetStatusCode(second));
        Assert.Equal(1, ctx.MlHandler.CallCount);
        Assert.Equal(1, await ctx.Db.Transactions.CountAsync());
        Assert.Equal(1, await ctx.Db.Alerts.CountAsync());
    }

    [Fact]
    public async Task Predict_RejectsDuplicatePayload_ButAllowsLegitimateSubsequentTransfer()
    {
        using var ctx = new SqliteTestContext();
        ctx.MlHandler.NextRiskScore = 0.75;
        var txCtrl = CreateTransactionController(ctx, ctx.Officer1);
        var fixedTime = DateTime.UtcNow;

        var firstReq = new TransactionRequest
        {
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C19038811",
            NameDest = "M99887766",
            Amount = 500_000,
            Hour = 10,
            OldBalanceOrg = 2_000_000,
            NewBalanceOrig = 1_500_000,
            OldBalanceDest = 100_000,
            NewBalanceDest = 600_000,
            TransactionTime = fixedTime
        };

        Assert.Equal(200, GetStatusCode(await txCtrl.Predict(firstReq)));

        // Gửi trùng nguyên bản tin & số dư -> bị chặn 409
        Assert.Equal(409, GetStatusCode(await txCtrl.Predict(firstReq)));

        // Giao dịch thứ 2 có thật: số dư đầu kỳ đã dịch chuyển từ 1.500.000 -> 1.000.000 -> cho phép lưu
        var secondLegitReq = new TransactionRequest
        {
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C19038811",
            NameDest = "M99887766",
            Amount = 500_000,
            Hour = 10,
            OldBalanceOrg = 1_500_000,
            NewBalanceOrig = 1_000_000,
            OldBalanceDest = 600_000,
            NewBalanceDest = 1_100_000,
            TransactionTime = fixedTime.AddSeconds(3)
        };

        Assert.Equal(200, GetStatusCode(await txCtrl.Predict(secondLegitReq)));
        Assert.Equal(2, await ctx.Db.Transactions.CountAsync());
    }

    // ── 3. VALIDATE DỮ LIỆU & CHUYỂN TRẠNG THÁI ALERT / CASE ────────────────

    [Fact]
    public async Task CloseAlert_BlocksClearedForHighRisk_AllowsFalsePositiveWithAuditLog()
    {
        using var ctx = new SqliteTestContext();
        var tx = new Transactions
        {
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "CASH_OUT",
            NameOrig = "C111",
            NameDest = "M222",
            Amount = 3_000_000,
            RiskScore = 0.92,
            RiskLevel = RiskLevels.Critical,
            TransactionTime = DateTime.UtcNow
        };
        ctx.Db.Transactions.Add(tx);
        await ctx.Db.SaveChangesAsync();

        var alert = new Alert
        {
            TransactionId = tx.TransactionId,
            RiskScore = 0.92,
            RiskLevel = RiskLevels.Critical,
            Status = AlertStatuses.Assigned,
            AssignedTo = ctx.Officer1.UserId,
            CreatedAt = DateTime.UtcNow
        };
        ctx.Db.Alerts.Add(alert);
        await ctx.Db.SaveChangesAsync();

        var alertCtrl = CreateAlertController(ctx, ctx.Officer1);

        // Cảnh báo Critical không được đóng trực tiếp dạng Cleared -> 400 BadRequest
        var clearedRes = await alertCtrl.CloseAlert(alert.AlertId, new CloseAlertRequest
        {
            Resolution = "Cleared",
            Note = "Khách hàng báo giao dịch bình thường"
        });
        Assert.Equal(400, GetStatusCode(clearedRes));

        // Đóng dạng FalsePositive kèm ghi chú -> hợp lệ và sinh Audit Log
        var fpRes = await alertCtrl.CloseAlert(alert.AlertId, new CloseAlertRequest
        {
            Resolution = "FalsePositive",
            Note = "Đã gọi xác nhận chủ tài khoản, giao dịch định kỳ hợp lệ"
        });
        Assert.Equal(200, GetStatusCode(fpRes));

        var updatedAlert = await ctx.Db.Alerts.FindAsync(alert.AlertId);
        Assert.Equal(AlertStatuses.FalsePositive, updatedAlert!.Status);

        var log = await ctx.Db.AuditLogs.SingleAsync(l => l.Action == "CloseAlert" && l.EntityId == alert.AlertId);
        Assert.Equal(ctx.Officer1.UserId, log.UserId);
        Assert.Equal(AlertStatuses.Assigned, log.OldStatus);
        Assert.Equal(AlertStatuses.FalsePositive, log.NewStatus);
        Assert.Contains("Báo động giả", log.Reason);
    }

    [Fact]
    public async Task MergeAndRejectWorkflow_ValidatesReasonAndTransitionsToRework()
    {
        using var ctx = new SqliteTestContext();
        var now = DateTime.UtcNow;

        // 2 giao dịch từ 2 khách hàng khác nhau cùng đổ vào 1 tài khoản nhận MULE_999 (SameDestination)
        var tx1 = new Transactions
        {
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C_SRC_1",
            NameDest = "MULE_999",
            Amount = 1_800_000,
            RiskScore = 0.86,
            RiskLevel = RiskLevels.Critical,
            TransactionTime = now.AddMinutes(-15)
        };
        var tx2 = new Transactions
        {
            CustomerId = ctx.Customer2.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C_SRC_2",
            NameDest = "MULE_999",
            Amount = 2_200_000,
            RiskScore = 0.89,
            RiskLevel = RiskLevels.Critical,
            TransactionTime = now.AddMinutes(-5)
        };
        ctx.Db.Transactions.AddRange(tx1, tx2);
        await ctx.Db.SaveChangesAsync();

        var a1 = new Alert { TransactionId = tx1.TransactionId, RiskScore = 0.86, RiskLevel = RiskLevels.Critical, Status = AlertStatuses.Assigned, AssignedTo = ctx.Officer1.UserId, CreatedAt = now };
        var a2 = new Alert { TransactionId = tx2.TransactionId, RiskScore = 0.89, RiskLevel = RiskLevels.Critical, Status = AlertStatuses.Assigned, AssignedTo = ctx.Officer1.UserId, CreatedAt = now };
        ctx.Db.Alerts.AddRange(a1, a2);
        await ctx.Db.SaveChangesAsync();

        var officerCaseCtrl = CreateCaseController(ctx, ctx.Officer1);
        var managerCaseCtrl = CreateCaseController(ctx, ctx.ManagerUser);

        // Lý do gộp < 5 ký tự -> bị chặn 400
        var shortReasonRes = await officerCaseCtrl.MergeAlertsIntoCase(
            new CaseController.MergeAlertsRequest(new List<int> { a1.AlertId, a2.AlertId }, "abc"));
        Assert.Equal(400, GetStatusCode(shortReasonRes));

        // Gộp hợp lệ theo mẫu SameDestination
        var mergeRes = await officerCaseCtrl.MergeAlertsIntoCase(
            new CaseController.MergeAlertsRequest(new List<int> { a1.AlertId, a2.AlertId }, "Cùng đổ tiền về tài khoản trung gian MULE_999"));
        Assert.Equal(201, GetStatusCode(mergeRes));

        var createdCase = await ctx.Db.Cases.Include(c => c.Alerts).SingleAsync();
        Assert.Equal("SameDestination", createdCase.MergePattern);
        Assert.Equal("MULE_999", createdCase.CorrelationKey);
        Assert.Equal(2, createdCase.Alerts.Count);

        // Officer điều tra -> thêm đề xuất -> gửi duyệt
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.InvestigateCase(createdCase.CaseId)));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.AddActionProposal(createdCase.CaseId, new CreateCaseActionProposalRequest
        {
            Action = "BlockAccount",
            Reason = "Tạm khóa tài khoản nhận tiền nghi vấn rửa tiền"
        })));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.SubmitForApproval(createdCase.CaseId)));

        var proposal = await ctx.Db.CaseActionProposals.SingleAsync();

        // Manager từ chối nhưng để trống ghi chú -> bị chặn 400
        var emptyReject = await managerCaseCtrl.RejectProposal(createdCase.CaseId, proposal.CaseActionProposalId, new ManagerProposalDecisionRequest
        {
            DecisionNote = "   "
        });
        Assert.Equal(400, GetStatusCode(emptyReject));

        // Manager từ chối kèm ghi chú -> Case chuyển về Rework, Alert quay lại UnderReview
        var validReject = await managerCaseCtrl.RejectProposal(createdCase.CaseId, proposal.CaseActionProposalId, new ManagerProposalDecisionRequest
        {
            DecisionNote = "Cần bổ sung sao kê lịch sử 30 ngày của tài khoản nhận"
        });
        Assert.Equal(200, GetStatusCode(validReject));

        var reloadedCase = await ctx.Db.Cases.Include(c => c.Alerts).SingleAsync(c => c.CaseId == createdCase.CaseId);
        Assert.Equal(CaseStatuses.Rework, reloadedCase.Status);
        Assert.All(reloadedCase.Alerts, a => Assert.Equal(AlertStatuses.UnderReview, a.Status));
    }

    // ── 4. KIỂM THỬ TÍCH HỢP LUỒNG KHÉP KÍN (INGEST -> ML -> ALERT -> CASE -> AUDIT LOG) ──

    [Fact]
    public async Task EndToEnd_IngestToMlScoring_ToAlertCaseApproval_ProducesCompleteAuditTrail()
    {
        using var ctx = new SqliteTestContext();
        ctx.MlHandler.NextRiskScore = 0.94; // Vượt ngưỡng 0.85 + số tiền >= 1.5M => Critical

        var txCtrl = CreateTransactionController(ctx, ctx.Officer1);
        var managerAlertCtrl = CreateAlertController(ctx, ctx.ManagerUser);
        var officerCaseCtrl = CreateCaseController(ctx, ctx.Officer1);
        var managerCaseCtrl = CreateCaseController(ctx, ctx.ManagerUser);

        // Bước 1: Ingest giao dịch -> ML chấm điểm -> Tự sinh Alert Critical (New)
        var predictRes = await txCtrl.Predict(new TransactionRequest
        {
            ExternalRef = "SIM-E2E-20261127",
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = "C190388112233",
            NameDest = "M7788990011",
            Amount = 4_500_000,
            Hour = 2,
            OldBalanceOrg = 4_500_000,
            NewBalanceOrig = 0,
            OldBalanceDest = 0,
            NewBalanceDest = 4_500_000
        });
        Assert.Equal(200, GetStatusCode(predictRes));

        var alert = await ctx.Db.Alerts.SingleAsync();
        Assert.Equal(RiskLevels.Critical, alert.RiskLevel);
        Assert.Equal(AlertStatuses.New, alert.Status);

        // Bước 2: Manager phân công Alert cho Officer1
        var assignRes = await managerAlertCtrl.AssignAlert(alert.AlertId, new AssignAlertRequest
        {
            OfficerId = ctx.Officer1.UserId
        });
        Assert.Equal(200, GetStatusCode(assignRes));

        // Bước 3: Officer mở Case, bắt đầu điều tra, ghi chú, đề xuất và gửi phê duyệt
        var createCaseRes = await officerCaseCtrl.CreatedCase(new CreateCaseRequest { AlertId = alert.AlertId });
        Assert.Equal(201, GetStatusCode(createCaseRes));
        var caseItem = await ctx.Db.Cases.SingleAsync();

        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.InvestigateCase(caseItem.CaseId)));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.AddInvestigationNote(caseItem.CaseId, new CreateInvestigationNoteRequest
        {
            Content = "Giao dịch rút sạch số dư lúc 2h sáng vào tài khoản mới mở."
        })));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.AddActionProposal(caseItem.CaseId, new CreateCaseActionProposalRequest
        {
            Action = "RestrictTransaction",
            Reason = "Hạn chế giao dịch chiều đi để xác minh chủ tài khoản"
        })));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.SubmitForApproval(caseItem.CaseId)));

        // Bước 4: Manager phê duyệt đề xuất -> Case hoàn tất (Approved), Alert đóng (Closed)
        var proposal = await ctx.Db.CaseActionProposals.SingleAsync();
        var approveRes = await managerCaseCtrl.ApproveProposal(caseItem.CaseId, proposal.CaseActionProposalId, new ManagerProposalDecisionRequest
        {
            DecisionNote = "Đồng ý áp dụng biện pháp hạn chế giao dịch"
        });
        Assert.Equal(200, GetStatusCode(approveRes));

        // Bước 5: Xác nhận trạng thái cuối cùng & chuỗi Audit Log đầy đủ 8 bước
        var finalCase = await ctx.Db.Cases.SingleAsync(c => c.CaseId == caseItem.CaseId);
        var finalAlert = await ctx.Db.Alerts.SingleAsync(a => a.AlertId == alert.AlertId);
        Assert.Equal(CaseStatuses.Approved, finalCase.Status);
        Assert.NotNull(finalCase.ClosedAt);
        Assert.Equal(AlertStatuses.Closed, finalAlert.Status);

        var actions = await ctx.Db.AuditLogs
            .OrderBy(l => l.AuditLogId)
            .Select(l => l.Action)
            .ToListAsync();

        Assert.Equal(new[]
        {
            "AssignAlert",
            "CreateCase",
            "InvestigateCase",
            "AddInvestigationNote",
            "AddActionProposal",
            "SubmitForApproval",
            "RestrictCustomer",
            "ApproveProposal"
        }, actions);
    }

    [Fact]
    public async Task BlockAccountAndUnlock_UpdatesCustomerStatus_AndWritesAuditLogs()
    {
        using var ctx = new SqliteTestContext();
        var now = DateTime.UtcNow;

        var tx = new Transactions
        {
            CustomerId = ctx.Customer1.CustomerId,
            TransactionType = "TRANSFER",
            NameOrig = ctx.Customer1.AccountNumber,
            NameDest = "MULE_BLOCK_01",
            Amount = 5_000_000,
            RiskScore = 0.95,
            RiskLevel = RiskLevels.Critical,
            TransactionTime = now
        };
        ctx.Db.Transactions.Add(tx);
        await ctx.Db.SaveChangesAsync();

        var alert = new Alert
        {
            TransactionId = tx.TransactionId,
            RiskScore = 0.95,
            RiskLevel = RiskLevels.Critical,
            Status = AlertStatuses.Assigned,
            AssignedTo = ctx.Officer1.UserId,
            CreatedAt = now
        };
        ctx.Db.Alerts.Add(alert);
        await ctx.Db.SaveChangesAsync();

        var officerCaseCtrl = CreateCaseController(ctx, ctx.Officer1);
        var managerCaseCtrl = CreateCaseController(ctx, ctx.ManagerUser);
        var managerCustomerCtrl = CreateCustomerController(ctx, ctx.ManagerUser);

        // 1. Officer mở Case, điều tra, đề xuất BlockAccount và gửi duyệt
        Assert.Equal(201, GetStatusCode(await officerCaseCtrl.CreatedCase(new CreateCaseRequest { AlertId = alert.AlertId })));
        var caseItem = await ctx.Db.Cases.SingleAsync();

        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.InvestigateCase(caseItem.CaseId)));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.AddActionProposal(caseItem.CaseId, new CreateCaseActionProposalRequest
        {
            Action = "BlockAccount",
            Reason = "Tài khoản có dấu hiệu bị chiếm đoạt và tẩu tán toàn bộ số dư"
        })));
        Assert.Equal(200, GetStatusCode(await officerCaseCtrl.SubmitForApproval(caseItem.CaseId)));

        // 2. Manager phê duyệt BlockAccount -> Customer chuyển sang Locked
        var proposal = await ctx.Db.CaseActionProposals.SingleAsync();
        var approveRes = await managerCaseCtrl.ApproveProposal(caseItem.CaseId, proposal.CaseActionProposalId, new ManagerProposalDecisionRequest
        {
            DecisionNote = "Phê duyệt khóa khẩn cấp tài khoản nguồn"
        });
        Assert.Equal(200, GetStatusCode(approveRes));

        var lockedCustomer = await ctx.Db.Customers.SingleAsync(c => c.CustomerId == ctx.Customer1.CustomerId);
        Assert.Equal(CustomerStatuses.Locked, lockedCustomer.Status);
        Assert.Equal(caseItem.CaseId, lockedCustomer.LockedByCaseId);
        Assert.NotNull(lockedCustomer.LockedAt);
        Assert.Contains("Phê duyệt khóa khẩn cấp", lockedCustomer.LockReason);

        // 3. Manager mở khóa: lý do quá ngắn -> 400; lý do hợp lệ -> khôi phục Active
        var shortReasonRes = await managerCustomerCtrl.UnlockCustomer(
            lockedCustomer.CustomerId,
            new CustomerController.UnlockCustomerRequest("abc"));
        Assert.Equal(400, GetStatusCode(shortReasonRes));

        var unlockRes = await managerCustomerCtrl.UnlockCustomer(
            lockedCustomer.CustomerId,
            new CustomerController.UnlockCustomerRequest("Đã xác minh trực tiếp với chủ tài khoản tại quầy giao dịch"));
        Assert.Equal(200, GetStatusCode(unlockRes));

        var unlockedCustomer = await ctx.Db.Customers.SingleAsync(c => c.CustomerId == ctx.Customer1.CustomerId);
        Assert.Equal(CustomerStatuses.Active, unlockedCustomer.Status);
        Assert.NotNull(unlockedCustomer.UnlockedAt);

        // Mở khóa lần 2 khi đã Active -> 409 Conflict
        var duplicateUnlockRes = await managerCustomerCtrl.UnlockCustomer(
            lockedCustomer.CustomerId,
            new CustomerController.UnlockCustomerRequest("Thử mở khóa lại tài khoản đang hoạt động"));
        Assert.Equal(409, GetStatusCode(duplicateUnlockRes));

        var customerLogs = await ctx.Db.AuditLogs
            .Where(l => l.EntityType == "Customer" && l.EntityId == lockedCustomer.CustomerId)
            .OrderBy(l => l.AuditLogId)
            .Select(l => l.Action)
            .ToListAsync();

        Assert.Equal(new[] { "LockCustomer", "UnlockCustomer" }, customerLogs);
    }

    // ── 5. KIỂM THỬ XÁC THỰC LOGIN & AUDIT CHẶN TÀI KHOẢN KHÓA ───────────────

    [Fact]
    public async Task Login_InvalidPassword_Returns401Unauthorized()
    {
        using var ctx = new SqliteTestContext();
        var passwordService = new PasswordService();
        ctx.Officer1.PasswordHash = passwordService.HashPassword(ctx.Officer1, "CorrectPass@123");
        await ctx.Db.SaveChangesAsync();

        var authCtrl = CreateAuthController(ctx, passwordService);
        var result = await authCtrl.Login(new LoginRequest
        {
            Email = ctx.Officer1.Email,
            Password = "WrongPassword@999"
        });

        Assert.IsType<UnauthorizedObjectResult>(result);
        Assert.Contains(ctx.Db.AuditLogs, l => l.Action == "LoginFailed" && l.UserId == ctx.Officer1.UserId);
    }

    [Fact]
    public async Task Login_ValidCredentials_Returns200OkWithJwtToken()
    {
        using var ctx = new SqliteTestContext();
        var passwordService = new PasswordService();
        ctx.ManagerUser.PasswordHash = passwordService.HashPassword(ctx.ManagerUser, "Manager@123");
        await ctx.Db.SaveChangesAsync();

        var authCtrl = CreateAuthController(ctx, passwordService);
        var result = await authCtrl.Login(new LoginRequest
        {
            Email = ctx.ManagerUser.Email,
            Password = "Manager@123"
        });

        var okResult = Assert.IsType<OkObjectResult>(result);
        var payload = Assert.IsType<ApiResponse<LoginResponse>>(okResult.Value);
        Assert.True(payload.Success);
        Assert.NotNull(payload.Data);
        Assert.False(string.IsNullOrWhiteSpace(payload.Data!.Token));
        Assert.Equal("Manager", payload.Data.Role);
        Assert.Contains(ctx.Db.AuditLogs, l => l.Action == "LoginSuccess" && l.UserId == ctx.ManagerUser.UserId);
    }

    [Fact]
    public async Task IngestAsync_LockedCustomer_BlocksTransactionAndWritesAuditLog()
    {
        using var ctx = new SqliteTestContext();
        ctx.Customer1.Status = CustomerStatuses.Locked;
        ctx.Customer1.LockReason = "Tài khoản bị khóa theo quyết định điều tra #101";
        await ctx.Db.SaveChangesAsync();

        var ingestService = new IngestService(
            ctx.Db,
            ctx.MlService,
            ctx.Policy,
            NullLogger<IngestService>.Instance,
            ctx.AuditLogs);

        var result = await ingestService.IngestAsync(new IngestTransactionRequest
        {
            ExternalRef = "REF-BLOCKED-20261203",
            Type = "TRANSFER",
            Amount = 2_500_000,
            Hour = 15,
            Source = new AccountSnapshot
            {
                AccountNumber = ctx.Customer1.AccountNumber,
                HolderName = ctx.Customer1.FullName,
                BalanceBefore = 5_000_000,
                BalanceAfter = 2_500_000
            },
            Destination = new AccountSnapshot
            {
                AccountNumber = "C999888777",
                HolderName = "Tài khoản nhận",
                BalanceBefore = 0,
                BalanceAfter = 2_500_000
            }
        });

        Assert.True(result.Blocked);
        Assert.Equal(0, result.TransactionId);
        Assert.Equal(0, ctx.MlHandler.CallCount);
        Assert.Equal(0, await ctx.Db.Transactions.CountAsync());

        var audit = await ctx.Db.AuditLogs.SingleAsync(l => l.Action == "TransactionBlocked");
        Assert.Equal("Customer", audit.EntityType);
        Assert.Equal(ctx.Customer1.CustomerId, audit.EntityId);
        Assert.Contains("REF-BLOCKED-20261203", audit.Details);
    }
}