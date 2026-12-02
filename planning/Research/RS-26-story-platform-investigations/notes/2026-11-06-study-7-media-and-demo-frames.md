---
type: "Research Note"
title: "RS-26 study 7: video sources and the demo-frame lifecycle under Atlas's security policies"
description: "CSP trace of the hosted app, the static slide render, the offline viewer and assets; a Chromium spike with one https video and one sandboxed demo page measuring which video sources play, activation on Start, the 10-second fallback, a refused frame and dispose on scene exit. The demo-frame rules are decided; the owner chose the video source model on 2026-11-06: outside link with a poster first, uploads later."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-12-02T05:29:39Z"
status: "final"
---

# RS-26 study 7: video sources and the demo-frame lifecycle

**Question** (study plan, study 7): how does a video scene get its video under Atlas's Content
Security Policies, and what are the demo scene's lifecycle rules (activation, fallback after a
stated time, dispose on exit), measured rather than assumed?

**Compared** (video source): (a) an upload-only video asset kind; (b) an outside https link only,
with a poster; (c) both, outside link first. (Demo frame): activation on load versus on a
deliberate Start; fallback by timer only versus by the link preview's `frameable` check plus
timer; dispose by hiding versus by removing the frame.

**Standing**: the demo-frame rules below are decided by this study (the brief allows it). The
video source model is the **owner's decision and awaits the owner**; this note prepares it.

## Set-up

- **Machine**: Apple M4 Max, 64 GB, macOS 26.7, Node v22.22.0.
- **Browser**: Chromium 153.0.8010.12 (`@playwright/test` 1.63.0), viewport 1280×720.
- **Spike**: [study-7 media spike](../outputs/2026-11-06-study-7-media-spike.mjs). One Node https
  server on port 5293 with a run-time self-signed certificate answers as two origins:
  `https://localhost:5293` (the Atlas side) and `https://127.0.0.1:5293` (the outside side). The
  host page carries the CSP read from the shipped source, so the spike cannot drift from it;
  the video is a 3-second webm (8 KB) recorded at run time by Playwright, and the poster is a
  screenshot of its first frame, so no binary is committed. The host script is a minimal demo
  adapter using the link preview's sandbox and timeout read from
  `src/links/link-preview-dialog.tsx`.
  Run: `node planning/Research/RS-26-story-platform-investigations/outputs/2026-11-06-study-7-media-spike.mjs`
  (exit 0). No `pnpm dev`, no database.

## CSP trace

| Surface                                        | Where                                         | Video                                                    | Frames                    | Images                              |
| ---------------------------------------------- | --------------------------------------------- | -------------------------------------------------------- | ------------------------- | ----------------------------------- |
| Hosted app                                     | `server/managed/http.mjs:8–9`                 | no `media-src`, so `default-src 'self'`: own origin only | `frame-src 'self' https:` | `img-src 'self' data: blob: https:` |
| Static slide render (Present, export, handout) | `server/managed/presentation-render.mjs:1061` | `default-src 'none'`: none                               | none                      | `img-src data: blob: https: 'self'` |
| Offline viewer export                          | `src/viewer/html.ts:33`                       | none                                                     | none                      | `img-src data:` only                |
| Served assets                                  | `server/managed/asset-validation.mjs:234`     | not applicable (`sandbox`)                               | —                         | —                                   |

