---
type: "Roadmap Item"
title: "Sequence diagram kind"
description: "A sequence kind with participants, ordered messages (sync, async, return, self, create, destroy), fragments (alt, opt, loop, par, break, critical) and notes, laid out by a deterministic in-house two-axis engine, with protocol chips, starters for request/response, HTTPS handshake and OAuth code flow, and stories over messages."
tags: ["roadmap", "DG-92", "v2", "V2", "P1"]
timestamp: "2026-10-04T21:49:47Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-04 from RS-08 in delivery order 2 of 6"
depends_on: ["DG-91"]
effort: "M (3 days)"
milestone: "V2"
priority: "P1"
release: "v2"
source: "planning/Research/RS-08-diagram-kinds-and-layout-families/outputs/2026-10-04-diagram-kinds-proposal.md"
track: "v2"
---

# Sequence diagram kind

> **V2 backlog — allocated from RS-08 on 2026-10-04 by owner decision.** The owner authorized the diagram-kind authoring track (DG-91…DG-96) to start on 2026-10-04 as a parallel V2 track and started this item the same day after DG-91 was retired; it is not a direct or indirect V1 launch gate and must not touch `server/managed/`. The architecture kind never changes behaviour; every kind ships behind `kind:`.

## Goal

A sequence kind with participants, ordered messages (sync, async, return, self, create, destroy), fragments (alt, opt, loop, par, break, critical) and notes, laid out by a deterministic in-house two-axis engine, with protocol chips, starters for request/response, HTTPS handshake and OAuth code flow, and stories over messages.

## Why it matters

TLS, HTTPS and authentication flows are the first pictures the owner needs beyond architecture; elkjs ships no sequence algorithm, so a small dedicated family is required (RS-08 §4).

## Boundary

- Vocabulary: `participants` (stereotype `actor | system | service | boundary | control | database`, `ref` for catalog/component identity), `messages` with sugar `client -> server: ClientHello` and kinds `sync | async | return | self | create | destroy`, `fragments` (`alt | opt | loop | par | break | critical`, nestable, spanning message ranges), `notes` over/left/right, `protocol`/`security` chips reusing the architecture flow chip.
- `src/layout/families/sequence.ts`: x from participant order (authored, else first appearance), column widths from the widest touching label; y from cumulative message rows with wrapped labels; activations from sync/return pairs; fragment padding; self-message height; sheet paging for long sequences. `manual: reorder` (participants only).
- Nodes/edges: lifeline, activation bar, fragment frame, message edge with the three arrowheads; story steps over messages; *Compact* lens (collapse returns and activations); legend of message kinds.
- Starters: Blank, Request/response, HTTPS handshake (TLS 1.3), OAuth 2.0 authorization code. Protocols promoted from `kind: note` to `protocol` in `catalog/parts/generic.yaml` with `usableIn: [architecture, sequence]`.

## Acceptance

- The HTTPS starter renders TCP + TLS 1.3 handshake + first request/response with correct activation bars, an `alt` fragment for session resumption, and exports to SVG/PNG at readable size in both themes.
- Reordering a participant under `layout: manual` writes only the participant order; positions are never written.
- Story playback steps through messages in authored order; the viewer HTML shows the same picture.

## Test / gate

`pnpm check`, focused unit tests for the family and dialect tables, `#dev/spec-check` fixtures for the kind, and real browser evidence in both themes; viewer/export parity for every acceptance picture. Local mode, read-only guards and existing architecture behaviour stay unchanged. The owner authorized the authoring track to start on 2026-10-04 as a parallel V2 track; it still never enters a V1 dependency chain and never touches `server/managed/`.

## Steps and checks

Depends on DG-91 D1–D5 merged. Files: `src/spec/dialect/` (sequence tables only, behind `kind: sequence`), `src/layout/families/sequence.ts` (new), `src/nodes/sequence/` (new: lifeline, activation, fragment, note), `src/edges/message-edge.tsx` (new), `src/chrome/build-legend.ts` (message kinds), `workspace/starters/sequence/*.yaml`, `catalog/parts/generic.yaml` (protocols → `kind: protocol`, `usableIn`), `docs/dialect-v2.md` (sequence section), `scripts/tests/sequence-layout.test.mjs` (new).
1. Dialect: `participants[]` (`id`, `title`, `type`, `ref`), `messages[]` with sugar `a -> b: label` and map form (`kind`, `protocol`, `security`, `step`), `fragments[]` (`type`, `title`, `from`, `to` message ids or indices, nested `fragments`), `notes[]` (`at`, `side`). Validation: unknown participant, fragment range order, nesting, `not-for-kind` for `direction`.
2. Family: deterministic placement as in RS-08 §4; `manual: reorder`; sheet paging when height exceeds the export budget; measurement through the shared probe.
3. Rendering: lifeline header reuses the node card with the participant's catalog icon; activation bars; fragment frames with the pentagon label; three arrowheads; return as dashed; self-message loop; protocol chip from the architecture edge.
4. Lenses: *Full* / *Compact*; stories step through messages; legend lists message kinds present.
5. Starters: blank, request-response, https-handshake, oauth-code; each compiles and is in the thumbnail set.
Checks: unit tests for order, widths, activations and fragment padding on fixture files; geometry check reports zero overlaps for every starter; browser proof of the HTTPS starter in both themes with story playback; export parity in the viewer HTML.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work.
- [x] Verify the acceptance criteria.

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
