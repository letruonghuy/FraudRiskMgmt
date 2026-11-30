using System.ComponentModel.DataAnnotations;

namespace FraudRiskMgmt.API.Models
{
    public class User
    {
        [Key]
        public int UserId { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string Email { get; set; } = string.Empty;
        public string PasswordHash { get; set; } = string.Empty;
        public string? PreviousPasswordHash { get; set; }
        public string SecurityStamp { get; set; } = Guid.NewGuid().ToString("N");
        public UserRole Role { get; set; } = UserRole.Officer;
        public bool IsActive { get; set; } = true;
        public bool MustChangePassword { get; set; } = false;
        public DateTime CreatedAt { get; set; }
        public DateTime? LastLoginAt { get; set; }
        public DateTime? DeletedAt { get; set; }
    }
}