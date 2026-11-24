---
type: "Research Note"
title: "RS-26 study 6: session manifest, placeholders and revocation"
description: "What a reader's story session shows when the reader lacks or loses access to the story or to one scene's source: three alternatives compared against the shipped policy, identity and revocation contract, a committed spike test on the real policy evaluator, the per-scene capability list, the server-side meaning of at once, whether the client cache window needs a platform decision first (only for DG-289), and the decision sentence for DG-288."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-11-24T12:00:18Z"
status: "final"
---

# RS-26 study 6: session manifest, placeholders and revocation

**Question** (study plan, study 6): a reader opens a story whose scenes come from documents in
several folders. What does the session show for a scene the reader cannot read, what happens when
access is lost mid-session (to the story's own folder, to one scene's folder, to the reader's
identity), what does "at once" (owner decision S14, R8) mean on the server, and does the cache
window for open tabs (unresolved U3) need a platform-contract decision before DG-288's revocation
test is written?

## Compared

- **(a) Manifest at session start.** The revision set and per-scene status are resolved once when
  the session opens; every scene fetch re-authorizes at the resource boundary.
- **(b) Per-scene check at each navigation, no manifest.** Each step resolves the scene afresh:
  current revision and permission together.
- **(c) Manifest plus periodic re-resolution.** As (a), but the revision set is refreshed on a
  timer. Owner decision S14 (revisions fixed at session start) rules it out; compared only to show
  what it would buy.

## Set-up

- Base `1359be607` on branch `wp/rs26-3-6`; Node v22.22.0; macOS 26.7, Apple M4 Max.
- Spike test, committed:
  [story-study-6-session-manifest.test.mjs](../../../../scripts/tests/story-study-6-session-manifest.test.mjs),
  `node --test` 6 of 6 pass. It runs the **shipped** `evaluatePolicy`
  ([policy.mjs:2008](../../../../server/managed/policy.mjs)) over the shared unit policy fixture
  ([managed-policy-fixtures.mjs](../../../../scripts/tests/managed-policy-fixtures.mjs)) with a
  story in folder `team`, one scene source in `team`, one in `sibling`, and a text scene, through a
  prototype `openManifest` and `fetchScene`.
- Fail-without-change, each by one mutation of the prototype: no story recheck on fetch fails the
  story-folder and identity tests; no scene recheck fails the scene-folder test; a placeholder that
  carries the source id fails the leak test; resolving the scene's current publication on fetch
  (alternative (b)) fails the fixed-revision test.

## Results

The three database cases of the study plan, plus identity and grace (all on the real policy):

| Case                                         | Session result                                                      | When                 |
| -------------------------------------------- | ------------------------------------------------------------------- | -------------------- |
| reader lacks one scene's folder at start     | scene is `{id, status: "restricted", fallback}`; nothing else leaks | at session start     |
| story's own folder grant removed mid-session | session closed (`forbidden`, answered as the non-leaking 404)       | the next fetch       |
| one scene's folder grant removed mid-session | that scene becomes the placeholder; other scenes continue           | the next fetch of it |
| scene republished mid-session                | session keeps the revision fixed at start (S14)                     | never changes        |
| reader suspended / session expired           | session closed (`authentication-required`)                          | the next fetch       |
| directory outage (read-only grace)           | reads continue; edits refused (`session-read-only`)                 | up to 1 hour         |

Findings:

1. **On the server, "at once" is the next request.** Policy is a pure function over facts loaded
   in each request's transaction, with no cross-transaction caches
   ([facts.mjs:434](../../../../server/managed/facts.mjs)); responses are `Cache-Control: no-store`
   ([http.mjs:15](../../../../server/managed/http.mjs)); `authenticate` reads the session and
   subject in every request ([identity.mjs:699-724](../../../../server/managed/identity.mjs)). So a
   recorded grant removal, suspension or session revocation applies at the reader's very next
   fetch, not at a later "eligibility check". A loss the directory detects first (group membership
   removed in Entra) reaches Atlas within the 10-minute browser evidence reuse
   ([identity-config.mjs:19-22](../../../../server/managed/identity-config.mjs)) and the 15-minute
   recheck window ([identity-config.mjs:10-13](../../../../server/managed/identity-config.mjs));
   under delegated access it waits for the next sign-in (the G-REVOCATION deviation,
   [managed-platform-contract.md:145](../../../../docs/managed-platform-contract.md)).
2. **(a) is the only alternative S14 allows that keeps placeholders consistent.** (b) would show a
   scene republished during the session (the fixed-revision test fails under it) and would let a
   reader see two versions of one source in one session. (c) is forbidden by S14 and adds a timer
   that buys nothing the per-fetch recheck does not already give.
3. **Old publications stay readable while access holds.** `publication.read` traverses folder
   readability for any publication id of the document
   ([policy.mjs:2480-2488](../../../../server/managed/policy.mjs)), so a session fixed on an
   earlier publication keeps working after a republish; a trashed source is unreadable through
   every publication ([policy.mjs:717](../../../../server/managed/policy.mjs)), so Trash turns a
   scene into a placeholder at the next fetch.
