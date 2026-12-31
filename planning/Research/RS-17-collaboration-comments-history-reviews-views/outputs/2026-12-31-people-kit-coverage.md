---
type: "Research Output"
title: "People in the interface, Ink direction: second pass and coverage against collaboration platforms"
description: "The owner chose the Ink direction for how Atlas shows people. This output records the second pass of the prototype and checks it, need by need, against what Google Docs, Microsoft Teams and Fluent, Slack, Notion, Figma, Miro, the Atlassian design system and Liveblocks show about people: what was missing and is now drawn, what is left out on purpose, what each new part needs from the server, and the owner decisions it raised. A design proposal; nothing is built."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T17:02:57Z"
status: "review"
---

# People in the interface, Ink direction: second pass and coverage

Asked for by the owner on 2026-12-31: refine the Ink direction, compare it to the market, and say
whether it covers everything a collaboration platform needs. It follows the
[status note](../notes/2026-12-31-people-components-status.md) and the
[three directions](prototype/people-concepts.html). The second pass is the
[Ink prototype](prototype/people-ink.html). L numbers refer to the
[landscape source note](../sources/2026-12-31-live-collaboration-landscape.md); L84 to L95 were
read for this output. "Not sourced" marks a statement from general knowledge.

## Summary

- **Answer:** for showing people while they work together, the second pass covers what the
  compared products show, with the exceptions of sections 4 and 6. The first pass did not: it had
  fifteen gaps (section 2).
- **How it was checked:** against makers' help, product and design-system pages, read as search
  extracts on 2026-12-31. No product was driven by hand.
- **It is a drawing, not a contract.** Atlas holds an id, a name and an optional picture for a
  person. Most new parts need facts Atlas does not hold yet (section 5).
- **Ahead of the compared products:** an assistant is a face of its own kind, tied to its person,
  drawn in pen or pencil by what it may do; the card's first line and first action depend on where
  the face is shown; one component in six named sizes.
- **Left out on purpose:** anonymous viewers, cursor chat, calls from the card, pronouns, name
  audio, custom profile fields, an organisation chart (section 4).
- **Roadmap:** DG-663 to DG-672, in the [people plan](/Roadmap/plans/2026-12-31-people-parts-plan.md).
- **Decided by the owner on 2026-12-31 (P1 to P8, section 6):** a person sets Active or Out and
  nothing else; who has seen an asset is shown by name, with a personal off switch; eight inks and
  four hands; the profile panel, reactions, assigning a comment and messaging from the card are
  all in; a person who switched their views off is counted and never named; "Seen by" ships now
  with one installation switch; four fixed reactions; a team of up to 50 can be mentioned. All are
  drawn in the prototype.
- **Not tested:** touch, Safari and Firefox, a real screen reader.

## 1. What the second pass is

One idea: a person's colour is their ink, and their state is a pen ring around the face. The same
pen draws the outline of the name, the card, and the frame around the page while you follow
someone.

