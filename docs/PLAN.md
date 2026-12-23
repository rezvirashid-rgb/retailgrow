# Retail Management System: build plan

## Context

The system design PDF (21 Nov 2026, 22 pages) specifies a multi-tenant retail platform: CRM, POS, catalog, inventory, purchasing, finance, marketing, analytics and SaaS administration. `retailgrow` started empty, so this is a from-scratch build.

You asked for every feature, with me resolving the open points. You then set the launch countries: **Bangladesh (BDT), Nepal (NPR) and the United States (USD), with more countries addable.** This replaces the India/GST/₹ setup in the PDF's mockup.

The plan covers all four PDF phases (0–3) in the PDF's order, because that order proves stock and money are correct before marketing is built on top.

## Where the build stands, and how it resumes (22 Dec 2026)

You said "start again" after an interruption. I read that as **resume**, not discard. The finished work is kept, and the approved scope below is unchanged.

| Part | State |
|---|---|
| Milestone 0, server | Done and pushed (`6f4f613`). 18 integration tests pass on real SQL Server, including at pool size 1; 20 tax and pricing tests pass |
| Milestone 0, web app shell and sign-in screens | Not started |
| Milestone 0, Docker and CI files | Written, never run |
| Milestone 1, catalog | Written, not committed: `server/src/modules/catalog/`. Three small type errors left, no tests yet |
| Milestone 1, customers, coupons, stock screens' API | Not started |
| Milestones 2–8 | Not started |

**Next steps, in order**
1. Restart Docker, SQL Server (`-T11042`) and Redis; the container was restarted and they are down. Rerun the existing tests to confirm nothing was lost.
2. Fix the catalog type errors, then finish the Milestone 1 API: coupons, customers with duplicate matching, warehouses, stock adjustments and opening stock. Pass its gate, commit and push.
3. Build the server side of Milestones 2–7 in order, each passing its gate before the next starts.
4. Build the web app: shell and shared components first, then the screens for each milestone. This departs from the original order. The gates mostly test stock and money on the server, and settling the API first avoids reworking screens. **There is nothing to click until this step.**
5. Milestone 8 hardening, then the browser tests and screenshots for all three countries.

**Reuse, do not rebuild**
- `withTenant` / `Uow` in `server/src/shared/uow.ts` for all database access; `defineRoutes` in `server/src/shared/http.ts` for every endpoint. PIN checks and network calls go in a route's `before` step, never inside a transaction.
- `moveStock` and `receiveCost` in `modules/inventory/stock.service.ts` are the only way stock changes; `post` in `modules/finance/posting.service.ts` is the only way money reaches the ledger.
- `priceCart` and `computeTax` in `shared/src` for all pricing, on the server and in the offline POS.
- `shop()` and `client()` in `server/tests/kit.ts` for integration tests.

I update `docs/PROGRESS.md` and push at each milestone. A scheduled check-in every two hours resumes the build after a usage limit; I delete it when the work is finished.

## Decisions on the PDF's open questions (section 20)

Correct any that are wrong. The first four are expensive to change later.

| Question | Decision |
|---|---|
| Countries | Bangladesh, Nepal, US at launch; others added from the admin console |
| Single retailer or SaaS | Multi-tenant SaaS, shared database |
| Offline POS | Yes, with limits (see "Offline POS") |
| Accounting | Full double-entry, posted automatically from sales, purchases and expenses |
| Stores in several countries | One tenant may have them. Each legal entity has one country, one currency and its own books |
| Vertical | General retail with size/colour variants. No batch/expiry or serial/IMEI tracking |
| Sizing target | 10 stores, 50 concurrent cashiers, 50,000 SKUs, 10,000 bills/day |
| SQL Server | 2022 or later; runs from Docker Compose |
| Language | English UI, built for translation; Bangla and Nepali labels on receipts and invoices |
| Product name | "RetailFlow" from the mockup, held in one config value |

**Departures from the PDF**
- **TypeScript instead of plain JS.** Same folder structure. The price/tax engine must run identically on the server and in the offline POS, so it lives in one typed shared package.
- **Stock balances keyed by warehouse, not store.** Each warehouse maps to a store, so per-store totals still work.
- **"GST & Invoices" becomes "Tax & Invoices",** with the tax name taken from the country (VAT, Sales Tax, GST).

