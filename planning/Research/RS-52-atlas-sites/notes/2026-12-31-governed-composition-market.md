---
type: "Research Note"
title: "Atlas Sites: market comparison for pages built from approved parts"
description: "Compares Atlas Sites as planned with nineteen open-source and closed rivals on ten fixed criteria: page format, brand lock, own components, reuse of owned assets, editor for people, any assistant, review, publishing, self-hosting and maturity. Finds that every single criterion is taken by someone, that no rival read here combines them, and ranks the four threats. Facts carry their address and an evidence grade."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T17:39:55Z"
status: "review"
---

# Atlas Sites: market comparison for pages built from approved parts

Asked for by the owner on 31 December 2026, after the [review](2026-12-31-concept-review.md) found that the landscape notes of 29 December compared Atlas with tools that publish finished HTML. This note compares Sites with the products that share its actual concept: an AI assistant builds pages from approved parts under one design system.

**Method.** Makers' pages and repositories read on 31 December 2026, some as stored copies from November and December 2026. Nothing was installed or tried. "Not stated" means the page read did not say; it does not prove absence. The Atlas row describes the plan in [DG-648](/Roadmap/DG-648-atlas-sites/item.md); none of it is built.

**Grades.** **A** the maker's own page or repository, read directly. **B** the maker's own page, read as a search extract. **C** a third party. **N** carried over from the notes of 29 December, not read again. Licences are listed as facts, not as advice.

## 1. The ten criteria

Each one is a promise the Sites spec makes, so each one can be checked against a rival.

| # | Criterion | The question |
| --- | --- | --- |
| 1 | Page format | Is a page a tree of approved parts, or free HTML and code? |
| 2 | Brand lock | What stops off-brand output: a server that refuses it (hard), a schema, guidance the model may ignore (soft), or nothing? |
| 3 | Own components | Can a company use its own component library? |
| 4 | Reuse of owned assets | Can a page show a separately owned chart, diagram or document by reference? |
| 5 | Editor for people | Can a person edit the page by hand? |
| 6 | Any assistant | Can more than one vendor's assistant build and continue the same page? |
| 7 | Review | Are there proposals, roles, branches or approvals before a change is live? |
| 8 | Publishing | Can the result go on the web? |
| 9 | Self-hosting | Can it run on the owner's server, and under which licence? |
| 10 | Today | Does it ship, and how large is it? |

## 2. How pages are made and kept on brand

| Rival | 1 Page format | 2 Brand lock | 3 Own components | 4 Reuse of owned assets | 5 Editor for people |
| --- | --- | --- | --- | --- | --- |
| **Atlas Sites (planned)** | Tree of approved blocks | **Hard**: the server refuses, a drawn proof checks | No (owner, 2026-12-31) | **Yes**: by id, pinned, with "Used in" | Not specified |
| *Open source* | | | | | |
| Puck with Puck AI | Component tree kept as data | Schema in assembly mode; design mode lets the agent invent component types | Yes | No (an editor library) | Yes, drag and drop |
| json-render | JSON against a catalog | Schema | Yes | No (a library) | None |
| A2UI 1.0 | JSON messages against catalogs | Schema | Yes | No (a protocol) | None |
| open-artifacts | Typed files; the Page type is free HTML | None stated; the design system installs into four types, Page not among them | No catalog | Not stated | Yes, per type |
| Open Design | HTML artifacts | Soft: a DESIGN.md the agent reads | No catalog | Not found | Desktop app; editing not checked |
| Self-hosted HTML hosts (group) | Finished HTML | None | No catalog | No | Comments only |
| Plasmic | Visual tree of components | Roles only; an agent can do what a person can | Yes | Not checked | Yes |
| WordPress | Blocks | None stated for agents | Yes | Not checked | Yes |
| *Closed* | | | | | |
| Claude Design | Design canvas, exported as HTML | Self-check against the design system; a team can be held to one system | Yes, read from a repository or codebase | Not stated | Yes, on the canvas |
| ChatGPT Sites | Generated site and app code | None stated | No catalog | Visitors' connected apps, not owned assets | By prompt |
| Webflow | Elements, components, styles | Soft: agent instructions; agents can also create components | Yes, Webflow's own | Collections; shared libraries cascade | Yes |
| Framer | Canvas and components | Not stated | Not stated for agents | Collections | Yes |
| Figma Sites | Frames and library components | Layout locked for content editors; not for the AI | Yes, Figma libraries | Library instances follow the main component | Yes |
| Canva | Designs; Canva Code writes HTML | Brand Kit and Brand Templates applied; no detail given | No, templates | Not checked | Yes |
| Builder.io | Indexed code components | Soft; a strict mode limits style edits to tokens | Yes, from a repository or package | Not checked | Yes |
| Notion | Blocks | By format only | No | Synced blocks, databases | Yes |
| SharePoint with Copilot | Pages and sections | Soft: keeps the site's colours, does not know brand rules | Not checked | Draws on site and personal documents | Yes |
| Storyblok | Component-based content | Not stated | Yes, in the customer's front end | Not checked | Yes |
| Cross-model hubs (group) | HTML or Markdown | None | No catalog | No | Comments only |

