---
type: "Roadmap Item"
title: "Gallery walk waits for its pictures"
description: "The hosted walk's documentGalleriesWalk measures the gallery layout only after all ten pictures have mounted and loaded, and fails with a clear message when they do not arrive."
tags: ["roadmap", "DG-282"]
timestamp: "2026-10-31T09:21:27Z"
status: "done"
---

# Gallery walk waits for its pictures

## Goal

The hosted walk's documentGalleriesWalk measures the gallery layout only after all ten pictures have mounted and loaded, and fails with a clear message when they do not arrive.

## Why it matters

The step's load wait passed with no pictures mounted (an empty set counts as all loaded), so it measured empty frames and turned the walk red on 2026-10-31 although the galleries draw correctly.

## Milestones

- [x] openIn() requires the expected ten pictures before checking that each is loaded; a timeout fails with a plain message
- [x] The step is red alone without the change and green alone twice with it; pnpm gate and pnpm gate --full are green

## Evidence

- The full walk on main (2026-10-31, `node_modules/.cache/atlas-gate/logs/2026-10-31T01-36-07-824Z-walk.log` in the main checkout) failed three steps: documentGalleriesWalk, suggestionMenuWalk and documentCommentsWalk.
- suggestionMenuWalk and documentCommentsWalk were each green alone twice on dc3022e6: load flakes under the full walk, no change made.
- documentGalleriesWalk was red alone on dc3022e6 and, bisecting the code commits, also red alone at 97b07f2c and at a8918aaf: the step has been timing-dependent since before the recent commits, not broken by one of them.
- A diagnostic poll (reverted) sampled `{"tiles":10,"imgs":0,"ok":true}`: the tiles had mounted but none of their pictures had, and `[].every(...)` is true, so the wait passed and the layout was measured on unloaded pictures (no natural size, so the painted left and right came out null). Screenshots taken after the pictures loaded show the galleries drawn correctly in light and dark; the product is unchanged.
- With the wait requiring ten mounted and loaded pictures, the step was green alone twice. Reverting only the wait turned it red with the same failure as main ("each feature picture fills its card's media area"); restoring it turned it green again.

## Linked research

No linked research yet.
