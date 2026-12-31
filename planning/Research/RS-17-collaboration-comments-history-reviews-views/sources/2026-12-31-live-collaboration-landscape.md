---
type: "Source Reference"
title: "Live collaboration for people and agents: comparable products, open-source engines and transports, December 2026"
description: "Paraphrased facts behind the revised RS-17 live-drafts concept: how comparable products sync, which open-source engines and bindings exist with their licences, how others let agents edit beside people, what the transports and PostgreSQL allow, and how collaboration products show people, each with address and evidence grade."
tags: ["research", "source", "RS-17"]
timestamp: "2026-12-31T16:30:07Z"
status: "captured"
---

# Live collaboration landscape

Read on 2026-12-31. Grades: **A** the maker's own page or repository, read directly; **B** the maker's own page, read as a search extract; **C** a third party. Licences are listed as facts, not as advice; the owner handles licence questions.

## How comparable products sync

| Product | Facts | Grade | Source |
| --- | --- | --- | --- |
| Figma | A document is a tree of objects. A central server orders edits; when two people change the same property of the same object, the value that reaches the server last wins. No operational transform and no full CRDT for properties. A client ignores a server change that conflicts with its own unacknowledged change | B | L1, L2 |
| Hex | Chose the same model after weighing OT and CRDTs: last writer wins per object operation, the server keeps a counter per object | B | L3 |
| tldraw sync | Server-authoritative push, pull and rebase with one room per document, over WebSockets. Since SDK 4.0 (September 2025) production use needs a licence key; the source is public but not open source | B, C | L4, L5, L6 |
| Excalidraw | Each element carries a version and a random nonce; the higher version wins, a tie goes to the lower nonce. MIT. The npm package ships no collaboration; each host app builds its own | B | L7, L8 |
| Notion | Until 2025 every block was one record and the last write to a block won, so two people in one block could overwrite each other. A text CRDT per block was added for offline mode | B | L9 |
| Outline, Docmost | ProseMirror editor bound to Yjs with y-prosemirror, served by Hocuspocus over WebSockets; Docmost adds Redis between instances | C | L10, L11 |
| Jupyter collaboration | The file on disk stays the truth; a Yjs store sits beside it. A change made outside the editor ("out of band") overwrote the room in the first engine; the newer server engine names proper out-of-band handling without loss or duplication as a goal | B | L12, L13 |
| CollabMD | A Markdown folder stays the truth; Yjs carries the live session and outside file edits are synced back in | C | L14 |

## Engines, bindings and servers

| Piece | Facts | Grade | Source |
| --- | --- | --- | --- |
| Yjs | Updates are commutative, associative and idempotent: any order, any number of times. Two peers sync by exchanging a state vector and the missing difference. Updates can be merged without loading the document. MIT | A | L15 |
| Yjs, initial content | Content must be put into a Yjs document exactly once. Rebuilding the document from stored text on each start, or letting two clients insert the same starting text, duplicates content when an older replica reconnects. The author recommends keeping the Yjs document | B | L16, L17 |
| Lexical (FAQ) | Either the Yjs model or the application database can be the truth. When the database is the truth and the Yjs model may be forgotten, some clients will not be able to commit changes, which the FAQ calls acceptable in most projects | B | L18 |
| y-monaco | Binds a Yjs text to a Monaco model, keeps local selections stable under remote edits and draws other people's selections from the awareness protocol. MIT | A, B | L19 |
| Milkdown collab plugin | Milkdown's own collaboration plugin is built on y-prosemirror: the editor tree, not the Markdown text, is the shared document. MIT | B | L20 |
| prosemirror-collab | Central authority that orders versioned steps; a client whose steps are out of date pulls, rebases and resends | B | L21, L22 |
| Step recreation | Small packages compute the ProseMirror steps that turn one document into another when the original steps are not available (a fork under Apache-2.0); activity is low | B | L23 |
| Hocuspocus 4 | Yjs server over WebSockets: authentication hook, read-only connections, a direct server-side connection to change a document, Redis extension between instances, database extensions. MIT | B | L24, L25 |
| y-durable-streams | Yjs provider and server over plain HTTP (server-sent events or long polling) with server-side compaction and awareness. Protocol and reference servers under Apache-2.0 | B | L26, L27 |
| Loro, Automerge | Both MIT. Loro adds movable lists and trees and a newer text algorithm; Automerge keeps full history. Yjs has by far the widest editor support and use | C | L28 |
| Liveblocks | Client libraries Apache-2.0; the server was opened under AGPL-3.0 in February 2026 | B | L29 |

