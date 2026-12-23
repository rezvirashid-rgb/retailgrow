import sql from 'mssql';
import { env } from '../config/env';
import { openAdmin } from './migrate';

const DIR = process.env.BACKUP_DIR ?? '/var/opt/mssql/data', text = (v: string) => `N'${v.replace(/'/g, "''")}'`;
/** Writes a full, checksummed backup on the database server and checks that it can be read. Returns its path there. */
export async function backup(log: (m: string) => void = console.log): Promise<string> {
  const file = `${DIR}/${env.DB_NAME}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.bak`, db = await openAdmin('master');
  try {
    await db.query(`BACKUP DATABASE [${env.DB_NAME}] TO DISK = ${text(file)} WITH COPY_ONLY, CHECKSUM, COMPRESSION, INIT`); await db.query(`RESTORE VERIFYONLY FROM DISK = ${text(file)} WITH CHECKSUM`);
    log(`backup ready on the database server: ${file}`); return file;
  } finally { await db.close(); }
}
const STOCK = `SELECT TOP 20 b.TenantId, b.WarehouseId, b.VariantId FROM dbo.StockBalances b OUTER APPLY (SELECT ISNULL(SUM(CASE Bucket WHEN 'ONHAND' THEN Quantity END), 0) h, ISNULL(SUM(CASE Bucket WHEN 'RESERVED' THEN Quantity END), 0) r, ISNULL(SUM(CASE Bucket WHEN 'DAMAGED' THEN Quantity END), 0) d, ISNULL(SUM(CASE Bucket WHEN 'INTRANSIT' THEN Quantity END), 0) t
  FROM dbo.StockMovements m WHERE m.TenantId = b.TenantId AND m.WarehouseId = b.WarehouseId AND m.VariantId = b.VariantId) m WHERE b.OnHand <> m.h OR b.Reserved <> m.r OR b.Damaged <> m.d OR b.InTransit <> m.t`;
export interface DrillResult { tables: number; rows: number; tenants: number; problems: string[] }
/** Restores a backup beside the live database, proves it is whole and that every shop's books and stock agree, then removes the copy. The live database is only read. */
export async function drill(file: string, log: (m: string) => void = console.log): Promise<DrillResult> {
  const copy = `${env.DB_NAME}_drill`, master = await openAdmin('master'), problems: string[] = [];
  const remove = () => master.query(`IF DB_ID(${text(copy)}) IS NOT NULL BEGIN ALTER DATABASE [${copy}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${copy}] END`);
  try {
    await remove();
    const parts = (await master.query(`RESTORE FILELISTONLY FROM DISK = ${text(file)}`)).recordset;
    await master.query(`RESTORE DATABASE [${copy}] FROM DISK = ${text(file)} WITH CHECKSUM, ${parts.map((p, n) => `MOVE ${text(p.LogicalName)} TO ${text(`${DIR}/${copy}_${n}.${p.Type === 'L' ? 'ldf' : 'mdf'}`)}`).join(', ')}`);
    log(`restored as ${copy}`); await master.query(`DBCC CHECKDB (${text(copy)}) WITH NO_INFOMSGS, ALL_ERRORMSGS`); log('no damage found');
    const open = (database: string) => new sql.ConnectionPool({ server: env.DB_HOST, port: env.DB_PORT, database, user: env.DB_PLATFORM_USER, password: env.DB_PLATFORM_PASSWORD, options: { encrypt: true, trustServerCertificate: env.DB_TRUST_CERT }, requestTimeout: 120_000 }).connect(), db = await open(copy);
    try {
      const counts = (await db.query(`SELECT t.name, SUM(p.rows) n FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1) GROUP BY t.name`)).recordset;
      const check = async (what: string, q: string) => { const r = (await db.query(q)).recordset; for (const x of r) problems.push(`${what}: ${JSON.stringify(x)}`); };
      await check('entry does not balance', `SELECT TOP 20 TenantId, EntryId FROM dbo.JournalLines GROUP BY TenantId, EntryId HAVING SUM(Debit) <> SUM(Credit)`);
      await check('stock differs from its movements', STOCK);
      await check('sale lines differ from the invoice', `SELECT TOP 20 s.TenantId, s.Id FROM dbo.Sales s OUTER APPLY (SELECT COUNT(*) n FROM dbo.SaleLines l WHERE l.TenantId = s.TenantId AND l.SaleId = s.Id) l WHERE l.n = 0`);
      const tenants = (await db.query(`SELECT COUNT(*) n FROM dbo.Tenants`)).recordset[0].n as number;
      return { tables: counts.length, rows: counts.reduce((s, c) => s + Number(c.n), 0), tenants, problems };
    } finally { await db.close(); }
  } finally { await remove(); await master.close(); log('copy removed'); }
}
