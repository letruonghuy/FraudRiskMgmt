using System.Text.RegularExpressions;
using FraudRiskMgmt.API.DTOs;
using Xunit;

namespace FraudRiskMgmt.Tests
{
	public class PasswordRulesTests
	{
		[Theory]
		[InlineData("abcdefgh", false)]   // thiếu số
		[InlineData("12345678", false)]   // thiếu chữ
		[InlineData("abc1234", false)]    // chỉ 7 ký tự
		[InlineData("abcd1234", true)]    // hợp lệ
		public void Pattern_AcceptsOnlyValidPasswords(string password, bool expected)
		{
			Assert.Equal(expected, Regex.IsMatch(password, PasswordRules.Pattern));
		}
	}
}