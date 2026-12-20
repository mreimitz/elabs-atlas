# Design overview: ready under 1 s from fewer reads in fewer stages Update Log

## 2026-12-20

* **Initialization**: Created roadmap item [item.md](item.md).
* **Opened from DG-603's timing follow-up** (orchestrator request 2026-12-20, main `dd9c9cb56`). No dependencies. The statement target of 100 and the two waiting stages are set from DG-603's log: the area read takes 47 of about 230 statements, and DG-603's set read took the design system list from 172 to 63.
* **Bundle fix in the same commit**: on `dd9c9cb56` the bundle did not validate (PROFILE022: DG-603's log had its 2026-12-19 section above 2026-12-20), so no item could be created. The two date sections of that log were swapped, newest first; no line was added, removed or changed.
* **Design draft, before measuring** (code read on main `41066cd67`; milestone 1's bench run comes first and may change the choice). What the page waits on today: `src/design/design-area-page.tsx` marks the overview ready (`data-design-ready`) when `loadHostedDesign` (`src/design/design-source.ts`) answers. That function makes three waiting stages:
  1. `GET /api/v1/design-area` (`getDesignArea` in `server/managed/routes/personal.mjs`, `designArea` in `server/managed/read-services.mjs`). It answers with the Design root, one page of its section folders, the viewer, the defaults and the theme packages.
  2. `GET /api/v1/library?folderId=` once per section (`sectionDocuments`, up to 100 documents each), three in parallel.
  3. `GET /api/v1/documents/{documentId}/published` once per design of the section's kind, in parallel. Only the snapshot's root YAML is used.

  Each request in stages 2 and 3 opens its own transaction and pays its own setup: connection, `BEGIN`, the policy lock, the session recheck and `COMMIT`. The design proposals and the design system list are read beside the chain; the ready does not wait on them, but they share the pool and the machine.
* **Option A, recommended**: the area read answers with its sections' published designs. An opt-in query argument (working name `include=designs`) on `GET /api/v1/design-area` adds, per section, the documents of the section's kind that the caller may read. Each carries the same summary fields as the library list and its current publication's root YAML.
  - The server lists them with the same policy scan and the same per-document decision as the library list and the published read.
  - The server reads their sources in one set read, the way DG-603 reads package records (`documents.prefetchRecords`).
  - The result is one request, one transaction and one waiting stage. No statement count grows per design beyond the set read's rows.
  - A section past the read budget answers partially, with a continuation. The page then reads the rest the way it does today, so a large section stays correct, only slower.
  - Cost: an additive field and argument in the API contract and its version.
  - MCP: the design verb's `area` part is unchanged without the argument. It is an MCP argument only if milestone 1 shows agents need it; otherwise the item's `mcp: n/a` stands, with the reason recorded at landing.
* **Option B**: the library list carries sources. An opt-in `include=source` on `GET /api/v1/library` returns each listed document's current root YAML, read in one set read.
  - The result is two stages (the area read, then three lists in parallel), and no per-design requests.
  - It keeps four transactions and their setup, so it uses more statements than A.
  - It changes a general endpoint that many screens and the MCP list share, a wider surface for a single screen's need.
* **Option C, rejected**: a client-only change. Remembering the section folder IDs from the last visit would let the lists start beside the area read. It reduces neither statements nor transactions, and it shows a stale section after a section changes.
* **Boundaries for either option**: a design the separate reads refuse is refused in the combined answer too. The tests add a reader who is refused one design and compare the combined answer with the separate reads (milestone 5). Milestones 2 and 3 get their request-count and statement-count tests: one design against several, using the statement counter of `server/managed/request-cost.mjs`.
* **Next, needs a bench slot**: milestone 1 measures each request's time and statements on the walk's fixture (DG-603's numbers: the area read 52 ms with 47 statements; the chain about 230 statements). Then A and B are compared on that fixture before one is built.
