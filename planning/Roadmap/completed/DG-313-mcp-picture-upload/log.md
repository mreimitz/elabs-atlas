# MCP picture upload Update Log

## 2026-11-24

* **Delivery (all four milestones met; retirement waits for the combined proof on main)**: tool contract `4.6.0` (DG-313 changes descriptions only; still 152 tools).
  - *Contract:* `image_create`'s description now routes a new picture to a product (gallery, default), a Markdown document (insert the returned markdown with `document_write`) and a story (an image scene `{type: image, ref: ws/<documentId>, alt}` written with `story` verb `write`); the `story` guide's scene kinds say the same. The server instructions are unchanged.
  - *Deviation:* a Markdown document's Media is not an `image_create` target. Since DG-335 the `media` facade's verb `upload` files a picture there, from `data` or `url`, with the same checks and the same download limits. `image_create` names it rather than duplicating it. `docs/managed-mcp.md` (Pictures) says so and no longer claims that no MCP tool edits stories.
  - *Bytes route:* the DB suite `managed-mcp-image-create` refuses a declared type that is not the bytes' type, data over the decoded cap (`invalid-request`), and a body one byte over the tool's cap (`request-too-large` with `limitBytes`); none of them writes anything. A Reader of the folder is refused before anything is stored or fetched.
  - *Fail-without-fix proofs:* each of these mutations turned the suite red, and the restored tree is green.
    - Mutation A (the content check and both size checks on `data` removed) fails the declared-type, oversized and wrong-type-download subtests.
    - Mutation B (the tool body cap raised) fails the oversized subtest (`invalid-request` instead of `request-too-large`).
    - Mutation C (`authorizeCreate` removed from `addImage`) fails the Reader subtest (one download made).
  - *Web address route:* the security review is `docs/findings/2026-11-24-picture-fetch-security-review.md`. Verdict: no finding holds the feature. Two Low findings (the audit keeps the full address; the limits are per process) are accepted.
  - *Use everywhere:* the product, project and document guides already name `image_create`; the story guide now does too. The DB suite uploads a picture and sets it in a product gallery, and writes a new picture into a Markdown document with `document_write`. The hosted walk step `mcpPictureDocumentWalk` (step 21t8c) adds a picture over MCP, writes it into a document and checks it shows in the reader in both themes.
  - *Checks run (no `pnpm gate`, owner decision 2026-11-24):*
    - `node --test` on the 13 changed or reached unit files: 267 of 267 passing.
    - DB suite `managed-mcp-image-create`: 9 of 9 passing.
    - `pnpm gate --walk -- --only mcpPictureDocumentWalk`: green.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-12

* **Status (ledger audit 2026-11-12 after the hosted MCP end-to-end review)**: `image_create` is built (`241404a00`, `85d7563fb`; `server/managed/mcp/image-tools.mjs`) with title, alt, caption, credit, idempotency key, data or url, the 3 MiB cap, ref and markdown answers and its rows in `docs/managed-mcp.md`. The web address route's refusals are tested (`managed-image-fetch.test.mjs`: private, loopback, link-local, metadata, DNS rebinding, every redirect hop, size, type, deadline). Not yet met, so nothing is ticked: a Markdown document's Media folder as a target (only a folder is accepted); fail-without-fix proofs for the bytes-route refusals; a recorded security review of the fetch route; a DB test that writes the new picture into a document; a hosted walk step using `image_create`; `docs/managed-mcp.md` still says no MCP tool edits stories although `story_write` exists.

## 2026-11-04

* **Initialization**: Created roadmap item [item.md](item.md).
