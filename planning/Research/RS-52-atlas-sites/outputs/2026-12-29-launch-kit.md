---
type: "Research Output"
title: "Atlas Sites: launch kit"
description: "Launch material for Atlas Sites, all drafts: a 45-second demo storyboard, the tester recruitment page, a rewrite of the README top section, a phased launch plan, guidance for Show HN and the success metrics. Carries the owner decisions of 29 December 2026. Nothing in it is published."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# Atlas Sites: launch kit

> **Revised 29 Dec 2026 after review round 3.** Changes in this revision:
> - Storyboard replaced by the review's 45-second version: one idea, one approval rebrands three sites built by three AIs. The 30-second and 10-second cuts are re-derived from it. The **Update pins** shot moves to a follow-up clip.
> - Copy written against the launch release, which now includes publish snapshot and a basic full-archive export. Supporting copy says "same brand"; the headline keeps the lead claim with its footnote.
> - Tester recruitment rebuilt: outcome headline, 10-second GIF above the fold, three-field private form as default, GitHub route as a footnote, booked 30-minute guided session on a pre-seeded sandbox, credit in the release notes and first call on the next blocks.
> - Only assistants that pass an unedited run are cast. Launch conditions updated to the separate blocker items. Dates and owners added.

Date: 29 December 2026. Owner of this document: product owner, Atlas Sites. Status: drafts for Manuel Reimitz's review. Filed on 29 December 2026 as an output of research topic RS-52. Nothing here has been published, posted or sent; filing the drafts in the planning bundle makes them readable in the repository and is not a launch or an announcement.

Claim: **"Any AI. Same assets, same components, same result. All yours."**
Footnote wherever the claim appears: *"Same result" means the same components, data and brand, not identical pages.*
Promise: "A website made of your assets. Any assistant builds it, your server publishes it, and all of it stays yours."

Basis: `fable-review-3.md`, `launch-playbook.md`, `client-matrix.md`, `fable-synthesis-2.md`, `sites-prd.md`. **[J]** marks judgment carried from the playbook, including all targets and schedules.

**Launch release (product-owner decisions, 29 December 2026).** The launch MVP is the rebrand wedge. It ships: sites made of about 12 approved blocks (a block is one approved piece a page is built from) and embedded charts, diagrams, illustrations and document sections; one reviewed design change that reaches every following site; the static ZIP export and a basic full-archive export (site, assets, data and history), both treated as releases; and **publish snapshot**, where Atlas serves the checked static export at a stable URL on a separate content origin. Table bindings are v1. Page components are called "blocks"; a site released to the public internet is "on the web".

**Launch condition [J].** Launch only when: a published release contains Sites; a named elabs-components maintainer exists (met: Manuel maintains the library, owner decision of 29 December 2026); the assistants cast in the demo have each passed an unedited run; one chat app is verified through a remote connector; the theme lock has no known bypass; the three demo sites are on the web as published snapshots, viewable without sign-in; and the video is recorded from that release. The full list of separate blocker items is in `sites-prd.md` §12.

Messaging rules: never frame anything as files versus database; what matters is that the user owns the assets. Say "same brand" in supporting copy. Show only what the launch release does: launch embeds are pinned, and updating them takes **Update pins** on one site. Say "no author code". Say "works with any compatible MCP client" until several clients are verified.

**Owner decisions (Manuel, 29 December 2026).** These are decided by the owner. Where older wording in this kit differs, these win.

1. **Sign-in for assistants.** OAuth "Sign in to Atlas" is the general way every MCP client connects (P0). Personal API keys stay as the fallback. OAuth is not built yet (LB-1), so no text in this kit may show "Sign in to Atlas" as available before it ships.
2. **Maintainer.** Manuel maintains elabs-components.
3. **Design mockup.** A full design mockup is required before any public proposal. It comes before the public RFC (step 0.5) and before any text in this kit that proposes Atlas Sites in public.
4. **Term.** "Blocks" is the term for the pieces a page is built from. Every public text explains the word where it first uses it.

**Open:** the sign-in for outside testers (LB-5). Recommended: GitHub sign-in.

**Not in launch:** dashboards (v1, `sites-prd.md` §6.6). No launch text shows or promises them.

---

## 1. 45-second demo storyboard

