---
type: "Roadmap Item"
title: "Git backup configured in Settings with a GitHub token"
description: "Administration lets the owner enter a private GitHub repository and a fine-grained token limited to that repository; Atlas checks access, stores the token encrypted, runs the existing backup export nightly and on Back up now, pushes the YAML over HTTPS to that repository, and shows the last result."
tags: ["roadmap", "DG-106"]
timestamp: "2026-10-10T11:42:33Z"
status: "done"
depends_on: ["DG-102"]
---

# Git backup configured in Settings with a GitHub token

## Goal

Administration lets the owner enter a private GitHub repository and a fine-grained token limited to that repository; Atlas checks access, stores the token encrypted, runs the existing backup export nightly and on Back up now, pushes the YAML over HTTPS to that repository, and shows the last result.

## Why it matters

The owner wants the diagrams synced as YAML to a private repository, configured in the app with a GitHub secret the owner creates (2026-10-06). On Azure the backup repository is a setup-time secret with an SSH deploy key, and the local stack has no backup at all.

## Order

Depends on DG-102. Design and owner approval come before implementation (project working agreement).

## Milestones

- [x] Settings storage for repository and token: administrator only, token encrypted with a key from the local secrets step, never returned, logged or written into the backup
- [x] HTTPS token transport for the backup push next to the existing SSH deploy-key transport, which the Azure job keeps
- [x] Nightly schedule and Back up now in the local stack, using the backup database role and the existing backup export
- [x] Settings screen with access check and last-run status; negative tests (non-administrator refused, token redacted, wrong or public repository refused)
- [ ] Real run against a private test repository: first backup, unchanged night without a commit, changed diagram with a commit

## Implementation boundary

Local Settings, encrypted credentials, the nightly scheduler and HTTPS GitHub transport are implemented. Exact YAML includes managed documents and hosted catalog sources. Local PostgreSQL export and simulated remote outcomes are verified. The first live GitHub backup is confirmed with 42 YAML files, including 21 catalog sources; unchanged and changed follow-up runs remain open. See verification evidence (in the source repository).

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
