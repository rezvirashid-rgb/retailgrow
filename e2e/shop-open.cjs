/**
 * A new business opens its online shop from the screens alone, sells once, and checks the payment.
 *   BASE=http://localhost:4000 STORE_PORT=3000 SHOTS=./shots node e2e/shop-open.cjs
 * Needs the seeded platform administrator, the API, the worker and the storefront.
 */
const { chromium } = require('playwright'), { mkdirSync, writeFileSync } = require('node:fs'), { tmpdir } = require('node:os'), { join } = require('node:path');
const BASE = process.env.BASE ?? 'http://localhost:4000', PORT = process.env.STORE_PORT ?? '3000', SHOTS = process.env.SHOTS, ADMIN = 'admin@demo.test', PASSWORD = process.env.PASSWORD ?? 'Demo-pass-2026';
const n = String(Date.now()).slice(-7), CODE = `tant-${n}`, OWNER = `owner${n}@tant.test`, OWN = 'Own-pass-2026!', ITEM = 'Jamdani Table Runner', SHOP = `http://${CODE}.localhost:${PORT}`;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
(async () => {
  const b = await chromium.launch(), errors = []; let page, step = 0;
  const fresh = async (viewport = { width: 1440, height: 900 }) => { const c = await b.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: 'reduce' }), p = await c.newPage(); p.setDefaultTimeout(8_000); p.on('pageerror', (e) => errors.push(`${p.url()} ${e.message}`)); return p; };
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(++step).padStart(2, '0')}-${name}.png` }); };
  const task = async (title, doIt) => { try { await doIt(); console.log(`PASS ${title}`); } catch (e) { console.log(`FAIL ${title}: ${e.message.split('\n').slice(0, 4).join(' ')}`); await shot('fail'); await b.close(); process.exit(1); } };
  const signIn = async (email, password) => { await page.goto(`${BASE}/sign-in`); await page.getByLabel('Email').fill(email); await page.locator('[name=password]').fill(password); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); };
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }), label = (name, scope = page) => scope.getByLabel(new RegExp(`^${name.replace(/[()]/g, '\\$&')}(Optional)?$`)), box = () => page.locator('dialog[open]');
  const GROUPS = { 'Categories and brands': 'Catalog', Products: 'Catalog', Adjustments: 'Stock', Orders: 'Sales', 'Online shop': 'Online shop', 'Shown online': 'Online shop', Rooms: 'Online shop', 'Online figures': 'Online shop' };
  const menu = async (name) => { const nav = page.locator('nav').first(), link = nav.getByRole('link', { name, exact: true }); if (!await link.isVisible()) await nav.getByRole('button', { name: GROUPS[name], exact: true }).click(); await link.click(); await page.locator('main h1').first().waitFor(); await page.waitForTimeout(600); };
  const card = (title) => page.locator('main section.card', { has: page.getByRole('heading', { name: title, exact: true }) });
  const toast = (text) => page.getByText(text, { exact: true }).last().waitFor();
  let password;

  page = await fresh();
  await task('The platform owner creates a business', async () => {
    await page.goto(`${BASE}/admin`); await page.getByLabel('Email').fill(ADMIN); await page.locator('[name=password]').fill(PASSWORD); await button('Sign in').click(); await page.getByRole('link', { name: 'Businesses' }).first().click(); await button('New business').click();
    await label('Business name', box()).fill(`Tant Ghor ${n}`); await label('Code', box()).fill(CODE); await label('Plan', box()).selectOption('GROWTH');
    const owner = box().locator('fieldset', { hasText: 'Owner' }).first(); await label('Name', owner).fill('Shirin Akter'); await label('Email', owner).fill(OWNER);
    await label('Country', box()).selectOption('BD'); await label('Store name', box()).fill('Dhanmondi'); await label('Store code', box()).fill('DHN'); await button('Create business', box()).click(); await box().getByText('Business created').waitFor();
    password = (await box().locator('code').first().innerText()).trim();
  });

  page = await fresh();
  await task('The owner signs in and chooses a password', async () => {
    await signIn(OWNER, password); await label('Temporary password').fill(password); await label('New password').fill(OWN); await button('Save and continue').click(); await page.locator('nav').first().waitFor();
  });
  await task('Adds a product with a price', async () => {
    await menu('Categories and brands'); await button('Add category').first().click(); await label('Name', box()).fill('Table linen'); await box().locator('button[type=submit]').click(); await page.getByText('Table linen').first().waitFor();
    await menu('Products'); await page.getByRole('link', { name: /new product|add product/i }).first().click(); await label('Name').fill(ITEM); await page.getByLabel('Category').selectOption({ label: 'Table linen' });
    await page.getByLabel('Barcode of this product').fill(`88${n}`); await page.getByLabel('Price of this product').fill('850'); await button('Save product').click(); await page.waitForURL(/products\/\d+$/);
  });
  await task('Counts the opening stock in', async () => {
    await menu('Adjustments'); await page.getByRole('link', { name: 'Adjust stock' }).first().click(); await label('What happened').selectOption({ label: 'Opening stock' });
    await page.getByPlaceholder(/scan or search/i).first().fill(ITEM); await page.waitForTimeout(900); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
    await page.locator('main li input, main tbody input').nth(0).fill('20'); await page.locator('main li input, main tbody input').nth(1).fill('500'); await label('Reason').fill('Opening count'); await button('Save adjustment').click(); await page.waitForURL(/adjustments(\/\d+)?$/);
  });
  await task('Starts the online shop', async () => {
    await menu('Online shop'); await button('Start your online shop').click(); await label('Web address name', box()).fill(CODE); await button('Start shop', box()).click(); await page.getByText('Before the shop can open').waitFor(); await shot('started');
    if (!(await button('Open shop').isDisabled())) throw new Error('An empty shop could be opened');
  });
  await task('Sets delivery and payment', async () => {
    const areas = card('Delivery areas'); await button('Add area', areas).click(); await label('Area name', areas).fill('Dhaka'); await label('Cities and postal codes', areas).fill('Dhaka, 12'); await label('Price (BDT)', areas).fill('80'); await label('Free above', areas).fill('2000'); await button('Save areas', areas).click(); await toast('Delivery areas saved');
    const sell = card('Delivery, pickup and payment'); await sell.getByLabel('Cash on delivery').check(); await label('bKash', sell).fill('Send money to 01700000000 and give the transaction ID.'); await button('Save', sell).click(); await toast('Saved');
  });
  await task('Gives the shop its words and colour', async () => {
    const look = card('Look'); await label('Main colour', look).fill('#2f4b7c').catch(async () => look.locator('input[type=color]').first().fill('#2f4b7c')); await button('Save colours', look).click(); await page.waitForTimeout(900);
    const words = card('Words and contact'); await label('Notice at the top of the shop', words).fill('Delivery across Dhaka in two days'); await button('Save', words).click(); await page.waitForTimeout(900); await shot('setup');
  });
  await task('Shows the product online with a photo and words', async () => {
    // A photo drawn here, so the test needs no file of its own.
    const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 800; const g = c.getContext('2d'); g.fillStyle = '#efe6d8'; g.fillRect(0, 0, 800, 800); g.fillStyle = '#2f4b7c'; g.fillRect(120, 270, 560, 260); g.strokeStyle = '#d9ab45'; g.lineWidth = 8; for (let x = 160; x < 660; x += 70) { g.beginPath(); g.moveTo(x, 290); g.lineTo(x + 30, 400); g.lineTo(x, 510); g.stroke(); } return c.toDataURL('image/png').split(',')[1]; });
    const file = join(tmpdir(), `runner-${n}.png`); writeFileSync(file, Buffer.from(png, 'base64'));
    await menu('Shown online'); await page.getByRole('button', { name: ITEM, exact: true }).click(); await box().locator('input[type=file][accept="image/*"]').setInputFiles(file); await box().getByLabel('What the photo shows').waitFor();
    await box().getByLabel('Show in the online shop').check(); await box().getByLabel('Feature on the front page').check(); await label('About this piece', box()).fill('Handwoven jamdani on a fine cotton ground.'); await shot('product'); await button('Save', box()).click(); await toast('Saved');
  });
  await task('Chooses the room for the category', async () => {
    await menu('Rooms'); const c = card('Table linen'); await label('Room', c).selectOption('HOME'); await label('A few words', c).fill('Laid for guests'); await button('Save', c).click(); await toast('Table linen saved'); await shot('rooms');
  });
  await task('Opens the shop', async () => {
    await menu('Online shop'); await button('Open shop').click(); await button('Close shop').waitFor(); await shot('open');
  });

  const owner = page; let number;
  page = await fresh({ width: 390, height: 844 });
  await task('A customer buys from the new shop and says they paid by bKash', async () => {
    await page.goto(SHOP); await page.getByText('Delivery across Dhaka in two days').waitFor(); await shot('front');
    await page.goto(`${SHOP}/search?q=jamdani`); await page.getByRole('link', { name: new RegExp(ITEM) }).first().click(); await page.getByRole('button', { name: 'Add to bag' }).click(); await page.waitForTimeout(900);
    await page.goto(`${SHOP}/checkout`); await page.getByLabel('Name', { exact: true }).fill('Rafiq Islam'); await page.getByLabel('Phone').fill(`0171${n.slice(-7)}`); await page.getByLabel('House, road and area').fill('House 7, Road 4'); await page.getByLabel('City').fill('Dhaka'); await page.getByText(/arrives in/).waitFor();
    await page.getByRole('radio', { name: /bKash/ }).check(); await page.getByRole('textbox', { name: 'Transaction ID' }).fill(`BK${n}`); await page.getByRole('button', { name: 'Place order' }).click(); await page.waitForURL(/\/order\//);
    await page.getByRole('heading', { name: 'Thank you, we have your order' }).waitFor(); number = (await page.locator('main').innerText()).match(/Order ([^,\n]+),/)[1]; await shot('ordered');
  });

  page = owner;
  await task('The owner finds the order and confirms the money arrived', async () => {
    await menu('Orders'); await page.getByText(number).first().click(); await page.getByText('Check a bKash payment').waitFor(); await shot('claim'); await button('Money arrived').click(); await toast('Payment recorded'); await page.getByText('Check a bKash payment').waitFor({ state: 'detached' });
  });
  await task('The online figures show the sale', async () => {
    await page.waitForTimeout(11_000); await menu('Online figures'); await page.getByText('Sales online').waitFor(); await page.getByText(ITEM).waitFor(); await shot('figures');
  });
  await task('No screen errors', async () => { if (errors.length) throw new Error(errors.slice(0, 3).join(' | ')); });
  await b.close();
})();
