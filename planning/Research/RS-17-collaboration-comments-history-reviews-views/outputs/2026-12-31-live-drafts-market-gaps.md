---
type: "Research Output"
title: "Live drafts against the market: gaps and fixes"
description: "The revised live-drafts concept, plan and prototype held against Google Docs, Microsoft Word with Copilot, Notion, Confluence live docs, Figma and FigJam, Miro, Linear and Zed: where the concept is level or ahead, ten gaps ranked by what they cost, the fix proposed for each, and the four owner decisions they raised, answered on 2026-12-31. The other fixes are proposals; nothing is built."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T15:22:21Z"
status: "review"
---

# Live drafts against the market: gaps and fixes

A review of the [concept](2026-12-31-live-drafts-concept.md), the
[plan](2026-12-31-live-drafts-plan.md) and the
[prototype](prototype/live-collaboration-prototype.html), asked for by the owner on 2026-12-31.
The owner answered the four decisions of section 5 on 2026-12-31; every other fix is
*(proposed)*. L numbers refer to the
[landscape source note](../sources/2026-12-31-live-collaboration-landscape.md), L42 to L80.

## Summary

- **Compared with:** Google Docs, Microsoft Word with Copilot, Notion, Confluence live docs, Figma
  and FigJam, Miro, Linear's agent rules and Zed's agent panel.
- **How:** from each maker's help and product pages, read as search extracts on 2026-12-31, plus a
  few user forum threads. No product was driven by hand for this review.
- **The largest gap is not a feature:** these products have run for years; the concept is on paper.
  The three spikes of the plan stay first.
- **Level or ahead:** the view levels with a switch per person; assistants in the same draft over
  MCP with presence and pacing; an assistant refused where a person is typing; one rule for every
  asset kind.
- **Behind:** ten gaps (section 3). Five change the phase 1 contract and must be settled before it
  is written: steering an assistant (G1), the assistant's review default (G2), access without
  sight or mouse (G3), who wrote what (G4), comments and suggestions on moving text (G5).
- **Deliberately not followed:** chat, reactions, voting, timers, branches (section 4).

## 1. What was compared

"The concept" here is the concept, the plan and the prototype, together with what Atlas already
ships and the concept keeps: comments and suggestions, the history timeline and compare, reviews,
the inbox, personal copies and proposals.

## 2. Scorecard

| Area | The market | The concept, with Atlas today | Verdict |
| --- | --- | --- | --- |
| Live text and cursors | Standard in every product read | Phases 1 and 2; cursors in source text first, paragraph presence in the visual editor (D9) | Level when built; the visual editor starts behind |
| Turning others down | Figma and Miro: hide all cursors, a personal setting that users report does not stay (L45, L55) | All, Quiet, Off, remembered, plus a switch per person (assumed, not decided) | Ahead on paper |
| How many at once | Google: 100 people in a file; Figma: 200 cursors drawn, editors first (L42, L59) | 16 editors and 50 readers per draft, the next one refused | Level for Atlas's use; smaller |
| Versions | Named versions and automatic checkpoints (L47) | Checkpoints are revisions; the timeline already folds autosave sessions | Level |
| Who wrote what | Google: the editors of any selected range, with times (L62) | Contributors per checkpoint only | **Behind (G4)** |
| Comments and suggestions | Anchored in the live document; a suggestion goes stale when its text changes (L71) | Settled when a revision is written; "as today" in the plan | **Behind (G5)** |
| Follow and present | Figma: follow, spotlight; Miro: follow with a countdown, bring everyone to me (L43, L56, L57) | A row in the people list goes to the place once; follow is in phase 4 | **Behind (G6)** |
| Being seen | Figma users ask for a do-not-disturb; Google lets a person switch off their view history (L45, L46, L63) | A person can hide others, never themselves | **Behind (G7)** |
| Screen reader and keyboard | Google: spoken announcements with an off switch, a collaborator list that jumps to the person, a live edits list (L60, L61) | Nothing stated | **Missing (G3)** |
| Assistant in the room | Figma, Confluence, Notion, Word: the assistant edits in the shared document (L50, L74, L69, L66) | Phase 1, with presence, pacing and the typing rule | Level |
| Steering the assistant | Session states, stop, follow, progress lines, talk to it in a comment (L77, L69, L79, L66, L51) | Two states, an undo for its own person | **Behind (G1)** |
| Reviewing the assistant | Word: preview before applying in a shared file; Gemini: private until approved; Notion: suggest on request (L67, L64, L70) | Direct by default; the assistant chooses suggest | **Behind (G2)** |
| Record of what assistants did | Notion: every run logged, with a filter by agent (L68, L69) | Not stated | **Behind (G1)** |
| Lost connection | Figma and Notion merge offline text; Notion warns that non-text conflicts can lose work (L49, L72) | Resume is designed for the machine, not for the person; long offline in phase 4 | **Behind (G8)** |
| Working alone first | Figma branches; Confluence live doc against published page (L48, L73) | Personal copies and proposals already exist | Level, by another route |

