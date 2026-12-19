# MCP tools, `spec_guide kind presentation`, authoring skill Update Log

## 2026-12-19

* **The story facade gains DG-228's template version operations (contract 5.16.0; API 1.114.0, both set at landing)**: the `story` tool now offers the verbs template-panel, template-migration, publication-contract, proposal-contract and template-review (reads) and review-stories (the author's one-time choice of review stories, a write), each calling the method its HTTP route calls, as the person, so the route's permission checks hold. The `story-templates` planned exclusion in the contract is removed. Checks: `managed-story-tools.test.mjs` (costs, write hints, arguments, answers validated against the output schema, refusals mapped as the routes map them); `managed-template-proposal-review` DB suite, where a reader who is not the proposal's author is refused forbidden over MCP with nothing written, and fails with `invalid-request` when the verbs are reverted; `managed-contract`, `managed-authoring-capabilities` (fixture regenerated), `managed-mcp-surface`, `managed-mcp-guide-size`, `mcp-planned-items`, `pnpm mcp:reference --check`, `pnpm words:check`.
* **Milestone 6 recorded under DG-456**: the 2026-11-23 entry names DG-123 as pilot acceptance; that step now sits with DG-456 (pilot acceptance), as the milestone already says. The commit `ae9cd25e8` cited in the 2026-11-12 entry is not in this repository's history; the facade landed in `4cd21adfc`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 1 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Milestone 5 met: the story facade (contract 4.0.0, a breaking change with no alias)**: one `story` tool with the verbs contract, read, create, from-document, write, validate and render replaces the six `story_*` tools, which are removed in the same change; the contract history names the break. The verb is spelled `from-document`, not `from_document`, because the facade convention allows only lower-case letters and hyphens in a verb name. Each verb has its own output schema, weight and write hint; the public-folder guard applies per verb (write saves, create and from-document create, validate checks a create). `facades.offered` lists `story` (`managed-contract.test.mjs`); the story fixtures, write parity and render tests run through the facade (`managed-story-tools`, `managed-story-write-parity`, `managed-story-render-tool`, `managed-story-render-image` tests); from-document has its own fixture (`tests/fixtures/stories/from-document/`, `story-from-document.test.mjs`) and a tool test (`managed-story-tools.test.mjs`); calling an old name answers "Unknown tool." (`managed-mcp.test.mjs`). The story guide, the stories skill and the docs name only `story`.
* **Milestone 6 moved to DG-123 (pilot acceptance)**: drafting the pilot's slides 1 to 5 with a Claude session needs a live client, which only the owner can run (supervisor, 2026-11-23). DG-123's item file is not in this checkout, so the step is recorded here. The item is ready to retire once the gates on this change are green.

## 2026-11-12

* **Milestones 1 to 4 met, built with the story track (contract 1.33.0, `ae9cd25e8`) (ledger audit 2026-11-12 after the hosted MCP end-to-end review)**: validate on every fixture (`story-validation.test.mjs`, expected.json), operations byte-exact and text/operation parity (`managed-story-write-parity.test.mjs`; reader refused in `managed-story-create.test.mjs`), render with a sealed link (`managed-story-render-tool.test.mjs`, `managed-render-grant.test.mjs`), guide examples parser-checked (`managed-mcp-story-guide.test.mjs`). `spec_guide kind story` is now `guide` with kind story (contract 3.0.0); title updated. Open: the 2026-11-08 `story` facade with its from_document verb (new milestone; `story_from_document` was never built) and the recorded Claude session (journey 9).

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
