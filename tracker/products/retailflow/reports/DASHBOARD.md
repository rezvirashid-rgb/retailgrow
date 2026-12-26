<!-- Built by tracker/tracker.py. Edit the CSV files, not this file. -->

# RetailFlow: delivery dashboard

Last updated 2026-12-26.

**65 built, 6 yet to be built, 34 proposed.** See [STATUS.md](STATUS.md) for each one.

## Completion by module

| Module | Stories | Tasks done | Stories done | With passing test | UAT passed | In production |
|---|---|---|---|---|---|---|
| Platform and access | 11 | 100% | 100% | 82% | 0% | 0% |
| Catalogue and pricing | 5 | 100% | 100% | 80% | 0% | 0% |
| Customers and CRM | 3 | 100% | 100% | 100% | 0% | 0% |
| Selling | 9 | 100% | 100% | 89% | 0% | 0% |
| Stock and warehouses | 6 | 100% | 100% | 100% | 0% | 0% |
| Purchasing | 4 | 100% | 100% | 75% | 0% | 0% |
| Finance and tax | 5 | 100% | 100% | 100% | 0% | 0% |
| Marketing and loyalty | 3 | 100% | 100% | 100% | 0% | 0% |
| Reporting | 1 | 100% | 100% | 100% | 0% | 0% |
| Integrations | 4 | 67% | 75% | 75% | 0% | 0% |
| Online shop | 11 | 100% | 100% | 100% | 0% | 0% |
| Countries and compliance | 3 | 60% | 67% | 67% | 0% | 0% |
| Release and operations | 6 | 25% | 33% | 17% | 0% | 0% |
| **Total** | 71 | 91% | 92% | 83% | 0% | 0% |

## Delivery milestones

| ID | Milestone | Due | Status | Done when |
|---|---|---|---|---|
| MS-01 | Back office and till | No date | Done | Server tests and 20 shop tasks pass |
| MS-02 | Online shop steps 0 to 5 | No date | Done | 15 joined tasks pass and accessibility scan is clean |
| MS-03 | Outside documents and connectors | No date | Blocked | CBMS and SSLCommerz built from official documents |
| MS-04 | Staging | No date | Not started | 20 shop tasks pass on a hosted copy |
| MS-05 | UAT and sign-off | No date | Not started | All release stories Passed; three sign-offs recorded |
| MS-06 | Production | No date | Not started | Deployed with rollback rehearsed |
| MS-07 | Version 1.1: daily gains | No date | Not started | Approved 1.1 stories Done and accepted |
| MS-08 | Version 1.2: more shop types | No date | Not started | Approved 1.2 stories Done and accepted |
| MS-09 | Version 2.0: growth | No date | Not started | Approved 2.0 stories Done and accepted |

## Pending stories

| Story | What | Priority | Status |
|---|---|---|---|
| US-039 | As a business in Nepal I want invoices and credit notes reported to CBMS | Must | Blocked |
| US-040 | As a shopper in Bangladesh I want my bKash or card payment confirmed by itself | Should | Blocked |
| US-041 | As an owner I want a staging site so people can try the system | Must | Not started |
| US-042 | As an owner I want acceptance testing and sign-off before real use | Must | Not started |
| US-043 | As an operator I want to roll a bad release back safely | Must | Not started |
| US-044 | As a team I want browser tests to run on every change | Should | Not started |

## Blockers

| Task | Story | What | Why |
|---|---|---|---|
| T-071 | US-039 | Get the CBMS specification from ird.gov.np | The official documents are on a site this build machine may not reach; access not yet approved |
| T-073 | US-040 | Get SSLCommerz and bKash documents | The official documents are on a site this build machine may not reach; access not yet approved |

## Overdue tasks

_None._

## Open bugs

| Bug | Severity | What | Status |
|---|---|---|---|
| B-007 | S3 | Campaign sale was not credited once in about 20 test runs; cause unknown | Open |

## Bugs by severity

| Severity | Open | Closed |
|---|---|---|
| S1 | 0 | 0 |
| S2 | 0 | 2 |
| S3 | 1 | 3 |
| S4 | 0 | 1 |

## Open risks (score = probability x impact, 1 to 25)

| Risk | Score | What | Mitigation | Owner |
|---|---|---|---|---|
| R-01 | 15 | Used for real sales before tax and invoice review | Keep sign-off as a release condition | Unassigned |
| R-02 | 15 | Real money taken with a provider never tested live | Sandbox and small live test before launch | Unassigned |
| R-03 | 12 | Staff confirm a bKash payment that never arrived | Check own account before confirming; automate | Unassigned |
| R-04 | 12 | Release cannot be undone quickly | Write and rehearse rollback | Unassigned |
| R-06 | 12 | No named owners or dates on open work | Assign owners and dates at next planning | Unassigned |
| R-05 | 9 | 3D shop too slow on common phones | Real-phone test; Simple view exists | Unassigned |

## Open gaps

| Gap | Category | Priority | What | Next action |
|---|---|---|---|---|
| G-01 | Integration | P1 | Nepal CBMS connector not written | Approve access to ird.gov.np, then build |
| G-02 | Business | P1 | Tax rates and invoice layouts not confirmed by an accountant | Accountant review per country |
| G-03 | Business | P1 | No user acceptance testing or sign-off | Plan UAT by role |
| G-04 | Technical | P1 | No staging or production environment | Choose hosting and deploy staging |
| G-05 | Technical | P1 | No written or rehearsed rollback | Write procedure: previous image plus backup restore |
| G-06 | Integration | P2 | bKash, Nagad, SSLCommerz and Fonepay are confirmed by staff | Automatic confirmation, SSLCommerz first |
| G-07 | Integration | P2 | Payment and messaging providers tested only against stand-ins | Test with sandbox and merchant accounts |
| G-08 | Functional | P2 | Barcode scanner, receipt printer and cash drawer not tried | Try with real hardware |
| G-09 | Technical | P2 | 3D shop not tried on a real phone | Test on two mid-range phones |
| G-10 | Technical | P2 | Browser tests are run by hand, not in CI | Add to CI |
| G-11 | Security | P2 | No outside penetration test | Commission before production |
| G-12 | Technical | P2 | Alert routing not set up | Connect metrics and logs to alerts |
| G-15 | Functional | P2 | Receipts print only through the browser; ESC/POS promised in PLAN.md is not built | Build direct printing (release 1.0) |
| G-16 | Functional | P2 | Screen text is fixed English; PLAN.md said built for translation | Move text into language files (release 1.1) |
| G-17 | Technical | P2 | Some built features have no automated test | Add tests: together, labels, supplier report, dark mode, column chooser, backup drill |
| G-13 | Technical | P3 | Report export and queue throughput not measured | Add to load test |
| G-14 | Functional | P3 | No courier booking; tracking numbers typed by staff | Decide on Pathao, Steadfast, RedX |

## Releases and environments

| Release | Version | Environment | Status | Date | Commit | Rollback |
|---|---|---|---|---|---|---|
| R-0.1 | 0.1.0 | Development | Deployed | 2026-12-26 | f848efd | Untested |
| R-0.1 | 0.1.0 | Staging | Not deployed |  |  | Not needed |
| R-0.1 | 0.1.0 | Production | Not deployed |  |  | Not needed |

## Traceability warnings

- US-046: Done without a passing test
- US-048: Done without a passing test
- US-054: Done without a passing test
- US-068: Done without a passing test
- US-069: Done without a passing test
- US-070: Done without a passing test
