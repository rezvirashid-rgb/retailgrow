-- One online shop per legal entity. The slug and any verified domain are unique across all businesses, because they are web addresses.
CREATE TABLE dbo.OnlineShops (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NOT NULL, Slug NVARCHAR(40) NOT NULL, Name NVARCHAR(80) NOT NULL, Tagline NVARCHAR(160) NULL,
  Status NVARCHAR(10) NOT NULL DEFAULT 'CLOSED' CHECK (Status IN ('CLOSED','OPEN')), LogoFileId BIGINT NULL, ThemeJson NVARCHAR(MAX) NOT NULL DEFAULT '{}', SettingsJson NVARCHAR(MAX) NOT NULL DEFAULT '{}', PickupStoresJson NVARCHAR(MAX) NOT NULL DEFAULT '[]',
  CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, LegalEntityId), CONSTRAINT UX_Shops_Slug UNIQUE (Slug), FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores
);
CREATE TABLE dbo.ShopDomains (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ShopId BIGINT NOT NULL, Host NVARCHAR(200) NOT NULL, Token NVARCHAR(60) NOT NULL, VerifiedAt DATETIME2 NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, ShopId, Host), FOREIGN KEY (TenantId, ShopId) REFERENCES dbo.OnlineShops
);
CREATE UNIQUE INDEX UX_ShopDomains_Host ON dbo.ShopDomains (Host) WHERE VerifiedAt IS NOT NULL;
-- How a product or a category appears online. A product without a row, or with Online = 0, is never published.
CREATE TABLE dbo.ProductWeb (
  TenantId BIGINT NOT NULL, ProductId BIGINT NOT NULL, Slug NVARCHAR(220) NOT NULL, Online BIT NOT NULL DEFAULT 0, Story NVARCHAR(4000) NULL, Featured BIT NOT NULL DEFAULT 0, ModelFileId BIGINT NULL, PublishedAt DATETIME2 NULL,
  PRIMARY KEY (TenantId, ProductId), UNIQUE (TenantId, Slug), FOREIGN KEY (TenantId, ProductId) REFERENCES dbo.Products, FOREIGN KEY (TenantId, ModelFileId) REFERENCES dbo.Files
);
CREATE TABLE dbo.ProductMedia (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ProductId BIGINT NOT NULL, FileId BIGINT NOT NULL, Alt NVARCHAR(200) NULL, OptionValue NVARCHAR(60) NULL, Sort INT NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, Id), INDEX IX_Media (TenantId, ProductId, Sort), FOREIGN KEY (TenantId, ProductId) REFERENCES dbo.Products, FOREIGN KEY (TenantId, FileId) REFERENCES dbo.Files
);
CREATE TABLE dbo.CategoryWeb (
  TenantId BIGINT NOT NULL, CategoryId BIGINT NOT NULL, Slug NVARCHAR(120) NOT NULL, Scene NVARCHAR(20) NOT NULL DEFAULT 'SHOWROOM', Intro NVARCHAR(300) NULL, Sort INT NOT NULL DEFAULT 0, Hidden BIT NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, CategoryId), UNIQUE (TenantId, Slug), FOREIGN KEY (TenantId, CategoryId) REFERENCES dbo.Categories
);
CREATE TABLE dbo.DeliveryZones (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ShopId BIGINT NOT NULL, Name NVARCHAR(100) NOT NULL, AreasJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', Price DECIMAL(19,4) NOT NULL CHECK (Price >= 0), FreeAbove DECIMAL(19,4) NULL, DaysMin INT NOT NULL DEFAULT 1, DaysMax INT NOT NULL DEFAULT 3,
  CashOnDelivery BIT NOT NULL DEFAULT 1, JurisdictionsJson NVARCHAR(MAX) NULL, Sort INT NOT NULL DEFAULT 0, RowVer ROWVERSION, PRIMARY KEY (TenantId, Id), INDEX IX_Zones (TenantId, ShopId, Sort), FOREIGN KEY (TenantId, ShopId) REFERENCES dbo.OnlineShops
);
-- Shoppers prove an email or phone number with a short code. Only hashes of codes and session tokens are kept.
CREATE TABLE dbo.LoginCodes (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ShopId BIGINT NOT NULL, Contact NVARCHAR(200) NOT NULL, CodeHash NCHAR(64) NOT NULL, Attempts INT NOT NULL DEFAULT 0, ExpiresAt DATETIME2 NOT NULL, UsedAt DATETIME2 NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), INDEX IX_Codes (TenantId, ShopId, Contact, Id), FOREIGN KEY (TenantId, ShopId) REFERENCES dbo.OnlineShops
);
CREATE TABLE dbo.ShopperSessions (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ShopId BIGINT NOT NULL, CustomerId BIGINT NOT NULL, TokenHash NCHAR(64) NOT NULL, Contact NVARCHAR(200) NOT NULL, ExpiresAt DATETIME2 NOT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, TokenHash), INDEX IX_SSess (TenantId, CustomerId), FOREIGN KEY (TenantId, ShopId) REFERENCES dbo.OnlineShops, FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers
);
CREATE TABLE dbo.Carts (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ShopId BIGINT NOT NULL, Token UNIQUEIDENTIFIER NOT NULL, CustomerId BIGINT NULL, Email NVARCHAR(200) NULL, ItemsJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', CouponsJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', Total DECIMAL(19,4) NOT NULL DEFAULT 0,
  RemindOk BIT NOT NULL DEFAULT 0, RemindedAt DATETIME2 NULL, OrderId BIGINT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Token), INDEX IX_Carts (TenantId, ShopId, UpdatedAt), FOREIGN KEY (TenantId, ShopId) REFERENCES dbo.OnlineShops
);
CREATE TABLE dbo.Wishlists (TenantId BIGINT NOT NULL, CustomerId BIGINT NOT NULL, ProductId BIGINT NOT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), PRIMARY KEY (TenantId, CustomerId, ProductId), FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers, FOREIGN KEY (TenantId, ProductId) REFERENCES dbo.Products);
CREATE TABLE dbo.Reviews (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, ProductId BIGINT NOT NULL, CustomerId BIGINT NOT NULL, Name NVARCHAR(60) NOT NULL, Rating INT NOT NULL CHECK (Rating BETWEEN 1 AND 5), Body NVARCHAR(2000) NULL, Status NVARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (Status IN ('PENDING','PUBLISHED','REJECTED')),
  Reply NVARCHAR(1000) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), DecidedBy BIGINT NULL, RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, ProductId, CustomerId), INDEX IX_Reviews (TenantId, Status, CreatedAt), FOREIGN KEY (TenantId, ProductId) REFERENCES dbo.Products, FOREIGN KEY (TenantId, CustomerId) REFERENCES dbo.Customers
);
-- Counters only: nothing here says who a visitor was.
CREATE TABLE dbo.ShopStats (TenantId BIGINT NOT NULL, ShopId BIGINT NOT NULL, Day DATE NOT NULL, Kind NVARCHAR(12) NOT NULL, Label NVARCHAR(100) NOT NULL DEFAULT '', N INT NOT NULL, PRIMARY KEY (TenantId, ShopId, Day, Kind, Label), FOREIGN KEY (TenantId, ShopId) REFERENCES dbo.OnlineShops);
-- A CHARGE is a fee such as delivery: it is invoiced and taxed, but offers never apply to it.
ALTER TABLE dbo.Products ADD Kind NVARCHAR(10) NOT NULL CONSTRAINT DF_Products_Kind DEFAULT 'GOODS' CONSTRAINT CK_Products_Kind CHECK (Kind IN ('GOODS','CHARGE'));
ALTER TABLE dbo.Orders ADD ShopId BIGINT NULL, PublicToken NVARCHAR(40) NULL, PayOnDelivery BIT NOT NULL CONSTRAINT DF_Orders_Pod DEFAULT 0, ContactEmail NVARCHAR(200) NULL, PaymentClaimJson NVARCHAR(MAX) NULL, PointsRedeemed INT NOT NULL CONSTRAINT DF_Orders_Points DEFAULT 0, GiftNote NVARCHAR(300) NULL;
ALTER TABLE dbo.PaymentRequests ADD ReturnUrl NVARCHAR(400) NULL;
GO
CREATE UNIQUE INDEX UX_Orders_Public ON dbo.Orders (PublicToken) WHERE PublicToken IS NOT NULL;
UPDATE dbo.SubscriptionPlans SET FeaturesJson = JSON_MODIFY(FeaturesJson, 'append $', 'online_shop') WHERE Code IN ('GROWTH','ENTERPRISE') AND FeaturesJson NOT LIKE '%online_shop%';
