<!-- Canonical craft reference; repository commands/examples require a checkout. -->

# Selection and the plan message

Run this before any file is written.

## Family first

Name the family and say why in one sentence: explanation (an archetype below), technical assembly ([technical assemblies](technical-assemblies.md)) or object figure ([object figures](object-figures.md)). If removing every word leaves the figure useless, it is an explanation or an assembly; if the page's own words do the explaining, it is an object figure. An object figure follows the concept step and its own plan message at the end of this file; the other two follow the selection below.

## Selection

1. **Semantic pattern first.** What is the relationship the figure shows? One source to many (fan-out); one centre with many around it (hub-and-spokes); a loop (cycle ring); versions of one thing (stacked cards); the tiers of one system named apart (exploded stack); a platform whose tiers hold parts (layered platform).
2. **Nearest archetype.** Take the matching reference in this folder. If no archetype fits, say so in the plan message and fall back to the house style in SKILL.md.
3. **Size and budget.** Count the parts the request needs. Each reference has a budget; simplify decorative detail first. Do not silently fold essential objects into `+ N more` or remove relationships. Propose an explicit second view when the full explanation cannot fit, and name the tradeoff.
4. **Motion.** Default `none`. Use `reveal` or `step` only when the request asks for a build-up or a story; use `loop` only for something that is live. See the motion contract.

## The plan message

For a new ambiguous commission, use this plan and obtain the missing decisions. An explicit request to update an already reviewed mockup or recipe authorizes that bounded work; do not ask for the same approval again.

```text
Plan: <archetype> (<fixture name>), <flat or isometric>.
Shows: <the relationship in one sentence>.
Parts (<n> of at most <budget>): <the list, in drawing order>.
Left out or folded because of the budget: <list, or "nothing">.
Focus (the one accent): <part>.
Motion: <none | reveal | step | loop>, <steps and items per step>; the still frame shows everything.
Output: <illustration file | image asset>, light and dark capture reviewed.
Confirm, or tell me what to change.
```

Resolve design-changing uncertainty before final delivery. For an already authorized refinement, proceed within the agreed scope and report any remaining evidence gaps.

## Worked dry run

Request: "Draw how a request reaches our billing, search, audit and notification services from the gateway, and let it build up for the walkthrough."

Plan message produced (and nothing written):

```text
Plan: fan-out (fixtures/fan-out.mjs), flat.
Shows: one gateway sends each request to four services.
Parts (9 of at most 13): Gateway; Billing, Search, Audit, Notify; one connector to each.
Left out or folded because of the budget: nothing (4 targets, the limit is 6).
Focus (the one accent): Search, the service the walkthrough is about.
Motion: reveal, 4 steps of 1 connector; the still frame shows all four connectors.
Output: illustration file, light and dark capture reviewed.
Confirm, or tell me what to change.
```

After the owner confirms: set the fixture's `INPUTS` to the request's texts, run `build-all.mjs`, fix the inputs (never the audit) until it reports 0 findings, capture in light and dark.

## The concept step (object figures only)

Before any geometry:

1. Say what the figure sits beside, in one sentence.
2. Write three concepts, each in this form: "Object, hero part, because ..., how it appears, its one move." How it appears is its intro; its one move is how the hero answers a click.
3. Drop any concept that needs a caption to be understood.
4. Recommend one.

This is part of the plan message, not a second round of questions. A new, ambiguous commission gets one plan message and waits; work already authorized proceeds. Choose objects with [choosing the object](choosing-the-object.md), the hero with [the hero and its one move](hero-and-one-move.md) and write the assembly as a table ([the assembly table](assembly-table.md)) before building.

## The object figure plan message

```text
Plan: object figure.
Beside: <what the figure sits next to, one sentence>.
Concepts:
  1. <object>, hero <part>, because <reason>; <how it appears>; it <move>.
  2. ...
  3. ...
Recommended: <n>, because <one sentence>.
Parts (<n>, 8 to 12): <list, base first, hero last>.
Metaphor: <yes: what stands for what | no: the literal subject>.
Output: <illustration file (a figure model): a live figure in the line look (atlas-line/1), style <line | accent | dots | pencil | walls>, intro <stack | draw | none>; still in print | image asset: a still in the line look>; light and dark capture and the named frames reviewed.
Confirm, or tell me what to change.
```