## 3. Platform

| Rival | 6 Any assistant | 7 Review | 8 Publishing | 9 Self-hosting | 10 Today |
| --- | --- | --- | --- | --- | --- |
| **Atlas Sites (planned)** | MCP; one client verified, sign-in for assistants not built | Proposals, impact report, four human-only actions | Snapshot on a separate origin; own domains in v1 | **Yes**, Apache-2.0 | **Not built** |
| *Open source* | | | | | |
| Puck with Puck AI | Server API; no MCP found | Left to the host app | No; the host app draws it | Editor MIT; the AI is a paid cloud | 13.7k stars (8 Nov) |
| json-render | Draws inside Claude, ChatGPT, Cursor, VS Code through MCP Apps | None | No | Apache-2.0 | 19.5k stars (10 Nov) |
| A2UI 1.0 | Agent kits in three languages; shown in Claude and Gemini | None | No | Open; Apache-2.0 per a third party | Stable since 11 Nov 2026; Atlassian, Bloomberg, ByteDance |
| open-artifacts | More than a dozen agent apps | Comments, suggested edits; plugins for sign-in and rules | Own site server (Node, Docker, Cloudflare) | Apache-2.0 | 2,271 stars (29 Dec) |
| Open Design | 21 agent command-line tools | Not found | Exports; Vercel web layer | Apache-2.0, local first | About 84,700 stars (third party) |
| Self-hosted HTML hosts (group) | MCP | Versions, comments, some approvals | Yes | Yes, mostly MIT or Apache-2.0 | Most under 500 stars |
| Plasmic | MCP | Roles | Host anywhere | Open source; licence not checked | Shipping |
| WordPress | MCP adapter; page edits need a plugin's abilities | User capabilities | Yes | Yes | Shipping |
| *Closed* | | | | | |
| Claude Design | Claude only | View, comment, edit; the owner sets the default system; no version history yet | Sharing with people; no own domain found | No | Shipping on every plan |
| ChatGPT Sites | ChatGPT and Codex only | Admin controls; public publishing off by default in Enterprise | Yes, own domain | No | Shipping on paid plans |
| Webflow | Claude, ChatGPT, Cursor over MCP | Branches, roles, activity logs | Yes | No; export leaves out collections | Shipping; MCP 2.0 since July 2026 |
| Framer | Any remote-MCP client with sign-in | Branch, compare, publish on request | Yes | No; no HTML export | Shipping |
| Figma Sites | Not checked | Not checked | Yes | No | Shipping |
| Canva | Any MCP client | "Brand governance", no detail | Yes, own domain | No | Shipping; 6 million sites from Canva Code (third party) |
| Builder.io | Own agent; other AI tools on the code side | Approval flows in its publishing product | Through the customer's site | No | Shipping |
| Notion | Claude, ChatGPT, Gemini over MCP | Permissions, page verification | Notion Sites; own domain as an add-on | No; export | Shipping |
| SharePoint with Copilot | Copilot only | Drafts, Microsoft 365 permissions | Intranet | No | General availability from 30 Sep 2026 |
| Storyblok | Any MCP client | Confirmation before deletes; admins can block MCP | Through the customer's front end | No | Shipping |
| Cross-model hubs (group) | Yes | Comments, versions | Yes | No | Small |

## 4. Reading the matrix

