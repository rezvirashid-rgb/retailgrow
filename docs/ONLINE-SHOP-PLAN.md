# RetailFlow Online: a 3D storefront joined to the shop

## Context

RetailFlow runs the physical shop today: till, stock, purchasing, accounts and customers. You asked for an online shop joined to it, so any company gets both sides in one package. The storefront should be 3D, animated and modern. Finding a product must stay easy, and each product category should feel like its own journey.

**Result:** each business on RetailFlow can switch on an online shop. It sells the same products, from the same stock, to the same customers, into the same accounts as its tills.

The original approved scope stays in `docs/PLAN.md`. Nothing below is built yet.

## What the customer experiences

**1. The street.** The home page opens outside the shop. The doors open and the camera moves into a hall with one doorway per category. A search bar and plain category links are on screen from the first moment.

**2. A journey for each category.** Scrolling or dragging moves the camera through a room made for that category:

| Room | Journey | Example from the demo shop |
|---|---|---|
| Wardrobe | Fabric in moving air → rail of clothes → mirror → folded into a bag | Panjabi, kurta, shawl |
| Living home | Morning light → sofa and bed being dressed → evening light | Cushions, throws, bedsheets |
| Kitchen table | Empty table → places being laid → a finished dinner | Mugs, bowls, dinner sets |
| Gallery | Dark room → a spotlight finds each piece → the lamp turns on | Lamps, baskets, candles |
| Gift desk | Paper and ribbon → choosing → wrapping, with your message | Journals, hampers, pens |
| Showroom | Neutral turntables | Any other category |

The business picks a room for each category, so an electronics or toy shop works from day one with the Showroom.

**3. The product.** Turn it, zoom, change colour or size, see "3 left at Gulshan", and add to the bag. The item flies into the bag.

**4. Checkout and after.** Checkout is calm, short and has no 3D. Afterwards, a tracking page shows a small animated parcel moving through packed, shipped and delivered.

### Finding things stays easy
- 3D is a layer over a normal shop, never the only way in. Every product is reachable by search, category list and filters.
- Search suggests products as you type, forgives small typing mistakes, and accepts a SKU or barcode.
- Filters: category, price, size, colour, brand, in stock, and "available at my store". They stay in the page address, so links can be shared.
- A "Simple view" switch is always visible. It is chosen automatically for reduced-motion settings, data-saver, or devices without 3D support.

### Where the 3D comes from
Your products have photos at most, not 3D models. So:
- **Rooms, props, light and movement are drawn in code.** No paid assets, and no copying of another site.
- **Products appear as their photo** on stands, frames, hangers and table cards.
- **A real 3D model is optional.** Upload a GLB file for a product and it replaces the photo and can be turned. The demo gets a few simple models that I make (mug, lamp, cushion, bowl).
- I will not turn photos into fake 3D models. They would show the product wrongly.

## How the two shops connect

| Event | What happens in RetailFlow |
|---|---|
| Product or price changed | The online shop shows it within a minute |
| Item sold at the till | Online stock falls at once |
| Online order placed | Stock is reserved, the order appears under Orders, and the store is notified |
| Last item wanted by both | Whoever completes first gets it; the other is told politely |
| Order shipped or collected | Tax invoice, stock and accounts are posted by the existing order code |
| Customer signs in online | Same customer record, points and history as in the shop |
| Item bought online, returned in store | Works from the invoice number, as now |

**Pickup:** the customer picks a store and sees its stock. **Delivery:** ships from the store the business chooses.

## Decisions I made (correct any that are wrong)

| Question | Decision |
|---|---|
| Who gets it | Every business, as a plan feature `online_shop` on Growth and Enterprise |
| Address | `name.yourdomain`, or the company's own domain. The business is found from the address, never from what the browser sends |
| Countries | One online shop per company. A business in three countries has three, with a country switcher. Prices and tax follow each country |
| Accounts | Guest checkout allowed. Sign-in by a code sent to email or phone; no passwords |
| Payment, Bangladesh | Cash on delivery, and bKash/Nagad by reference that staff confirm |
| Payment, Nepal and US | Khalti and eSewa; Stripe; plus cash on delivery if switched on |
| Delivery charge | Zones with a price and a free-above amount, added as a service item so tax is right |
| Look | The Lagoon and Copper style by default; each business sets its logo, colours and room choices |
| Reviews | Only from people who bought the item, and shown after staff approve them |

**Bangladesh online payment is the weak spot.** I still cannot open the bKash or SSLCommerz developer sites from here. During the build I will ask you to allow those two addresses. If their documents are clear, I will build SSLCommerz automatic payment first. Going live needs your merchant account.

## How it is built

```
storefront/   new app: React 19, React Router (server-rendered), Tailwind, three + @react-three/fiber + drei
server/src/modules/shop/   public shop API, shopper sign-in, shop settings
client/src/features/online/   back-office screens
```

