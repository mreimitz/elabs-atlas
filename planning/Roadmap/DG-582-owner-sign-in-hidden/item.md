---
type: "Roadmap Item"
title: "Owner sign-in form hidden until asked for"
description: "Where email and password are the owner's alone (DG-509), the sign-in page shows invited people only Google and a passkey; the owner opens the email-and-password form by address, /sign-in#owner."
tags: ["roadmap", "DG-582"]
timestamp: "2026-12-17T20:15:36Z"
status: "planned"
mcp: "n/a: sign-in page presentation, no hosted capability changes"
---

# Owner sign-in form hidden until asked for

## Goal

Where email and password are the owner's alone (DG-509), the sign-in page shows invited people only Google and a passkey; the owner opens the email-and-password form by address, /sign-in#owner.

## Why it matters

Owner ruling 2026-12-17 (pilot deployment): showing 'Owner sign-in' with an email and password form to every invited person is confusing and advertises a sign-in only one person may use. Supersedes the DG-509 ruling (option b) that the form stays visible under owner wording.

## Milestones

- [ ] With password: false and no single sign-on, the page without #owner shows no email or password field, no 'Owner sign-in' heading and no 'Forgot password?'; Google stays first and the page's accent; component test with fail-without-fix proof
- [ ] With #owner in the address (on arrival or added later) the owner form shows as in DG-509 and the email field takes focus; 'Start again' from an expired page keeps #owner, so a bookmark of /sign-in#owner works; unit tests
- [ ] Unchanged: password sign-in for everyone where password is on, and the single sign-on break-glass section; the walk step that checks the owner wording opens /sign-in#owner
- [ ] docs/managed-identity.md says how the owner reaches the form

## Linked research

No linked research yet.
