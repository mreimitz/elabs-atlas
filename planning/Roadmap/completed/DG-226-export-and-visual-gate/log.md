# Export and visual gate: server-side PDF and thumbnails, measured rules Update Log

## 2026-11-24

* **F6 done: the render service's address and its allowed origins require https, except a host private to the network** (owner decision 2026-11-24; [finding](../../../../docs/findings/2026-11-23-render-grant-security-review.md)):
  * Plain `http:` passes only for a single-label name (compose's `http://render:8090`, the smoke test's `render-fixture`), `localhost` and `*.localhost`, a name under the private-use `.internal` domain, a loopback or private IPv4 address (127/8, 10/8, 172.16/12, 192.168/16), and IPv6 loopback or unique-local (fc00::/7). Everything else must be `https:`.
  * Web server: a plain-http `ATLAS_RENDER_SERVICE_URL` on any other host makes the render settings `invalid` (`config-invalid`; every render feature answers 503 `render-unavailable`), in `renderServiceConfigFrom` (`server/managed/render-service-client.mjs`).
  * Render service: such an origin in `ATLAS_RENDER_ALLOWED_ORIGINS` refuses the whole list, and the service does not start (exit 2), in `parseAllowedOrigins` (`render-service/service.mjs`). The two images share no module, so each holds `privateNetworkHost`; `scripts/tests/render-transport.test.mjs` holds them equal.
  * Azure already sets `https://atlas-render.internal.<environment domain>` and an https public origin, so nothing changes there. The runbook's `config-invalid` row names the rule.
  * Fail without fix: with the rule off in both places, `render-transport` fails 2 of 3 (the address and the origins tests); restored, 3/3.
* **Milestone audit** (evidence on main `39f89e5a`; nothing new was measured, the gate queue was busy):
  * Milestone 1: the render worker is the private render service (owner decision 2026-11-06), with Inter installed as a system font from the token package (`render-service/Dockerfile`). The warm PNG timing on the deployed service is a live measurement: moved to DG-123 (pilot acceptance), which lives in the source repository, so the move is handed to its owner there.
  * Milestone 2: `L-201` to `L-203` fixtures pass through `scripts/tests/presentation-fixtures.test.mjs` and the measured browser runner `scripts/tests/presentation-measured-browser.mjs`.
  * Milestone 3: the print page draws one sheet per scene of the route, hidden scenes excluded, every fragment shown, and the PDF has one page per sheet with an outline of sections and scenes (`scripts/tests/story-print-browser.mjs`; service side `pdf: one page per [data-render-page], tagged, with an outline` in `scripts/tests/render-service.test.mjs`). The export record is checked in `scripts/tests/managed-story-exports.test.mjs` and the walk's `storyExportWalk`. The pilot's own PDF (its page count) and the owner's review of it move to DG-123.
  * Milestone 4: without `render` the print page opens the print dialog and its PDF has one page per sheet (`scripts/tests/story-print-browser.mjs`).
  * Milestone 5: see 2026-11-07 (map, history and compare); the `::scene` part draws its scene from the same service (`src/managed/figures/story-part.tsx`). The render cache hit rate is in the ops log (`cacheHits`, `server/managed/story-exports.mjs`, `server/managed/render-jobs.mjs`).
  * The item stays active: the F6 https requirement waits for the owner (open decision 2026-11-24).
* **Render review follow-ups F2, F8 and the F6 comment** ([finding](../../../../docs/findings/2026-11-23-render-grant-security-review.md)):
  * F2: one render job per person at a time, taken in the export service (`server/managed/story-exports.mjs`, `RENDER_JOBS_PER_PERSON` 1) where a job starts, not on every request: the history panel asks two thumbnails at once (`THUMBNAIL_LIMIT`), so a per-request slot of one would fail its second picture, and kept or shared routes need no slot. A person's next jobs wait in order (at most `RENDER_JOBS_WAITING_PER_PERSON` 4; one more is 429 `capacity-exceeded`, retryable), take their grant only once they start, and leave the queue when the caller aborts. It covers the PDF, thumbnails and `story` verb `render` alike. Contract text: `docs/managed-platform-contract.md`, "Story PDF and thumbnails". Unit test `F2: one person runs one render job at a time…` (`scripts/tests/managed-story-exports.test.mjs`) fails without the slot (both of a person's jobs reach the service).
  * F8: the service takes the web server's token rule, 32 to 512 visible ASCII characters (`SERVICE_TOKEN` in `render-service/service.mjs`, also in `start.mjs`). Unit test in `scripts/tests/render-service.test.mjs` fails without it (a 513-character token was accepted).
  * F6: the `start.mjs` comment now names the web server's public https origin. Requiring https is not done: the self-hosted compose edition reaches the service as `http://render:8090` inside its network, and several tests use http, so the owner decides whether compose needs a certificate or an in-network exception (open decision 2026-11-24).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-06. 0 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Follow-ups from the render security review** ([finding](../../../../docs/findings/2026-11-23-render-grant-security-review.md), owner decision 2026-11-23 under DG-382). Three small fixes belong to this item's service code; none holds the deployment:
  * F2: take a per-person limiter slot on the signed-in story PDF and thumbnail routes, as the personal-API-key path already does.
  * F6: require https for `ATLAS_RENDER_SERVICE_URL` and `ATLAS_RENDER_ALLOWED_ORIGINS`, and correct the "private origin" comment in `render-service/start.mjs` to the web server's public https origin.
  * F8: apply the client's token rule (32 to 512 visible ASCII characters) in the service too.

