---
type: "Research Output"
title: "Contract draft E: mail, scheduler and storage ports"
description: "Proposal, not a current contract: one page each for the three places where Atlas depends on one platform today (mail through the signed-in person's Microsoft mailbox, daily jobs on an in-process timer, binary data in PostgreSQL), each as an interface plus the adapters a deployment can choose."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Contract draft E: mail, scheduler and storage ports

Status: proposal for owner review. No fixture folder: the three interfaces are small enough to state here, and each already has one implementation in the code that the first adapter wraps unchanged.

Common rules for all three:

- The adapter is chosen by one environment key; absent means today's behaviour, so existing deployments start unchanged.
- An adapter that is not configured makes the feature unavailable with a clear message; it never fails the server's start, except storage.
- Release path: adapters are part of the `atlas` image. Nothing here needs GitHub Actions; the conformance tests run in the local gate and, once enabled, in the same commands under the workflow.

## E1. Mail

**Today.** Atlas sends five kinds of message (invitation, folder share, asset share, fix notice, announcement), composed in `server/managed/atlas-email.mjs` as HTML with four inline images. Sending goes through Microsoft Graph **as the signed-in person**, from their own mailbox, with the delegated `Mail.Send` permission asked on a separate consent sign-in. There is no system sender, so nothing can be sent when no person is acting, and nothing at all without Entra.

**Interface.**

| Function                                   | Contract                                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `capabilities`                             | `{ sendAsPerson, sendAsSystem }`. The UI offers "send email" only where one is true.                      |
| `send({ from, to, subject, html, text, attachments })` | `from` is `{ kind: "person", subjectId }` or `{ kind: "system" }`. Resolves `{ accepted: true }` or throws one of `mail-unavailable`, `mail-refused`, `mail-consent-needed`. Never retries by itself; never logs an address or body. |
| `ready()`                                  | Whether a message could be sent now; feeds the admin status page, not `/health/ready`.                    |

Limits stay as today (`MAIL_HTML_MAX`, recipient bounds). Composition stays in the core; an adapter only transports.

**Adapters.**

| Adapter       | Sends as            | Needs                                              | Note                                                         |
| ------------- | ------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| `graph-delegated` | The person      | Entra adapter with delegated access                | Today's code, unchanged. Default when the identity provider is `entra`. |
| `smtp`        | The system address  | Host, port, credentials, a sender address          | Works with any provider and with Better Auth's verification and reset emails. |
| `none`        | Nobody              | Nothing                                            | Invitations become a link to copy. Default otherwise.        |

**Options compared.** (1) One port with a `from` kind (chosen): keeps "from my own mailbox" for Entra and adds a system sender for everyone else. (2) System sender only: simpler, but existing users lose replies landing in their own mailbox, an owner decision of 2026-10-11.

**Acceptance criteria.**

1. With `graph-delegated`, the existing invitation, share and announcement email tests pass unmodified.
2. With `smtp`, each of the five messages arrives at a local test mail server with the four inline images and both text forms.
3. With `none`, every screen that offers email shows the copy-link path and no request is refused with a server error.
4. Better Auth's verification and password-reset messages go through the same port and the same design.
5. No adapter writes an address, subject or body to a log (a test greps the captured log).

**Open questions.** Does a deployment with `graph-delegated` also get a system sender for messages nobody triggers (for example a daily digest)? Is a transactional mail service adapter (an HTTP API instead of SMTP) wanted in the first version?

## E2. Scheduler

**Today.** `createDailyJobs` in `server/managed/daily-jobs.mjs`: an in-process timer that runs each registered job once at start (catch-up) and once per UTC day five minutes after midnight, one after another, logging a failure and continuing. The nightly backup is separate: an operations job started by the platform's own schedule. With more than one server process, every process runs the daily jobs; the jobs are written to be safe when repeated.

**Interface.**

| Function                          | Contract                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `register(name, run)`             | `name` matches `^[a-z][a-z0-9-]{0,63}$`. `run({ now })` must be safe to repeat for the same day.      |
| `start()`, `stop()`               | As today: `stop` waits for a run in progress; a stopped scheduler does not start again.               |
| `runDue({ now })`                 | **New.** Runs every job that is due and returns `{ ran, failed }`. This is what an outside trigger calls. |

Jobs record their last successful day in the database, so "due" is decided there and not in process memory.

**Adapters.**

