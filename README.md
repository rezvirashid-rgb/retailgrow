# RetailFlow

Retail management for shops and chains: till, orders, returns, catalog, stock, purchasing, accounts, customers,
marketing and staff, with an online shop that sells from the same stock. Built for Bangladesh, Nepal and the United
States; a new country is added from the platform console.

React, Node and Express, SQL Server, Redis. Many businesses share one installation and cannot see each other's data.

## Try it
You need Docker and about 4 GB of free memory.

1. Copy `server/.env.example` to `server/.env`. Set the three database passwords, `JWT_SECRET` and `ENCRYPTION_KEY`
   (two different results of `openssl rand -base64 32`), and set `PUBLIC_URL` and `CORS_ORIGINS` to `http://localhost:4000`.
   For the online shop on your own computer also add `COOKIE_SECURE=false`, and before step 2 run `export COOKIE_SECURE=false`.
2. `docker compose --env-file server/.env --profile app up -d --build`
3. `docker compose --env-file server/.env --profile app exec -e SEED_DEMO=true -e SEED_DAYS=20 api node dist/cli.js seed`
4. Back office and till: http://localhost:4000. Online shop: http://nokshi.localhost:3000 (also `nokshi-np`, `nokshi-us`).

The seed prints the demo logins. They are public, so never load demo data on a server other people can reach.

## Documents
| | |
|---|---|
| [A day in the shop](docs/SHOP-TEST.md) | 20 tasks to try by hand |
| [Online shop guide](docs/ONLINE-SHOP-GUIDE.md) | For the business that runs a shop |
| [Runbook](docs/RUNBOOK.md) | Installing, updating, backups, when something is wrong |
| [Staff procedures](docs/SOP.md) | Daily, weekly and month-end work for shop staff |
| [Delivery tracker](tracker/README.md) | Stories, tasks, tests, bugs, gaps, releases and the progress dashboard |
| [Coverage](docs/coverage.md) | Every line of the requirements, where it is and how it is tested |
| [Plan](docs/PLAN.md), [online shop plan](docs/ONLINE-SHOP-PLAN.md), [design](docs/DESIGN.md), [progress](docs/PROGRESS.md) | How it was decided |

## Develop
Node 22, SQL Server 2022 (started with trace flag 11042) and Redis.

```
npm ci
docker compose --env-file server/.env up -d      # database and queue only
npm run migrate && npm run seed
npm run dev                                      # API on 4000, web app on 5173
npm run worker -w server                         # texts, emails, campaigns, scheduled jobs
npm run build -w storefront && COOKIE_SECURE=false npm start -w storefront    # online shop on 3000
```

## Test
```
npm run typecheck
npm test                       # unit and integration tests, on a real SQL Server
```
Browser tests in `e2e/` need the demo data and the running apps; each file says what it needs at the top:
`shop-day.cjs` (20 shop tasks), `joined.cjs` (15 tasks across online shop and till), `storefront.cjs`,
`shop-open.cjs` (a new business opens its shop), `countries.cjs` (Nepal and US tills, offline sale, a new country), `access.cjs` (accessibility), `load.mjs` (many cashiers at once).
The sign-in limit is per address, so repeated runs from one computer can be refused for 15 minutes.
