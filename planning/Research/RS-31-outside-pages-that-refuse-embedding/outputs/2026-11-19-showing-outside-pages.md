---
type: "Research Output"
title: "Showing outside pages that refuse to be embedded: cause, options and a recommended ladder"
description: "Measured on 47 real pages: 28 refuse framing by their own response headers, and the two documentation sites behind about 93 % of the workspace's outside links both refuse. No client-side setting can change that. Six ways to still show something are compared; the recommendation is a ladder (live frame, provider embed address, reading view of the fetched text, link card) plus a side window for live use, with a server-made page picture as a later, separate step and relaying pages through Atlas rejected. One defect found in the shipped framing rule."
tags: ["research", "output", "RS-31"]
timestamp: "2026-12-02T05:29:39Z"
status: "review"
---

# Showing outside pages that refuse to be embedded

Date: 2026-11-19. Repository at commit 753e514 (main). Nothing outside this topic folder was
changed; no gate was run.

## 1. Answer in short

- Atlas is not broken. The outside sites tell every browser "do not show me inside another
  site", and the browser obeys. Atlas already detects this and shows "open in a new tab".
- Nothing Atlas sets on its own pages can override it. The only ways to show such a page inside
  Atlas are to show **something else than the live page**: the site's own embed address where one
  exists, the page's text, or a picture of the page.
