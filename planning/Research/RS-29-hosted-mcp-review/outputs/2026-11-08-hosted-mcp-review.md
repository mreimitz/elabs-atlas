---
type: "Research Output"
title: "Hosted MCP review: findings, capability gap and parity workflow"
description: "Read-only review of the hosted MCP server at commit 92062634d: ten ranked findings with evidence (surface size and first-call cost, Markdown bodies absent from the search index, kind filter applied after paging, the slowest call recommended first, three failures behind one error code, DB chattiness, thin descriptions, 114 of 218 contract operations unreachable, no skill delivered to users, no process hook), 14 days of production telemetry, stories readiness, two surface-shape options, and the nine process hooks that keep MCP part of every feature."
tags: ["research", "output", "RS-29"]
timestamp: "2026-12-19T13:12:05Z"
status: "review"
---

# Hosted MCP review: findings, capability gap and parity workflow

Date: 2026-11-08. Repository at commit 92062634d (main). Read-only: no file in the repository was changed, no gate or test was run, no release touched.

## 0. Scope, method, and what this is not

The owner asked for an analysis of the hosted MCP server (`POST /mcp`, personal API keys, acting as the person): weaknesses, blind spots, poorly explained properties, the gap between what the UI can do and what MCP can do, why search is slow and references are not found, why the skills do not get good output, and a workflow that keeps MCP part of every feature.

Evidence comes from four sources:

1. Code audit of `server/managed/mcp/` (127 tools), `server/managed/*-services.mjs`, `src/spec/search-fields.ts`, the contract `schema/managed-api.v1.json`, `docs/managed-mcp.md`, `mcp/skills/`, and the instruction package in `.claude/`. Five delegated read-only audits (tool surface; search and references; UI-vs-MCP gap; skills and guidance; process) plus my own spot checks of their headline claims (section 10 lists what I re-verified myself).
2. Production telemetry, 14 days to 2026-11-07, from Log Analytics (`mcp-call` joined to `request-complete` on `requestId`).
3. Git history since 2026-09-01 and per-item commit footprints.
4. The planning bundle (roadmap items, run logs, findings, owner decisions).

Not possible this session: a live call against the hosted server (both configured Atlas MCP clients failed to connect: one 401, one 502). Tool lists, schemas and instruction text were produced by loading the registry in Node with stub adapters, which gives byte-identical `tools/list` output but no latency or result data. Token counts are estimates (chars/4), about ±15 %.

## 1. The ten findings that matter most

Ranked by the damage they do to an LLM client's output quality, with the fix direction.

