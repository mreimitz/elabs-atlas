# Hosted read cost counters and statement budgets Update Log

## 2026-11-09

* **Live step moved**: The one-day production reading moved to DG-123. The live image has no counter fields yet, so the reading cannot exist before a release carries them. A read-only run of the query's shape on 2026-11-09 reached the live Log Analytics workspace and found no line with counters. The same run's p95 duration per route, for later comparison: catalog-all 5363 ms, stats-views 3114, documents-visit 1727, shared-list 1715, public-get 1677, projects-get 1398, projects-list 1260.
* **Checks**: `pnpm gate` passed in the worktree in 63 s at the landed tree. `managed-statement-budget` passed 6 of 6 at that tree. With only the log fields removed from `server/managed/app.mjs` (at an earlier head of the suite), 5 of 6 failed. Full gate, all DB suites and the walk were not run; they belong to the test supervisor on merged main.
* **Delivery**: The `request-complete` line now carries `dbStatements` and `dbMs`, counted per request in `server/managed/postgres.mjs` through the new `server/managed/request-cost.mjs`, with no change to SQL, statement order, locks or the policy epoch. `docs/managed-server.md` explains the fields and carries the Log Analytics query. The new DB suite `managed-statement-budget` measures 14 route rows on a seeded workspace of at least 190 folders and 100 documents, and fails when a route exceeds its ceiling. RS-28's targets are recorded in the suite and not enforced until DG-337.
* **Baseline**: Measured over real HTTP as an employee who is no administrator, highest of three reads, on the suite's seed. Two consecutive suite runs gave identical counts. Each ceiling is the count plus the larger of 3 and 5 % rounded up. "RS-28" is the first local measurement in [the research note](../../../Research/RS-28-hosted-read-path-concept/notes/2026-11-08-measurements-and-code-map.md), on a different workspace and with real sign-in.

| Route | RS-28 | Measured | Ceiling | Target |
|-------|------:|---------:|--------:|-------:|
| `GET /api/v1/personal` | 53 | 210 | 221 | 8 |
| `GET /api/v1/public` | 55 | 268 | 282 | 8 |
| `GET /api/v1/shared` | 76 | 152 | 160 | 8 |
| `GET /api/v1/catalog-area` | 34 | 70 | 74 | 8 |
| `GET /api/v1/documents`, shared drafts in one folder, 25 items | 145 | 34 | 37 | 10 |
| `GET /api/v1/documents`, mine in one folder, 25 items | 145 | 35 | 38 | 10 |
| `GET /api/v1/documents`, shared drafts, no folder, 25 items in 25 folders | 145 | 29 | 32 | 10 |
| `GET /api/v1/projects` | 114 | 250 | 263 | 10 |
| `GET /api/v1/projects/{id}` | 284 | 242 | 255 | 20 |
| `GET /api/v1/documents/{id}`, three folders deep with a pinned dependency | 50-87 | 63 | 67 | 8 |
| `GET /api/v1/documents/{id}/revisions/{rid}`, same document | 97-171 | 126 | 133 | 12 |
| lock read, same document | 102-175 | 128 | 135 | 10 |
| `GET /api/v1/stats/views`, 100 ids, all readable | 188 | 3004 | 3155 | 6 |
| `GET /api/catalog/all`, cold, 50 seeded parts (warm: 17) | 231 | 27 | 30 | 10 |

* **Differences from RS-28**: Not explained and carried to DG-337. The document lists cost 29 to 35 statements against RS-28's 145, and spreading the page over 25 folders does not raise the count, so the seed's folder spread is ruled out. `catalog/all` costs 27 against 231, while its production p95 is about 5.4 s, which 27 statements at 2.2 ms do not explain; that route may hold cost other than statements. The areas and the project list cost 2 to 5 times RS-28, with more child folders on this seed than on RS-28's workspace; the causes were not traced route by route. `stats/views` costs about 30 statements per id when all 100 ids are readable, 16 times RS-28.
* **What the numbers leave out**: `identity.authenticate` is stubbed in the suite, so every count excludes the real identity transaction (at least 5 statements, plus a session touch when due). Production's line reads above the suite on every request. Decide in DG-337 whether the targets include that transaction. Public projects in the seed carry no related references; the project page row is measured on a personal project with four related pages.
* **Found on the way, not changed**: a static file GET that the client closes after the last byte can end with `close` and no `finish`, so it writes no `request-complete` line. The reviewer reproduced this under load, on code this item did not change. `docs/managed-server.md` states it; the tests use HEAD or a JSON route.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 3 milestone(s) ticked. (task board waived)

## 2026-11-08

* **Initialization**: Created roadmap item [item.md](item.md).