Other hosted headers that matter: `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and
`frame-ancestors 'none'` (Atlas itself is never framed). Uploads accept only PNG, JPEG, WebP and
SVG (`asset-validation.mjs:148–151`), stored inside the database and capped at 16 MB
(`server/managed/migrations/028-document-asset-uploads.sql:19`).

## Results

Video:

1. **Shipped policy, outside video: blocked.** A `securitypolicyviolation` on `media-src`,
   video error code 4, `play()` rejected with `NotSupportedError`, and 0 requests reached the
   outside host. The console names the cause: "'media-src' was not explicitly set, so
   'default-src' is used as a fallback."
2. **Shipped policy, Atlas-served video: plays** (2.5 s played, no violation). An uploaded video
   needs no policy change.
3. **Candidate policy** (shipped plus `media-src 'self' https:`), **outside video: plays** (2.5 s
   played, no violation).
4. **The poster loads under every policy**, including the static slide render, because posters
   are images and `img-src` already allows `https:`.
5. **Static slide render: no video, no frame.** The video and the demo frame were blocked
   (`default-src 'none'`); 0 requests reached the outside host for either; the poster image
   rendered. Whatever policy line the app gains, Present-as-slides, export and the handout show
   the poster only, which matches owner decision S18.
6. **Dispose cuts the download.** Exiting the scene while a trickled outside video was a quarter
   downloaded (2,050 of 8,160 bytes) paused it, emptied it (`readyState 0`, `networkState 0`) and
   closed the connection 2 ms after exit; no request followed.

Demo frame (shipped policy):

7. **Nothing before Start.** Before a deliberate Start: 0 frames in the page and 0 requests to the
   demo host.
8. **Start creates the frame with the shared rules.** The frame carried the link preview's
   sandbox (`allow-scripts allow-same-origin allow-forms allow-popups
