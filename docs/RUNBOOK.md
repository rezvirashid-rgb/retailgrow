# Runbook

## What runs
| Process | Command | Needs |
|---|---|---|
| API and back-office web app | `node dist/server.js` (port 4000) | SQL Server, Redis, the storage folder |
| Worker: messages, campaigns, webhooks, scheduled jobs | `node dist/worker.js` | the same |
| Online shop web server | `node server.js` in `storefront/` (port 3000) | the API |
| Migration, run once before a new version | `node dist/cli.js migrate` | database admin login |

`docker compose --env-file server/.env --profile app up -d --build` runs all of them on one machine. Its ports listen on
127.0.0.1 only.

## Before going live
- An HTTPS proxy in front of ports 4000 and 3000. It must pass the `Host` header through: that is how a shop is chosen.
  Set `TRUST_PROXY` (API) and `TRUST_PROXY_HOPS` (shop) to match the proxies, or everyone shares one rate limit.
- `NODE_ENV=production`, `PUBLIC_URL`, `CORS_ORIGINS`, `SHOP_URL` (`https://*.yourdomain`), `SMTP_URL`.
- A wildcard DNS record and certificate for the shop addresses.
- A licensed SQL Server edition. The compose file uses Developer edition, which may not be used in production.
- New secrets. `ENCRYPTION_KEY` protects saved provider keys: keep a copy away from the server.
- No demo data. Create the first platform admin with `node dist/cli.js admin you@yourdomain`, then sign in at `/admin`
  and add the business.

## Update
1. Take a backup and run the restore check below.
2. Build the new image with a new `IMAGE_TAG`.
3. `docker compose ... up -d`: migration runs first, then the API, worker and shop restart.

The API reports "not ready" for `DRAIN_SECONDS` before it stops, so a load balancer can move traffic away.

**Going back:** start the previous `IMAGE_TAG`. Migrations are not reversed; if the new one changed data, restore the backup.

## Backups
`node dist/cli.js backup` writes a checksummed backup on the database server. `node dist/cli.js drill [file]` restores
it beside the live database, checks it for damage, checks that the books balance and stock matches its movements, then
removes the copy. Schedule a daily backup, copy it and the storage folder off the server, and run the drill monthly.
Decide with the business how much work may be lost and how fast it must be back; a daily backup can lose a day.
Point-in-time recovery needs log backups, which these commands do not take.

## Watch
| Check | What it says |
|---|---|
| `GET /health/live` | The process is up |
| `GET /health/ready` | It can reach the database and Redis, and is not shutting down |
| `GET /metrics` with `Authorization: Bearer $METRICS_TOKEN` | Requests, latency, pool use, queue depth |
| Logs | One JSON line per request with a correlation id, which error screens also show |

Alert on: not ready, server errors (5xx), slow checkout, failed jobs, failed webhooks, disk and backup age.
Send the alerts to a named person.

## When something is wrong
| Symptom | Look at |
|---|---|
| Texts or emails do not arrive | Is the worker running? Is `SMTP_URL` or the provider set? **Marketing → Messages** shows the failure |
| A payment is not marked | **Settings → Connections**: the webhook log; replay the event |
| A webhook to another system failed | **Settings → Developers**: deliveries, retry |
| A till sold while offline and the sale was refused | **Sales → Offline sales** |
| Dashboard figures look wrong | **Reports** can compare them with the documents and recalculate |
| "Too many attempts" at sign-in | The limit clears after 15 minutes |
| A shop address shows nothing | `SHOP_URL`, the DNS record, and that the proxy passes `Host` |
| Who did this? | **Settings → Audit log** |

## Country rules to confirm
Tax rates and invoice layouts come from country packs edited under `/admin`. An accountant in each country must confirm
them before real use. In Nepal the software must also be enlisted with the tax office; see [PLAN.md](PLAN.md).
