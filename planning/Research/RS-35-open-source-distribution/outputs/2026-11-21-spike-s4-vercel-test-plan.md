---
type: "Research Output"
title: "Spike S4: Vercel container runtime, test plan"
description: "A test plan, not a result: how to measure cold start, the event stream's cut and reconnect, and the effect of scale-down on daily jobs when the stock Atlas image runs on Vercel's container runtime. Nothing was deployed; the plan needs the owner's Vercel account."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Spike S4: Vercel container runtime, test plan

Status: plan only. Nothing was deployed and no Vercel command was run. The spike needs the owner's Vercel account and a project to deploy into; until the owner names them, every expected value below is a question, not a finding.

## What the plan must answer

The concept document names three properties of Vercel's container runtime that touch Atlas: instances scale to zero after a period without traffic, containers are stateless, and function limits (duration, memory, image size) apply. The plan turns each into a measurement.

| #   | Question                                                                                                  | Decides                                                           |
| --- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Q1  | How long does the first request take after a scale-down, and how much of it is Atlas's own start?           | Whether Personal mode on Vercel is usable without a warm-up ping. |
| Q2  | When the platform cuts the event stream, does the browser reconnect and catch up without a reload?          | Whether the event stream can stay on, or must be off on Vercel.   |
| Q3  | Which daily jobs and background checks are lost when the instance is down at their due time?                | The requirements of the scheduler port (contract E).              |
| Q4  | Does the runtime image fit the platform's image and memory limits, and does readiness behave as on Azure?   | Whether the stock image deploys unchanged.                        |

## Preconditions

1. The owner names the Vercel account and project, and confirms the container runtime beta is enabled for it.
2. A PostgreSQL 16 database reachable from Vercel (the Marketplace database the concept names). It is a throwaway: it holds only development seed content.
3. An image to deploy. Today there is no sign-in mode that works on a public host without Microsoft Entra, and the development sign-in refuses a non-loopback origin by design. So the spike has two possible subjects:
   - **Now:** the runtime image with a throwaway Entra app registration (needs a tenant the owner controls). Measures Q1, Q2 and Q4 fully and Q3 for the jobs that do not need a directory.
   - **After the identity items:** the stock image in Personal mode. This is the configuration the concept promises, so the spike is repeated then.
4. The render service stays off. Whether its Chromium image fits the limits is a separate measurement (Q4, last row).
5. Before deploying, read Vercel's current limits for the container runtime (request duration, memory, image size, idle time before scale-down) and write them at the top of the result file with the date read. The concept did not read them in full.

## Measurements

### Q1. Cold start

1. Deploy. Wait until `/health/ready` answers 200.
2. Leave the deployment without any request for longer than the documented idle time (the concept says five minutes; confirm in step 5 of the preconditions). Disable any uptime check for the duration.
3. Send `GET /health/live`, then `GET /health/ready`, then `GET /` and record for each: time to first byte, total time, status.
4. From the server log of that start, record the time from process start to "listening" and from "listening" to the first ready probe that passed (store, policy and identity probes are separate).
5. Repeat ten times across a day. Report median and worst.

Pass line to propose to the owner: first page usable within a stated number of seconds. The number is the owner's call once the measurements exist.

### Q2. Event stream cut and reconnect

Run with `ATLAS_EVENT_STREAM_ENABLED` on.

1. Open a document in two browsers (A and B), both signed in. Confirm a change in A appears in B (the stream works at all).
2. Leave B idle and record when its stream response ends and with what (clean end, error, status). Compare with the documented duration limit.
3. Record what the client does next: whether it reconnects by itself, after how long, and whether the request carries a cursor or a `Last-Event-ID`.
4. While B's stream is down (between cut and reconnect), change the document in A. After B reconnects, check whether B shows the change without a reload.
5. Repeat step 4 with the instance scaled to zero in between (no traffic from A either), so the reconnect lands on a cold instance.
6. Check the server log for errors at each cut.

Pass: B shows every change made during a cut, without a manual reload, in all runs. A missed change is a defect in the core (the concept's "event stream reconnect" work), not a Vercel matter.

### Q3. Scale-down and daily jobs

1. List every timer-driven job the server registers (contract E has the inventory) with its period and what records a run.
2. Deploy, note the time, and send no traffic across at least one due time of the daily jobs.
3. Wake the instance. For each job, read from the database whether the missed run happened late, happened never, or happened twice.
4. Repeat with a request arriving shortly before the due time, so the instance is up but may be shut down again before the timer fires.
5. Repeat with a Vercel cron entry calling a job endpoint at the due time. That endpoint does not exist today; it is the "triggered" mode of the scheduler port. Until it exists, this step is recorded as not run.

Result form: one row per job with "runs late", "lost" or "duplicated", which is the acceptance evidence the scheduler port needs.

### Q4. Fit

1. Record the pushed size of the runtime image and compare with the documented limit.
2. Record peak memory during a start with the neutral pack's seed and during a large document render in the browser path that the server serves.
3. Confirm the `__Host-` session and CSRF cookies are set and returned through Vercel's edge (they need HTTPS and no `Domain` attribute).
4. Confirm `/health/ready` stays 503 until the database is migrated. Migrations run from the operations image today; note how a one-off job is run on Vercel, or that the opt-in "migrate on start" from the concept is required.
5. Separately, record the size of the render service image against the limit. Do not deploy it in this spike.

## What to record

One result file in this folder, with: the limits read and the date; the image digest deployed; the region; raw timings; the server log lines for each cold start and each stream cut; the job table of Q3; and a list of what was not measured.

## What this plan does not cover

- Behaviour with more than one instance (in-process state across replicas). The concept lists it as not traced.
- Cost.
- Any production data. The spike uses seed content only.

## Open questions for the owner

1. Which Vercel account and project may be used, and is the container runtime beta enabled there?
2. Run the spike now with a throwaway Entra registration, or wait until Personal mode exists?
3. What first-page time after a cold start is acceptable for Personal mode?

# Citations

- The concept document, section "Vercel: feasible, with three conditions" and "Portability work in the core": `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-open-source-concept.md`.
- Health and readiness, session cookies: `docs/managed-server.md`, `docs/managed-identity.md`, `server/managed/session-issue.mjs`.
- Development sign-in refuses a non-loopback origin: `server/managed/dev-identity.mjs`.
- Event stream switch: `ATLAS_EVENT_STREAM_ENABLED` in `server/managed/config.mjs`.
- Daily jobs: `server/managed/daily-jobs.mjs`.
