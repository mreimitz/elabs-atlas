# Render grant and render service: security review (2026-11-23)

**Verdict: no open finding holds the deployment**, provided the render container is deployed
with the conditions under F1. One Medium finding (F1) is an accepted risk awaiting owner
confirmation; the rest are Low or Info. If the render container were given the web server's
identity, or its cursor keys, F1 would become High and hold the deployment.

This is the review that DG-226 (story PDF and thumbnails) requires before the render service
ships (owner decision 2026-11-06), recorded as the first milestone of DG-382 (render service in
the deployment). It reviews the code at `ff09f740` against the planned deployment: a container
app with internal ingress only, one warm replica, a shared bearer token kept as a Key Vault
secret, and `ATLAS_RENDER_ALLOWED_ORIGINS` set to the web origin.

## How it works, in short

When someone asks for a story PDF or thumbnail, the web server mints a **render grant**: a
short-lived, encrypted note saying "this person may read these few URLs for this one job". It
sends the job and the grant to the **render service**, a separate container running a headless
Chromium browser, with a shared secret token. The browser opens the story's print page on the
web server, attaching the grant to every request. The web server checks the grant on each
request and answers as that person, read-only. The service sends back a PDF or PNGs; the web
server checks them and hands them to the person.

## Findings

### F1. The browser runs without Chromium's own sandbox

- **Severity:** Medium. **Status:** accepted-risk (proposed, owner to confirm).
- **Evidence:** `render-service/start.mjs:53-60` launches Chromium without `chromiumSandbox`;
  the comment there says the sandbox is off because the platform lacks the privileges.
  Playwright 1.63.0 then adds `--no-sandbox` (`playwright-core/lib/coreBundle.js` in the
  installed package:
  `if (options.chromiumSandbox !== true) chromeArguments.push("--no-sandbox")`).
- **Impact:** the browser draws tenant-authored content. A Chromium exploit in that content
  would run as the `node` user in the render container (`render-service/Dockerfile:45`) with no
  second wall. From there it could read the service's bearer token, see another person's grant
  for a job running at the same time (valid at most 90 seconds, read-only, limited to that job's
  URLs), and reach whatever the container's network can reach. It could not forge grants unless
  the container also holds the cursor keys or an identity that can read them.
- **Fix / deployment conditions** (all must hold; they make this Medium rather than High):
  1. The render app gets **its own** user-assigned identity with only image pull and read of
     its own token secret. Never the web app's identity, which reads `ATLAS_CURSOR_KEYS`
     (`infra/azure/main.bicep:279-296`, `infra/azure/modules/secret-access.bicep`).
  2. Its environment holds only the token, allowed origins, host and port: no cursor keys, no
     database settings, no Entra secrets.
  3. The image is rebuilt on a schedule so Chromium security fixes arrive.
  4. If the platform allows it, restrict the container's outbound traffic to the web origin.
  5. Revisit turning the sandbox on (`chromiumSandbox: true`) if the platform ever permits it.

### F2. No per-person limit on the signed-in PDF and thumbnail routes

- **Severity:** Low. **Status:** open (does not hold the deployment).
- **Evidence:** the person and process limiter runs only on the personal-API-key path
  (`server/managed/routes/story-exports.mjs:356-388`); `createStoryPdf` (:161) and
  `getStoryThumbnail` (:255) take no limiter slot. The service runs two jobs at once and answers
  429 `busy` beyond that (`render-service/service.mjs:44`, `:652-653`). Thumbnails are cached and
  shared per key (`server/managed/story-exports.mjs:89-98`, `:370-389`); PDFs are not.
- **Impact:** one signed-in person repeating PDF requests can keep both slots busy, so others
  get "busy" until they stop. Availability only; no data exposure.
- **Fix:** take `limiter.person(actor.id)` (or an equivalent per-person slot) on the session PDF
  and thumbnail routes too.

### F3. A grant can be replayed for its short life, and "job ended" is per replica

- **Severity:** Low. **Status:** accepted-risk (proposed, owner to confirm).
- **Evidence:** a grant lives at most 90 seconds, capped by the job deadline plus 30 seconds and
  by the person's own session expiry (`server/managed/render-grant.mjs:70-74`, `:429-432`).
  `end()` marks a job finished only in the web process that minted it, in a map capped at 10,000
  (`:471-472`, `:546-551`).