**4.1 Every single criterion is taken.** No Sites promise is new on its own.

- Pages from approved parts only: Puck in assembly mode, json-render, A2UI.
- A design system that governs AI output: Claude Design, Webflow, Builder.io, Canva.
- Any assistant on the same work, self-hosted: open-artifacts, Open Design, the HTML hosts.
- Reuse by reference: Figma libraries, Webflow shared libraries, Notion synced blocks.
- Review before a change is live: Webflow branches, Framer branches.

**4.2 No rival read here combines them.** Counting the five criteria that make up the Sites claim (governed format, a lock the model cannot talk its way past, reuse of owned assets, any assistant, self-hosting):

| Rival | Has | Lacks |
| --- | --- | --- |
| Puck with Puck AI | Governed format, schema lock, self-hosted editor | Assets, any assistant over MCP, a product around it |
| json-render, A2UI | Governed format, schema lock, open | Stored pages, assets, publishing, review |
| open-artifacts, Open Design | Any assistant, self-hosting, many artifact types, a design system | Governed format, lock, references between artifacts |
| Claude Design | Design-system components, self-check, editor | Other assistants, self-hosting, web publishing, version history |
| Webflow | Design system, agents, review, publishing | Self-hosting, a lock (agents can create components), full export |
| **Atlas Sites (planned)** | All five on paper | A shipped product, an editor, own components |

**4.3 Where Atlas would stand alone.** Three things, and only together: the server refuses off-brand output instead of asking the model to behave; a page shows owned charts, diagrams and documents by reference, with pins and "Used in"; one reviewed brand change reaches every site, with an impact list and a human approval. The hard lock alone is not a moat: json-render and A2UI are open, and any HTML host could adopt one of them.

**4.4 Where Atlas trails every rival.**

1. **It does not exist yet.** All nineteen ship today.
2. **No editor for people.** Thirteen of nineteen have one. The six without are the two toolkits, the two groups of hosts (comments only), ChatGPT Sites (by prompt) and Open Design (not checked).
3. **Own components.** Eight rivals take a company's own code components (Puck, json-render, A2UI, Plasmic, WordPress, Claude Design, Builder.io, Storyblok); Webflow and Figma take them in their own format. Sites takes none, by owner decision.
4. **Size.** About 12 blocks at launch from a library with one maintainer, against open projects with up to about 84,700 stars and vendors with whole template libraries.
5. **Publishing.** A snapshot without own domains at launch, against own domains at ChatGPT Sites, Webflow, Framer and Canva.

**4.5 Threats, ranked.**

1. **The open artifact workspaces add a lock.** open-artifacts and Open Design already have the audience Atlas wants (self-hosting, any assistant), a design-system type, and far more attention, measured in stars. Either could adopt json-render or A2UI for its page type, which would close the gap from the other side.
2. **Assistant vendors make "on brand" good enough.** Claude Design already builds from a company's components and can hold a team to one system. A company that lives in one assistant has little reason to self-host.
3. **Webflow becomes the default for marketing sites built by agents.** It has the design system, review, roles, logs and publishing today, at no extra cost on every site plan.
4. **Governed composition becomes a commodity.** Three open toolkits provide it. The lock stops being a selling point and becomes an expectation.

**4.6 What this means for the claim.** "Same components, same result" describes what the toolkits already do. The part no one else shows is the asset graph under review: owned charts, diagrams, documents and tables that a site shows by reference, and a brand change that reaches every site after one approval. Lead with that; treat the lock as the proof behind it.

## 5. Proposed follow-ups (not decided)

1. Rewrite "Why it matters" in DG-648 and §2 and §4 of the product spec against this comparison. The sentence "no surveyed tool describes sites built from separately owned, linked assets" still stands; "any AI, same components" does not set Atlas apart.
2. Compare the library's A2UI schema with A2UI 1.0 before the page contract is written. If they differ, decide whether to follow the standard, because its renderers reach Claude and Gemini through MCP Apps.
3. Hands-on trial of four rivals with one brief: Claude Design, Webflow over MCP, Puck AI, open-artifacts.
4. Add an editor concept for people to the spec, with the mockup the owner requires.
5. Watch open-artifacts and Open Design each month for a governed page type.

## 6. Facts and sources