**Idea.** One idea only: one approval rebrands three sites built by three AIs. Open on the change, not on a logo or an install. The four launch videos studied (tldraw, shadcn/ui, bolt.new, v0) lasted 17 to 48 seconds (`launch-playbook.md` §1).

**Line viewers can restate:** "Three AIs. Three websites. One rebrand."

**Setup.** A fictional company, "Northline", has one workspace holding a chart, a diagram, a logo, illustrations and the elabs block catalog. Three assistants build three different sites: a product launch site, a quarterly results site and a partner onboarding site. Below they are **Assistant A**, **Assistant B** and **Assistant C**. Proposed casting from the client matrix: Claude Code, Codex CLI and LM Studio, all writing into the same workspace, **but only assistants that pass an unedited run are cast**. If LM Studio's local model cannot finish an unedited run, for example because of context size, it is replaced by another assistant that does.

| Time | Picture | Caption |
|---|---|---|
| 0–4 s | Three sites side by side, different layouts, each tagged with its assistant. A cursor clicks **Approve**. A hard wipe turns all three from a light sans-serif brand to a dark serif brand with a new logo. | "Three AIs. Three websites. One rebrand." |
| 4–8 s | Rewind to one workspace holding a chart, a diagram and a logo. | "Start with assets you own." |
| 8–20 s | Three assistants get three different one-line prompts. Sites assemble, labelled "8x". The same chart lands in all three, outlined. | "Each AI composes from your components." |
| 20–27 s | One assistant writes a colour literal. The server reply is readable on screen: refused, with the approved token named. The retry passes. | "Off-brand never ships." |
| 27–38 s | A design owner opens the proposal. The impact report lists the affected sites and pages with zero contrast failures. A human clicks **Approve**. The wipe replays, one site at a time. | "One review. Every site follows." |
| 38–42 s | The address bar shows the viewer's own host, with a demo site on the web as a published snapshot. A ZIP of the full archive opens offline in the new brand. | "On your server. Yours to take." |
| 42–45 s | End card: claim with footnote, install command, repository. | The claim |

Production rules:

- One caption per shot, six words at most. No logo before second 42.
- The second brand must be unmistakable at phone size.
- Keep one unedited take per assistant for skeptics.
- Shot 27 to 38 shows only the decided design-change rule: the impact report lists all affected sites and pages; one human approval applies the change to every site that follows the design system; minor changes roll out automatically; major changes on sites on the web wait for per-site acceptance. If the demo change is major, the three demo sites must not be on the web at that moment, or must be shown accepting it.
- The **Update pins** shot is a follow-up clip. "Update pins across sites" is a v1 action.
- Record the released product. Burn in captions. Label sped-up generation. Export 16:9 plus a 4:5 or 9:16 crop.
- Shot 38–42 may show the published snapshot and the archive only if the launch release ships both, as planned.

### 30-second social cut (re-derived)

| Time | Picture | Caption |
|---|---|---|
| 0–4 s | Three sites side by side, tagged by assistant. **Approve**. Hard wipe to the dark serif brand with the new logo. | "Three AIs. Three websites. One rebrand." |
| 4–7 s | Rewind to the workspace: chart, diagram, logo. | "Start with assets you own." |
| 7–14 s | Three assistants, three one-line prompts, sites assemble labelled "8x"; the same chart outlined in all three. | "Each AI composes from your components." |
| 14–22 s | The proposal and impact report listing the affected sites and pages; a human clicks **Approve**; the wipe replays one site at a time. | "One review. Every site follows." |
| 22–26 s | Address bar on the viewer's own host; archive ZIP opens offline in the new brand. | "On your server. Yours to take." |
| 26–30 s | End card: claim with footnote, install command, repository. | The claim |

The refusal shot (20–27 s of the 45-second cut) is left out of the 30-second cut and kept as a separate post for design-system leads.

### 10-second looping GIF (README and landing page, re-derived)

| Time | Picture | Caption |
|---|---|---|
| 0–1 s | Three sites side by side, tagged by assistant, in the light sans-serif brand. Start on a fully readable frame. | "Three AIs. Three websites." |
| 1–3 s | The impact report lists the affected sites and pages. A human clicks **Approve**. | "One review. Every site follows." |
| 3–6 s | A hard wipe turns all three sites to the dark serif brand with the new logo. | None |
| 6–8 s | Hold on the result. | "Atlas Sites. Open source." |
| 8–10 s | Wipe back to the original brand so the loop is seamless. | Same as first frame |

