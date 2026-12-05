---
type: "Roadmap Item"
title: "A release publishes images only; the deploy kit is a labelled reference"
description: "Releasing Atlas means building, checking and publishing its images with a manifest and release notes, and nothing more. No command, workflow, task or document of this repository presents a release as deploying, migrating a live database or switching traffic. The deploy-from-published-images template stays as a clearly labelled reference for operators who run their own copy."
tags: ["roadmap", "DG-553"]
timestamp: "2026-12-05T12:10:23Z"
status: "active"
mcp: "n/a: no hosted capability changes; release tooling and documentation only"
---

# A release publishes images only; the deploy kit is a labelled reference

## Goal

Releasing Atlas means building, checking and publishing its images with a manifest and release notes, and nothing more. No command, workflow, task or document of this repository presents a release as deploying, migrating a live database or switching traffic. The deploy-from-published-images template stays as a clearly labelled reference for operators who run their own copy.

## Why it matters

Owner decision 2026-12-05: a release of this repository publishes new images and never deploys. The release command still ran a cloud task that migrated a live database and switched traffic on one hosted server of ours, whose settings are now placeholders, and the docs said publishing a release deploys. Editions deploy their own copies; they need published images and an operations sequence, not an upstream deployment.

## Milestones

- [x] The release command is publish-only: proof stamps, release notes, version, image build, smokes, upgrade check, push, manifest, release record; it reads or changes no cloud resource and its report names the operations sequence an operator follows.
- [x] The GitHub deploy workflow is deleted, and the build-and-deploy registry task, the upstream placeholder's deploy target (the registry task context the release deployed to) and the release command's Azure steps are removed; the deploy-from-published-images template, the Azure setup files and their tests stay, labelled as a reference. The root deploy settings file stays, without its task context: its `azure` values describe one installation for the Azure setup guide, and the local operations service reads its repository name.
- [x] Instructions, product policy, README and docs say release equals publish and describe deployment as the operator's separate act; no text left says a release puts Atlas live, and tests pin the publish-only wording.
- [x] Open roadmap items that plan release-as-deploy are reworded or closed by decision, and planning:check stays green after the deletions.

## Owner decisions

- 2026-12-05: a release of this repository means publishing new images (with manifest and notes); it never deploys. The release command becomes publish-only.
- 2026-12-05: the GitHub deploy workflow is deleted.
- 2026-12-05: keep the deploy-from-published-images template, the Azure setup files and their tests as a clearly labelled reference for people deploying their own copy; drop the build-and-deploy registry task, the upstream placeholder target and every text saying a release puts Atlas live.
- 2026-12-05: the whole clean-up lands before the next release; the first edition waits for it.

## Linked research

No linked research yet.