- **Server-rendered pages** so search engines and slow phones get real content first. 3D loads afterwards as a separate download.
- **Free libraries only:** three, fiber, drei, motion and lenis are MIT. GSAP is skipped because it has its own licence terms.
- **The browser never holds an API key.** The `/ext` API stays for outside systems. The storefront uses new public `/shop` routes that return only published products, never cost, supplier or exact stock above a small number.

**Reused, not rebuilt**
- `createOrder`, `act`, `pay` in `server/src/modules/sales/orders.service.ts`: reservation, shipping, cancelling, cash on delivery.
- `price` and `quoteView` in `sales/pricing.service.ts`: the online basket gets the same offers, coupons and tax as the till.
- Payment pages and webhooks in `modules/integrations/`; messages, consent and loyalty in `modules/marketing/`; `findOrAddCustomer` in `modules/developer/developer.service.ts`.
- Design tokens from `client/src/styles/app.css`.

**What must change in existing code**
- Orders with no payment are cancelled after a hold period (`expired` in `sales.repo.ts`). Cash-on-delivery orders need a flag so they are not cancelled.
- A new order channel `ONLINE`, shown in Orders and reports.
- Products get several photos, an optional 3D file, a web address, an online description and a "show online" switch. Today there is one photo.
- File links are signed for private use. Published product images need public, cacheable links in several sizes.

**New tables** (`009_online_shop.sql`, all under the existing tenant isolation): `OnlineShops`, `ShopDomains`, `ProductMedia`, `ProductWeb`, `CategoryWeb`, `Shoppers`, `ShopperSessions`, `LoginCodes`, `Carts`, `Wishlists`, `DeliveryZones`, `Reviews`.

**New back-office screens** (menu group "Online shop"): setup and look, rooms per category with live preview, what is shown online, delivery zones, reviews, and an online sales report with visits, baskets and orders.

## Steps

Each step ends with passing tests and a push. A step does not start until the previous gate passes.

| # | Build | Gate |
|---|---|---|
| 0 | Finish the open safety work: security sweep of every route, restore drill, clean shutdown. The storefront puts this server on the open internet | Every route refuses another business's data; a restored backup reconciles |
| 1 | Shop API: address lookup, catalogue, search, basket, checkout, shopper sign-in, tracking | Till and web compete for 10 units and sell exactly 10; no private field ever appears in a public answer |
| 2 | The complete shop without 3D: all pages, all three countries | A purchase works start to finish on a phone, with JavaScript 3D switched off |
| 3 | The street, six rooms, product viewer, flying bag, parcel tracker | Speed limits below are met; keyboard and Simple view reach everything |
| 4 | Back-office screens, demo online shop, photos and models for the demo | A new business opens its online shop from the screens alone |
| 5 | Joined test and guide | The 15 joined tasks below pass on a clean install |

**You will see it early:** I send screenshots after steps 2 and 3, and one finished room (Wardrobe) before I build the other five, so you can change the style cheaply.

## Verification

- **Joined tasks**, run in a real browser like `e2e/shop-day.cjs`: publish a product; find it by a misspelt search; walk a room; choose a size; buy as guest with cash on delivery; buy signed in with a coupon and points; pay online; till sells the last one while it is in a basket; pick up in store; ship and track; cancel; return in store; review; check customer history; check stock and books agree.
- **Speed**, on a simulated mid-range phone and slow 4G: main content in under 2.5 seconds; no layout jumps when 3D appears; 3D code under 300 KB compressed; each room under 3 MB; frame rate drops detail instead of stuttering.
- **Access:** automated accessibility scan on every page, keyboard only, reduced motion, phone and desktop.
- **Safety:** other businesses' data, price tampering in the browser, code guessing at sign-in, coupon abuse, order-number guessing, upload checks for 3D files.
- **Existing tests stay green:** 111 server tests, 20 shared tests and the 20 shop tasks.

## Not included, or not provable here

- **Real phones.** This machine has no graphics chip, so 3D smoothness is only simulated. Please try it on your own phone.
- **Live payments** need your merchant accounts. They are tested against stand-ins.
- **Courier booking** (Pathao, Steadfast, RedX): staff type the tracking number for now.
- **Hosting, domain names and certificates.** I supply the setup; running it is your choice.
- **Photo-realistic models of your real products.** They need scanning or a 3D artist.
- **Selling to other countries from one shop**, marketplace selling (Amazon, Daraz), and a phone app.
- **Usage limit:** I cannot see your usage meter. I push after every step, so stopping at any point loses little.

## Sources

- Search and navigation: [Baymard, search](https://baymard.com/research/ecommerce-search) (about half of test shoppers preferred search, half used menus, so both are first-class here); [Baymard, product lists](https://baymard.com/research-articles/current-state-product-list-and-filtering)
- 3D speed: [web.dev, 3D on the web](https://web.dev/case-studies/3d-on-the-web.md); [Tripo, models and page speed](https://www.tripo3d.ai/e-commerce/optimize-glb-usdz-ecommerce-seo-web-vitals) (a vendor blog, used for the "photo first, 3D after" approach)
- Claims that 3D raises sales were anecdotal, so I make no promise about that.
