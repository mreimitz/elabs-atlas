---
type: "Roadmap Item"
title: "Owner sign-in form hidden until asked for"
description: "Where email and password are the owner's alone (DG-509), the sign-in page shows invited people only Google and a passkey; the owner opens the email-and-password form by address, /sign-in#owner."
tags: ["roadmap", "DG-650"]
timestamp: "2026-12-31T10:28:18Z"
status: "active"
mcp: "n/a: sign-in page presentation, no hosted capability changes"
---

# Owner sign-in form hidden until asked for

## Goal

Where email and password are the owner's alone (DG-509), the sign-in page shows invited people only Google and a passkey; the owner opens the email-and-password form by address, /sign-in#owner.

## Why it matters

Owner decision 2026-12-31: invited people see no trace of an owner sign-in, a sign-in only one person may use. It replaces the folded 'Owner sign-in' button of 2026-12-20 and the visible form of DG-509 (option b).

## Milestones

- [x] With password: false and no single sign-on, the page without #owner shows no email or password field, no 'Owner sign-in' wording and no 'Forgot password?'; component test with fail-without-fix proof
- [x] With #owner in the address (on arrival or added later) the owner form shows and the email field takes focus; 'Start again' keeps #owner, so a bookmark of /sign-in#owner works; unit tests
- [x] Unchanged: password sign-in for everyone where password is on, and the single sign-on break-glass section; unit tests
- [x] docs/managed-identity.md says how the owner reaches the form
- [ ] The browser walk step ownerOnlyPasswordWalk passes on the hidden form, by bookmark and on the open page

## Evidence

- `scripts/tests/personal-sign-in-owner-hidden.test.mjs` and `scripts/tests/personal-sign-in.test.mjs` pass; with only the page reverted, 5 of their tests fail.
- The walk step is written but has not run: Docker Desktop on this machine asks for an organization sign-in, so the hosted server's PostgreSQL could not start (2026-12-31).

## Linked research

No linked research yet.
