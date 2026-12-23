/**
 * Many cashiers selling at once. Fails when p95 of a checkout is over 500 ms or any sale is lost.
 *   BASE=http://localhost:4000 OWNER=owner@demo.test PASSWORD=... node load.mjs [cashiers=50] [seconds=60] [pause between scans, ms=1500]
 * It adds tills, people and sales, so run it only against a database you can throw away.
 */
import { randomUUID } from 'node:crypto';
const [cashiers = 50, seconds = 60, pause = 1500] = process.argv.slice(2).map(Number), BASE = (process.env.BASE ?? 'http://localhost:4000') + '/api/v1', PASSWORD = process.env.PASSWORD ?? 'Demo-pass-2026', NEXT = 'Load-test-pass-26', run = Math.random().toString(36).slice(2, 7);
const call = (token, storeId) => async (method, path, body, headers = {}) => {
  const at = performance.now(), r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'retailflow', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(storeId ? { 'x-store-id': String(storeId) } : {}), ...headers }, body: body && JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  return { ms: performance.now() - at, ok: r.ok, status: r.status, data: j.data, code: j.error?.code, message: j.message };
};
const must = async (p) => { const r = await p; if (!r.ok) throw new Error(`Setup failed: ${r.status} ${r.message}`); return r.data; };
const signIn = async (email, password) => (await must(call()('POST', '/auth/login', { email, password }))).accessToken;

const token = await signIn(process.env.OWNER ?? 'owner@demo.test', PASSWORD), owner = call(token), stores = await must(owner('GET', '/stores')), roles = await must(owner('GET', '/roles')), cashierRole = roles.find((r) => r.name === 'Cashier') ?? roles[0];
const items = new Map(); for (const s of stores) {
  const found = await must(call(token, s.id)('GET', '/pos/products')); items.set(s.id, (found.items ?? found).filter((i) => i.price).map((i) => i.variantId ?? i.id));
}
const people = []; for (let n = 0; n < Math.min(12, cashiers); n++) {
  const email = `load-${run}-${n}@example.test`, first = 'First-pass-2026';
  await must(owner('POST', '/employees', { name: `Load ${n}`, storeId: stores[n % stores.length].id, login: { email, roles: stores.map((s) => ({ roleId: cashierRole.id, storeId: s.id })) } })).then(async (e) => { people.push({ email, first: e.password ?? e.temporaryPassword ?? first }); });
}
for (const p of people) { const t = await signIn(p.email, p.first); await must(call(t)('POST', '/auth/change-password', { current: p.first, password: NEXT })); p.token = await signIn(p.email, NEXT); }
const tills = []; for (let n = 0; n < cashiers; n++) {
  const s = stores[n % stores.length], who = people[n % people.length], code = (36 ** 2 + ((Date.now() / 1000 | 0) + n) % (35 * 36 ** 2)).toString(36).toUpperCase().slice(-3), till = await must(owner('POST', '/terminals', { storeId: s.id, code, name: `Load ${n}` })), at = call(who.token, s.id);
  await must(at('POST', '/shifts', { terminalId: till.id, openingCash: '0' })); tills.push({ at, id: till.id, items: items.get(s.id) });
}
console.log(`${tills.length} tills in ${stores.length} stores, ${people.length} people, for ${seconds} s`);

const times = { quote: [], checkout: [] }, failed = new Map(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = Date.now() + seconds * 1000; let sales = 0;
const fail = (what, r) => failed.set(`${what} ${r.status} ${r.code ?? ''}`, (failed.get(`${what} ${r.status} ${r.code ?? ''}`) ?? 0) + 1);
await Promise.all(tills.map(async (t) => {
  await wait(Math.random() * pause * 2);
  while (Date.now() < until) {
    const lines = []; let total = '0', good = true;
    for (let n = 1 + (Math.random() * 3 | 0); n; n--) { lines.push({ variantId: t.items[Math.random() * t.items.length | 0], quantity: '1' }); const merged = [...new Map(lines.map((l) => [l.variantId, l])).values()], q = await t.at('POST', '/sales/quote', { items: merged }); times.quote.push(q.ms); if (!q.ok) { fail('quote', q); good = false; break; } total = q.data.total ?? q.data.totals?.total; await wait(pause * (0.5 + Math.random())); }
    if (!good) { await wait(500); continue; }
    const r = await t.at('POST', '/sales/checkout', { terminalId: t.id, clientRef: randomUUID(), items: [...new Map(lines.map((l) => [l.variantId, l])).values()], buyer: { name: 'Load test', address: 'Nowhere 1' }, payments: [{ method: 'CARD', amount: total, reference: 'LOAD' }] }, { 'idempotency-key': randomUUID() }); times.checkout.push(r.ms); if (r.ok) sales++; else fail('checkout', r);
  }
}));
const at = (a, p) => Math.round(a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0);
for (const [k, a] of Object.entries(times)) console.log(`${k.padEnd(9)} n=${String(a.length).padEnd(6)} p50=${at(a, 0.5)} ms  p95=${at(a, 0.95)} ms  p99=${at(a, 0.99)} ms  max=${at(a, 1)} ms`);
console.log(`${sales} sales, ${(sales / seconds).toFixed(1)} a second. Failures: ${failed.size ? [...failed].map(([k, n]) => `${k} x${n}`).join(', ') : 'none'}`);
const outOfStock = [...failed].filter(([k]) => /STOCK/.test(k)).length; process.exit(at(times.checkout, 0.95) > 500 || failed.size > outOfStock ? 1 : 0);
