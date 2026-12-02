---
type: "Roadmap Item"
title: "Edition compose rollout hardening: a rollout lock, a candidate check without a loopback port, and the edition's own version"
description: "The edition deploy kit's compose rollout refuses a second rollout while one runs, checks the candidate without publishing a port on the host's loopback address, and reports the edition's own version beside the Atlas release in /api/version."
tags: ["roadmap", "DG-522"]
timestamp: "2026-12-02T08:50:37Z"
status: "planned"
mcp: "n/a: edition deploy tooling; /api/version gains a field but no hosted capability"
---

# Edition compose rollout hardening: a rollout lock, a candidate check without a loopback port, and the edition's own version

## Goal

The edition deploy kit's compose rollout refuses a second rollout while one runs, checks the candidate without publishing a port on the host's loopback address, and reports the edition's own version beside the Atlas release in /api/version.

## Why it matters

DG-402's review left three gaps in the compose rollout: two rollouts started at once can switch the app to the wrong digest, the candidate check needs a host port that a locked-down machine may not allow, and an operator cannot tell from /api/version which edition build is running.

## Milestones

- [ ] A lock refuses a second compose rollout while one runs, with a message naming the running one, and an interrupted rollout releases it
- [ ] The candidate's image, /api/version and /health/ready are checked from inside the compose network, with no port published on the host
- [ ] /api/version reports the edition's own version (from the image's edition labels) beside the Atlas release, documented in the edition repository contract

## Notes

- Source: the three follow-ups not built in DG-402's review (DG-402 log, 2026-11-30, "Review and move"), filed on the supervisor's request of 2026-12-02 so they do not live only as gap text in DG-402's retirement record.
- The compose rollout is `edition-template/deploy/compose/deploy.sh`; today the candidate listens on a port Docker picks on 127.0.0.1.
- Adding a field to `/api/version` changes the managed API contract: change `schema/managed-api.v1.json`, `docs/managed-platform-contract.md` and the contract tests together.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
