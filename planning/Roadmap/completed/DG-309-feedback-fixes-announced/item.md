---
type: "Roadmap Item"
title: "Feedback fixes announced: release notes, inbox and email"
description: "When a release ships fixes for submitted feedback, its release notes carry a collapsed 'Fixed from your feedback' subsection listing those bugs and feature requests; each submitter gets an inbox notice when the release goes live, and an administrator can press Send fix notices to email each submitter the list of their own fixed items in the invitation email's design."
tags: ["roadmap", "DG-309"]
timestamp: "2026-11-02T05:25:03Z"
status: "done"
---

# Feedback fixes announced: release notes, inbox and email

## Goal

When a release ships fixes for submitted feedback, its release notes carry a collapsed 'Fixed from your feedback' subsection listing those bugs and feature requests; each submitter gets an inbox notice when the release goes live, and an administrator can press Send fix notices to email each submitter the list of their own fixed items in the invitation email's design.

## Why it matters

People who report problems should see that they were heard; closing the loop in the product and by email rewards feedback and brings more of it.

## Milestones

- [x] Release data: a release note can list fixed feedback items (issue number, kind, plain-language title); /release proposes the atlas-feedback issues closed as completed since the previous release for the owner's draft
- [x] About Atlas: each release with such items shows a 'Fixed from your feedback' subsection, collapsed by default, listing bugs and feature requests (titles only, no GitHub links); the same in the Atlas project's releases document
- [x] Server: on the first start of a new release version, feedback rows named in that release are marked fixed in that version, once, idempotent across replicas; My feedback shows 'Fixed in <version>'
- [x] Inbox: each submitter gets one notice per release listing their fixed items, opening the release notes at that release
- [x] Email: administrator Feedback tab shows releases with unsent fix notices and a Send fix notices button; one email per submitter from the pressing administrator's mailbox, atlas-email design like the invitation, listing their fixed items; sent state recorded, never sent twice, invitation abuse limits respected
- [x] Proof: unit tests for the release data and email text, focused DB suite, walk step for the collapsed subsection; pnpm gate --full green

## Status after the proof (2026-11-02)

Shipped on main as 2698d0df. Proof on main ef5033a3: `gate --full` green (release data and the project's releases document in `release-notes-document.test.mjs`, the collapsed "Fixed from your feedback (n)" fold in `settings-ui.test.mjs`, the email text and send rules in `managed-feedback.test.mjs`, the lists in `feedback-ui.test.mjs`), DB suite `managed-feedback` 12/12 including "a release marks its fixed feedback once, tells each submitter and lists the notices", full walk `feedbackFixesWalk` passed (inbox notice and its link to About on that release, "Fixed in" in both lists, Fix notices counts, Send refused without mail and claiming nothing). `/release` proposes the closed `atlas-feedback` issues (`.claude/commands/release.md`).

Closed by the walk check (2026-11-02): `feedbackFixesWalk` (465b2ac8) injects a walk-only release note with two fixed items into the page (never in the shipped notes). About Atlas shows "Fixed from your feedback (2)" collapsed on that release, opening to both titles in order with no links, and a link to the release opens it with the fold open. Each check was shown failing against a broken product. Green in the whole walk on 465b2ac8 and in focused reruns on d04def34 (74/74).

Moved to pilot acceptance (DG-123): a real fix email from an administrator's mailbox, which the walk's hosted mode cannot send.

## Linked research

No linked research yet.

## Depends on

DG-308 (feedback rows, GitHub filing, the administrator Feedback tab). Built on branch `wp/user-feedback` after DG-308 lands there.

## Owner decisions (2026-11-01)

- Release notes get a subsection of the fixed issues and requests, collapsed by default.
- Submitters get a notification in the UI that their feedback was fixed, and an email in the invitation email's look and feel listing their own solved issues and requests.
- Emails go out only when an administrator presses Send in Settings, from that administrator's own mailbox (as invitations do). Nothing is emailed automatically.

## Lead's calls (changeable)

- The release decides what counts as fixed: only items listed in a shipped release note are announced; an issue closed as "not planned" is never announced as fixed.
- The inbox notice is automatic when the release goes live (it needs no mailbox).
- The subsection shows titles only; GitHub links are left out because most people cannot open the private repository.
