---
type: "Research Output"
title: "Live drafts: delivery plan, spikes and owner decisions"
description: "How the revised live-drafts concept would be delivered: the twenty-one owner decisions of 2026-12-31 with the options that were weighed, three spikes with measurable targets that run before any contract is fixed, three phases that each make whole asset kinds live (documents first), what each phase proves, what is still open before the plan is a commitment, the scale it must be proven for (hundreds editing at once, with Redis required), and how DG-530 and DG-627 would change. No roadmap item is changed yet."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T15:22:21Z"
status: "review"
---

# Live drafts: delivery plan, spikes and owner decisions

The plan for the [revised concept](2026-12-31-live-drafts-concept.md). The owner answered every
decision of section 1 on 2026-12-31. The roadmap items were written on the owner's go the same day (section 4).
Names are *(proposed)*. Sizes are rough estimates for one builder session with review,
not commitments. L numbers refer to the
[landscape source note](../sources/2026-12-31-live-collaboration-landscape.md).

## 1. Owner decisions

**Decided by the owner on 2026-12-31** (asked one by one with the options below; each answer was
the recommended option):

| # | Decision | Answer |
| --- | --- | --- |
| D1 | What merges typed text | Yjs |
| D2 | Wait for the change-stream switch | No: a stream of its own. This replaces the start gate of 2026-12-20 for this work |
| D3 | When agents take part | In the first release |
| D4 | An agent wants to change the paragraph a person is typing in | Refuse with `busy-range`, naming the person; the hold ends after 30 s without input |
| D5 | The visual document editor | Two people in one paragraph (character-level bridge); one person per paragraph is the fallback if spike B misses its targets |
| D6 | Transport | Requests up, server-sent events down. Asked first whether several people's updates and cursors show live: yes, on either transport |
| D7 | Life of a draft's live state after the last person leaves | 30 days |
| D8 | Order | Source editors and agents, then the visual document editor, then whiteboard, chart and story |
| D9 | Where others are, in the visual editor | The paragraph first (an avatar beside it); exact carets follow as a later step |
| D10 | "Changed by X / Put mine back" (2026-12-20) | Object edits only; typed text is never overwritten, so it gets no notice |
| D11 | Who may pause an assistant in a draft | Anyone who may edit the asset ([gap review](2026-12-31-live-drafts-market-gaps.md), G1) |
| D12 | An assistant's changes in a shared draft | A setting per asset: edit, suggest only, or off; it starts on edit (gap review, G2) |
| D13 | May a person stop sharing their cursor | Yes, a switch of their own; the face stays (gap review, G7) |
| D14 | When following arrives | Phase 1, for people and assistants (gap review, G6) |
| D15 | What the first release makes live | One kind completely: documents, with source pane, visual editor and assistants. This replaces the order of D8, which was recommended for ease of building (section 3) |
| D16 | Views of a kind that are not live yet | Lock per view: such a view stays one editor at a time and is read-only while others edit the draft live |
| D17 | Order against editor work on the roadmap | Live work on a view starts once that editor's item has landed; those items gain "ready for live editing" as an acceptance point |
| D18 | Evidence | Counters are added now and read when the spikes end; the success target is set from them |
| D19 | The size live editing is proven for | Hundreds: about 500 people online and 100 editing at once per installation, on 2 to 4 replicas, built to grow tenfold (section 7) |
| D20 | A message bus beside the app and PostgreSQL | Redis is required in every installation. The recommendation was an optional bus; the owner chose one path |
| D21 | Rules above the single asset | Per folder, inherited: administrators and folder owners set them, people choose within them |

D15 to D18 came from a review of this plan as its product owner (section 5), which found that the
first release as first planned helped only people who edit source text. The options as they were put to the owner follow. D1, D2 and D6 change the architecture; the
others change scope or behaviour.

### D1. What merges typed text?

