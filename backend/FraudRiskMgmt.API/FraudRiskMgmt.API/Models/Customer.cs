using System.ComponentModel.DataAnnotations;

namespace FraudRiskMgmt.API.Models
{
    public static class CustomerStatuses
    {
        public const string Active = "Active";
        public const string Restricted = "Restricted";
        public const string Locked = "Locked";
    }

    public class Customer
    {
        [Key]
        public int CustomerId { get; set; }
        public string FullName { get; set; } = string.Empty;
        public string AccountNumber { get; set; } = string.Empty;

        [MaxLength(32)]
        public string Status { get; set; } = CustomerStatuses.Active;
        public DateTime? LockedAt { get; set; }

        [MaxLength(500)]
        public string? LockReason { get; set; }
        public int? LockedByCaseId { get; set; }
        public DateTime? UnlockedAt { get; set; }

        [MaxLength(500)]
        public string? UnlockReason { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? DeletedAt { get; set; } = null;
    }
}