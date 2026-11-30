namespace FraudRiskMgmt.API.DTOs
{
    public class LoginResponse
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string Email { get; set; } = string.Empty;
        public string Role { get; set; } = string.Empty;
        public bool MustChangePassword { get; set; }
        public string Token { get; set; } = string.Empty;
    }
}