# Editable document design parts Update Log

## 2026-11-20

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 1 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Scope**: owner decision 2026-10-26: page design editing and adding pictures follow in a later release; not release-holding. Page design editing means fonts, colours, headers and footers; adding pictures means adding a new picture to a design. This item stays active for them.
* **Acceptance criteria (open gaps)**: each is proven by the named test or walk check. (A1) Migration 050 adds an append-only log of added and retired pieces and a permanent per-tenant seed marker; a tenant's shipped pieces are seeded once, and a retired shipped piece stays retired after a restart, a re-seed or a later release (DB suite `--design-changes-only`). (A2) `POST /api/catalog/design/piece {name, data}` adds a piece with its own SVG or PNG (201, slug from the name; 409 for a taken name, retired ones included); `POST /api/catalog/design/retire {slug}` retires one (404 when there is none); `POST /api/catalog/design/undo {target: "piece"}` takes either back; all three answer 403 to a non-administrator and change the state at once; an added piece's picture can be replaced, undone and restored to the picture it was added with (DB suite). (A3) `GET /api/catalog/design` lists `added` and `retired`; `/api/catalog/all` `design` and the MCP `catalog_search` / `catalog_get` answer the current pieces: a retired one is left out, an added one is listed, a replaced one's `src` is the stored picture (DB suite, MCP unit test). (A4) A document naming a retired or unknown piece draws nothing and shows the existing "no design piece" warning in its problems list and on the editor's artwork chip (unit test on the client problems list; walk). (A5) Design art named in an illustration or a document's body (`art: design/<slug>`) is drawn from the current picture in every view, through the same resolver the Pages view and the PDF use (unit test: `artUrl` follows the resolver). (A6) The Catalog's Document artwork folder offers an administrator Add piece and, per piece, Retire, next to Replace, Undo and Restore original; a retired piece shows to an administrator only, marked Retired, with Undo; a reader sees neither (walk Step 21s2). (A7) Walk Step 21s2 also checks that a whitepaper's Pages view draws a replaced piece's stored picture, an added piece is listed, a retired piece leaves the Insert list and its document is flagged.
* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); the two ticked milestones hold; four stay open; see "Open gaps (audit 2026-10-26)".

## 2026-10-19

* **Initialization**: Created roadmap item [item.md](item.md).