## 3. The gaps

Ranked by what they cost if left open. "Contract" means the gap changes what phase 1 stores or
sends, so it cannot be added cheaply later.

### G1. People in the room cannot steer an assistant (contract)

- **Market.** Linear gives an agent's work a session with states: working, waiting for a person,
  failed, finished (L77), and requires that an agent is always marked as one (L78). Notion lets an
  owner stop an agent at any time and logs every run (L69). Zed lets a person follow the agent
  through the files it touches and review everything it changed in one place (L79). Word shows a
  progress line for each step (L66). In Figma a person answers the agent's comment to ask for the
  change (L51) and can follow a colleague's agent on the canvas (L52).
- **Concept.** An assistant shows `reading` or `writing: <heading>`. Its own person can undo its
  batch. Nobody can stop it. Other people have no way to tell it anything; `busy-range` is the only
  signal it gets. Two assistants in one draft are not considered. Whether its live writes reach the
  audit record is not stated.
- **Why it matters.** An assistant writes far faster than a person (L31). When it goes wrong in a
  shared draft, the people watching need a way to stop it that does not depend on finding its
  owner.
- **Fix.**
  1. States `reading`, `writing`, `waiting`, `refused`, `stopped`, with one line of what it is
     doing, sent by the assistant on its calls.
  2. **Pause** on the assistant's row in the people list: its writes to this asset are refused with
     `paused` naming the person, until resumed or 10 minutes pass. Who may pause is decision D11.
  3. **A note to the assistant:** a person leaves a short note on its row; the assistant receives
     open notes with its next read or refusal. Atlas calls no model, so this is a message the
     outside client picks up, not a prompt Atlas runs.
  4. **Assistant against assistant:** the pacing bucket counts all assistants of a draft together,
     and a write that only reverses another assistant's last write is refused after the second
     round.
  5. Every assistant batch is one audit row and one activity entry, with the key's agent name when
     [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) lands.

### G2. The assistant decides whether its work is reviewed (contract)

- **Market.** In a shared Word file Copilot shows a preview before it applies a change (L67).
  Gemini's edits in Docs are visible only to the asker until approved (L64). Notion's agents edit
  directly unless asked to suggest; over MCP a suggestion needs only comment rights and goes stale
  when its text changes (L70, L71). Figma and Confluence write directly and rely on undo (L50,
  L75).
- **Concept.** Direct edits by default; `mode: "suggest"` is something the calling assistant
  chooses. The people who own the asset have no say.
- **Fix.** A setting on the asset, changed from the people list by anyone who may edit:
  assistants **edit**, **suggest only**, or **off**. Decision D12 sets the default. Suggest only
  exists where suggestions exist (documents today); other kinds offer edit and off until theirs is
  built.

### G3. Nothing for people who do not see the screen or use a mouse (contract)

- **Market.** Google Docs speaks when people enter, leave or edit near the reader, and lets that be
  switched off. Its collaborator list is reachable by keyboard and jumps to a person's place. A
  side list reads out others' recent edits (L60, L61).