| # | Finding | Evidence | Direction |
|---|---|---|---|
| 1 | **The surface is too big to use well.** 127 flat tools; `tools/list` is about 246 KB (about 61,000 tokens); the first call stack (list + instructions + first `workspace_tree`) costs about 82,000 tokens before any work. No grouping, scoping, pagination or resources. | registry load; `instructionsFor` 19,986 of 20,000 chars | Fewer, parametrised entry tools plus server-side guides; scoped tool groups (section 8, option A/B) |
| 2 | **Markdown documents are title-only in search.** The search index parses every document as YAML; a Markdown body yields no fields, so `::include`/`::section` targets are found only by title. This is the direct cause of "references are not found". | `src/spec/search-fields.ts:161-198` (`parseDocument(text).toJS()`, catch returns `{description:"",boxes:[]}`); DC-08 doc confirms | Index Markdown body, headings and `{#s-…}` ids as their own fields |
| 3 | **`reference_search` filters by kind after paging and reaches the catalog last.** A page of 20 diagram hits with `want:"include"` returns `items: []` plus a cursor; most clients read that as "not found". Catalog entries appear only after all document phases are exhausted; catalog matching is whole-string substring, unranked. | `server/managed/mcp/document-tools.mjs:645-652, 700-714` | Push `kinds` into the SQL candidate query; run the catalog phase on page one; rank |
| 4 | **The recommended first step is the slowest call.** Instructions say "start with `workspace_tree`"; in production its p50 is about 11 s, i.e. it hits the call budget and returns `timed-out` or `complete:false`. `component_list` behaves the same. | telemetry 14 d; `TREE_BUDGET_MS` 8000, `MCP_CALL_BUDGET_MS` 11000 | Cheap, indexed discovery (`document_find` by kind/title via pg_trgm); stop recommending a full walk |
| 5 | **Three different failures share one error.** Rate limiting, the read-budget (`folderMembers` 1000, re-charged per load and carried across loads in one request), and image download limits all surface as `capacity-exceeded` "retry later or narrow". Clients retry into the same failure. `image_create` fails 22 % of the time this way. | `errors.mjs:212`; `facts.mjs:659-662`; `service-context.mjs:291-318`; repro `managed-facts-reads.test.mjs:515-540` | Separate codes with distinct advice; charge distinct folders once per request |
| 6 | **Writes take 6–9 s at p50 and read-type calls 1–3 s because of DB chattiness.** Shared reads were batched on 2026-11-03 (release 1.261103.140001) but latency did not improve afterwards; the "API key once per request" fix exists only on a worktree branch (`eab6eb186`, not on main). Several tools open 2–3 read transactions, each re-checking the key. | `managed-mcp-call-cost.test.mjs` caps 350–470 statements; 2.2 ms/statement private endpoint; `service-context.mjs:90-117` | Land the once-per-request recheck; one transaction per tool; cache folder roles per policy epoch |
| 7 | **Descriptions and examples are thin.** 41 tools score 1/5 or less on description quality (one sentence, no example, no error list); only 8 tools carry an input example; the same authoring rules are shipped three times (`AUTHORING_RULES`, `HOSTED_AUTHORING_RULES`, `DIALECT_GUIDE`) and the only quality test is "description longer than 20 characters". | descriptions audit; `managed-mcp.test.mjs:1763` | Description contract (purpose, when-not, example, errors) enforced by test; de-duplicate rules |
| 8 | **The UI can do 114 of 218 operations that MCP cannot.** Families with zero MCP coverage: stories/presentations, locks, inbox, media, history digest and compare, exports, deleted folders, feedback, watch/activity, link info, imports. Projects, comments, proposals, admin are partial. | contract `x-managed-mcp.tools[].operations` vs `paths[*].operationId` (my script, reproduced) | Coverage test with an explicit, owner-signed exclusion list |
| 9 | **Users receive no skill.** The settings tab offers connection snippets only; the five canonical skills in `mcp/skills/` are installed by hand, versioned 1.0.0, untied to the tool contract (1.31.0) and to the server build; they still teach local-mode idioms (browser, sketches) that Claude Desktop or ChatGPT cannot follow. No end-to-end hosted worked example exists anywhere. | `src/settings/mcp-tab.tsx` (0 mentions of "skill"); `mcp/README.md`; `authoring-package.json` | Serve the guide from the server (always current) and link it from the tab; test skills name hosted tools |
| 10 | **Nothing in the process requires MCP.** No rule, roadmap template field, reviewer check or gate asks "does this feature reach MCP?". The UI has such a sentence (`one-hosted-ui.md:12`); MCP has none. History shows the consequence: capability items ship with zero MCP commits and MCP arrives later as its own item (DG-82, 112, 144, 211, 227, 313, 314). | section 7 | Mirror the UI rule; item template field validated by the OKF tool; coverage test; reviewer checklist (section 8) |

Stories (section 6) will add seven tools and a new kind on top of this; without the fixes above they inherit every problem and the refusal text already names tools that do not exist (`presentation_read`/`presentation_write`).

## 2. Tool surface

### 2.1 Size and cost

- 127 tools, 2 prompts (`author-diagram`, `fill-catalog`), 0 resources, 0 completions, no `outputSchema`, no progress or logging notifications. Stateless JSON-RPC over HTTP; dual era (`initialize` and `server/discover`).
- `tools/list` about 246 KB; about 61,500 tokens. Shared schema fragments (`expectedRevisionId`, `etag`, folder/selection objects, `dependencySelections`) are inlined per tool because the test forbids `$ref`, which multiplies the size.
- `initialize` instructions: 19,986 of a 20,000-character cap (about 5,000 tokens). Comments in `protocol.mjs:155-245` record sentences deleted to stay under budget for DG-256, DG-258, DG-260 and DG-315: the cap is already forcing guidance out.
- Growth: 2026-10-04 about 41 tools / 100 KB in `server/managed/mcp/`; 2026-11-07 about 125 tools / 580 KB. Commits since 2026-09-01 touching `server/managed/mcp`: about 150–160; `src/`: about 1,200–1,400.

