---
type: "Roadmap Item"
title: "Atlas links open in Atlas tabs, with link icons, hover preview and Preview/Open"
description: "A plain click on a link to an Atlas asset opens it as an Atlas tab in the current session; every link shows a globe (outside) or asset-type icon (Atlas); hovering or focusing a link shows the brand link preview card with Preview and Open actions; Preview opens a large modal with the asset or outside page."
tags: ["roadmap", "DG-283"]
timestamp: "2026-10-31T16:25:35Z"
status: "done"
---

# Atlas links open in Atlas tabs, with link icons, hover preview and Preview/Open

## Goal

A plain click on a link to an Atlas asset opens it as an Atlas tab in the current session; every link shows a globe (outside) or asset-type icon (Atlas); hovering or focusing a link shows the brand link preview card with Preview and Open actions; Preview opens a large modal with the asset or outside page.

## Why it matters

Owner-reported bug (2026-10-31): Atlas links open a new browser tab because the shared prose link treats every http(s) address as external, which breaks the Atlas session and loses context. Readers also cannot tell inside links from outside ones or peek at a target without leaving the page.

## Milestones

- [x] Atlas links (same-origin full address or in-app hash route) open or focus an Atlas tab on plain click across documents (reading and editing), diagram detail cards, story captions and project pages; Ctrl/Cmd-click and outside links keep browser behaviour; exported/printed text keeps the full address
- [x] Links render with a globe icon (outside) or the target's asset-type icon (Atlas)
- [x] Hover and keyboard focus show the brand link preview card: Atlas title, type, folder and summary (no-access card hides the title); outside title, summary and picture from a guarded server fetch, with skeleton and address-only fallback
- [x] Card carries quiet Preview and Open buttons; Open equals a click; Preview opens a large modal with the Atlas asset read-only or the outside page embedded, falling back to a message plus Open in new browser tab when the site refuses framing
- [x] Server link-info fetch: http(s) only, blocks private and internal addresses including after redirects, short timeout, size cap, cache, signed-in users only, rate limit; security review recorded

## Root cause

`ProseLink` (brand-ui `@elabs-ai/components-ui` 6.0.0) sets `target="_blank"` on every `http(s)://` href. An Atlas link written as a full address (`https://<atlas host>/#d/...`) is therefore treated as external, as are the brand editor's markdown renderer (`LinkMd`, which wraps `ProseLink`) and Atlas's own anchors with a hard-coded `target="_blank"` (`src/managed/blocks/whitepaper-blocks.tsx`, `src/managed/project/project-page.tsx`, `src/interaction/details-card-body.tsx`, `src/document-editor/visual-editor.tsx`, `src/document-editor/block-editor-shell.tsx`). Same-window hash navigation already opens or focuses an Atlas tab (`src/app.tsx` route handling, `modeActions.addTab` in `src/shell/mode-store.ts`), so the click only has to stay in the window.

## Owner decisions (2026-10-31)

- Plain click on an Atlas link opens it as an Atlas tab in the current session, never a browser tab. The full address stays in the authored text so PDF and other exports keep a working link.
- Every link gets an icon in front: a globe for outside links, the target's asset-type icon (diagram, document, project, catalog part) for Atlas links.
- Hovering a link shows the brand `LinkPreviewCard` (storybook `core-linkpreviewcard`). The card gets two quiet buttons, Preview and Open. Open behaves exactly as a click. Preview opens a large modal.
- Outside-link card details (title, summary, picture) come from a server fetch of the page, guarded as in the last milestone.
- Preview of an outside page tries to embed it; when the site refuses framing, the modal says so and offers "Open in new browser tab".
- Applies to documents (reading and editing), diagram detail cards, story captions and project pages.
- One roadmap item, shipped together after the security review of the server fetch.
- Outside pictures and embedded outside pages load directly in the reader's browser: the hosted Content-Security-Policy (`server/managed/http.mjs`, today `img-src 'self' data: blob:` and no `frame-src`) is relaxed to allow `https:` images and frames. The server fetch supplies only text details and the framing check; it does not relay pictures or pages.
- The editor's Open button on an embedded drawing (`src/document-editor/block-editor-shell.tsx`) also opens an Atlas tab, replacing the 2026-10-19 walk-through choice of a separate browser tab; update its code comment.

