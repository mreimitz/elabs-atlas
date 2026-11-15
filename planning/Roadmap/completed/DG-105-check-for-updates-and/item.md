---
type: "Roadmap Item"
title: "Check for updates and approve updating the local stack from Settings"
description: "Administration in the local Docker stack shows the running version, checks a configured GitHub repository for a newer stable release daily and when asked, and after the owner approves downloads that release, rebuilds the images one at a time, applies migrations and grants, restarts the stack, keeps the previous version if anything fails, and reports the result."
tags: ["roadmap", "DG-105"]
timestamp: "2026-10-10T11:40:47Z"
status: "done"
depends_on: ["DG-102"]
---

# Check for updates and approve updating the local stack from Settings

## Goal

Administration in the local Docker stack shows the running version, checks a configured GitHub repository for a newer stable release daily and when asked, and after the owner approves downloads that release, rebuilds the images one at a time, applies migrations and grants, restarts the stack, keeps the previous version if anything fails, and reports the result.

## Why it matters

On Azure, stable releases deploy automatically through the release pipeline; the owner wants the local stack to update from GitHub releases too, but only after an explicit approval in Settings (2026-10-06).

## Order

Depends on DG-102. Design and owner approval come before implementation (project working agreement).

## Owner decision (2026-10-08)

Check for new stable releases automatically; ask before installing. Implementation is authorized, including parallel agent work.

## Milestones

- [x] Settings model for the release repository and an optional access token for a private repository: administrator only, token stored encrypted, never returned or logged
- [x] Release check: newest stable release versus the running version, no downgrade, clear errors for an unreachable or private repository
- [x] Updater service with Docker access that fetches the tagged release, builds one image at a time, reruns the setup steps and restarts; the previous images stay until the new version is ready; threat review of its Docker access
- [x] Settings screen: check, show what is new, approve, progress and result; tests including refusal for non-administrators
- [ ] Real run: update from one tagged release to the next on Docker Desktop, plus a failed update that leaves the old version running

## Implementation boundary

Daily checks and approval before install are implemented for the local Docker stack. Automatic installation refuses a changed database schema version; those releases and operations-controller upgrades require operator bootstrap. Schema-compatible failures restore prior grants and the previous application. Real GitHub release-to-release acceptance remains open.

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
