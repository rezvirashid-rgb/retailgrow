export interface Picture { url: string; alt: string; option: string | null }
export interface Card { id: number; slug: string; title: string; brand: string | null; price: number; priceTo: number; images: Picture[]; inStock: boolean; rating: { n: number; average: number } | null; badge: string | null; category: { slug: string; name: string; scene: string } | null; choices: { name: string; n: number }[]; has3d: boolean; variantId: number | null }
export interface Category { id: number; parentId: number | null; name: string; slug: string; scene: string; intro: string | null; count: number; covers: Picture[] }
export interface Zone { name: string; areas: string[]; price: number; freeAbove: number | null; daysMin: number; daysMax: number }
export interface Store { id: number; name: string; address: string | null; phone: string | null; hours: unknown }
export interface Info {
  open: boolean; name: string; tagline: string | null; logo: string | null; url: string; country: string; currency: { code: string; symbol: string; decimals: number }; phonePrefix: string; taxName: string; pricesIncludeTax: boolean;
  theme: { primary: string; accent: string }; announcement: string | null; contact: Record<string, string | null>; policies: Record<string, boolean>; countries: { country: string; currency: string; url: string; here: boolean }[]; categories: Category[]; stores: Store[];
  delivery: { from: number; freeAbove: number | null; zones: Zone[] } | null; pickup: boolean; payment: { cod: boolean; atStore: boolean; online: { id: number; name: string }[]; manual: { code: string; label: string; instructions: string }[] };
  offers: { name: string; minBasket: number | null }[]; loyalty: { name: string; spendPerPoint: number; pointValue: number } | null; featured: Card[]; newest: Card[];
}
export type Stock = { state: 'IN' | 'OUT' } | { state: 'LOW'; left: number };
export interface Variant { id: number; sku: string; name: string; options: string[]; price: number; stock: Stock; stores: ({ id: number; name: string } & Stock)[] }
export interface Product extends Card { story: string | null; model: string | null; options: { name: string; values: string[] }[]; returnableDays: number | null; trail: { name: string; slug: string }[]; variants: Variant[]; reviews: { name: string; rating: number; body: string | null; reply: string | null; createdAt: string }[]; related: Card[] }
export interface Listing { items: Card[]; total: number; page: number; pages: number; closest: boolean; category: (Category & { parent: Category | null; children: Category[] }) | null; facets: { categories?: { id: number; slug: string; name: string; n: number }[]; brands?: { value: string; n: number }[]; options?: { name: string; values: { value: string; n: number }[] }[]; price?: { min: number; max: number } | null } }
export interface Quote {
  lines: { variantId: number; slug: string; title: string; options: string[]; picture: Picture | null; asked: number; quantity: number; stock: Stock; unitPrice: number; discount: number; total: number }[]; gone: number[]; count: number; subtotal: number; discount: number; offers: { code: string | null; name: string; amount: number }[]; refused: { code: string; reason: string }[];
  delivery: { zone: string; price: number; daysMin: number; daysMax: number; cod: boolean; freeIn: number | null } | null; noDelivery: boolean; tax: number; taxes: { label: string; rate: number; amount: number }[]; total: number; points: { balance: number; usable: number; least: number; value: number; worth: number } | null;
}
export interface Order {
  token: string; number: string; status: string; fulfilment: 'DELIVERY' | 'PICKUP'; placedAt: string; promisedAt: string | null; currency: Info['currency']; name: string; phone: string; address: string | null; store: { name: string; address: string | null; phone: string | null } | null; giftNote: string | null;
  lines: { title: string; options: string[]; slug: string | null; productId: number; quantity: number; total: number }[]; charges: { title: string; total: number }[]; subtotal: number; discount: number; tax: number; total: number; paid: number; due: number; pricesIncludeTax: boolean; taxName: string;
  payments: { label: string; amount: number }[]; claim: { label: string; reference: string } | null; payOnDelivery: boolean; checking: boolean; courier: string | null; trackingNo: string | null; invoice: string | null; steps: { status: string; at: string }[]; canCancel: boolean; canPay: boolean; online: { id: number; name: string }[];
}
