---
type: "Roadmap Item"
title: "Warn before a move locks people out of diagrams"
description: "When someone moves a component (or a folder holding components) into a folder that fewer people can read, the move step tells them, before they confirm, that people who use it in their diagrams will lose access to those diagrams. The warning must never reveal a private diagram, its title or its owner to a mover who cannot read it."
tags: ["roadmap", "DG-132"]
timestamp: "2026-11-22T16:57:47Z"
status: "done"
---

# Warn before a move locks people out of diagrams

## Goal

When someone moves a component (or a folder holding components) into a folder that fewer people can read, the move step tells them, before they confirm, that people who use it in their diagrams will lose access to those diagrams. The warning must never reveal a private diagram, its title or its owner to a mover who cannot read it.

## Why it matters

Reading a diagram needs read access to every component it uses (managed platform contract, Component source), so such a move makes every diagram using the component unreadable for anyone who lost access, including their own diagrams, with no warning to anyone. Found on 2026-10-11 by the move-and-rename proof in scripts/integration/managed-component-source.test.mjs: moving the component into a folder the diagram owners could not read made the author's own diagram 404. Today the move preview only reports broadensAccess and blockedRestrictedHistory.

## Owner decisions (2026-10-27)

1. **What the mover is told:** one plain sentence with no counts, names or titles: "Some people who use this in their diagrams will no longer be able to open those diagrams." The server answers only the boolean `locksOutDiagramUsers`.
2. **Behaviour:** an "I understand" checkbox; Move stays disabled until it is ticked. The server refuses a move without the acknowledgement (`acknowledgeLockout: true`) while the lockout is true. The MCP move tool takes the same boolean and is refused the same way.
3. **Scope:** a narrower folder access list gets the same treatment: a preview (`POST /api/v1/folders/{folderId}/grants/preview`), a server refusal, and the `acknowledgeLockout` argument of the MCP tool `folder_access_set`.

## Decided 2026-10-27 by the owner

Asked through the supervisor after the first build.

4. **Groups: warn when unsure.** The server stores no group memberships, so when a reader's access to a part may rest on a group that the change drops or does not grant, it counts as a lockout (fail closed). Extra warnings are acceptable; missed ones are not. A group that read the part's folder before and does not read it after warns for every reader of the diagram the new folder does not name.
5. **Documents and images that embed the part: not now.** Only diagram and component sources and `diagram`-kind reference edges count. Markdown documents that use a diagram, and image targets, are left to [DG-269](/Roadmap/completed/DG-269-lockout-document-embeds/item.md).

## Findings

Known behaviour, accepted by the owner on 2026-10-27 as consistent with the plan:

- Public-area administrators, who read Public without a grant, are not modelled as readers.
- A reader who also loses the diagram itself (for example a diagram and its component moved together) is not counted.
- Chains of components are followed 32 deep; more than 10,000 uses, a broken folder chain or an unreadable state count as a lockout or refuse as unavailable, without looking further.
- The refusal is 409 `conflict` with the warning sentence as its message, not a new error code.
- `folder_access_set` has no preview step: its refusal is the warning, and the model asks the person before sending it again with the acknowledgement.
- The grants preview is open to anyone who may manage the folder; it is not limited further.
- The lockout is not folded into the move preview's proof digest. The commit decides it again in its own transaction instead, so a lockout that appears after the preview is refused rather than marked stale.
- The access dialog asks the preview on every changed save, one more round trip. If the preview fails, the error shows and nothing is saved.
- The move dialog hides "Who can see it does not change." while the lockout warning shows.
- The warning has no title line, so no wording was invented beyond the owner's sentence.
- Existing DB setup calls in `managed-folder-workflows` that really lock people out now send `acknowledgeLockout: true`; no assertion changed. The shortened MCP confirmation wording ("diagram_move with any acknowledge flag") is accepted.

## Milestones

- [x] Design: decide what the mover may be told without leaking private diagrams (for example a yes/no or a count bounded by what the mover can already read), whether the warning blocks or only needs acknowledgement, and whether folder access changes need the same warning
- [x] Server: compute the lockout from current pins in the move-preview transaction and add it to MovePreview, with the API schema, contract and negative-security tests
- [x] Browser and MCP: show the warning in the move step and require acknowledgement, proved in the hosted browser proof

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
