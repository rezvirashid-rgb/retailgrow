# Build progress

Source of truth for resuming work. The full scope is in [PLAN.md](PLAN.md).

| Milestone | State |
|---|---|
| 0 Foundation | In progress: schema, tenant-safe DB wrapper and auth written; not yet wired into a running server or tested |
| 1 Countries, tax, catalog, customers, stock | Tax/price engine and country packs done and tested; schema applied; API not started |
| 2–8 | Not started |

## Findings that shape the code
- The `mssql` pool does not reset sessions. Tenant context must be overwritten at the start of every unit of work (`server/src/shared/uow.ts`). Never query a pool directly.
- `sp_set_session_context @read_only = 1` breaks pooled connections. Do not use it.
- Row-Level Security, append-only ledger tables and DECIMAL(19,4) were verified together on SQL Server 2022.
- SQL Server must start with trace flag 11042: `/opt/mssql/bin/sqlservr -T11042`.

## Local services
SQL Server 2022 in Docker on 1433, Redis on 6379. Settings: `server/.env.example`.
