-- Conventions
--   * Keys are BIGINT IDENTITY. Tenant tables use PRIMARY KEY (TenantId, Id), so every foreign key carries TenantId
--     and a row can never point at another tenant's data.
--   * Money and quantities are DECIMAL(19,4). Timestamps are DATETIME2 in UTC; business dates are DATE in store time.
--   * Columns ending in "Json" hold JSON. RowVer gives optimistic concurrency.
--   * Tables created WITH (LEDGER ...) are append-only: SQL Server rejects UPDATE and DELETE for every user.

CREATE TABLE dbo.Countries (
  Code NCHAR(2) NOT NULL PRIMARY KEY, Name NVARCHAR(80) NOT NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')),
  CurrentVersion INT NOT NULL, UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE TABLE dbo.CountryPacks (
  CountryCode NCHAR(2) NOT NULL REFERENCES dbo.Countries(Code), Version INT NOT NULL, PackJson NVARCHAR(MAX) NOT NULL CHECK (ISJSON(PackJson) = 1),
  CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), CreatedBy NVARCHAR(200) NULL, PRIMARY KEY (CountryCode, Version)
);
CREATE TABLE dbo.SubscriptionPlans (
  Id BIGINT IDENTITY PRIMARY KEY, Code NVARCHAR(30) NOT NULL UNIQUE, Name NVARCHAR(80) NOT NULL, PriceMonthly DECIMAL(19,4) NOT NULL DEFAULT 0, CurrencyCode NCHAR(3) NOT NULL DEFAULT 'USD',
  MaxStores INT NULL, MaxUsers INT NULL, MaxProducts INT NULL, FeaturesJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE'
);
CREATE TABLE dbo.PlatformAdmins (
  Id BIGINT IDENTITY PRIMARY KEY, Email NVARCHAR(200) NOT NULL UNIQUE, Name NVARCHAR(120) NOT NULL, PasswordHash NVARCHAR(300) NOT NULL,
  TotpSecretEnc NVARCHAR(400) NULL, TotpEnabled BIT NOT NULL DEFAULT 0, FailedAttempts INT NOT NULL DEFAULT 0, LockedUntil DATETIME2 NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE'
);
CREATE TABLE dbo.Permissions (Code NVARCHAR(60) NOT NULL PRIMARY KEY, Description NVARCHAR(200) NOT NULL);

