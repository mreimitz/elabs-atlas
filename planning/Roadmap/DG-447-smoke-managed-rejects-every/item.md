---
type: "Roadmap Item"
title: "smoke:managed rejects every staged shared spec module (assertIllustrationRuntimeTree)"
description: "The managed image smoke test passes on main again: its illustration runtime check accepts the shared spec modules the image stages on purpose, and still rejects any other source directory under /app/src."
tags: ["roadmap", "DG-447"]
timestamp: "2026-11-23T20:31:47Z"
status: "planned"
mcp: "n/a: image smoke test fix, no hosted capability"
---

# smoke:managed rejects every staged shared spec module (assertIllustrationRuntimeTree)

## Goal

The managed image smoke test passes on main again: its illustration runtime check accepts the shared spec modules the image stages on purpose, and still rejects any other source directory under /app/src.

## Why it matters

pnpm smoke:managed fails on main with 'src/spec: unexpected source directory', so the release smoke cannot pass and /release is blocked. The check in scripts/managed-illustration-runtime-allowlist.mjs (assertIllustrationRuntimeTree, line 32, called from scripts/smoke-managed-image.mjs lines 519-526) receives only the illustration import graph, while stageSharedSpecRuntime (scripts/build-managed.mjs) deliberately stages src/spec and src/themes modules for the managed server. True since at least a7443d1c (2026-11-14); traced by the DG-335 D reviewer on 2026-11-23. DG-335 D added two more shared modules there but did not cause it.

## Milestones

- [ ] The smoke check takes the staged shared spec set (SHARED_SPEC_RUNTIME, as staged) as expected files alongside the illustration graph; any other directory under /app/src is still rejected. Check: a unit test of the allowlist check that fails without the fix and still refuses an unexpected directory; pnpm build:managed, pnpm image:managed and pnpm smoke:managed pass on main.

## Linked research

No linked research yet.
