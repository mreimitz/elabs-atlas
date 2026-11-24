# Import recipe for AI clients Update Log

## 2026-11-24

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Recipe served (milestones 1 to 3)**: `guide` (verb `write`, kind `doc`) answers `import`, a six-step recipe in `server/managed/mcp/document-guide.mjs`: MarkItDown with its format extras for Word, PowerPoint, Excel and HTML, a layout-aware converter for PDF; the heading tree rebuilt from the source's contents; tables as Markdown tables; a `source:` front matter line; pictures through `image_create` when it is offered (DG-313's tool is built and offered), otherwise left out with an `:::internal` note; then create, validate and write. The drafting steps point to it. The documents skill and its reference (`mcp/skills/atlas/references/documents.md`, Import a file) carry the same recipe. Atlas converts nothing, gains no dependency and calls no model.
* **Evaluation (milestone 4)**: a client given only the served guide imported a generated 20-page text PDF and a Word file; both results have no diagnostic and their `##` and `###` headings match the sources' contents (23 of 23, 10 of 10). The seven gaps it found are fixed in the served text. Evidence: [docs/findings/2026-11-23-import-recipe-evaluation.md](../../../../docs/findings/2026-11-23-import-recipe-evaluation.md). The hosted `document_validate` tool was not reachable from the session (401 and 502); the check ran the same inspection function offline.
* **Tests**: four new tests in `scripts/tests/managed-mcp-document-guide.test.mjs` and `scripts/tests/managed-mcp-guide.test.mjs`. With the guide, the reference and the skill reverted to main, the three that read the served text fail; restored, all pass. The fourth (a recipe-shaped document, with and without heading ids, is valid) is a contract check of the server and passes either way, by design.
* **MCP**: no tool, argument or result changes, so the contract version stays 3.21.0; the capabilities snapshot carries the document guide's new hash. Row in `docs/managed-mcp.md`.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
