using FraudRiskMgmt.API.Data;
using FraudRiskMgmt.API.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace FraudRiskMgmt.API.Services
{
    public class RiskPolicyOptions
    {
        public double AlertThreshold { get; set; } = 0.32;
        public double HighConfidenceScore { get; set; } = 0.85;
        public double LargeAmount { get; set; } = 1_500_000;
    }

    public class RiskPolicy
    {
        public const string CacheKey = "RiskPolicy:ActiveOptions";

        private readonly AppDbContext _db;
        private readonly IMemoryCache _cache;
        private readonly RiskPolicyOptions _fallback;

        public RiskPolicy(AppDbContext db, IMemoryCache cache, IOptions<RiskPolicyOptions> options)
        {
            _db = db;
            _cache = cache;
            _fallback = options.Value;
        }

        public RiskPolicyOptions GetCurrentOptions()
        {
            if (_cache.TryGetValue(CacheKey, out RiskPolicyOptions? cached) && cached != null)
                return cached;

            var cfg = _db.RiskPolicyConfigs
                .AsNoTracking()
                .OrderBy(c => c.RiskPolicyConfigId)
                .FirstOrDefault();

            var resolved = cfg == null
                ? new RiskPolicyOptions
                {
                    AlertThreshold = _fallback.AlertThreshold,
                    HighConfidenceScore = _fallback.HighConfidenceScore,
                    LargeAmount = _fallback.LargeAmount
                }
                : new RiskPolicyOptions
                {
                    AlertThreshold = cfg.AlertThreshold,
                    HighConfidenceScore = cfg.HighConfidenceScore,
                    LargeAmount = cfg.LargeAmount
                };

            _cache.Set(CacheKey, resolved, TimeSpan.FromMinutes(10));
            return resolved;
        }

        public void InvalidateCache() => _cache.Remove(CacheKey);

        public bool ShouldAlert(double score) => score >= GetCurrentOptions().AlertThreshold;

        public string Classify(double score, double amount)
            => ClassifyWithOptions(score, amount, GetCurrentOptions());

        public string ClassifyManualReview(double amount)
            => amount >= GetCurrentOptions().LargeAmount ? RiskLevels.High : RiskLevels.Medium;

        public static string ClassifyWithOptions(double score, double amount, RiskPolicyOptions o)
        {
            if (score < o.AlertThreshold) return RiskLevels.Safe;
            var large = amount >= o.LargeAmount;
            return score >= o.HighConfidenceScore
                ? (large ? RiskLevels.Critical : RiskLevels.High)
                : (large ? RiskLevels.Medium : RiskLevels.Low);
        }
    }
}