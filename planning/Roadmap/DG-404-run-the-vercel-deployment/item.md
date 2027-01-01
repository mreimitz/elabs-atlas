---
type: "Roadmap Item"
title: "Run the Vercel deployment test"
description: "The written Vercel test plan of spike S4 is run for real, and its result says whether Vercel stays a second-tier target, with what limits."
tags: ["roadmap", "DG-404"]
timestamp: "2026-11-21T17:17:10Z"
status: "planned"
milestone: "Alongside"
depends_on: ["DG-402", "DG-403"]
mcp: "n/a: deployment test, no hosted capability"
---

# Run the Vercel deployment test

## Goal

The written Vercel test plan of spike S4 is run for real, and its result says whether Vercel stays a second-tier target, with what limits.

## Why it matters

Vercel was only assessed on paper because the test needs the owner's account. The owner agreed (2026-11-21) to run it and will name the account or project.

## Milestones

- [ ] Owner names the Vercel account or project
- [ ] The steps of the S4 test plan run, each with its observation
- [ ] Result recorded as a finding; the deployment documentation states what works and what does not

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-spike-s4-vercel-test-plan.md` (a proposal until this item makes it a current contract).

1. Every step of the S4 test plan has a recorded result: ran and passed, ran and failed with the observation, or not run with the reason.
2. Daily jobs run through the external scheduler adapter (contract E, scheduler criteria 2 and 4) on the test deployment.
3. The test deployment is removed afterwards and no production data was used.

## Dependencies

- DG-402
- DG-403

## Notes

- **Blocked on the owner:** no step starts before the owner names the account or project.

## Owner decisions (2026-11-21, question round)

- The owner names the Vercel account or project when this item starts.
- A ready-made schedule for daily jobs on Vercel is part of this item's result.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
