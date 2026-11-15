---
type: "Roadmap Item"
title: "Project page flows: apply to contribute, owner transfer, follow, releases"
description: "The Project page carries the apply-to-contribute request with inbox approve/decline that adds the co-owner grant and the contributor entry in one transaction, owner transfer, Follow with inbox notifications for releases and stage moves, and the Releases tab rendering the releases document with the About-Atlas timeline and Add release; the remaining project MCP tools follow."
tags: ["roadmap", "DG-262"]
timestamp: "2026-10-27T16:52:40Z"
status: "done"
depends_on: ["DG-260", "DG-210"]
---

# Project page flows: apply to contribute, owner transfer, follow, releases

## Goal

The Project page carries the apply-to-contribute request with inbox approve/decline that adds the co-owner grant and the contributor entry in one transaction, owner transfer, Follow with inbox notifications for releases and stage moves, and the Releases tab rendering the releases document with the About-Atlas timeline and Add release; the remaining project MCP tools follow.

## Why it matters

RS-23 owner decisions 24, 26, 34, 39: contributors apply and are approved, followers are told about releases and stage changes, release notes read like Atlas's own.

## Milestones

- [x] Apply to contribute: `POST /api/v1/projects/{id}/applications` with a note; one open application per person and project; inbox entry for owner and co-owners with Approve / Decline (comment optional); approval adds the `folder-owner` grant and the `contributors` entry with `since` in one transaction and notifies the applicant; decline notifies with the comment; the People tab lists open applications
- [x] Owner transfer: the owner or an administrator sets `owner` to a co-owner (administrators to anyone); a suspended owner's projects appear in the administration's orphaned list
- [x] Follow: per-person follows (`project_follows`, pattern of reader marks), Follow/Unfollow on the page and the card, follower count; contributors follow automatically; inbox entries for a new release and a stage move; email waits on DG-150 (owner decision 2026-10-26)
- [x] Releases tab: the releases document (front matter `kind: release-notes`, one `## <version> — <date>` per release) rendered with the About-Atlas timeline generalised to take a document; Add release opens the editor at a new heading; the card's last release reads the first heading
- [x] MCP: `project_stage_set`, `project_apply`, `project_application_decide`, `project_follow`, `project_release_add`; documented with fixtures
- [x] Gates: `pnpm gate --full`, database tests for the application state machine and the follow notifications, hosted walk steps applying, approving and following

## Acceptance criteria

Taken from the [contract](../../../Research/RS-23-projects-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-23-projects-area/outputs/2026-10-26-projects-area-concept.md)); the board `concept-board.html` beside the concept draws the screens; the [reuse spikes](../../../Research/RS-23-projects-area/notes/2026-10-26-reuse-spikes.md) name the modules to extend.

- `releasesFromDocument` passes the `scripts/tests/fixtures/release-notes/` fixtures (contract §6, §12) and feeds the existing changelog block (spike 1); applications and follows use the tables and notification events of contract §5 (spike 3).

- Approving an application and the grant it writes are one transaction: a failure leaves neither.
- A follower receives exactly one inbox entry per release publication and per stage move; an unfollowed person receives none.
- The releases timeline shows the same entries as the document's headings, newest first, and survives a heading without a date (shown without one).

## Linked research

- [RS-23](/Research/RS-23-projects-area/topic.md)