- **Concept.** All three view levels are about what is drawn. A person is told apart by colour
  alone in the text. Policy N11 in [PRODUCT.md](../../../../PRODUCT.md) asks for keyboard access
  and cues that do not rely on colour for every new workflow.
- **Fix.** The view level also governs what is spoken: All announces arrivals, departures and edits
  near the caret through one polite live region; Quiet announces arrivals and departures; Off
  nothing. The people list is fully usable by keyboard, its rows carry the place in words, and
  Enter goes there. Every cursor label and held object carries the name, never only the ink. The
  shared walk of the plan gains a keyboard-only pass.

### G4. Who wrote what, and what changed while I was away (contract for the record)

- **Market.** Google Docs shows, for any selected range, who edited it and when, with a link into
  the version history (L62).
- **Concept.** A checkpoint lists its contributors. Inside one checkpoint nobody can tell which
  lines came from whom, and a compare of two checkpoints shows one merged change.
- **Fix.** Phase 1 stores which person or assistant each live update came from, per epoch, so
  authorship can be shown later; without it the information is gone. Phase 2 shows it: "Who wrote
  this" on a selection, the compare view coloured by author, and marks for what changed since the
  reader last had the draft open (Atlas already tracks the last visit).

### G5. Comments and suggestions on text that moves (contract)

- **Market.** Comments and suggestions sit in the live document and move with it. A Notion
  suggestion whose text was edited first can only be rejected (L71).
- **Concept.** The plan leaves comments "as today": anchors are settled when a revision is written.
  A live draft writes a revision at most every two minutes and none while a checkpoint is held, so
  a mark can sit on the wrong words for minutes. Atlas already answers `suggestion-stale` when the
  quoted text changed; with several people typing that becomes the usual outcome for an assistant's
  suggestions.
- **Fix.** While a draft is live, an open thread's range is also held as a position in the live
  text, so the mark moves with every keystroke; the stored anchor is refreshed at each checkpoint
  as today. A suggestion keeps working when text around it changes and goes stale only when its own
  words do; the card then shows both versions.

### G6. Following comes last

- **Market.** Figma: click a face to follow, or ask everyone to follow you; the person followed is
  not told (L43). Miro: follow with a countdown the follower can cancel (L56, L57). Figma and Zed
  let a person follow an agent (L52, L79).
- **Concept.** Follow is in phase 4. Yet walking a team through a diagram or a story is ordinary
  Atlas work, and following is the cheapest way to supervise an assistant.
- **Fix.** Follow in phase 1 for source text, and with each later surface: one action on a row of
  the people list, ended by any scroll or key press. People and assistants alike. Decision D14.
  "Ask everyone to follow me" stays out; a link to the place in a comment does that today.

### G7. A person can hide others, never themselves

- **Market.** Figma's forum holds long-running threads from people who feel watched and ask for a
  do-not-disturb and for hiding who is viewing (L45, L46). Google lets a person switch off their
  view history, for one file or all (L63).
- **Concept.** Faces, the block a person is in and their cursor always go out to every editor.
  Readers are shown to editors, as today.
- **Fix.** A personal switch on one's own row, "Show my cursor": off keeps the face and "is here"
  but sends no position. Presence is never stored and never appears in statistics. Decision D13.

### G8. A lost connection is designed for the machine, not for the person

- **Market.** Figma keeps unsaved work through an outage and merges it on return (L49). Notion
  merges offline text and warns that other edits can conflict (L72).
- **Concept.** Rejoining sends only what is missing. What the person sees is not designed, and an
  object edit made while cut off would win over newer work when it is replayed.
- **Fix.** One state in the document bar: "Reconnecting", then "Offline: your changes are kept on
  this computer" after 10 s. Typed text keeps merging on return. An object command made offline is
  replayed only if its object has not changed since; otherwise the person gets the existing
  "Changed by X" notice with their version to put back. Phase 1 for text, phase 3 for objects.

### G9. Running it

Not a market gap, found on the way.

