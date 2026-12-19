---
type: "Research Note"
title: "RS-26 study 4: presenter and audience window synchronization"
description: "A prototype of a presenter window and an audience window compared over BroadcastChannel, window.postMessage with an opener reference, and localStorage storage events: latency, who owns state and focus, and behaviour when a window closes, reloads or crashes, with five runs per channel in Chromium; the channel and ownership rules DG-291 adopts, and the questions the data cannot answer (phone remote, cross-device)."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-12-19T08:59:10Z"
status: "final"
---

# RS-26 study 4: presenter and audience window synchronization

**Question** (study plan, study 4): between a presenter window and an audience window of one
browser, who owns focus and state, which channel carries it, what happens on close, reload,
crash and a second presenter tab, and what does cross-device sync need?

**Alternatives** (study plan): (a) BroadcastChannel with the presenter as single owner,
(b) URL hash replication, (c) a server relay over SSE. Prototyped and measured: (a), plus two
same-browser channels as comparators, **postMessage** (opener reference or the `window.open`
handle) and **storage** (localStorage `storage` events). (b) was not prototyped: a hash is a
bootstrap for a window that starts late, not an update channel (rewriting the hash on every
camera frame pollutes history), and the reopened-audience scenario below already covers the
bootstrap job through the presenter. (c) was not built: S16 forbids storing anything about a
session and a relay is a new hosted surface (see the owner question).

## Set-up

- **Machine**: Apple M4 Max, 16 cores, 64 GB, macOS 26.7, Node v22.22.0; Chromium 153.0.8010.12
  (Playwright), headless. Load average 5.7 to 9.3 over the 15 runs (other sessions running).
- **Prototype**: [scripts/spikes/rs26/study4/](../../../../scripts/spikes/rs26/study4/)
  (`presenter.html`, `audience.html`, `transport.js`, `run.mjs`), a static page on port 5294.
  The **presenter owns all state** (10 scenes by 3 beats plus a camera, kept in sessionStorage).
  The audience is a follower: it never navigates alone; its keys are forwarded to the presenter
  as requests; frames carry a sequence number so stale or out-of-order frames are dropped. On
  load a presenter announces a claim with a timestamp: the newer claim wins and the other is told
  (`displaced`). The presenter pings every 500 ms and shows "no audience" after 1.5 s without a
  pong; an audience that loses the presenter shows "Reconnecting" after 1.5 s and sends `hello`
  every 300 ms until a frame arrives. An audience that reopens sends `hello` and the presenter
  answers with the current frame; nothing is stored on a server.
- **Runs**: 5 runs per channel (15 scenarios), each in a fresh browser context. Latency is the
  difference of `performance.timeOrigin + now()` between sender and receiver in two windows of one
  browser process, and Chromium coarsens that clock to 0.1 ms; values near 0 mean "under a
  millisecond". Pooled samples: median / p95 / max.
- **Harness stall, fixed**: the first runs hung for over 10 minutes because crashing a popup with
  `Page.crash` also crashed the presenter (they share a renderer process, finding A4 below) and
  the awaited CDP call never returned. The crash case is now its own scenario with the call not
  awaited, every context close is bounded, and the script has a 600 s deadline of its own. The
  full run takes about 4 minutes.

## Results