## Agents editing beside people

| Source | Facts | Grade | Source |
| --- | --- | --- | --- |
| Electric, April 2026 | The agent is a server-side Yjs peer with its own presence (name, role, status such as thinking or composing). The model never writes the document itself: it calls a small tool set (snapshot, text search that returns handles kept valid by relative positions, cursor, insert, streaming edit) and the server turns the calls into document operations. Transport is HTTP streams, no WebSocket | A | L30 |
| "Three assumptions", 2026 | An agent writes 25 to 100 times faster than a person. Named fixes: a token bucket between the model and the document, an undo scope of its own for the agent shown as a separate action, presence updates sent on an interval, a typed presence state for agents | C | L31 |
| agent-native | Yjs updates go up by HTTP POST (batched about every 80 ms) and down by server-sent events or polling. Each server write locks the document row. The agent has a reserved presence entry. Presence held in process memory is partial on serverless hosts | A | L32 |
| Tiptap | Server-side agent edits flow into the shared document; a separate paid extension (alpha) shows them as tracked changes a person accepts or rejects | B | L33, L34 |
| Liveblocks Sync | Server-side mutation call for agents and a presence call with a time to live; no review flow described | A | L35 |
| Doco | MCP server for a shared document space: stable block ids that survive moves, a version hash every write must match, an idempotency key, and agent writes that pass through the same Yjs document as human edits. Source-available licence | A | L36 |

## Transport and PostgreSQL

| Topic | Facts | Grade | Source |
| --- | --- | --- | --- |
| Neon pooling | The pooled address is PgBouncer in transaction mode; `LISTEN` needs a direct connection | A | L37 |
| `NOTIFY` cost | A transaction that notifies takes a lock shared by the whole server while it commits, which serializes commits under many concurrent writers; batching notifications avoids most of the cost | B | L38, L39 |
| Vercel | WebSockets on functions became generally available in October 2026; a connection ends when the function reaches its maximum duration, as a server-sent event stream does | B | L40, L41 |

## What collaboration products give the person (second pass)

Read on 2026-12-31 for the [market gap review](../outputs/2026-12-31-live-drafts-market-gaps.md), all as search extracts. Forum threads are user reports, not maker statements.

| Product | Facts | Grade | Source |
| --- | --- | --- | --- |
| Figma, limits | At most 200 other cursors are drawn in a file; editors' cursors come first, and a followed person's cursor is always drawn | B | L42 |
| Figma, follow | Clicking a face follows that person; "Spotlight me" asks everyone in the file to follow; the followed person is not told who follows | B | L43 |
| Figma, cursor chat | Short live messages typed beside one's cursor, for viewers and editors | B | L44 |
| Figma, being watched | Users report feeling observed, ask for a do-not-disturb and for hiding who views a file, and report that hiding cursors does not stay switched off | C | L45, L46 |
| Figma, versions | A checkpoint about every 30 minutes, grouped autosaves, named versions with a description | B | L47 |
| Figma, branches | A branch is merged back after a review that lists conflicts to resolve | B | L48 |
| Figma, offline | Autosave keeps changes made while cut off for minutes to hours and merges them onto the newest document | B | L49 |
| Figma agent | Works on the shared canvas; the last change is undone from the chat or with the undo key; it can read and act on comments; several agents can run in parallel threads; a colleague's agent can be followed | B, C | L50, L51, L52, L53 |
| Figma MCP | Outside agents write to the canvas through the remote MCP server | B | L54 |
| Miro, cursors | Showing collaborators' cursors is a personal setting per board; users report having to set it again | C | L55 |
| Miro, follow | Following a person; a follow request shows a countdown the follower can cancel; "bring everyone to me" | B | L56, L57 |
| Miro, workshops | Voting, a timer with music, recorded walk-throughs | B | L58 |
| Google Docs, limits | Up to 100 people can view, edit or comment in a file at once; above that only the owner and some editors can edit | B | L59 |
| Google Docs, screen reader | Announcements when people enter, leave or edit nearby, with an off switch; a collaborator list reachable by keyboard that jumps to a person's place; a "live edits" side list of others' changes; following one collaborator's edits | B | L60, L61 |
| Google Docs, who wrote | "Show editors" on a selected range lists its editors and their latest edit with times, with a link to the version history | B | L62 |
| Google Docs, view history | A person can switch their view history off for one file or for all | B | L63 |
| Gemini in Docs | Suggested edits are visible only to the asker until approved; it can summarise comment threads and propose edits that answer them | B, C | L64, L65 |
| Copilot in Word | Tracks its changes at word level, visible by default; shows a progress line for multi-step edits; in a shared document shows a preview before applying | B | L66, L67 |
| Notion agents | A custom agent has permissions of its own; every run is logged with a filter by agent; an agent can be disabled at any time; changes are undone through version history | B | L68, L69 |
| Notion, suggest | An agent can be asked to suggest edits a person accepts one by one. Over MCP a suggestion needs comment rights, accepting needs edit rights, and a suggestion whose text was edited first can only be rejected | B, C | L70, L71 |
| Notion, offline | Offline text edits merge on return; the help page warns that conflicts in non-text edits remain a risk | B | L72 |
| Confluence | Live docs save and show changes to everyone at once and can be turned into published pages; an agent mentioned on a page creates, edits and comments; edits stream into the page and can be undone; outside agents read and write through MCP | B, C | L73, L74, L75, L76 |
| Linear | An agent's work is a session with states (working, waiting for a person, failed, finished); an agent is always marked as an agent; assigning to an agent makes it a delegate while a person stays the owner | B | L77, L78 |
| Zed | A person can follow the agent through the files it reads and edits, review all its changes in one editable view, and be notified when it waits | B | L79 |
| W3C | A research note on collaboration tools lists real-time notice of other editors and of their changes among the features assistive technology users need to perceive | B | L80 |

