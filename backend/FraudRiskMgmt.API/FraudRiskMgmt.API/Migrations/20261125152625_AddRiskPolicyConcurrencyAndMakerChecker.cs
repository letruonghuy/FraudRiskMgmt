using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FraudRiskMgmt.API.Migrations
{
    /// <inheritdoc />
    public partial class AddRiskPolicyConcurrencyAndMakerChecker : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<double>(
                name: "PendingAlertThreshold",
                table: "RiskPolicyConfigs",
                type: "float",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "PendingHighConfidenceScore",
                table: "RiskPolicyConfigs",
                type: "float",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "PendingLargeAmount",
                table: "RiskPolicyConfigs",
                type: "float",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PendingReason",
                table: "RiskPolicyConfigs",
                type: "nvarchar(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "PendingRequestedAt",
                table: "RiskPolicyConfigs",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PendingRequestedByUserId",
                table: "RiskPolicyConfigs",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<byte[]>(
                name: "RowVersion",
                table: "RiskPolicyConfigs",
                type: "rowversion",
                rowVersion: true,
                nullable: false,
                defaultValue: new byte[0]);

            migrationBuilder.CreateIndex(
                name: "IX_RiskPolicyConfigs_PendingRequestedByUserId",
                table: "RiskPolicyConfigs",
                column: "PendingRequestedByUserId");

            migrationBuilder.AddForeignKey(
                name: "FK_RiskPolicyConfigs_Users_PendingRequestedByUserId",
                table: "RiskPolicyConfigs",
                column: "PendingRequestedByUserId",
                principalTable: "Users",
                principalColumn: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_RiskPolicyConfigs_Users_PendingRequestedByUserId",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropIndex(
                name: "IX_RiskPolicyConfigs_PendingRequestedByUserId",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "PendingAlertThreshold",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "PendingHighConfidenceScore",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "PendingLargeAmount",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "PendingReason",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "PendingRequestedAt",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "PendingRequestedByUserId",
                table: "RiskPolicyConfigs");

            migrationBuilder.DropColumn(
                name: "RowVersion",
                table: "RiskPolicyConfigs");
        }
    }
}
