/** The demo's online shops: drawn product pictures, delivery areas and an open shop for each of the three countries. */
import { glb, MODELS } from './demo-models';
import sharp from 'sharp';

const C = { indigo: '#2f4a7a', rust: '#b0522b', ivory: '#e9dfc8', teal: '#005f60', clay: '#b86a45', sand: '#d8bf94', wood: '#8a5a33', leaf: '#5d7a4a', plum: '#6d3f5b', ink: '#2b3536', brass: '#c09a45', white: '#f7f4ec', rose: '#c9707a' };
const BACK: Record<string, [string, string]> = { wear: ['#eef1f0', '#dfe6e4'], home: ['#f2eee8', '#e6ded2'], table: ['#f0ede9', '#e3d9cf'], gallery: ['#e9ecec', '#d5dcdc'], gift: ['#f3eeee', '#e8dcdc'] };
const motif = (x: number, y: number, r: number, c: string) => [0, 45, 90, 135].map((a) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r / 4}" transform="rotate(${a} ${x} ${y})" fill="${c}" opacity=".85"/>`).join('') + `<circle cx="${x}" cy="${y}" r="${r / 4}" fill="${C.white}"/>`;
const stripes = (x: number, y: number, w: number, n: number, gap: number, c: string) => Array.from({ length: n }, (_, i) => `<rect x="${x}" y="${y + i * gap}" width="${w}" height="${gap / 4}" fill="${c}" opacity=".7"/>`).join('');
const garment = (c: string, long: number, collar: boolean, sleeve: number) => `<path d="M300 250 L${300 - sleeve} ${330} L${200 - sleeve / 3} ${sleeve > 100 ? 610 : 440} L285 ${sleeve > 100 ? 630 : 470} L290 430 L270 ${long} Q400 ${long + 25} 530 ${long} L510 430 L515 ${sleeve > 100 ? 630 : 470} L${600 + sleeve / 3} ${sleeve > 100 ? 610 : 440} L${500 + sleeve} 330 L500 250 Q400 ${collar ? 240 : 320} 300 250Z" fill="${c}"/>${collar ? `<path d="M355 245 Q400 285 445 245" fill="none" stroke="${C.white}" stroke-width="14"/><path d="M400 270 V480" stroke="${C.white}" stroke-width="7"/>${[310, 360, 410, 460].map((y) => `<circle cx="400" cy="${y}" r="8" fill="${C.brass}"/>`).join('')}` : ''}<path d="M400 80 q35 0 35 30 q0 22 -35 35 v35 M400 180 L290 252 M400 180 L510 252" fill="none" stroke="${C.ink}" stroke-width="8" stroke-linecap="round"/>`;
const pot = (d: string, c: string, extra = '') => `<path d="${d}" fill="${c}"/>${extra}`;

