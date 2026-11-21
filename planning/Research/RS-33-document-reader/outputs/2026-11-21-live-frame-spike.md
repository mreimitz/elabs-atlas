---
type: "Research Output"
title: "Live frame spike: the reading frame laid over three hosted documents"
description: "The proposed tracks and type scale injected as a stylesheet into the hosted Web view of the three reviewed documents on 2026-11-21, with the measured line lengths and edges, what followed the new grid lines without a code change, what broke, and the numbers behind the hub detection."
tags: ["research", "output", "RS-33"]
timestamp: "2026-11-21T12:10:00Z"
status: "review"
---

# Live frame spike

Date: 2026-11-21, hosted Atlas, 1440 by 900, light theme. Method: one `style` element with
[`scripts/spikes/rs33/frame-override.css`](../../../../scripts/spikes/rs33/frame-override.css) added
to the open page from the browser, then measurements from the rendered DOM. View only: no document
was edited and nothing was saved. The sheet was removed afterwards.

## 1. What the spike proves

| Question | Result |
| --- | --- |
| Does the measure land where the concept says? | Body 19/31 on a 608 px track. Six long paragraphs of the whitepaper: 65 to 75 characters per line on average, 71 to 82 on full lines. Three of the project page: 71 to 76 on average, 79 to 85 on full lines |
| Do blocks keep their edges? | Whitepaper: 53 blocks on text (one left edge), 17 on wide (928 px), 3 on full. No block wider than its track |
| Do the existing subgrid rules follow new named lines? | Yes, without a change: band children, the editorial hero and tables took `body` and `wide` from the new template. Includes were not re-measured in this spike |
| Can `full` mean the document area? | Yes: with the prose offset by 248 px the bands ran from the document area's start to the pane's end |
| Does centring figures need more than alignment? | No: `align-items: center` on the figure centred every diagram on its track |

## 2. What it found

| # | Finding | Consequence |
| --- | --- | --- |
| F1 | A `columns` block that rhythm rule R2 had demoted to the body track drew two 280 px columns | `columns` joins R2's exempt roles; a column block on a track narrower than 640 px stacks (frame contract, section 4) |
| F2 | The main hero grew from 918 to 1014 px: the title wraps to two lines on the text track | The frame must not reach the hosted app without the masthead; the two items deploy together |
| F3 | The longest band grew from 1368 to 1550 px | The band cap is needed with the frame, not later (archetypes contract, section 6) |
| F4 | Offsetting the prose with a margin made the pane scroll sideways | The rail is a column of the reader's own grid, never a margin on the prose |
| F5 | The whitepaper grew from 15 556 to 19 990 px of scroll height (+28 percent) | Longer pages make the outline rail and its progress line more valuable; reading time must come from words, not from height |
| F6 | The green page-break rule is an owner request of 2026-10-21 (DG-159: "a new section is easy to see"), not an accident | The chapter opener (hairline, number, title) takes over that job; recorded as decision D10 in the concept paper |
| F7 | A figure's size is known only after the browser has drawn it; nothing is stored on the server or in browser storage (`render-figure.tsx`) | Reserved space needs a remembered size (figures contract, section 3); the role table cannot place a figure by its size |

## 3. Hub detection: measured

A directory block is a list or table in which every entry starts with an asset link.

| Document | Words | Words inside links | Directory lists | Directory tables | Includes | Heading directly under a heading |
| --- | --- | --- | --- | --- | --- | --- |
| Whitepaper | 4700 | 1 percent | 0 | 0 | 0 | 0 |
| Knowledge base | 997 | 14 percent | 6 | 0 | 12 | 12 |
| Project page | 1356 | 31 percent | 0 | 13 of 16 | 0 | 1 |

Three directory blocks separate the two hubs from the article with a wide margin on both sides, so
the rule is a count, not a share of words. On the project page the 13 directory tables have first
columns between 104 and 516 px wide: one shared column template removes that.

## 4. Limits

One viewport, one theme. The spike has no rail, no lane content and no masthead: it shows the frame
and the type only. Tables kept their 14 px text (the override did not reach their cells). Sub-headings
below the chapter level kept today's sizes.

# Citations

- Hosted Atlas, 2026-11-21: documents "Maximizing Data Value in the Age of AI", "Sense MCP knowledge
  base" and "Sales Reporting, Forecasting & Pipeline Monitoring", Web view, measured in the browser.
- [`scripts/spikes/rs33/frame-override.css`](../../../../scripts/spikes/rs33/frame-override.css).
- Code read: `src/managed/document-web/web-grid.css`, `web-layout.ts`, `role-tracks.ts`;
  `src/managed/figures/render-figure.tsx`; `src/index.css` (the page-break rule, DG-159).
- [Concept paper](./2026-11-21-document-reader-concept.md).
