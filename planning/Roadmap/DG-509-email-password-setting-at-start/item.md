---
type: "Roadmap Item"
title: "Stored email-and-password setting applied at server start"
description: "The email-and-password sign-in choice saved by the setup wizard takes effect when the server starts, not only through the environment."
tags: ["roadmap", "DG-509"]
timestamp: "2026-12-01T11:19:44Z"
status: "planned"
mcp: "n/a: start-up configuration, no new hosted capability"
---

# Stored email-and-password setting applied at server start

## Goal

The email-and-password sign-in choice saved by the setup wizard takes effect when the server starts, not only through the environment.

## Why it matters

Gap found by the DG-401 review on 2026-12-01: the wizard stores the setting but a restarted server does not apply it.

## Milestones

- [ ] Start-up reads the stored setting and turns email-and-password sign-in on or off accordingly, with a DB integration test and fail-without-fix proof

## Linked research

No linked research yet.
