import cfg from '../vitest.config';
export default async function () {
  Object.assign(process.env, (cfg as any).test.env);
  const { migrate, openAdmin } = await import('../src/database/migrate');
  const m = await openAdmin('master');
  await m.query(`IF DB_ID('rf_test') IS NOT NULL BEGIN ALTER DATABASE rf_test SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE rf_test END`);
  await m.close();
  await migrate(() => {});
}