| Scenario | BroadcastChannel | postMessage | storage events |
| --- | --- | --- | --- |
| Both windows report focus after the audience opens | yes (5/5) | yes | yes |
| A1 20 presenter steps: frames applied | 20/20 each run | 20/20 | 20/20 |
| A1 step latency, send to applied (ms, median / p95 / max, n=100) | 0.4 / 0.6 / 0.7 | 0.4 / 2.6 / 17.6 | 0.5 / 2.7 / 9.9 |
| A1 step latency to next frame in a background window (median / p95 / max) | 0.5 / 5.6 / 49 | 0.5 / 17.7 / 51 | 0.5 / 22.5 / 49 |
| A2 camera drag, 60 updates in about 1 s: frames applied, final camera equal | 60/60, equal | 59 to 60 of 60 (coalesced), equal | 60/60, equal |
| A2 camera latency (ms, n about 300) | 0.2 / 0.4 / 2.9 | 0.2 / 0.3 / 0.6 | 0.2 / 0.3 / 0.4 |
| A2 frames dropped as out of order | 0 | 0 | 0 |
| K2 key in the audience steps the presenter exactly once (5/5), key to applied (ms, median / max) | 0.8 / 1.0 | 8.5 / 11.7 | 4.8 / 16.7 |
| K3 typing in the presenter's notes box, then arrows, leaves the scene alone | yes (5/5) | yes | yes |
| K4 presenter's focused notes box stays focused after 3 remote frames | yes (5/5) | yes | yes |
| A6 audience reload: time to the current frame (ms, median / max) | 8.1 / 9.2 | 7.8 / 12.6 | 8.0 / 9.6 |
| A3 audience closed: presenter notices (ms, via the `bye` sent on pagehide) | 0.4 / 0.5 | 0.3 / 0.4 | 0.5 / 0.5 |
| A5 audience reopened: click to current frame (ms, median / max) | 31.6 / 42 | 39.3 / 44.6 | 38.7 / 42 |
| A7 presenter reload: audience back on the same frame; time to that frame (ms, median) | yes (5/5); 6.2 | yes; **1493** | yes; 6.1 |
| A7 audience shows "Reconnecting" during that gap | no | **yes** | no |
| A8 second presenter tab: the first is told it was displaced (ms) | 10.9 / 11.7 | **never (3 s), 5/5** | 11.2 / 12.9 |
| A8 key on the displaced first tab still reaches the audience | no (5/5) | **yes** | no |
| A8 key on the newer tab reaches the audience | yes | **no** | yes |
| A9 audience on another origin (localhost against 127.0.0.1): frames received | 0 (stays "Waiting") | 0 | 0 |
| A10 audience in another browser profile: frames received | 0 | 0 | 0 |
| A4 audience renderer crash: presenter page survives | **no (5/5)** | **no** | **no** |

Reading the table:

- **Latency is not a differentiator.** All three channels deliver in under a millisecond at the
  median; the p95 and max differ (BroadcastChannel max 0.7 ms against 17.6 ms for postMessage and
  9.9 ms for storage) but all are far under one frame. The "to next frame" row is a rendering
  figure for a background window and is unreliable in headless Chromium (a hidden window gets no
  frames); it is not used.
- **Failure behaviour is the differentiator.** postMessage needs an opener or window handle, so
  after a presenter reload the audience waits for its ping timeout (1.5 s) before it reconnects,
  shows "Reconnecting" and recovers in about 1.5 s (A7); it cannot see a second presenter tab at
  all (no handle), so "last presenter wins, the other is told" cannot be implemented (A8: never
  told, and the old tab keeps steering the audience). BroadcastChannel and storage recover in
  about 6 ms and detect the second tab in about 11 ms.
- **BroadcastChannel vs storage**: equal on every scenario here; storage events add a write to
  localStorage per frame (60 per second during a camera drag) and are not delivered inside the
  writing window; K2 key-to-applied is slower (4.8 against 0.8 ms median, max 16.7). Neither
  has a reason to be chosen over BroadcastChannel except a browser without it (none supported).
- **Focus (K2 to K4)**: in all channels the audience window forwards its arrow keys to the
  presenter, which steps exactly once (5/5) and moves no focus: a frame arriving from the
  audience never took focus from the presenter's notes box. Typing in an input does not step.
  Headless runs report `document.hasFocus()` true for both windows; real operating-system focus
  and window stacking were not exercised (see Not verified).
- **A9 and A10 are the boundary of the whole approach**: a different origin or profile receives
  nothing on any of the three channels. This is why "two windows of one browser session" (R4)
  is a hard limit and why a phone remote needs a server (owner question below).
- **A4 is a finding, not a pass**: a popup opened with `window.open` and an opener reference
  shares a renderer process with the presenter, so an audience crash took the presenter down in
  5/5 runs on every channel. The prototype's audience windows kept the opener. BroadcastChannel
  does not need the opener, so the audience can be opened with `noopener` (a separate process);
  that was not measured (see What would change it and Not verified).

## Decision

DG-291 syncs the audience window over BroadcastChannel (one channel per story session, frames
carrying a sequence number); the presenter window owns focus and all navigation state, and the
audience forwards its keys to the presenter as requests and never navigates alone; two
presenter tabs resolve by the newer claim (last presenter wins, the displaced tab is told); an
audience window that reopens or reloads sends `hello` and receives the current frame from the
presenter, a presenter reload re-sends it within about 10 ms; the audience shows "Reconnecting"
after 1.5 s without a presenter; nothing is written to the server.

