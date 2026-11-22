---
type: "Roadmap Item"
title: "Document figures walk: the figure step stays attached"
description: "The hosted browser walk step documentFiguresWalk passes all its checks again: the element it scrolls to stays attached to the page, or the step finds it again after the view redraws, with the product bug fixed if the redraw is one."
tags: ["roadmap", "DG-410"]
timestamp: "2026-11-22T10:35:04Z"
status: "planned"
mcp: "n/a: a walk failure fix; it adds no hosted capability"
---

# Document figures walk: the figure step stays attached

## Goal

The hosted browser walk step documentFiguresWalk passes all its checks again: the element it scrolls to stays attached to the page, or the step finds it again after the view redraws, with the product bug fixed if the redraw is one.

## Why it matters

The step fails on main 76b336cd with 'locator.scrollIntoViewIfNeeded: Element is not attached to the DOM' (scripts/tests/managed-e2e-browser.mjs, about line 22198; 7 of 8 checks), before DG-165 landed and the same on its branch, so every batch walk carries one red step nobody caused and real figure regressions can hide behind it.

## Milestones

- [ ] Cause traced: which redraw detaches the element (product rerender or a stale locator in the step), recorded in the log with the commit that introduced it
- [ ] Fix: a product bug is fixed in the product with a test that fails without it; a stale locator is re-queried, with no check removed, loosened or skipped
- [ ] Gate: pnpm gate and pnpm gate --walk -- --only documentFiguresWalk green, 8 of 8 checks

## Linked research

No linked research yet.
