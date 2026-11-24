---
type: "Roadmap Item"
title: "Follow-up from a session: the scenes covered, as live references in a reviewed document"
description: "After presenting, turn the session history held in the tab into a draft document in the presenter's personal area that lists the scenes covered with live references and deep links, for review before sharing with colleagues who can read the story; nothing is stored about the session beyond the draft the presenter chose to create."
tags: ["roadmap", "DG-296"]
timestamp: "2026-11-24T13:15:19Z"
status: "active"
depends_on: ["DG-291", "DG-292", "DG-224"]
effort: "S (2 days)"
priority: "P1"
mcp: "n/a: creates its document through existing document calls"
---

# Follow-up from a session: the scenes covered, as live references in a reviewed document

## Goal

After presenting, turn the session history held in the tab into a draft document in the presenter's personal area that lists the scenes covered with live references and deep links, for review before sharing with colleagues who can read the story; nothing is stored about the session beyond the draft the presenter chose to create.

## Why it matters

Journey 8 and owner decision S16: the only durable trace of a session is a document the presenter deliberately creates and reviews; live references keep it current without copying content.

## Milestones

- [x] Create follow-up from the presenter view: draft document with one entry per covered scene (deep link plus the slide or story directive where one exists), in session order with detours marked.
- [x] The draft is reviewed and shared with existing document tools; nothing else is persisted (test that no session row exists).
- [x] A hosted walk step presents three scenes and creates the follow-up.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan (RS-18 output "Storytelling delivery plan") on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 study 6 (session manifest and revocation) has closed, because the follow-up's references resolve under the reader's rights, not the session's. DG-224 (document references to scenes and sections) must have landed as amended.

## User problem and resulting behaviour

The seller ends the Contoso session having covered eleven scenes on the default route plus a three-scene security detour. Today the recap is a hand-written email with screenshots that are stale a week later. The owner's direction (S16): "nothing stored about sessions" — no history, no analytics, no resume.

After this item: the ending page of Present mode (DG-291 §"endings") shows **Review follow-up** beside **Close**. Choosing it creates a draft Markdown document in the presenter's personal Documents area (`server/managed/folder-services.mjs` personal roots) titled "Follow-up: <story title> — <date>" with the heading "Topics we covered — content stays current", then one entry per covered scene in session order: the scene title, a live reference directive (`::scene` with the story reference and the scene id, for slide and native scenes alike; DG-224 as amended, in the grammar of `server/managed/document-references.mjs`), and the Explore deep link `#story/<id>/<scene-id>` (DG-289, DG-292). A detour is a nested list under the scene it left from, labelled "Detour"; a scene visited twice appears once at its first position with "revisited" after it. Presenter notes, timings, dwell times, the raw path and anything about the audience are excluded (S15 shows notes only to readers of the story; S16 forbids session traces). The draft opens in the ordinary document editor; the presenter edits and shares it with the existing document tools; readers resolve the references under their own rights (a reference to a scene they cannot read shows the existing restricted placeholder, "This part is restricted."). Once the tab is closed without creating the follow-up, nothing remains.

## Scope

- "Review follow-up" on the Present ending page and in the presenter's overflow menu during a session (so a session interrupted before the end can still produce one); on the Explore ending page for the reader's own path (same content rules).
- Draft composition in the browser from the DG-289 controller's in-tab history: covered scenes in order, detours nested, revisits collapsed, linked-section scenes referenced through their source story (DG-294 provenance), unavailable or restricted scenes listed as "a part you could not show" without title.
- Document creation through the existing document API (`document_create` on the server side) in the personal Documents root; the title, heading and a short intro line are the only generated prose.
- Export: the draft exports through `src/managed/document-export/` like any document (Markdown, bundle, PDF).
- Walk step `storyFollowUpWalk`.

## Exclusions

- Server-side session history, timings, attendance, analytics, resume or "sessions" lists (S16).
- Automatic sending, scheduling or sharing; the draft is private until the presenter shares it with the existing tools.
- Guest or external recipients (S12); the follow-up is a document for signed-in colleagues who can read the story.
- Presenter notes, Q&A capture, recording, polls, co-presenting.
- A follow-up from the audience view (the audience has no history of its own in the first release; DG-291 decides whether the audience page shows "Review follow-up" for the shared path later).
- Offline follow-up beyond the PDF export of the document (S18).

## Dependencies and blocking decisions