- **Impact:** anyone who obtains a grant in transit or from the render container can reuse it
  for its remaining seconds, read-only, as that person, on that job's URLs. With more than one
  web replica, an ended grant still opens on the others until it expires.
- **Fix:** acceptable as is given the short life and the read-only scope. Keep the grant off any
  log (it is today) and keep transport on TLS (see F6).

### F4. The grant's URL list is wider than one story

- **Severity:** Low. **Status:** accepted-risk (proposed, owner to confirm).
- **Evidence:** `renderScopeAllowlist` (`server/managed/render-jobs.mjs:576-638`) lets a grant
  read the current content of any asset by ID, any template's story contract, and the story
  manifest in four views; catalog images pass by pattern (`render-grant.mjs:134`, `:489-497`).
- **Impact:** a grant (or a compromised browser, see F1) can read more than the job needs. Every
  read is still checked as the person, so nothing the person could not already read leaks.
- **Fix:** later, narrow assets to the IDs and revisions the story's manifest names.

### F5. Unauthenticated health check shows the Chromium version

- **Severity:** Info. **Status:** accepted-risk (proposed, owner to confirm).
- **Evidence:** `/healthz` needs no token and returns `rendererVersion` with the Chromium version
  (`render-service/service.mjs:280-281`, `:694-704`). MCP `story_render` reports why rendering is
  unavailable (not configured, token rejected, unreachable…) but no values
  (`server/managed/render-reasons.mjs`).
- **Impact:** with internal ingress only, a version is visible only to things already inside the
  environment. It tells an attacker which Chromium bugs apply.
- **Fix:** none needed under internal ingress; drop the version from `/healthz` if ingress ever
  becomes external.

### F6. Origin comment is misleading, and plain http is accepted

- **Severity:** Low. **Status:** open (does not hold the deployment).
- **Evidence:** `render-service/start.mjs:10-11` calls the allowed origin "the web server's
  private origin", but the web server binds grants and jobs to its **public** origin
  (`server/managed/composition.mjs:1853-1902`, `identityConfig.origin`). Both the service URL and
  the allowed origins accept `http://` (`server/managed/token-seal.mjs:211`,
  `render-service/start.mjs:10`). The client refuses redirects, so an http-to-https redirect fails
  closed as `wrong-endpoint` (`server/managed/render-service-client.mjs:335-339`).
- **Impact:** an operator following the comment would set an origin the web server never sends,
  and every job would be refused (fails closed). If the service URL is plain http, the bearer
  token and grants cross the environment network unencrypted.
- **Fix:** correct the comment to "the web server's public https origin", and have the
  deployment set an https service URL (or document why internal http is accepted).

### F7. Output is checked by shape, and a PDF is built whole before its size check

- **Severity:** Low. **Status:** accepted-risk (proposed, owner to confirm).
- **Evidence:** the web server checks PDF and PNG magic bytes, PNG dimensions (at most 16384),
  page count (at most 30) and the 64 MiB response cap
  (`server/managed/render-service-client.mjs:50`, `:170-260`); downloads are served as
  attachments with `nosniff` and `no-store` (`server/managed/routes/story-exports.mjs:222-226`).
  The service creates the whole PDF in memory before checking it against its 48 MiB answer cap
  (`render-service/service.mjs:59`, `:520-533`).
- **Impact:** a compromised render service could return a well-formed but hostile PDF to the
  person who asked. A huge story can briefly use a lot of memory in the render container.
- **Fix:** acceptable; the 30-page cap (`server/managed/story-exports.mjs:405`, `:568`, `:784`)
  bounds the PDF. Watch memory in the first live runs.

### F8. The service and the client disagree on what a valid token looks like

- **Severity:** Info. **Status:** open (does not hold the deployment).
- **Evidence:** the service needs only 32 characters (`render-service/start.mjs:36-37`,
  `render-service/service.mjs:95`); the web server needs 32 to 512 visible ASCII characters
  (`server/managed/render-service-client.mjs:56`).
- **Impact:** a token with spaces or non-ASCII would start the service but be refused by the web
  server as a configuration error. Fails closed.
- **Fix:** generate the Key Vault secret as at least 32 random visible ASCII characters; align
  the service check with the client's.

## Checked and found sound

- **Grant sealing.** AES-256-GCM with a fresh HKDF subkey per grant and the grant's own info
  string, bound to tenant and origin, so no other kind of sealed value opens as a grant and no
  grant opens for another tenant or origin (`server/managed/token-seal.mjs:83-160`, `:210-247`).
  Malformed or tampered grants open as nothing and say nothing why.
