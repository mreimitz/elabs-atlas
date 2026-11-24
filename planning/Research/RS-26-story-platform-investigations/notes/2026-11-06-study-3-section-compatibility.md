---
type: "Research Note"
title: "RS-26 study 3: source compatibility of linked sections"
description: "What a story that links another story's section does when that section's source republishes with changed exits, is renamed, goes to the Trash or becomes restricted: three alternatives compared on the shipped follow model, template version rules and part events, a committed spike test, the per-case outcomes, the couplings DG-288 must touch, and the decision sentence for DG-288 (interface checked at the source's approval, availability through the follow model)."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-11-24T12:00:18Z"
status: "final"
---

# RS-26 study 3: source compatibility of linked sections

**Question** (study plan, study 3): a story links a section of another story (`link: lib#se-gov`)
and wires its exits to its own scenes. When the source republishes with exits changed, renames
the section, goes to the Trash or becomes unreadable to some readers, what does the consuming
story show, who is told, and where is a breaking change caught? Second question carried by DG-288
scope 1: is `section` a new embed directive or a story directive?

## Compared

- **(a) Checked at the source's approval.** The approval of a story compares its previous and
  next publication's section interfaces (section ids and exit names) and refuses a breaking
  change unless exit aliases or a new identity are given. Precedent: the brand template rules
  (DG-222-D), `checkTemplateApproval` in
  [presentation-templates.mjs:136-178](../../../../server/managed/story-templates.mjs),
  called from approval at
  [review-services.mjs:1978-1983](../../../../server/managed/review-services.mjs); it compares
  only the template's own two publications and never reads consumers.
- **(b) Checked at the consumer's compile.** The source republishes freely; each consuming story
  finds the break at its next compile and shows a readiness error for the instance. Precedent:
  embed fragments today: a missing `section`/`step` of a diagram is a save-time warning only
  ([document-pins.mjs:161-173](../../../../server/managed/document-pins.mjs)); at read time the
  fragment resolves to nothing.
- **(c) Pins by default.** Linked sections pin the publication the author chose; a republish
  changes nothing until the consumer moves the pin. Precedent: the `revision-pinned` and
  `publication-approved` views of
  [document-resolution.mjs:136, 189-226](../../../../server/managed/document-resolution.mjs).

## Set-up

- Base `1359be607` on branch `wp/rs26-3-6`; Node v22.22.0; macOS 26.7, Apple M4 Max.
- Fixtures, committed: the existing
  [linked-section-library.md](../../../../tests/fixtures/stories/linked-section-library.md)
  (section `se-gov`, exits `done`, `deep`) and
  [linked-section-host.md](../../../../tests/fixtures/stories/linked-section-host.md) (two
  instances of `lib#se-gov`, each wiring `done`), plus four republished versions of the library:
  [v2-additive](../../../../tests/fixtures/stories/compat/linked-section-library-v2-additive.md)
  (scene added, exit `faq` added, text changed),
  [v2-alias](../../../../tests/fixtures/stories/compat/linked-section-library-v2-alias.md) (`done`
  renamed to `finished` with `exitAliases: { done: finished }`),
  [v2-exit-removed](../../../../tests/fixtures/stories/compat/linked-section-library-v2-exit-removed.md)
  (`done` removed), and
  [v2-renamed](../../../../tests/fixtures/stories/compat/linked-section-library-v2-renamed.md)
  (section id changed to `se-governance`).
- Spike test, committed:
  [story-study-3-section-compatibility.test.mjs](../../../../scripts/tests/story-study-3-section-compatibility.test.mjs),
  `node --test` 8 of 8 pass. It parses the fixtures with the shipped `parsePresentation`, runs a
  prototype interface check (a), a prototype consumer resolution (b), and the **shipped**
  `partStatus` for the follow-model status of each case. Fail-without-change: dropping alias
  handling fails the alias test; dropping the section-removed check fails the rename test.

## Results