Also provide the GIF as a readable MP4 and a static poster image, with text large enough to read on a phone.

**Follow-up clips for the week after:** **Update pins**: the shared chart is updated, **Used in** shows the three sites, and the owner updates the pins (one site at a time at launch; across sites in v1); Assistant B continues a site Assistant A started; an agency switches between two client brands; a viewer-submitted brand applied to the same three sites; the refusal shot. The table-update clip waits for table bindings in v1.

---

## 2. Tester recruitment page

**Goal.** 8 to 12 guided testers before launch: about 4 design-system leads, 3 business or analytics teams paired with an IT lead, 2 to 3 consultants or agencies, and 2 self-hosters [J]. The code stays open; the tester group is for guided support, not a waitlist.

**Depends on:** the non-Entra sign-in for outside testers (LB-5, open; recommended: GitHub sign-in), and scoped keys before any outside tester (LB-6).

### Page copy

> **See your design system enforced on AI output, in 30 minutes**
>
> [10-second GIF: three sites built by three AIs change together after one approval]
>
> Bring your brand. Leave with a site in it. Atlas Sites lets AI assistants build websites only from assets you own and blocks, the page pieces your design system approves. We're looking for 8 to 12 people to try it with us before the public launch.
>
> **Any AI. Same assets, same components, same result. All yours.**\*
> \*"Same result" means the same components, data and brand, not identical pages.
>
> **How it works**
> Book a 30-minute guided session. We open a ready-made sandbox with sample assets and your brand, if you send it beforehand. You give your assistant one task: build a site from the sandbox. We watch, help only if you ask, and you leave with the site.
>
> **What you get**
> Credit in the release notes, and first call on the next blocks Atlas adds.
>
> **[Book a 30-minute session]**  ·  [View the demo sites]
>
> Only want to run it yourself? You don't need an invite. [Install Atlas]

### Private form (default): three fields

| Field | Type | Required? | Date | Owner |
|---|---|---|---|---|
| Email | Short text | Yes | TBD | TBD |
| Role | Single choice: design-system lead, business/analyst, IT, consultant/agency, self-hoster, other | Yes | TBD | TBD |
| Which AI assistant do you use? | Single choice plus free text | Yes | TBD | TBD |

Everything else (organisation, what they would build, where they would run it, permission to quote) is asked in the follow-up or at booking.

**GitHub route (footnote only):** "Prefer GitHub? You can also [open a tester issue]. That issue is public. Don't include email addresses, client names or confidential details."

### Follow-up

| Step | What | Date | Owner |
|---|---|---|---|
| 1 | Triage within two working days. Prioritise design-system leads and business/IT pairs with an assistant they already use. | TBD | TBD |
| 2 | Offer booking slots for the 30-minute session. Draft reply: "Thanks for offering to test Atlas Sites. Pick a 30-minute slot here: <booking link>. If you want your own brand in the sandbox, reply with it beforehand, using non-confidential material only." | TBD | TBD |
| 3 | Before the session, create a pre-seeded sandbox workspace for the tester with sample assets, least-privilege access and a scoped key. Send access privately. Never paste tokens into a GitHub issue. | TBD | TBD |
| 4 | In the session: one required task, build a site from the sandbox with the tester's assistant. Optional: approve one design change and check the result. | TBD | TBD |
| 5 | After the session, ask the tester to build a second site on their own, so reuse is measured on the second site without starter prompts steering it. Check in after 7 days. | TBD | TBD |
| 6 | Ask permission separately for each quote, logo or screenshot. Credit testers in the release notes and give them first call on the next blocks. Tell testers what changed because of their feedback. | TBD | TBD |

---

## 3. README top section (rewrite)

Today the README's Docker Compose quick start begins at line 170, after a long gallery, and the repository description still begins "Diagrams, documents and stories" (`launch-playbook.md`). The rewrite puts the demo and the install command first. The install commands below are the current rc.5 commands from the welcome page; replace the version and commit with the Sites release when it exists. Every line describes the launch release, not rc.5.

````markdown
# Atlas

**Any AI. Same assets, same components, same result. All yours.**\*
\*"Same result" means the same components, data and brand, not identical pages.