| Option | For | Against |
| --- | --- | --- |
| **A. Yjs (recommended)** | No merge engine of our own. Editor binding, remote carets, own-changes undo, resume and long offline come with it. The most used library of its kind (L28) | Four new dependencies. The server can refuse a batch for access, size or rate, but not one keystroke for its content. Two people in one YAML value can make it invalid for a moment |
| B. Keep the December splice transform | No new dependency. Every operation is validated before it is applied | The riskiest code is ours to write and prove. No carets or undo for free. The visual editor stays unsolved. Long offline needs a second design |

### D2. Does the work wait for the change-stream switch?

| Option | For | Against |
| --- | --- | --- |
| **A. No: a stream of its own (recommended)** | Starts now. Same pattern as the table stream that shipped on 2026-12-22. Works behind every pooler | A third stream to maintain beside the change stream and the table stream; phase 1 therefore lifts the shared hub out of `table-live.mjs` |
| B. Keep the gate of 2026-12-20 | One stream machinery | Blocked on an owner step in [DG-456](/Roadmap/DG-456-pilot-acceptance/item.md); inherits the `LISTEN` problem |

### D3. When do agents take part?

| Option | For | Against |
| --- | --- | --- |
| **A. In the first release (recommended)** | Keeps today's behaviour (a person's own assistant can write while they edit) and the rule that MCP can do what the UI can. It is the case people meet first | Phase 1 is larger by the MCP work and its contract bump |
| B. Last, as in December | Smaller first release | Assistants are locked out of every live draft until the end |

### D4. An agent wants to change the block a person is typing in

| Option | For | Against |
| --- | --- | --- |
| **A. Refuse with `busy-range`, naming the person (recommended)** | Nobody's sentence changes under their hands. The agent can work elsewhere and retry | The agent needs a retry step; a long-idle caret can block a section, so the claim ends after 30 s without input |
| B. Apply and let the merge sort it out | Simplest; never blocks an agent | A person can see their paragraph rewritten while typing |
| C. Land it as a suggestion | Nothing is lost and the person decides | Only documents have suggestions today; more review work for people |

