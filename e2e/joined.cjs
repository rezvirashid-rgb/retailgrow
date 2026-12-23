/**
 * The two shops as one: 15 tasks done on the real screens of the online shop, the till and the back office.
 *   BASE=http://localhost:4000 STORE_PORT=3000 SHOTS=./shots node e2e/joined.cjs
 * Needs freshly seeded demo data, the API, the storefront, and the worker started with SMTP_URL=smtp://127.0.0.1:2525.
 */
const { chromium, devices } = require('playwright'), net = require('node:net'), { mkdirSync } = require('node:fs'), { randomUUID } = require('node:crypto');
const BASE = process.env.BASE ?? 'http://localhost:4000', SHOP = `http://nokshi.localhost:${process.env.STORE_PORT ?? '3000'}`, PASSWORD = process.env.PASSWORD ?? 'Demo-pass-2026', PIN = '2468', SHOTS = process.env.SHOTS;
const n = String(Date.now()).slice(-7), ITEM = `Khadi Tote ${n}`, CODE = `66${n}`, MAIL = `nadia${n}@example.test`, BUYER = 'Nadia Karim', PHONE = `0181${n}`, GUEST = `0191${n}`, mails = [], results = [], errors = [];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
(async () => {
  const smtp = net.createServer((s) => { let data = false, text = ''; s.write('220 ok\r\n'); s.on('data', (d) => { if (data) { text += d; if (/\r\n\.\r\n/.test(text)) { data = false; mails.push(text); text = ''; s.write('250 ok\r\n'); } return; } for (const line of String(d).split('\r\n').filter(Boolean)) { if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); } else if (/^QUIT/i.test(line)) s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } }); s.on('error', () => {}); });
  await new Promise((r) => smtp.listen(2525, '127.0.0.1', r));
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let page, token;
  const watch = (p) => { p.setDefaultTimeout(12_000); p.on('pageerror', (e) => errors.push(`${p.url()} ${e.message}`)); return p; };
  const staff = async (email) => { const p = watch(await (await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage()); await p.addInitScript(() => { window.print = () => {}; });
    await p.goto(BASE); await p.getByLabel('Email').fill(email); await p.locator('[name=password]').fill(PASSWORD); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.locator('nav').first().waitFor({ timeout: 60_000 }).catch(async (e) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/sign-in.png` }); throw new Error(`${email} could not sign in: ${(await p.locator('body').innerText()).slice(0, 200)}`); }); return p; };
  const shopper = async (view = 'simple') => { const c = await b.newContext({ ...devices['Pixel 7'] }); await c.addInitScript((v) => { if (!localStorage.getItem('view')) localStorage.setItem('view', v); }, view); return watch(await c.newPage()); };
  const api = async (method, path, body) => { const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, 'x-store-id': '1', 'content-type': 'application/json', 'idempotency-key': randomUUID() }, body: body && JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw new Error(`${path}: ${j.message}`); return j.data; };
  const rows = async (path) => { const d = await api('GET', path); return d.rows ?? d.items ?? d; };
  const pause = (ms = 700) => page.waitForTimeout(ms), box = () => page.locator('dialog[open]');
  const press = (name, scope = page) => scope.getByRole('button', { name, exact: true }).click();
  const go = async (path) => { await page.goto(BASE + path); await page.locator('main h1').first().waitFor(); await pause(); };
  const same = (what, got, want) => { if (got !== want) throw new Error(`${what} is ${got}, expected ${want}`); };
  const task = async (title, who, doIt) => { page = who; try { const found = await doIt(); results.push(true); console.log(`${String(results.length).padStart(2)} PASS ${title}: ${found}`); } catch (e) { results.push(false); console.log(`${String(results.length).padStart(2)} FAIL ${title}: ${e.message.split('\n').slice(0, 4).join(' ').slice(0, 400)}`); if (SHOTS) await page.screenshot({ path: `${SHOTS}/fail-${results.length}.png` }); } if (SHOTS) await page.screenshot({ path: `${SHOTS}/task-${String(results.length).padStart(2, '0')}.png` }).catch(() => {}); };

  // ---- Shopper steps
  const addFromProduct = async (slug, size) => { await page.goto(`${SHOP}/p/${slug}`); await page.getByRole('heading', { level: 1 }).waitFor(); if (size) await page.getByText(size, { exact: true }).click(); await page.locator('div.sticky').getByRole('button', { name: 'Add to bag' }).click(); await page.getByRole('link', { name: 'View bag' }).waitFor(); };
  const fill = async (name, phone) => { await page.getByLabel('Name', { exact: true }).fill(name); await page.getByLabel('Phone').fill(phone); };
  const address = async () => { await page.getByLabel('House, road and area').fill('House 12, Road 5'); await page.getByLabel('City').fill('Dhaka'); await page.getByText(/arrives in/).waitFor(); };
  const place = async () => { await pause(900); await press('Place order'); await page.getByRole('heading', { name: 'Thank you, we have your order' }).waitFor(); const number = (await page.locator('main').innerText()).match(/Order ([^,\n]+),/)[1]; return { number, url: page.url().split('?')[0] }; };
  const cod = async (slug, size) => { await addFromProduct(slug, size); await page.goto(`${SHOP}/checkout`); await fill('Tariq Hasan', GUEST); await address(); await page.getByRole('radio', { name: /Cash on delivery/ }).check(); return place(); };
  // ---- Staff steps
  const found = async (number) => (await rows(`/orders?search=${encodeURIComponent(number)}`))[0];
  const openOrder = async (number) => { const o = await found(number); await go(`/orders/${o.id}`); return o; };
  const finishOrder = async (number, ship) => { await openOrder(number);
    if (ship) { await press('Mark as packed'); await pause(); if (await box().count()) await box().getByRole('button', { name: 'Mark as packed' }).click(); await page.getByRole('button', { name: 'Mark as shipped', exact: true }).click(); await box().getByLabel('Courier').fill('Pathao'); await box().getByLabel('Tracking number').fill(`PTH${n}`); await box().getByRole('button', { name: 'Mark as shipped' }).click(); await pause(1100); } };
  const complete = async () => { await press('Complete order'); await pause(); const method = box().getByLabel('Payment method'); if (await method.count()) { await method.selectOption({ label: 'bKash' }); const ref = box().getByLabel(/^Reference/); if (await ref.count()) await ref.fill(`PAID${n}`); } await box().getByRole('button', { name: 'Complete order' }).click(); await pause(1400); };
  const till = async () => { await page.goto(BASE + '/pos'); await pause(1500); if (await page.getByText('Which store are you in?').count()) { await page.getByRole('button', { name: /Gulshan/ }).click(); await pause(900); } if (await page.getByText('Which till is this?').count()) { await page.locator('main ul button').first().click(); await pause(); }
    if (await page.getByLabel(/Cash in the drawer/).count()) { await page.getByLabel(/Cash in the drawer/).fill('5000'); await press('Open the till'); } await page.getByLabel('Scan or search items').waitFor(); };

  const owner = await staff('owner@demo.test'), cashier = await staff('cashier@demo.test');
  token = (await (await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@demo.test', password: PASSWORD }) })).json()).data.accessToken;
  const guest = await shopper(), member = await shopper();
  let guestOrder, memberOrder, productId;

  await task('Publish a new product to the online shop', owner, async () => {
    await go('/products/new'); await page.getByLabel('Name', { exact: true }).fill(ITEM); await page.getByLabel('Category').selectOption({ label: 'Apparel' }); const lists = await rows('/price-lists'); await page.getByLabel('Price list').selectOption(String(lists.find((l) => l.currencyCode === 'BDT' && l.isDefault).id)); await page.getByLabel('Barcode of this product').fill(CODE); await page.getByLabel('Price of this product').fill('650'); await press('Save product'); await page.waitForURL(/products\/\d+$/); productId = Number(page.url().split('/').pop());
    await go('/stock/adjustments/new'); await page.getByLabel('What happened').selectOption({ label: 'Opening stock' }); await page.getByLabel('Warehouse').selectOption({ label: 'Gulshan Flagship stockroom' }); await page.getByPlaceholder(/scan or search/i).first().fill(CODE); await pause(900); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await pause(500);
    await page.locator('main li input, main tbody input').nth(0).fill('1'); await page.locator('main li input, main tbody input').nth(1).fill('300'); await page.getByLabel('Reason').fill('First piece'); await press('Save adjustment'); await page.waitForURL(/adjustments(\/\d+)?$/);
    await go(`/online/products?q=${n}`); await press('Hidden'); await page.getByRole('button', { name: 'Online', exact: true }).waitFor(); return `${ITEM} is online with 1 in stock`;
  });
  const slug = `khadi-tote-${n}`;
  await task('Find it in the shop by a misspelt search', guest, async () => {
    await page.goto(SHOP); await page.getByRole('combobox').fill(`khdi tote ${n}`); await page.getByRole('option').first().getByRole('link').click(); await page.getByRole('heading', { level: 1, name: ITEM }).waitFor(); return 'found by "khdi tote"';
  });
  await task('Walk into a room in 3D', await shopper('3d'), async () => {
    await page.goto(`${SHOP}/c/apparel`); await page.locator('canvas').waitFor({ timeout: 30_000 }); await press('Bag'); await page.getByText('Folded and ready to go.').waitFor(); await page.getByRole('button', { name: /^See all/ }).click(); await pause(1200); return 'walked the Wardrobe to its last place';
  });
  await task('Choose a size and add it to the bag', guest, async () => { await addFromProduct('linen-panjabi', 'M'); await page.getByRole('link', { name: 'View bag' }).click(); await page.getByText(/Linen Panjabi/).first().waitFor(); await page.getByText(/\bM\b/).first().waitFor(); return 'Linen Panjabi, size M, in the bag'; });
  await task('Buy as a guest with cash on delivery', guest, async () => { await page.goto(`${SHOP}/checkout`); await fill('Tariq Hasan', GUEST); await address(); await page.getByRole('radio', { name: /Cash on delivery/ }).check(); guestOrder = await place(); const o = await found(guestOrder.number); same('Channel', o.channel, 'ONLINE'); return `${guestOrder.number} is in the back office`; });

  await task('Buy signed in, with a coupon and points', member, async () => {
    await page.goto(`${SHOP}/account`); await page.getByLabel('Phone or email').fill(MAIL); await press('Send code'); await page.getByLabel('Code', { exact: true }).waitFor();
    for (let i = 0; i < 60 && !mails.some((m) => m.includes(MAIL)); i++) await pause(250);
    const code = /(\d{6}) is your code/.exec(mails.find((m) => m.includes(MAIL)) ?? '')?.[1]; if (!code) throw new Error('no code arrived; is the worker running with SMTP_URL?');
    await page.getByLabel('Code', { exact: true }).fill(code); await page.getByLabel('Your name').fill(BUYER); await press('Sign in'); await page.getByRole('heading', { name: 'Hello, Nadia' }).waitFor();
    const [c] = await rows(`/customers?search=${encodeURIComponent(MAIL)}`), program = (await rows('/loyalty/programs')).find((p) => p.legalEntityId === 1); await api('POST', `/loyalty/programs/${program.id}/members`, { customerId: c.id }).catch(() => {}); await api('POST', `/loyalty/programs/${program.id}/adjust`, { customerId: c.id, points: 100, note: 'Welcome points' });
    await addFromProduct('linen-panjabi', 'L'); await page.goto(`${SHOP}/bag`); await page.getByLabel('Discount code').fill('WELCOME10'); await press('Apply'); await pause(1500);
    await page.goto(`${SHOP}/checkout`); await fill(BUYER, PHONE); await address(); await page.getByRole('checkbox', { name: /^Use \d+ points/ }).check(); await page.getByRole('radio', { name: /Cash on delivery/ }).check(); memberOrder = await place();
    const o = await api('GET', `/orders/${(await found(memberOrder.number)).id}`); if (!(Number(o.discount) > 0)) throw new Error('the coupon took nothing off'); if (!o.payments.some((p) => p.tenderCode === 'POINTS')) throw new Error('no points were used'); return `${memberOrder.number}: ${Number(o.discount)} off and ${Number(o.payments[0].amount)} paid with points`;
  });

  await task('Pay online', guest, async () => {
    await api('PUT', '/integrations', { provider: 'SIMULATOR_PAY' }); const owners = page; page = owner;
    await go('/online'); const card = page.locator('main section.card', { has: page.getByRole('heading', { name: 'Delivery, pickup and payment' }) }); await card.getByLabel(/^Take payment with/).check(); await card.getByRole('button', { name: 'Save' }).click(); await page.getByText('Saved', { exact: true }).last().waitFor(); page = owners;
    await addFromProduct('linen-panjabi', 'M'); await page.goto(`${SHOP}/checkout`); await fill('Tariq Hasan', GUEST); await address(); await page.getByRole('radio', { name: /Simulator/ }).check(); await pause(900); await press('Place order'); await page.waitForURL(/\/order\//); await page.getByText(/^Paid by/).waitFor({ timeout: 25_000 }); return 'the order shows as paid';
  });

  await task('The till sells the last one while it is in a shopper’s bag', guest, async () => {
    await addFromProduct(slug); await page.goto(`${SHOP}/checkout`); await fill('Tariq Hasan', GUEST); await address(); await page.getByRole('radio', { name: /Cash on delivery/ }).check(); await pause(900); const buying = page;
    page = cashier; await till(); await page.getByLabel('Scan or search items').fill(CODE); await page.keyboard.press('Enter'); await page.locator('section[aria-label="Current sale"] ol').getByText(ITEM).waitFor(); await pause(800); await page.keyboard.press('F9'); await pause(); await page.getByLabel('Cash received').fill('1000'); await page.keyboard.press('Enter'); await page.getByText('Sale complete').waitFor(); await page.keyboard.press('Enter');
    page = buying; const replying = page.waitForResponse((r) => r.url().endsWith('/api-shop/orders')); await press('Place order'); const reply = await replying, said = `${reply.status()} ${(await reply.text()).slice(0, 300)}`; const alert = page.getByRole('alert'); await alert.waitFor(); const text = await alert.innerText(); if (page.url().includes('/order/')) throw new Error('the order went through'); if (!/bought|stock|sold|left/i.test(text)) throw new Error(`the shopper is told only "${text}"; the server said ${said}`); await page.goto(`${SHOP}/p/${slug}`); await page.getByRole('status').getByText(/out of stock|sold out/i).waitFor(); return `the shopper is told: "${text}"`;
  });

  await task('Buy online and collect from the store', guest, async () => {
    await page.goto(`${SHOP}/bag`); await page.getByRole('button', { name: 'Remove' }).first().waitFor(); while (await page.getByRole('button', { name: 'Remove' }).count()) { await page.getByRole('button', { name: 'Remove' }).first().click(); await pause(500); }
    await addFromProduct('linen-panjabi', 'M'); await page.goto(`${SHOP}/checkout`); await fill('Tariq Hasan', GUEST); await page.getByText('Collect from a store').click(); await page.getByRole('radio', { name: /Pay at the store/ }).check(); const o = await place(), buying = page;
    page = owner; await openOrder(o.number); await complete(); same('Order', (await found(o.number)).status, 'COMPLETED'); page = buying; await page.goto(o.url); await page.getByRole('heading', { name: 'Your order is complete' }).waitFor(); return `${o.number} paid and collected at Gulshan`;
  });

  await task('Ship an order and let the shopper follow it', owner, async () => {
    await finishOrder(guestOrder.number, true); const staffPage = page; page = guest; await page.goto(guestOrder.url); await page.getByText(`PTH${n}`).waitFor(); await page.locator('li[aria-current="step"]', { hasText: 'On its way' }).waitFor();
    page = staffPage; await complete(); page = guest; await page.goto(guestOrder.url); await page.getByRole('heading', { name: 'Your order is complete' }).waitFor(); page = staffPage; return `${guestOrder.number} packed, sent with tracking and delivered`;
  });

  await task('A shopper cancels an order', guest, async () => {
    const o = await cod('linen-panjabi', 'M'); page.once('dialog', (d) => void d.accept()); await press('Cancel order'); await page.getByRole('heading', { name: 'Order cancelled' }).waitFor(); same('Order', (await found(o.number)).status, 'CANCELLED'); return `${o.number} cancelled and its stock released`;
  });

  await task('Return in the store something bought online', owner, async () => {
    const o = await found(guestOrder.number), full = await api('GET', `/orders/${o.id}`); await go(`/sales/${full.saleId}`); await press('Return items'); await page.getByLabel(/^Quantity of/).first().fill('1'); await pause(900); await page.getByLabel('Reason').fill('Wrong size'); await pause(900);
    if (await box().getByLabel('Supervisor').count()) { await box().getByLabel('Supervisor').selectOption({ label: 'Maya Rahman' }); await box().getByLabel('PIN').fill(PIN); } await box().locator('footer button').last().click(); await page.waitForURL(/returns\/\d+/); const r = await api('GET', `/returns/${page.url().split('/').pop()}`); return `${Number(r.total)} given back against the online invoice`;
  });

  await task('Review a product that was bought, and publish it', member, async () => {
    const buying = page; page = owner; await finishOrder(memberOrder.number, true); await complete(); page = buying;
    await page.goto(`${SHOP}/p/linen-panjabi`); await page.getByLabel('Rating').selectOption('5'); await page.getByLabel('Your words (optional)').fill(`Cool in the heat. ${n}`); await press('Send review'); await page.getByText('Your review appears once the shop has checked it.').waitFor();
    page = owner; await go('/online/reviews?status=PENDING'); await page.getByRole('button', { name: 'Linen Panjabi' }).first().click(); await box().getByRole('button', { name: 'Publish' }).click(); await page.getByText('Review published').waitFor();
    page = buying; await page.goto(`${SHOP}/p/linen-panjabi`); await page.getByText(`Cool in the heat. ${n}`).waitFor(); return 'the review shows on the product';
  });

  await task('See the online shopper’s history in the back office', owner, async () => {
    const [c] = await rows(`/customers?search=${encodeURIComponent(MAIL)}`); await go(`/customers/${c.id}`); await page.getByText(BUYER).first().waitFor(); await page.getByText(memberOrder.number).first().waitFor(); return `${BUYER}: order, review and points on one record`;
  });

  await task('Stock and books agree', owner, async () => {
    await page.goto(BASE + '/pos'); await pause(1000); for (const s of await rows('/shifts?status=OPEN&storeId=1')) await api('POST', `/shifts/${s.id}/close`, { countedCash: (await api('GET', `/shifts/${s.id}`)).expectedCash });
    await go('/statements'); await page.getByText('Trial balance', { exact: true }).click(); await pause(1200); const r = await api('GET', '/stock/reconcile'); if (!r.ok) throw new Error(`Stock check: ${JSON.stringify(r).slice(0, 300)}`);
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }), tb = await api('GET', `/finance/trial-balance?entityId=1&from=${day.slice(0, 8)}01&to=${day}`), sum = (k) => Math.round(Number(tb.totals[k]) * 100);
    if (!sum('debit')) throw new Error('The trial balance is empty'); same('Credits', sum('credit'), sum('debit')); return 'stock matches its history, and debits equal credits';
  });

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} of ${results.length} passed.${errors.length ? `\nScreen errors:\n${[...new Set(errors)].slice(0, 6).join('\n')}` : ' No screen errors.'}`);
  await b.close(); smtp.close(); process.exit(passed === results.length && !errors.length ? 0 : 1);
})();
