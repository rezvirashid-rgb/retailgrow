-- Tax law copied from the country pack into the tenant, then maintained there with effective dates.
CREATE TABLE dbo.TaxCodes (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, CountryCode NCHAR(2) NOT NULL, Code NVARCHAR(30) NOT NULL, Name NVARCHAR(80) NOT NULL, Taxable BIT NOT NULL DEFAULT 1, IsDefault BIT NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, CountryCode, Code)
);
CREATE TABLE dbo.TaxRates (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, CountryCode NCHAR(2) NOT NULL, TaxCode NVARCHAR(30) NOT NULL, Component NVARCHAR(30) NOT NULL, Label NVARCHAR(60) NOT NULL,
  Rate DECIMAL(9,4) NOT NULL CHECK (Rate BETWEEN 0 AND 999), Scope NVARCHAR(8) NOT NULL DEFAULT 'ALL' CHECK (Scope IN ('ALL','INTRA','INTER')), Jurisdiction NVARCHAR(60) NULL, Sequence INT NOT NULL DEFAULT 1, Compound BIT NOT NULL DEFAULT 0,
  PriceAbove DECIMAL(19,4) NULL, PriceUpTo DECIMAL(19,4) NULL, EffectiveFrom DATE NOT NULL, EffectiveTo DATE NULL, CHECK (EffectiveTo IS NULL OR EffectiveTo >= EffectiveFrom),
  PRIMARY KEY (TenantId, Id), INDEX IX_TaxRates (TenantId, CountryCode, TaxCode, EffectiveFrom)
);

-- Catalog ---------------------------------------------------------------------------------------------------------
CREATE TABLE dbo.Categories (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, ParentId BIGINT NULL, Name NVARCHAR(100) NOT NULL, Path NVARCHAR(400) NOT NULL DEFAULT '/', MinMarginPct DECIMAL(9,4) NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE','ARCHIVED')), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, ParentId, Name), FOREIGN KEY (TenantId, ParentId) REFERENCES dbo.Categories
);
CREATE TABLE dbo.Brands (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Name NVARCHAR(100) NOT NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE','ARCHIVED')), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Name)
);
CREATE TABLE dbo.Products (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Title NVARCHAR(200) NOT NULL, Description NVARCHAR(2000) NULL, CategoryId BIGINT NOT NULL, BrandId BIGINT NULL, HsCode NVARCHAR(20) NULL,
  Unit NVARCHAR(20) NOT NULL DEFAULT 'pcs', OptionsJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', ImageFileId BIGINT NULL, ReturnableDays INT NULL, TrackStock BIT NOT NULL DEFAULT 1,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('DRAFT','ACTIVE','INACTIVE','ARCHIVED')), CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), INDEX IX_Products_Category (TenantId, CategoryId, Status), INDEX IX_Products_Title (TenantId, Title),
  FOREIGN KEY (TenantId, CategoryId) REFERENCES dbo.Categories, FOREIGN KEY (TenantId, BrandId) REFERENCES dbo.Brands
);
CREATE TABLE dbo.ProductTaxCodes (TenantId BIGINT NOT NULL, ProductId BIGINT NOT NULL, CountryCode NCHAR(2) NOT NULL, TaxCode NVARCHAR(30) NOT NULL, PRIMARY KEY (TenantId, ProductId, CountryCode), FOREIGN KEY (TenantId, ProductId) REFERENCES dbo.Products,
  FOREIGN KEY (TenantId, CountryCode, TaxCode) REFERENCES dbo.TaxCodes (TenantId, CountryCode, Code));