Atlas is an open-source, self-hosted workspace where any AI assistant builds websites, documents, charts, diagrams, stories, whiteboards and illustrations from assets you own and approved blocks (the pieces a page is built from) of one design system. A website made of your assets: any assistant builds it, your server publishes it, and all of it stays yours.

![Three sites built by three AI assistants change together after one approved rebrand][demo]

[View the demo sites] · [Install](#quick-start) · [Documentation][docs] · [Test Atlas Sites]

## Quick start

Requires Docker Desktop (or Docker with Compose).

```sh
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/mreimitz/elabs-atlas/<release commit>/deploy/docker-desktop/compose.yaml
ATLAS_VERSION=<Sites release> docker compose up -d
```

Connect your assistant and sign in to Atlas: <the connect step for "Sign in to Atlas", per assistant; fill in when it ships>.

If your assistant cannot sign in that way, use a personal API key as the fallback. For Claude Code:

```sh
claude mcp add --transport http atlas http://localhost:6190/mcp --header "Authorization: Bearer <your-api-key>"
```

Create your API key under Settings → Personal → API keys. Then ask your assistant: "Build a product launch site from the starter workspace."

To reach Atlas from a cloud assistant, use the tested `/mcp`-only tunnel recipe in the docs. Never tunnel the whole Atlas install.

## Assistants

| Assistant | Status |
|---|---|
| Claude Code | Verified |
| Codex CLI | <verified / documented, untested> |
| Claude Desktop (through mcp-remote) | <verified / documented, untested> |
| LM Studio (local models) | <verified / documented, untested> |
| <chat app verified through a remote connector> | <verified / documented, untested> |
| Others | Works with any compatible MCP client; see the compatibility list |

## What you can build with

Diagrams, documents, charts, stories, whiteboards, illustrations, images and design systems. Sites are built from these assets and approved elabs blocks, and they hold no author code: no HTML, style sheet or script. Tables, linked tables and workbooks are on the roadmap; forms and polls are planned.

## Put a site on the web, or take it with you

Publish a snapshot to put a site on the web at a stable URL on your server. Export a site as a static ZIP, or download the full archive of the site, its assets, data and history.

## License and ownership

Atlas is Apache 2.0. The elabs component library is MIT. The full archive takes your sites and assets with you. <Telemetry: state what is collected, if anything.>

If Atlas is useful to you, a star helps others find it.

[demo]: docs/media/atlas-sites-demo.gif
[docs]: docs/
````

**Filing notes (29 December 2026).**

- The demo GIF, the demo sites and the tester page do not exist yet. The links to the demo sites and the tester page therefore have no target in the draft.
- The image and the documentation link are written as reference links (`[demo]` and `[docs]`, defined on the last lines of the draft), because the planning bundle checks every inline relative link, also inside a code block. The paths are unchanged.
- The draft sits in a code block fenced with four backticks, so that the shell commands inside it, which have fences of their own, stay part of the draft when this file is rendered. The text is unchanged.
- The connect step follows the owner decision of 29 December 2026: "Sign in to Atlas" first, a personal API key as the fallback. OAuth is not built yet (LB-1), so that step is a placeholder. Until it ships, the API key header is the only way to connect.

Also rewrite the GitHub repository description to match the first sentence. Fill every `<…>` from the release; do not list an assistant as verified until it has passed an unedited run. If design systems are not approvable in the launch release as the copy says, remove them from "What you can build with".

---

## 4. Phased launch plan

### Phase 0: foundations (before testers)

| Step | What | Date | Owner |
|---|---|---|---|
| 0.1 | Set the elabs-components release plan for the Sites work (precondition). The maintainer is decided: Manuel (owner decision, 29 December 2026) | Before Phase 0 | Manuel |
| 0.2 | Decide the outside tester sign-in (LB-5; open; recommended: GitHub sign-in). OAuth for MCP is decided (LB-1, owner decision of 29 December 2026): "Sign in to Atlas" is the general way every MCP client connects, and personal API keys stay as the fallback | TBD | Manuel |
| 0.3 | Close the separate blocker items in `sites-prd.md` §12: OAuth, verified clients and one chat app, loopback-only automatic sign-in and `/mcp`-only tunnel recipe, non-Entra sign-in, scoped keys, human-only actions, export as release, SVG and CSP, VS Code docs, private tester form, publish snapshot, theme lock, Sites release | TBD | TBD |
| 0.4 | Interview five design-system leads and five business/IT pairs, before build lock [J] | Before build lock | TBD |
| 0.5 | Make the full design mockup the owner requires before any public proposal (owner decision, 29 December 2026). Then decide whether to publish the Sites concept as a public RFC before launch (recommended) | Before launch | Manuel |

### Phase 1: guided testers (personal outreach)

| Step | What | Date | Owner |
|---|---|---|---|
| 1.1 | Personal outreach to design partners. Invite 8 to 12 testers across the segments above to booked 30-minute guided sessions on the pre-seeded sandbox. Watch each person build a site without help. Fix the first-run path. | TBD | TBD |
| 1.2 | Run the blind test: a design lead sees the three demo sites without assistant labels and tries to tell which assistant built which. | Before launch | TBD |

### Phase 2: prepare the launch (about 2 weeks before)

| Step | What | Date | Owner |
|---|---|---|---|
| 2.1 | Record the 45-second, 30-second and 10-second demos from the release candidate, with assistants that passed an unedited run. Test the muted 30-second cut with 5 people. | TBD | TBD |
| 2.2 | Prepare the launch page as an Atlas Site, published snapshots of the three demo sites, and a downloadable starter workspace with the three prompts. | TBD | TBD |
| 2.3 | Ship the release to self-hosters a few days early. Update the README and repository description. | TBD | TBD |
| 2.4 | Publish two 10-second teasers on X and LinkedIn. | TBD | TBD |
| 2.5 | Send testers the kit as information only; never ask them to upvote on HN. | TBD | TBD |

### Phase 3: launch, channels in order

Spread announcements over days, because one person has to answer them.

| Order | Channel | When [J] | What | Owner |
|---|---|---|---|---|
| 1 | Personal outreach | Launch day, morning | Notes to early testers and a few design-system practitioners: the release is out, share it if useful. No coordinated HN activity. | Manuel |
| 2 | GitHub | Launch day, morning | Release, updated README with the demo first, technical write-up on how Atlas turns assistant requests into approved block trees and refuses off-brand values. Every other channel sends people here. | Manuel |
| 3 | LinkedIn | Launch day, morning | 45-second video from Manuel's personal profile, native upload, subtitled. Reaches design-system leads, consultants and business teams. | Manuel |
| 4 | Show HN | Launch day, 15:00 Vienna time (09:00 US Eastern) | From Manuel's personal account, linking the GitHub repo or the demo sites. Manuel writes the comment himself (section 5). Answer questions through the evening. | Manuel |
| 5 | X | Launch day or +1 | 30-second cut, native upload. | Manuel |
| 6 | Design-system communities: Design Systems Slack, Into Design Systems, r/DesignSystems | +1 | A discussion about enforcing approved blocks, with the GIF and a disclosure that Manuel built Atlas. Lead with adoption, and show that a human design owner approves every brand change. Later: zeroheight and Figma Community. | Manuel |
| 7 | Reddit: r/selfhosted, r/mcp, r/LocalLLaMA | +2 | Adapted to each community, with Docker commands, license and offline details. **r/selfhosted rule:** projects younger than 3 months may post only in its New Project Megathread, and promoted apps must be production ready and have docs. The Atlas repo was created 14 November 2026, so it reaches three months around 14 February 2027. | Manuel |

Later: Product Hunt (+3), an agency example and an IT note (+4), a live 30-minute session (+5), and the MCP Registry.

Recheck each community's rules on the day of posting. Nothing is posted without Manuel's OK.

---

## 5. Show HN

**Manuel writes the Show HN title and comment himself.** HN's moderator asks submitters to write their own text without an LLM, even for editing (`launch-playbook.md` §1.7). This section gives title options, talking points and facts only. It is not a comment to paste.

### Title options

HN asks for a neutral title that says what the project is, with no marketing language. These match the promise, which holds because publish snapshot is in launch scope.

- Show HN: Atlas Sites – self-hosted websites built by AI from your own assets
- Show HN: Atlas Sites – AI assistants build websites from your shared assets
- Show HN: Atlas Sites, open-source sites built by AI from shared assets

### Talking points

- Who you are and why you built it: your own reason for restricting pages to approved blocks.
- What it is: an open-source, self-hosted workspace where people and AI assistants make diagrams, documents, charts and other assets together. Sites is a new part.
- How it works: an assistant connects over MCP, reads the approved block catalog, and writes a short description of the page from those blocks and references to existing assets. The server refuses raw HTML, scripts and custom styling. Atlas draws the page, not the model.
- Why that matters: different assistants can work on the same site, and a design-system change is reviewed once and applied across the sites that follow it.
- How it differs from tools that publish AI-generated HTML: the site keeps references to the underlying assets, so you can see where an asset is used and update those places.
- Publishing: a published snapshot is served by your own server at a stable URL. The full archive takes the site, its assets, data and history with you.
- Limits, stated plainly: no custom frontend code or backend for a site; embeds are pinned in the first version; table bindings come later; early software.
- Licenses: Atlas is Apache 2.0; elabs-components is MIT.

### Facts to have ready

- Verified assistants at launch, with versions, each having passed an unedited run. Only Claude Code was verified on 29 December 2026.
- Demo links: three example sites on the web as published snapshots, viewable without an account, built by the verified assistants from the same assets.
- Quick start link and the source of the demo.
- Known limitations of the release.
- zeroheight 2026: 59% of design-system teams see UI that bypasses the design system.

### Likely questions and factual answers

- "How is this different from Open Artifacts?" Open Artifacts saves agent-made artifacts locally and shares them; Atlas Sites composes sites from separately owned assets and approved blocks, with review. Answer respectfully.
- "Which assistants work?" Give the dated compatibility list by status.
- "Can I use my own HTML or CSS?" No, by design. Missing abilities are added to the component library.
- "How do I sign in on my own server?" State the current sign-in options honestly.
- "Is it safe to expose my local install?" Automatic sign-in works only for loopback requests without forwarding headers; cloud assistants connect through the `/mcp`-only recipe.
- "License and business model?" Apache 2.0; state future plans plainly.

### Before posting

- Sites is released, and nothing requires an invite.
- Every bracket in your notes is resolved, and the listed assistants match the release.
- Check HN for earlier Atlas submissions.
- Don't ask friends or testers to upvote or comment. Anyone affiliated who comments should disclose it.

---

## 6. Success metrics

Proposed starting targets from the playbook [J], measured against a baseline taken the day before launch. Revise after the first cohort.

| When | Target | Date | Owner |
|---|---|---|---|
| Pre-launch | 12 guided testers, at least 8 of whom build a site reusing an existing asset within 7 days | TBD | TBD |
| Pre-launch | Reuse measured on testers' second sites | TBD | TBD |
| Pre-launch | Blind test recorded: can a design lead tell which assistant built which site? | TBD | TBD |
| Launch week | 100 new GitHub stars | TBD | TBD |
| Launch week | 40 self-hosted or hosted attempts known through feedback or voluntary reports | TBD | TBD |
| Launch week | 15 activated testers (built one site and reused an asset) | TBD | TBD |
| Launch week | 5 people who used a second assistant on the same site | TBD | TBD |
| Launch week | 2 public tester write-ups, with permission | TBD | TBD |

Measure built sites and returning testers ahead of stars: OpenAlternative reported 100,000 unique visitors and 90 stars in its first week. Use privacy-friendly aggregate counts and tagged links; keep product telemetry opt-in and disclose it.

Product metrics for the launch and v1 are in `sites-prd.md` §11.

# Citations

- Filed on 29 December 2026 from `launch-kit.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `client-matrix.md` in the text above is [Atlas MCP client compatibility matrix](../notes/2026-12-29-client-matrix.md).
- `launch-playbook.md` in the text above is [Atlas Sites: launch playbook](../notes/2026-12-29-launch-playbook.md).
- `fable-synthesis-2.md` in the text above is [Atlas Sites: final strategy](../notes/2026-12-29-fable-synthesis-2.md).
- `fable-review-3.md` in the text above is [Atlas Sites: review round 3](../notes/2026-12-29-fable-review-3.md).
- `sites-prd.md` in the text above is [Atlas Sites: product requirements](2026-12-29-sites-prd.md).
- Roadmap item: [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md).
- External sources are linked or named where they are used above.