### 2.2 Quality

- 41 tools with a one-line description and no example or error list; 8 tools with an input example (`diagram_create`, `document_write`, and a handful more).
- Overlapping tools with different vocabularies: `document_read` / `document_read_flattened` / `diagram_read` / `catalog_get` / `component_*` each spell identifiers differently (`documentId`, `id`, `ref`, `name`, `path`); `want` values differ from `kind` values; `view` names (`mine`, `shared-drafts`, `library`) appear in some listings and not others.
- Errors are generic: `conflict`, `capacity-exceeded`, `unavailable`, `invalid-argument`, with one sentence each and no pointer to the tool that would resolve the situation. `diagram_move` fails 24 % of the time with `conflict`, which suggests clients cannot tell what to re-read.
- Guidance is spread across four places that drift from each other: `initialize` instructions, `spec_guide` kind guides, `authoring_capabilities`, and the shipped skills. Stale statements found: prompts header, `diagram_kinds` versus starters, illustration builder text, `profiles.md`, contract 1.23.0 in DG-303 versus 1.31.0 live.

### 2.3 Blind spots in the protocol surface

- No `outputSchema`: clients cannot plan on result shapes; results are described only in `docs/managed-mcp.md`.
- No resources: a client cannot read "the current document" or "the catalog" as a resource and must call tools, paying weights.
- Unknown JSON-RPC methods are logged as `method: "other"` (`protocol.mjs:712`): 114 such calls in 14 days are unidentifiable (likely `resources/list`, `notifications/initialized`, `completion/complete` from clients that assume them).
- A `timed-out` answer does not stop the work (`protocol.mjs:243-249`); the client retries and fills in-flight slots (observed: a proxy resent `component_list` 18 times).

## 3. Production telemetry, 14 days to 2026-11-07

- About 3,636 tool calls, dominated by bursts from single users (the pattern of an agent loop, not of many people).
- 58 of 127 tools were called at least once; 69 were never called.
- Slowest by p50: `workspace_tree` and `component_list` about 11 s (the call budget); `diagram_write` and `product_*_set` 6–9 s; `document_read` 1–3 s.
- Error share: `image_create` 22 % (`capacity-exceeded`), `diagram_move` 24 % (`conflict`).
- Finding tools are under-used relative to reading: `reference_search` 95 calls against `document_read` 784; `spec_guide` 31 against 337 diagram create/write calls. The guidance that exists is not being reached.
- Latency did not improve after the 2026-11-03 batching fix; the Nov 4–7 window was slower. The fix reduced statements (workspace_tree 722 to 323) but each call still runs 300–470 statements at about 2.2 ms, before policy CPU.

## 4. Search and references (why "references are not found" and "search is slow")

Root causes, in order:

1. Markdown bodies not indexed (finding 2). Heading ids `{#s-xxx}` are generated server-side at save and never indexed, so a section cannot be found by its heading text.
2. `want` filter after paging; empty pages with cursors (finding 3).
3. Catalog phase last and unranked; whole-query substring ("data gateway" matches, "gateway data" does not); the cursor is a SHA-256 of the whole catalog, so a catalog publish mid-pagination returns `conflict`.
4. Per-folder policy evaluation on every search: `folderRoles` loads facts for every visible folder (up to 5,000) per call, no cross-request reuse (`read-services.mjs:555-571`).
5. Full-scan fallback still live and silent: when the index backfill is incomplete, when there are more than 5,000 folders, or more than 16 words, every document becomes a candidate and is matched in JS; the client sees a 12 s tail with no flag (`read-services.mjs:1887-1906`).
6. Comment hits are computed and then discarded by `reference_search` (`document-tools.mjs:702`).
7. Unresolved-reference errors never name the offending `ref` nor the tool that would find it; "does not exist" and "no access" collapse into the same `restricted` answer (`document-resolution.mjs:61-64`); `::catalog` refs are not checked at save and fail only at render as "[Part not available.]".
8. `component_list` and `component_matches` walk up to 30 listing pages and re-read every shown component (N+1), then filter by title in JS.
9. The MCP search is strictly weaker than the UI's: the UI reads up to 4 pages of 50 plus a title-only pass of 10 pages and ranks client-side; MCP reads one page of 20 (max 50), unranked, with no title pass.
10. No test asserts search quality (ranking, title hits, empty-page behaviour, catalog reachability, Markdown body hits) or search latency.