-- The variant (SKU) is what is priced, stocked and sold.
CREATE TABLE dbo.ProductVariants (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ProductId BIGINT NOT NULL, SKU NVARCHAR(60) NOT NULL, Barcode NVARCHAR(60) NULL, Name NVARCHAR(160) NULL, OptionValuesJson NVARCHAR(MAX) NOT NULL DEFAULT '[]',
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE','ARCHIVED')), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, SKU), INDEX IX_Variants_Product (TenantId, ProductId), FOREIGN KEY (TenantId, ProductId) REFERENCES dbo.Products
);
CREATE UNIQUE INDEX UX_Variants_Barcode ON dbo.ProductVariants (TenantId, Barcode) WHERE Barcode IS NOT NULL;
CREATE TABLE dbo.PriceLists (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NULL, Name NVARCHAR(100) NOT NULL, CurrencyCode NCHAR(3) NOT NULL, IsDefault BIT NOT NULL DEFAULT 0, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE', RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
CREATE UNIQUE INDEX UX_PriceLists_Default ON dbo.PriceLists (TenantId, LegalEntityId) WHERE IsDefault = 1;
CREATE UNIQUE INDEX UX_PriceLists_Store ON dbo.PriceLists (TenantId, StoreId) WHERE StoreId IS NOT NULL AND Status = 'ACTIVE';
-- One row per price change: this table is the price history. The current price is the latest row already in effect.
CREATE TABLE dbo.ProductPrices (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, PriceListId BIGINT NOT NULL, VariantId BIGINT NOT NULL, Price DECIMAL(19,4) NOT NULL CHECK (Price >= 0), EffectiveFrom DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), EffectiveTo DATETIME2 NULL,
  CreatedBy BIGINT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, Id), INDEX IX_Prices_Current (TenantId, PriceListId, VariantId, EffectiveFrom DESC) INCLUDE (Price, EffectiveTo),
  FOREIGN KEY (TenantId, PriceListId) REFERENCES dbo.PriceLists, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
-- Moving-average cost per legal entity, because each entity keeps its own books in its own currency.
CREATE TABLE dbo.VariantCosts (
  TenantId BIGINT NOT NULL, LegalEntityId BIGINT NOT NULL, VariantId BIGINT NOT NULL, AvgCost DECIMAL(19,4) NOT NULL DEFAULT 0, LastCost DECIMAL(19,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, LegalEntityId, VariantId), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);