Budgets measured for this decision (Apple M4 Max, Chromium 153, 5 runs, the prototype, worst
observed plus 25 % rounded up to the next 5 ms where applicable): presenter step to the
audience window 5 ms, audience key to the presenter's step 5 ms, camera frame 5 ms; audience
reload or reopen to the current frame 55 ms; presenter reload to the audience frame 15 ms;
second-tab detection 25 ms; presenter notices a closed audience 5 ms. These are same-browser,
headless, localhost figures for the transport only and do not include rendering the scene (study 8's
budget covers that).

## Decisions (2026-11-06)

- **Phone remote: not in the first release** (owner, 2026-11-06, option (a) below). Present stays in one
  browser; a phone or a second device opens the published story as a reader. No server relay is built.
- **Audience window opens with `noopener`** (lead ruling, 2026-11-06, following the data above): an
  audience crash cannot take the presenter down, and the audience asks for the current frame with
  `hello`; the presenter notices a closed audience by the missing ping.

## Owner questions this study prepared (resolved)

1. **Phone remote and cross-device sync.** No same-browser channel reaches a phone or a second
   profile (A9, A10 receive 0 frames). Doing it needs a server relay, a new hosted surface that
   carries presenter state between devices. Options: (a) not in this release (Present stays one
   browser; the phone is a viewer of the published story); (b) a relay that holds only the
   current frame of a live session in memory, sent per session over SSE, signed-in colleagues
   only (S12), nothing persisted (S16), revoked at once with the story (S14); (c) a persisted
   session record, which S16 rules out. This note recommends deciding (a) or (b) before the
   Present milestone for the phone remote; it does not recommend (c).
2. **Audience window opening**: whether the product opens the audience with `noopener`
   (isolates a crash, needs the audience to ask for the frame by `hello` as designed) or keeps
   an opener (lets the presenter see the window close faster than a ping). The data above
   favours `noopener`.

## What would change it

- **A browser without BroadcastChannel or with partitioned storage** (third-party contexts, a
  locked-down VPN browser): then the presenter and audience would be in different storage
  partitions and sync would fail; the fallback would be the storage channel measured here
  (same behaviour) and the failure would show as "Waiting for presenter".
- **A real operating-system focus problem**: if a second display, a full-screen audience window
  or the operating system's stacking steals keyboard focus from the presenter on a frame, the
  rule "frames never move focus" needs a visible test on real hardware.
- **Opening with `noopener`** turns out not to isolate the process or loses reconnection, then
  the crash coupling (A4) stays and the item states it as a known limit.
- **The relay decision**: choosing (b) above adds a transport next to BroadcastChannel and a
  second owner of state (the server's current frame); the single-owner rule then needs the
  presenter to remain the writer.

## Not verified

- Real operating-system window focus, stacking, full-screen on a second display; real keyboard
  focus return when the audience window is closed. Everything here is headless Chromium.
- Safari and Firefox (BroadcastChannel is supported in current versions; behaviour of a popup and
  its process sharing in them is untested), a locked-down corporate browser, private windows.
- Opening the audience with `noopener` and the crash isolation it should give (A4).
- Cross-device behaviour of any kind, and any server relay: not built, not measured.
- Throttling of a background tab (a presenter on another virtual desktop), a sleeping laptop, and
  hundreds of frames per second. The camera test sent 60 frames in about a second.
- Machine load was 5.7 to 9.3 on 16 cores (other sessions); no idle run was made.

# Citations

- [Study plan, study 4](../outputs/2026-10-31-study-plan.md) — question, alternatives, decision template.
- [Storytelling decision register](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-decision-register.md) — S12, S14, S16, S17 and R4 (two windows of one browser session, presenter owns focus).
- [DG-291 item](../../../Roadmap/completed/DG-291-present-mode/item.md) — Present; its open points on the phone remote and two presenter tabs.
- [Study 10 note](2026-11-01-study-10-renderer-ownership.md) — method and machine.
- Spike code: [scripts/spikes/rs26/study4/](../../../../scripts/spikes/rs26/study4/). Raw results outside the bundle: `.local/review/story/study-4/results.json` (git-ignored).