## 5. UI versus MCP: the capability gap

From the contract: 218 operationIds, 104 referenced by at least one tool, 114 by none. By family (covered/total): documents 29/60, admin 7/28, folders 12/19, comments 3/7, proposals 6/10, projects 9/13, me 0/11; zero coverage for feedback, deleted folders, exports, presentation contract, link info, references read, view stats, audit. Fully covered: shared arrangement 7/7, folder publications 6/6, tags 1/1, deleted documents 2/2; products 10/11.

Missing in practice for an LLM client: stories, media CRUD, full-text search with ranking, people lookup, locks (MCP sees `locked` 409 but cannot acquire or request a takeover), inbox and notifications, history digest and compare, exports, deleted folders, structural catalog and design writes, project contributors and owner, comment suggestion accept/reject.

Owner exclusions already on record: announcements (2026-11-03), Markdown folder import (2026-10-27, "only if the owner asks"), sharing emails over MCP. These should be the seed of an explicit exclusion list in the contract so that a coverage test can tell "excluded on purpose" from "forgotten".

## 6. Stories readiness

- DG-227 is planned, unbriefed, P1, M (3 days), depends on DG-221/223/226 and (amendment S23) DG-287/288. It adds `story_contract/read/create/write/validate/render/from_document` and `spec_guide kind story`. The studio item DG-293 binds the UI to MCP parity ("the studio must not grow an operation MCP cannot perform"), yet the delivery order places DG-227 after the studio and the sections item.
- Today's server already refers to tools that do not exist: `errors.mjs:63-69` and `documents.mjs:48,112` name `presentation_read`/`presentation_write`; `authoring_capabilities` overstates story support; the skill's routing table says "No shipped story specialist" and a test pins that sentence.
- Two owner questions in DG-227 are open (native scene render; house-rules story part).
- Risk: seven more tools on a flat list of 127 push `tools/list` toward 270 KB and the instructions cap forces another round of deleted guidance. Stories should land on the reshaped surface (section 8, option A or B), not on the current one.

## 7. Why MCP drifts: the process has no hook

What the instruction package requires today:

- The only sentence obliging an MCP update is `.claude/rules/local-api-and-mcp.md:17` ("update `mcp/README.md` and affected tool tests when changing a tool name, arguments, result or error shape") and it is scoped to the retiring local server and triggers only on a change to an existing tool.
- `.claude/rules/one-hosted-ui.md:12` ("Every new user-visible hosted feature adds a check to `managed-e2e-browser.mjs`") is the model sentence; MCP has no analogue in `CLAUDE.md`, `managed-server.md` or `platform-plan.md`.
- The roadmap item template has Goal, Why, Milestones, Linked research; no MCP or definition-of-done field. The OKF validator checks a section only for Documentation subjects (`okf.py:552-575`), so the mechanism exists but is unused for items.
- `wp-reviewer.md` has five checks, none about MCP; the `next-wp` implementer and reviewer briefs never say "MCP"; the seam list names the contract and `app.mjs` but not the tool registry.
- Tests enforce consistency only once a tool exists: tools/list equals the documented table; every input validated; instructions under 20,000 chars; contract version pinned (`1.31.0`). Nothing compares route families to tools, nothing checks hosted skills against the 127 tools, nothing checks description quality beyond length.
- Three version numbers, no test joins them: contract 1.31.0; package 1.0.0; `authoring_capabilities` contract 1.0.0.
- The planning bundle is outside the gate graph, so an item edit cannot select a test; only `pnpm planning:check` and the planning hook can enforce an item field.
- Stale policy contradicts the live state and would undercut any new rule: `PRODUCT.md:72,125`, `plans/execution-guidance.md:27`, `plans/current.md:24` say MCP is optional/off; RS-22 §8 says the skill is "served to every LLM client" (it is not served).

