# Story kind: Presentations become Stories; the envelope gains scenes, sections, connections and routes Update Log

## 2026-11-24

* **Acceptance audit, milestones ticked**: every criterion checked against code and tests on c441b3e9. (1) migration `078-story-kinds.sql`; DB suites `managed-story-kinds-migration`, `managed-presentation-kinds-migration` and `managed-template-publication` green (12 of 12); the seeded-template check lives in `managed-starter-content` (not rerun here). (2) `/api/v1/story-contract`, old path 404 in `managed-template-publication`. (3) `tests/fixtures/presentations/` and `presentation-contract/` pass. (4) `docs/story-envelope.md`, `story-envelope-doc.test.mjs`. (5) one lint fixture per story code, `story-envelope.test.mjs` and `story-compile-stage.test.mjs`. (6) id stability, `story-envelope.test.mjs`. (7) id insertion byte diff, `story-ids.test.mjs`. (8) new pack check in `pack/neutral/checks/presentation-fixtures.test.mjs`: the pilot compiles to one implicit default route over its 9 shown slides in order, 6 hidden slides off the route, no sections, no connections (fails when the compiler routes hidden slides). (9) and (10) amended to the current MCP tools `find` and the `story` facade, both unit-tested. (11) the full gate is the supervisor's proof. Walk step `webPresentationWalk` green (81 s; reads "Story template"); it was never renamed `webStoryWalk`, so the verification line is amended. Unit run: 14 files, 278 tests, 0 failures. Ready to retire after the supervisor's combined proof.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).