-- CRM -------------------------------------------------------------------------------------------------------------
CREATE TABLE dbo.Customers (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Code NVARCHAR(20) NOT NULL, Name NVARCHAR(160) NOT NULL, Phone NVARCHAR(30) NULL, PhoneNorm NVARCHAR(20) NULL, Email NVARCHAR(200) NULL, TaxRegNo NVARCHAR(40) NULL,
  BirthDate DATE NULL, Anniversary DATE NULL, TagsJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', Source NVARCHAR(30) NOT NULL DEFAULT 'STORE', Notes NVARCHAR(2000) NULL, CreditLimit DECIMAL(19,4) NOT NULL DEFAULT 0,
  TaxExempt BIT NOT NULL DEFAULT 0, ExemptCertificate NVARCHAR(60) NULL, ExemptUntil DATE NULL, HomeStoreId BIGINT NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE','BLOCKED')), CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), INDEX IX_Customers_Phone (TenantId, PhoneNorm), INDEX IX_Customers_Email (TenantId, Email), INDEX IX_Customers_Name (TenantId, Name), FOREIGN KEY (TenantId, HomeStoreId) REFERENCES dbo.Stores
);
CREATE TABLE dbo.CustomerAddresses (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, CustomerId BIGINT NOT NULL, Label NVARCHAR(40) NOT NULL DEFAULT 'Home', Address NVARCHAR(400) NOT NULL, City NVARCHAR(80) NULL, Region NVARCHAR(60) NULL, PostalCode NVARCHAR(20) NULL, CountryCode NCHAR(2) NULL, IsDefault BIT NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, Id), INDEX IX_Addr (TenantId, CustomerId), FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers
);
CREATE TABLE dbo.CustomerConsents (
  TenantId BIGINT NOT NULL, CustomerId BIGINT NOT NULL, Channel NVARCHAR(12) NOT NULL CHECK (Channel IN ('EMAIL','SMS','WHATSAPP')), Granted BIT NOT NULL, Source NVARCHAR(60) NOT NULL, UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, CustomerId, Channel), FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers
);
-- Proof of every consent change.
CREATE TABLE dbo.ConsentHistory (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, CustomerId BIGINT NOT NULL, Channel NVARCHAR(12) NOT NULL, Granted BIT NOT NULL, Source NVARCHAR(60) NOT NULL, ActorId BIGINT NULL, At DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_ConsentHistory PRIMARY KEY (TenantId, Id), INDEX IX_ConsentHist (TenantId, CustomerId)
) WITH (LEDGER = ON (APPEND_ONLY = ON));
CREATE TABLE dbo.CustomerNotes (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, CustomerId BIGINT NOT NULL, Body NVARCHAR(2000) NOT NULL, AuthorId BIGINT NULL, AuthorName NVARCHAR(120) NULL, At DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), INDEX IX_Notes (TenantId, CustomerId), FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers
);
CREATE TABLE dbo.CustomerGroups (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Name NVARCHAR(100) NOT NULL, Description NVARCHAR(300) NULL, Type NVARCHAR(10) NOT NULL CHECK (Type IN ('STATIC','DYNAMIC')), RulesJson NVARCHAR(MAX) NULL,
  MemberCount INT NOT NULL DEFAULT 0, CalculatedAt DATETIME2 NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE', RowVer ROWVERSION, PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Name)
);
CREATE TABLE dbo.CustomerGroupMembers (
  TenantId BIGINT NOT NULL, GroupId BIGINT NOT NULL, CustomerId BIGINT NOT NULL, AddedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, GroupId, CustomerId), INDEX IX_Member (TenantId, CustomerId),
  FOREIGN KEY (TenantId, GroupId) REFERENCES dbo.CustomerGroups, FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers
);
CREATE TABLE dbo.Coupons (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Code NVARCHAR(30) NOT NULL, Name NVARCHAR(120) NOT NULL, IsAutomatic BIT NOT NULL DEFAULT 0, Type NVARCHAR(8) NOT NULL CHECK (Type IN ('PERCENT','FIXED')), Value DECIMAL(19,4) NOT NULL CHECK (Value > 0),
  MaxDiscount DECIMAL(19,4) NULL, MinBasket DECIMAL(19,4) NULL, CurrencyCode NCHAR(3) NULL, StartsAt DATETIME2 NOT NULL, EndsAt DATETIME2 NULL, UsageCap INT NULL, PerCustomerCap INT NULL, UsedCount INT NOT NULL DEFAULT 0, CustomerGroupId BIGINT NULL, StoreId BIGINT NULL,
  Scope NVARCHAR(10) NOT NULL DEFAULT 'ALL' CHECK (Scope IN ('ALL','PRODUCT','CATEGORY')), ScopeIdsJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', Stackable BIT NOT NULL DEFAULT 0,
  Status NVARCHAR(12) NOT NULL DEFAULT 'DRAFT' CHECK (Status IN ('DRAFT','PENDING','APPROVED','PAUSED','ARCHIVED')), CreatedBy BIGINT NULL, ApprovedBy BIGINT NULL, RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), CHECK (Type = 'FIXED' OR Value <= 100), CHECK (Type = 'PERCENT' OR CurrencyCode IS NOT NULL), FOREIGN KEY (TenantId, CustomerGroupId) REFERENCES dbo.CustomerGroups, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);