## Calls made while writing this item (not owner decisions)

- Ctrl/Cmd/Shift/middle-click on an Atlas link keeps the browser's own behaviour (new browser tab or window).
- An Atlas link is one whose resolved URL has the current Atlas origin, or is an in-app hash route (`#d/...`, `#home`, ...). Other hosts are outside links, even other Atlas deployments.
- An Atlas link whose target is missing or unreadable shows one "unavailable" card and a generic Atlas icon, the same for both cases, matching the server's not-found policy so neither existence nor type leaks. Clicking still navigates and the target shows its normal state. The asset-type icon and card details come from a lookup the reader is allowed to make (batched per page, cached).
- Framing refusal is predicted from the server fetch's `X-Frame-Options` and CSP `frame-ancestors` headers, with a load timeout as a second signal; the refusal message always carries "Open in new browser tab". Embedded outside pages use a sandboxed iframe without top navigation.
- The Atlas card is composed in Atlas in the brand card's visual language (type icon instead of the globe, type, folder, summary); outside links use `LinkPreviewCard` itself. Before landing, a design reviewer checks screenshots of the card, icons and modal in light and dark.
- The security review is done by an in-session security reviewer and recorded in `docs/findings/`; no outside sign-off is assumed. If the owner or the organization IT must approve outbound fetching from production, that step moves to DG-123 (pilot acceptance).
- The Atlas-asset Preview modal shows the target read-only, as the reading view does, with Open in the modal too.
- The card also opens on keyboard focus, and Preview/Open are reachable by Tab; Escape closes card and modal.
- In the document editor, clicking link text still places the cursor; the card and the existing link popover's open button follow the new rule.
- The self-contained published HTML view runs outside an Atlas session and keeps ordinary links.
- `LinkPreviewCard` has no action slot; the Preview/Open buttons are composed around it in Atlas and the gap is reported to brand-ui as a follow-up, not patched here. The brand editor's `renderLinkPreview` hook (`LinkPreviewContext`) is the intended wiring point for markdown links.

## Acceptance criteria

1. In each named surface, a plain click on a full-address Atlas link and on a hash-route Atlas link opens or focuses the Atlas tab; the browser tab count does not change (browser proof).
2. An outside link opens a new browser tab with `rel="noopener noreferrer"`; Ctrl/Cmd-click on an Atlas link opens a browser tab.
3. Authored Markdown is unchanged by the feature (full addresses survive save, export and print).
4. Icons: globe on outside links, matching asset-type icon on Atlas links, in light and dark, with accessible names unchanged.
5. Hover and focus show the card; Atlas cards show title, type, folder and summary; a missing and an unreadable target show the identical "unavailable" card; outside cards show fetched title, summary and picture, a skeleton while loading, and site name plus address when the fetch fails.
6. Open equals a click; Preview opens a large modal: Atlas asset read-only, outside page embedded or the refusal message with "Open in new browser tab".
7. Server fetch: rejects non-http(s) schemes and private, loopback, link-local and metadata addresses before and after every redirect; timeout, response size cap, cache and per-user rate limit each covered by a test; unauthenticated calls refused; the fetched HTML is parsed as data and never rendered.
8. The relaxed Content-Security-Policy allows only `https:` for images and frames; every other directive is unchanged (test on the header).
9. Security review of the fetch and the policy change recorded in findings before the item is retired.
10. Design review of card, icons and modal screenshots (light and dark) passed before landing.

## Out of scope

- Changing the brand-ui packages (follow-up for that repository).
- Link behaviour in the retiring local file mode beyond what the shared components give it.

## Linked research

No linked research yet.
