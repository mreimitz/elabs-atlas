---
type: "Roadmap Item"
title: "Rewrite git history to remove the former organization's name before going public"
description: "Every commit, file path and commit message on GitHub is free of the former organization's name, except the six old database migrations, which stay byte-identical; every checkout and worktree is reset onto the new history."
tags: ["roadmap", "DG-406"]
timestamp: "2026-11-21T19:06:10Z"
status: "planned"
mcp: "n/a: repository history only, no hosted capability"
---

# Rewrite git history to remove the former organization's name before going public

## Goal

Every commit, file path and commit message on GitHub is free of the former organization's name, except the six old database migrations, which stay byte-identical; every checkout and worktree is reset onto the new history.

## Why it matters

Making the repository public publishes its whole history, not only today's files. The current tree is clean and the gate's organization-words step (guard.wordDigests in the neutral pack) keeps it clean, but older commits, two old planning paths and four commit messages still carry the name.

## Milestones

- [ ] Freeze agreed with the owner: every other session stopped, every worktree clean or removed, no gate run queued (pnpm gate --status)
- [ ] Rewrite run on a fresh mirror clone, never the shared checkout; checks show 0 hits in messages, paths and contents outside the six migrations, and the six migration blobs equal main's before the rewrite
- [ ] Owner's explicit yes at that moment, then force-push of branches and tags (no --mirror: GitHub refuses refs/pull/*)
- [ ] Every checkout and worktree re-cloned or hard-reset onto the new history; no old clone pushes again
- [ ] pnpm gate green on a fresh clone of the rewritten main

## Method

- Owner decisions of 2026-11-21: keep the planning bundle, replace the name with "the first edition", rewrite history once at a quiet moment, keep the six migrations (014, 015, 023, 061, 081, 093) unchanged.
- Tool: `git filter-repo` with a blob callback that skips every blob any version of the six migrations ever had (never a global `--replace-text`), a filename callback for the two old planning paths (the DG-394 folder and the RS-31 owner-case note) and a message callback for the four commit messages.
- The script lives outside the repository, at `~/.claude/open-decisions/elabs-atlas-rewrite-history.sh` on the owner's Mac, because it must spell the name and the gate's organization-words step would reject it here. It clones a fresh mirror (GitHub by default, or a local path as its second argument), rewrites, and prints the checks; the push stays a manual step.
- Dry run on 2026-11-21, on a local scratch mirror of all 104 commits: 0 commit messages, 0 paths and 0 files outside the migrations still carried the name; the six migration blobs on main were identical before and after. Repeat it at the freeze: history will have grown.

## Before starting

- Do this before the repository goes public, and before any public-release work that publishes the history (DG-405).
- The worktree `.claude/worktrees/rs35-s1-builder` holds an untracked copy of the organization's pack; delete it or keep it out of every commit.
- A rewrite changes every commit SHA after the first one with a hit. SHAs quoted in planning, findings and run logs then point at the old history; record the old main SHA and the new one in this item's log.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
