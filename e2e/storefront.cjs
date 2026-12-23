/**
 * The online shop, bought from on a phone-sized screen with 3D switched off, in all three countries, then signed in with an emailed code.
 * Then the 3D rooms are walked, drawn in software because a test machine has no graphics chip.
 * Needs: seeded demo data, API, worker with SMTP_URL=smtp://127.0.0.1:2525, and the storefront on :3000.
 *   node e2e/storefront.cjs [screenshot folder]
 */
const { chromium, devices } = require('playwright');
const net = require('node:net');
const OUT = process.argv[2], mails = [];
/** Just enough of a mail server to read the sign-in code. */
const smtp = net.createServer((s) => {
  let data = false, text = ''; s.write('220 test\r\n');
  s.on('data', (d) => { if (data) { text += d; if (/\r\n\.\r\n/.test(text)) { data = false; mails.push(text); text = ''; s.write('250 ok\r\n'); } return; } for (const line of String(d).split('\r\n').filter(Boolean)) { if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); } else if (/^QUIT/i.test(line)) s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } });
});
const site = (slug) => `http://${slug}.localhost:3000`;
const COUNTRIES = [
  { slug: 'nokshi', name: 'Bangladesh', symbol: '৳', phone: '01712340001', city: 'Dhaka', postal: '1212', pay: 'Cash on delivery' },
  { slug: 'nokshi-np', name: 'Nepal', symbol: 'Rs', phone: '9801234001', city: 'Kathmandu', postal: '44600', pay: 'Cash on delivery' },
  { slug: 'nokshi-us', name: 'United States', symbol: '$', phone: '2125550199', city: 'New York', postal: '10012', region: 'NY', pickup: true, pay: 'Pay at the store' },
];
let failed = 0;
const problems = [];
const check = async (name, f) => { try { await f(); console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`); } };
(async () => {
  await new Promise((r) => smtp.listen(2525, '127.0.0.1', r));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), context = await browser.newContext({ ...devices['Pixel 7'] }), page = await context.newPage();
  await context.addInitScript(() => { if (!localStorage.getItem('view')) localStorage.setItem('view', 'simple'); });
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') problems.push(`${page.url()} ${m.text()}`); });
  const fits = async () => { const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (wide > 0) throw new Error(`page is ${wide}px wider than the screen`); };
  const shot = async (n) => { if (OUT) { await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/${n}.png` }); } };
  for (const c of COUNTRIES) {
    await check(`${c.name}: find a product despite a typing mistake, add it, check out and follow the order`, async () => {
      await page.goto(site(c.slug)); await fits();
      await page.getByRole('combobox').fill('panjbi'); await page.getByRole('option').first().getByRole('link').click();
      await page.getByRole('heading', { level: 1, name: 'Linen Panjabi' }).waitFor(); await page.getByText('M', { exact: true }).click(); await fits();
      await page.locator('div.sticky').getByRole('button', { name: 'Add to bag' }).click(); await page.getByRole('link', { name: 'View bag' }).click();
      await page.getByText('Total before delivery').waitFor(); await fits();
      await page.getByRole('link', { name: 'Check out' }).click();
      await page.getByLabel('Name', { exact: true }).fill('Test Shopper'); await page.getByLabel('Phone').fill(c.phone.slice(0, -4) + String(Date.now() % 10000).padStart(4, '0'));
      if (c.pickup) await page.getByText('Collect from a store').click();
      else { await page.getByLabel('House, road and area').fill('House 1, Road 2'); await page.getByLabel('City').fill(c.city); await page.getByLabel('Postal code').fill(c.postal); if (c.region) await page.getByLabel('State').fill(c.region); await page.getByText(/arrives in/).waitFor(); }
      await page.getByRole('radio', { name: new RegExp(c.pay) }).check(); await page.waitForTimeout(900); await fits(); await shot(`${c.slug}-checkout`);
      await page.getByRole('button', { name: 'Place order' }).click();
      await page.getByRole('heading', { name: 'Thank you, we have your order' }).waitFor(); await page.locator('[data-parcel="0"]').waitFor(); await page.getByText(c.symbol).first().waitFor(); await fits(); await shot(`${c.slug}-order`);
    });
  }
  await check('filter a category by size, and the choice stays in the address', async () => {
    await page.goto(`${site('nokshi')}/c/apparel`); await page.getByRole('button', { name: /^Filters/ }).click(); await page.getByRole('link', { name: /^XL/ }).click();
    await page.getByText('1 product', { exact: true }).waitFor(); if (!page.url().includes('o=Size%3AXL')) throw new Error(page.url()); await page.reload(); await page.getByText('1 product', { exact: true }).waitFor();
  });
  await check('sign in with an emailed code, see the account, save a product and sign out', async () => {
    const mail = `shopper-${Date.now()}@example.test`, shop = site('nokshi');
    await page.goto(`${shop}/account`); await page.getByLabel('Phone or email').fill(mail); await page.getByRole('button', { name: 'Send code' }).click(); await page.getByLabel('Code', { exact: true }).waitFor();
    for (let i = 0; i < 60 && !mails.some((m) => m.includes(mail)); i++) await page.waitForTimeout(250);
    const code = /(\d{6}) is your code/.exec(mails.find((m) => m.includes(mail)) ?? '')?.[1]; if (!code) throw new Error('no code arrived; is the worker running with SMTP_URL?');
    await page.getByLabel('Code', { exact: true }).fill(code); await page.getByLabel('Your name').fill('Rina'); await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: 'Hello, Rina' }).waitFor(); if ((await page.evaluate(() => document.cookie)).includes('shopper=')) throw new Error('page scripts can read the session');
    await page.goto(`${shop}/p/clay-table-lamp`); await page.getByRole('button', { name: 'Save for later' }).click(); await page.getByRole('button', { name: 'Saved to your wish list' }).waitFor();
    await page.goto(`${shop}/account`); await page.getByRole('heading', { name: 'Saved for later' }).waitFor(); await fits(); await shot('account');
    await page.getByRole('button', { name: 'Sign out' }).click(); await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  });
  await check('a missing page, a missing shop and the sitemap', async () => {
    const before = problems.length;
    const r = await page.goto(`${site('nokshi')}/p/no-such-thing`); if (r.status() !== 404) throw new Error(`status ${r.status()}`); await page.getByRole('heading', { name: 'We could not find that page' }).waitFor();
    await page.goto(site('nobody')); await page.getByRole('heading', { name: 'There is no shop at this address' }).waitFor();
    problems.length = before;
    const map = await (await page.goto(`${site('nokshi')}/sitemap.xml`)).text(); if (!map.includes('/p/linen-panjabi</loc>')) throw new Error('sitemap lacks products');
  });
  await check('3D: walk into the shop and the Wardrobe by keyboard, switch to the simple view and back; reduced motion starts simple', async () => {
    const solid = await browser.newContext({ ...devices['Pixel 7'] }), p = await solid.newPage(); p.setDefaultTimeout(30_000);
    p.on('pageerror', (e) => problems.push(e.message));
    await p.goto(site('nokshi')); await p.locator('canvas').waitFor(); await p.getByText('Scroll to walk in').waitFor();
    const press = async (l) => { await l.focus(); await p.keyboard.press('Enter'); };
    await press(p.getByRole('navigation', { name: 'Rooms' }).getByRole('link', { name: 'Apparel' })); await p.getByRole('region', { name: 'A walk through Apparel' }).locator('canvas').waitFor();
    await press(p.getByRole('button', { name: 'Bag', exact: true })); await p.getByText('Folded and ready to go.').waitFor();
    await press(p.getByRole('button', { name: /^See all/ })); await p.waitForFunction(() => document.getElementById('products').getBoundingClientRect().top < 50);
    await press(p.getByRole('button', { name: 'Simple view' }).first()); await p.waitForFunction(() => !document.querySelector('canvas'));
    await p.reload(); await p.getByRole('heading', { level: 1, name: 'Apparel' }).waitFor(); if (await p.locator('canvas').count()) throw new Error('the choice of simple view was forgotten');
    await press(p.getByRole('button', { name: 'Show in 3D' })); await p.locator('canvas').waitFor();
    await solid.close();
    const still = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' }), q = await still.newPage(); await q.goto(site('nokshi')); await q.getByRole('heading', { level: 1 }).waitFor(); await q.waitForTimeout(800);
    if (await q.locator('canvas').count()) throw new Error('3D ran for a shopper who asked for less motion'); await still.close();
  });
  await check('3D: a product with a model can be turned, and adding it sends it to the bag', async () => {
    const solid = await browser.newContext({ ...devices['Pixel 7'] }), p = await solid.newPage(); p.setDefaultTimeout(30_000);
    p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(`${p.url()} ${m.text()}`); });
    await p.goto(`${site('nokshi')}/p/clay-table-lamp`); await p.getByRole('button', { name: 'Turn it in 3D' }).click(); await p.getByText('Drag to turn, pinch or scroll to zoom').waitFor();
    await p.getByRole('application').focus(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(500); if (OUT) await p.screenshot({ path: `${OUT}/viewer.png` });
    await p.locator('div.sticky').getByRole('button', { name: 'Add to bag' }).click(); await p.locator('img[data-flying]').waitFor({ state: 'attached' }); await p.locator('img[data-flying]').waitFor({ state: 'detached' });
    await p.getByRole('link', { name: 'Bag, 1 items' }).waitFor(); await solid.close();
  });
  await check('3D: every room can be walked from its first place to its last', async () => {
    const solid = await browser.newContext({ ...devices['Pixel 7'] }), p = await solid.newPage(); p.setDefaultTimeout(30_000);
    p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(`${p.url()} ${m.text()}`); });
    for (const [slug, last, words] of [['home-textiles', 'Evening', 'Lamps on, feet up.'], ['kitchen-dining', 'Dinner', 'Sit down and eat.'], ['decor', 'Lamp', 'And there is light.'], ['gifts-stationery', 'Your note', 'Add a gift message at checkout.']]) {
      await p.goto(`${site('nokshi')}/c/${slug}`); await p.locator('canvas').waitFor(); await p.getByRole('button', { name: last, exact: true }).click(); await p.getByText(words).waitFor();
    }
    await solid.close();
  });
  if (problems.length) { failed++; console.log(`FAIL  no errors in the browser\n      ${[...new Set(problems)].slice(0, 6).join('\n      ')}`); }
  console.log(failed ? `${failed} failed` : 'All passed');
  await browser.close(); smtp.close(); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