## 2026-11-20

* **Owner decision** (story PDF of any route, the version being read): recorded in [item.md](item.md). Replaces the default-route-only line of the 2026-10-31 amendment. Built on `wp/story-pdf-routes`: the route picker in the top bar's Export menu, Download PDF beside a chosen route on the story page and its route map, the `route` and `revisionId` request fields, the client print plan for a named route, and walk checks in `storyExportWalk`. Approved publications that are not live and pinned revisions are not exported (stated in the dialog). MCP unchanged: the story PDF stays in the contract's `exports` exclusion (owner decision 2026-11-12).

## 2026-11-07

* **Map pictures** (merged into `wp/story` as 6ff7cb658, branch `wp/DG-226-map-thumbs` at 20d06471c). This is the third thumbnail consumer: the studio map is the slide sorter of the DG-225 amendment.
  * A map card draws its scene's picture of the head revision from the thumbnail service. Requests go through the page's one render queue, and only for cards near the viewport.
  * A card keeps its last settled picture or sketch while a new revision's picture loads or fails. The skeleton shows only for a card that has never settled. The provider stays on while references reload (`useKnownHead`).
  * The map's private sketch drawing was deduplicated into the shared card schematic (ddeb4aca8). History tiles are unchanged.
  * Reviews:
    * Reviewer: FIX in round 1 (the autosave flash), PASS in rounds 2 and 3; gate exit 0 in 378 s.
    * Design critic: FIX in round 1 (the flash) and round 2 (sketch cards going blank), PASS in round 3. Round 3 used a requestAnimationFrame sampler across hang, slow and 503 renders.
  * Lead rulings: the card keeps its last picture through a revision change and through a failed render; the provider stays on while references reload.
  * Carried over:
    * the real render service and hosted page (walk check);
    * the same-batch object-URL race, reasoned and traced by the reviewer but without a deterministic test;
    * a picture swaps about 3 s after a 1.5 s render because of the queue's pacing (correct, not from this branch).
* **History pictures** (`wp/DG-226-history`, merged into `wp/story`): the Versions tab shows a story revision's main-route scenes as pictures (six, then Show all (N) / Show fewer), and the compare pairs scenes by key, older left and newer right, with changed scenes marked and runs of two or more unchanged scenes folded behind one toggle. A 503 draws each scene's sketch card; a restricted scene shows the server's placeholder. Reviewer PASS (round 2), design critic PASS (round 3, 767bf7e5); units 25/25, history browser test 9/9 at head.
* **Owner decision** (compare colours): in every version compare, diagrams and stories alike, added is green, changed is amber and removed is red; one shared definition (`src/history/compare/compare-marks.ts`) on brand tokens. Changed was the theme's primary before, the same green as added.
* **Carry-over**: restricted scene titles still show in the history fallback until scene access reaches the client; the map card sketch is a copy of the studio map's, to be deduplicated after this merge.
* **Owner decision** (thumbnails): scene pictures are drawn for the draft and any older revision too, not only the current publication, so the slide sorter, history and compare show pictures of exactly the version they list; sketch cards stay the fallback until a picture is drawn. Server part (revision parameter, revision read as the caller, grant sealed to the revision, cache keyed by revision) built first on `wp/DG-226-drafts`, the three consumers after it.

## 2026-11-06

* **Owner decision**: the renderer runs as a separate private service (own always-on container, no public ingress, one warm replica) with a job-scoped render grant that needs a security review; recorded in [item.md](item.md).

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
