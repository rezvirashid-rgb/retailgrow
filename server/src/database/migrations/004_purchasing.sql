CREATE TABLE dbo.Suppliers (
  TenantId BIGINT NOT NULL REFERENCES dbo.Tenants(Id), Id BIGINT IDENTITY NOT NULL, Code NVARCHAR(20) NOT NULL, Name NVARCHAR(160) NOT NULL, ContactName NVARCHAR(120) NULL, Phone NVARCHAR(30) NULL, Email NVARCHAR(200) NULL, Address NVARCHAR(400) NULL, CountryCode NCHAR(2) NULL, TaxRegNo NVARCHAR(40) NULL,
  PaymentTermsDays INT NOT NULL DEFAULT 30, LeadTimeDays INT NOT NULL DEFAULT 7, BankEnc NVARCHAR(MAX) NULL, Notes NVARCHAR(2000) NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE','INACTIVE')), RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Code), INDEX IX_Suppliers_Name (TenantId, Name)
);
CREATE TABLE dbo.PurchaseOrders (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NOT NULL, WarehouseId BIGINT NOT NULL, SupplierId BIGINT NOT NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'DRAFT' CHECK (Status IN ('DRAFT','PENDING','APPROVED','SENT','PARTIAL','RECEIVED','CLOSED','CANCELLED')), SupplierRef NVARCHAR(80) NULL, ExpectedAt DATE NULL, CurrencyCode NCHAR(3) NOT NULL,
  Subtotal DECIMAL(19,4) NOT NULL DEFAULT 0, Tax DECIMAL(19,4) NOT NULL DEFAULT 0, Total DECIMAL(19,4) NOT NULL DEFAULT 0, Note NVARCHAR(500) NULL, CreatedBy BIGINT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), ApprovedBy BIGINT NULL, ApprovedAt DATETIME2 NULL, SentAt DATETIME2 NULL, RowVer ROWVERSION,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_PO (TenantId, Status, CreatedAt), INDEX IX_PO_Supplier (TenantId, SupplierId),
  FOREIGN KEY (TenantId, LegalEntityId) REFERENCES dbo.LegalEntities, FOREIGN KEY (TenantId, StoreId) REFERENCES dbo.Stores, FOREIGN KEY (TenantId, WarehouseId) REFERENCES dbo.Warehouses, FOREIGN KEY (TenantId, SupplierId) REFERENCES dbo.Suppliers
);
CREATE TABLE dbo.PurchaseOrderLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, PurchaseOrderId BIGINT NOT NULL, VariantId BIGINT NOT NULL, Quantity DECIMAL(19,4) NOT NULL CHECK (Quantity > 0), UnitCost DECIMAL(19,4) NOT NULL CHECK (UnitCost >= 0), TaxRate DECIMAL(9,4) NOT NULL DEFAULT 0, ReceivedQty DECIMAL(19,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, Id), INDEX IX_POL (TenantId, PurchaseOrderId), INDEX IX_POL_Var (TenantId, VariantId), FOREIGN KEY (TenantId, PurchaseOrderId) REFERENCES dbo.PurchaseOrders, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
-- The GRN is the stock-in event. Accepted and damaged goods are kept and paid for; rejected goods go back with the driver.
CREATE TABLE dbo.Grns (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, PurchaseOrderId BIGINT NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NOT NULL, WarehouseId BIGINT NOT NULL, SupplierId BIGINT NOT NULL, SupplierDocRef NVARCHAR(80) NULL, BusinessDate DATE NOT NULL, ReceivedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  Value DECIMAL(19,4) NOT NULL DEFAULT 0, Note NVARCHAR(500) NULL, ReceivedBy BIGINT NULL, ReceivedByName NVARCHAR(120) NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_Grn_PO (TenantId, PurchaseOrderId), INDEX IX_Grn_Date (TenantId, BusinessDate), FOREIGN KEY (TenantId, PurchaseOrderId) REFERENCES dbo.PurchaseOrders, FOREIGN KEY (TenantId, WarehouseId) REFERENCES dbo.Warehouses, FOREIGN KEY (TenantId, SupplierId) REFERENCES dbo.Suppliers
);
CREATE TABLE dbo.GrnLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, GrnId BIGINT NOT NULL, PoLineId BIGINT NOT NULL, VariantId BIGINT NOT NULL, ReceivedQty DECIMAL(19,4) NOT NULL CHECK (ReceivedQty > 0), AcceptedQty DECIMAL(19,4) NOT NULL CHECK (AcceptedQty >= 0), DamagedQty DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK (DamagedQty >= 0), RejectedQty DECIMAL(19,4) NOT NULL DEFAULT 0 CHECK (RejectedQty >= 0),
  UnitCost DECIMAL(19,4) NOT NULL, InvoicedQty DECIMAL(19,4) NOT NULL DEFAULT 0, ReturnedQty DECIMAL(19,4) NOT NULL DEFAULT 0, DebitedQty DECIMAL(19,4) NOT NULL DEFAULT 0, Note NVARCHAR(200) NULL, CHECK (ReceivedQty = AcceptedQty + DamagedQty + RejectedQty), CHECK (ReturnedQty <= AcceptedQty + DamagedQty),
  PRIMARY KEY (TenantId, Id), INDEX IX_GrnL (TenantId, GrnId), INDEX IX_GrnL_Po (TenantId, PoLineId), FOREIGN KEY (TenantId, GrnId) REFERENCES dbo.Grns, FOREIGN KEY (TenantId, PoLineId) REFERENCES dbo.PurchaseOrderLines, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