## Countries

No country is named in the application code. Each is a versioned **country pack** of data in the database.

| Setting | Bangladesh | Nepal | United States |
|---|---|---|---|
| Currency, grouping | BDT, 12,34,567.50 | NPR, 12,34,567.50 | USD, 1,234,567.50 |
| Tax model | VAT, 15% standard, optional supplementary duty applied first | VAT, 13% | Sales tax: state + county + city + district, by store |
| Shelf prices | Tax included | Tax included | Tax added at checkout |
| Tax ID | BIN | PAN/VAT number | State permit; customer exemption certificates |
| Invoice | Mushak 6.3 layout; buyer details above Tk 25,000 | Tax invoice; reprints marked "Copy of Original" | Receipt/invoice |
| Fiscal year | July–June | Shrawan–Ashadh, Bikram Sambat dates shown | Calendar year, changeable |
| Time zone | +6:00 | +5:45 | Several, with daylight saving |
| Tenders | Cash, card, bKash, Nagad, SSLCommerz | Cash, card, eSewa, Khalti, Fonepay | Cash, card (Stripe) |

**Adding a country:** the super admin fills in a form with currency, tax model, rates, tax ID format, fiscal year, invoice template and tenders. No code or deployment is needed when the country fits one of three tax models: single VAT, split VAT (as in India), or stacked jurisdictions (as in the US). Code is needed only for a new payment gateway or an official return file format.

**Proof:** an automated test adds India entirely through the admin API, including split tax and price-based rates, then completes a sale and return.

**Rules for every country**
- Rates are effective-dated, and can depend on product category and price after discount.
- Each invoice stores the tax, currency and template version used, so later changes never alter old invoices.
- Invoice series are configurable per entity, store, terminal and fiscal year. Issued invoices are never edited; corrections are credit notes.
- Cash rounding is configurable.
- Amounts in different currencies are never added together. A combined view converts with exchange rates you enter, for reporting only.
- Stock transfers between legal entities are blocked, because legally those are sales.

### Compliance limits to know now

- **Nepal:** guides I found say billing software must be enlisted with the tax office (IRD) before use, may need source-code review, may need a server in Nepal, and must report to the IRD's CBMS system above a turnover threshold. They disagree on the threshold. I build the required behaviour and a CBMS connector interface. **You must do the enlistment.**
- **Bangladesh:** some retail types must use the tax authority's EFD/SDC devices. I build the interface, not the device link. I could not confirm reduced retail rates, so only 15% is preloaded.
- **US:** rates vary by address and change often. I ship a rate table and CSV import with sample rates only, plus an interface for a tax service. In-store sales use the store's location; delivered orders use the state's sourcing setting.
- These rules came mostly from secondary sources. A local accountant must sign off each country before real use.

## Architecture

```
shared/   zod request/response schemas, permission list, price+tax engine
server/   src/{config,middleware,modules,shared,jobs,database}, tests/   (PDF section 13)
          modules/countries/ holds country packs and tax models
client/   src/{app,components,layouts,features,services,hooks,utils,styles}
e2e/      Playwright        docs/   coverage matrix, runbook, SOPs
docker-compose.yml, .github/workflows/ci.yml
```

- **Stack:** Express 5, `mssql`, zod, BullMQ/Redis, pino; React 19, Vite, TanStack Query, React Router, Tailwind, Recharts; `nepali-date-converter` (MIT).
- **Layers:** route → controller → service → repository. SQL appears only in repositories.
- **API:** envelope `{success,data,message,meta,error}` plus `correlationId`. OpenAPI is generated from the zod schemas.

### Rules that protect money and stock

