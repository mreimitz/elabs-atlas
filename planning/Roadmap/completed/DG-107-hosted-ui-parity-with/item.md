---
type: "Roadmap Item"
title: "Hosted UI parity with local mode"
description: "A hosted (managed) Atlas looks and works like local mode: a hosted diagram opens in the local document workspace, top bar and tabs, with the server's actions in the File menu on the diagram's name, and the hosted Home uses the local Home design with the Personal and Shared folders below. Recently opened diagrams and open tabs are kept per signed-in account (document IDs only) and removed at sign-out. Owner decisions of 2026-10-06; implemented on branch server-ui-parity."
tags: ["roadmap", "DG-107"]
timestamp: "2026-10-10T11:42:36Z"
status: "done"
---

# Hosted UI parity with local mode

## Goal

A hosted (managed) Atlas looks and works like local mode: a hosted diagram opens in the local document workspace, top bar and tabs, with the server's actions in the File menu on the diagram's name, and the hosted Home uses the local Home design with the Personal and Shared folders below. Recently opened diagrams and open tabs are kept per signed-in account (document IDs only) and removed at sign-out. Owner decisions of 2026-10-06; implemented on branch server-ui-parity.

## Why it matters

The Docker Desktop and Azure builds showed a separate, plain Home and a diagram page with its own header row and none of the local tools (lenses, present, export, File menu), so the hosted product looked and behaved unlike the designed local app the owner reviews in the debug run.

## Milestones

- [x] Hosted diagram page on the local workspace, top bar and tabs; server actions in the File menu; read-only documents held in view mode
- [x] Hosted Home on the local Home design: live hero, recent cover cards, library links, folders band
- [x] Recents and tabs kept per account and cleared at sign-out
- [x] Owner review in the Docker Desktop stack, then merge

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
