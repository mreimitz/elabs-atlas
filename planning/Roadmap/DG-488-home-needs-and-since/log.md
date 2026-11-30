# Home reads: what needs you and what changed since your last visit Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-11-30 — owner approves the home-mark exclusion

The owner approved (2026-11-30, asked by the lead and relayed by the supervisor) that `markHomeSeen` stays browser-only: no MCP verb moves the Home last-visit mark, and the inbox verb `since` reads without moving it. The `home-mark` entry in `x-managed-mcp.exclusions` now cites the owner decision instead of an item decision; `docs/managed-mcp.md` and `docs/managed-platform-contract.md` say the same. The item's `mcp:` field stays `"in-item"`: the two reads reach MCP in this item, and the field's format has no room for a partial exclusion, which the contract records.

## 2026-11-30 — landing numbers

The supervisor reserved the landing numbers: migration 118 (`118-home-visits.sql`, `SUPPORTED_SCHEMA_VERSION` 118) and platform contract 1.44.0, because 115 to 117 and 1.41.0 to 1.43.0 belong to other branches that land first. Tool contract stays 4.19.0. Following the DG-399 precedent, `info.version` stays the highest landed version and the history comments record 1.44.0.
