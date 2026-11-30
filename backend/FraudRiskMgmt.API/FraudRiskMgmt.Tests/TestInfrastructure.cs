using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;

namespace FraudRiskMgmt.Tests;

public sealed class FakeMlHandler : HttpMessageHandler
{
    public double NextRiskScore { get; set; } = 0.91;
    public int CallCount { get; private set; }

    protected override Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        CallCount++;
        var json = JsonSerializer.Serialize(new FraudRiskMgmt.API.DTOs.PredictResponse
        {
            RiskScore = NextRiskScore,
            IsFraud = NextRiskScore >= 0.32
        });

        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json")
        });
    }
}

public sealed class SqliteTestContext : IDisposable
{
    private readonly SqliteConnection _connection;
    public AppDbContext Db { get; }
    public IMemoryCache Cache { get; }
    public RiskPolicy Policy { get; }
    public AuditLogService AuditLogs { get; }
    public FakeMlHandler MlHandler { get; }
    public MLService MlService { get; }

    public User ManagerUser { get; private set; } = null!;
    public User Officer1 { get; private set; } = null!;
    public User Officer2 { get; private set; } = null!;
    public Customer Customer1 { get; private set; } = null!;
    public Customer Customer2 { get; private set; } = null!;

    public SqliteTestContext()
    {
        _connection = new SqliteConnection("DataSource=:memory:");
        _connection.Open();

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite(_connection)
            .Options;

        Db = new AppDbContext(options);
        Db.Database.EnsureCreated();

        Cache = new MemoryCache(new MemoryCacheOptions());
        Policy = new RiskPolicy(Db, Cache, Options.Create(new RiskPolicyOptions()));
        AuditLogs = new AuditLogService(Db);

        MlHandler = new FakeMlHandler();
        var httpClient = new HttpClient(MlHandler);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["MLService:BaseUrl"] = "http://localhost:8000"
            })
            .Build();
        MlService = new MLService(httpClient, config);

        SeedBaseEntities();
    }

    private void SeedBaseEntities()
    {
        var now = DateTime.UtcNow;
        ManagerUser = new User
        {
            FullName = "Manager Trần Thị B",
            Email = "manager@bank.local",
            PasswordHash = "hash",
            Role = UserRole.Manager,
            IsActive = true,
            CreatedAt = now
        };
        Officer1 = new User
        {
            FullName = "Officer Nguyễn Văn A",
            Email = "officer1@bank.local",
            PasswordHash = "hash",
            Role = UserRole.Officer,
            IsActive = true,
            CreatedAt = now
        };
        Officer2 = new User
        {
            FullName = "Officer Lê Văn C",
            Email = "officer2@bank.local",
            PasswordHash = "hash",
            Role = UserRole.Officer,
            IsActive = true,
            CreatedAt = now
        };

        Customer1 = new Customer
        {
            FullName = "Phạm Minh Khoa",
            AccountNumber = "190388112233",
            CreatedAt = now
        };
        Customer2 = new Customer
        {
            FullName = "Đặng Thu Hà",
            AccountNumber = "190399445566",
            CreatedAt = now
        };

        Db.Users.AddRange(ManagerUser, Officer1, Officer2);
        Db.Customers.AddRange(Customer1, Customer2);
        Db.SaveChanges();
    }

    public static T AttachUser<T>(T controller, User user) where T : ControllerBase
    {
        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.UserId.ToString()),
            new Claim(ClaimTypes.Role, user.Role.ToString()),
            new Claim(ClaimTypes.Name, user.FullName)
        };
        var identity = new ClaimsIdentity(claims, "TestAuth");
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(identity)
            }
        };
        return controller;
    }

    public void Dispose()
    {
        Db.Dispose();
        Cache.Dispose();
        _connection.Dispose();
    }
}