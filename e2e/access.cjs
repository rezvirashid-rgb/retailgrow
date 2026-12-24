/**
 * Automated accessibility scan (axe, WCAG 2.1 A and AA) of every shop page and every back-office screen a business uses.
 *   BASE=http://localhost:4000 STORE_PORT=3000 node e2e/access.cjs
 * Needs seeded demo data, the API and the storefront. It reads only.
 */
const { chromium, devices } = require('playwright'), AXE = require.resolve('axe-core/axe.min.js');
const BASE = process.env.BASE ?? 'http://localhost:4000', port = process.env.STORE_PORT ?? '3000', PASSWORD = process.env.PASSWORD ?? 'Demo-pass-2026';
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); let bad = 0, seen = 0;
  const scan = async (p, name) => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(700); if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ path: AXE });
    const found = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations.map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${(n.any[0]?.message ?? '').slice(0, 130)}`), n: v.nodes.length })));
    seen++; bad += found.length; console.log(`${found.length ? 'FAIL' : 'PASS'}  ${name}`); for (const v of found) console.log(`      ${v.id} (${v.n}): ${v.help}\n        ${v.nodes.join('\n        ')}`); };
  for (const [what, options] of [['phone', devices['Pixel 7']], ['desktop', { viewport: { width: 1440, height: 900 } }]]) {
    const c = await b.newContext(options); await c.addInitScript(() => localStorage.setItem('view', 'simple')); const p = await c.newPage(), shop = `http://nokshi.localhost:${port}`;
    for (const path of ['/', '/shop', '/c/apparel', '/p/linen-panjabi', '/bag', '/checkout', '/account', '/help/delivery', '/nothing-here']) {
      if (path === '/bag') { await p.goto(`${shop}/p/linen-panjabi`); await p.getByRole('button', { name: 'Add to bag' }).filter({ visible: true }).first().click(); await p.getByRole('link', { name: 'View bag' }).waitFor(); }
      await p.goto(shop + path); await scan(p, `${what} shop ${path}`);
    }
    await p.getByRole('link', { name: 'Go to the shop' }).waitFor().catch(() => {});
    await c.close();
  }
  for (const country of ['nokshi-np', 'nokshi-us']) { const c = await b.newContext(devices['Pixel 7']); await c.addInitScript(() => localStorage.setItem('view', 'simple')); const p = await c.newPage(); await p.goto(`http://${country}.localhost:${port}/`); await scan(p, `phone ${country} /`); await c.close(); }
  { const c = await b.newContext(devices['Pixel 7']); await c.addInitScript(() => localStorage.setItem('view', '3d')); const p = await c.newPage(); for (const path of ['/', '/c/apparel']) { await p.goto(`http://nokshi.localhost:${port}${path}`); await p.locator('canvas').waitFor({ timeout: 30_000 }); await scan(p, `phone 3D ${path}`); } await c.close(); }
  const c = await b.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true }), p = await c.newPage(); await p.goto(BASE); await scan(p, 'back office sign-in');
  await p.getByLabel('Email').fill('owner@demo.test'); await p.locator('[name=password]').fill(PASSWORD); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.locator('nav').first().waitFor({ timeout: 60_000 });
  for (const path of ['/', '/pos', '/reports', '/sales', '/orders', '/returns', '/shifts', '/offline-sales', '/customers', '/customers/new', '/customer-groups', '/customer-groups/new', '/follow-ups', '/complaints', '/complaints/new', '/products', '/products/new', '/categories', '/prices', '/coupons', '/labels', '/stock', '/stock/transfers', '/stock/transfers/new', '/stock/counts', '/stock/adjustments', '/stock/adjustments/new', '/stock/check', '/purchase-orders', '/purchase-orders/new', '/goods-receipts', '/supplier-invoices', '/purchase-returns', '/suppliers', '/suppliers/new', '/expenses', '/payments', '/balances', '/tax', '/statements', '/accounts', '/journals', '/journals/new', '/periods', '/marketing/campaigns', '/marketing/campaigns/new', '/marketing/templates', '/marketing/messages', '/loyalty', '/online', '/online/products', '/online/rooms', '/online/reviews', '/online/figures', '/employees', '/employees/new', '/attendance', '/settings', '/settings/stores', '/settings/roles', '/settings/taxes', '/settings/connections', '/developers', '/refunds', '/audit-log', '/account']) { await p.goto(BASE + path); await p.locator('main h1, main [role=region], main input').first().waitFor({ timeout: 30_000 }); await scan(p, `back office ${path}`); }
  console.log(`\n${seen} pages scanned, ${bad} problems.`); await b.close(); process.exit(bad ? 1 : 0);
})();