| Adapter      | Trigger                                                                 | For                                                              |
| ------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `in-process` | The timer of today.                                                     | One long-running server: compose, a virtual machine, a container app with at least one replica. Default. |
| `external`   | The platform calls `atlas-ops run-due` (a job) or `POST /internal/jobs/run-due` with a job token. | Platforms that stop idle processes or run many replicas: scheduled container jobs, Vercel cron (tier 2, owner decision 6). |

**Options compared.** (1) Two adapters over one `runDue` (chosen): no new dependency, covers scale-to-zero. (2) A job queue in PostgreSQL with leases: exact once-per-day across replicas, but a new subsystem for a handful of daily jobs that are meant to be repeat-safe. (3) Only in-process: nothing to build, but daily jobs never run where processes are stopped when idle.

**Acceptance criteria.**

1. With `in-process`, the existing daily-job tests pass unmodified.
2. `runDue` called twice for one day runs each job's work once (second call reports nothing due).
3. Two processes calling `runDue` at the same time leave the same database state as one.
4. The external route refuses a missing or wrong job token and is not reachable with a session cookie.
5. The backup stays an operations job, documented for each deploy target with its schedule.

**Open questions.** Is "safe to repeat" enough for every future job, or is a lease needed once a job sends email? Which deploy targets get a ready-made schedule in the deploy kit?

## E3. Storage

**Today.** PostgreSQL holds everything. Binary data are `bytea` rows: uploaded document images through the byte store (`server/managed/byte-store.mjs`, interface `put(tx, objectKey, bytes)`, `get(objectKey)`, `chunks(objectKey, byteLength)`), and smaller images in their own tables (profile pictures, catalog images, design art and pieces, theme artwork, feedback attachments). The byte store's comment already says another adapter would keep the interface and that none exists. Backups are a database export through a dedicated role.

**Interface.** The byte store's three functions, unchanged, plus:

| Function             | Contract                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `put(tx, key, bytes)` | The row that references the bytes commits in `tx`. An adapter outside the database writes the bytes **before** the row commits and treats an unreferenced object as garbage. |
| `get`, `chunks`      | Only for a key the caller has authorized. Never a URL handed to a browser.                                     |
| `delete(key)`        | **New.** Called after the referencing row is gone.                                                             |
| `sweep({ olderThan })` | **New.** Removes objects no row references; a daily job.                                                     |
| `ready()`            | Feeds `/health/ready`: storage is the one port whose failure makes the server not ready.                       |

The smaller image tables stay in PostgreSQL; only the byte store is a port.

**Adapters.**

| Adapter     | Bytes live in                         | Backup                                              | Note                                              |
| ----------- | ------------------------------------- | --------------------------------------------------- | ------------------------------------------------- |
| `database`  | `asset_bytes` rows                    | One export covers everything.                       | Today's code. Default, and the recommended one.   |
| `s3`        | An S3-compatible bucket               | The export plus a bucket copy, restored together.   | For deployments whose database is priced or limited by size. |
| `filesystem` | A mounted directory                  | The export plus the directory.                      | Single server only.                               |

PostgreSQL itself is not behind a port: Atlas requires PostgreSQL 16 or newer, managed or self-run.

**Options compared.** (1) Keep the database adapter as default and add object storage as an option (chosen): one backup, one transaction, nothing to operate. (2) Object storage by default: smaller database, but two systems to back up and restore in step, and orphan handling from day one. (3) No port: simplest, but a hosted PostgreSQL with a size limit caps the number of images.

**Acceptance criteria.**

1. With `database`, the existing asset tests pass unmodified.
2. One conformance suite runs against every adapter: put then get returns the same bytes; chunks return them in order; a missing key is `not-found`; a rolled-back transaction leaves no readable object after `sweep`.
3. Export and restore with `s3` or `filesystem` bring back every referenced image (a restore test compares checksums).
4. No adapter returns or logs a storage URL or credential.
5. The server reports not ready when the configured store cannot be reached.

**Open questions.** Is object storage needed for the first public version at all, or only the port with the database adapter? Does the export carry the bytes for non-database adapters, or only reference them?

# Citations

- Mail: `server/managed/atlas-email.mjs`, `server/managed/invitation-email.mjs`, `server/managed/directory.mjs`, `docs/managed-identity.md`.
- Scheduler: `server/managed/daily-jobs.mjs`, `server/managed/composition.mjs`, `server/managed/start.mjs`.
- Storage: `server/managed/byte-store.mjs`, `server/managed/backup-store.mjs`, `server/managed/migrations/028-document-asset-uploads.sql`, `docs/managed-storage.md`.
- Owner decision 6: `planning/Research/RS-35-open-source-distribution/topic.md`.
