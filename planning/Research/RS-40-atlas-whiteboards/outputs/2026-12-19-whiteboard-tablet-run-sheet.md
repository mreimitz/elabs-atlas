---
type: "Research Output"
title: "Whiteboard tablet run sheet"
description: "The owner's session on the reference Android tablet for the Whiteboard launch gate: the measured open run, the finger and pen gestures by hand, the 240 fps pen-latency count, and the sheet the numbers go on."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-20T09:52:04Z"
status: "review"
---

# Whiteboard tablet run sheet

This sheet is for launch-acceptance row G2: the same boards and gestures as the desktop timing
run (G1), done by hand on the reference tablet with finger and pen. The owner, or a tester the
owner names, runs it. An agent prepared it and does not stand in for the person holding the
tablet.

The tablet thresholds are not fixed yet. The owner's first full run sets them (supervisor
decision 2026-12-19, recorded in the launch item's log). So this first run records numbers and
the owner's call; it passes or fails only against thresholds once they exist.

## Before the session

- **Device facts.** Write down the tablet model, Android version, Chrome version, display
  refresh rate and pen model. Use the same tablet as the editor study.
- **Build.** Use a checkout of the commit that is going to be released, with `pnpm install` and a
  production build. The driver starts its own throwaway hosted Atlas on the Mac's loopback. It
  never uses the owner's server on port 6181.
- **Cable and checks.** Connect the tablet over USB with USB debugging on, Chrome open on it,
  and the screen kept awake. Then run
  `node scripts/tests/whiteboard-tablet.mjs --check` (prints the device facts and exits; exit 2
  means a setup problem).
- **Camera.** Set a camera that records at 240 frames per second on a tripod above the screen.
  It must see the pen tip and the ink. Use a lamp, not daylight that changes.
- **Quiet machine.** Run `uptime` on the Mac and start only below a load of 4. Close other apps
  on the tablet.

## Part 1: measured opens (driver)

```text
node scripts/tests/whiteboard-tablet.mjs --fixture representative-v2,stress-v2 \
  --theme light,dark --opens 40 --out .local/evidence/DG-544 --label g2-tablet --keep
```

- The driver writes `harness-g2-tablet.json`: 40 cold opens per board, theme and open mode, with
  the p50 and p95 values and the real round trip over the cable.
- Exit 0 or 3 is fine for this first run, because no tablet threshold exists. Exit 1 here can
  only come from a desktop target the driver also checks: note which one. Exit 2 is a setup
  problem; fix it and start Part 1 again.
- `--keep` leaves the server, the cable forwards and the study page open for Part 2. Stop it with
  Ctrl-C after Part 3.

## Part 2: gestures by hand

Do each gesture 20 times on `representative-v2`, then again on `stress-v2`, first with a finger
and then with the pen. The pen rows need the pen. If the pen is missing, leave those rows empty
and write "no pen" on the sheet.

| Gesture | Finger | Pen | What counts as a mistake |
| --- | --- | --- | --- |
| Pan with two fingers | 20 | n/a | the board zooms, selects or draws |
| Pinch zoom | 20 | n/a | the board pans away, selects or draws |
| Drag one sticky | 20 | 20 | the board pans, or the sticky does not follow |
| Marquee select of eight objects | 20 | 20 | a wrong count, or the board pans |
| Pen stroke (pen tool) | n/a | 20 | a missing, broken or doubled stroke |
| Whole-stroke erase | n/a | 20 | a neighbouring stroke erased, or nothing erased |
| Image drop from the tablet's files | 5 | n/a | the image lands away from the finger, or twice |
| Palm resting while drawing | n/a | 10 | any stray mark from the palm |

For each row, write the mistakes out of the tries and whether panning and dragging felt smooth
(yes, mostly, no). Note anything that surprised the tester in their own words.

## Part 3: pen latency (camera)

- Draw 10 slow strokes and 10 fast strokes with the pen on `representative-v2`, while the camera
  records.
- In a frame-by-frame player, count for each stroke the frames between the pen tip touching a
  point and ink appearing under it. At 240 fps one frame is about 4.2 ms.
- Write down the median and the highest count for slow and for fast strokes, in frames and in
  milliseconds.
- Keep the footage beside the JSON (git-ignored). Only the numbers go into the finding.

## Result sheet

| Field | Value |
| --- | --- |
| Date and tester (role only, no name needed) | |
| Tablet, Android, Chrome, refresh rate, pen | |
| Commit and build | |
| Mac load at start | |
| Opens: p95 cold open, representative Light / Dark | |
| Opens: p95 cold open, stress Light / Dark | |
| Round trip over the cable | |
| Gestures: mistakes per row (finger / pen) | |
| Pen latency slow strokes: median / highest (frames, ms) | |
| Pen latency fast strokes: median / highest (frames, ms) | |
| Felt smooth (pan, drag) | |
| Owner's call: tablet thresholds from these numbers | |

The filled sheet goes into the launch finding. The thresholds the owner sets go into the launch
item's log as a product call.

# Citations

- [Whiteboard editor launch acceptance](2026-12-05-whiteboard-editor-acceptance.md).
- [Whiteboard launch acceptance item, rows G1 and G2](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md).
- [Editor study, tablet rows S2 and S8](/Roadmap/DG-532-whiteboard-editor-study/item.md).
- [Atlas testing workflow](../../../../docs/testing.md).
