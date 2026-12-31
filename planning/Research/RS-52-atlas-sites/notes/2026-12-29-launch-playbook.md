---
type: "Research Note"
title: "Atlas Sites: launch playbook"
description: "Ten launch principles and five case studies, then a recommended launch plan, demo storyboards, tester recruitment, a Show HN draft and the pitfalls."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# Atlas Sites: launch playbook

Research date: 29 December 2026. Claim to carry: **"Any AI. Same assets, same components, same result. All yours."**

**How to read this document.** Facts have links. **[J]** marks my judgment, including all proposed cohort sizes, schedules and targets. Internal context is cited as the other notes of research topic RS-52 (see Citations). X and GitHub counts are cumulative values retrieved on 29 December 2026, not first-week counts. The research focuses on 2023–2026; a few earlier launches (Excalidraw 2020, Supabase 2020–2021, Cal.com 2021, Penpot 2022) are included because they are the primary accounts of the named projects.

**Limits.** Direct Reddit API searches returned 403; Reddit material comes from web search, readable threads and the r/selfhosted rules page. I sampled frames from four launch videos (tldraw, shadcn/ui, bolt.new, v0); descriptions below refer to those frames. HN Algolia stores points but not historical ranking, so I call a post #1 only when its author reported that. I found no controlled study showing that a README GIF or a star request causes a specific conversion lift.

## Starting point for Atlas