1. **Tenant isolation, three layers.** Tenant comes from the verified token; every repository query filters on it; Row-Level Security (filter and block) backs it up. Composite `(TenantId, Id)` foreign keys make cross-tenant references impossible.
2. **Pooled connections.** Every database call goes through one wrapper that sets tenant context first. Microsoft documents a fault where `SESSION_CONTEXT` can return wrong results in parallel plans, so trace flag 11042 is enabled.
3. **Checkout is one transaction:** idempotency record, sale, lines, payments, stock movements, balances, journal, audit, outbox message.
4. **No overselling.** Stock falls by a conditional `UPDATE … WHERE OnHand - Reserved >= @qty`, in fixed variant order to limit deadlocks. A deadlock victim is fully rolled back, so it retries with the same idempotency key.
5. **Immutable ledgers.** Stock movements, journals and audit logs use SQL Server append-only ledger tables. Corrections are reversals. Fallback if these conflict with RLS: denied permissions plus triggers.
6. **Exact money.** `DECIMAL(19,4)` plus a currency code in SQL, `decimal.js` in code, strings in JSON. The Node driver returns decimals as floats, so amounts are capped at 15 significant digits and covered by a round-trip test.
7. **Nothing external inside a transaction.** Messages and webhooks go through a SQL outbox to the queue.

### Offline POS

- Installable app with cached catalog, prices and tax rules; sales queue in IndexedDB and sync with an idempotency key.
- Each terminal has a separate offline invoice series, so numbers never collide.
- **Blocked offline:** store credit, loyalty redemption, usage-capped coupons, returns. Card and wallet payments are recorded by reference only.
- Synced sales are always accepted, because the goods have left. Negative stock or a price mismatch goes to a manager's exception queue.
- It is a country setting: on for Bangladesh and the US, **off for Nepal** until the IRD position on offline numbering is confirmed.

### Security

Argon2id passwords; 15-minute access token in memory; rotating refresh cookie with reuse detection; optional TOTP; supervisor PIN for overrides; store-scoped RBAC checked in the API; rate limits; upload content checks; AES-256-GCM for integration secrets and supplier bank details; redacted audit values.

## Milestones

Each ends with passing tests and a commit. A milestone does not start until the previous gate passes.

| # | Scope | Gate |
|---|---|---|
| 0 | Repo, Compose, CI, migrations, auth, tenants/legal entities/stores/users/roles, audit, app shell and shared components. **First: prove SQL Server runs here, and RLS + ledger tables + pooling work together** | Login works; cross-tenant tests pass at pool size 1 |
| 1 | **Country packs and tax engine**; categories, brands, products/variants, images, price lists, margin guardrails, coupons; customers with duplicate matching; stock ledger and opening stock | Tax examples pass for BD, NP and US; India added by API only; balances equal ledger |
| 2 | POS: scan, cart, hold/resume, split tender, overrides, shifts and cash-up, receipts; orders with reservations; sales register; returns/refunds; dashboard | Sale → return reconciles in all three currencies; 50 parallel checkouts on 10 units sell exactly 10 |
| 3 | Suppliers, POs, partial GRN, three-way invoice match, purchase returns; warehouses, transfers with discrepancies, blind-count audits | PO → GRN → stock; dispatch is not receipt |
| 4 | Chart of accounts, automatic journals, period close, expenses, customer/supplier ledgers, tax invoices, credit notes, tax summary exports; employees and attendance | Trial balance is zero per entity; subledgers equal control accounts |
| 5 | Customer 360 timeline, groups and segments, follow-ups, complaints with SLA; notifications; reports and analytics on scheduled aggregates | Aggregates equal source, per currency |
| 6 | Campaigns, WhatsApp/email/SMS, consent and opt-out, loyalty tiers, expiry and reversal; payment and messaging integrations, webhook log and replay | Opted-out customers never receive; duplicate webhooks have no effect |
| 7 | Offline POS; plans and entitlements; super-admin console with country management screen; API keys and public order API; outbound webhooks | Offline sale syncs once after repeated retries |
| 8 | Hardening: security and load tests, restore drill, graceful shutdown, demo data for all three countries, runbook, SOPs | PDF section 19 checklist |

**Additions beyond the PDF,** after the core gates: Ctrl-K command palette, reorder suggestions from sales velocity and supplier lead time, RFM customer scoring, frequently-bought-together at POS, barcode label printing, end-of-day Z report. No AI features, per the PDF's own warning.

**UI:** its own brand and design system instead of the mockup's navy and blue; see [DESIGN.md](DESIGN.md). Every screen gets loading, empty, error and retry states; POS is fully keyboard-driven.

## Not included, or not provable here