- **Grant checks per request.** Expiry and not-yet-valid with 5 s skew, ended job, host and
  origin, GET only with origin-form paths, revision pin, URL allowlist, read-only actor
  (`server/managed/render-grant.mjs:457-540`). The person's credential is rechecked in the
  database on every request, so a revoked person or session stops at once (`:510-538`). A request
  that also carries a session cookie is refused (`:649-655`); no body is accepted (`:672-673`).
- **Path tricks.** The allowlist refuses `..`, encoded slashes and backslashes, `//`, `\` and
  `#`, and compares parsed origins (`server/managed/render-jobs.mjs:627-636`).
- **Service authentication.** The job endpoint needs the bearer token, compared by SHA-256 then
  constant-time compare (`render-service/service.mjs:217-224`); the service will not start
  without a 32-character token and allowed origins (`render-service/start.mjs:36-40`). The web
  server keeps the token non-enumerable so it never lands in logs (`render-service-client.mjs:77-86`).
- **Where the browser may go.** Only the job's origin; data: and blob: stay local; every other
  origin and every non-GET/HEAD request is blocked. Same-origin requests are fetched with
  redirects off, so the grant never follows a redirect elsewhere
  (`render-service/service.mjs:396-428`). WebSockets close, extra pages close, dialogs and
  downloads are cancelled, service workers are blocked (`:380-391`, `:431-437`). A dead proxy
  backs this up for anything the filter cannot see (`:69-74`). Jobs naming an origin outside
  `ATLAS_RENDER_ALLOWED_ORIGINS` are refused before the browser is used.
- **Isolation between jobs.** Each job gets a fresh browser context, closed afterwards.
- **Resource limits.** 64 KiB job body, deadline 1-120 s at the service and at most 60 s from
  the client, two jobs at once, 30 pages, 48 MiB answer, 64 MiB response at the client
  (`render-service/service.mjs:44-59`, `:329-346`; `render-service-client.mjs:48-52`, `:262-293`;
  `render-jobs.mjs:38-43`).
- **Logs and errors.** The request log records route, method, status and duration, never the URL
  or grant (`server/managed/app.mjs:65-87`). Grant admissions log only job and subject IDs
  (`render-grant.mjs:706-720`). Client logs keep job ID, kind, status, outcome and time
  (`render-service-client.mjs:411-417`); service error text is bounded and only its code is read
  (`:113-168`); causes are reduced to names (`server/managed/error-chain.mjs`).
- **Image.** Pinned base image, root-owned dependencies, runs as `node`, deny-by-default build
  context (`render-service/Dockerfile:34-45`, `render-service/Dockerfile.dockerignore`).
- **Story render image links** are bound to the asking person and tenant, live at most five
  minutes, and give one uniform not-found for every refusal
  (`server/managed/story-render-images.mjs:104-144`, `:193-238`).
- **Tests run on this tree:** `node --test` of the render grant, render service client and
  render job tests: 44 pass, 0 fail; `node --test scripts/tests/render-service.test.mjs`
  against real headless Chromium: 22 pass, 0 fail.

## Could not be verified here

These need the live Azure deployment; none exists yet (no render module under `infra/azure/`).

- That the render app's ingress is internal only and the web app reaches it over TLS.
- That the render app has its own identity with no access to the cursor keys or database (F1).
- That the token arrives from Key Vault and is the same secret on both sides.
- That the render container can reach the web server's public origin, and what else its network
  can reach (outbound limits, F1).
- Whether the platform would allow Chromium's sandbox.
- That Log Analytics holds no grant, token or story URL in practice.
- Memory use of large PDFs on the real container size (F7).

## Owner decision (2026-11-23)

The owner accepted the risks and asked for the small fixes:

- **Accepted:** F1, on the condition that the render app is deployed as F1 lists (its own
  identity with only image pull and read of its own token, no cursor keys, database or other
  secrets, internal https, the image rebuilt with each release); F3, F4, F5 and F7 as written.
- **To fix in DG-226** (story PDF and thumbnails, which owns the service code): F2 (a
  per-person limit on the signed-in PDF and thumbnail routes), F6 (require https for the
  service URL and the allowed origins, and correct the "private origin" comment) and F8 (the
  same token rule in the service and the client). None of them holds the deployment.