- Atlas is at an early baseline: the public [Atlas repository](https://github.com/mreimitz/elabs-atlas) had **0 stars**, and [elabs-components](https://github.com/mreimitz/elabs-components) had **1**. [Open Artifacts](https://github.com/openartifactsai/open-artifacts), whose current repository dates from 17 November 2026 and which grew out of baoyu-design, had **2,276**.
- Atlas Sites is proposed, not released. The strategy memo lists only Claude Code as verified, and tables are on `main` but not in rc.5. Sites are to be built only from approved components, embedded assets, tables and a frame ([fable-synthesis-2.md](2026-12-29-fable-synthesis-2.md), §§5, 10–12).
- Site embeds in the MVP start pinned; changing a chart shows a stale notice and **Update pins**. A design-system change goes through an impact report and human approval, then redraws following sites. The MVP has signed-in readers and static ZIP export ([same memo](2026-12-29-fable-synthesis-2.md), §§5.3, 5.5, 11).
- The [Atlas README](https://github.com/mreimitz/elabs-atlas) already has a Docker Compose quick start, but it begins at line 170 after a long gallery. Production deployments currently use **Microsoft Entra ID only**.

**[J]** Launch only when all of this is true: a published release contains Sites and tables; three assistants from different vendors are verified; the theme lock has no known bypass; a visitor can open the three demo sites without signing in (static exports are enough); and the video is recorded from that release.

## 1. Ten launch principles

### 1. Open on the transformation, and keep the video under a minute

Four launch videos lasted 17–48 seconds. tldraw's [17-second "let's go"](https://x.com/tldraw/status/1724892287304646868) (7.1 million impressions) starts on a hand-drawn wireframe; by second 3 the wireframe is selected. The next frames show the generated site, a close-up, and both versions side by side. [bolt.new's 43-second launch](https://x.com/boltdotnew/status/1841873251313844631) (1.02 million impressions) starts typing a prompt in its first three seconds, then flashes single-word captions such as "run", "edit" and "deploy!" over the working app. [shadcn/ui's 30-second launch](https://x.com/shadcn/status/1617916719242293248) opens with a 3-second title card before showing components, and [v0's 47-second video](https://x.com/v0/status/1712151235715883310) opens with its logo before a prompt produces a dashboard. LinkedIn advises showing the key content in the first 10 seconds, burning in subtitles, and establishing the point within 5 seconds for a ~30-second video. It reports that 7–15 second videos can see up to a 300% lift in completion ([LinkedIn](https://business.linkedin.com/advertise/ads/sponsored-content/video-ads/tips)).

**[J]** For Atlas, the opening shot should be the approved rebrand sweeping across three finished sites. Don't spend the first seconds on a logo or on installation.

### 2. Show one capability that viewers can restate in a sentence

tldraw's whole pitch was: sketch an interface, press a button, get a working website ([tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)). bolt.new opened with a question about limits of existing AI dev products: "What if AI dev products (Claude, v0, etc) let you install packages, run backends & edit code?" ([X](https://x.com/boltdotnew/status/1841873251313844631)).

**[J]** Atlas's equivalent: "Three AIs. Three websites. One rebrand." Let the demo prove reuse and brand control, which make the "Any AI" claim credible, because several cross-model artifact hosts already pitch working with any AI ([commercial.md](2026-12-29-commercial.md), main finding).

### 3. Let people try it before asking them to sign up

HN's [Show HN rules](https://news.ycombinator.com/showhn.html) say the project must be something people can try, ideally without signups or emails, and exclude landing pages. Tabby's launch post linked both its repository and a hosted live demo ([Tabby, 627 points](https://news.ycombinator.com/item?id=35470915)). tldraw shipped a browser version because previously only developers who could run the code locally could use it ([tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)).

**[J]** Build the Atlas launch page itself with Atlas Sites. Publish the three demo sites as static pages, plus an interactive theme switcher if one can be shipped. Everyone gets the self-hosted release; invitations gate only hosted help.

### 4. Tease in public with small clips, then release a starter others can copy

Three weeks before launch, shadcn posted a [9-second dropdown clip](https://x.com/shadcn/status/1610659802056884224) with a link to the repo, then [set a public ship date](https://x.com/shadcn/status/1613228260531523585). By launch he said the components could be copied and pasted into apps ([launch post](https://x.com/shadcn/status/1617916719242293248)). tldraw built on Sawyer Hood's public draw-a-ui demo, and within days released its own starter template ([tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)); the [starter announcement](https://x.com/tldraw/status/1725546595742093402) collected 476 bookmarks. **[J]** A downloadable Atlas demo workspace, with the three prompts, turns viewers into people who reproduce the demo.

### 5. Use a gated cohort only for support, and keep the code open

- **Private beta / waitlist:** useful for learning and limiting load. Cal.com started as a waitlist, then a small Slack community, then a prototype, and launched on Product Hunt while still alpha ([Product Hunt](https://www.producthunt.com/stories/how-this-open-source-calendly-alternative-rocketed-to-product-of-the-day)). v0 released access in waves: 5,000 invites on 11 October 2023 ([v0](https://x.com/v0/status/1712151235715883310)), and removed the waitlist in December, opening to 100K+ previously waitlisted people ([SD Times](https://sdtimes.com/ai/vercels-generative-ai-tool-for-creating-ui-components-is-now-generally-available/)). The cost is friction: a user in gptengineer's launch thread had to ask how to get access ([comment](https://news.ycombinator.com/item?id=41380814)), and HN commenters reject Show HN posts that lead to a waitlist ([example](https://news.ycombinator.com/item?id=46684954)).
- **Open repo:** lets anyone self-host, inspect and contribute. Excalidraw reached 26 contributors in two weeks ([Vjeux](https://blog.vjeux.com/2020/uncategorized/reflections-on-excalidraw.html)). The cost is that an open project can be discovered before the team intends to launch, as happened to Supabase during alpha ([Supabase](https://supabase.com/blog/alpha-launch-postmortem)).

**[J]** Use a hybrid: develop Sites in the public Atlas repo behind an experimental release, give 8–12 design partners hands-on onboarding, and open the release to everyone on launch day. Keep hosted invites as an optional convenience.

### 6. Put the demo, the install command and the usage terms at the top of the README

Observed patterns in current READMEs:

| Project | Pattern |
|---|---|
| [Open WebUI](https://github.com/open-webui/open-webui) | Short description, then a demo GIF near the top, then Docker, pip and uv install commands. |
| [Coolify](https://github.com/coollabsio/coolify) | Names the products it replaces, states that resources remain manageable if you stop using it, says nothing is behind a paywall, shows screenshots, and gives one install command. |
| [Open Artifacts](https://github.com/openartifactsai/open-artifacts) | One outcome sentence, a video, "No account, no upload, no specific model or vendor", and a per-agent install table. |
| [shadcn/ui](https://github.com/shadcn-ui/ui) | A very short README: one paragraph, a hero image, and links to documentation. |
| [Excalidraw](https://github.com/excalidraw/excalidraw) | Banner links straight to the live editor. |

Star requests are present but not universal. Penpot lists starring as a way to contribute ([Penpot](https://github.com/penpot/penpot)); Supabase shows an animation asking readers to watch the repo ([Supabase](https://github.com/supabase/supabase)); Coolify's author joked on X, "Help me pay the bills with GitHub stars!" ([2023](https://x.com/heyandras/status/1741399425053016510)) and later wrote, "Stars alone still cannot pay my rent" ([2024](https://x.com/heyandras/status/1805913956218999067)). **[J]** Use one modest star line after the quick start, and measure installs and built sites ahead of stars.

### 7. Write a plain Show HN title and answer comparisons before they are asked

HN's moderator asks for a neutral title that says what the project is, a personal backstory, technical detail, and no marketing language ([dang](https://news.ycombinator.com/item?id=22336638), [dang on titles](https://news.ycombinator.com/item?id=23263421)). Successful titles name an action or a familiar category: "Show HN: Tabby – A self-hosted GitHub Copilot" (627 points), "Show HN: Wealthfolio: Private, open-source investment tracker" (924), and "Show HN: 3 years and 1M users later, I just open-sourced my 'Internet OS'" (1,274) ([Tabby](https://news.ycombinator.com/item?id=35470915), [Wealthfolio](https://news.ycombinator.com/item?id=41465735), [Puter](https://news.ycombinator.com/item?id=39597030)).

What commenters punished or pressed on:
- **Undisclosed supporters.** In Appwrite Sites' launch, commenters objected to people commenting without disclosing their affiliation and called out an unusually positive thread ([1](https://news.ycombinator.com/item?id=44055311), [2](https://news.ycombinator.com/item?id=44055661)). Another asked, "I thought Coolify was the Open Source Vercel?" ([comment](https://news.ycombinator.com/item?id=44055781)).
- **Existing alternatives and compatibility.** Tabby commenters asked how it compared with FauxPilot ([thread](https://news.ycombinator.com/item?id=35470915)); Wealthfolio commenters asked exactly which banks were supported ([thread](https://news.ycombinator.com/item?id=41465735)).
- **Business model, maintenance and license.** Coolify commenters asked how it makes money and raised single-maintainer risk ([thread](https://news.ycombinator.com/item?id=43555996)). Open WebUI's license change drew critical discussion ([thread](https://news.ycombinator.com/item?id=43901575)).
- **Pricing changes and mobile problems.** Bolt commenters complained about a price change, non-mobile output and running out of tokens ([thread](https://news.ycombinator.com/item?id=41840323)).
- **AI-written landing copy and posts.** HN's moderator now asks submitters to write their own text without an LLM, because the community reacts badly to it ([dang, 2026 edit](https://news.ycombinator.com/item?id=22336638)).

### 8. Match each channel to the audience, and spread announcements over days

Supabase sent its UI launch to front-end and design channels and friendly designers, and its storage launch to HN and technical conferences ([Supabase](https://supabase.com/blog/supabase-how-we-launch)). OpenAlternative's author, with 900 Twitter followers, posted on X, then Product Hunt, then HN, alongside Reddit. A shared post from Steven Tey boosted it; the HN post reached #1. He reported 100,000 unique visitors, 450 Product Hunt upvotes, 250 newsletter subscribers and only 90 new stars in the launch summary ([OpenAlternative](https://piotrkulpinski.com/posts/openalternative-launch/)). The same post says 500 Product Hunt upvotes in the narrative, so treat those counts as approximate.

**[J]** The gap between visitors and stars is a reason to track several funnel steps. Don't put every channel on the same morning if one person has to answer all of them.

### 9. Build a community around stories from users, especially for designers

Excalidraw's author credited his own Twitter audience and advocates with large audiences, and said he couldn't have reached so many people so quickly without them ([Vjeux](https://blog.vjeux.com/2020/uncategorized/reflections-on-excalidraw.html)). Dub's founder attributed its growth without paid marketing to design, open source and sharing progress in public ([Mintlify interview](https://www.mintlify.com/blog/founder-mode-dub)). Ten days after shadcn/ui launched, its author announced a community-made open-source Figma kit ([X](https://x.com/shadcn/status/1621561784288137219)). Penpot runs Penpot Fest for designers and developers ([Penpot Fest](https://penpot.app/penpotfest)).

### 10. Prepare for the traffic, and keep launching afterward

Supabase's unexpected launch exhausted cloud limits within hours and its author published a frank postmortem ([Supabase](https://supabase.com/blog/alpha-launch-postmortem)). tldraw's rate limit broke the app at release ([tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)). Supabase later shipped to production a week before launch day and repeated announcements, noting that most people miss any single announcement ([Supabase](https://supabase.com/blog/supabase-how-we-launch)).

## 2. Five case studies

### Case 1: tldraw "make real" (November 2023)

**What they did.** A Figma engineer posted a video turning a tldraw drawing into HTML with GPT-4V. tldraw forked it the next morning, rendered the result on the canvas, added annotation-driven regeneration, and shipped a public web demo two days later. It then posted a series of short usage clips and released a starter template ([tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)).

**Results.** tldraw reported over 10,000 GitHub stars for the original community repository about two weeks after that demo, and thousands of user posts, TikToks and videos within 72 hours of its own release ([tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)). The 17-second [launch-day clip](https://x.com/tldraw/status/1724892287304646868) has 7.1 million impressions and 6,318 bookmarks; a [37-second clip](https://x.com/tldraw/status/1725083976392437894) the next day showing state charts, wireframes and annotations has 1.63 million impressions.

**[J] Lesson for Atlas:** credit community experiments, ship a no-install demo, and cut several short clips from one feature.

### Case 2: shadcn/ui and v0 (2023–2025)

**What they did.** shadcn posted small component videos and announced a release date before launching ([first clip](https://x.com/shadcn/status/1610659802056884224), [date](https://x.com/shadcn/status/1613228260531523585)). The launch post promised accessible, customizable components that users copy and paste, free and open source ([X](https://x.com/shadcn/status/1617916719242293248)). Follow-ups showed a full demo app and a community Figma kit ([demo](https://x.com/shadcn/status/1625195571844681732), [Figma kit](https://x.com/shadcn/status/1621561784288137219)). Vercel then built v0 to generate UI using shadcn/ui, starting with a waitlist ([SD Times](https://sdtimes.com/ai/vercels-generative-ai-tool-for-creating-ui-components-is-now-generally-available/), [v0](https://x.com/v0/status/1712151235715883310)). Later, shadcn promoted registries that let teams distribute their own components, pages and themes with one command ([X](https://x.com/shadcn/status/1895576952775589925)).

**Results.** The shadcn/ui launch post has 668,000 impressions, 3,514 likes and 1,515 bookmarks ([X](https://x.com/shadcn/status/1617916719242293248)); the repository now has about 131,900 stars ([GitHub](https://github.com/shadcn-ui/ui)). v0's October 2023 post reported over 25,000 interfaces already created and 5,000 invites sent that day ([v0](https://x.com/v0/status/1712151235715883310)); two months later the waitlist was removed after reaching 100K+ people ([SD Times](https://sdtimes.com/ai/vercels-generative-ai-tool-for-creating-ui-components-is-now-generally-available/)).

**[J] Lesson for Atlas:** users like owning and adapting the component code and bringing their own design system. Show Atlas applying a customer's own tokens to elabs components, and offer a Figma or Storybook counterpart. Credit shadcn/ui, which elabs-components builds on ([elabs-components.md](2026-12-29-elabs-components.md), §2).

### Case 3: Supabase (2020–2021)

**What they did.** Supabase worked with about 80 alpha users and planned a later launch. An early GitHub follower posted it to HN as "Supabase (YC S20) – An open source Firebase alternative". The team published a postmortem listing failures. Afterward it ran recurring Launch Weeks, announcing several features across a week and matching each feature to its audience ([postmortem](https://supabase.com/blog/alpha-launch-postmortem), [How we launch](https://supabase.com/blog/supabase-how-we-launch), [HN post, 1,120 points](https://news.ycombinator.com/item?id=23319901)).

**Results.** Top of HN and on the front page for more than 24 hours; 30,000 website visitors and over 1,400 signups in the following week ([postmortem](https://supabase.com/blog/alpha-launch-postmortem)). That is roughly 4.7 signups per 100 visitors (my calculation from the rounded figures).

**[J] Lesson for Atlas:** assume early testers may share a public project, post a static launch page that can take traffic, and follow launch day with a few smaller releases.

### Case 4: Penpot (2022 and 2024)

**What they did.** Penpot offered designers an open-source, self-hostable alternative at the moment Adobe announced its acquisition of Figma. Commenters framed the interest in terms of avoiding lock-in, while others said it was not yet a full Figma replacement ([HN thread, 1,145 points](https://news.ycombinator.com/item?id=32851262)). Penpot released 2.0 in April 2024 ([Penpot 2.0, 131 HN points](https://community.penpot.app/t/penpot-2-0-a-major-milestone-in-our-journey-is-now-yours-to-explore-and-enjoy/4906)) and continues to run Penpot Fest ([Penpot Fest](https://penpot.app/penpotfest)).

**Results.** Penpot's CEO said sign-ups had been growing around 40% per month before 15 September 2022 and ballooned to 5,600% after the Adobe news; on-premise deployments grew 400% ([TechCrunch](https://techcrunch.com/2022/09/27/penpot-inks-8m-as-signups-for-its-open-source-spin-on-figma-jump-5600-after-adobes-20b-acquisition-move/)). The repository now has about 63,900 stars ([GitHub](https://github.com/penpot/penpot)).

**[J] Lesson for Atlas:** have a ready launch kit for moments when AI vendors change pricing, sharing or artifact behavior, when lock-in becomes news. Don't overclaim parity with established builders; designers will test the details.

### Case 5: bolt.new (October 2024), with Dub and Open Artifacts as open-source comparisons

**What they did.** StackBlitz, an existing browser IDE company, launched bolt.new with a 43-second video and a post that named the gap in existing tools, listed three capabilities and ended with "Free!" ([X](https://x.com/boltdotnew/status/1841873251313844631)).

**Results.** The post has 1.02 million impressions and 4,782 likes ([X](https://x.com/boltdotnew/status/1841873251313844631)). PostHog reports that Bolt went from $0 to $4M ARR in 30 days and reached $40M ARR six months later ([PostHog](https://posthog.com/newsletter/inside-bolt-dot-new)). A Show HN post 11 days later received only 61 points ([HN](https://news.ycombinator.com/item?id=41840323)).

**Comparisons.** Dub launched open source as a Bitly alternative. About a week later its founder said it had trended on GitHub and crossed 2,000 stars; eight months after the first line of code he reported 8,000 stars and use by 750+ companies ([2022](https://x.com/steventey/status/1574393362991685635), [2023](https://x.com/steventey/status/1663569788101095427)). Open Artifacts distributes through a plugin for each agent and translated READMEs ([GitHub](https://github.com/openartifactsai/open-artifacts)). Its author shares copyable prompts for specific jobs ([X](https://x.com/dotey/status/2137684072419696924)). Its HN submission had 4 points ([HN](https://news.ycombinator.com/item?id=50804171)), while the repo reached 2,276 stars.

**[J] Lesson for Atlas:** a large X response and a large HN response are independent. Per-assistant setup and copyable prompts are already table stakes because Open Artifacts has them; Atlas needs to show shared assets and governed design that go beyond them.

## 3. Recommended launch plan [J]

### Pre-launch

| When | Action |
|---|---|
| 4 weeks before | Start with 5 design-system leads: interview them about how AI output bypasses their system. Publish the Sites concept as a public RFC only if Manuel approves. Verify two more assistants, ideally one using a local model. |
| 3 weeks before | Invite 8–12 design partners across the four target segments. Watch each person install and build a site without help. Fix the first-run path. |
| 2 weeks before | Record the 60-second, 30-second and 10-second demos from the release candidate. Test the muted 30-second cut with 5 people; ask what changed and what Atlas does. Prepare the launch page as an Atlas Site, static exports of the three demo sites, and a downloadable starter workspace. |
| 1 week before | Ship the release to self-hosters a few days early, as Supabase recommends ([Supabase](https://supabase.com/blog/supabase-how-we-launch)). Update the README and repository description. Publish two short teasers (10 seconds each) on X and LinkedIn. Send testers the kit as information only; don't ask them to upvote HN ([HN rules](https://news.ycombinator.com/showhn.html)). |
| 1 day before | Check every link, run a fresh install, load-test the static pages, and prepare answers on licenses, permissions, export, compatibility and competitors. |

**README outline.** (1) One sentence: Atlas is a self-hosted, open-source workspace where AI assistants build websites, documents, charts, diagrams and other assets from shared components and one design system. (2) The 10-second GIF. (3) Three links: try the demo sites, install, docs. (4) A quick start within the first screen or two, with a complete download-and-run command and seeded demo data. (5) A table of verified assistants. (6) Licenses, export and telemetry. (7) A single optional line: "If Atlas is useful to you, a star helps others find it." Also rewrite the current GitHub description, which still begins "Diagrams, documents and stories" ([Atlas](https://github.com/mreimitz/elabs-atlas)). Decide separately whether to make the public launch page discoverable by search engines.

### Launch day

Choose a Tuesday, Wednesday or Thursday when Manuel can spend the whole day answering. Times below are Europe/Vienna (CET).

| Time | Action |
|---|---|
| 09:00 | Check the release, demo sites and launch page. |
| 09:30 | Publish the GitHub release and the technical write-up: how Atlas turns three assistants' requests into approved component trees and refuses off-brand values. |
| 10:00 | Post the 60-second video on LinkedIn and the 30-second cut on X, uploaded natively, with links in the post or following reply. |
| 11:00 | Personal notes to early testers and a few design-system practitioners: the release is out, share it if you find it useful. No coordinated HN activity. |
| 15:00 (09:00 US Eastern) | Post Show HN from Manuel's personal account, linking to the GitHub repo or the interactive demo, and add the handwritten comment immediately. |
| 15:00–23:00 | Answer questions and log issues in one triage list. Hotfix only blockers; post workarounds for everything else. |
| Evening | Open the second wave of hosted invites to people who asked during the day. |

### Week after

| Day | Action |
|---|---|
| +1 | Design Systems Slack and r/DesignSystems: a discussion post about enforcing approved components, with the GIF and a disclosure that Manuel built Atlas. |
| +2 | Reddit r/selfhosted, r/mcp and r/LocalLLaMA, adapted to each community (check r/selfhosted's age rule below). |
| +3 | Product Hunt, showing the same demo; also pitch zeroheight and Into Design Systems a practical article or meetup session. |
| +4 | Publish the agency example: three client brands, separate design systems, one shared chart template. Publish a short IT note on permissions, hosting and export. |
| +5 | Live 30-minute session: an audience member proposes a brand, and a second assistant continues a site built by the first. |
| +6 to +7 | Release fixes, publish a "what testers found in week one" post, and share two tester sites with permission. Run a retrospective. |

Later follow-ups: publish a Figma Community kit and a Storybook gallery of elabs components, list Atlas in the [MCP Registry](https://modelcontextprotocol.io/registry/about), and propose a talk based on tester results to a design-systems conference.

### Channels, ranked [J]

| Rank | Channel | Why | Evidence and rules |
|---|---|---|---|
| 1 | Personal outreach to design partners | Fastest route to qualified testers who bring real design systems. | Supabase iterated with about 80 alpha users ([Supabase](https://supabase.com/blog/supabase-how-we-launch)). |
| 2 | GitHub README and the Atlas-built demo gallery | Every other channel sends people here. | README patterns in principle 6; Supabase and Dub both reached GitHub trending ([Supabase](https://supabase.com/blog/alpha-launch-postmortem), [Dub](https://x.com/steventey/status/1574393362991685635)). |
| 3 | LinkedIn, from Manuel's personal profile | Reaches design-system leads, consultants and business teams together. | LinkedIn's own guidance supports short, subtitled video ([LinkedIn](https://business.linkedin.com/advertise/ads/sponsored-content/video-ads/tips)). No Atlas-specific conversion data exists. |
| 4 | Show HN | Developers and IT leads give detailed technical feedback. | OpenAlternative reached #1 on HN ([post](https://piotrkulpinski.com/posts/openalternative-launch/)). Follow [Show HN rules](https://news.ycombinator.com/showhn.html). |
| 5 | X and AI-builder accounts | Native short videos carried several of the launches studied. | tldraw, shadcn/ui and bolt.new videos in principle 1. |
| 6 | Design Systems Slack, Into Design Systems, r/DesignSystems | Direct access to design-system leads discussing AI agents. | [Design Systems Slack](https://next.design.systems/connect/slack/); [Into Design Systems](https://www.intodesignsystems.com/about) covers AI agents and runs [meetups](https://www.intodesignsystems.com/meetups); an [r/DesignSystems post](https://www.reddit.com/r/DesignSystems/comments/1xzh97r/we_rebuilt_our_design_system_so_our_team_and_ai/) describes AI rebuilding existing components and picking near-matching colors. |
| 7 | zeroheight and Figma Community / Config | Editorial and event reach among design teams. | zeroheight surveys design-system practitioners ([2026 report](https://zeroheight.com/resource/design-systems-report-2026/)) and hosts the [Design System Awards](https://www.zeroheight.com/blog/celebrating-the-2025-design-system-awards-winners/). Figma Community files are copied as snapshots when duplicated ([Figma](https://help.figma.com/hc/en-us/articles/360040035974-Publish-files-to-the-Figma-Community)), a useful contrast with Atlas assets that remain linked. Config takes speaker proposals months ahead ([Config](https://config.figma.com/san-francisco/)). |
| 8 | Reddit: r/selfhosted, r/mcp, r/LocalLLaMA | Self-hosters want licenses, Docker commands and offline details. | Open WebUI posted a complete Docker walkthrough there ([Reddit](https://www.reddit.com/r/LocalLLaMA/comments/1914cam/completely_local_rag_with_ollama_web_ui_in_two/)). r/selfhosted says promoted apps must be production ready and have docs; projects younger than 3 months may post only in its New Project Megathread ([rules](https://www.reddit.com/r/selfhosted/about/rules.json)). Atlas's repo was created 14 November 2026, so it reaches three months around 14 February 2027. |
| 9 | Product Hunt | Secondary burst of attention. | Cal.com reached #1 product of the day, week and month ([Product Hunt](https://www.producthunt.com/stories/how-this-open-source-calendly-alternative-rocketed-to-product-of-the-day)); OpenAlternative placed third on its day ([post](https://piotrkulpinski.com/posts/openalternative-launch/)). |
| 10 | MCP Registry and assistant plugin directories | Ongoing discovery after launch week. | The official registry is in preview ([MCP docs](https://modelcontextprotocol.io/registry/about)); Open Artifacts installs through per-agent plugins ([GitHub](https://github.com/openartifactsai/open-artifacts)). |

Recheck each community's rules on the day of posting.

**[J] Message for design-system audiences.** Lead with adoption rather than generation speed: zeroheight reports that 59% of design-system teams see UI bypassing their design system ([zeroheight](https://zeroheight.com/resources/state-of-ai-in-design-systems)), and its 2026 report found skepticism toward AI-generated design alongside pragmatic interest in automation ([report](https://zeroheight.com/resource/design-systems-report-2026/)). Show that a human design owner approves every brand change.

### Metrics and benchmarks

| Benchmark | Cited value |
|---|---|
| Excalidraw, first two weeks | 12,000 unique active users, 1,500 GitHub stars, 26 contributors ([Vjeux](https://blog.vjeux.com/2020/uncategorized/reflections-on-excalidraw.html)) |
| Dub, about the first week | 2,000 stars and GitHub trending ([Dub](https://x.com/steventey/status/1574393362991685635)) |
| Supabase, first week | 30,000 visitors, over 1,400 signups ([Supabase](https://supabase.com/blog/alpha-launch-postmortem)) |
| OpenAlternative, first week | 100,000 unique visitors, 90 stars, 250 newsletter subscribers ([OpenAlternative](https://piotrkulpinski.com/posts/openalternative-launch/)) |
| Landing pages | Median conversion 3.8% for SaaS and 6.6% across industries ([Unbounce](https://unbounce.com/conversion-benchmark-report/saas-conversion-rate/)) |

These are mostly successful launches and are not a forecast for a repository starting at zero stars. I found no reliable benchmark for self-hosted install conversion.

**[J] Proposed targets for Atlas, measured against a baseline taken the day before launch.** Pre-launch: 12 guided testers, at least 8 of whom build a site reusing an existing asset within 7 days. Launch week: 100 new GitHub stars; 40 self-hosted or hosted attempts known through feedback or voluntary reports; 15 activated testers (built one site and reused an asset); 5 people who used a second assistant on the same site; 2 public tester write-ups with permission. Treat these as starting targets and revise after the first cohort. Use privacy-friendly aggregate counts and tagged links; keep product telemetry opt-in and disclose it.
## 4. Demo storyboards [J]

**Shared setup.** A fictional company, "Northline", has one workspace containing a product table, a quarterly sales chart, an architecture diagram and a set of illustrations. Three verified assistants build three different sites: a product launch site, a quarterly results site and a partner onboarding site. Use only assistants that are actually verified; below they are **Assistant A**, **Assistant B** and **Assistant C**. Keep the content and layout of the three sites different so viewers see that "same result" means the same components, data and brand, not three identical pages.

**Production rules.** Record the released product. Burn in captions, use large cursor zooms, and export 16:9 plus a 4:5 or 9:16 crop for LinkedIn and short feeds. Label sped-up generation time. Show the approval step in the rebrand. Don't show public publishing or live chart updates unless the released version supports them. These rules follow the product constraints in [fable-synthesis-2.md](2026-12-29-fable-synthesis-2.md) and the caption guidance from [LinkedIn](https://business.linkedin.com/advertise/ads/sponsored-content/video-ads/tips).

### Option A: 60 seconds, main launch video

**Hook:** "Three AIs. Three websites. One rebrand."
**Alternates:** "Every AI built this page differently. Now they don't." / "I rebranded three websites without editing any of them."

| Time | Picture | On-screen text / voice |
|---|---|---|
| 0–3 s | Three finished sites side by side. A cursor clicks **Approve** on a new design system; all three change colors, type and logo together. | "Three AIs. Three websites. One rebrand." |
| 3–9 s | Cut to the single Atlas workspace: table, chart, diagram, illustrations and elabs component catalog. | "It starts with assets you own." |
| 9–19 s | Assistant A receives: "Build a product launch site from the Northline assets." Time-lapse to the finished site, labelled "sped up". | "Any assistant composes from your approved components." |
| 19–29 s | Split screen: Assistant B builds the results site; Assistant C builds the partner site. Pull back to all three. | "Different AIs. Same components. Same brand." |
| 29–37 s | A brief attempt to use a custom color is refused and Atlas suggests an approved option. | "Off-brand changes are stopped by the server." |
| 37–46 s | Update the shared chart. Open **Used in**, showing all three sites, and click **Update pins**. All three sites show the new chart. | "Change an asset once. Update every site that uses it." |
| 46–54 s | Return to the rebrand: impact report lists three sites and a contrast check; a person approves. | "Your designers review. Assistants can't approve their own brand changes." |
| 54–60 s | Export appears briefly, then end card with the three sites and install command. | "Any AI. Same assets, same components, same result. All yours." "Open source. Self-hosted." github.com/mreimitz/elabs-atlas |

If seven beats feel rushed, cut the 29–37 s refusal shot and give the time to the rebrand; save the refusal clip as a separate post for design-system leads.

### Option B: 30 seconds, social cut

**Hook:** "What if every AI had to follow your design system?"
**Alternates:** "Same prompt didn't make these consistent. The workspace did." / "Stop fixing AI websites one page at a time."

| Time | Picture | On-screen text |
|---|---|---|
| 0–3 s | Three assistant windows, each with a short prompt, flash into three finished sites in the same brand. | "What if every AI had to follow your design system?" |
| 3–10 s | Lines connect the same chart and component to all three sites. | "They all build from your assets and components." |
| 10–21 s | Design owner opens the impact report and approves. All three sites change. | "One reviewed change. Every site follows." |
| 21–30 s | Zoom out to a phone-sized view of one site, then end card. | "Atlas Sites. Open source. On your server." |

### Option C: 10-second looping GIF, README and landing page

**Hook:** "Change the brand once."
**Alternates:** "One approval. Three sites updated." / "The rebrand takes one click."

| Time | Picture | On-screen text |
|---|---|---|
| 0–1 s | Three sites side by side, labelled with the assistant that built each. Start on a fully readable frame. | "Three AIs. One brand." |
| 1–3 s | Small approval panel overlays the center: "Design change affects 3 sites". Click **Approve**. | "Change the brand once." |
| 3–6 s | A left-to-right wipe switches all three sites to a strongly contrasting second brand. | None, let the change carry it. |
| 6–8 s | Hold on the result; show "Atlas Sites · open source". | "Atlas Sites. Open source." |
| 8–10 s | Wipe back to the original brand so the loop is seamless. | Same as first frame. |

Render the GIF as a readable MP4 for social posts as well, and provide a static poster image. Keep text large enough to read on a phone.

**Follow-up clips for the week after.** (a) Assistant B continues a site Assistant A started. (b) An agency switches between two client brands. (c) An analyst updates a table and the sites that list it. (d) A viewer-submitted brand applied to the same three sites.

## 5. Tester recruitment [J]

### What to ask testers for

Ask for a specific first week, not general "feedback":

1. Install Atlas or use the hosted demo, and build one site from the supplied starter data within 20–30 minutes.
2. Build a second site with their own brand tokens or two or three of their own assets. Use non-confidential material.
3. Have a second assistant, or a colleague, change that site.
4. Approve one design change and check the result.
5. Give feedback after the first session and after 7 days. A 25-minute call is optional.

Start with **8–12 testers**: about 4 design-system leads, 3 business/analytics teams paired with an IT lead, 2–3 consultants or agencies, and 2 self-hosters. Supabase began with a small alpha group ([Supabase](https://supabase.com/blog/supabase-how-we-launch)); the smaller number here reflects the support one or a few people can give. Offer testers direct access to the maintainer and a say in which components Atlas adds next. Don't offer anything in exchange for public praise or votes.

### Current invite flow

The [v2 welcome page](https://atlas.elabs-ai.com/welcome/v2/) has **Request an invite**, which opens a prefilled public GitHub issue on `mreimitz/elabs-atlas`. It asks for name, organisation and why the person wants access to the hosted demo. Keep a version of this route, because it needs no new service, but add a private route: GitHub issues in a public repository are public, and business users and agencies may not want to publish their employer or client plans there.

### Form fields

Use a GitHub issue form for the public route ([GitHub docs](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/configuring-issue-templates-for-your-repository)) and a private form with the same fields, adding an email address there.

| Field | Type | Required? |
|---|---|---|
| GitHub handle (public route) or email (private route) | Short text | Yes |
| Role | Single choice: design-system lead, business/analyst, IT, consultant/agency, self-hoster, other | Yes |
| What would you build first? | One short sentence | Yes |
| Which AI assistants do you use? | Multi choice plus free text | Yes |
| Where would you run it? | Local Docker, own server, company server, need hosted demo | Yes |
| Which operating system or identity setup matters to you? | Optional short text, e.g. Microsoft Entra ID | No |
| Do you have an existing design system or component library? | Yes / no / planning one | No |
| Time you can give | About 30 minutes / weekly feedback for a month | Yes |
| May we quote your feedback or show your site? | Separate unchecked opt-in | No |
| How did you hear about Atlas Sites? | Short text or hidden campaign tag | No |

Public form warning: "This issue is public. Don't include email addresses, client names or confidential details." Existing invite: keep **Request an invite** working during the transition, and add a dedicated **Test Atlas Sites** button that preselects the Sites template and labels the issue `sites-tester`.

### Invite flow

1. **Visitor lands on the demo.** Primary buttons: **View the demo sites** and **Install it yourself**. Secondary: **Join the tester group**.
2. **Tester chooses a route.** Public GitHub request or private form. Anyone who only wants to self-host can skip both.
3. **Triage within two working days.** Prioritize people with a concrete site to build and an assistant they already use. Reply briefly to everyone else with the self-hosting link; add people who need hosting to the next wave.
4. **Send one invite message.** Include the release version, install steps, the starter workspace, three copyable prompts, setup for their assistant, the expected tasks and where to get help. Draft:

   > You're invited to test Atlas Sites. Start with the sample workspace and ask your assistant to build a site from it. If anything blocks you, reply here. Nothing you build needs to be shared publicly.
5. **Provision access.** For hosted testers, create a separate workspace with sample data and least-privilege access, and send credentials privately. Never paste tokens into a GitHub issue.
6. **Check in at day 1 and day 7.** Day 1: did you get a site built, and where did you stop? Day 7: did you reuse an asset, try a second assistant, or approve a design change? What would stop you using this at work?
7. **Collect public proof separately.** Ask permission for each quote, logo or screenshot.
8. **Close the loop.** Tell testers what changed because of their feedback. At public launch, convert the tester page into a general feedback link and close completed invite issues.

**Private alternative for people without GitHub.** Add a private form before promoting to business teams and IT leads. Until that exists, offer a contact email on the page and warn users about public issues.

## 6. Show HN draft [J]

**Important:** HN's moderator asks authors to write Show HN text themselves, without using an LLM even to edit it ([dang, edited March 2026](https://news.ycombinator.com/item?id=22336638)). Treat the title and comment below as notes for Manuel to rewrite in his own words. Post only after Sites is released, from Manuel's personal account. Link to the GitHub repository, which should show the demo at the top.

**Title:**
> Show HN: Atlas Sites – self-hosted websites built by AI from your own assets

**Alternates:**
> Show HN: Atlas Sites – AI assistants build websites from your shared assets
>
> Show HN: Atlas Sites, open-source sites built by AI from shared assets

**First comment:**
> Hi HN, I'm Manuel. I work on Atlas, an open-source workspace for diagrams, documents, charts, tables and other things that people and AI assistants make together. Sites is a new part of it: an assistant can assemble a small website from assets that already exist in the workspace.
>
> [Write your own reason here: the specific problem that led you to restrict pages to approved components.]
>
> An assistant connects over MCP and reads a catalog of approved components. It writes a short description of the page using those components and references to existing assets. The server rejects raw HTML, scripts and custom styling. Atlas, not the model, renders the page. This means different assistants can work on the same site, and a change to the workspace's design system can be reviewed once and applied across sites.
>
> The components come from elabs-components, a separate MIT-licensed library: https://github.com/mreimitz/elabs-components. Atlas itself is Apache 2.0.
>
> You can open three example sites here without an account: [demo links]. They were built by [verified assistants] from the same assets. To run it yourself: [link to quick start]. The source for the demo is here: [link].
>
> It differs from tools that publish AI-generated HTML in that the site keeps references to the underlying assets. You can see where an asset is used and update those places. It's also more limited: there's no custom frontend code or backend for a site, and it's early software. Verified assistants so far: [list]. Known limitations: [list].
>
> I'd like to hear from people who maintain design systems or share reports and small sites inside a team: where would this restriction help, and where would it get in your way?

Before posting, fill in or delete every bracket, check HN for any earlier Atlas submissions, and make sure the listed assistants match the release. If the README or demo still requires an invite, don't post ([Show HN rules](https://news.ycombinator.com/showhn.html)). Don't ask friends or testers to upvote or comment ([HN FAQ](https://news.ycombinator.com/newsfaq.html)).

## 7. Pitfalls

1. **Launching ahead of the release.** Only Claude Code had been verified, and Sites and tables were not in rc.5 when this was researched ([fable-synthesis-2.md](2026-12-29-fable-synthesis-2.md)). **[J]** If three assistants aren't verified, delay the main video rather than mocking the outputs. HN commenters ask for exact compatibility lists ([Wealthfolio](https://news.ycombinator.com/item?id=41465735)).
2. **Giving HN a waitlist or a marketing page.** Show HN excludes landing pages and projects people can't try ([HN](https://news.ycombinator.com/showhn.html)); commenters call out waitlists ([example](https://news.ycombinator.com/item?id=46684954)).
3. **Coordinated promotion.** HN penalizes asking for votes ([FAQ](https://news.ycombinator.com/newsfaq.html)), and Appwrite's Sites thread was criticized for undisclosed supportive comments ([comment](https://news.ycombinator.com/item?id=44055311)).
4. **Selling "any AI" as the novelty.** Cross-model artifact tools already make that claim, and ChatGPT, Grok and Perplexity publish sites ([commercial.md](2026-12-29-commercial.md)). **[J]** Expect "how is this different from Open Artifacts?" and have a factual, respectful answer ready.
5. **"Same result" sounding like identical, generic pages.** Users complain that AI websites look alike ([HN comment](https://news.ycombinator.com/item?id=50738927)). **[J]** Show three different layouts and two distinct brands.
6. **Implying updates are always automatic.** MVP embeds are pinned and some updates need **Update pins** or owner approval ([fable-synthesis-2.md](2026-12-29-fable-synthesis-2.md), §5.5). **[J]** Show the real steps.
7. **Underestimating setup friction.** Self-hosting users find deployment and domains hard ([pain.md](2026-12-29-pain.md), §1.6). Atlas production deployment currently requires Microsoft Entra ID ([Atlas README](https://github.com/mreimitz/elabs-atlas)). **[J]** This will be a prominent objection from self-hosters and some agencies. State it clearly, and consider adding another sign-in option before promoting heavily to self-hosters.
8. **Collecting business details in public GitHub issues.** The current invite asks for organisation in a public issue ([welcome page](https://atlas.elabs-ai.com/welcome/v2/)). **[J]** Add a private route before targeting companies.
9. **Posting too early or too promotionally on Reddit.** r/selfhosted restricts projects younger than three months and expects production-ready tools ([rules](https://www.reddit.com/r/selfhosted/about/rules.json)). OpenAlternative's Reddit post was removed after paid placement angered users ([post](https://piotrkulpinski.com/posts/openalternative-launch/)).
10. **Breaking license trust.** Cal.com's move to closed source in April 2026 drew a large HN discussion ([HN, 391 points and 317 comments](https://news.ycombinator.com/item?id=47780456)); Open WebUI's license change also drew criticism ([HN](https://news.ycombinator.com/item?id=43901575)). **[J]** Keep Atlas under Apache 2.0 and state future plans plainly. Note that tldraw and Open WebUI are not under standard permissive licenses today ([tldraw repo](https://github.com/tldraw/tldraw), [Open WebUI](https://github.com/open-webui/open-webui)); don't describe every example here as equivalent open source.
11. **Demo outages and data leaks.** Supabase and tldraw both had capacity failures at launch ([Supabase](https://supabase.com/blog/alpha-launch-postmortem), [tldraw](https://tldraw.substack.com/p/make-real-the-story-so-far)). **[J]** Serve Atlas's public demo as static exports made from fictional data, and check that no private assets are included.
12. **Treating stars as adoption.** OpenAlternative got 100,000 visitors and 90 stars in its first week ([post](https://piotrkulpinski.com/posts/openalternative-launch/)). **[J]** The main success measure should be testers who build and return to a site.
13. **Assuming large founders' results will transfer.** Excalidraw's author credited his existing audience and well-known advocates ([Vjeux](https://blog.vjeux.com/2020/uncategorized/reflections-on-excalidraw.html)). **[J]** Atlas starts with almost no GitHub audience, so direct recruitment and niche communities should come before expecting broad reach.

# Citations

- Filed on 29 December 2026 from `launch-playbook.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `commercial.md` in the text above is [Atlas: commercial landscape for AI-built artifacts and small websites](2026-12-29-commercial.md).
- `pain.md` in the text above is [User needs and pain: AI artifacts, canvases and AI-built websites](2026-12-29-pain.md).
- `elabs-components.md` in the text above is [elabs-components: what the owned component library adds to Atlas Sites](2026-12-29-elabs-components.md).
- `fable-synthesis-2.md` in the text above is [Atlas Sites: final strategy](2026-12-29-fable-synthesis-2.md).
- External sources are linked or named where they are used above.
