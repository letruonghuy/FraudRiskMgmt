using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace FraudRiskMgmt.API.Migrations
{
    /// <inheritdoc />
    public partial class AddCaseMergeAndCorrelationColumns : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"
                IF COL_LENGTH('Cases', 'MergePattern') IS NULL
                BEGIN
                    ALTER TABLE [Cases] ADD [MergePattern] nvarchar(50) NOT NULL CONSTRAINT [DF_Cases_MergePattern] DEFAULT N'SameCustomer';
                END
                ELSE
                BEGIN
                    DECLARE @var0 sysname;
                    SELECT @var0 = [d].[name]
                    FROM [sys].[default_constraints] [d]
                    INNER JOIN [sys].[columns] [c] ON [d].[parent_column_id] = [c].[column_id] AND [d].[parent_object_id] = [c].[object_id]
                    WHERE ([d].[parent_object_id] = OBJECT_ID(N'[Cases]') AND [c].[name] = N'MergePattern');
                    IF @var0 IS NOT NULL EXEC(N'ALTER TABLE [Cases] DROP CONSTRAINT [' + @var0 + '];');
                    ALTER TABLE [Cases] ALTER COLUMN [MergePattern] nvarchar(50) NOT NULL;
                    ALTER TABLE [Cases] ADD CONSTRAINT [DF_Cases_MergePattern] DEFAULT N'SameCustomer' FOR [MergePattern];
                END

                IF COL_LENGTH('Cases', 'CorrelationKey') IS NULL
                BEGIN
                    ALTER TABLE [Cases] ADD [CorrelationKey] nvarchar(256) NULL;
                END
                ELSE
                BEGIN
                    ALTER TABLE [Cases] ALTER COLUMN [CorrelationKey] nvarchar(256) NULL;
                END

                IF NOT EXISTS (
                    SELECT 1 FROM sys.indexes
                    WHERE name = N'IX_Cases_CorrelationKey' AND object_id = OBJECT_ID(N'[Cases]')
                )
                BEGIN
                    CREATE INDEX [IX_Cases_CorrelationKey] ON [Cases] ([CorrelationKey]);
                END
            ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Cases_CorrelationKey",
                table: "Cases");

            migrationBuilder.AlterColumn<string>(
                name: "MergePattern",
                table: "Cases",
                type: "nvarchar(max)",
                nullable: false,
                oldClrType: typeof(string),
                oldType: "nvarchar(50)",
                oldMaxLength: 50,
                oldDefaultValue: "SameCustomer");

            migrationBuilder.AlterColumn<string>(
                name: "CorrelationKey",
                table: "Cases",
                type: "nvarchar(max)",
                nullable: true,
                oldClrType: typeof(string),
                oldType: "nvarchar(256)",
                oldMaxLength: 256,
                oldNullable: true);
        }
    }
}
