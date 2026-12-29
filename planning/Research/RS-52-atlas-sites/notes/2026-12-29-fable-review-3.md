---
type: "Research Note"
title: "Atlas Sites: review round 3"
description: "Third review of the Sites documents: the ten problems ranked by launch impact, a sharper 45-second storyboard, three changes to raise tester sign-ups, and the scope of the component RFC."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# Atlas Sites: review round 3

**Verdict:** the model is sound, but the pack is not launchable as written. The promise outruns the launch release, the hero shot rests on an undecided rule, and the critical path is far longer than the roadmap item admits.

## 1. Top 10 problems, ranked by launch impact

1. **Sites cannot publish a site at launch.**

   - Problem: the promise says "your server publishes it", but the MVP serves signed-in readers plus a ZIP, and the launch kit launches the MVP. This gap comes from my own round-2 advice on MVP reach, which suits a trial but not a public launch.

   - Fix: add "publish snapshot" to launch scope. Atlas serves the checked static export at a stable URL on a separate origin, which needs no visitor model. Otherwise change the promise and the Show HN titles to "build and export".

2. **The hero shot rests on a rule nobody decided.**

   - Problem: PRD §8.2 step 4 says every following site redraws, and step 5 says approved content stays as approved. The 27 to 33 s shot also shows one **Update pins** click updating three sites. The MVP rule is per site, and sites in Public need a proposal.

   - Fix: decide what a published site does on a design change and write it as a contract fixture. Build a listed "update pins across sites" action, or cut the shot.

3. **"Any AI" is the headline, and one client is verified.**

   - Problem: the kit's own rule says "any compatible MCP client". The verification list is developer tools, while design leads and analysts use chat apps that need OAuth and a public URL. So OAuth gates the audience, not only ChatGPT. Core tools alone are 58,560 bytes, yet a local model is cast as Assistant C.

   - Fix: give OAuth its own P0 item and verify one chat app through a remote connector. Set a size budget for the sites tool group and a two-level catalog. Cast only assistants that pass an unedited run.

4. **The critical path is a programme, sized as "more than two weeks".**

   - Problem: it needs 12 library proposals, a tables release, DG-593, two new kinds, three locks, a static renderer, OAuth, a new sign-in and three client verifications. It runs through a library with no commit since 7 October and no named maintainer.

   - Fix: cut the launch MVP to the rebrand wedge. Drop table bindings, which removes tables and DG-593 from the path. Ship about 12 components. Name the maintainer before Phase 0. Move the six launch blockers into their own items.

5. **The approval model has a hole and contradicts parity.**

   - Problem: the parity table maps Publish to `proposal_approve`, and keys carry all of the person's rights. An assistant can approve a publication, possibly its own. "Owner's approval" for web release has no defined channel. `site` `read` returns comments and table text written by others, which is an injection path.

   - Fix: define a human-only list, confirmed in the interface and refused from key sessions: design approval, approving your own proposal, outside release, access changes. State it as the exception to the parity rule. Ship scoped keys before any outside tester.

6. **Static export is the only outside path, and it skips the outside checks.**

   - Problem: the secret scan and the outside release check are v1. `export` is MVP and ungated, and blocker 9 publishes exports.

   - Fix: treat export as a release, with the same check, secret scan, column clearance and an export log. Check brand font licences before any public export.

7. **The local install makes strangers administrators, and the launch pushes users to public URLs.**

   - Problem: blocker 3 is a documentation instruction. Chat-app connectors need a public URL, so people will tunnel port 6190.

   - Fix: fix it in the product. Allow automatic sign-in only for loopback requests without forwarding headers. Ship a tested `/mcp`-only tunnel recipe.

8. **"No foreign code runs" is not yet true.**

   - Problem: illustrations and uploads can be SVG, which can carry script. The RFC adds a shared enhancement script. The content origin is v1, while the MVP serves sites on the Atlas origin to signed-in sessions.

   - Fix: sanitize SVG or draw it through `<img>`. Add a Content Security Policy in the MVP. Say "no author code".

9. **The copy describes rc.5, and two claim words need footnotes.**

   - Problem: design systems are listed as "planned" while the demo's main act is approving one. Tables are "roadmap" while the launch requires them. The README says export takes your assets with you, but the full archive is v1. "Same result" needs the kit's own disclaimer. I proposed that wording and would now change it.

   - Fix: write the copy against the launch release. Say "same brand". Move the full archive into launch, or soften "All yours".

10. **The lead persona is unvalidated, and the metrics cannot fail.**

    - Problem: design-system leads became user 1, but the pain research named business teams with IT. The five interviews come after the build. "Zero non-theme values" is true by construction. The 60% reuse target is produced by starter prompts.

    - Fix: interview five leads this week and ask who would run Atlas. Measure reuse on a tester's second site. Add a blind test: can a design lead tell which assistant built which site?

**Smaller contradictions**

- `request-component` is v1, so MVP testers hit a dead end and kill criterion 2 cannot be measured. Ship a logging-only version.

