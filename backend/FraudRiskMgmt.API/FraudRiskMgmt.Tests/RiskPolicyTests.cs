using FraudRiskMgmt.API.Models;
using FraudRiskMgmt.API.Services;
using Xunit;

namespace FraudRiskMgmt.Tests
{
	public class RiskPolicyTests
	{
		private static readonly RiskPolicyOptions DefaultOpts = new()
		{
			AlertThreshold = 0.32,
			HighConfidenceScore = 0.85,
			LargeAmount = 1_500_000
		};

		[Theory]
		[InlineData(0.10, 5_000_000, RiskLevels.Safe)]
		[InlineData(0.319, 900_000, RiskLevels.Safe)]
		[InlineData(0.32, 500_000, RiskLevels.Low)]
		[InlineData(0.50, 1_500_000, RiskLevels.Medium)]
		[InlineData(0.85, 800_000, RiskLevels.High)]
		[InlineData(0.92, 2_000_000, RiskLevels.Critical)]
		public void ClassifyWithOptions_ReturnsExpectedRiskTier(double score, double amount, string expected)
		{
			var actual = RiskPolicy.ClassifyWithOptions(score, amount, DefaultOpts);
			Assert.Equal(expected, actual);
		}
	}
}