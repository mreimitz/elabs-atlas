---
type: "Research Output"
title: "User tables: teams working in one table"
description: "Tables in Shared folders: who may change rows, seeing who else is there, changes of others that never jump under the pointer, two people in one cell, undo of one's own changes only."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T03:00:00Z"
status: "review"
---

# User tables: teams working in one table

Proposal. The prototype simulates two colleagues; it has no server.

## 1. Rights come from the folder

A table in a Shared folder takes the folder's roles, which Atlas has today: folder owners and contributors change rows, readers read. The table's own setting "who may change rows" can open it further (for example: readers may add rows, or change only their own). Nobody needs a second list of people.

## 2. Seeing each other

- **Who is here:** small initials beside the tools, "2 others here".
- **Where they are:** their cell has an outline in their colour with their initials. The colours come from the theme's chart colours, so they follow every brand.
- **What they changed:** a changed cell lights up shortly. The opened row lists its last changes, with name and time.

## 3. Nothing jumps

In a sorted or filtered view, a row that someone else changed stays where it is. The bar says "2 rows changed by others" with Show. The person decides when the view settles, as for their own changes today.

## 4. Two people in one cell

The first change counts. Whoever is second and still typing gets a question beside the field: "Cyril Frei changed this to ... while you were typing. Keep mine / Use Cyril's". Nothing is lost and nothing is decided for them. In the grid a cell is open for seconds, so this mostly happens in the opened row and in long text.

## 5. Undo

Undo touches only the person's own changes. A cell someone else changed afterwards stays theirs, and the message says so. This was already the rule; it is now shown with real others.

## 6. Columns while others work

Adding a column, a choice or a view reaches everyone at once. Removing or retyping a column first shows what stops, as today; others see a short notice, and a value they were typing into that column is kept as text in the row's history, never dropped.

## 7. Publishing from a Shared folder

Unchanged from the concept: a fixed copy by default, so the team does not lose its list.

## 8. Built in the prototype

A Shared folder "Platform team" with "Team tasks", two simulated colleagues with presence, outlines, changes that light up, rows that wait in a filtered view, the clash in the opened row, undo of one's own change, and Eva as a reader who cannot change rows. Six steps checked in Chromium.

## 9. What the server must prove

Live changes with real rights (study 2 measured edits, not the stream), two servers, a person who loses access while the table is open, and a connection that drops and comes back with changes waiting. Changes made offline are not proposed for version one.

## 10. Decisions for the owner

| # | Question | Decision |
| --- | --- | --- |
| 30 | Rights of a table in a Shared folder | Decided 2026-12-18: The folder's roles, widened by the table's own setting |
| 31 | Two people in one cell | Decided 2026-12-18: The first counts, the second is asked |
| 32 | Show who is here | Decided 2026-12-18: Yes, in the top right as on every other asset; which cell someone is in comes later, with real-time collaboration |
| 33 | Working offline | Decided 2026-12-18: Not in version one |

# Citations

- [One concept](2026-12-17-one-concept.md), sections 6 and 7
- [Scale, consistency and operations](../notes/2026-12-17-study-2-scale.md)
