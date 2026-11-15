---
type: "Roadmap Item"
title: "Sharing email and branded Atlas emails"
description: "When someone shares a folder, every newly added person gets an email from the sharer's own mailbox, and every Atlas email (sharing and invitation) uses the sign-in screen's design, bright or dark to match the reader's mail program."
tags: ["roadmap", "DG-133"]
timestamp: "2026-10-14T19:31:09Z"
status: "done"
depends_on: ["DG-130"]
---

# Sharing email and branded Atlas emails

## Goal

When someone shares a folder, every newly added person gets an email from the sharer's own mailbox, and every Atlas email (sharing and invitation) uses the sign-in screen's design, bright or dark to match the reader's mail program.

## Why it matters

People who are given access today are not told: they have to hear it from the sharer. A recognisable Atlas email that names who shared what, and with which role, gets them to the folder and looks like the product they sign in to.

## Owner decisions (2026-10-11)

- The email design follows the sign-in screen, bright or dark with the reader's mail program, with the organization logo; no details box, no "button not working" link and no sheet caption.
- Always, automatically: every person a saved share adds gets an email from the sharer's own mailbox. Groups, "everyone signed in", role changes and removals get none. The first time, Microsoft asks the sharer once to allow Atlas to send email for them.
- Built on the invitation email (DG-130) on its own branch, merged with that work and `main` before it lands.
- AI clients sharing through MCP send no sharing email for now; a later item may add it.

## Milestones

- [x] Shared email design: one renderer for invitation and sharing emails, bright and dark, with the organization logo and blueprint panel sent as inline images
- [x] Sharing email: newly added people (not groups, not role changes) are emailed after a successful save, from the sharer's mailbox, with Microsoft consent asked once
- [x] Contract, tests and the hosted browser check (MCP sharing sends no email, owner decision)

## Acceptance

- Saving a share that adds people sends one request naming exactly those people; a save that only changes roles, adds groups or "everyone signed in", or removes people sends none, and the sharer is never emailed.
- Each person is reported "emailed" or "could not email … let them know yourself"; nothing is ever silently dropped.
- Without Microsoft consent the email waits (at most 10 minutes, same person, this tab), the consent sign-in opens once, and the email is sent once afterwards; a second refusal is reported, never a second sign-in.
- Where email is not available (application directory access, the test sign-in) the server answers 200 with every person not sent, never a server error.
- The hosted browser walk adds a person by name and sees the request and the notice.
- Real delivery through Microsoft Graph in the corporate tenant is recorded with the live evidence of DG-123, not claimed here.

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