/** Shapes are drawn on an 800 × 1000 page; the floor is at y = 780. */
export const SHAPES: Record<string, { back: keyof typeof BACK; colour: string; draw: (c: string) => string }> = {
  'Nakshi Cushion Cover': { back: 'home', colour: C.indigo, draw: (c) => pot('M190 380 Q400 340 610 380 Q650 560 610 740 Q400 790 190 740 Q150 560 190 380Z', c, motif(400, 560, 95, C.brass) + motif(270, 460, 34, C.white) + motif(530, 460, 34, C.white) + motif(270, 665, 34, C.white) + motif(530, 665, 34, C.white)) },
  'Handloom Throw': { back: 'home', colour: C.teal, draw: (c) => `<rect x="180" y="420" width="440" height="340" rx="26" fill="${c}"/>${stripes(180, 450, 440, 6, 52, C.sand)}<path d="${Array.from({ length: 20 }, (_, i) => `M${195 + i * 22} 758 v34`).join(' ')}" stroke="${c}" stroke-width="7"/>` },
  'Block Print Bedsheet': { back: 'home', colour: C.clay, draw: (c) => `<rect x="170" y="450" width="460" height="320" rx="20" fill="${c}"/><rect x="170" y="450" width="460" height="90" rx="20" fill="${C.white}"/>${[0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((k) => motif(235 + k * 110, 600 + r * 60, 20, C.white))).join('')}` },
  'Cotton Table Runner': { back: 'table', colour: C.leaf, draw: (c) => `<rect x="290" y="180" width="220" height="600" rx="10" fill="${c}"/>${stripes(290, 220, 220, 3, 40, C.white)}${stripes(290, 640, 220, 3, 40, C.white)}${motif(400, 480, 60, C.sand)}` },
  'Jute Floor Rug': { back: 'home', colour: C.sand, draw: (c) => `<ellipse cx="400" cy="640" rx="300" ry="150" fill="${c}"/>${[250, 190, 130, 70].map((r, i) => `<ellipse cx="400" cy="640" rx="${r}" ry="${r / 2}" fill="none" stroke="${i % 2 ? C.wood : C.teal}" stroke-width="12" opacity=".7"/>`).join('')}` },
  'Linen Panjabi': { back: 'wear', colour: C.teal, draw: (c) => garment(c, 800, true, 130) },
  'Cotton Kurta': { back: 'wear', colour: C.plum, draw: (c) => garment(c, 720, true, 110) },
  'Pashmina Shawl': { back: 'wear', colour: C.rose, draw: (c) => `<rect x="180" y="240" width="440" height="22" rx="11" fill="${C.wood}"/><path d="M250 250 H470 V660 Q360 690 250 660Z" fill="${c}"/><path d="M400 250 H550 V600 Q475 620 400 600Z" fill="${c}"/><path d="M400 250 H470 V612 L400 600Z" fill="#000" opacity=".12"/>${stripes(250, 560, 150, 2, 34, C.sand)}${stripes(400, 510, 150, 2, 34, C.white)}<path d="${Array.from({ length: 14 }, (_, i) => `M${256 + i * 16} 668 v44`).join(' ')} ${Array.from({ length: 10 }, (_, i) => `M${408 + i * 15} 606 v40`).join(' ')}" stroke="${c}" stroke-width="6" stroke-linecap="round"/>` },
  'Everyday Tee': { back: 'wear', colour: C.ivory, draw: (c) => garment(c, 660, false, 80) },
  'Terracotta Mug': { back: 'table', colour: C.clay, draw: (c) => `<path d="M520 520 q120 0 100 90 q-15 80 -120 70" fill="none" stroke="${c}" stroke-width="34"/><path d="M260 450 H540 L520 750 Q400 790 280 750Z" fill="${c}"/><ellipse cx="400" cy="450" rx="140" ry="32" fill="#8d4a2f"/>${stripes(285, 560, 230, 2, 34, C.sand)}` },
  'Brass Serving Bowl': { back: 'table', colour: C.brass, draw: (c) => `<path d="M170 540 H630 Q600 760 400 760 Q200 760 170 540Z" fill="${c}"/><ellipse cx="400" cy="540" rx="230" ry="52" fill="#9a7a30"/><rect x="320" y="755" width="160" height="30" rx="10" fill="${c}"/>${stripes(230, 620, 340, 1, 40, C.white)}` },
  'Bamboo Tray': { back: 'table', colour: C.sand, draw: (c) => `<path d="M160 600 L240 520 H560 L640 600 V680 H160Z" fill="${c}"/><path d="M200 600 L262 545 H538 L600 600Z" fill="${C.wood}" opacity=".55"/>${stripes(160, 630, 480, 2, 26, C.wood)}` },
  'Stoneware Dinner Set': { back: 'table', colour: C.teal, draw: (c) => `<ellipse cx="400" cy="680" rx="280" ry="90" fill="${c}"/><ellipse cx="400" cy="668" rx="200" ry="58" fill="${C.white}"/><path d="M300 560 H500 Q490 660 400 660 Q310 660 300 560Z" fill="${c}"/><ellipse cx="400" cy="560" rx="100" ry="24" fill="${C.ink}" opacity=".5"/>` },
  'Olive Wood Spoon': { back: 'table', colour: C.wood, draw: (c) => `<g transform="rotate(28 400 500)"><rect x="378" y="380" width="44" height="420" rx="22" fill="${c}"/><ellipse cx="400" cy="290" rx="92" ry="130" fill="${c}"/><ellipse cx="400" cy="290" rx="56" ry="92" fill="#6f4526"/></g>` },
  'Clay Table Lamp': { back: 'gallery', colour: C.clay, draw: (c) => `<path d="M270 260 H530 L610 470 H190Z" fill="${C.ivory}"/><rect x="385" y="470" width="30" height="50" fill="${C.ink}"/><path d="M400 510 C560 540 560 770 400 780 C240 770 240 540 400 510Z" fill="${c}"/>${motif(400, 650, 44, C.sand)}` },
  'Woven Wall Basket': { back: 'gallery', colour: C.sand, draw: (c) => `<circle cx="400" cy="460" r="250" fill="${c}"/>${[210, 165, 120, 75, 35].map((r, i) => `<circle cx="400" cy="460" r="${r}" fill="none" stroke="${[C.wood, C.teal, C.wood, C.rust, C.wood][i]}" stroke-width="16" stroke-dasharray="${i % 2 ? '30 14' : '10 8'}"/>`).join('')}` },
  'Scented Soy Candle': { back: 'gallery', colour: C.ivory, draw: (c) => `<rect x="280" y="480" width="240" height="300" rx="28" fill="${C.teal}"/><rect x="295" y="495" width="210" height="60" rx="14" fill="${c}"/><path d="M400 495 v-40" stroke="${C.ink}" stroke-width="8"/><path d="M400 340 q55 70 0 120 q-55 -50 0 -120Z" fill="${C.brass}"/><rect x="315" y="610" width="170" height="90" rx="8" fill="${C.white}"/>` },
  'Dhaka Skyline Print': { back: 'gallery', colour: C.teal, draw: (c) => `<rect x="180" y="220" width="440" height="540" fill="${C.ink}"/><rect x="202" y="242" width="396" height="496" fill="${C.white}"/><circle cx="490" cy="370" r="55" fill="${C.rust}"/><path d="M225 640 V520 h50 V470 h45 v80 h40 V430 q35 -60 70 0 v110 h45 V500 h55 v60 h45 v80Z" fill="${c}"/><rect x="225" y="660" width="350" height="12" fill="${C.sand}"/>` },
  'Handmade Journal': { back: 'gift', colour: C.rust, draw: (c) => `<rect x="232" y="280" width="350" height="490" rx="18" fill="${C.ivory}"/><rect x="215" y="265" width="345" height="490" rx="18" fill="${c}"/><rect x="255" y="265" width="14" height="490" fill="${C.ink}" opacity=".3"/>${motif(405, 500, 70, C.sand)}` },
  'Leather Card Holder': { back: 'gift', colour: C.wood, draw: (c) => `<rect x="270" y="400" width="250" height="140" rx="14" fill="${C.teal}"/><rect x="240" y="470" width="320" height="260" rx="30" fill="${c}"/><rect x="262" y="492" width="276" height="216" rx="18" fill="none" stroke="${C.sand}" stroke-width="5" stroke-dasharray="14 10"/>` },
  'Gift Hamper': { back: 'gift', colour: C.plum, draw: (c) => `<rect x="200" y="500" width="400" height="280" rx="14" fill="${c}"/><rect x="180" y="440" width="440" height="80" rx="14" fill="${c}"/><rect x="370" y="440" width="60" height="340" fill="${C.brass}"/><path d="M400 440 C270 440 250 320 340 330 C390 336 400 440 400 440 C400 440 410 336 460 330 C550 320 530 440 400 440Z" fill="none" stroke="${C.brass}" stroke-width="30"/>` },
  'Wooden Pen': { back: 'gift', colour: C.wood, draw: (c) => `<g transform="rotate(35 400 500)"><rect x="375" y="210" width="50" height="500" rx="24" fill="${c}"/><path d="M375 700 h50 l-25 90Z" fill="${C.sand}"/><path d="M392 760 h16 l-8 30Z" fill="${C.ink}"/><rect x="375" y="330" width="50" height="34" fill="${C.brass}"/><rect x="425" y="230" width="12" height="140" rx="6" fill="${C.brass}"/></g>` },
};
export const OPTION_COLOURS: Record<string, string> = { Indigo: C.indigo, Rust: C.rust, Ivory: C.ivory };
export async function photo(name: string, colour?: string, close = false): Promise<Buffer> {
  const s = SHAPES[name], [top, floor] = BACK[s.back], art = s.draw(colour ?? s.colour);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000"><defs><radialGradient id="l" cx=".32" cy=".18" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="800" height="1000" fill="${top}"/><rect y="780" width="800" height="220" fill="${floor}"/><rect width="800" height="1000" fill="url(#l)"/>${close ? `<g transform="translate(400 540) scale(1.7) translate(-400 -540)">${art}</g>` : `<ellipse cx="400" cy="786" rx="230" ry="24" fill="#132" opacity=".13"/>${art}`}</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
}
export const STORIES: Record<string, string> = {
  'Linen Panjabi': 'Cut from breathable linen with a short stand collar and wooden-tone buttons. Easy to wear through a warm afternoon and smart enough for the evening.',
  'Nakshi Cushion Cover': 'Running-stitch motifs in the nakshi kantha tradition, on a sturdy cotton cover with a hidden zip. Insert not included.',
  'Clay Table Lamp': 'A hand-thrown clay base under a plain cotton shade, for soft light by a bed or a reading chair.',
  'Terracotta Mug': 'Fired terracotta with a glazed inside, so your tea stays warm and the mug is easy to clean.',
  'Stoneware Dinner Set': 'Plates and bowls in a deep lagoon glaze with a pale centre. Made for everyday meals and for guests.',
};
const ROOMS: Record<string, string> = { 'Home textiles': 'Soft things for the rooms you live in.', Apparel: 'Easy pieces in natural cloth.', 'Kitchen & dining': 'For the table, from the first cup to the last plate.', Decor: 'Light, weave and pictures for your walls and shelves.', 'Gifts & stationery': 'Small things that are good to give.' };
const ZONES: Record<string, any[]> = {
  BD: [{ name: 'Dhaka', areas: ['Dhaka', '12', '13'], price: '80', freeAbove: '3000', daysMin: 1, daysMax: 2, cashOnDelivery: true }, { name: 'Rest of Bangladesh', areas: [], price: '150', freeAbove: '6000', daysMin: 3, daysMax: 5, cashOnDelivery: true }],
  NP: [{ name: 'Kathmandu Valley', areas: ['Kathmandu', 'Lalitpur', 'Bhaktapur'], price: '150', freeAbove: '4000', daysMin: 1, daysMax: 2, cashOnDelivery: true }],
  US: [{ name: 'New York City', areas: ['New York', 'Brooklyn', 'Queens', 'Bronx', '10', '11'], price: '8', freeAbove: '75', daysMin: 2, daysMax: 4, cashOnDelivery: false, jurisdictions: ['NY', 'NY-NYC', 'NY-MCTD'] }],
};
const MANUAL: Record<string, any[]> = { BD: [{ code: 'BKASH', instructions: 'Send the money to our bKash number 01700-000000 (demo).' }, { code: 'NAGAD', instructions: 'Send the money to our Nagad number 01700-000000 (demo).' }] };

export interface DemoSite { cc: string; entityId: number; storeId: number; name: string }
export async function seedOnlineShops(base: string, token: string, sites: DemoSite[], log: (s: string) => void) {
  const auth = { authorization: `Bearer ${token}` };
  const send = async (method: string, path: string, body?: unknown) => { const form = body instanceof FormData, r = await fetch(base + path, { method, headers: form ? auth : { ...auth, 'content-type': 'application/json' }, body: form ? body : body === undefined ? undefined : JSON.stringify(body) }), j: any = await r.json(); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j.message ?? ''} ${JSON.stringify(j.error ?? '')}`); return j.data; };
  const upload = async (data: Buffer, type = 'image/webp', name = 'demo.webp') => { const f = new FormData(); f.set('file', new Blob([new Uint8Array(data)], { type }), name); return (await send('POST', '/online/files', f)).id as number; };
  for (const c of await send('GET', '/online/categories')) if (ROOMS[c.name]) await send('PATCH', `/online/categories/${c.id}`, { intro: ROOMS[c.name] });
  const rows: { id: number; title: string }[] = await send('GET', '/online/products?limit=100');
  for (const [n, row] of rows.filter((r) => SHAPES[r.title]).entries()) {
    const p = await send('GET', `/online/products/${row.id}`), colours: string[] = p.options.find((o: any) => o.name === 'Style' && o.values.every((v: string) => OPTION_COLOURS[v]))?.values ?? [], media: { fileId: number; alt: string; optionValue?: string }[] = [];
    if (colours.length) for (const v of colours) media.push({ fileId: await upload(await photo(row.title, OPTION_COLOURS[v])), alt: `${row.title} in ${v.toLowerCase()}`, optionValue: v });
    else media.push({ fileId: await upload(await photo(row.title)), alt: row.title });
    media.push({ fileId: await upload(await photo(row.title, undefined, true)), alt: `${row.title}, close up` });
    const shape = MODELS[row.title], modelFileId = shape && (await upload(glb(shape()), 'model/gltf-binary', 'demo.glb'));
    await send('PATCH', `/online/products/${row.id}`, { modelFileId, media, story: STORIES[row.title] ?? null, featured: n % 3 === 0, online: true });
  }
  log(`${rows.length} products shown online`);
  for (const s of sites) {
    const slug = s.cc === 'BD' ? 'nokshi' : `nokshi-${s.cc.toLowerCase()}`, { id } = await send('POST', '/online/shops', { legalEntityId: s.entityId, storeId: s.storeId, slug, name: 'Nokshi Living' });
    await send('PUT', `/online/shops/${id}/zones`, { zones: ZONES[s.cc] });
    const d = await send('GET', `/online/shops/${id}`);
    await send('PATCH', `/online/shops/${id}`, { tagline: 'Made by hand, made for home', pickupStores: [s.storeId], status: 'OPEN',
      settings: { ...d.settings, cod: s.cc !== 'US', payAtStore: true, pickup: true, delivery: true, manual: MANUAL[s.cc] ?? [], announcement: 'This is a demonstration shop. No real orders are delivered.',
        policies: { ...d.settings.policies, about: `Nokshi Living sells home goods and clothing made by craft groups. Visit us at ${s.name}.`, returns: 'Return unused goods with the invoice within 7 days, online or in any of our stores.', privacy: 'We use your details only to handle your orders and, if you agree, to send offers.', terms: 'Prices and stock can change until your order is placed.' } } });
    log(`Online shop: http://${slug}.localhost:3000`);
  }
}
