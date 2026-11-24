---
type: "Roadmap"
title: "Roadmap execution guidance"
description: "How agents execute roadmap items: authorization, dependencies, evidence and archive rules."
tags: ["roadmap","plan"]
timestamp: "2026-11-11T09:00:07Z"
status: "active"
---

# Roadmap execution guidance

Read [CURRENT.md](current.md), the [open item index](item-index.md), the [deployment concept](../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and the selected item/dependencies.

- The owner authorized implementation with subagents on 2026-10-02. Follow the current delivery plan and explicit file ownership; corporate provisioning and production promotion remain separate gates.
- This is the standalone Atlas repository; current commands and paths govern. The old monorepo/off-CI instructions are historical.
- Preserve unrelated work and current local behavior. Inspect working-tree ownership before edits; do not use stale completion flags as proof.
- Follow declared dependencies and acceptance criteria. Revalidate APIs and relevant current external documentation before implementation.
- Ask unresolved business decisions one at a time. Do not re-ask settled requirements or manufacture approval requirements for already authorized work.
- Run checks appropriate to the eventual change; record real browser, cloud, restore, and negative-security evidence where required. Do not call pending checks green.
- Retire delivered scope with the bundle's complete-roadmap command, which records the delivery in `Docu/`; then update this index and the current plan together. Partial implementation remains open with status `active`. The `/next-wp` command runs this workflow.
- Delegate only when the current user or applicable instructions authorize it. Historical agent/model assignments are not a standing mandate.

Previous execution prompts are preserved in the [historical archive](2026-10-02-completion-archive.md).

## Internal V1 priority

Follow the [internal V1 delivery plan](2026-10-02-internal-v1-delivery-plan.md). DG-29/32/33/39/40/63/66 live in [V2](v2-backlog.md) and cannot block launch. DG-83 uses direct platform dependencies, not the deferred onboarding program. DG-34/41/42 remain unscheduled; hosted MCP is live and part of the product: every item that adds a hosted capability carries an MCP disposition (DG-330), and the formal G-HOSTED-MCP sign-off is tracked in DG-456. Implementation authorization comes from the owner; this priority order does not grant production deployment authority.
