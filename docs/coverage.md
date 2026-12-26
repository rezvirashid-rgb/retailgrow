# Coverage of the requirements

Each line of the Retail System Design document, where it is in the product, and the automated test that exercises it.
Screens are menu names; API paths are under `/api/v1`. Tests are in `server/tests/` unless they start with `e2e/`.

**Checked** = an automated test runs it. **Built** = it works on screen but no automated test covers that part.

## Modules (sections 2 to 11)
| Requirement | Screen | API | Test |
|---|---|---|---|
| Dashboard with period comparison | Dashboard | `/dashboard` | `crm-reports` |
| Customers: profile, code, consent, tags, duplicate matching, import | Customers | `/customers` | `catalog-stock`, `crm-reports` |
| Customer groups, fixed and rule-based, recalculated in the background | Groups | `/customer-groups` | `crm-reports` |
| Follow-ups with owner, due date, priority, outcome, overdue | Follow-ups | `/follow-ups` | `crm-reports` |
| Complaints: ticket, severity, files, SLA time, status history, resolution, feedback | Complaints | `/complaints` | `crm-reports` |
| Customer timeline | Customer page | `/customers/:id/timeline` | `crm-reports` |
| POS: scan, cart, price override with approval, offers, tax, split payment, receipt, shifts | Point of sale, Shifts | `/sales`, `/pos`, `/shifts` | `sales`, `e2e/shop-day` |
| Orders: fulfilment, payments, source, delivery or pickup, history | Orders | `/orders` | `sales`, `e2e/joined` |
| Sales register with filters and totals | Sales | `/sales` | `sales` |
| Returns: original invoice, window, quantity, reason, restock or quarantine, approval | Returns | `/returns` | `sales`, `e2e/shop-day` |
| Products with variants, barcode, tax code, images; categories and brands, archived not deleted | Products, Categories and brands | `/products` | `catalog-stock` |
| Price lists per store, effective dates, minimum margin, history | Prices | `/prices` | `catalog-stock` |
| Offers and coupons: window, limits, groups, basket, scope, stacking | Offers | `/promotions` | `sales`, `shop` |
| Stock: on hand, reserved, available, damaged, in transit; low stock | Stock | `/stock` | `catalog-stock` |
| Every movement has a reason; ledger reconciles with balances | Stock, Adjustments, Stock check | `/stock/movements`, `/stock/reconcile` | `catalog-stock` |
| Warehouses with optional bin | Companies and stores | `/warehouses` | `catalog-stock` |
| Transfers: request, approve, send, receive, differences | Transfers | `/transfers` | `catalog-stock` |
| Stock counts, blind option, approval | Counts | `/counts` | `catalog-stock`, `e2e/shop-day` |
| Suppliers with tax number, terms, restricted bank details, files | Suppliers | `/suppliers` | `purchasing` |
| Purchase orders, goods received (part receipts), returns, invoice matching | Purchasing | `/purchase-orders`, `/grns`, `/supplier-invoices` | `purchasing` |
| Campaigns: audience, schedule, budget, approval, delivery, sales that followed | Campaigns | `/campaigns` | `marketing` |
| WhatsApp, email, SMS with consent, unsubscribe, templates with versions | Templates, Messages | `/templates`, `/messages` | `marketing` |
| Loyalty: earn, spend, tiers, expiry, reversal on return | Loyalty | `/loyalty` | `marketing`, `shop` |
| Full double-entry accounting, periods, statements | Accounts, Journal entries, Statements, Close the books | `/finance` | `finance` |
| Expenses with approval and payment | Expenses | `/expenses` | `finance` |
| Customer and supplier ledgers | Balances, Payments | `/party-payments` | `finance` |
| Tax rates, invoice numbering, tax breakdown, credit notes | Tax rates, Tax and invoices | `/tax`, `/invoices` | `finance`, `sales` |
| Employees, roles, permissions, store assignment, attendance | Employees, Roles, Attendance | `/employees`, `/roles`, `/attendance` | `foundation`, `security` |
| Companies, stores, time zones, invoice series | Companies and stores | `/stores`, `/legal-entities` | `foundation` |
| Reports: sales, customer and stock analytics | Reports | `/reports` | `crm-reports` |
| Supplier lead time, punctuality, fill rate | Reports | `/reports/suppliers` | Built |
| Notifications and preferences | Bell, Account | `/notifications` | `crm-reports` |
| Integrations with secrets, status, webhook log | Connections, Developers | `/integrations`, `/webhook-endpoints` | `marketing`, `developer` |
| Audit log with before and after | Audit log | `/audit-logs` | `foundation` |
| Data table: server paging, sort, filters, export with permission | All lists | `?format=csv` | `security` |
| Data table: choose columns | All lists | | Built, tried once in a browser |
| Form: field errors, warning before losing typing | All forms | | Built, warning tried once in a browser |
| Global search | Ctrl K | `/search` | `crm-reports` |

