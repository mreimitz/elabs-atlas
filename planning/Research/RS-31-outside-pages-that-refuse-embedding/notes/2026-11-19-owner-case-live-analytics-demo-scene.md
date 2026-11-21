---
type: "Research Note"
title: "Owner's case of 2026-11-19: a live analytics app in a story Demo scene"
description: "Asked which direction to take, the owner named the real need: a Demo scene that shows a real, signed-in app on a hosted analytics platform. That is a site the owner administers, so the sanctioned route is open: the tenant can name Atlas as an allowed embedder. What such a platform offers, what was measured on the tenant, what Atlas's shipped rule does with it, and the three Atlas changes that would make it dependable."
tags: ["research", "note", "RS-31", "decision"]
timestamp: "2026-11-21T12:30:12Z"
status: "draft"
---

# Owner's case: a live analytics app in a story Demo scene

## The answer the owner gave

Asked which option from the [output](../outputs/2026-11-19-showing-outside-pages.md) should
become the next work, the owner did not pick one and wrote instead that a story needs a Demo
scene that can show a real, live tenant of a hosted analytics platform, with the address of an
app on a tenant the owner administers.

This narrows the target. The reading view and the page picture do not serve it: a demo is a
live, signed-in application. It is the output's rung 1 case, "the organization's own tools
allow Atlas".

## What the platform offers

The platform lets a tenant administrator allow a named site to embed the tenant: in its
administration console, under Content Security Policy, add an entry with the embedding site's
origin and the `frame-ancestors` directive. The vendor requires https and says users must
refresh their browser afterwards. The vendor's own guidance for new work is its embedding
toolkit with OAuth, because the plain frame relies on the reader's sign-in cookie, which some
browsers block inside a frame on another site.

## Measured on the tenant (signed out, 2026-11-19)

- The app address answers 302 to the tenant's sign-in, then on through the vendor's central
  sign-in: five redirects before any page.
- The redirects themselves carry no framing header. The page at the end of the signed-out chain
  (a portal error page, since the probe keeps no cookies) sends `frame-ancestors 'self'` and
  `X-Frame-Options: sameorigin`.
- What the tenant sends to a signed-in reader, with or without an Atlas entry, was not measured.

## What Atlas does with it today

- The server check follows at most 3 redirects (`LINK_INFO_LIMITS.maxRedirects` in
  `server/managed/link-info.mjs`), so for this address it should give no framing answer, and the
  Demo scene then tries the frame (`framingDecision` in `src/links/frame-policy.ts`). Inferred
  from the code and the measured chain; the route was not called.
- So the Demo scene may already work, by luck of the redirect count, once the tenant names
  Atlas, in a browser where the presenter is signed in to the platform and the browser lets its
  cookie through. Not tried.
- It is fragile for three reasons:
  1. The check is made signed out. Any site whose signed-out answer is a sign-in page that
     refuses framing is predicted "refused", whatever it sends to a signed-in reader.
  2. `frameableFrom` reads a list that names Atlas as a refusal (output, section 3).
  3. Signing in inside the frame is not possible: the platform's sign-in pages refuse framing.
     The presenter must be signed in before the demo starts.

## What would make it dependable (candidate roadmap item)

1. **Author's override on the Demo scene**: "this site allows Atlas; show it live", which skips
   the prediction. The timer and the static capture remain as the fallback.
2. **Fix the allow-list reading** so a list naming Atlas's public origin counts as allowed.
3. **Sign-in help**: when the live frame is chosen, the scene offers "Sign in to the site first"
   (opens the site in a new tab) before Start, and the frame asks the browser for cookie access
   on the presenter's click.

Later and larger, only if cookies prove unreliable in the browsers that matter: a
vendor-specific scene that uses the vendor's embedding toolkit with OAuth. It needs the vendor's
script in an Atlas-served page, which the hosted policy forbids today (`script-src 'self'`), so
it is an owner decision of its own.

## Not verified

Everything on the platform side beyond the signed-out headers: that the tenant's entry reaches
the app pages, that the app renders inside Atlas's sandbox, and cookie behaviour in Chrome,
Safari, Firefox and private windows.

# Citations

- Shipped code: `server/managed/link-info.mjs` (`LINK_INFO_LIMITS`, `frameableFrom`, redirect
  handling), `src/links/frame-policy.ts`, `src/story-player/adapters/demo.tsx`,
  `server/managed/http.mjs`.
- This topic: [output](../outputs/2026-11-19-showing-outside-pages.md).
- Outside sources, read 2026-11-19: the vendor's developer documentation on content security
  policy for embedding iframes and on embedding a visualization with an iFrame; the vendor's
  help page on managing Content Security Policy; community threads on framing refused at the
  sign-in domain (older, unconfirmed). Tenant headers read with one signed-out request chain.