| Part | What it does |
| --- | --- |
| Face | Picture, initials, an assistant (square with a spark) or a team. Six named sizes: 16, 20, 24, 32, 48, 64 px |
| Ink and hand | Atlas has six inks. The prototype uses eight and adds a "hand": four ways the ring is drawn (round, open, heavy, double). Both come from the person's id |
| States, by themselves | here, editing, typing, idle, away, follows you, you follow, reconnecting, you |
| States, set or from the account | out until a date (the person's one switch: Active or Out), guest, invited, left, loading, team |
| Assistant | In its person's ink. Pen (solid) where it may edit, pencil (broken line, hollow spark, dashed cursor) where it may only suggest. Reading, writing, suggesting, waiting, paused |
| Name, then card | A hovered or focused face unrolls into a name with one line, then opens into a card. The face in the card is the face that was hovered |
| Place-aware card | First line and first action depend on the place: tab strip (Follow), comment (Reply), history (Compare their changes), access list (Change role), mention, assistant (Pause) |
| Card contents | A person: where they are, role in the asset, local time, a trace of their edits. An assistant: whose it is, what it may do, what it just did, each with its own undo. You: Active or Out, "Show my cursor", "Show my views". A person can be messaged from the card |
| Profile | A third level, opened from the card: what you share with the person, what they did lately, their assistants |
| Stack | Editors with rings, then a hairline, then readers smaller and without rings, then a count. A full room collapses to "+10" and "34 reading" |
| People list | What the stack unfolds into: editing, reading, assistants; Follow, hide, Pause; the view level and "Show my cursor" |
| Follow | The page takes the followed person's frame, with "Following Cyril · Esc to stop". Your own face shows how many follow you |
| In text and on a canvas | Cursor with a label that folds to a dot, selection, mention, pointer, a held object, an assistant's object being placed |
| Conversation | A comment given to one person ("For Kim"), reactions with the faces of who reacted, "Kim is replying", a picker that mentions people, teams and assistants |
| Seen by | "14 seen" in the asset's bar opens who has seen this version, when, who has not yet, and how many do not show their views |
| History | Notifications that group faces, the contributors of a version with their share, "who wrote this" in the margin |
| Everywhere else | Rows, bylines, table cells, the sidebar, the tree and cards, long and non-Latin names |
| Quiet | No motion, thin rings, labels on hover. The prototype starts in Quiet when the system asks for reduced motion |

Keyboard: a face is a button with a spoken name and state ("Kim Larsen, typing"). Focus shows the
name; Enter opens the card and moves focus into it; Tab past its last control, or Escape, returns
to the face. This path was run in Chrome.

## 2. What the first pass lacked

Each row was missing or wrong in the three-directions prototype and is drawn in the second pass.

| Gap | Why it matters | Seen in |
| --- | --- | --- |
| Readers looked like editors | "Who can change this under me" is the first question in a shared draft | Fluent draws a ring for a person active in a shared activity (L85); Figma draws editors' cursors first (L42) |
| No state a person sets | People need "do not disturb" and "back on Monday" | Teams has states the person sets and states the app or the calendar sets (L84); Slack has a status text of up to 100 characters (L88) |
| No idle, away or reconnecting | A face that looks present while the person left misleads | Teams sets Away after inactivity (L84) |
| Guests, invited people and people who left looked like members | Sharing lists and old comments need them | Google shows people who were not invited by name as anonymous (L91) |
| No team as a face | Access and mentions go to groups | Notion uses groups for permissions and mentions (L93) |
| No local time | People work across time zones | chat products show it; not sourced |
| Follow had no visible state | The follower must see they are following; the followed asked for more control | Figma and Miro follow (L43, L56); users report feeling watched (L45, L46) |
| No "is replying" | Two people answer the same comment at once | Liveblocks lists typing indicators as a presence feature (L89) |
| Mention only reached people | Groups and assistants are addressed too | Notion mentions groups (L93) |
| Notifications showed one face per row | Ten people commenting is one event | common pattern; not sourced |
| No contributors on a version | "Who wrote this" is asked in every review | Google "Show editors" (L62); Notion lists creators and editors (L92) |
| Six colours for sixteen editors | Two people in one room with one colour | Figma draws up to 200 cursors (L42) |
| Long, single and non-Latin names | Initials and labels break | not sourced |
| No loading or missing-picture state | A grey disc reads as "nobody" | not sourced |
| Keyboard stopped at the face | The card must be reachable without a mouse | Google gives a keyboard-reachable list of collaborators (L60, L61); W3C note (L80) |

## 3. Need by need

"Ink" is the second-pass prototype. "Atlas today" is from the status note.

### Identity

| Need | Compared products | Ink | Atlas today |
| --- | --- | --- | --- |
| One face in fixed sizes, picture or initials | every design system read (L85, L86, L94) | yes, six sizes | one component, eight hand-set sizes |
| Tell people apart without a picture | colour by person | ink and hand | six inks |
| Name on hover, card with actions | Slack hover card (L87) | yes, place-aware | card in 6 places, no actions |
| Full profile | Slack: contact, people, about (L87) | yes (P4) | none |
| Message a person from the card | Slack starts a message or call from the card (L87) | a link to the installation's chat product (P4) | no |
| Team or group as a face | Notion (L93) | yes | groups can be mentioned; no face |
| Guest, invited, left | Google anonymous (L91) | yes | not drawn |
| Assistant as its own kind | Liveblocks: an agent appears like a person in the same parts (L89); Notion and Figma agents (L68, L51) | yes, tied to its person, pen or pencil | none; identity planned in [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) |
| Anonymous viewers | Google (L91) | left out | editing needs a sign-in |
| Pronouns, name audio, custom fields | name audio and custom fields: Slack (L87) | left out | none |

### Presence

| Need | Compared products | Ink | Atlas today |
| --- | --- | --- | --- |
| Who is here | all | stack and list | tab strip, at most four faces |
| Editors apart from readers | Fluent activity ring (L85) | ring and hairline | one ring on the person editing |
| Typing shown on the face | Fluent (L85) | yes | no |
| Idle, away, reconnecting | Teams (L84) | yes | no |
| A status the person sets | Teams (L84), Slack (L88) | Active or Out (P1) | no |
| Status from the calendar or another product | Teams from Outlook (L84); Slack from apps (L88) | left out | no |
| Local time | not sourced | yes | not held |
| Presence in lists and navigation | Liveblocks, Notion (L89, L93) | tree and cards | no |
| Hide yourself | Teams privacy mode hides presence from people outside the organisation (L84); Google has no switch to hide viewers from each other (L95) | "Show my cursor" off; the face stays (D13) | no |

### Live marks

| Need | Compared products | Ink | Atlas today |
| --- | --- | --- | --- |
| Cursor with a name, selection | all | yes | no; planned in [DG-660](/Roadmap/DG-660-live-documents/item.md) |
| Pointer and held object on a canvas | Figma, Miro (L42, L55) | yes | no |
| Follow, and knowing who follows | Figma, Miro (L43, L56) | yes; the followed person sees a count and names, which Figma does not show (L43) | no |
| "Is replying" | Liveblocks (L89) | yes | no |
| Turn others down | Miro: a setting per board (L55) | All, Quiet, Off | no |
| Cursor chat, "bring everyone to me", calls | Figma, Miro, Slack (L44, L56, L87) | left out | no |

### Conversation and history

| Need | Compared products | Ink | Atlas today |
| --- | --- | --- | --- |
| Mention people, groups, assistants | people and groups: Notion (L93) | yes | people and groups |
| Reactions with who reacted | Notion (L93) | yes (P4) | no (no match for the word in `src/` or `server/managed/`) |
| Assign a comment to a person | Google Docs, Notion; not sourced | yes (P4) | no (no match for `assignee` in the migrations) |
| Grouped notifications | common | yes | inbox exists; grouping not checked |
| Contributors of a version, who wrote what | Google (L62), Notion (L92) | yes | history exists; no per-author share |
| Who has seen this, by name | Notion page analytics (L92); Google lets a person switch their view history off (L63) | yes, with a personal off switch (P2) | counts per channel and unique viewers, no names |

### Quality

| Need | Compared products | Ink | Atlas today |
| --- | --- | --- | --- |
| State never by colour alone | ring and badge with an icon (L94); Atlassian reads presence as part of the label (L86) | shape, badge and spoken name | faces hidden from assistive technology |
| Keyboard path to a person | Google (L60) | yes, run in Chrome | 6 places |
| Announce who enters and leaves | Google, with an off switch (L60, L61) | a polite live region in the prototype; needs an off switch | no |
| Reduced motion | platform setting | Quiet, from the system setting; not tested | not checked |
| A crowd | Figma 200 cursors, Google 100 people (L42, L59) | "+10" and "34 reading" | "+N" after four |
| Touch | all | a tap opens the card; not tested | not checked |

## 4. Left out on purpose

| Left out | Reason |
| --- | --- |
| Anonymous viewers | People edit signed in; published views are read-only and outside this design |
| Cursor chat, reactions on the canvas, "bring everyone to me" | Workshop features. Atlas is for authoring; the live-drafts concept leaves them out too |
| Calls and huddles | Atlas is not the place people talk. The card links to the installation's chat product instead (P4) |
| Do not disturb | Owner decision P1: a person sets Active or Out, nothing else. An assistant is still refused on the paragraph a person is typing in (D4) |
| Status from the calendar or the chat product | Needs access to another system per installation. Can be added behind the same face later |
| Pronouns, name audio, custom profile fields, organisation chart | Belongs to the directory. The card can link to it |

## 5. What each new part needs from the server

Nothing here is built. It is the list a contract ([DG-659](/Roadmap/DG-659-live-editing-contract/item.md))
or a people item has to settle. *(proposed)* marks my proposal.

| Shown | Needs | Held today |
| --- | --- | --- |
| Role and team on the card | Title and department from the directory | no. SCIM provisioning exists ([DG-400](/Roadmap/completed/DG-400-scim-provisioning/item.md)); whether it keeps these attributes was not checked |
| Local time | The browser's time zone, sent with presence *(proposed)* | no |
| here, editing, typing, idle, away, reconnecting | The presence channel of live editing, across replicas (D20) | "has it open" and "is editing" |
| Out | A stored status per person (P1). A return date shown to others *(proposed)* | no |
| Follow, followers | A presence field (D14) | no |
| Guest | A definition. *(proposed)*: a person outside the organisation's directory | invitations exist ([DG-398](/Roadmap/completed/DG-398-team-sign-in-invite/item.md)); no guest mark found in the card or the picker |
| Invited, left | Pending invitations; suspended or removed accounts | both exist as account states; not shown on a face |
| Team as a face | Groups with a member count and who is here | groups exist |
| Assistant tied to its person, pen or pencil | Agent identity ([DG-635](/Roadmap/DG-635-agent-identity-keys/item.md)) and the asset's assistant setting (D12) | no |
| What an assistant just did, with undo | Its recent writes as checkpoints (concept §6) | revisions carry kind `mcp` |
| "Is replying" | A short-lived presence mark per comment thread | no |
| Reactions | A new stored kind on a comment (P4) | no |
| A comment for one person | An assignee on a thread, and a row in that person's "What needs you" (P4) | the inbox has "What needs you"; no assignee |
| Seen by, with names | A record of who viewed which version and when; the person's off switch; a folder rule to switch it off (D21). *(proposed)*: people who switched it off are counted, never named, and the switch also hides past views | counts only |
| Message from the card | The installation names its chat product and how a person is addressed there. *(proposed)*: by the sign-in email | no |
| Contributors and "who wrote this" | Authorship per change. Open in the plan (§5): authorship without a keystroke log | revisions have an author |
| Profile: shared between you, lately (P4) | Two permission-checked reads: assets both may read; the person's activity cut to what the reader may read | the activity read exists for one's own and per asset |
| Eight inks, four hands (P3) | Two more colour tokens in every theme and pack; the hand from the same hash of the id | six inks |

## 6. Owner decisions

Answered by the owner on 2026-12-31.

| | Question | Decision | What follows |
| --- | --- | --- | --- |
| P1 | Which status may a person set | **Active or Out.** The owner's own answer; my recommendation was Focus and Out | No do-not-disturb. Editing, idle and away stay automatic. Out needs a stored status; the return date is my proposal |
| P2 | Who has seen an asset, by name | **Everyone, with opt-out.** My recommendation was counts only | Atlas records who viewed which version. Each person can switch it off for themselves; an administrator can switch it off per folder (D21). Reading tracked per person is a staff-council topic in several European countries, so the folder rule and the default belong in the contract |
| P3 | Inks and hands | **Eight inks, four hands**, as recommended | Adds to the decision of 2026-10-29 (one colour per person everywhere): two more colour tokens. The hand does not show on cursors and selections, where only the ink tells people apart |
| P4 | Extras in the people parts | **All four:** profile panel, reactions, assigning a comment, messaging from the card. My recommendation was the first two now | Four new capabilities. By the rule of DG-330 each reaches MCP in the same item: status, seen-by, reactions and assignment as verbs; messaging is a link and needs none |
| P5 | "Show my views" switched off | **Counted, never named**, earlier views too, as recommended | Nothing stored changes; the switch decides what is shown |
| P6 | When "Seen by" ships | **Now, with one switch** for the installation, as recommended | The rule per folder joins when the folder rules of live documents exist |
| P7 | Which reactions | **Four fixed icons:** Agree, Disagree, Thanks, Looking into it, as recommended | No emoji picker |
| P8 | Mentioning a team | **Yes, up to 50 members**, as recommended | A larger team is shown and refused with a reason; needs a way to list a team's members |

Still open, with my proposal, and put to the owner by [DG-663](/Roadmap/DG-663-people-parts-contract/item.md): the return date of Out; names only for views made
after names were switched on; who appears under "not yet"; the chat link template; where title and team come from; assistants are drawn in
pencil where the asset says "suggest only"; announcements of who enters and leaves get an off
switch per person; a guest mark waits until Atlas shares with people outside the organization.

## 7. Not checked

- No compared product was used by hand; every market fact is a search extract.
- The prototype ran in Chrome only: light, dark, Quiet, a narrow window, and the keyboard path. No
  Safari, no Firefox, no touch device, no screen reader.
- The pictures are drawn stand-ins and the colours are examples; every value has to come from the
  theme. Contrast of the eight inks against both themes was not measured.
- Whether the ring shapes stay readable at 16 and 20 px; the prototype hides badges below 20 px.
- What SCIM keeps of a person, how reviews work, and whether the inbox groups rows.

# Citations

- [Ink prototype, second pass](prototype/people-ink.html), [three directions](prototype/people-concepts.html), [live-editing prototype](prototype/live-collaboration-prototype.html).
- [Status of the people components](../notes/2026-12-31-people-components-status.md).
- [Landscape source note](../sources/2026-12-31-live-collaboration-landscape.md): L42 to L46, L51, L55, L56, L59 to L63, L68, L80, L84 to L95.
- [Live-drafts concept](2026-12-31-live-drafts-concept.md), [plan and owner decisions D1 to D21](2026-12-31-live-drafts-plan.md), [market gaps](2026-12-31-live-drafts-market-gaps.md).
- [People plan](/Roadmap/plans/2026-12-31-people-parts-plan.md), [people contract](/Roadmap/DG-663-people-parts-contract/item.md).
- [Live documents](/Roadmap/DG-660-live-documents/item.md), [contract](/Roadmap/DG-659-live-editing-contract/item.md), [agent identity on keys](/Roadmap/DG-635-agent-identity-keys/item.md), [SCIM provisioning](/Roadmap/completed/DG-400-scim-provisioning/item.md), [team sign-in and invitations](/Roadmap/completed/DG-398-team-sign-in-invite/item.md).
- [Shared avatar, replaced by the one face with DG-664](../../../../src/managed/person-face.tsx), [hover card](../../../../src/managed/person-card.tsx), [inks](../../../../src/comments/marks/ink.ts), [statistics routes](../../../../server/managed/routes/stats.mjs), [profile table](../../../../server/managed/migrations/013-subject-profiles.sql).
