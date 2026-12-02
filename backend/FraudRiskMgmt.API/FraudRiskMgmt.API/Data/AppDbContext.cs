using FraudRiskMgmt.API.Models;
using Microsoft.EntityFrameworkCore;

namespace FraudRiskMgmt.API.Data
{
    public class AppDbContext : DbContext
    {
        public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
        {
        }

        public DbSet<Customer> Customers { get; set; }
        public DbSet<Transactions> Transactions { get; set; }
        public DbSet<Alert> Alerts { get; set; }
        public DbSet<Cases> Cases { get; set; }
        public DbSet<User> Users { get; set; }
        public DbSet<InvestigationNote> InvestigationNotes { get; set; }
        public DbSet<CaseActionProposal> CaseActionProposals { get; set; }
        public DbSet<AuditLog> AuditLogs { get; set; }
        public DbSet<RiskPolicyConfig> RiskPolicyConfigs { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            modelBuilder.Entity<AuditLog>(entity =>
            {
                entity.HasIndex(a => a.CreatedAt);
                entity.HasIndex(a => a.UserId);
                entity.HasIndex(a => new { a.EntityType, a.EntityId });
            });

            modelBuilder.Entity<User>()
                .HasIndex(u => u.Email)
                .IsUnique();

            modelBuilder.Entity<User>()
                .Property(user => user.Role)
                .HasConversion<string>();

            modelBuilder.Entity<Alert>()
                .Property(alert => alert.RowVersion)
                .IsRowVersion();

            modelBuilder.Entity<Cases>(entity =>
            {
                entity.Property(c => c.RowVersion)
                      .IsRowVersion();

                entity.Property(c => c.MergePattern)
                      .HasMaxLength(50)
                      .HasDefaultValue("SameCustomer");

                entity.Property(c => c.CorrelationKey)
                      .HasMaxLength(256);

                entity.HasIndex(c => c.CorrelationKey);
            });

            modelBuilder.Entity<Alert>()
                .HasOne(alert => alert.Case)
                .WithMany(caseItem => caseItem.Alerts)
                .HasForeignKey(alert => alert.CaseId)
                .OnDelete(DeleteBehavior.NoAction);

            modelBuilder.Entity<Alert>()
                .HasIndex(alert => alert.CaseId);

            modelBuilder.Entity<InvestigationNote>()
                .HasOne(note => note.Case)
                .WithMany(caseItem => caseItem.InvestigationNotes)
                .HasForeignKey(note => note.CaseId)
                .OnDelete(DeleteBehavior.Cascade);

            modelBuilder.Entity<InvestigationNote>()
                .HasOne(note => note.Author)
                .WithMany()
                .HasForeignKey(note => note.AuthorId)
                .OnDelete(DeleteBehavior.NoAction);

            modelBuilder.Entity<CaseActionProposal>()
                .HasOne(proposal => proposal.Case)
                .WithMany(caseItem => caseItem.ActionProposals)
                .HasForeignKey(proposal => proposal.CaseId)
                .OnDelete(DeleteBehavior.Cascade);

            modelBuilder.Entity<CaseActionProposal>()
                .HasOne(proposal => proposal.ProposedByUser)
                .WithMany()
                .HasForeignKey(proposal => proposal.ProposedBy)
                .OnDelete(DeleteBehavior.NoAction);

            modelBuilder.Entity<CaseActionProposal>()
                .HasOne(proposal => proposal.DecidedByUser)
                .WithMany()
                .HasForeignKey(proposal => proposal.DecidedBy)
                .OnDelete(DeleteBehavior.NoAction);

            modelBuilder.Entity<RiskPolicyConfig>(entity =>
            {
                entity.HasOne(c => c.UpdatedByUser)
                      .WithMany()
                      .HasForeignKey(c => c.UpdatedByUserId)
                      .OnDelete(DeleteBehavior.NoAction);

                entity.HasOne(c => c.PendingRequestedByUser)
                      .WithMany()
                      .HasForeignKey(c => c.PendingRequestedByUserId)
                      .OnDelete(DeleteBehavior.NoAction);
            });
            modelBuilder.Entity<Customer>(entity =>
            {
                entity.HasIndex(c => c.AccountNumber);
                entity.HasIndex(c => c.Status);
            });

            modelBuilder.Entity<Transactions>(entity =>
            {
                entity.HasIndex(t => t.TransactionTime);
                entity.HasIndex(t => t.CustomerId);
            });

            modelBuilder.Entity<Alert>(entity =>
            {
                entity.HasIndex(a => new { a.Status, a.AssignedTo, a.CreatedAt });
                entity.HasIndex(a => a.TransactionId)
                      .IsUnique()
                      .HasFilter("[DeletedAt] IS NULL");
            });
        }
    }
}