allow-popups-to-escape-sandbox`) and `referrerpolicy="no-referrer"`; the demo host received no
   `Referer`; the page fired `load` 8 ms after Start.
9. **Slow page: fallback at 10 s.** A demo page held for 13 s was replaced by the static capture
   10,019 ms after Start; the frame was removed and its pending request aborted; the page never ran.
10. **Refused page: the timer never fires.** A page sending `X-Frame-Options: DENY` was refused by
    the browser, yet the frame fired `load` 6 ms after Start, so a timer-only adapter shows the
    browser's refusal page until the presenter leaves. The link preview's server-side check
    (`frameableFrom` in `server/managed/link-info.mjs:427`) predicted `false` for that page and
    `true` for the normal one, so refusal is caught only by asking first.
11. **Keys after a click into the frame reach only the frame.** With focus on the host, ArrowRight
    reached the host. After one click inside the live page, ArrowRight and PageDown both reached
    the frame (2 key events) and none reached the host: the controller's keys stop working until
    focus returns.
12. **Exit disposes the frame.** On scene exit the frame was removed and the page's 200 ms
    heartbeat stopped: 6 heartbeats while live, 0 in the 1.5 s after exit.

## Decision

Demo frame (decided): DG-290's demo adapter creates no frame and sends no request until a
deliberate Start demo; it first asks `link-info` for `frameable` and shows the static capture at
once when the answer is `false`; otherwise it creates the frame with the shared link-preview
sandbox and `no-referrer`, and falls back to its static capture when the frame has not fired
`load` 10 seconds after Start (the shared `FRAME_TIMEOUT_MS`); it never sends input into the
frame (no `postMessage`, no synthetic events, S17); it keeps Next, Previous and Return as
on-stage controls outside the frame, because keys pressed after a click into the frame reach
only the frame; and on scene exit it removes the frame.

Video (owner chose (c) on 2026-11-06): DG-290's video adapter sources video by **an outside https link with a
poster; uploads come later, as their own item** under the CSP rule that follows from it — (a) the shipped policy unchanged, (b) or
(c) one added directive `media-src 'self' https:` in `server/managed/http.mjs` — with the poster
shown before play and as the fallback wherever video cannot play (the static slide render, the
handout, a blocked or missing source); on scene exit it pauses, removes the source and calls
`load()`, which ends any unfinished download.

**Consequence for DG-290 acceptance criterion 6**: "a local test page that sends
`X-Frame-Options: DENY` yields the fallback within `frameTimeoutMs`" cannot pass by the timer
(result 10), and `link-info` refuses loopback and private addresses (`link-info.mjs:25–26`,
`:120–129`), so a local page gets no `frameable` answer. The browser test must supply the
`frameable: false` answer for the local page (for example by intercepting the `link-info`
request), and the criterion should say the fallback comes from that answer.

**Observation, shipped link preview**: the preview dialog tries the frame whenever `frameable` is
not `false` (`src/links/link-preview-dialog.tsx:75–77`), so when `link-info` gives no answer for a
page that refuses framing, the dialog would show the browser's refusal page rather than its
"open in a new tab" state (inferred from result 10; the dialog itself was not run).

### Owner option sheet: where does a story's video come from? (owner chose (c), 2026-11-06)

|                                    | (a) Upload only                                                                                                                                                                                                      | (b) Outside link only, with a poster                                                                                                                                                                                            | (c) Both, outside link first                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| What the author does               | Uploads the video file into Atlas, like a picture.                                                                                                                                                                   | Pastes the https address of a video file hosted elsewhere, and picks a poster picture.                                                                                                                                          | Pastes a link now; uploading comes in a later item. |
| Security policy                    | No change: Atlas-served video already plays (result 2).                                                                                                                                                              | One added line lets any https video play in the reader's browser, the same openness pictures and embedded pages already have (results 1, 3).                                                                                    | Same line as (b).                                   |
| Who can watch                      | Exactly the people who may open the story; withdrawing the file or the folder stops it.                                                                                                                              | Whoever the outside host lets in. Atlas cannot check or withdraw it. Links that need their own sign-in, and video pages such as YouTube or Stream, do not play as a video file; a page would go through the demo rules instead. | As (b) for links, as (a) for uploads.               |
| What the reader's browser contacts | Only Atlas.                                                                                                                                                                                                          | The outside host (it sees the reader's address; no referrer is sent).                                                                                                                                                           | Both.                                               |
| Cost to build                      | A new asset kind: video file types, a size limit far above today's 16 MB per file, storage outside the database row (files are kept inside the database today), streaming from the server, upload screens, captions. | The video adapter, a poster field and the policy line.                                                                                                                                                                          | (b) now, (a) later: both costs over time.           |
| Ongoing cost and risk              | Storage grows with every video.                                                                                                                                                                                      | Broken links when the outside file moves; no storage cost.                                                                                                                                                                      | Both.                                               |
| Slides, export and handout         | Poster only (result 5).                                                                                                                                                                                              | Poster only (result 5).                                                                                                                                                                                                         | Poster only (result 5).                             |

**What would change it**: a browser that fires an error rather than `load` for a refused frame
(then the timer would catch refusals too); an owner rule that demos may load on scene entry;
an owner choice of (a), which removes the policy line from DG-290.

**Not verified**: Safari and Firefox; a phone viewport; a real outside site, CDN or provider
(only a local two-origin server); the hosted app (`pnpm dev`) and the real `link-info` route
(its `frameableFrom` rule was called directly); MP4/H.264 (Playwright's Chromium was given webm
only); captions and transcripts; the size, storage and build costs in the option sheet are
estimates.

# Citations

- [Study plan, study 7](../outputs/2026-10-31-study-plan.md) — question, alternatives, decision template.
- [DG-290 item](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md) — demo and video adapters, acceptance criteria 6 to 8.
- [Study 7 spike](../outputs/2026-11-06-study-7-media-spike.mjs) — the measurements above.
- [Storytelling decision register](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-decision-register.md) — S17 (no steering of outside frames) and S18 (PDF handout of the default route only).
- [http.mjs](../../../../server/managed/http.mjs), [presentation-render.mjs](../../../../server/managed/story-render.mjs), [html.ts](../../../../src/viewer/html.ts), [asset-validation.mjs](../../../../server/managed/asset-validation.mjs) — the four policies.
- [link-info.mjs](../../../../server/managed/link-info.mjs), [link-preview-dialog.tsx](../../../../src/links/link-preview-dialog.tsx) — `frameable`, the sandbox and the 10-second timeout.
- [028-document-asset-uploads.sql](../../../../server/managed/migrations/028-document-asset-uploads.sql) — uploads stored in the database, 16 MB cap.