History confirms the pattern: MCP lands inside an item only when the item's brief named the tools (DG-180/181, DG-300, DG-315, DG-319, RS-22 §8); otherwise zero MCP commits and a later dedicated item. One recorded reviewer catch of MCP drift exists (run 2026-10-24-2, DG-221-B, contract version not bumped).

## 8. Proposed workflow and design options

### 8.1 Surface shape (design decision, two material options)

**Option A: scoped tool groups on the current registry.** Keep one tool per operation but expose `tools/list` by group (`core`, `documents`, `diagrams`, `catalog`, `projects`, `products`, `comments`, `admin`, later `stories`), selected by a connection parameter (query string or header) or by a `tools_enable` meta tool, with `core` (about 15 tools) as default. Shared fragments move to `$defs` inside each schema (allowed by MCP; the test's `$ref` ban would be lifted for intra-schema refs).
- Pro: no tool renames, no client-visible behaviour change for existing names, incremental.
- Con: 127 descriptions still need writing; a client that enables everything is back to 246 KB; groups add one more concept to explain.

**Option B: facade tools with a verb parameter.** Collapse families into about 25 entry tools: `document(op=read|write|validate|flatten|history…)`, `diagram(op=…)`, `catalog(op=…)`, `folder(op=…)`, `find(kind=…, query)`, `guide(kind, topic)`. Each facade carries one rich description with examples per `op`; `outputSchema` per op.
- Pro: `tools/list` drops to roughly 40–60 KB; one place per family for description, examples and errors; stories become `story(op=…)`, one tool; instructions cap stops binding.
- Con: a major contract change (renames) that needs the same review as an HTTP contract change; `annotations` (readOnly/destructive) become per-op and some clients read them per tool; a migration period with both surfaces.

Recommendation: B for the new entry points (`find`, `guide`, `story`) immediately, and A as the bridge for existing tools, with a deprecation calendar to fold them into facades. Either way, the first-call cost target should be written down (for example: `tools/list` under 60 KB, instructions under 8,000 chars, first useful result within 3 round trips).

### 8.2 Finding things (fix before stories)

1. Index Markdown body, headings and heading ids as fields; add a title-only pass to `reference_search`; return `indexed:false` when the fallback path runs.
2. Push `kinds` into the SQL candidate query; run the catalog phase on page one; rank exact name/label > alias > tag > body; return the first 20 ranked across phases.
3. A `document_find` (or `find`) tool: kind + title/path substring over the trigram index, folder path included, weight 1. Replace "start with `workspace_tree`" with "start with `find`".
4. Reference errors name the literal `ref`, the directive index and the finder to call; distinguish unknown-id from unreadable where policy permits.

### 8.3 Cost and limits

1. Land the once-per-request API-key recheck (currently only on a worktree branch) after review.
2. Charge `folderMembers` once per distinct folder per request; give read-budget refusals their own code (`read-budget`) with specific advice; keep `capacity-exceeded` for the limiter with `Retry-After`.
3. Cache the folder-role map per (actor, policy epoch) for a short process TTL.
4. Add statement caps for `reference_search`, `catalog_search`, `document_read`, `document_read_flattened`, `component_list` to `managed-mcp-call-cost.test.mjs`.
5. Cancel work on `timed-out` (abort signal through the service context) so retries do not pile up.

### 8.4 Guidance

1. One source: generate the hosted skill text and the `docs/managed-mcp.md` tool table from the registry (descriptions, examples, errors live next to the tool). The `initialize` instructions become a short router ("call `guide` for X"), and `guide`/`spec_guide` serves the long text per kind, always current, no cap pressure.
2. Serve the skill: `GET /mcp/skill` (or inside `authoring_capabilities`) returns the current skill package; the settings tab links it with its version; `authoring_capabilities` reports contract version, skill version and server build together.
3. Rewrite the skills for the hosted reality: no browser, no sketches; one end-to-end worked example per kind (find, read, write, validate, render, publish-or-propose) with real argument names; a "when the UI does it and MCP does not" table generated from the exclusion list.
4. De-duplicate `AUTHORING_RULES` / `HOSTED_AUTHORING_RULES` / `DIALECT_GUIDE` into one text with a hosted flag.

### 8.5 Process hooks (the workflow that keeps MCP current)

Each hook names the file that carries it and the mechanism that enforces it.

| Hook | Carrier | Enforcement |
|---|---|---|
| Rule sentence, always loaded: "Every new hosted capability either reaches MCP (tool or argument, documented row, skill reference, contract version bump) in the same item, or records an owner exclusion in the contract." | `.claude/CLAUDE.md` Working agreement; path-scoped copy in `.claude/rules/managed-server.md` | Instruction package lint |
| Roadmap item field `mcp:` (one of `in-item`, `follow-up DG-NN`, `excluded: <reason, owner decision date>`) | `.claude/okf/templates/roadmap-item.md.tmpl`, `.claude/commands/new-roadmap.md` asks the question | `okf.py` validator rule (pattern of PROFILE039) via planning hook and `pnpm planning:check` |
| Coverage test: every `x-status: implemented` operationId is referenced by a tool or listed in `x-managed-mcp.exclusions` with a reason | `scripts/tests/managed-contract.test.mjs` (pattern of the route-completeness test at :193) | Gate: selected whenever the contract or a route changes |
| Hosted skill-names-every-tool test, and skill version equals contract version | new `scripts/tests/managed-mcp-skills.test.mjs` (port of `mcp-guidance.test.mjs:393`) | Gate graph already follows `.md` literals |
| Description contract test: purpose sentence, at least one example, error list, no stale tool names, length bounds; `tools/list` size budget; instructions budget lowered as text moves to `guide` | `scripts/tests/managed-mcp.test.mjs` | Gate |
| Reviewer checklist item: "MCP disposition recorded and tested" | `.claude/agents/wp-reviewer.md`; `next-wp` implementer and reviewer briefs; seam list adds `server/managed/mcp/tools.mjs`, `docs/managed-mcp.md`, `mcp/skills/` | next-wp review loop |
| Retirement: `/complete-roadmap` refuses when `mcp:` is unset or `follow-up` names no existing item | `.claude/commands/complete-roadmap.md`, `okf.py` | Command |
| Telemetry review once per release: top-10 slow tools, error share per tool, unused tools, `method: other` count | `planning/runs/` run-log template gains an "MCP telemetry" line; a saved Log Analytics query in `docs/managed-mcp.md` | Release skill step |
| Stale policy clean-up: say MCP is on by default and the skill is served (once it is) | `PRODUCT.md`, `plans/current.md`, `plans/execution-guidance.md`, RS-22 §8 | One-time edit |

Two options for where the "MCP disposition" is decided:

- **At intake (recommended):** `/new-roadmap` asks the MCP question; the item cannot be created without an answer; next-wp inherits it as an acceptance criterion automatically. Cost: one more intake question; benefit: MCP is designed with the feature, which is what the owner asked for.
- **At review:** the reviewer checks MCP coverage on the branch. Cheaper to introduce, but it catches the gap after the work is built, which recreates today's "MCP later as its own item" pattern.

### 8.6 Suggested order

1. Process hooks (8.5) and stale-text clean-up: small, unblock everything else, no runtime risk.
2. Finding (8.2) and the error split (8.3 item 2): the user-reported failures.
3. Once-per-request recheck, single transaction per tool, caps (8.3): latency.
4. Guidance generation and served skill (8.4).
5. Surface reshaping (8.1), with stories (DG-227) landing on the new shape; brief DG-227 only after 8.1 is decided.

## 9. Decisions the owner must take

1. Surface shape: scoped groups (A), facades (B), or B for new entry points with A as a bridge (recommended).
2. Where MCP disposition is decided: intake (recommended) or review.
3. Whether the skill is served by the server (recommended) or stays a hand-installed package.
4. Exclusion list seed: confirm announcements, Markdown folder import, sharing emails, admin families; decide locks, inbox, media, exports, history compare.
5. Stories: brief DG-227 after the surface decision, and move it ahead of the studio item or keep the studio bound to parity by test.
6. Whether this analysis becomes a research topic in the planning bundle (number allocated by the tool) and whether roadmap items are briefed from it now.

## 10. What I verified myself and what I did not

Verified directly at 92062634d: `tools/list` size and instruction length (registry load); `search-fields.ts` YAML parse and empty fallback; `document-tools.mjs` kind filter after paging and catalog-phase ordering; `eab6eb186` absent from main; ghost tool names in `errors.mjs` and `documents.mjs`; zero "skill" mentions in the settings tab; operationId coverage 104/218 referenced, 114 unreferenced, contract version 1.31.0; production numbers from Log Analytics; release lineage of the Nov 3 fix.

Taken from delegated reads and not re-opened by me: line numbers inside `document-references.mjs`, `source-selection.mjs`, `document-pins.mjs`, `document-write-tools.mjs`, `dialect-guide.mjs`, `document-flatten.mjs`, `comment-search.mjs`, `principal-search.mjs`, the `src/managed/*` UI search files, the per-item commit counts (heuristic: DG tag in message × touched area), and the DG-245/DC-08 quoted baselines.

Not done: any live MCP call; any test or gate run; a round-trip check of the v2 kind examples in `spec_guide`; an external-client benchmark (DC-07's 24-task benchmark remains unrun, so "skills are not good enough" rests on user reports and the structural evidence above, not on a measured success rate).

# Citations

- Tool registry and protocol: `server/managed/mcp/protocol.mjs` (instructions builder, call budget, known methods), `server/managed/mcp/tools.mjs`, `server/managed/mcp/document-tools.mjs` (reference_search phases and kind filter), `server/managed/mcp/errors.mjs` and `server/managed/mcp/documents.mjs` (presentation_read/presentation_write refusal text), `server/managed/mcp/rate-limit.mjs`.
- Search and budgets: `src/spec/search-fields.ts` (YAML-only index text), `server/managed/search-text.mjs`, `server/managed/read-services.mjs`, `server/managed/read-models.mjs`, `server/managed/facts.mjs`, `server/managed/service-context.mjs`, `server/managed/migrations/044-search-index.sql`.
- Contract and documentation: `schema/managed-api.v1.json` (`x-managed-mcp`, 127 tools, 218 operationIds), `docs/managed-mcp.md`, `docs/managed-storage.md`, `mcp/README.md`, `mcp/authoring-package.json`, `mcp/skills/*/SKILL.md`, `src/settings/mcp-tab.tsx`.
- Tests: `scripts/tests/managed-mcp.test.mjs`, `scripts/tests/managed-mcp-dialect.test.mjs`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-mcp-shared-arrangement.test.mjs`, `scripts/tests/mcp-guidance.test.mjs`, `scripts/tests/atlas-skill-routing.test.mjs`, `scripts/integration/managed-mcp-call-cost.test.mjs`, `scripts/integration/managed-facts-reads.test.mjs`, `scripts/gate-plan.mjs`.
- Instruction package: `.claude/CLAUDE.md`, `.claude/rules/local-api-and-mcp.md`, `.claude/rules/managed-server.md`, `.claude/rules/platform-plan.md`, `.claude/rules/one-hosted-ui.md`, `.claude/agents/wp-reviewer.md`, `.claude/skills/next-wp/SKILL.md`, `.claude/skills/atlas-change/SKILL.md`, `.claude/okf/templates/roadmap-item.md.tmpl`, `.claude/okf/okf.py`, `.claude/commands/complete-roadmap.md`.
- Planning bundle: [DG-227](../../../Roadmap/completed/DG-227-mcp-tools-spec-guide/item.md), [DG-313](../../../Roadmap/completed/DG-313-mcp-picture-upload/item.md), `planning/Roadmap/plans/current.md`, `planning/Roadmap/plans/execution-guidance.md`, [DC-08](../../../Docu/DC-08-managed-platform/doc.md), completed items DG-82, DG-112, DG-144, DG-211, DG-245, DG-314, run logs `planning/runs/2026-10-24-2.md` and `planning/runs/2026-11-01.md`, `PRODUCT.md`.
- Production telemetry: Azure Log Analytics, 14 days to 2026-11-07, events `mcp-call` joined to `request-complete` on `requestId` (counts, p50 latency per tool, error share, unknown-method count); release lineage from `git log` release-note commits (release 1.261103.140001 carries commit 4133b601).
- Git history: `git log --since=2026-09-01` over `server/managed/mcp/`, `server/managed/routes/`, `src/`, `mcp/skills/`; tool counts at 7c49b9312 (2026-10-04) and at HEAD.