CREATE TABLE dbo.SupplierInvoices (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, SupplierInvoiceNo NVARCHAR(60) NOT NULL, SupplierId BIGINT NOT NULL, PurchaseOrderId BIGINT NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NOT NULL, InvoiceDate DATE NOT NULL, DueDate DATE NOT NULL,
  Status NVARCHAR(12) NOT NULL DEFAULT 'HELD' CHECK (Status IN ('HELD','POSTED','REJECTED')), Subtotal DECIMAL(19,4) NOT NULL, Tax DECIMAL(19,4) NOT NULL, Total DECIMAL(19,4) NOT NULL, CurrencyCode NCHAR(3) NOT NULL, MatchJson NVARCHAR(MAX) NOT NULL DEFAULT '[]', FileId BIGINT NULL, CreatedBy BIGINT NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), ApprovedBy BIGINT NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_SInv (TenantId, SupplierId, InvoiceDate), INDEX IX_SInv_Due (TenantId, LegalEntityId, DueDate), FOREIGN KEY (TenantId, SupplierId) REFERENCES dbo.Suppliers, FOREIGN KEY (TenantId, PurchaseOrderId) REFERENCES dbo.PurchaseOrders, FOREIGN KEY (TenantId, FileId) REFERENCES dbo.Files
);
CREATE UNIQUE INDEX UX_SInv_No ON dbo.SupplierInvoices (TenantId, SupplierId, SupplierInvoiceNo) WHERE Status <> 'REJECTED';
CREATE TABLE dbo.SupplierInvoiceLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, SupplierInvoiceId BIGINT NOT NULL, GrnLineId BIGINT NOT NULL, Quantity DECIMAL(19,4) NOT NULL CHECK (Quantity > 0), UnitCost DECIMAL(19,4) NOT NULL, Subtotal DECIMAL(19,4) NOT NULL, Tax DECIMAL(19,4) NOT NULL,
  PRIMARY KEY (TenantId, Id), INDEX IX_SInvL (TenantId, SupplierInvoiceId), INDEX IX_SInvL_Grn (TenantId, GrnLineId), FOREIGN KEY (TenantId, SupplierInvoiceId) REFERENCES dbo.SupplierInvoices, FOREIGN KEY (TenantId, GrnLineId) REFERENCES dbo.GrnLines
);
CREATE TABLE dbo.PurchaseReturns (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, DebitNoteNo NVARCHAR(40) NULL, GrnId BIGINT NOT NULL, SupplierId BIGINT NOT NULL, LegalEntityId BIGINT NOT NULL, StoreId BIGINT NOT NULL, WarehouseId BIGINT NOT NULL, Reason NVARCHAR(300) NOT NULL, SupplierRef NVARCHAR(80) NULL, BusinessDate DATE NOT NULL,
  GoodsValue DECIMAL(19,4) NOT NULL DEFAULT 0, DebitTotal DECIMAL(19,4) NOT NULL DEFAULT 0, DebitTax DECIMAL(19,4) NOT NULL DEFAULT 0, CurrencyCode NCHAR(3) NOT NULL, CreatedBy BIGINT NULL, CreatedByName NVARCHAR(120) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_PRet (TenantId, SupplierId), FOREIGN KEY (TenantId, GrnId) REFERENCES dbo.Grns, FOREIGN KEY (TenantId, SupplierId) REFERENCES dbo.Suppliers
);
CREATE TABLE dbo.PurchaseReturnLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, PurchaseReturnId BIGINT NOT NULL, GrnLineId BIGINT NOT NULL, VariantId BIGINT NOT NULL, Quantity DECIMAL(19,4) NOT NULL CHECK (Quantity > 0), Bucket NVARCHAR(10) NOT NULL CHECK (Bucket IN ('ONHAND','DAMAGED')), DebitedQty DECIMAL(19,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (TenantId, Id), INDEX IX_PRetL (TenantId, PurchaseReturnId), FOREIGN KEY (TenantId, PurchaseReturnId) REFERENCES dbo.PurchaseReturns, FOREIGN KEY (TenantId, GrnLineId) REFERENCES dbo.GrnLines, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
CREATE TABLE dbo.StockTransfers (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, FromWarehouseId BIGINT NOT NULL, ToWarehouseId BIGINT NOT NULL, Status NVARCHAR(12) NOT NULL DEFAULT 'REQUESTED' CHECK (Status IN ('REQUESTED','APPROVED','DISPATCHED','RECEIVED','REJECTED','CANCELLED')), Note NVARCHAR(500) NULL, HasDiscrepancy BIT NOT NULL DEFAULT 0,
  CreatedBy BIGINT NULL, CreatedByName NVARCHAR(120) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), DispatchedAt DATETIME2 NULL, ReceivedAt DATETIME2 NULL, RowVer ROWVERSION, CHECK (FromWarehouseId <> ToWarehouseId),
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), INDEX IX_Transfers (TenantId, Status), FOREIGN KEY (TenantId, FromWarehouseId) REFERENCES dbo.Warehouses, FOREIGN KEY (TenantId, ToWarehouseId) REFERENCES dbo.Warehouses
);
CREATE TABLE dbo.StockTransferLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, TransferId BIGINT NOT NULL, VariantId BIGINT NOT NULL, RequestedQty DECIMAL(19,4) NOT NULL CHECK (RequestedQty > 0), DispatchedQty DECIMAL(19,4) NOT NULL DEFAULT 0, ReceivedQty DECIMAL(19,4) NOT NULL DEFAULT 0, DamagedQty DECIMAL(19,4) NOT NULL DEFAULT 0, UnitCost DECIMAL(19,4) NOT NULL DEFAULT 0, Note NVARCHAR(200) NULL,
  CHECK (ReceivedQty + DamagedQty <= DispatchedQty), PRIMARY KEY (TenantId, Id), INDEX IX_TrL (TenantId, TransferId), FOREIGN KEY (TenantId, TransferId) REFERENCES dbo.StockTransfers, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