## Architecture, data and workflows (sections 12 to 16)
| Requirement | How | Test |
|---|---|---|
| React, Express, MSSQL, modular monolith, repositories own SQL | `client/`, `server/src/modules/` | `npm run typecheck` |
| Queue for slow work, retry-safe jobs | BullMQ worker | `marketing`, `developer` |
| Checkout in one transaction, server recalculates, repeat has no effect | | `sales` |
| Purchase to stock and to supplier ledger | | `purchasing`, `finance` |
| Return reverses stock and money | | `sales` |
| Versioned API, one response shape, correlation id, status codes, page limits | `/api/v1` | `foundation` |
| OpenAPI description | `/api/v1/openapi.json` | `developer` |
| Versioned migrations, UTC times, DECIMAL money, row versions | `server/src/database/migrations/` | `foundation` |

## Security and reliability (section 17)
| Requirement | How | Test |
|---|---|---|
| Short-lived token and refresh, modern password hashing, optional two-step sign-in | | `foundation` |
| Permissions and store scope checked in the API | | `security` |
| Tenant isolation in queries and by SQL row-level security | | `security`, `foundation` |
| Security headers, CORS list, input checks, safe uploads, rate limits | | `security`, `shop` |
| Secrets encrypted, never in the repository; least-privilege database logins | | `foundation` |
| Backup and restore drill | `cli.js backup`, `drill` | run by hand, see [RUNBOOK.md](RUNBOOK.md) |
| Logs, metrics, health checks, clean shutdown | | `foundation`; shutdown checked by hand |

## Release checklist (section 19)
| Item | State |
|---|---|
| Unit and integration tests | `npm test` |
| End to end: sale, return, stock and ledgers agree | `e2e/shop-day` (20 tasks), `e2e/joined` (15), Bangladesh |
| End to end in Nepal and the US | Server: `finance`, `shop`. Screens: the till sells, returns and balances in both (`e2e/countries`); the online shop buys in both (`e2e/storefront`) |
| Performance | `e2e/load`: 50 cashiers, checkout p95 87 ms on the build machine. Report export and queue throughput not measured |
| Accessibility | `e2e/access`: 89 shop and back-office screens, no problems. Record detail screens and the platform console not scanned |
| Recovery | Restore drill done. Webhook replay and failed-job retry: `marketing`, `developer` |
| Staff procedures | [SOP.md](SOP.md) |
| UAT sign-off, tax and SOP sign-off, alert routing | **Yours to do.** The software cannot do these |

## Added beyond the document
Countries for Bangladesh, Nepal and the US with more added from the console; offline till; plans and a platform console;
public API and webhooks; and the online shop with its 3D rooms ([plan](ONLINE-SHOP-PLAN.md), tests `shop`,
`e2e/storefront`, `e2e/shop-open`, `e2e/joined`).

## Not done or not provable here
- Live payment and messaging providers were tested against stand-ins only. bKash, Nagad, SSLCommerz and Fonepay
  payments are confirmed by staff, not by the provider.
- The 3D shop was not tried on a real phone.
- **Nepal's tax-office system (CBMS): the connector the plan promised is not written.** Its specification is on
  `ird.gov.np`, which the build machine could not reach. Sales can be sent out meanwhile through webhooks.
  Enlistment with the tax office is yours either way.
- Courier booking, scales and card terminals are not connected.
- The plan said receipts could print as ESC/POS. They print through the browser only, and the cash drawer is not opened.
- The plan said the screens would be built for translation. Screen text is fixed English.
