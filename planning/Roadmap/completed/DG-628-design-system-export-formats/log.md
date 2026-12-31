# Design system export formats Update Log

## 2026-12-31

* **Retirement check** on ccf6e810b (712888c67). Database tests in `scripts/integration/hosted-folder-design-systems.test.mjs`: "DG-628 the CSS, tokens and brand pack exports answer readers only" (HTTP and MCP, refusals for a non-reader, unknown format) and the 413 bound on a large brand pack; test on main, green in the recorded `--db all` at 497cf479b. DESIGN.md: the DG-607 export tests.
* Unit, run one file at a time on ccf6e810b, 2026-12-31, all passed: `scripts/tests/design-export.test.mjs` and the MCP export cases in `managed-mcp-design-area.test.mjs`. Each test and product file named above is unchanged since 497cf479b (`git log 497cf479b..HEAD`).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-06, DC-07. 0 moved or dropped step(s) ticked. (task board waived)

## 2026-12-20

* **Initialization**: Created roadmap item [item.md](item.md).
