---
type: "Roadmap Item"
title: "Phone hit areas of at least 44 px in the shared top bar, story reader and document chrome"
description: "On a 390x844 phone, in Light and Dark, every control of the shared top bar, the story opening and reader, and the document chrome reaches a 44x44 hit area, and the Menu button sits fully on screen."
tags: ["roadmap", "DG-616"]
timestamp: "2026-12-19T19:15:08Z"
status: "planned"
priority: "P1"
mcp: "n/a: hit-area sizes of existing reader chrome, no hosted capability"
---

# Phone hit areas of at least 44 px in the shared top bar, story reader and document chrome

## Goal

On a 390x844 phone, in Light and Dark, every control of the shared top bar, the story opening and reader, and the document chrome reaches a 44x44 hit area, and the Menu button sits fully on screen.

## Why it matters

DG-544's phone walk measured 32 px and smaller controls in the chrome every story and document shares ([finding of 2026-12-19](../../../docs/findings/2026-12-19-phone-hit-areas-shared-chrome.md)); the whiteboard launch gate covers only board-owned controls, so readers on phones still meet targets below the 44 px guideline.

## Milestones

- [ ] Every control listed in the 2026-12-19 phone hit-area finding reaches 44x44 at 390x844 in Light and Dark: top bar Menu, View only and More; story opening tabs and Play; story reader Back, Presenter view, More, Flow, stop dots and pad buttons; document Copy link to section.
- [ ] The top bar Menu button no longer sits off screen at x=-4.
- [ ] A browser walk check measures these controls at 390x844 in both themes and fails on any below 44 px.

## Linked research

No linked research yet.
