# Build progress

Source of truth for resuming work. The full scope is in [PLAN.md](PLAN.md).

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
| 8 Hardening, load, restore drill, docs | In progress: image, Compose, CI, load test and the [20-task shop test](SHOP-TEST.md) done | |

A page appears in the menu (`client/src/app/nav.ts`) only once it exists.

## Not verified yet
- Still to do in milestone 8: security sweep of every route, restore drill, coverage matrix, runbook, browser tests for Nepal and the US.
- On shutdown, a request that arrives as an idle connection closes can be dropped; the client must retry.
- Live payment and messaging providers were only tested against stand-ins. bKash, Nagad, SSLCommerz and Fonepay are recorded by hand.

## Findings that shape the code
- The `mssql` pool does not reset sessions. Tenant context must be overwritten at the start of every unit of work (`server/src/shared/uow.ts`). Never query a pool directly.
- `sp_set_session_context @read_only = 1` breaks pooled connections. Do not use it.
- Row-Level Security, append-only ledger tables and DECIMAL(19,4) were verified together on SQL Server 2022.
- SQL Server must start with trace flag 11042: `/opt/mssql/bin/sqlservr -T11042`.
- The refresh cookie changes on every use, so the web app renews it under a lock shared by all tabs (`client/src/services/api.ts`).

## Run it locally
SQL Server 2022 on 1433 and Redis on 6379, then copy `server/.env.example` to `server/.env` and fill it in.
`npm run migrate`, `npm run seed` (demo business in Bangladesh, Nepal and the US; prints the logins), `npm run dev`.
