CREATE TABLE dbo.ExpenseCategories (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Name NVARCHAR(80) NOT NULL, AccountCode NVARCHAR(12) NOT NULL DEFAULT '6000', Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')), PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Name)
);
CREATE TABLE dbo.Expenses (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NOT NULL, CategoryId BIGINT NOT NULL, SupplierId BIGINT NULL, EmployeeId BIGINT NULL, Payee NVARCHAR(160) NULL, ExpenseDate DATE NOT NULL, Description NVARCHAR(500) NOT NULL,
  Amount DECIMAL(19,4) NOT NULL CHECK (Amount > 0), Tax DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK (Tax >= 0), Total DECIMAL(19,4) NOT NULL, CurrencyCode NCHAR(3) NOT NULL, Reference NVARCHAR(80) NULL, FileId BIGINT NULL, Method NVARCHAR(30) NULL, TerminalId BIGINT NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (Status IN ('PENDING','APPROVED','PAID','REJECTED','VOID')), CreatedBy BIGINT NULL, CreatedByName NVARCHAR(120) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), ApprovedBy BIGINT NULL, PaidAt DATETIME2 NULL, RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_Exp (TenantId, ExpenseDate), INDEX IX_Exp_Status (TenantId, Status), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores, FOREIGN KEY (TenantId, CategoryId) REFERENCES dbo.ExpenseCategories,
  FOREIGN KEY (TenantId, SupplierId) REFERENCES dbo.Suppliers, FOREIGN KEY (TenantId, EmployeeId) REFERENCES dbo.Employees, FOREIGN KEY (TenantId, FileId) REFERENCES dbo.Files
);
-- Money received from customers against their account, money paid to suppliers, and balances brought forward.
CREATE TABLE dbo.PartyPayments (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, Type NVARCHAR(10) NOT NULL CHECK (Type IN ('RECEIPT','PAYMENT','OPENING')), PartyType NVARCHAR(10) NOT NULL CHECK (PartyType IN ('CUSTOMER','SUPPLIER')), PartyId BIGINT NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NULL, PaymentDate DATE NOT NULL,
  Method NVARCHAR(30) NULL, Kind NVARCHAR(10) NULL, Amount DECIMAL(19,4) NOT NULL CHECK (Amount > 0), CurrencyCode NCHAR(3) NOT NULL, Reference NVARCHAR(120) NULL, Note NVARCHAR(300) NULL, Status NVARCHAR(10) NOT NULL DEFAULT 'POSTED' CHECK (Status IN ('POSTED','VOID')), CreatedBy BIGINT NULL, CreatedByName NVARCHAR(120) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_PP (TenantId, PartyType, PartyId, PaymentDate), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
-- For combined reports only. Books are never converted.
CREATE TABLE dbo.ExchangeRates (TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, FromCurrency NCHAR(3) NOT NULL, ToCurrency NCHAR(3) NOT NULL, EffectiveFrom DATE NOT NULL, Rate DECIMAL(19,8) NOT NULL CHECK (Rate > 0), PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, FromCurrency, ToCurrency, EffectiveFrom));
CREATE UNIQUE INDEX UX_JE_Reversal ON dbo.JournalEntries (TenantId, ReversalOfId) WHERE ReversalOfId IS NOT NULL;
GO