4. **Placeholders carry exactly three keys.** `id` (the consumer's own scene id), `status`, and
   `fallback` (the consumer author's text). The test asserts no source id, folder, title, revision
   or notes of the unreadable scene appear.
5. **Notes travel with the story (S15).** A text scene's notes and a readable scene's notes are in
   the manifest; a restricted scene's notes are dropped with its content, so speaker notes cannot
   describe a scene the reader may not see.
6. **Cost.** One policy decision for the story plus one per asset scene at start, and two per
   fetch (story, scene); no new table, no session row (S16: nothing stored about sessions).

Per-scene capability list (the manifest's `capabilities` per scene; DG-288 scope 4):

| Scene kind                   | Capabilities when readable  | When restricted |
| ---------------------------- | --------------------------- | --------------- |
| asset scene (diagram, image) | `show`, `open-in-atlas`     | fallback only   |
| demo frame                   | `show` (story text, S17)    | not applicable  |
| text scene                   | `show`                      | not applicable  |
| video                        | provisional, set by study 7 | fallback only   |

**Does the cache window need a platform decision first?** Only for the browser. DG-288's server
revocation test (criterion 5) needs no window: the next request is the answer, and the test can
assert it. The unresolved part is how long a scene **already on screen** or held by a tab's
prefetch cache ([embed-views.ts:91](../../../../src/managed/embed-views.ts)) may stay visible;
the platform contract leaves that to "the eventual agreed window"
([managed-platform-contract.md:103](../../../../docs/managed-platform-contract.md)). That belongs
to DG-289 (player) and is U3.

### U3: how long may an open tab keep showing a revoked scene? (decided: A, owner 2026-11-06)

The owner chose **A** on 2026-11-06 (question tool, storytelling product-owner session).

- **A. Next step, and at the latest 10 minutes** (R8's plan default). A reader who does not move
  may keep seeing an already-open scene for up to 10 minutes after losing access; the tab
  re-checks on each step and when the 10-minute browser check runs. No extra traffic.
- **B. The tab checks about once a minute.** A revoked scene blanks within a minute even if the
  reader does not move. Costs one small request per open story tab per minute.
- **C. Next step only.** Simplest. A screen nobody touches keeps showing revoked content until the
  tab is closed, which is hard to square with S14's "revocation at once".

Study recommendation: **A**, because it matches the 10-minute browser evidence interval the
platform already uses for sessions, adds no traffic, and bounds the exposure. The owner decides;
the platform contract's line 103 is then updated with the chosen window before DG-289's tab test is
written.

## Decision

DG-288 fixes the revision set at session start (alternative (a)), re-authorizes every scene fetch
at the resource boundary, replaces unreadable scenes with placeholders that carry only the scene
id, a status and the author's fallback text, and applies a recorded loss at the reader's next
request: losing the story's own folder closes the session, losing a scene's folder turns that
scene into a placeholder while the rest continue; notes are part of the story and follow its read
permission (S15); the browser's window for a scene already on screen is U3 and blocks DG-289's tab
test, not DG-288.

**What would change it**: the owner choosing B or C for U3 (changes DG-289's tab behaviour, not
DG-288's server rule); a future server cache of policy decisions or facts (the next-request rule
would then become that cache's lifetime); owner decision S14 or S16 reversed (periodic
re-resolution or stored sessions become possible); study 7 making video scenes stream from a
server that cannot re-authorize per segment.

**Not verified**: the cases ran on the real policy evaluator over in-memory facts, not on
PostgreSQL; the proposed database suite (`story-manifest`, named in DG-288) was not written or
run; the route's 404 mapping of `forbidden` was read from the contract, not exercised; directory
loss within 10 minutes and the delegated deviation were read from the configuration, not
reproduced; no browser or tab check.

# Citations

- [Study plan, study 6](../outputs/2026-10-31-study-plan.md) — question, alternatives, database cases, bound.
- [DG-288 item](../../../Roadmap/completed/DG-288-story-resolver-and-session-manifest/item.md) — scope 4, criterion 5, the blocking platform note.
- [Storytelling decision register](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-decision-register.md) — S14, S15, S16, S17, R8, U3.
- [Managed platform contract](../../../../docs/managed-platform-contract.md) — non-leaking 404, stream and cache window, G-REVOCATION.
- [policy.mjs](../../../../server/managed/policy.mjs), [facts.mjs](../../../../server/managed/facts.mjs), [http.mjs](../../../../server/managed/http.mjs) — pure policy, no caches, no-store.
- [identity.mjs](../../../../server/managed/identity.mjs), [identity-config.mjs](../../../../server/managed/identity-config.mjs), [service-context.mjs](../../../../server/managed/service-context.mjs) — per-request authentication, recheck and grace limits, read-only grace.
- [embed-views.ts](../../../../src/managed/embed-views.ts) — the client prefetch cache DG-289 owns.
- Spike: [story-study-6-session-manifest.test.mjs](../../../../scripts/tests/story-study-6-session-manifest.test.mjs) on [managed-policy-fixtures.mjs](../../../../scripts/tests/managed-policy-fixtures.mjs).