Elsewhere in the document the agent's edit applies directly, as one undoable batch. `mode:
"suggest"` stays available to any agent that asks for review.

### D5. The visual document editor

| Option | For | Against |
| --- | --- | --- |
| **A. Character-level bridge, block claims as fallback (recommended)** | Two people can work in one paragraph, as people expect from documents. The fallback is already designed | Needs spike B first; the bridge is the part of this plan without a ready-made library |
| B. Block claims from the start | Ships sooner, low risk | One person per paragraph; weaker than the products Atlas documents compete with |
| C. Visual editor read-only while others are in the draft | Almost free | The main editor loses to the source pane; not a real answer |

### D6. Transport

| Option | For | Against |
| --- | --- | --- |
| **A. Requests up, server-sent events down (recommended)** | No new protocol to secure; every batch is authorized like a save; works on every host Atlas runs on; proven by two open projects (L26, L32) | A request per batch; latency must meet the spike A targets |
| B. WebSocket with Hocuspocus | Ready-made server, lowest latency (L24) | Atlas refuses HTTP upgrades today; a second authentication path; Redis between replicas (L25); per-update authorization is ours to add |

### D7. How long does a live draft's state live after the last person leaves?

| Option | For | Against |
| --- | --- | --- |
| **A. 30 days (recommended)** | Someone who was offline for days merges without a conflict screen; DG-627 mostly falls out | Stored state for every recently edited draft; spike A measures how much |
| B. Until the session ends | Least storage | Every late return goes through the text merge |

### D8. Order of the first releases

| Option | For | Against |
| --- | --- | --- |
| **A. Source editors and agents, then the visual editor, then whiteboard, chart and story (recommended)** | The first release covers seven kinds with one adapter and all agents | Whiteboards wait for phase 3 |
| B. Whiteboard before the visual editor | Workshops get live boards sooner | Documents, the most used asset, wait longer |

### D9. In the visual editor, how exactly do you see where others are?

The source editor always shows exact cursors and selections with names.

| Option | For | Against |
| --- | --- | --- |
| **A. The paragraph first, exact carets later (recommended)** | Reliable: a paragraph is easy to locate from the Markdown text. No extra risk on spike B | At first you see who is in a paragraph, not where |
| B. Exact carets from the first visual release | Looks like the document tools people know | Needs a two-way map between Markdown positions and editor positions; about a week more; a caret inside formatted text can sit a character off |

### D10. Does "Changed by X / Put mine back" apply to typed text?

| Option | For | Against |
| --- | --- | --- |
| **A. Object edits only (recommended)** | Shown exactly when a change of yours was replaced; no noise while typing | In text you rely on seeing the other person's cursor |
| B. Also mark text someone else edits within 10 minutes of your writing it | You notice changes to your sentences | Tracking who wrote which text; more interruptions |

## 2. Phase 0: proof before contract

Three spikes in `scripts/spikes/rs17/` *(proposed)*, throwaway code, each ending in a finding.
Targets are proposals; the owner sets the final ones from the numbers. About one week each; A and
B can run in parallel.

### Spike A: live text over requests and events

After D19 and D20 this spike runs with Redis between the instances, and a fourth spike tests load
(section 7).

Two server instances on one PostgreSQL behind a transaction-mode pooler. Four simulated typists at
5 characters a second and one agent batch every 2 s, for 10 minutes, on a 200 KB Markdown text and
a 2 MB whiteboard text.

- Every replica and client ends on the same text; a hash proves it.
- Keystroke to another person's screen: p95 at most 250 ms on one instance, at most 600 ms across
  instances.
- Killing an instance mid-run loses and doubles nothing.
- A client that returns with an old epoch gets the text merge, never doubled content.
- Undoing one's own typing never removes another person's.
- Reported: transactions per second on the draft row, stored bytes per hour of editing before and
  after compaction.

### Spike B: the visual editor bridge

Two visual editors and one source pane on one document of 300 blocks.

- 1,000 scripted edits, a third of them in the same paragraph at the same time: no lost and no
  doubled character.
- A caret moves only when its own text was removed.
- Input-method composition (a Japanese sample) is never broken by an incoming change.
- Applying an incoming change takes at most 16 ms at p95.
- Blocks nobody touched stay byte-identical in the stored text.
- Verdict: bridge, or block claims.

### Spike C: an agent in a live draft

Two people typing; an agent reads, waits 20 s, then writes.

- A whole-text write based on the stale read merges when the regions differ and answers `conflict`
  with the regions when they overlap; nothing a person typed is lost in either case.
- An anchored edit by heading id lands in the right section while someone renames that heading.
- With the pacing limit on, people's p95 from spike A holds while the agent writes 4,000 words.
- The agent's batch is undone as one step and leaves later human edits in place.

**Then:** contract v2, as a rewrite of the
[December contract draft](2026-12-20-collaboration-service-contract-draft.md): sections 1 to 4 and
6 new (join by state vector, updates, commands, stream, MCP), sections 5 and 7 kept (checkpoints,
approval, revocation, the displaced notice), limits re-derived from spike A, with fixtures beside
the contract test.

## 3. Phases

Each phase ends in something people use, carries its MCP share (project rule), and is proven by
its own walk step with two editors, a read-only reader, a revoked participant and an agent.

| Phase | People get | Built | Rough size |
| --- | --- | --- | --- |
| **1. Documents, end to end** | Two or more people and assistants in one document, in the visual editor and in the source pane, with the shared faces, the people list and the view levels. No lock on documents | Tables and migration; the server peer and `applyToDraft`; join, updates, stream and presence routes behind `ATLAS_LIVE_DRAFTS` *(proposed)*, off by default; adapter A (source) and adapter B (visual editor, per spike B's verdict; paragraph presence first, D9); checkpoints, held checkpoints, contributors; MCP live reads, anchored edits, whole-text merge, agent presence, pacing, pause and the asset's assistant setting with suggest only; the faces as a button, the people list, the view levels, the notice slot, follow; `collaboration.surfaces` in the kind registry with its tests, the lock per view (D16) and the shrinking lock list; the ink check in the theme test; table rows join the shared faces and levels | 8 to 10 weeks |
| **2. Kinds with objects, each completely** | Diagrams and components, charts, stories and whiteboards: canvas, inspector and source pane live together. A kind is released when all its views are live | The commands route; overlays in those editors; "Changed by X / Put back"; server ids for new objects; MCP operations in the same order; adapter A on these kinds' source panes; the fields surface where a kind's inspector needs it. Order *(proposed)*: diagram and component, chart, story, whiteboard; each starts when its editor item has landed (D17) | 5 to 6 weeks |
| **3. Fields, the remaining kinds, long offline** | Catalog entries, story templates, products, projects, images, themes, document designs, design packages, the columns and settings of tables and workbooks. Work offline for hours or days and merge on return | The fields surface (`setField`) everywhere; the lock list reaches zero and the editing banner is removed; a durable local copy; the ended-epoch merge screen | 3 to 4 weeks |

What every phase keeps: read-only readers see checkpoints only; approval into a draft with other
active editors is refused; 16 editors and 50 viewers per draft; revocation within 5 s while edits
flow.

All 16 kinds are covered when phase 3 lands (concept §4.1). The sizes add up to what the four
earlier phases and the gap review's additions came to; the first release is later than before,
because it now carries the visual editor. From phase 1 on, a new kind must
declare its surfaces and pass the shared walk (concept §4.2).

**The picture** for all phases is the [prototype](prototype/live-collaboration-prototype.html).
Its view-level choices are assumed, not decided (concept §5): three levels, remembered per person,
All by default, faces kept in Off, any single person or assistant can be hidden, an assistant as a
square with a spark, "Put back" on the notice.

**Added by the [market gap review](2026-12-31-live-drafts-market-gaps.md)** (its section 6 has
the rough sizes). Decided (D11 to D14): pause on an assistant, the asset's assistant setting, the
switch for one's own cursor, follow and suggest only are in phase 1. Proposed, also phase 1:
assistant states and notes, the authorship record and "Who wrote this", spoken announcements and a
keyboard pass, the reconnect state, one stream per tab, a switch per kind, live anchors for
comments and suggestions. Proposed for phase 2: the offline rule for object commands.

**Editor work this waits for (D17), checked on 2026-12-31:**

- Documents: nothing. The visual editor is Atlas's own engine
  ([DG-158](/Roadmap/completed/DG-158-visual-document-editor-engine/item.md), done).
  [DG-148](/Roadmap/DG-148-document-wysiwyg-editing/item.md) is the later lift of that engine into
  the component library; adapter B is written to move with it.
- Diagram canvas: [DG-164](/Roadmap/DG-164-diagram-tool-set-for/item.md), active, its gates are the
  open milestone.
- Whiteboard: [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md), active, no milestone met;
  it decides the editor foundation, so whiteboards come last in phase 2.

## 4. What changed in the roadmap

Written on 2026-12-31 on the owner's go; the tool allocated every number. The order is in the
[delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md).

- **[DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md)** is the parent of the track. Its scope follows the 21 decisions; the start gate of
  2026-12-20 and the December build plan no longer apply. Its milestones point at the items below.
- **New:** [DG-653](/Roadmap/DG-653-draft-lock-counters/item.md) lock counters; [DG-654](/Roadmap/DG-654-redis-and-shared-limits/item.md) Redis and more than one replica; the spikes [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md)
  (A), [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md) (B), [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md) (C) and [DG-658](/Roadmap/DG-658-live-spike-load/item.md) (D, load); [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) the contract, the mockups and
  the work packages; [DG-660](/Roadmap/DG-660-live-documents/item.md) live documents (phase 1); [DG-661](/Roadmap/DG-661-live-object-kinds/item.md) the kinds with objects (phase
  2); [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md) the field pages and the remaining kinds (phase 3).
- **[DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md)** is the long-offline part of phase 3 and needs [DG-660](/Roadmap/DG-660-live-documents/item.md). Its "compare a CRDT against
  a longer operation log" milestone is answered by D1 and D7.
- **[DG-635](/Roadmap/DG-635-agent-identity-keys/item.md)** (agent identity on keys): linked, not required. Until it lands, presence shows the
  key's name.
- The three December outputs carry a note that they are superseded where this plan differs
  (typed-text engine, start gate, slices, MCP order); they remain the record for what is kept.

## 5. Open before this plan is a commitment

From the product-owner review of 2026-12-31. D15 to D18 settled its four largest findings; these
remain, each with a proposed fix, none decided.

| Open point | Proposed |
| --- | --- |
| No measure of success | D18's counters (take-over requests, assistant writes refused by a lock, save conflicts, per kind) are one small roadmap item before the spikes; the target is set from their numbers |
| Everyone leaves while the text is invalid | The held text is never dropped. The next editor who opens the draft gets it with the diagnostic and the names of who left it; each of them gets an inbox entry. When the epoch ends it is stored as a private draft of its last contributor |
| A browser claims to be someone else | The server reads every update before applying it and refuses content under a client id it did not issue to that session; size and rate limits per person |
| "Who wrote what" becomes a keystroke log | Authorship is stored per range of text with the person, never per keystroke with a time; it is removed with the document and with the person |
| Editing alone moves onto new machinery | Spike A measures one person typing through the live path against today's autosave (time until saved, requests per minute). If it is worse, a draft with one participant stays on today's path. Alone, updates are sent at autosave pace, not every 80 ms |
| Purge and export | The live tables join permanent purge ([DG-125](/Roadmap/DG-125-permanent-purge/item.md)) and open export ([DG-633](/Roadmap/DG-633-open-export/item.md)) |
| The prototype is behind | It shows none of D11 to D16, and six of its choices are still assumptions (concept §5) |
| Nothing is measured | Every number here is a target until the spikes have run |
| The platform is proven for ten sessions | Section 7: the load spike, and the per-process limits that keep the app on one replica today |

## 6. Not in this plan

- Presence that shows which cell or field a person is in on tables stays with the tables track.
- Workshop features (timers, voting) stay out, as in DG-530.
- End-to-end encryption of live drafts.

## 7. Scale: owner decisions D19 to D21

The owner's requirement of 2026-12-31: this is enterprise software and must work at scale. The
plan had been fitted to Atlas as it is sized today, without asking whether that sizing holds.

**What the repository says today** (read on 2026-12-31):

- Product policy N4 in [PRODUCT.md](../../../../PRODUCT.md): size for a handful of concurrent users
  per installation.
- The Azure template runs one app replica by default, on purpose, because the MCP and people-search
  limits are counted per process; the database pool is 10 connections per replica
  ([managed deployment](../../../../docs/managed-deployment.md), "Scale").
- The change stream and the table stream allow 500 open streams per process.
- The load proof on record is ten concurrent sessions
  ([DG-62](/Roadmap/DG-62-performance-harness/item.md)).

**Where the design did not hold**, and what changes *(proposed unless marked decided)*:

| Weakness | Change |
| --- | --- |
| Cursors did not cross replicas: presence was "never stored" and nothing carried it between instances | **Decided (D20):** Redis carries presence, with an expiry, to every replica |
| PostgreSQL was the message bus: a tail per draft, about 12 small writes a second per typing person | Redis fans out updates and commands between replicas; the per-draft tail and the optional `LISTEN` are dropped. PostgreSQL stays the durable log and the only truth; Redis holds nothing that may not be lost. Whether updates reach PostgreSQL per batch or grouped per second is measured in the load spike |
| The assistant's speed limit, the pause and admission were per process | Counted once for all replicas, in Redis |
| Heavy work on the one server thread (validating a 2 MB text, merges, diffs) stalls every request of that replica | Moved to worker threads; the load spike watches the event-loop delay |
| Corporate proxies that buffer a stream | A long-polling fallback behind the same seam, chosen by the client when frames do not arrive |
| Browsers on an old version during a rollout | Every request names its protocol version; an old client is told to reload, never served a changed format |
| Over capacity | A new draft falls back to the lock with a plain message; a live draft is never dropped. Caps per replica are settings |
| Every setting was per person or per asset | **Decided (D21):** rules per folder, inherited like access rights: the most an assistant may do (edit, suggest only, off), whether cursors may be shared, whether "who wrote what" is shown. The asset's setting and a person's own switch choose within them. The rules are reachable over MCP |
| No capacity statement, service targets or runbook entry | Written with the load spike's numbers, in [managed runbooks](../../../../docs/managed-runbooks.md) and the deployment guide |

**Redis in an installation (D20).** Azure: Azure Managed Redis; Microsoft is retiring Azure Cache
for Redis and no longer lets new customers create one (L81). Own servers and `pnpm dev`: one more
container in the Docker stack. As facts, not advice: Redis 8 is offered under RSALv2, SSPLv1 or
AGPLv3, and Valkey, the fork under the Linux Foundation, is BSD 3-Clause (L82, L83); the owner
decides which server the templates name. It needs private networking, authentication, a health
probe, and a place in the deployment templates, the runbooks and CI.

**D6 stands, and is tested.** With Redis required, the open-source Yjs server Hocuspocus (WebSocket
plus a Redis extension, MIT; L24, L25) becomes a real alternative to a relay of our own. The load
spike runs both on the same load; the transport decision is revisited only if the numbers or the
proxy test say so.

**Beyond live editing.** The per-process limits that keep the app on one replica have to move to
Redis before any second replica runs. That is platform work with its own roadmap item, and live
editing depends on it.

### Spike D: load *(proposed)*

Three app replicas, Redis, and a PostgreSQL of the documented size; built on DG-62's harness.

- 500 open streams; 100 typists at 5 characters a second across 40 drafts, one of them with 16
  editors; 10 assistants; 30 minutes.
- Keystroke to another person's screen: p95 at most 250 ms on one replica, at most 400 ms across.
- Every participant's cursor is visible from every replica.
- Killing a replica, and a rolling update mid-run, lose and double nothing.
- Event-loop delay p99 at most 50 ms; database processor at most half used.
- Behind a proxy that buffers streams, the fallback delivers within 2 s.
- Then ten times the load, to find where it breaks: reported, not a pass mark.

Targets are proposals; the owner sets the final ones. They replace N4 for live editing once the
owner agrees to change PRODUCT.md (N4 and the Hosting row); that file is not changed by this plan.

**Size:** about 3 to 4 weeks more than section 3 says, by rough estimate: Redis in the templates,
the Docker stack, dev and CI; limits counted in Redis; worker threads; the folder rules; the load
harness.

# Citations

- [Revised concept](2026-12-31-live-drafts-concept.md).
- [Landscape source note](../sources/2026-12-31-live-collaboration-landscape.md), L24 to L28 and L32.
- [December contract draft](2026-12-20-collaboration-service-contract-draft.md) and [build plan](2026-12-20-collaboration-service-build-plan.md).
- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md), [Long offline editing of shared drafts](/Roadmap/DG-627-long-offline-editing-of/item.md), [Agent identity on keys](/Roadmap/DG-635-agent-identity-keys/item.md), [Pilot acceptance](/Roadmap/DG-456-pilot-acceptance/item.md).
- [Table stream](../../../../server/managed/table-live.mjs), [change stream](../../../../server/managed/event-stream.mjs), [managed deployment](../../../../docs/managed-deployment.md), [PRODUCT.md](../../../../PRODUCT.md).
- [Capacity and performance budgets](/Roadmap/DG-62-performance-harness/item.md); landscape source note L81 to L83.
