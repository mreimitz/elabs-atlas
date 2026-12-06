# Search: MCP find with evidence Update Log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: milestones were never ticked after landing. Evidence: c36c9339f (find arguments and item fields per contract 3 section 5; MCP contract 4.20.0; managed-mcp.md row, guide and skill reference), fixture cases agree between HTTP and MCP in scripts/integration managed-search-ranked, token budget asserted in a unit test (log, 2026-12-01 entries). Full gate green on 2c50ae7d9 (docs/releases/0.1.0-rc.4/release-note.md, Verification limitations: the exact-tree full gate passed with no failures and stamped that tree).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-12-01

* **Statement bound (lead reading, 2026-12-01)**: contract 2, section 9 of RS-38 bounds the ranked search's own queries at 8 (the role map, the word compiler, named, body, evidence, the hits' tags, and the timeline and tag counts on a first page that asks for them). The whole find search call stays at most 34 statements. Measured with a throwaway spike over the MCP call-cost fixture: 32 for a query, 31 for words only in documents' bodies, 12 for verb catalog. The 32 are 5 call frame (transaction, policy epoch, key, person, end), 2 shared read (folder scope), 5 catalog stream, 1 part-index ready check, 7 search queries, 4 policy reads over the hits (contract 2, section 8) and 8 statements of statement-timeout bookkeeping (section 9, third point). `managed-mcp-call-cost` classifies them this way and asserts the search's own queries at most 8. The RS-38 contracts are not edited.
* **Token budget (owner decision, 2026-12-01)**: the budget counts what the evidence adds: two parts add at most 120 tokens to an item, and ten items' evidence at most 1,500. Snippets stay at most 160 characters; a part carries a directive only where it is short. Asserted in a unit test as JSON characters divided by 4, against the same items with `snippets: false`. Recorded in the MCP contract note (4.20.0) as well; the RS-38 contracts are not edited.
* **Lead answers (2026-12-01)**: folder paths on the ranked search (a small additive hunk in the read services), `withoutComments` allowed on the ranked search, the MCP fixture cases as additive cases in `managed-search-ranked`, MCP contract 4.20.0 with no API version bump. The title-pass unit cases became tier cases, because the ranked search has no title pass.

* **Default tool list budget (2026-12-01)**: the default `tools/list` is capped at 60 KB (DG-334), and main stood about 11 bytes under it. The first find text with evidence put it at 64,920 bytes. The cap stays; find's listed text was cut back instead, to 15 bytes below main's: its output schema declares the same fields as before (an item may carry more; `stage`, `hint`, `match`, `parts` and the other new fields are named in the description and documented in the skill reference), the new arguments carry descriptions of two or three words (every argument needs one), and the summary, `kind` and `limit` say less.

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