- **Live providers:** adapters are tested against simulators; live use needs your accounts and keys. I found usable public documentation for Khalti and eSewa, but not yet for bKash, Nagad, SSLCommerz or an official Fonepay refund API. Any gateway I cannot confirm from official documentation ships as a manually recorded payment, and I will name it.
- **Hardware:** scanners work as keyboards; receipts print through the browser or ESC/POS. I cannot test physical devices.
- **Government connections:** live CBMS, EFD/SDC and direct tax filing; exports only.
- **Foreign-currency supplier purchases** with exchange gain/loss. Suppliers are billed in the entity's currency.
- **Collecting SaaS subscription fees;** plans and limits are enforced, billing status is set by the super admin.
- **Courier and marketplace connectors** (Shopify, Amazon); the public API and webhooks are the integration point.
- **Production hosting and UAT sign-off.**

## Verification

- **Coverage:** `docs/coverage.md` maps every PDF scope line to its screen, endpoint and test. Anything unfinished is listed there.
- **Unit:** discounts, tax and rounding for each tax model, return eligibility, permissions, status transitions; property tests that line totals always sum to the invoice.
- **Country cases:** supplementary duty before VAT; Tk 25,000 buyer-detail rule; Nepal fiscal-year rollover and +5:45 day boundary; US stacked rates, exemptions and daylight-saving days.
- **Integration (real SQL Server, no mocked database):** token refresh, tenant isolation on every route, rollback, duplicate idempotency key, concurrent checkout, partial GRN.
- **End-to-end (Playwright), once per country:** create customer → add product → receive stock → POS sale → return → check stock and ledgers. Also an offline sale, adding a country through the console, and screenshots of every screen at desktop and tablet size.
- **Security:** IDOR, privilege escalation, SQL injection, login brute force, unsafe uploads, export permission.
- **Load:** 50 concurrent cashiers; target p95 checkout under 500 ms.
- **Recovery:** back up, restore to a new database, rerun reconciliation.

**Environment risk:** resolved. SQL Server 2022 runs here, and Row-Level Security, append-only ledger tables and connection pooling were proven to work together.

**Git:** commits go to `claude/peaceful-gauss-kw4m5r`. No pull request unless you ask.

## Sources

- Bangladesh: [Mushak 6.3 fields](https://bizrp.com/vat/mushak-6-3), [NBR VAT rules for POS](https://bengaltechbd.com/blog/nbr-e-invoicing-vat-compliance-bangladesh), [VAT guide 2026](https://taxdo.com/resources/countries/ap/bangladesh)
- Nepal: [CBMS guide](https://mis.ac/articles/blog/electronic-billing-cbms-nepal.php), [IRD billing rules](https://bhojanx.com/blog/ird-billing-nepal-guide), [e-invoicing booklet](https://www.vatupdate.com/2026/09/20/nepal-e-invoicing-e-reporting-country-booklet/), [invoice format](https://www.stratamax.app/blog/vat-invoice-requirements-nepal/)
- US: [origin vs destination rates (Stripe)](https://stripe.com/resources/more/origin-vs-destination-based-sales-tax-rates), [sourcing rules (Avalara)](https://www.avalara.com/us/en/blog/2019/02/sales-tax-sourcing-how-to-find-the-right-rule-for-every-transaction.html)
- Payments: [Khalti refund API](https://docs.khalti.com/api/refund/), [eSewa ePay](https://developer.esewa.com.np/pages/Epay)
- India test case: [GST price slabs](https://www.businesstoday.in/latest/economy/story/gst-council-to-slash-tax-on-footwear-apparel-priced-under-rs-2500-to-5-492398-2025-09-03)
- SQL Server: [Row-Level Security](https://learn.microsoft.com/sql/relational-databases/security/row-level-security?view=sql-server-ver17), [SESSION_CONTEXT known issue](https://learn.microsoft.com/sql/t-sql/functions/session-context-transact-sql?view=sql-server-ver17), [append-only ledger](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-append-only-ledger-tables?view=sql-server-ver17), [Tedious pooling](https://learn.microsoft.com/sql/connect/node-js/tedious/connection-pooling?view=sql-server-ver17)
- WhatsApp: [per-user marketing limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits/)
- Offline POS (practitioner post, not a standard): [sync and idempotency](https://dev.to/salazarismo/the-hidden-problems-of-offline-first-sync-idempotency-retry-storms-and-dead-letters-1no8)