CREATE TABLE dbo.Tenants (
  Id BIGINT IDENTITY PRIMARY KEY, Code NVARCHAR(30) NOT NULL UNIQUE, Name NVARCHAR(160) NOT NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','SUSPENDED','CLOSED')),
  SettingsJson NVARCHAR(MAX) NOT NULL DEFAULT '{}', CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), RowVer ROWVERSION
);
CREATE TABLE dbo.TenantSubscriptions (
  TenantId BIGINT NOT NULL PRIMARY KEY REFERENCES dbo.Tenants(Id), PlanId BIGINT NOT NULL REFERENCES dbo.SubscriptionPlans(Id),
  Status NVARCHAR(12) NOT NULL DEFAULT 'TRIAL' CHECK (Status IN ('TRIAL','ACTIVE','PAST_DUE','CANCELLED')), StartsAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), EndsAt DATETIME2 NULL
);
CREATE TABLE dbo.LegalEntities (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Code NVARCHAR(10) NOT NULL, Name NVARCHAR(160) NOT NULL,
  CountryCode NCHAR(2) NOT NULL, PackVersion INT NOT NULL, CurrencyCode NCHAR(3) NOT NULL, TaxRegNo NVARCHAR(40) NULL, TaxRegion NVARCHAR(60) NULL,
  Address NVARCHAR(400) NULL, Phone NVARCHAR(30) NULL, Email NVARCHAR(200) NULL, SettingsJson NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE', RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), FOREIGN KEY (CountryCode, PackVersion) REFERENCES dbo.CountryPacks
);
CREATE TABLE dbo.Stores (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, LegalEntityId BIGINT NOT NULL, Code NVARCHAR(4) NOT NULL, Name NVARCHAR(160) NOT NULL,
  Address NVARCHAR(400) NULL, Phone NVARCHAR(30) NULL, Timezone NVARCHAR(60) NOT NULL, TaxRegion NVARCHAR(60) NULL, JurisdictionsJson NVARCHAR(MAX) NOT NULL DEFAULT '[]',
  HoursJson NVARCHAR(MAX) NOT NULL DEFAULT '{}', DefaultWarehouseId BIGINT NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities
);
CREATE TABLE dbo.Terminals (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, StoreId BIGINT NOT NULL, Code NVARCHAR(3) NOT NULL, Name NVARCHAR(80) NOT NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE', DeviceId NVARCHAR(64) NULL, OfflineNextNo INT NOT NULL DEFAULT 1, OfflineFiscalYear NVARCHAR(10) NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, StoreId, Code), FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
CREATE TABLE dbo.Users (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Email NVARCHAR(200) NOT NULL UNIQUE, Name NVARCHAR(120) NOT NULL, PasswordHash NVARCHAR(300) NOT NULL,
  PinHash NVARCHAR(300) NULL, PinFailedAttempts INT NOT NULL DEFAULT 0, PinLockedUntil DATETIME2 NULL,
  TotpSecretEnc NVARCHAR(400) NULL, TotpEnabled BIT NOT NULL DEFAULT 0, TotpLastStep BIGINT NOT NULL DEFAULT 0, MustChangePassword BIT NOT NULL DEFAULT 0,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')), FailedAttempts INT NOT NULL DEFAULT 0, LockedUntil DATETIME2 NULL, LastLoginAt DATETIME2 NULL,
  CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), RowVer ROWVERSION, PRIMARY KEY (TenantId, Id)
);
CREATE TABLE dbo.Roles (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Name NVARCHAR(60) NOT NULL, Description NVARCHAR(300) NULL, IsSystem BIT NOT NULL DEFAULT 0, RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Name)
);
CREATE TABLE dbo.RolePermissions (
  TenantId BIGINT NOT NULL, RoleId BIGINT NOT NULL, Permission NVARCHAR(60) NOT NULL REFERENCES dbo.Permissions(Code),
  PRIMARY KEY (TenantId, RoleId, Permission), FOREIGN KEY (TenantId, RoleId) REFERENCES dbo.Roles ON DELETE CASCADE
);
-- StoreId NULL = the role applies in every store.
CREATE TABLE dbo.UserRoles (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, UserId BIGINT NOT NULL, RoleId BIGINT NOT NULL, StoreId BIGINT NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, UserId, RoleId, StoreId), FOREIGN KEY (TenantId, UserId) REFERENCES dbo.Users, FOREIGN KEY (TenantId, RoleId) REFERENCES dbo.Roles, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
CREATE TABLE dbo.RefreshTokens (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, UserId BIGINT NOT NULL, FamilyId UNIQUEIDENTIFIER NOT NULL, TokenHash NCHAR(64) NOT NULL UNIQUE,
  ExpiresAt DATETIME2 NOT NULL, UsedAt DATETIME2 NULL, RevokedAt DATETIME2 NULL, Ip NVARCHAR(60) NULL, UserAgent NVARCHAR(300) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), INDEX IX_Family (TenantId, FamilyId), INDEX IX_User (TenantId, UserId), FOREIGN KEY (TenantId, UserId) REFERENCES dbo.Users
);
CREATE TABLE dbo.PasswordResets (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, UserId BIGINT NOT NULL, TokenHash NCHAR(64) NOT NULL UNIQUE, ExpiresAt DATETIME2 NOT NULL, UsedAt DATETIME2 NULL,
  PRIMARY KEY (TenantId, Id), FOREIGN KEY (TenantId, UserId) REFERENCES dbo.Users
);
CREATE TABLE dbo.IdempotencyKeys (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Scope NVARCHAR(120) NOT NULL, IdemKey NVARCHAR(100) NOT NULL, RequestHash NCHAR(64) NOT NULL,
  ResponseJson NVARCHAR(MAX) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, Scope, IdemKey)
);
-- Gap-free numbering. The row is locked by the transaction that takes a number, so a rollback returns it.
CREATE TABLE dbo.InvoiceSequences (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), LegalEntityId BIGINT NOT NULL, DocType NVARCHAR(20) NOT NULL, Series NVARCHAR(20) NOT NULL, FiscalYear NVARCHAR(10) NOT NULL, NextNo INT NOT NULL DEFAULT 1,
  PRIMARY KEY (TenantId, LegalEntityId, DocType, Series, FiscalYear), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities
);
CREATE TABLE dbo.DocumentSequences (TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), DocType NVARCHAR(20) NOT NULL, NextNo INT NOT NULL DEFAULT 1, PRIMARY KEY (TenantId, DocType));
CREATE TABLE dbo.OutboxMessages (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Topic NVARCHAR(60) NOT NULL, PayloadJson NVARCHAR(MAX) NOT NULL, AvailableAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  DispatchedAt DATETIME2 NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, Id)
);
CREATE INDEX IX_Outbox_Pending ON dbo.OutboxMessages (AvailableAt, Id) INCLUDE (Topic) WHERE DispatchedAt IS NULL;
CREATE TABLE dbo.JobRuns (
  Id BIGINT IDENTITY PRIMARY KEY, JobName NVARCHAR(80) NOT NULL, JobKey NVARCHAR(200) NULL, TenantId BIGINT NULL, Status NVARCHAR(12) NOT NULL, Attempts INT NOT NULL DEFAULT 1, Error NVARCHAR(1000) NULL,
  StartedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), FinishedAt DATETIME2 NULL, INDEX IX_JobRuns_Status (Status, StartedAt)
);
CREATE TABLE dbo.Files (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, EntityType NVARCHAR(40) NOT NULL, EntityId BIGINT NULL, Name NVARCHAR(200) NOT NULL, Mime NVARCHAR(80) NOT NULL, SizeBytes INT NOT NULL,
  StorageKey NVARCHAR(200) NOT NULL, UploadedBy BIGINT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, Id), INDEX IX_Files_Entity (TenantId, EntityType, EntityId)
);
CREATE TABLE dbo.StatusHistory (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, EntityType NVARCHAR(40) NOT NULL, EntityId BIGINT NOT NULL, FromStatus NVARCHAR(30) NULL, ToStatus NVARCHAR(30) NOT NULL,
  Note NVARCHAR(500) NULL, ActorId BIGINT NULL, ActorName NVARCHAR(120) NULL, At DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_StatusHistory PRIMARY KEY (TenantId, Id), INDEX IX_StatusHistory_Entity (TenantId, EntityType, EntityId)
) WITH (LEDGER = ON (APPEND_ONLY = ON));
CREATE TABLE dbo.AuditLogs (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, StoreId BIGINT NULL, ActorType NVARCHAR(12) NOT NULL, ActorId BIGINT NULL, ActorName NVARCHAR(120) NULL, Action NVARCHAR(60) NOT NULL,
  Entity NVARCHAR(40) NOT NULL, EntityId NVARCHAR(60) NULL, BeforeJson NVARCHAR(MAX) NULL, AfterJson NVARCHAR(MAX) NULL, CorrelationId NVARCHAR(64) NULL, Ip NVARCHAR(60) NULL, At DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_AuditLogs PRIMARY KEY (TenantId, Id), INDEX IX_Audit_At (TenantId, At), INDEX IX_Audit_Entity (TenantId, Entity, EntityId)
) WITH (LEDGER = ON (APPEND_ONLY = ON));
GO
CREATE SCHEMA sec;
GO
-- Members of rf_platform_role (migrations, sign-in lookup, job dispatch, super admin) see every tenant; the application login sees only the tenant in its session context.
CREATE FUNCTION sec.fn_tenant(@TenantId BIGINT) RETURNS TABLE WITH SCHEMABINDING AS
RETURN SELECT 1 AS ok WHERE @TenantId = CAST(SESSION_CONTEXT(N'TenantId') AS BIGINT) OR IS_ROLEMEMBER('rf_platform_role') = 1;
GO
-- Adds a filter + block policy to every table with a TenantId column that does not have one. Run after each migration.
CREATE PROCEDURE sec.usp_apply_tenant_policies AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @t SYSNAME, @c SYSNAME, @sql NVARCHAR(MAX);
  DECLARE cur CURSOR LOCAL FAST_FORWARD FOR
    SELECT t.name, CASE WHEN t.name = 'Tenants' THEN 'Id' ELSE 'TenantId' END FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
    WHERE s.name = 'dbo' AND t.name <> 'JobRuns' AND (t.name = 'Tenants' OR EXISTS (SELECT 1 FROM sys.columns c WHERE c.object_id = t.object_id AND c.name = 'TenantId'))
      AND NOT EXISTS (SELECT 1 FROM sys.security_predicates p WHERE p.target_object_id = t.object_id);
  OPEN cur; FETCH NEXT FROM cur INTO @t, @c;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @sql = N'CREATE SECURITY POLICY sec.' + QUOTENAME('tenant_' + @t) + N' ADD FILTER PREDICATE sec.fn_tenant(' + @c + N') ON dbo.' + QUOTENAME(@t)
             + N', ADD BLOCK PREDICATE sec.fn_tenant(' + @c + N') ON dbo.' + QUOTENAME(@t) + N' WITH (STATE = ON)';
    EXEC sys.sp_executesql @sql;
    FETCH NEXT FROM cur INTO @t, @c;
  END
END
GO
