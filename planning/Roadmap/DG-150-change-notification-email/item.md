---
type: "Roadmap Item"
title: "Change notification email, daily digest and inbox fan-out limit"
description: "A document owner can choose to get an email for each change to a part their document uses, or one daily digest, both off by default and set per person; inbox and email entries are written after the change commits, with a cap on recipients per event, so trashing or approving a widely used part no longer does unbounded work while holding the policy lock."
tags: ["roadmap", "DG-150", "v2", "V2", "documents"]
timestamp: "2026-11-11T09:22:26Z"
status: "planned"
deferred_by: "V2 parallel authoring track; follow-up of DG-143 (owner decision 2026-10-15 moved email out of DG-143)"
milestone: "V2"
release: "v2"
depends_on: ["DG-143"]
mcp: "follow-up DG-335 (notifications carry no email content over MCP; sharing emails are excluded)"
---

# Change notification email, daily digest and inbox fan-out limit

## Goal

A document owner can choose to get an email for each change to a part their document uses, or one daily digest, both off by default and set per person; inbox and email entries are written after the change commits, with a cap on recipients per event, so trashing or approving a widely used part no longer does unbounded work while holding the policy lock.

## Why it matters

DG-143 shipped the in-app inbox only: the owner moved email per change, the daily digest and their two per-person settings to a follow-up (owner decision 2026-10-15). DG-143's security review found that the inbox fan-out has no recipient cap and runs inside the trash and approval transactions under the global policy lock, a documented known limit that delivering after commit also fixes.

## Notes

Settings and delivery follow decisions D23 to D25 in RS-10: email per change and the daily digest are per-person settings, off by default. Real delivery from a live mail tenant is checked in DG-456 (pilot acceptance), never faked.

## Milestones

- [ ] Per-person email settings, off by default
- [ ] Email per change and a daily digest through the existing mail service
- [ ] Inbox and email entries written after commit, with a recipient cap per event

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