CREATE TABLE dbo.StockCounts (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, Number NVARCHAR(20) NOT NULL, WarehouseId BIGINT NOT NULL, CategoryId BIGINT NULL, Blind BIT NOT NULL DEFAULT 1, Status NVARCHAR(12) NOT NULL DEFAULT 'COUNTING' CHECK (Status IN ('COUNTING','REVIEW','COMPLETED','CANCELLED')), Note NVARCHAR(500) NULL,
  CreatedBy BIGINT NULL, CreatedByName NVARCHAR(120) NULL, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), SubmittedBy BIGINT NULL, CompletedAt DATETIME2 NULL, ApprovedBy BIGINT NULL, VarianceValue DECIMAL(19,4) NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, Number), FOREIGN KEY (TenantId, WarehouseId) REFERENCES dbo.Warehouses, FOREIGN KEY (TenantId, CategoryId) REFERENCES dbo.Categories
);
CREATE UNIQUE INDEX UX_Count_Active ON dbo.StockCounts (TenantId, WarehouseId) WHERE Status IN ('COUNTING','REVIEW');
-- ExpectedQty is the balance at the moment the line was counted, so selling can continue during a count.
CREATE TABLE dbo.StockCountLines (
  TenantId BIGINT NOT NULL, Id BIGINT IDENTITY NOT NULL, CountId BIGINT NOT NULL, VariantId BIGINT NOT NULL, ExpectedQty DECIMAL(19,4) NULL, CountedQty DECIMAL(19,4) NULL, CountedBy BIGINT NULL, CountedAt DATETIME2 NULL,
  PRIMARY KEY (TenantId, Id), UNIQUE (TenantId, CountId, VariantId), FOREIGN KEY (TenantId, CountId) REFERENCES dbo.StockCounts, FOREIGN KEY (TenantId, VariantId) REFERENCES dbo.ProductVariants
);
GO