## Message bus (third pass)

Read on 2026-12-31 as search extracts, after the owner decided that Redis is required.

| Topic | Facts | Grade | Source |
| --- | --- | --- | --- |
| Azure | Microsoft is retiring Azure Cache for Redis: new customers cannot create Basic, Standard or Premium caches since 2026-04-01, and those tiers end on 2028-09-30. Azure Managed Redis is the service Microsoft names for new work | B | L81 |
| Redis licence | Redis Open Source from version 8 is offered under RSALv2, SSPLv1 or AGPLv3, at the user's choice; versions up to 7.2 were BSD 3-Clause | B | L82 |
| Valkey | A fork of Redis under the Linux Foundation, distributed under BSD 3-Clause | B | L83 |

## How products show people (fourth pass)

Read on 2026-12-31 for the [people coverage review](../outputs/2026-12-31-people-kit-coverage.md), all as search extracts.

| Product | Facts | Grade | Source |
| --- | --- | --- | --- |
| Microsoft Teams, presence | States the person sets (Available, Busy, Do not disturb, Be right back, Away, Appear offline) and states the app sets (In a call, In a meeting, Presenting, Focusing, Out of office). Away follows inactivity; In a meeting, Focusing and Out of office follow the Outlook calendar and automatic replies. A status set by hand ends by itself after a period. In privacy mode, presence is hidden from people outside the organisation | B | L84 |
| Fluent 2, avatar | An activity ring marks a person who is active in a shared activity now, such as speaking in a call or typing in a document. Many faces go into an avatar group. A cutout and a presence badge are never shown together | B | L85 |
| Atlassian design system, avatar | Two separate marks: presence (availability) and status (such as approval). Both are read out as part of the avatar's label. The package's guidance: use presence only for real-time status | B | L86 |
| Slack, profiles | A hover card on a name; a profile with contact information, the people one works with, and custom fields; a recorded pronunciation of the name; a huddle, call or direct message started from the card | B | L87 |
| Slack, status | A status text of up to 100 characters with an emoji; it can follow the calendar or another app; Do not disturb hours | B | L88 |
| Liveblocks, presence | Presence covers live cursors, avatar stacks, selections, typing indicators and AI agents. An agent appears in the same list as people, so the same parts show it; its presence expires after a set time | B | L89 |
| Liveblocks, components | Ready-made parts: an avatar stack, cursors, a comment pin with a face | B | L90 |
| Google Docs, anonymous | People who open a file by link without being invited by name appear as "anonymous animals"; people invited by name appear by name | B | L91 |
| Notion, page analytics | A page lists the people who viewed it and when each last viewed it, without anonymous viewers; on the Business and Enterprise plans also who created and who edited it | B | L92 |
| Notion, features | Groups for permissions and mentions; reactions on blocks and comments; "see who else is on a page" | B | L93 |
| Genesys Spark, avatar | Presence drawn as a coloured ring, a badge with an icon, or both; six presences (available, busy, away, on queue, offline, out of office) | B | L94 |
| Google Docs, hiding viewers | A university help page states that a Google file has no setting to hide people working in or viewing a file from one another | C | L95 |

