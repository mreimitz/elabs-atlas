---
type: "Roadmap Item"
title: "User feedback: marked-up screenshots filed as GitHub issues"
description: "Any signed-in person can press a lightbulb beside the notification bell, mark areas of the frozen screen with boxes, arrows or freehand pen, comment on each mark with the existing comment box, and send it as a bug or feature request; the server stores the feedback and files one GitHub issue per submission with the screenshot inline, using a repository and token an administrator sets in Settings."
tags: ["roadmap", "DG-308"]
timestamp: "2026-11-02T05:24:23Z"
status: "done"
---

# User feedback: marked-up screenshots filed as GitHub issues

## Goal

Any signed-in person can press a lightbulb beside the notification bell, mark areas of the frozen screen with boxes, arrows or freehand pen, comment on each mark with the existing comment box, and send it as a bug or feature request; the server stores the feedback and files one GitHub issue per submission with the screenshot inline, using a repository and token an administrator sets in Settings.

## Why it matters

Users find bugs and missing features first; a one-click, in-context report with the exact page and a marked screenshot turns that into a tracked GitHub issue without anyone retyping it.

## Milestones

- [x] Capture: the lightbulb (separator, left of the bell, in both header variants) freezes the page as a PNG rendered in the browser; checked on Home, a diagram canvas, the YAML editor and a document
- [x] Server: migration with feedback and feedback_settings tables; token sealed with the deployment keyring and never returned or logged; POST /api/feedback (PNG <= 5 MB, rate limit per person); admin settings routes with a connection test; server-side admin checks
- [x] Filing: one issue per submission (Bug or Feature request, title, numbered mark comments, page, document, version, browser); screenshot committed to the atlas-feedback branch and shown inline; failures kept and retried; labels bug/enhancement plus atlas-feedback
- [x] Overlay: full-screen dialog over the frozen picture with Box, Arrow, Pen, Undo, Delete; numbered chips; each mark commented through CommentComposer in a feedback mode (no mentions, modes or pictures); Esc cancels with a confirm when marks exist
- [x] Lists: My feedback on the Personal tab with status (sent, filed, failed, closed on GitHub); administrator Feedback tab with repository, token, test, every submission and Resend
- [x] Proof: unit tests with a fake GitHub, focused DB suite for routes and permissions, one hosted walk step, overlay screenshots reviewed for design; pnpm gate --full green

## Status after the proof (2026-11-02)

Shipped on main as bc595fa5 (with 3c9985aa). Proof on main ef5033a3: `gate --full` green (unit tests with a fake GitHub in `managed-feedback.test.mjs`, `feedback-model.test.mjs`, `feedback-ui.test.mjs`), DB suite `managed-feedback` 12/12, full walk `feedbackWalk` passed (settings, token custody, connection test, lightbulb over a modal, box and arrow marks with comments, one contents PUT and one issue POST to the fake GitHub, no mentions or e-mail, My feedback and the administrator list, phone width). The overlay had its design review before landing (phone-width composer and marks list fixed then).

Closed by the walk checks (2026-11-02): `feedbackCaptureWalk` (465b2ac8, with the tooltip fix d04def34) captures a diagram canvas, the YAML editor and a Markdown document. Each picture is loaded, has the window's proportions and more than one colour. Cancel without marks closes, and no tooltip is left open: the lightbulb's tooltip opened when the overlay handed focus back and covered the toolbar, so it now opens on keyboard focus only (unit test in `feedback-ui.test.mjs`, fail-without-fix shown). In the browser, Undo takes back the last comment and then the mark, Delete selected mark renumbers the rest, and Escape with marks asks "Discard this feedback?" (Keep editing keeps the marks, Discard closes). Each check was shown failing against a broken product. Focused walk on d04def34: `atlasLinksWalk,feedbackCaptureWalk` 110/110, `feedbackWalk,feedbackCaptureWalk,feedbackFixesWalk` 74/74.

Not covered: the screen-share fallback (`getDisplayMedia`), used only when the in-browser capture fails, is not exercised.

## Linked research

No linked research yet.