- **One stream per draft.** A browser on HTTP/1.1 opens about six connections to one site. Several
  open drafts, the table streams and the change stream together can use them up. Fix: one stream
  per browser tab that carries every draft the tab has joined, and only the visible document
  joined. Whether production reaches browsers over HTTP/2 was not checked.
- **A switch per kind and per tenant** to turn live editing off and fall back to the lock, and
  counters for participants, delay, refused writes and ended epochs. Neither is in the plan.

### G10. Phones

Every product read has phone apps. PRODUCT.md records that phones and touch were not tested for
the current release. The concept says nothing. Proposed: readers on a phone see live changes;
editing on a phone stays outside this plan until Atlas supports it at all.

## 4. Deliberately not followed

| Market feature | Why not |
| --- | --- |
| Chat beside the document, cursor chat, reactions (L44, L58) | Comments, mentions and the inbox already carry talk; a second channel splits it |
| Voting, timers, music (L58) | Workshop tools; out since DG-530 |
| Branches and merge (L48) | Personal copies and proposals do this job, with review |
| Ask everyone to follow me, bring everyone to me (L43, L57) | Takes control of other people's view; a link to the place is enough |
| An assistant built into the product (L50, L74) | Atlas calls no model; assistants come in over MCP |

## 5. Owner decisions

Decided by the owner on 2026-12-31, each as recommended. The numbers continue the
[plan](2026-12-31-live-drafts-plan.md)'s D1 to D10.

| # | Decision | Decided | Options weighed |
| --- | --- | --- | --- |
| D11 | Who may pause an assistant in a draft | Anyone who may edit the asset | Only its person (nobody can stop it while that person is away); its person and the asset's owner (others must find one of the two) |
| D12 | An assistant's changes in a shared draft | A setting per asset: edit, suggest only, or off; it starts on edit | Always at once, as planned (people can only undo afterwards); suggest whenever others are present (slows assistants, suggestions go stale while people type) |
| D13 | May a person stop sharing their cursor | Yes, a switch of their own; the face stays | Always shared (no answer for people who dislike being observed); only readers hidden (editors have no choice) |
| D14 | When following arrives | Phase 1, for people and assistants, in source text first and then with each surface | Assistants first; the last phase, as planned |

Still proposed, not asked: announcements follow the view level (G3); authorship is
recorded from phase 1 and shown in phase 2 (G4); live anchors for comments and suggestions in
phase 2 (G5); the reconnect state (G8); one stream per tab and a switch per kind (G9).

## 6. Effect on the plan

Written against the four phases of that morning. The plan was reordered the same day (D15:
documents first, completely), so its phases 1 and 2 below are now phase 1, phase 3 is phase 2.

Rough estimates, not commitments.

| Phase | Added | Extra |
| --- | --- | --- |
| Spike C | pause, notes to the assistant, two assistants in one draft | 2 days |
| 1 | assistant states, pause and notes; the asset setting; authorship record; follow in source text; spoken announcements and the keyboard pass; reconnect state; one stream per tab; the switch per kind | about 1.5 weeks |
| 2 | suggest only for documents; live anchors; "Who wrote this"; changed since last visit | about 1 week |
| 3 | offline rule for object commands; follow on objects | 2 to 3 days |

# Citations

- [Revised concept](2026-12-31-live-drafts-concept.md), [plan](2026-12-31-live-drafts-plan.md), [prototype](prototype/live-collaboration-prototype.html).
- [Landscape source note](../sources/2026-12-31-live-collaboration-landscape.md), L31 and L42 to L80.
- [PRODUCT.md](../../../../PRODUCT.md), policy N11 and the untested-devices note.
- [Suggest a change](/Roadmap/completed/DG-209-comment-suggestions/item.md), [document comments](/Roadmap/completed/DG-208-document-comments/item.md), [history timeline](/Roadmap/completed/DG-213-history-release-timeline/item.md), [agent identity on keys](/Roadmap/DG-635-agent-identity-keys/item.md), [real-time collaboration](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
- [Presence faces](../../../../src/presence/presence-avatars.tsx), [table stream](../../../../server/managed/table-live.mjs), [autosave](../../../../src/managed/editing/use-managed-editing.ts).
