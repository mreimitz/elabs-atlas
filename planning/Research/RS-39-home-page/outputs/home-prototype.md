---
type: "Source Reference"
title: "Interactive Home prototype"
description: "Self-contained HTML of the approved Home concept in five states (returning author, new user, reader, narrow window, slot states) with an example light and an example dark theme. Every colour is written as the theme token it stands for; the values are examples, the content is sample data."
resource: "./home-prototype.html"
tags: ["research", "source", "RS-39"]
timestamp: "2026-11-30T18:45:00Z"
status: "captured"
---

# Interactive Home prototype

## Provenance

Written for RS-39 on 2026-11-30 from the design canvas the owner approved that day (third version). One file, no build step. It loads Source Sans 3 and Source Code Pro from Google Fonts and falls back to the system faces offline. It connects to nothing and saves nothing. The dark bar at the top ("Prototype") is not part of the design.

## The colours are an example

Every colour in the file is written as `var(--token)` with the name of the theme token it stands for (`--background`, `--card`, `--foreground`, `--muted-foreground`, `--border`, `--rule`, `--input`, `--primary`, `--primary-foreground`, `--primary-text`, `--hairline-ink-strong`, `--muted`, `--chart-N`). The values are declared once, at the top of the file:

- "Example light" holds the values read from the light theme of a hosted deployment on 2026-11-30.
- "Example dark" is approximated from `DESIGN.md`. The owner has not reviewed it.

They exist so the file opens without the application. They are not the design. The application takes each role from the active theme and never copies a value from this file; the map is in the [build specification](./2026-11-30-home-build-spec.md), section 4. The same holds for type sizes, radii and the hairline measures, which stand in for the `--text-*`, `--radius` and `--hairline-*` tokens, and for the hairline elements themselves, which the prototype draws with its own CSS and the application draws with the existing utilities.

Three names in the file are not theme tokens: `--primary-tint` and `--hairline-stripe-ink` (roles the application draws through a component or a utility) and `--standin-ink` / `--standin-dark` (cover pictures and avatars, which the application renders itself).

## Local artifact

Open [the interactive HTML](./home-prototype.html). The bar switches the state and the example theme; each state has an address.

| State | Address | State image |
| --- | --- | --- |
| Returning author | `#returning` | `scripts/spikes/rs39/states/01-returning-light.png`, `06-returning-dark.png` |
| New user, first visit | `#new-user` | `02-new-user-light.png`, `07-new-user-dark.png` |
| Reader, never authors | `#reader` | `03-reader-light.png` |
| Narrow window (820 px) | `#narrow` | `04-narrow-light.png` |
| Slot states: quiet day, loading, one slot failed | `#states` | `05-states-light.png` |

The state images were captured from this file at 1440 px wide (820 px for the narrow state) in Chromium. They show layout and content, not colour.

## What is sample data

Everything. People, titles, folders, projects, products, counts, dates, the announcement, the pinned set and the published-work figures were written for the prototype and name no real person or workspace. Cover pictures are stand-ins drawn with chart colours.

## What the prototype only pretends

No control does anything except the state and theme switches. The search field does not search. Lists do not filter. Nothing loads, fails or retries; the slot states are drawn.
