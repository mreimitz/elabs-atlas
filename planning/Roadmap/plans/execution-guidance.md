---
type: "Roadmap"
title: "Roadmap execution guidance"
description: "How agents execute roadmap items: authorization, dependencies, evidence and archive rules."
tags: ["roadmap","plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "active"
---

# Roadmap execution guidance

## The order since 2027-01-01

The owner set the order of all open work on 1 January 2027. It is the "Ordered delivery" table of [CURRENT.md](current.md), explained in the [implementation plan](2027-01-01-implementation-plan.md). This section comes first; where an older line below says otherwise, this section holds.

Read, in this order: the "Ordered delivery" table, the implementation plan's section "For builders", the plan of the deliverable you work in, the item with everything it links, and the [open item index](item-index.md) for what the item still needs.

- **List the work for every release** (owner decision 2027-01-01): `node .claude/skills/next-wp/scripts/ready.mjs`. Its default is `all` since that day, because 79 of the open items carry no release; do not narrow it to `internal-v1`, which shows two items.
- **"Now" comes first and is one lane:** DG-597 first, then every started item until it is retired or its blocker is named. DG-653 starts in "Now" as well.
- **Then three lanes, one builder each:** A, B and C. Each item says where it belongs in its frontmatter, `milestone`: Now, R1-A, R1-B, R1-C, R2-A, R2-B, R2-C, R3-A, R3-B, Alongside, Later.
- **Stay in your round.** A lane starts its next deliverable when the current one is retired. Do not take an item of a later round while your lane still has a ready item, even if the listing shows it as ready.
- **Dependencies win over the order.** DG-688 and DG-691 wait for the editor parts they name. DG-660 waits for DG-665. DG-632 waits for DG-690, DG-691 and the trial.
- **Not before the trial:** the fifteen items of "Projects with templates" (R3-B) stay untouched until the decision is in the log of DG-647.
- **Not at all:** the eight items marked Later are on hold by the owner.
- **Split before building:** DG-648 becomes items of its own, allocated by the bundle's tool, before any of it is built.
- **Owner steps are prepared, never faked.** Where a step needs the owner or a live system (the two scripts of DG-684, the trial DG-647, the pilot steps of DG-456, the retention periods for DG-125), prepare it, hand it over in one line he can act on, and go on with the rest of the item.
- **Settled, not to be reopened:** the [thirteen owner decisions on governed reuse](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-owner-decisions-for-the-roadmap.md) and the five on the order, in the implementation plan.
- **When an item is retired,** its row leaves the item index in the same change. A new item gets a row there, a `milestone` and a place in the ordered delivery.

## Standing rules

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
