# Build progress

Source of truth for resuming work. The full scope is in [PLAN.md](PLAN.md); the online shop is in [ONLINE-SHOP-PLAN.md](ONLINE-SHOP-PLAN.md).

| Milestone | Server | Web app |
|---|---|---|
| 0 Foundation | Done | Done |
| 1 Countries, tax, catalog, customers, stock | Done | Done |
| 2 POS, orders, sales, returns, dashboard | Done | Done |
| 3 Suppliers, purchasing, warehouses, transfers | Done | Done |
| 4 Accounting, expenses, tax, employees | Done | Done |
| 5 CRM, follow-ups, complaints, analytics | Done | Done |
| 6 Campaigns, loyalty, integrations, webhooks | Done | Done |
| 7 Offline POS, plans, super-admin, public API | Done | Done |
| 8 Hardening, load, restore drill, docs | Done: image, CI, load test, [20-task shop test](SHOP-TEST.md), security sweep, restore drill. [runbook](RUNBOOK.md), [coverage](coverage.md) | |

| Online shop step | State |
|---|---|
| 0 Safety work | Done |
| 1 Shop API | Done: public `/shop` routes, back-office `/online` routes (no screens until step 4). Gate tests in `server/tests/shop.test.ts` |
| 2 Storefront without 3D | Done: `storefront/`, browser test `e2e/storefront.cjs` buys in all three countries on a phone-sized screen |
| 3 3D rooms | Done: street, six rooms, product viewer (four demo models), flying bag, parcel tracker. Smoothness was not tried on a real phone |
| 4 Back-office screens | Done: setup and opening, delivery areas, look, words, own domain, products shown online with photos and 3D model, rooms, reviews, payment check on the order, online figures. `e2e/shop-open.cjs` opens a new business's shop from the screens alone |
| 5 Joined test, guide | Done: `e2e/joined.cjs` 15 of 15 on a fresh install, `e2e/access.cjs` clean, [guide](ONLINE-SHOP-GUIDE.md) |

A page appears in the menu (`client/src/app/nav.ts`) only once it exists.

## Not verified yet
- The online shop was not tried on a real phone. Till screens in Nepal and the US are covered by `e2e/countries.cjs`.
- Two server tests can fail rarely when files run in parallel. `security` hit a deadlock while renumbering tables (retry added). `marketing` once did not credit a campaign sale; seen once in about 20 runs, cause not found.
- Nepal CBMS connector (promised in PLAN.md): needs the specification from `ird.gov.np`.
- Docker image rebuilt and smoke-tested on an empty database after step 5.
- On shutdown the server reports not ready and keeps serving for `DRAIN_SECONDS`. Behind a load balancer nothing is lost; without one, a connection opened at the instant the port closes is refused.
- Live payment and messaging providers were only tested against stand-ins. bKash, Nagad, SSLCommerz and Fonepay are recorded by hand.

- Online shop: domain verification by DNS was tested with a stand-in resolver; customer texts and emails with the system test mailbox.

## Findings that shape the code
- The `mssql` pool does not reset sessions. Tenant context must be overwritten at the start of every unit of work (`server/src/shared/uow.ts`). Never query a pool directly.
- `sp_set_session_context @read_only = 1` breaks pooled connections. Do not use it.
- Row-Level Security, append-only ledger tables and DECIMAL(19,4) were verified together on SQL Server 2022.
- SQL Server must start with trace flag 11042: `/opt/mssql/bin/sqlservr -T11042`.
- The refresh cookie changes on every use, so the web app renews it under a lock shared by all tabs (`client/src/services/api.ts`).

## Run it locally
SQL Server 2022 on 1433 and Redis on 6379, then copy `server/.env.example` to `server/.env` and fill it in.
`npm run migrate`, `npm run seed` (demo business in Bangladesh, Nepal and the US; prints the logins), `npm run dev`.

Online shop: `npm run build -w storefront`, then `COOKIE_SECURE=false npm start -w storefront`, and open http://nokshi.localhost:3000 (also `nokshi-np`, `nokshi-us`). Texts and emails need the worker (`npm run worker -w server`).

## Backups
`npx tsx src/cli.ts backup` writes a checksummed backup on the database server. `npx tsx src/cli.ts drill [file]` restores it beside the live database, checks it for damage, checks that the books balance and stock matches its movements, then removes the copy. In the image: `node dist/cli.js backup`. Back up the `storage` folder too, and keep a copy of `ENCRYPTION_KEY` somewhere else: without it, saved provider keys cannot be read.