## Owner decisions (2026-11-01)

- The screenshot shows inline in the issue: Atlas keeps the bytes and also commits a copy to a side branch (`atlas-feedback`) of the configured repository; only people with repository access can see it.
- One issue per submission: one type (Bug or Feature request) and one title; numbered marks each carry one comment.
- Drawing tools: area box, arrow, freehand pen. Mark comments use the existing comment composer.
- Each person sees their own submissions with a status; administrators see all of them in Settings and can resend a failed one.
- The lightbulb stays clickable while any modal dialog is open; above the dark overlay it shows in a slightly different colour so people see it can be clicked. Capturing then includes the open dialog and leaves it unchanged.

## Lead's calls (changeable)

- Capture renders the DOM in the browser (no permission prompt); the screen-capture API is only a fallback when rendering fails.
- The lightbulb is always shown to signed-in people. Feedback is always saved in Atlas; it is filed to GitHub once an administrator has configured a repository and token (saved-but-unfiled items are filed automatically when configuration appears).
- Token: a fine-grained personal access token for the one repository (Issues and Contents read/write), sealed with the deployment keyring, never returned to a browser and never logged.
- The issue names the submitter by display name; no e-mail address. User text is quoted and `@` is neutralized so an issue never pings GitHub users.
- No MCP tool and no blackout tool (not asked for).

## Contract

All routes need a signed-in session; unsafe methods need Origin + `X-CSRF-Token`, as every managed route. Administrator checks happen on the server.

Feedback (JSON shape returned by every route below):

```text
{ id, kind: "bug"|"feature", title, status: "saved"|"filed"|"failed"|"closed",
  issueNumber: number|null, issueUrl: string|null, createdAt, updatedAt,
  submitter: { id, displayName }, page: { url, documentTitle: string|null },
  marks: [{ number, shape: "box"|"arrow"|"pen", comment }],
  lastError: string|null   // administrator lists only; null elsewhere
}
```

- `POST /api/v1/feedback` (multipart, `Idempotency-Key` UUID): part `feedback` (JSON `{kind, title 1..200, marks 0..30 with comment 1..4000, context: {url, route, documentId|null, documentTitle|null, viewport: {width, height}, devicePixelRatio, userAgent, theme, releaseVersion|null}}`) and part `screenshot` (`image/png`, at most 5 MiB, the marks already drawn in). 201 Feedback. Rate limit 10 per person per hour (429). Filing starts after commit, never inside the request.
- `GET /api/v1/feedback/mine`: `{ items: Feedback[] }`, newest first, at most 100. Refreshes the GitHub state of filed items last checked over 10 minutes ago (bounded, best effort).
- `GET /api/v1/feedback/{id}/screenshot`: the PNG, to its submitter or an administrator; otherwise 404.
- `GET /api/v1/admin/feedback`: `{ items: Feedback[] }`, every submission, newest first, paged as the users list is.
- `POST /api/v1/admin/feedback/{id}/resend`: files again now; 200 Feedback.
- `GET /api/v1/admin/feedback-settings`: `{ repository: "owner/name"|null, tokenSet, tokenHint: "…abcd"|null, updatedAt, updatedBy: {id, displayName}|null }` with an ETag.
- `PUT /api/v1/admin/feedback-settings` (`If-Match`): `{ repository, token? }` (`token` absent keeps it, `null` clears it). 200 settings.
- `POST /api/v1/admin/feedback-settings/test`: `{ ok, problem: string|null, canWriteIssues, canWriteContents }`, never the token.

Filing (server): commit the PNG to `feedback/YYYY/MM/<id>.png` on branch `atlas-feedback` (created from the default branch when missing), then create the issue with labels `bug` or `enhancement` plus `atlas-feedback`, the screenshot as `https://github.com/<repo>/blob/atlas-feedback/<path>?raw=true`, the numbered comments, page, document title, Atlas version and browser. Failures keep the row (`failed`, `lastError` without secrets) and retry with backoff; replicas claim rows with `FOR UPDATE SKIP LOCKED`. The GitHub API base URL is configurable by environment for tests only.