- Recommended: a **ladder**. Try the live frame; else the provider's embed address; else a
  **reading view** (the page's main text, fetched and cleaned by the server, drawn by Atlas);
  else today's card. Add an **open beside Atlas** window for cases that need the live page.
- A server-made **picture of the page** is the strongest fallback for pages with little text, but
  it needs a browser running in production. Recommended as a later, separate step.
- **Relaying the page through Atlas with the refusal removed is rejected** (section 4, option F).

## 2. Where Atlas shows outside pages today

| Surface | Code | Behaviour |
| --- | --- | --- |
| Link hover card | `src/links/link-cards.tsx` | Title, summary, picture from the server's guarded fetch. Never frames. |
| Link Preview modal | `src/links/link-preview-dialog.tsx` | Frames the page unless the server predicts refusal; else card plus "Open in new browser tab". |
| Story demo scene | `src/story-player/adapters/demo.tsx` | Same rule after a deliberate Start; falls back to its static capture. |

All three share one rule (`src/links/frame-policy.ts`) and one server check (`frameableFrom` in
`server/managed/link-info.mjs`). The hosted policy allows any `https:` frame
(`server/managed/http.mjs`), so Atlas's side is already as open as it can be. The other frames
in the app (`src/settings/announcements-tab.tsx`, `src/managed/template-preview.tsx`) show
Atlas's own content and are not affected.

## 3. Measurement

Probe: [2026-11-19-framing-probe.mjs](2026-11-19-framing-probe.mjs). One GET per address with
Atlas's link-info user agent, verdict by the shipped `frameableFrom`. 48 addresses, 47 answered.

**Result: 28 of 47 refuse framing (60 %).**

| Group | Answered | Refuse | Examples that refuse |
| --- | --- | --- | --- |
| Hosts linked from Atlas's workspace and catalog | 16 | 8 | AWS documentation, Microsoft Learn, aws.amazon.com, W3C, modelcontextprotocol.io, Apache Iceberg |
| Other documentation | 10 | 6 | Google Cloud docs, MDN, PostgreSQL, Docker docs, martinfowler.com, Stack Overflow |
| Code hosts | 3 | 3 | GitHub, GitLab, npm |
| Work tools | 10 | 7 | Miro, Notion, Atlassian, Azure portal, AWS console, diagrams.net, LinkedIn |
| Video | 4 | 1 | YouTube watch page |
| News and blogs | 4 | 3 | Medium, InfoQ, Hacker News |

Weighted by what the workspace actually links to, the picture is far worse than 60 %. Counting
`https://host` occurrences in `workspace/` and `catalog/`: 466 in total, of which
docs.aws.amazon.com is 240 and learn.microsoft.com is 186. Both refuse. Hosts measured as
refusing account for 432 of 466 occurrences (**about 93 %**), which matches the owner's report
that almost all of them refuse.

How they refuse (28 pages): `X-Frame-Options` only 13, `Content-Security-Policy`
`frame-ancestors` only 5, both 10. These are the sites' deliberate protection against
clickjacking (a hostile page drawing a real site invisibly under its own buttons).

What the refusing pages still give the server's fetch (28 pages): a title on 25, a summary on
16, a picture on 13, and **3,000 or more characters of readable text in the HTML on 18**. Four
answered 403 to Atlas's user agent (Stack Overflow, npm, LinkedIn, Medium): those give nothing.

Other observations:

- The **YouTube watch page refuses; the YouTube embed address for the same video allows
  framing**. A provider's embed address is a sanctioned way in.
- Pages that allow framing: RFC Editor, WHATWG, OpenID, Kubernetes docs, Wikipedia, react.dev,
  grpc.io, c4model.com. Standards bodies and smaller documentation sites, mostly.
- **Defect in the shipped rule.** `frameableFrom` answers "refused" for any `frame-ancestors`
  list that is not a wildcard. A site that names Atlas's own address in its list, which is how
  an organization would allow its internal tools to appear in Atlas, is predicted as refusing
  and never tried. Checked directly: `frame-ancestors https://atlas.example.org` gives `false`.
  The rule needs Atlas's public origin to compare against.
- RS-26 study 7 already noted the reverse gap: when the server check gives no answer for a page
  that refuses, the modal shows the browser's own refusal page.

## 4. Options compared

| | What the reader sees | Covers | Security and standing | Cost |
| --- | --- | --- | --- | --- |
| **A. Provider embed address** | The real, live content in a frame, for known providers (YouTube, Vimeo, Loom, Figma, Miro, Google Docs and Slides, and similar) | Only listed providers; none of the two big documentation sites | Sanctioned by the provider. Reader's browser contacts the provider, as today. | Small: a table of address rewrites in the shared frame rule. The table needs upkeep. |
| **B. Reading view** | The page's title, main text, headings, lists, code and tables, drawn by Atlas in its own type, with the source address and Open | Text pages that send their content in the HTML: 18 of the 28 refusing pages in the sample, including AWS documentation and Microsoft Learn article pages | The server already fetches these pages under strong guards. New: it would pass page text on to the reader, which the 2026-10-31 owner decision excluded ("does not relay pictures or pages"). Text must be reduced to an allow-list of plain elements; nothing from the page runs. Showing another site's text inside Atlas raises a copyright question (section 6). | Medium: main-content extraction and cleaning on the server, a contract change for `link-info` or a sibling route, a reading pane, the MCP row. No new runtime. |
| **C. Picture of the page** | A screenshot made by a browser on the server | Almost any public page, including ones that need scripts. Sign-in pages show the sign-in form. Cookie banners appear in the picture. | A browser that runs outside scripts inside Atlas's production network: the largest new attack surface of all options. Needs its own isolated worker, the same address guards on every request the page makes, and storage for pictures. | High: a browser in production (hundreds of MB of memory per instance, by outside reports), a worker, a cache, upkeep. |
| **D. Better card** | Today's fallback with more of what the page declares (larger picture, longer summary, site icon) | 25 of 28 have a title; 16 a summary; 13 a picture | No change. | Small. Small gain too: the reader still learns little. |
| **E. Open beside Atlas** | The live page in a separate browser window sized next to Atlas | Every page, including signed-in ones | No change: an ordinary navigation by the reader. | Small. Not "inside Atlas"; on a phone it is just a new tab. |
| **F. Relay the page through Atlas with the refusal removed** | The live page in a frame | Many public pages; breaks on sign-in, on scripts that check their address, on anything behind bot protection | Removes a protection the site chose for its users (OWASP names a proxy that strips the header as the way that protection is lost). Runs outside scripts under an address Atlas serves. Makes Atlas an open relay. Likely breaches many sites' terms. | High, and never finished: each site breaks differently. |

Also considered and set aside: a browser extension or desktop shell that ignores the refusal
(out of scope, and a per-reader install), and asking sites to allow Atlas (works only for the
organization's own tools; see the defect above).

## 5. Recommendation

One ladder, in the shared frame rule, so the Preview modal and the story demo scene stay alike:

1. **Live frame** when the site allows it (today), after fixing the allow-list defect so an
   organization's own tools can opt in.
2. **Provider embed address** (A) when the link matches a known provider.
3. **Reading view** (B) when the fetch found enough main text.
4. **Card** (today, with D's small improvements) otherwise.

Next to it, on every rung: **Open beside Atlas** (E) as the way to the live page, replacing the
plain new tab on wide screens.

**Picture of the page** (C) as a later item of its own, only if the reading view proves too thin
in use. It is the only option that helps pages with little text (consoles, dashboards, apps),
and the only one that needs new production infrastructure.

**Do not build F.**

Why this order: B alone turns the workspace's dominant case (AWS and Microsoft documentation)
from "refused" into readable content, with no new runtime, using a fetch Atlas already makes
safely. A is cheap and gives real live content for video and design tools. C is strongest in
coverage and weakest in cost and risk.

For the story demo scene, the reading view is rarely what a presenter wants: a demo is a live
app. There the realistic answers are rung 1 with the organization's own app allowing Atlas, the
author's static capture, and E.

Confidence: high that the cause is the sites' headers and that no client-side change helps
(measured, and consistent with RS-26 study 7). Medium that the reading view reads well on the
two main documentation sites: the text is present in the HTML, but no extraction was run.

## 6. Decisions that are the owner's

1. **May the server pass an outside page's cleaned text to the reader?** It reverses part of the
   2026-10-31 decision. Without it, B is not possible.
2. **Copyright posture for the reading view.** Showing a page's text to signed-in members of one
   organization, on request, with the source named and linked, resembles a browser's reader
   mode done on the server. Whether text may be cached, and for how long, and whether a length
   limit applies, needs a rule. This note is not legal advice.
3. **Is a browser in production acceptable later** (C)? Decides whether C is ever an item.
4. **Which providers** go in the first embed table (A).

## 7. Not verified

- No browser was run: verdicts come from response headers through the shipped rule. A page that
  allows framing by its headers can still break out with a script. Figma's community page
  answered 403 without headers and counts as "allows" only by default.
- Sites may answer differently to a real browser, from Azure's addresses, or to a signed-in
  reader. One run, one network, one day.
- No main-content extraction was run; "3,000 characters of text" is a rough stand-in for "has a
  readable body". Landing pages (for example the AWS RDS documentation index, 3,169 characters)
  may read poorly.
- Embed addresses other than YouTube's were not probed. The probe found no oEmbed discovery
  link on any page, including Vimeo, which served this user agent a near-empty page; provider
  coverage rests on the providers' published embed formats, not on this probe.
- Memory and cost figures for a production browser come from outside blog reports, not from a
  measurement here.
- Safari and Firefox, and a phone viewport, were not looked at.

# Citations

- Shipped code: `src/links/frame-policy.ts`, `src/links/link-preview-dialog.tsx`,
  `src/links/link-cards.tsx`, `src/story-player/adapters/demo.tsx`,
  `server/managed/link-info.mjs` (`frameableFrom`, fetch guards), `server/managed/http.mjs`
  (hosted Content-Security-Policy).
- Probe and its run of 2026-11-19: [2026-11-19-framing-probe.mjs](2026-11-19-framing-probe.mjs).
  Host counts: occurrences of `https://host` in `workspace/` and `catalog/` at commit 753e514.
- Prior work: [RS-26 study 7](../../RS-26-story-platform-investigations/notes/2026-11-06-study-7-media-and-demo-frames.md)
  (a refused frame still fires `load` in Chromium; the no-answer gap),
  [DG-283](../../../Roadmap/completed/DG-283-atlas-links-stay-in-atlas/item.md) (owner decisions
  of 2026-10-31 on outside pages), [DG-290](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md)
  (demo scene).
- Outside sources, read 2026-11-19: OWASP Clickjacking Defense Cheat Sheet (a proxy that strips
  `X-Frame-Options` removes the site's protection; `frame-ancestors` takes precedence where both
  are sent); Discord developer documentation, link previews (Open Graph first, then oEmbed JSON
  found through a link tag); Notion developer documentation, link previews (partner services
  only, with sign-in); Mozilla Readability README (main-content extraction in Node needs a DOM
  such as jsdom, with the page address passed in); DOMPurify README (server-side cleaning with
  jsdom); DEV Community and datawookie.dev reports on headless Chromium in containers (memory
  growth, shared-memory size, disposable workers, address guards for screenshot endpoints).