-- Inventory -------------------------------------------------------------------------------------------------------
CREATE TABLE dbo.Warehouses (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, StoreId BIGINT NOT NULL, Code NVARCHAR(12) NOT NULL, Name NVARCHAR(120) NOT NULL, Address NVARCHAR(400) NULL, TransferEligible BIT NOT NULL DEFAULT 1, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
ALTER TABLE dbo.Stores ADD CONSTRAINT FK_Stores_Warehouse FOREIGN KEY (TenantId, DefaultWarehouseId) REFERENCES dbo.Warehouses;
CREATE TABLE dbo.StockBalances (
  TenantId BIGINT NOT NULL, WarehouseId BIGINT NOT NULL, VariantId BIGINT NOT NULL, OnHand DECIMAL(19,4) NOT NULL DEFAULT 0, Reserved DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK (Reserved >= 0), Damaged DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK (Damaged >= 0),
  InTransit DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK (InTransit >= 0), ReorderPoint DECIMAL(19,4) NULL, Bin NVARCHAR(30) NULL, UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, WarehouseId, VariantId), INDEX IX_Bal_Variant (TenantId, VariantId), FOREIGN KEY (TenantId, WarehouseId) REFERENCES dbo.Warehouses, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
-- Immutable movement ledger. SUM(Quantity) per warehouse, variant and bucket must always equal StockBalances.
CREATE TABLE dbo.StockMovements (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, WarehouseId BIGINT NOT NULL, VariantId BIGINT NOT NULL, Bucket NVARCHAR(10) NOT NULL CHECK (Bucket IN ('ONHAND','RESERVED','DAMAGED','INTRANSIT')), Quantity DECIMAL(19,4) NOT NULL CHECK (Quantity <> 0),
  BalanceAfter DECIMAL(19,4) NOT NULL, UnitCost DECIMAL(19,4) NOT NULL DEFAULT 0, Reason NVARCHAR(20) NOT NULL CHECK (Reason IN ('OPENING','SALE','RETURN','GRN','PURCHASE_RETURN','TRANSFER_OUT','TRANSFER_IN','ADJUSTMENT','DAMAGE','COUNT','RESERVE','RELEASE','SCRAP')),
  SourceType NVARCHAR(30) NOT NULL, SourceId BIGINT NOT NULL, Note NVARCHAR(300) NULL, ActorId BIGINT NULL, At DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_StockMovements PRIMARY KEY (TenantId, Id), INDEX IX_Mov_Variant (TenantId, VariantId, WarehouseId, Bucket) INCLUDE (Quantity), INDEX IX_Mov_Source (TenantId, SourceType, SourceId), INDEX IX_Mov_At (TenantId, At),
  CONSTRAINT FK_Mov_Wh FOREIGN KEY (TenantId, WarehouseId) REFERENCES dbo.Warehouses, CONSTRAINT FK_Mov_Var FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
) WITH (LEDGER = ON (APPEND_ONLY = ON));
CREATE TABLE dbo.StockAdjustments (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, WarehouseId BIGINT NOT NULL, Type NVARCHAR(12) NOT NULL CHECK (Type IN ('OPENING','ADJUSTMENT','DAMAGE','SCRAP')), Note NVARCHAR(500) NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (Status IN ('PENDING','COMPLETED','REJECTED')), CreatedBy BIGINT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), ApprovedBy BIGINT NULL, ApprovedAt DATETIME2 NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), FOREIGN KEY (TenantId, WarehouseId) REFERENCES dbo.Warehouses
);
CREATE TABLE dbo.StockAdjustmentLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, AdjustmentId BIGINT NOT NULL, VariantId BIGINT NOT NULL, Quantity DECIMAL(19,4) NOT NULL, UnitCost DECIMAL(19,4) NULL, PRIMARY KEY (TenantId, Id), INDEX IX_AdjL (TenantId, AdjustmentId),
  FOREIGN KEY (TenantId, AdjustmentId) REFERENCES dbo.StockAdjustments, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);