# Citations

- L1: https://madebyevan.com/figma/how-figmas-multiplayer-technology-works/
- L2: https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
- L3: https://hex.tech/blog/a-pragmatic-approach-to-live-collaboration/
- L4: https://tldraw.dev/docs/sync
- L5: https://tldraw.dev/blog/20-things-i-wish-ai-chatbots-knew-about-tldraw
- L6: https://grida.co/docs/wg/research/crdt/tldraw
- L7: https://plus.excalidraw.com/blog/building-excalidraw-p2p-collaboration-feature
- L8: https://docs.excalidraw.com/docs/@excalidraw/excalidraw/faq
- L9: https://www.notion.com/blog/how-notion-handles-concurrent-editing-with-crdts
- L10: https://openapps.pro/apps/outline
- L11: https://openapps.pro/apps/docmost
- L12: https://www.github.com/jupyterlab/jupyter-collaboration/issues/243
- L13: https://simple-repository.app.cern.ch/project/jupyter-server-documents
- L14: https://github.com/andes90/collabmd/wiki
- L15: https://docs.yjs.dev/api/document-updates
- L16: https://discuss.yjs.dev/t/how-to-fetch-init-data-in-server-side/158
- L17: https://discuss.yjs.dev/t/whats-the-correct-way-to-set-default-content-for-y-prosemirror/1129
- L18: https://lexical.dev/docs/collaboration/faq
- L19: https://github.com/yjs/y-monaco
- L20: https://npmjs.com/package/@milkdown/plugin-collab
- L21: https://marijnhaverbeke.nl/blog/collaborative-editing.html
- L22: https://discuss.prosemirror.net/t/collab-editing/6061
- L23: https://unpkg.com/@fellow/prosemirror-recreate-transform@1.2.3/README.md
- L24: https://tiptap.dev/docs/hocuspocus/server/hooks.md
- L25: https://tiptap.dev/docs/hocuspocus/server/extensions/redis
- L26: https://electric.ax/docs/streams/integrations/yjs
- L27: https://electric.ax/docs/streams
- L28: https://www.pistack.xyz/posts/2026-12-08-crdt-engines-yjs-vs-automerge-vs-loro/
- L29: https://liveblocks.io/blog/open-sourcing-the-liveblocks-sync-engine-and-dev-server
- L30: https://electric.ax/blog/2026/04/08/ai-agents-as-crdt-peers-with-yjs
- L31: https://dev.to/norfolkd/when-an-ai-agent-joins-your-yjs-room-three-assumptions-break-50h8
- L32: https://agent-native.com/docs/real-time-collaboration
- L33: https://tiptap.dev/blog/release-notes/recap-q1-2026
- L34: https://tiptap.dev/docs/ai/ai-toolkit/agents/tracked-changes
- L35: https://liveblocks.io/blog/introducing-liveblocks-sync-the-sync-engine-for-the-agentic-web
- L36: https://mcpservers.org/servers/songofhawk/doco
- L37: https://neon.com/docs/manage/connection-pooling
- L38: https://recall.ai/blog/postgres-listen-notify-does-not-scale
- L39: https://dbos.dev/blog/postgres-listen-notify-scalability
- L40: https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections
- L41: https://ably.com/vercel/websockets-on-vercel
- L42: https://help.figma.com/hc/en-us/articles/1500006775761
- L43: https://help.figma.com/hc/en-us/articles/360040322673
- L44: https://help.figma.com/hc/sections/23537156813975
- L45: https://forum.figma.com/t/multiplayer-mode-and-emotional-triggers/4771/14
- L46: https://forum.figma.com/suggest-a-feature-11/disable-observe-mode-18772/index6.html
- L47: https://help.figma.com/hc/en-us/articles/360038006754
- L48: https://www.figma.com/best-practices/branching-in-figma/
- L49: https://www.figma.com/blog/behind-the-feature-autosave/
- L50: https://help.figma.com/hc/en-us/articles/37998629035799
- L51: https://www.figma.com/blog/9-figma-agent-updates/
- L52: https://www.figma.com/blog/3-ways-product-designers-use-the-figma-agent/
- L53: https://cxotoday.com/media-coverage/figma-introduces-an-agent-directly-on-its-multiplayer-canvas-optimized-for-design-workflows-and-connected-to-the-right-context/
- L54: https://developers.figma.com/docs/figma-mcp-server/write-to-canvas
- L55: https://community.miro.com/ask-the-community-45/show-cursors-by-default-in-miro-app-mac-os-18845
- L56: https://miro.com/whats-new
- L57: https://miro.com/guides/remote-work/meetings
- L58: https://miro.com/collaboration/
- L59: https://support.google.com/a/users/answer/9305685
- L60: https://support.google.com/docs/answer/6239410
- L61: https://workspaceupdates.googleblog.com/2019/08/real-time-collab-accessibility.html
- L62: https://workspaceupdates.googleblog.com/2021/05/view-more-context-on-google-docs-edits-with-show-editors.html
- L63: https://support.google.com/a/users/answer/13004165
- L64: https://9to5google.com/2026/03/10/google-docs-gemini-upgrade/
- L65: https://workspaceupdates.googleblog.com/2026/07/streamline-collaboration-in-google-docs-with-Gemini-powered-comment-workflows.html
- L66: https://techcommunity.microsoft.com/blog/microsoft365copilotblog/copilot-in-word-new-capabilities-for-document-workflows/4508974
- L67: https://techcommunity.microsoft.com/blog/microsoft365insiderblog/co-create-documents-with-copilot-in-word-for-ipad/4534191
- L68: https://www.notion.com/help/custom-agents-sharing-and-permissions
- L69: https://www.notion.com/product/agents
- L70: https://www.notion.com/releases/2026-08-28
- L71: https://matthiasfrank.de/en/notion-updates/notion-mcp-suggest-edits-for-a-person-to-review-instead-of-changing-the-page/
- L72: https://www.notion.com/help/use-pages-offline
- L73: https://support.atlassian.com/confluence-cloud/docs/create-and-collaborate-in-real-time-with-live-docs/
- L74: https://www.atlassian.com/blog/confluence/new-agents-in-confluence
- L75: https://support.atlassian.com/confluence-cloud/docs/use-atlassian-intelligence-to-help-write-or-edit-content/
- L76: https://www.theregister.com/2026/04/08/atlassian_brings_ai_and_agents/
- L77: https://linear.app/developers/agents
- L78: https://linear.app/blog/our-approach-to-building-the-agent-interaction-sdk
- L79: https://zed.dev/docs/ai/agent-panel
- L80: https://www.w3.org/WAI/APA/task-forces/research-questions/wiki/Collaboration_Tool_Accessibility
- L81: https://techcommunity.microsoft.com/blog/azure-managed-redis/azure-cache-for-redis-retirement-what-to-know-and-how-to-prepare/4458721
- L82: https://redis.io/legal/licenses/
- L83: https://redis.io/blog/what-is-valkey/
- L84: https://learn.microsoft.com/en-us/microsoftteams/presence-admins
- L85: https://fluent2.microsoft.design/components/android/avatar/usage
- L86: https://atlaskit.atlassian.com/packages/design-system/avatar/changelog
- L87: https://slack.com/blog/news/profile-updates-hybrid-work-teams
- L88: https://slack.com/blog/productivity/set-your-status-in-slack
- L89: https://liveblocks.io/docs/use-cases/presence
- L90: https://liveblocks.io/blog/new-react-components-for-adding-realtime-presence-and-contextual-commenting-to-your-app
- L91: https://support.google.com/docs/answer/2494888
- L92: https://www.notion.com/help/guides/get-insights-with-page-workspace-analytics
- L93: https://www.notion.com/product/all-features?view=group
- L94: https://spark.genesys.com/latest/components/data-display/avatar/avatar-structure/usage-xLUSybzs
- L95: https://teamdynamix.umich.edu/TDClient/30/Portal/KB/PrintArticle?ID=15684
