---
type: "Research Topic"
title: "Shared editor shell: one header, save state, undo and problems for every editor"
description: "Design one editor frame for all nine Atlas editors (diagram, illustration, document, story studio, slide editor, whiteboard, chart, theme, story design, document design): header with save status, draft or published state, lock holder, undo and redo with announcements, problems chip and list, mode switches and Done, plus the validation and placeholder rules behind it."
tags: ["research", "RS-46"]
timestamp: "2026-12-19T11:05:58Z"
status: "active"
---

# Shared editor shell: one header, save state, undo and problems for every editor

## Objective

Design one editor frame for all nine Atlas editors (diagram, illustration, document, story studio, slide editor, whiteboard, chart, theme, story design, document design): header with save status, draft or published state, lock holder, undo and redo with announcements, problems chip and list, mode switches and Done, plus the validation and placeholder rules behind it.

## Why now / what it feeds

The live UI audit of 2026-12-19 (docs/findings/2026-12-19-ui-audit-live.md, root causes R8 and R12, about 25 findings such as U-85 to U-89, U-97, U-107, U-108, U-110) found that every editor saves, undoes, validates and enters edit mode differently; one shared frame removes most of them and every future asset kind (tables, presentations, forms) inherits it. House rules that bind every proposal: menu and toolbar actions are icons with their label in a tooltip (text buttons only for the one primary next step, in lime); every user card, byline, owner line, comment or people list shows the person's avatar; one lime primary per surface; no status shown twice; build from brand-ui components and theme tokens; generic names only; everything a user can do stays doable over MCP.

## Scope

**In:** Header anatomy and states; one save-status model (Saving, Saved, saved as draft but not valid); draft, published and unpublished-changes chip; lock owner display with avatar; one undo stack per editor with drag and inline edits as single steps and a live announcer; problems chip and list (click, keyboard, full messages, jump to source); validation that never blocks saving and reports unfilled template fields; entry and exit rules (new assets open in edit, Escape never leaves edit, Command-S feedback); reuse of managed/editing/save-status.tsx, shell/top-bar.tsx, shell/edit-problems.tsx, story-editor/validation-tab.tsx and brand-ui Toolbar.

**Out:** Implementation; realtime co-editing; new editor features beyond the frame; visual restyling of the canvases themselves; MCP tool changes other than exposing save and problem state where the UI gains it.

## Deliverable

A concept paper with an annotated header spec per editor, a component contract (props, states, events, MCP mapping) with fixtures, a migration order across the nine editors, and draft roadmap items.

## Success criteria

Every R8 and R12 finding maps to a contract rule; each of the nine editors has a migration path naming the code it replaces; the owner can approve the header with one mockup per state; the first editor to migrate is small enough for one roadmap item.
