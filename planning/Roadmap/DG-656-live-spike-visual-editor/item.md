---
type: "Roadmap Item"
title: "Live editing spike B: the visual editor bridge"
description: "Throwaway code proves or refutes that two people can type in the same paragraph of the visual document editor while the Markdown text stays the shared truth, and gives the verdict: bridge, or one person per paragraph."
tags: ["roadmap", "DG-656"]
timestamp: "2026-12-31T15:19:11Z"
status: "planned"
milestone: "R2-C"
mcp: "n/a: throwaway spike code, nothing hosted"
---

# Live editing spike B: the visual editor bridge

## Goal

Throwaway code proves or refutes that two people can type in the same paragraph of the visual document editor while the Markdown text stays the shared truth, and gives the verdict: bridge, or one person per paragraph.

## Why it matters

Owner decision D15 puts documents first and completely, so this bridge is on the critical path of the first release. It is also the plan's largest bet: comparable products share the editor's own tree, not the text ([source note](/Research/RS-17-collaboration-comments-history-reviews-views/sources/2026-12-31-live-collaboration-landscape.md), L10, L11, L20), and Atlas keeps the text as the truth so that the source pane, assistants, history and exact round-trip keep working. Today the visual editor replaces its whole content on an outside change and moves the caret to the end (`src/document-editor/visual-editor.tsx`).

## Setup

Two visual editors and one source pane on one document of 300 blocks that uses what Atlas documents have: tables, nested lists, directives such as `::diagram{…}`, headings with ids such as `{#s-9fa}`, pictures. A Yjs text in memory is enough; no server is needed.

## Milestones

Each is a pass mark. The targets are proposals; the owner sets the final ones from the numbers.

- [ ] 1,000 scripted edits, a third of them in the same paragraph at the same time: no lost and no doubled character
- [ ] A caret moves only when its own text was removed; input-method composition (a Japanese sample) is never broken by an incoming change
- [ ] Applying an incoming change takes at most 16 ms at p95
- [ ] Blocks nobody touched stay byte-identical in the stored text
- [ ] Structure survives: two people in the same table, the same list, the same heading, and beside a directive. The stored text stays valid, and heading ids and directive attributes stay intact. Every case that breaks is listed with the rule that prevents it, for example one person per table row
- [ ] Undo: undoing one's own typing never removes another person's, and incoming changes stay out of the person's undo history
- [ ] The bridge sits behind a seam that can move with the engine when it is lifted into the component library ([DG-148](/Roadmap/DG-148-document-wysiwyg-editing/item.md)); the seam is named
- [ ] The finding is written: a Research Output in RS-17 with the verdict (bridge, or one person per paragraph), the evidence per mark and what was not tested

## Scope

In: throwaway code in `scripts/spikes/rs17/b/`, reading the engine in `src/document-editor/engine/` (`write-back.ts`, `mergeWriteBack`).

Out: any change under `src/` or `server/`; exact carets of other people in the visual editor (decision D9: the paragraph first); the relay ([DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md)).

**Size:** M: one to two weeks.

**Needs:** nothing. It can start now, beside [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md).

**Needed by:** [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

## Test / gate

No app gate applies. `pnpm words:check` and `pnpm format:check` on the added files. The scripted runs are the proof, in a real browser.

## For the coding agent

- Decisions it rests on ([plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), section 1): D5 (two people in one paragraph, with one person per paragraph as the fallback), D9, D15.
- The direction to try first ([concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), section 4, B): outgoing, the editor's Markdown is compared with the live text and only the difference is sent; incoming, the difference is applied to the editor as steps kept out of the person's undo history, so the caret maps.
- Run it in a real browser, not a simulated document: composition and carets do not exist elsewhere.
- This is throwaway code. Nothing under `src/` or `server/` changes, and nothing from the spike is copied into the product later; the contract item ([DG-659](/Roadmap/DG-659-live-editing-contract/item.md)) carries what was learned.
- The spike has its own `package.json` inside its folder. Do not add its libraries to the root `package.json` or the lockfile.
- It starts its own PostgreSQL and Redis in Docker. Never point it at the dev server on port 6181 or at any shared database.
- Report every pass mark as met, missed or not tested, with the number. A missed mark is a finding, not a failure to hide.
- Follow `.claude/CLAUDE.md`: list the checks with time estimates first; `pnpm words:check` before READY, because the spike adds text.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md) section 4, [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) section 2, [source note](/Research/RS-17-collaboration-comments-history-reviews-views/sources/2026-12-31-live-collaboration-landscape.md) (L20 to L23)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
