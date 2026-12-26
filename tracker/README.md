# Product development and delivery tracker

One place to follow work from requirement to production, for any number of products and teams.
The CSV files under `products/<code>/` are the record. The reports are built from them.

| Open this | To see |
|---|---|
| [Status](products/retailflow/reports/STATUS.md) | What is built, what is yet to be built and what is proposed, with dates |
| [Dashboard](products/retailflow/reports/DASHBOARD.md) | Completion by module, milestones, pending work, blockers, bugs, risks, gaps, releases |
| [Traceability](products/retailflow/reports/TRACEABILITY.md) | Each requirement through story, tasks, tests, UAT, release and environment |
| [Tracker.xlsx](products/retailflow/reports/Tracker.xlsx) | The same data in Excel or Google Sheets, with filters and drop-down lists |

## How it fits together
```
product > modules > features (sub-features use parent_id) > stories > tasks > tests
                                                            stories > release > deployments
```
| Need | File |
|---|---|
| Product breakdown | `product`, `modules`, `features` |
| User stories and personas | `personas`, `stories` |
| Development | `tasks` |
| Gap analysis | `gaps`, `risks` |
| Testing, UAT, bugs, sign-off | `tests`, `bugs`, `stories.uat_*`, `releases.*_signoff` |
| Deployment | `releases`, `deployments` |
| Documentation | `docs`, and `CHANGELOG.md` at the root |

## Commands
```bash
python3 tracker/tracker.py            # check, then rebuild the reports
python3 tracker/tracker.py --check    # check only; CI runs this
python3 tracker/tracker.py new PAY "Payments Platform"   # start another product
```
`Tracker.xlsx` needs `pip install openpyxl`; everything else needs only Python 3.

## Rules the check enforces
- Ids are unique and every link points at something real; task dependencies have no circles.
- Every story has a persona, acceptance criteria and a priority, and at least one task unless it is Proposed.
- A **Proposed** story is an idea nobody has approved. It needs a size and is left out of completion figures. To approve it, set `Not started` and add tasks.
- Every work row has `updated`; change it when you change the row. A Done story has `built_date`. Neither can be in the future.
- A story is **Done** only when its tasks are Done and no S1 or S2 bug is open. Done without a passing test is warned.
- A blocked task says why. UAT **Passed** names who and when.
- An automated test is written `file::test name`, and both must still exist. Renaming a test breaks the check.
- **Production** needs a staging deployment, UAT passed on every story in the release, and QA, product and business sign-off.

## Words used
| Field | Values |
|---|---|
| Priority | Must, Should, Could, Won't |
| Status | Proposed, Not started, In progress, Blocked, Done (Proposed is for stories only) |
| Size | S a few days, M one to two weeks, L more than that. A guess, not an estimate |
| Bug severity | S1 data or money lost, or system down; S2 main task fails, no way round; S3 fails with a way round; S4 minor |
| Gap category | Functional, Technical, Integration, Security, Business |
| Risk | probability 1 to 5 times impact 1 to 5 |

**Ready** to start: criteria written, priority set, dependencies known, owner named, estimated.
**Done**: code reviewed, tests pass, documents and change log updated, no open S1 or S2.

## Weekly rhythm
1. Each owner updates their rows in the same pull request as the work.
2. Run `tracker.py`; read blockers, overdue and open bugs from the dashboard.
3. Product owner sets priorities, owners, estimates (days) and due dates (`YYYY-MM-DD`) for the next work.
4. At release: fill `releases` and `deployments`, record sign-offs, update `CHANGELOG.md`.

Edit the CSV files, not the reports or the spreadsheet: changes made there are overwritten.

## About the RetailFlow data
Last updated 26 December 2026, against commit `f848efd`.
- Stories, personas, priorities, risk scores and every proposed item were written by Claude. The product owner should confirm them.
- `built_date` is the date of the commit that built the story.
- Work already built has no estimates or dates, because none were set. Open work has no owner, estimate or date yet.
- "Passing test" means an automated test covers the story, not that every acceptance criterion is proven.
- Nothing is in staging or production, and no user acceptance testing has happened.