Interface changes (what (a) can see at approval, from the source's two publications alone):

| Case                                  | (a) at source approval    | (b) at consumer compile                   | (c) pinned |
| ------------------------------------- | ------------------------- | ----------------------------------------- | ---------- |
| scene added, exit added, text edited  | accepted                  | follows, no diagnostic                    | unchanged  |
| exit renamed with alias               | accepted                  | follows, warning `exit-renamed`           | unchanged  |
| exit removed, no alias                | refused `exit-removed`    | both host instances break: `exit-missing` | unchanged  |
| section id renamed                    | refused `section-removed` | every instance breaks                     | unchanged  |
| alias shadows a live exit / no target | refused `alias-invalid`   | undefined                                 | unchanged  |

Availability changes (no approval happens, so (a) cannot see them; the shipped `partStatus`
gives the same answer under every alternative):

| Case                                       | Consumer state                                                                                       | Event to linking story owners           |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------- | --------------------------------------- |
| compatible republish                       | `revision-live`/`publication-live` follow the new one; approved and pinned views keep the sealed one | `part-republished` (informational)      |
| breaking republish                         | refused at approval; consumers unchanged                                                             | none; the proposer gets the 422 refusal |
| source to Trash (Atlas's only withdrawal)  | placeholder `withdrawn` for readers who could read it                                                | `part-withdrawn`                        |
| source restricted (moved, folder narrowed) | placeholder `restricted`                                                                             | none                                    |
| source restored from Trash                 | follows again                                                                                        | none                                    |

Findings:

1. **(b) puts the cost on everyone but the person who caused it.** One removed exit broke both
   host instances at once; every consuming story's owner has to repair a story they did not
   change, and between the republish and the repair readers see a broken route. (a) catches the
   same change once, at the one approval that caused it, with a message naming the fix.
2. **(a) leaks nothing.** The check reads only the source's two publications; the test proves the
   result is identical whatever links the section. A consumer-reading check would tell the source
   approver who links them, which the inbox rules forbid
   ([notification-services.mjs:29-77](../../../../server/managed/notification-services.mjs)).
3. **(c) alone is not enough.** Pins avoid breaks but never deliver a fixed section to anyone, and
   owner decision S9 (notify, never an Apply gate) assumes following is the default. Pins stay an
   author's per-instance choice through the existing views.
4. **Delete means Trash.** Permanent purge does not exist
   ([routes/deleted.mjs:25](../../../../server/managed/routes/deleted.mjs)); a document has no
   separate "withdraw publication". A trashed document is unreadable through every view, its old
   publications included ([policy.mjs:717](../../../../server/managed/policy.mjs)), so the
   consumer shows the `withdrawn` placeholder and the existing `part-withdrawn` event fires.
5. **`section` is neither an embed directive nor a Markdown directive.** A linked section lives in
   the story's `story:` front matter (study 1's grammar), not in Markdown body text where
   [`EMBED_DIRECTIVES`](../../../../server/managed/document-references.mjs) (lines 350-359; it
   already holds `story` for the diagram walkthrough) applies. The reference is a front-matter
   `ws/<id>#<section>` value, recorded by a story-specific scanner modelled on
   `profileReferences` ([source-selection.mjs:700](../../../../server/managed/source-selection.mjs)),
   stored in the existing `reference_edges` table (migration 027; kind `presentation` already
   allowed by migration 057). No new table.
6. **Budgets.** Repeated instances charge one embed each; the source text is charged once per
   distinct revision (the shipped rule in
   [document-resolution.mjs:40-134](../../../../server/managed/document-resolution.mjs)); the test
   counts 4 embeds and 2 parsed sources for the host. Resolved bytes are charged once per distinct
   (revision, section), because the manifest carries each resolved section once.

Hidden couplings DG-288 must change (each is a silent gap if missed):

- `PART_KINDS` lacks story kinds ([notification-services.mjs:181](../../../../server/managed/notification-services.mjs)),
  and the recipient query keeps only Markdown documents (`d.kind='doc'`, line 210): story owners
  would never receive `part-republished` or `part-withdrawn`.
- The DG-132 move lockout counts only diagram, component and image sources and doc users
  ([move-lockout.mjs:142-159](../../../../server/managed/move-lockout.mjs)): moving a section's
  source to a narrower folder would not warn about stories that link it.
- The presentation kind declares `references: "none"`
  ([asset-kinds.mjs:219-229](../../../../server/managed/asset-kinds.mjs)); a linking story needs
  `follow`.
- The `withdrawn` placeholder says "Last approved title shown"
  ([embed-placeholder.tsx:26-36](../../../../src/managed/figures/embed-placeholder.tsx)); DG-288
  shows only the consumer's own fallback text, so the story placeholder needs its own wording.
- DG-288 scope 6 gives owners who may not read the source a neutral "a linked section" entry;
  the shipped inbox withholds such entries entirely (not listed, not counted). The study keeps the
  shipped rule, which leaks less.

## Decision

DG-288 resolves linked sections through the follow model, and DG-294 checks a section's interface
(section id and exit names) at the source story's approval against its previous publication: an
added exit, changed scenes or a rename with an exit alias are accepted; a removed exit or section
without an alias is refused with a reason unless published as a new story; Trash gives consumers a
`withdrawn` placeholder and the existing part-withdrawn event, restriction gives a `restricted`
placeholder and no event, and a compatible republish sends linking story owners an informational
part-republished entry, never an Apply gate; `section` is a `story:` front-matter reference
recorded in `reference_edges`, not an embed directive.

**What would change it**: study 2 adding section inputs or return values to the interface (they
join the same check); the owner wanting consumers to be able to block a source's republish (a
consent gate instead of S9's notification); the source approver needing to see who links the
section (a privacy decision the shipped inbox rules forbid today); linked sections moving into
Markdown body text, which would make `section` an embed directive after all.

**Not verified**: the check ran as a prototype over fixtures, not inside the approval transaction
or against PostgreSQL; the events were traced in code, not received in a test; the placeholder
wording and the inbox entry text were not drafted; the move-lockout gap was read from the SQL, not
reproduced; no browser check.

# Citations

- [Study plan, study 3](../outputs/2026-10-31-study-plan.md) — question, alternatives, cases, bound.
- [Study 1 note](2026-11-01-study-1-identity-and-envelope.md) — the `story:` grammar and section instances.
- [DG-288 item](../../../Roadmap/completed/DG-288-story-resolver-and-session-manifest/item.md) — scope 1 and 6, the budget assumption.
- [Storytelling decision register](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-decision-register.md) — S9, S22, R7.
- [presentation-templates.mjs](../../../../server/managed/story-templates.mjs), [review-services.mjs](../../../../server/managed/review-services.mjs) — the DG-222-D approval check this mirrors.
- [document-resolution.mjs](../../../../server/managed/document-resolution.mjs), [document-pins.mjs](../../../../server/managed/document-pins.mjs), [document-references.mjs](../../../../server/managed/document-references.mjs) — follow model, fragments, directives, budgets.
- [notification-services.mjs](../../../../server/managed/notification-services.mjs), [move-lockout.mjs](../../../../server/managed/move-lockout.mjs), [asset-kinds.mjs](../../../../server/managed/asset-kinds.mjs), [embed-placeholder.tsx](../../../../src/managed/figures/embed-placeholder.tsx) — the couplings.
- [policy.mjs](../../../../server/managed/policy.mjs), [routes/deleted.mjs](../../../../server/managed/routes/deleted.mjs), [source-selection.mjs](../../../../server/managed/source-selection.mjs) — Trash, purge, front-matter reference scanning.
- Spike: [story-study-3-section-compatibility.test.mjs](../../../../scripts/tests/story-study-3-section-compatibility.test.mjs); fixtures in [tests/fixtures/stories](../../../../tests/fixtures/stories/compat/linked-section-library-v2-alias.md).
