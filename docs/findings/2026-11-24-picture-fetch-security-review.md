# Picture download from a web address: security review (2026-11-24)

**Verdict: no finding holds the feature.** The download refuses every private, local and internal
target it is meant to refuse, on the first request and on every redirect, and cannot be steered
to another address by DNS after the check. Two Low findings and three Info notes remain; none
needs a code change now.

This is the security review that DG-313 (MCP picture upload) milestone 3 asks for. It reviews
the code at `6294b112`: `server/managed/image-fetch.mjs` (the download), the address policy it
shares with link previews (`server/managed/link-info.mjs`, `parseLinkTarget` and
`isBlockedAddress`), and its two callers: `addImage` in `server/managed/image-asset-services.mjs`
(MCP `image_create`) and the `media` facade's verb `upload` (`server/managed/mcp/media-tools.mjs`,
a picture filed in one Markdown document's Media).

## How it works, in short

A client names a picture by its web address. Atlas first checks that the person may write the
target (create a document in the folder, or write the document's Media), then downloads the address itself, as a plain anonymous request,
checks the bytes exactly as an upload in Atlas is checked, and stores them as an Image asset.
The address never reaches the browser and the person's session never reaches the address.

## What was checked, and where the evidence is

| Property | Code | Test (`scripts/tests/managed-image-fetch.test.mjs`) |
| --- | --- | --- |
| https only, default port only, no user name or password, no single-label or local names | `checkedTarget`, `parseLinkTarget` | "http, other schemes, a user name and malformed addresses are refused before any lookup"; "only the default https port is allowed in production" |
| Literal private, loopback, link-local, carrier-grade NAT, cloud platform and metadata addresses refused, IPv4-mapped IPv6 too | `isBlockedAddress` (IPv4 blocklist; IPv6 allowed only inside 2000::/3, minus Teredo, 6to4 and documentation) | "literal private, loopback, link-local and metadata addresses are refused" (includes `[::ffff:127.0.0.1]`) |
| A name is resolved by the server and **every** answer must be public; a blocked answer looks like an unknown name | `checkedAddress` | "a name that resolves to a blocked address is never connected to and answers like an unknown name" |
| DNS rebinding: the socket connects to the address that was checked, with no second lookup | `requestOnce` (`lookup: pinnedLookup(...)`) | "the socket connects to the checked address, never a second lookup (DNS rebinding)" |
| Every redirect hop is checked again (scheme, credentials, address); at most 3 redirects | `download` loop (`checkedTarget` and `checkedAddress` per hop) | "every redirect hop is checked again..."; "a redirect to a name that resolves privately..."; "at most three redirects are followed" |
| No cookies, credentials or connection reuse; GET only; no compression (no decompression bomb) | `requestOnce` (`agent: false`, fixed headers, `Accept-Encoding: identity`) | "a public https picture is downloaded through the pinned address with no credentials" |
| Size cap enforced by declared length and while streaming; never truncated | `download`, `readWhole` | "a picture over the cap is refused, never truncated, by declared length or by its body" |
| Only a 2xx PNG, JPEG, WebP or SVG content type; the bytes then pass the upload check | `download`; `validateImageUpload` in `addImage` | "only a 2xx answer with a PNG, JPEG, WebP or SVG content type is accepted"; DB suite `managed-mcp-image-create` ("bytes that are not the declared type fail the upload check") |
| One deadline over DNS, every hop and the body (slow servers, trickling bodies, a silent resolver) | `download` (one `AbortController`, 8 s) | "one deadline covers a silent server, a trickling body and a resolver that never answers" |
| Per-person rate limit and a process-wide cap on concurrent downloads | `fetchImage` | "rate limit: per person..."; "concurrent downloads are capped for the whole process" |
| Permission is decided before anything is fetched or stored | `addImage` (`authorizeCreate` before `fetchImage`); `media` `upload` (`authorizeUpload` before `fetchImage`) | DB suite `managed-mcp-image-create`: "a Reader of the folder is refused before anything is stored or fetched" |

The fixture tests run against a loopback picture server with an injected resolver, so the
address policy, the pinning and the redirect handling are exercised end to end over a real
socket. They inject a plain (non-TLS) request function; TLS itself is Node's default
(certificate and host name verified; no `rejectUnauthorized: false` anywhere in the module).

## Findings

### F1. The full address, query string included, is kept in the audit record

- **Severity:** Low. **Status:** accepted.
- **Evidence:** `image.add` audit details carry `url` and `fetchedUrl` (docs/managed-mcp.md,
  Pictures, "Authorization and records").
- **Risk:** a person who pastes a signed or token-bearing address (a pre-signed storage link)
  leaves that token in an audit row that administrators can read. The token is usually
  short-lived and was the person's own to share.
- **Why accepted:** the audit's purpose is to say where a stored picture came from; dropping the
  query string would lose that for ordinary addresses. Revisit if audit records become readable
  beyond administrators.

### F2. Download limits are per server process

- **Severity:** Low. **Status:** accepted.
- **Evidence:** `IMAGE_FETCH_LIMITS.maxInFlight` (4) and the per-person token bucket live in
  process memory.
- **Risk:** with several replicas the effective limits multiply by the replica count.
- **Why accepted:** the limits bound load on Atlas, not on the remote host, and the 8-second
  deadline and 12,000,000-byte cap bound each download regardless.

### I1. Refusal codes do not reveal the internal network

A literal blocked address answers `disallowed`; a name that resolves to a blocked address, a name
that does not resolve, a refused connection and a timeout all answer `unreachable`. A caller
cannot tell an internal host that exists from one that does not. A blocked name fails sooner than
a timeout, but only after a public DNS answer the caller could read anyway.

### I2. The first resolved answer is the one connected to

All answers must be public before any connection; the first is used. A host with several public
addresses is therefore reached on one only. Correct and safe; noted because a retry does not
try another address.

### I3. SVG is accepted as a picture

An SVG passes the same check as an upload in Atlas. This review did not re-review that check; it is the upload path's, unchanged here.

## Not reviewed

- The upload validator itself (`server/managed/asset-validation.mjs`), unchanged since its own
  review.
- Egress controls of the hosting platform (network rules outside the application).
