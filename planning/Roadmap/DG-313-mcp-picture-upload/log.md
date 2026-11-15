# MCP picture upload Update Log

## 2026-11-12

* **Status (ledger audit 2026-11-12 after the hosted MCP end-to-end review)**: `image_create` is built (`241404a00`, `85d7563fb`; `server/managed/mcp/image-tools.mjs`) with title, alt, caption, credit, idempotency key, data or url, the 3 MiB cap, ref and markdown answers and its rows in `docs/managed-mcp.md`. The web address route's refusals are tested (`managed-image-fetch.test.mjs`: private, loopback, link-local, metadata, DNS rebinding, every redirect hop, size, type, deadline). Not yet met, so nothing is ticked: a Markdown document's Media folder as a target (only a folder is accepted); fail-without-fix proofs for the bytes-route refusals; a recorded security review of the fetch route; a DB test that writes the new picture into a document; a hosted walk step using `image_create`; `docs/managed-mcp.md` still says no MCP tool edits stories although `story_write` exists.

## 2026-11-04

* **Initialization**: Created roadmap item [item.md](item.md).
