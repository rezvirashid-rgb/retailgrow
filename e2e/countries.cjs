/**
 * The till end to end in Nepal and the United States, a sale without a connection, and a country added from the console.
 *   BASE=http://localhost:4000 SHOTS=./shots node e2e/countries.cjs
 * Needs freshly seeded demo data and the API. Each result is read back from the server.
 */
const { chromium } = require('playwright'), { mkdirSync } = require('node:fs'), { randomUUID } = require('node:crypto');
const BASE = process.env.BASE ?? 'http://localhost:4000', PASSWORD = process.env.PASSWORD ?? 'Demo-pass-2026', PIN = '2468', SHOTS = process.env.SHOTS, n = String(Date.now()).slice(-7), results = [], errors = [];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(); let page, token;
  const context = async () => { const c = await b.newContext({ viewport: { width: 1440, height: 900 } }), p = await c.newPage(); p.setDefaultTimeout(12_000); p.on('pageerror', (e) => errors.push(`${p.url()} ${e.message}`)); await p.addInitScript(() => { window.print = () => {}; }); return [c, p]; };
  const signIn = async (p, path = '/', email = 'owner@demo.test') => { await p.goto(BASE + path); await p.getByLabel('Email').fill(email); await p.locator('[name=password]').fill(PASSWORD); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.locator('nav').first().waitFor({ timeout: 60_000 }); };
  const api = async (path, store) => { const r = await fetch(`${BASE}/api/v1${path}`, { headers: { authorization: `Bearer ${token}`, ...(store ? { 'x-store-id': String(store) } : {}), 'x-request-id': randomUUID() } }), j = await r.json(); if (!r.ok) throw new Error(`${path}: ${j.message}`); return j.data.rows ?? j.data.items ?? j.data; };
  const pause = (ms = 700) => page.waitForTimeout(ms), box = () => page.locator('dialog[open]'), press = (name) => page.getByRole('button', { name, exact: true }).click();
  const go = async (path) => { await page.goto(BASE + path); await page.locator('main h1').first().waitFor(); await pause(); };
  const same = (what, got, want) => { if (typeof want === 'number' ? Math.abs(Number(got) - want) > 0.005 : got !== want) throw new Error(`${what} is ${got}, expected ${want}`); };
  const task = async (title, doIt) => { try { const found = await doIt(); results.push(true); console.log(`${String(results.length).padStart(2)} PASS ${title}: ${found}`); } catch (e) { results.push(false); console.log(`${String(results.length).padStart(2)} FAIL ${title}: ${e.message.split('\n').slice(0, 4).join(' ').slice(0, 400)}`); if (SHOTS) await page.screenshot({ path: `${SHOTS}/fail-${results.length}.png` }); } };
  const openTill = async (float) => { await page.goto(BASE + '/pos'); await pause(1500); if (await page.getByText('Which till is this?').count()) { await page.locator('main ul button').first().click(); await pause(); } if (await page.getByLabel(/Cash in the drawer/).count()) { await page.getByLabel(/Cash in the drawer/).fill(float); await press('Open the till'); } await page.getByLabel('Scan or search items').waitFor(); };
  const ring = async (code, item) => { await page.getByLabel('Scan or search items').fill(code); await page.keyboard.press('Enter'); await page.locator('section[aria-label="Current sale"] ol').getByText(item).waitFor(); await pause(800); };
  const cash = async (amount) => { await page.keyboard.press('F9'); await pause(); await page.getByLabel('Cash received').fill(amount); await page.keyboard.press('Enter'); await page.getByText('Sale complete').waitFor(); await pause(300); await page.keyboard.press('Enter'); await page.getByText('Ready for the next sale').waitFor(); };

  token = (await (await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@demo.test', password: PASSWORD }) })).json()).data.accessToken;
  const stores = await api('/stores'), warehouses = await api('/stock/warehouses'), lists = await api('/price-lists');

  for (const [country, storeName, price, currency] of [['Nepal', 'Durbar Marg', '1130', 'NPR'], ['the United States', 'SoHo Studio', '20', 'USD']]) {
    const store = stores.find((s) => s.name === storeName), warehouse = warehouses.find((w) => w.storeId === store.id), item = `Travel Mug ${currency} ${n}`, code = `${currency === 'NPR' ? '55' : '44'}${n}`, buyer = `Buyer ${currency} ${n}`;
    const [c, p] = await context(); page = p; await c.addInitScript((id) => localStorage.setItem('rf.store', id), String(store.id)); await signIn(p);
    let sale;
    const left = async (want) => same('Stock', (await api(`/stock?search=${code}`, store.id)).find((r) => r.warehouseId === warehouse.id)?.onHand ?? 0, want);
    await task(`In ${country}: add a customer, a product and its stock`, async () => {
      await go('/customers/new'); await page.getByLabel('Name', { exact: true }).fill(buyer); await page.getByLabel('Phone').first().fill(currency === 'NPR' ? `98${n}0` : `212${n}`); await page.getByRole('button', { name: /Save|Add customer/ }).last().click(); await page.waitForURL(/customers\/\d+$/);
      await go('/products/new'); await page.getByLabel('Name', { exact: true }).fill(item); await page.getByLabel('Category').selectOption({ label: 'Kitchen & dining' }); await page.getByLabel('Price list').selectOption(String(lists.find((l) => l.currencyCode === currency && l.isDefault).id)); await page.getByLabel('Barcode of this product').fill(code); await page.getByLabel('Price of this product').fill(price); await press('Save product'); await page.waitForURL(/products\/\d+$/);
      await go('/stock/adjustments/new'); await page.getByLabel('What happened').selectOption({ label: 'Opening stock' }); await page.getByLabel('Warehouse').selectOption(String(warehouse.id)); await page.getByPlaceholder(/scan or search/i).first().fill(code); await pause(900); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await pause(500);
      await page.locator('main li input, main tbody input').nth(0).fill('5'); await page.locator('main li input, main tbody input').nth(1).fill(currency === 'NPR' ? '600' : '8'); await page.getByLabel('Reason').fill('Received'); await press('Save adjustment'); await page.waitForURL(/adjustments(\/\d+)?$/); await left(5); return `${item}, 5 in ${storeName}`;
    });
    await task(`In ${country}: sell two at the till for cash`, async () => {
      await openTill('100'); await ring(code, item); await ring(code, item); await page.keyboard.press('F4'); await page.getByLabel('Phone, name or code').fill(buyer); await pause(900); await page.locator('dialog li button', { hasText: buyer }).click(); await pause(); await cash(currency === 'NPR' ? '3000' : '100');
      [sale] = await api(`/sales?search=${encodeURIComponent(buyer)}`, store.id); sale = await api(`/sales/${sale.id}`, store.id); same('Currency', sale.currencyCode, currency); await left(3);
      if (currency === 'NPR') same('Total with tax inside', sale.total, 2260); else if (!(Number(sale.total) > 40 && Number(sale.tax) > 0)) throw new Error(`Sales tax was not added on top: ${sale.total}`);
      return `${sale.invoiceNumber ?? sale.number} for ${currency} ${Number(sale.total)}, tax ${Number(sale.tax)}`;
    });
    await task(`In ${country}: take one back`, async () => {
      await go(`/sales/${sale.id}`); await press('Return items'); await page.getByLabel(/^Quantity of/).first().fill('1'); await pause(900); await page.getByLabel('Reason').fill('Chipped'); await pause(900); if (await box().getByLabel('Supervisor').count()) { await box().getByLabel('Supervisor').selectOption({ label: 'Maya Rahman' }); await box().getByLabel('PIN').fill(PIN); } await box().locator('footer button').last().click(); await page.waitForURL(/returns\/\d+/); const r = await api(`/returns/${page.url().split('/').pop()}`, store.id); same('Refund', r.total, Math.round(Number(sale.total) * 50) / 100 /* half, to the cent */); await left(4); return `${currency} ${Number(r.total)} given back, stock 4`;
    });
    await task(`In ${country}: stock and books agree`, async () => {
      const check = await api('/stock/reconcile'); if (!check.ok) throw new Error(`Stock check: ${JSON.stringify(check).slice(0, 300)}`); const day = new Date().toLocaleDateString('en-CA', { timeZone: store.timezone }), tb = (await (await fetch(`${BASE}/api/v1/finance/trial-balance?entityId=${store.legalEntityId}&from=${day.slice(0, 8)}01&to=${day}`, { headers: { authorization: `Bearer ${token}` } })).json()).data;
      if (!Number(tb.totals.debit)) throw new Error('The trial balance is empty'); same('Credits', tb.totals.credit, Number(tb.totals.debit)); return `debits and credits both ${currency} ${Number(tb.totals.debit)}`;
    });
    await c.close();
  }

  await task('Sell without a connection, then send the sale', async () => {
    const store = stores.find((s) => s.name === 'Gulshan Flagship'), [c, p] = await context(); page = p; await c.addInitScript((id) => localStorage.setItem('rf.store', id), String(store.id)); await signIn(p);
    const count = async () => (await (await fetch(`${BASE}/api/v1/sales?limit=1`, { headers: { authorization: `Bearer ${token}`, 'x-store-id': String(store.id) } })).json()).meta.total, before = await count();
    await openTill('1000'); await page.waitForFunction(async () => (await indexedDB.databases()).length > 0); await pause(3000);
    await c.setOffline(true); await page.getByText('Selling offline').first().waitFor(); const [product] = (await api('/pos/products', store.id)).filter((x) => x.barcode && Number(x.available) > 2);
    await page.getByLabel('Scan or search items').fill(product.barcode); await page.keyboard.press('Enter'); await pause(1200); await page.keyboard.press('F9'); await pause(); await page.getByLabel('Cash received').fill('100000'); await page.keyboard.press('Enter'); await page.getByText('Sale complete').waitFor(); await page.keyboard.press('Enter'); same('Sales on the server while offline', await count(), before);
    await c.setOffline(false); await page.getByText('1 offline sale sent').waitFor({ timeout: 40_000 }); same('Sales on the server', await count(), before + 1); await c.close(); return 'kept on the till, then posted once';
  });

  await task('Add a country from the platform console', async () => {
    const [c, p] = await context(); page = p; await signIn(p, '/admin', 'admin@demo.test'); await p.getByRole('link', { name: 'Countries' }).first().click(); await p.getByRole('link', { name: 'Add a country' }).click(); await p.getByRole('link', { name: 'Copy of Bangladesh' }).click(); await p.waitForURL(/from=BD/); await p.waitForTimeout(800); await page.getByLabel('Country', { exact: true }).fill('Sri Lanka'); await page.getByLabel('Country code').fill('LK'); await page.getByLabel('Calling code').fill('+94'); await page.getByLabel('Currency code').fill('LKR'); await page.getByLabel('Symbol').fill('Rs'); await page.getByLabel('Main unit in words').fill('rupees'); await page.getByLabel('Smaller unit in words').fill('cents'); await page.getByLabel('Time zones').selectOption('Asia/Colombo'); await page.getByRole('button', { name: 'Add country', exact: true }).first().click();
    await page.waitForURL(/admin\/countries$/); await page.getByRole('heading', { name: 'Sri Lanka' }).waitFor(); await c.close(); return 'Sri Lanka (LKR) is in the list';
  });

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} of ${results.length} passed.${errors.length ? `\nScreen errors:\n${[...new Set(errors)].slice(0, 6).join('\n')}` : ' No screen errors.'}`);
  await b.close(); process.exit(passed === results.length && !errors.length ? 0 : 1);
})();