- The MVP release check lists "private answers", but forms do not exist.

- The MVP `check` promises accessibility, while the RFC's full page audit is P1.

- There are three demo sites and two templates.

- Ids differ: `ws/<id>` in the PRD, `chart_123` in the RFC.

- No document has a date or an owner per item.

- Blocker 5 checks out: Microsoft's current reference steers Copilot setups to a portable `mcpServers` file and labels the Local format deprecated. The docs fix should name the file, since team-shared servers belong in a root-level `.mcp.json`. Note that `${input:...}` prompts are unavailable in that portable file, so the bearer key needs another route. I did not confirm the February 2027 removal date.

## 2. Sharper 45-second storyboard

The current cut has eight beats and two competing "change once" ideas. Keep one: one approval rebrands three sites built by three AIs.

| Time | Picture | Caption |
|---|---|---|
| 0–4 s | Three sites side by side, different layouts, each tagged with its assistant. A cursor clicks **Approve**. A hard wipe turns all three from a light sans-serif brand to a dark serif brand with a new logo. | "Three AIs. Three websites. One rebrand." |
| 4–8 s | Rewind to one workspace holding a chart, a diagram and a logo. | "Start with assets you own." |
| 8–20 s | Three assistants get three different one-line prompts. Sites assemble, labelled "8x". The same chart lands in all three, outlined. | "Each AI composes from your components." |
| 20–27 s | One assistant writes a colour literal. The server reply is readable on screen: refused, with the approved token named. The retry passes. | "Off-brand never ships." |
| 27–38 s | A design owner opens the proposal. The impact report lists the affected sites and pages with zero contrast failures. A human clicks **Approve**. The wipe replays, one site at a time. | "One review. Every site follows." |
| 38–42 s | The address bar shows the viewer's own host. A ZIP opens offline in the new brand. | "On your server. Yours to take." |
| 42–45 s | End card: claim, install command, repository. | The claim |

Production rules:

- One caption per shot, six words at most. No logo before second 42.

- The second brand must be unmistakable at phone size.

- Keep one unedited take per assistant for skeptics.

- Shot 27 to 38 shows only the behaviour decided in problem 2.

- The **Update pins** shot becomes a follow-up clip.

## 3. Three changes that would most increase tester sign-ups

1. **Sell an outcome, with proof on the page.** Lead with "See your design system enforced on AI output, in 30 minutes." Put the 10-second GIF above the fold. Offer a concrete result: bring your brand, leave with a site in it.

2. **Cut the form to three fields: email, role, assistant.** Today it has 12 fields and five tasks over seven days. Ask the rest in the follow-up. Make the private form the default and demote the public GitHub route to a footnote.

3. **Remove the install.** Offer a booked 30-minute guided session on a pre-seeded hosted sandbox, with one required task. This needs the non-Entra sign-in, so close that blocker first. Give something real back: credit in the release notes and first call on the next components.

## 4. RFC scope

**Over-scoped**

- **#11 `audit --site` CLI.** Atlas calls the validator library directly. Move it to P1.

- **#14 MCP half.** Assistants talk to Atlas, not to the library's MCP. Keep the manifest in P0.

- **#9 bindings.** Private columns and the release check are Atlas logic. The library should define the binding shape and a resolver interface only.

- **#5 and #7 surface.** The MVP needs Hero, FeatureGrid, CTASection and StatsBand. Cut `FormPlaceholder`, a form that posts nowhere.

- **#10 token interchange.** Make it a separate RFC.

- **#12 acceptance.** "Byte-identical" is stricter than needed. The enhancement script is P1 and conflicts with "no script".

- **#13 `checkSitePage`.** Contrast checks with axe need a real browser, a heavy dependency for a self-hosted server. Decide where it runs.

**Under-scoped**

- **Lock 3 has no proposal and no owner.** The PRD and roadmap depend on the drawn proof. It also needs a browser.

- **Priority inversion.** #12 (P0) depends on still charts from #16 (P1). Naming a maintainer is a precondition, not P1.

- **Contradiction.** #2 says Atlas cannot widen the profile, yet #8 has Atlas add six types. Define a reserved host namespace under the same closed-schema rules.

- **Site context.** A link to a missing page cannot be checked on one tree. The validator needs a context argument.

- **Version stamp.** Stored trees must record `profileVersion` from the MVP, even if the diff tool waits.

- **Renderer parity.** The editor surface and the static renderer have no test that they draw the same.

- **Responsive behaviour.** Only the mobile menu has acceptance criteria.

- **Component gap.** The roadmap lists 21 MVP components. Callout, columns, stack, card, heading and text have no proposal and no stated catalog type.

A leaner P0 is 1, 2, 3, 4, 5 (four sections), 6, 8 (frame only) and 12, plus the drawn proof.

# Citations

- Filed on 29 December 2026 from `fable-review-3.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- External sources are linked or named where they are used above.