| Rival | Fact | Grade | Source |
| --- | --- | --- | --- |
| Puck | MIT; 13.7k stars; a React component embedded in the host app, which stores the data and draws the page; no MCP mentioned | A, stored 8 Nov 2026 | <https://github.com/puckeditor/puck> |
| Puck AI | Part of Puck Cloud; assembly mode generates pages from existing components, design mode lets the agent create new component types; server API `ai.generate()`; no MCP mentioned | A, stored 31 Dec 2026 | <https://puckeditor.com/docs/ai/overview> |
| Puck AI | Assembles only from registered components instead of writing code | B | <https://puckeditor.com/blog/ai-slop-vs-constrained-ui> |
| Puck AI | Paid plans at 25 and 150 US dollars a month | C | <https://www.everydev.ai/tools/puck> |
| json-render | Apache-2.0; 19.5k stars; the AI may use only catalog components and its JSON must match the schema; renderers for React, Vue, Svelte, Solid and others; a package for MCP Apps in Claude, ChatGPT, Cursor and VS Code; no hosting | A, stored 10 Nov 2026 | <https://github.com/vercel-labs/json-render> |
| A2UI | 1.0 released 11 November 2026 as the first stable version; agents place and configure only registered components; renderers for React, Angular, Lit, Flutter and SwiftUI; web and Flutter renderers work inside MCP Apps, shown in Claude and Gemini; used by Atlassian, Alation, Bloomberg, ByteDance; framed around agent responses, not stored websites | A | <https://developers.googleblog.com/en/a2ui-1-0-generative-ui> |
| A2UI | Reworked wire format in 1.0; Apache-2.0 | C | <https://infoq.com/news/2026/12/google-a2ui-1/> |
| open-artifacts | Apache-2.0; nine types as plain folders; Page is free HTML the agent writes whole; the Design System type installs into Design, Slides, Data and Motion; no mechanism stated that keeps output on brand; own site server on Node, Docker or Cloudflare; comments and suggested edits | A, stored 6 Dec 2026 | <https://github.com/openartifactsai/open-artifacts> |
| open-artifacts | 2,271 stars on 29 December 2026 | N | [open-source landscape](2026-12-29-oss.md) |
| Open Design | Apache-2.0, local first, bring your own key; artifacts are files in the repository | B | <https://open-design.ai/alternatives/claude-design/> |
| Open Design | Prototypes are single-page HTML that read the design system; 21 agent command-line tools; 150 DESIGN.md systems | B | <https://github.com/nexu-io/open-design> |
| Open Design | About 84,700 stars | C | <https://alternativeto.net/software/open-design/about/> |
| Self-hosted HTML hosts | Ten projects, finished HTML, MCP, versions and comments | N | [open-source landscape](2026-12-29-oss.md) |
| Plasmic | Open-source visual builder; a company registers its own React components; over MCP an agent can do almost anything a person can do in the studio | B | <https://github.com/plasmicapp/plasmic>, <https://docs.plasmic.app/learn/plasmic-mcp/> |
| Plasmic | A content creator mode for safer editing by people who are not developers | C | <https://aiidelist.com/ide/plasmic> |
| WordPress | Abilities API in 6.9 and an official MCP adapter; the three core abilities only give information, so page and block edits need a plugin's own abilities; nothing limits an agent to approved blocks | A, stored 31 Dec 2026 | <https://developer.wordpress.org/news/2026/02/from-abilities-to-ai-agents-introducing-the-wordpress-mcp-adapter/> |
| Claude Design | Builds with the customer's real design-system components and checks its output first; systems come from a repository, design files, uploads or a local codebase; exports HTML, PDF, PNG, ZIP; on every plan; no version history yet; editing by several people is basic | A | <https://support.claude.com/en/articles/14604416-getting-started-with-claude-design> |
| Claude Design | An admin can hold a team to one approved design system | B | <https://claude.com/design> |
| ChatGPT Sites | Websites and light apps; private by default; public publishing off by default in Enterprise; own domains; visitors use their own connected apps | B | <https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites> |
| Webflow | MCP 2.0: agents build with existing styles, elements and components, with props, slots and variants; agent instructions; branches, roles and activity logs; on all site plans at no extra cost | A, stored 29 Dec 2026 | <https://webflow.com/blog/the-agentic-web-is-here> |
| Webflow | Agents can also build new components with props and variants | B | <https://webflow.com/blog/mcp-2-features> |
| Webflow | Launched 21 July 2026 | B | <https://webflow.com/updates/introducing-mcp-2-0> |
| Webflow, Framer | Shared libraries cascade; Webflow export leaves out collections; Framer has no HTML export | N | [commercial landscape](2026-12-29-commercial.md), [reuse note](2026-12-29-atlas-reuse.md) |
| Framer | Remote MCP with sign-in; agents build, edit and publish; changes stay in the project or a branch until published; the agent publishes only when asked | A, stored 30 Dec 2026 | <https://www.framer.com/mcp/> |
| Figma Sites | Existing libraries, styles and components are reused; the content view keeps the layout locked; the site's code can be edited | A, stored copy | <https://www.figma.com/sites> |
| Figma Make | A user reports made-up output whatever design system is supplied | C | <https://forum.figma.com/share-your-feedback-26/config-2025-figma-make-is-here-let-s-hear-what-you-think-40302/index4.html> |
| Canva | MCP server for any MCP client; Brand Kits and templates built in; "brand governance" named without detail | A, stored 30 Dec 2026 | <https://www.canva.dev/solutions/mcp/> |
| Canva | Publishes a creation as a live website with an own domain | B | <https://canva.com/newsroom/news/canva-claude-design/> |
| Canva | 6 million sites published with Canva Code | C | <https://www.emarketer.com/content/canva-code-2-0-turns-branded-assets-vibe-coded-web-experiences> |
| Builder.io | Indexes components, icons and tokens from a repository or package; whether generation is limited to them is not stated; a strict mode limits style edits to tokens | A, stored 31 Dec 2026 | <https://www.builder.io/c/docs/builder-code-design-system-intelligence> |
| Builder.io | Publishing product with the brand system and approval flows | B | <https://builder.io/?utm_category=ai> |
| Notion | Blocks; Notion Sites; hosted MCP for Claude, ChatGPT and Gemini; export | N | [commercial landscape](2026-12-29-commercial.md) |
| SharePoint | Copilot creates pages from prompts; needs a Copilot licence; general availability from 30 September 2026 | B | <https://support.microsoft.com/en-us/sharepoint/sites-pages/create-pages-with-ai-in-sharepoint> |
| SharePoint | The page AI kept to the site's colours and did not know brand rules unless told. The page that said so has since been withdrawn | B | <https://support.microsoft.com/en-au/topic/plan-and-create-pages-with-ai-b8718077-d1ac-4df5-8fdb-000d0eb12c01> |
| Storyblok | Hosted MCP server over the management interface; any MCP client; deletes need confirmation; admins can block MCP; nothing stated on limiting pages to given components | A, stored 31 Dec 2026 | <https://www.storyblok.com/docs/libraries/mcp-server> |
| Cross-model hubs | Spacesheep, Display and others host HTML or Markdown that any assistant updates | N | [commercial landscape](2026-12-29-commercial.md) |
| DESIGN.md | Open format from Google's Stitch; improves consistency and does not guarantee it | C | <https://waggertron.github.io/tech-learning/topics/ai/design-md/> |

## 7. Limits

- Nothing was installed or tried. A rival may do more or less than its page says.
- Several pages were stored copies, up to eight weeks old. Star counts are from different days.
- "Not checked" cells are open: Plasmic's licence and reuse, Figma Sites over MCP, Canva's reuse, the editing surface of Open Design.
- Four cells rest on general knowledge and were not read for this note: custom blocks in WordPress, and the editors of Notion, Storyblok and SharePoint.
- Business-intelligence tools are left out. Dashboards are v1, and their comparison is separate work.
- The count in 4.4 uses the matrix as filled; an unchecked cell is not counted as a yes.

# Citations

- This topic: [review](2026-12-31-concept-review.md), [open-source landscape](2026-12-29-oss.md), [commercial landscape](2026-12-29-commercial.md), [reuse note](2026-12-29-atlas-reuse.md), [product spec](../outputs/2026-12-29-sites-prd.md).
- [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md).
- External sources are linked in section 6, each with its evidence grade.