- DG-291: the ending page and the in-tab presenter history (DG-289 controller through DG-291).
- DG-224 as amended: the `::scene` directive resolves slide and native scenes by the scene identity of DG-287.
- DG-289 and DG-292: the deep-link form `#story/<id>/<scene-id>` (used in the entries; Explore's own ending page comes with DG-292).
- RS-26 study 6: the reader-side resolution and revocation rules the references follow.
- Owner decisions S15, S16, S18, S21 (route names may appear as the section headings of the draft).
- Blocking: none; the directive key for native scenes (`step` reuse versus a new `scene` key) is DG-224's decision and this item follows it.

## Module boundaries and contracts

- Composition is pure: `src/story-player/` (DG-289) exposes the session history as a value; a React-free function in `src/managed/` turns it into the Markdown draft; a unit test covers it with fixtures (linear, detour, revisit, restricted scene).
- Server: no new endpoint; the draft is created with the existing document create path under the presenter's permissions; the personal Documents root is used, never a shared folder.
- References: only directives that `server/managed/document-references.mjs` already parses; the draft validates with `document_validate` before it is saved, and a failed validation keeps the draft text in the tab and shows the diagnostic.
- Walk: `storyFollowUpWalk` under `walkSteps` in `scripts/tests/managed-e2e-browser.mjs`.

## UI states and recovery

| State | What the person sees and can do |
| --- | --- |
| Light / dark | Ending page action and the created document on brand-ui tokens; both themes screenshot. |
| Desktop | "Review follow-up" beside Close on the ending page; the document opens in a new Atlas tab (DG-283 behaviour). |
| Phone (≤ 480 px) | Same action in the ending sheet; the document opens in the phone editor. |
| Keyboard | Ending page actions in tab order; Enter creates and focuses the document title. |
| Empty (no scene covered) | Action disabled with "No scenes covered yet". |
| Populated | One entry per covered scene; detours nested; revisits collapsed; route names as headings when the session used named routes. |
| Restricted (a scene the presenter showed through a linked section they may read but the reader may not) | The reader's rendering shows the restricted placeholder at that entry; the presenter's draft shows the title. |
| Restricted (a scene the presenter could not show) | Entry "a part you could not show", no title. |
| Failure: document creation refused (personal root unavailable, quota, 403) | Draft text kept in the tab with Copy and Retry; the ending page stays. |
| Failure: validation of the generated directives | Diagnostic shown, draft kept, saved only after the directive is fixed automatically or the entry is reduced to a deep link. |
| Tab closed without creating the follow-up | Nothing remains anywhere (verified by the DB test). |
| Reduced motion | No transition; focus moves to the document title. |

## Acceptance criteria

1. After presenting the pilot story through eleven default-route scenes and a three-scene detour, "Review follow-up" creates one document in the presenter's personal Documents root with fourteen entries in session order, the detour nested and labelled (browser test).
2. Each entry carries a directive the document resolver accepts and a deep link that opens Explore at that scene (unit test on the composition; browser test on two links).
3. A scene shown twice appears once with "revisited"; its position is the first visit (unit test).
4. The draft contains no notes, timings, durations, attendee data or raw path (unit test asserting the absence of the fields; code review of the composition input type, which carries scene ids and order only).
5. After the walk's session and the follow-up creation, the database holds the document and nothing else attributable to the session (DB test counting rows in every managed table before and after, excluding the document and its history).
6. A reader who can read the story but not one linked section's source sees the restricted placeholder at that entry and no title (DB test with two principals plus browser test).
7. A refused document creation (simulated 403 on the personal root) keeps the draft in the tab with Copy and Retry (browser test).
8. The follow-up document exports to Markdown and PDF with the references resolved as live content at export time (export test reusing `src/managed/document-export/`).
9. Explore produces the same document shape for the reader's own path (browser test, DG-292).
10. The created document validates with `document_validate` and opens with existing MCP `document_read` (MCP test).

## Verification and evidence

- Local: composition unit tests with fixtures (linear, detour, revisit, restricted, empty).
- Database: criteria 5, 6 in the managed DB suite (`pnpm gate --db`).
- Browser: criteria 1, 2, 6, 7, 9 on the hosted app, desktop and phone, light and dark.
- Hosted: walk step `storyFollowUpWalk` (present three scenes, create the follow-up, open the document, follow one deep link).
- Production: DG-123 records one live follow-up on the owner's story if the owner asks.
- Observed: journey 8 walked with the owner and recorded in the item's log.

## Compatibility and migration

- No schema change; the follow-up is an ordinary document in an existing root.
- The document grammar is unchanged; only directives DG-224 (amended) already provides are generated.
- Existing exports, history and comments on documents apply unchanged to the follow-up.
- Nothing migrates; no session data exists before or after.

## Risks and assumptions

- Assumption: the DG-289 controller keeps the covered-scene order in the tab for the session's lifetime; if the presenter reloads the tab the history is gone and the ending page says so (acceptable under S16; the owner confirms at design review).
- Risk: a long session produces a long draft; the composition groups by route and the presenter edits before sharing.
- Risk: readers resolve references under their own rights at read time, so the document can show more placeholders than the presenter saw; the heading "content stays current" and the placeholder wording explain it.
- Assumption: DG-224's amended directive form covers native scenes; if it covers slides only, native scenes fall back to the deep link until DG-224 adds the key.