-- Finance core. Declared here because stock and sales post to it. -----------------------------------------------------
CREATE TABLE dbo.Accounts (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, LegalEntityId BIGINT NOT NULL, Code NVARCHAR(12) NOT NULL, Name NVARCHAR(120) NOT NULL, Type NVARCHAR(10) NOT NULL CHECK (Type IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')), SystemKey NVARCHAR(40) NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE', RowVer ROWVERSION, PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, LegalEntityId, Code), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities
);
CREATE UNIQUE INDEX UX_Accounts_System ON dbo.Accounts (TenantId, LegalEntityId, SystemKey) WHERE SystemKey IS NOT NULL;
CREATE TABLE dbo.JournalEntries (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NULL, EntryDate DATE NOT NULL, SourceType NVARCHAR(30) NOT NULL, SourceId BIGINT NULL, Memo NVARCHAR(300) NULL, ReversalOfId BIGINT NULL, PostedBy BIGINT NULL, PostedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_JournalEntries PRIMARY KEY (TenantId, Id), INDEX IX_JE_Date (TenantId, LegalEntityId, EntryDate), INDEX IX_JE_Source (TenantId, SourceType, SourceId), CONSTRAINT FK_JE_Entity FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities
) WITH (LEDGER = ON (APPEND_ONLY = ON));
-- PartyType/PartyId turn the receivable and payable accounts into the customer and supplier ledgers.
CREATE TABLE dbo.JournalLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, EntryId BIGINT NOT NULL, AccountId BIGINT NOT NULL, Debit DECIMAL(19,4) NOT NULL DEFAULT 0, Credit DECIMAL(19,4) NOT NULL DEFAULT 0, PartyType NVARCHAR(10) NULL CHECK (PartyType IN ('CUSTOMER','SUPPLIER')), PartyId BIGINT NULL, Memo NVARCHAR(200) NULL,
  CONSTRAINT PK_JournalLines PRIMARY KEY (TenantId, Id), CONSTRAINT CK_JL_OneSide CHECK (Debit >= 0 AND Credit >= 0 AND (Debit = 0 OR Credit = 0) AND Debit + Credit > 0), INDEX IX_JL_Entry (TenantId, EntryId), INDEX IX_JL_Account (TenantId, AccountId) INCLUDE (Debit, Credit), INDEX IX_JL_Party (TenantId, PartyType, PartyId),
  CONSTRAINT FK_JL_Entry FOREIGN KEY (TenantId, EntryId) REFERENCES dbo.JournalEntries, CONSTRAINT FK_JL_Account FOREIGN KEY (TenantId, AccountId) REFERENCES dbo.Accounts
) WITH (LEDGER = ON (APPEND_ONLY = ON));
CREATE TABLE dbo.PeriodLocks (TenantId BIGINT NOT NULL, LegalEntityId BIGINT NOT NULL, LockedThrough DATE NOT NULL, LockedBy BIGINT NULL, LockedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, LegalEntityId), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities);
GO
CREATE TABLE dbo.Employees (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, UserId BIGINT NULL, Code NVARCHAR(20) NOT NULL, Name NVARCHAR(120) NOT NULL, Phone NVARCHAR(30) NULL, Email NVARCHAR(200) NULL, Designation NVARCHAR(80) NULL, StoreId BIGINT NULL, JoinDate DATE NULL, LeaveDate DATE NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')), RowVer ROWVERSION, PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), FOREIGN KEY (TenantId, UserId) REFERENCES dbo.Users, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
CREATE UNIQUE INDEX UX_Employees_User ON dbo.Employees (TenantId, UserId) WHERE UserId IS NOT NULL;
CREATE TABLE dbo.Attendance (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, EmployeeId BIGINT NOT NULL, StoreId BIGINT NULL, WorkDate DATE NOT NULL, ClockIn DATETIME2 NOT NULL, ClockOut DATETIME2 NULL, Note NVARCHAR(200) NULL, CHECK (ClockOut IS NULL OR ClockOut >= ClockIn),
  PRIMARY KEY (TenantId, Id), INDEX IX_Att (TenantId, EmployeeId, WorkDate), FOREIGN KEY (TenantId, EmployeeId) REFERENCES dbo.Employees, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
CREATE UNIQUE INDEX UX_Attendance_Open ON dbo.Attendance (TenantId, EmployeeId) WHERE ClockOut IS NULL;
GO
