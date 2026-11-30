using System.Net;
using System.Text;
using System.Text.Json;
using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.DTOs;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace FraudRiskMgmt.Tests
{
    public class IngestServiceTests : IDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly AppDbContext _db;

        public IngestServiceTests()
        {
            _connection = new SqliteConnection("DataSource=:memory:");
            _connection.Open();

            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseSqlite(_connection)
                .Options;

            _db = new AppDbContext(options);
            _db.Database.EnsureCreated();
        }

        public void Dispose()
        {
            _db.Dispose();
            _connection.Dispose();
        }

        private IngestService CreateService(FakeMlHttpHandler handler)
        {
            var httpClient = new HttpClient(handler);
            var config = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["MLService:BaseUrl"] = "http://ml-test:8000"
                })
                .Build();

            var mlService = new MLService(httpClient, config);
            var cache = new MemoryCache(new MemoryCacheOptions());
            var policyOpts = Options.Create(new RiskPolicyOptions
            {
                AlertThreshold = 0.32,
                HighConfidenceScore = 0.85,
                LargeAmount = 1_500_000
            });
            var policy = new RiskPolicy(_db, cache, policyOpts);

            return new IngestService(_db, mlService, policy, NullLogger<IngestService>.Instance);
        }

        private static IngestTransactionRequest BuildSampleRequest(
            string externalRef,
            string type = "TRANSFER",
            double amount = 5_000_000) => new()
            {
                ExternalRef = externalRef,
                OccurredAt = new DateTime(2026, 11, 28, 10, 0, 0, DateTimeKind.Utc),
                Hour = 17,
                Type = type,
                Amount = amount,
                Source = new AccountSnapshot
                {
                    AccountNumber = "C100000001",
                    HolderName = "Nguyen Van A",
                    BalanceBefore = amount,
                    BalanceAfter = 0
                },
                Destination = new AccountSnapshot
                {
                    AccountNumber = "C200000001",
                    HolderName = "Tran Van B",
                    BalanceBefore = 100_000,
                    BalanceAfter = 100_000 + amount
                }
            };

        [Fact]
        public async Task IngestAsync_HighRiskTransfer_ScoresAndCreatesCriticalAlert()
        {
            var handler = new FakeMlHttpHandler((_, _) =>
            {
                var json = JsonSerializer.Serialize(new { risk_score = 0.96, is_fraud = true });
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json")
                });
            });

            var sut = CreateService(handler);
            var result = await sut.IngestAsync(BuildSampleRequest("REF-FRAUD-001", "TRANSFER", 5_000_000));

            Assert.False(result.Duplicate);
            Assert.True(result.Scored);
            Assert.Equal(0.96, result.RiskScore);
            Assert.Equal(RiskLevels.Critical, result.RiskLevel);
            Assert.NotNull(result.AlertId);
            Assert.Equal(1, handler.CallCount);

            // Xác nhận payload gửi sang FastAPI chỉ chứa đúng 8 đặc trưng (không còn is_merchant)
            Assert.NotNull(handler.LastRequestBody);
            Assert.Contains("\"errorBalanceOrig\"", handler.LastRequestBody);
            Assert.DoesNotContain("is_merchant", handler.LastRequestBody);

            Assert.Equal(1, await _db.Transactions.CountAsync());
            Assert.Equal(1, await _db.Alerts.CountAsync());
        }

        [Fact]
        public async Task IngestAsync_DuplicateExternalRef_ReturnsExistingWithoutCallingMlAgain()
        {
            var handler = new FakeMlHttpHandler((_, _) =>
            {
                var json = JsonSerializer.Serialize(new { risk_score = 0.91, is_fraud = true });
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json")
                });
            });

            var sut = CreateService(handler);
            var req = BuildSampleRequest("REF-DUP-002", "CASH_OUT", 2_000_000);

            var first = await sut.IngestAsync(req);
            var second = await sut.IngestAsync(req);

            Assert.False(first.Duplicate);
            Assert.True(second.Duplicate);
            Assert.Equal(first.TransactionId, second.TransactionId);
            Assert.Equal(first.AlertId, second.AlertId);
            Assert.Equal(1, handler.CallCount);
            Assert.Equal(1, await _db.Transactions.CountAsync());
            Assert.Equal(1, await _db.Alerts.CountAsync());
        }

        [Fact]
        public async Task IngestAsync_MlServiceUnavailable_ThrowsMlUnavailableAndDoesNotPersist()
        {
            var handler = new FakeMlHttpHandler((_, _) =>
                throw new HttpRequestException("Connection refused"));

            var sut = CreateService(handler);

            await Assert.ThrowsAsync<MlUnavailableException>(() =>
                sut.IngestAsync(BuildSampleRequest("REF-ERR-503", "TRANSFER", 3_000_000)));

            Assert.Equal(0, await _db.Transactions.CountAsync());
            Assert.Equal(0, await _db.Alerts.CountAsync());
        }

        [Fact]
        public async Task IngestAsync_NonMlTransactionType_SkipsMlAndSavesAsSafe()
        {
            var handler = new FakeMlHttpHandler((_, _) =>
                throw new InvalidOperationException("Không được gọi ML cho loại giao dịch CASH_IN"));

            var sut = CreateService(handler);
            var result = await sut.IngestAsync(BuildSampleRequest("REF-CASHIN-004", "CASH_IN", 500_000));

            Assert.False(result.Duplicate);
            Assert.False(result.Scored);
            Assert.Null(result.RiskScore);
            Assert.Equal(RiskLevels.Safe, result.RiskLevel);
            Assert.Null(result.AlertId);
            Assert.Equal(0, handler.CallCount);
            Assert.Equal(1, await _db.Transactions.CountAsync());
            Assert.Equal(0, await _db.Alerts.CountAsync());
        }

        private sealed class FakeMlHttpHandler : HttpMessageHandler
        {
            private readonly Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> _handler;
            public int CallCount { get; private set; }
            public string? LastRequestBody { get; private set; }

            public FakeMlHttpHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler)
            {
                _handler = handler;
            }

            protected override async Task<HttpResponseMessage> SendAsync(
                HttpRequestMessage request,
                CancellationToken cancellationToken)
            {
                CallCount++;
                if (request.Content != null)
                {
                    LastRequestBody = await request.Content.ReadAsStringAsync(cancellationToken);
                }
                return await _handler(request, cancellationToken);
            }
        }
    }
}