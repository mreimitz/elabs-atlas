# Doc hygiene

Load in `docs` mode and in a full audit. How to read `doc-hygiene.mjs`.

## The question this mode answers

Not "is this prose too long" — **"is this prose in the right place?"** Instruction context splits
into two classes and the whole analysis turns on the distinction:

- **`load: always`** — `CLAUDE.md`, `.claude/rules/**`. Paid on **every request of every session and
  every subagent**. A byte here is multiplied by tens of thousands.
- **`load: on-demand`** — `SKILL.md` files, skill references, command files. Paid only when
  invoked.

Most instruction bloat is not excess writing. It is correctly-written material sitting in the wrong
class.

## Do not recommend shortening by default

An instruction is wasteful only when its context cost exceeds its practical value, or when it is
duplicated elsewhere. A five-kilobyte rule that prevents one production defect a quarter is cheap.

**If the host repo's own docs say a rule was paid for — an incident, a defect that reached the
default branch, a near miss — that is evidence FOR keeping it loaded.** Cutting it is a regression
dressed as an optimisation. Look for that framing before proposing a single deletion.

What you *can* always propose is **relocation**: keep the rule always-loaded, move its evidence
on-demand.

## The four instruction-surface signals

These four read only the instruction surfaces (`CLAUDE.md`, `.claude/rules/**`, `SKILL.md` and
friends). The three after them read **every tracked markdown file in the repo**.

### 1. `duplicates` — the same passage in two files
Lexical, word-level shingles (reflowed prose defeats line-level diffing). `duplicatedWords` and
`estimatedTokensIfBothAlwaysLoaded` size it; `excerpt` makes it actionable.

Two always-loaded files sharing a passage is a straightforward `DOC-` finding: pick one home, link
from the other. A duplicate between an always-loaded file and an on-demand one is usually *fine* —
the on-demand copy is the reference.

**Limit:** two rules that say the same thing in different words are not detected. Absence of
duplicates is not absence of redundancy.

### 2. `staleCitations` — the dangerous one
A citation that no longer resolves is worse than a missing link, because a stale line number still
lands on **real text making a different point**. It reads as authoritative rather than broken.

Three classes, in descending severity:

| `problem` | Meaning |
| --- | --- |
| `line-out-of-range` | The file exists, the line does not. **Every other line citation into that file is now suspect** — say so in the finding. |
| `path-moved` | A file of that name exists elsewhere; `foundElsewhere` names it. Cheap, high-value fix. |
| `unresolved-path` | No such file anywhere. |

`likelyIntentional` flags citations whose surrounding text reads as deliberate — "deleted",
"no longer", "do not reintroduce" — or that point into another repository. **These are labelled,
not filtered**, because a suppressed finding cannot be argued with. Read the sentence before
filing one; the observation's `entries` already excludes them.

Intent is read at **three scopes**, because a disclaimer is written at whichever one its author
found natural:

| Scope | Catches |
| --- | --- |
| the 220-char window | "…was deleted; never reintroduce it" |
| the enclosing `#` section | a cross-repo disclaimer written ONCE above a table of twenty paths |
| the 40 chars in front | a per-citation qualifier — "wrapper `docs/CONSUMING.md` §7" |

The section scope was added after a measured failure: one sentence governed 19 citations and every
one of them was reported actionable. It is deliberately narrow (explicit statements that the paths
belong to another codebase) and it stops at the section boundary — a sibling section's citations are
unaffected, which is the over-suppression case the tests pin. A labelled citation also reports
`foundElsewhere: []`: once the doc has said the path lives in another repo, a same-basename hit here
is a coincidence, and offering it points the reader at unrelated code.

Resolution tries the citing file's directory, **every directory between it and the repo root**, the
repo root, and common source roots (`src`, `lib`, `app`, …) — docs routinely abbreviate `src/` away,
and a doc inside a self-contained subtree (a skill, a package) cites relative to that subtree's root.
A path whose first segment is ALL-CAPS and 3+ characters (`PLAN/STATUS.md`) is treated as a
**placeholder the caller substitutes**, not a path, and is not reported at all; `UI/` and `AI/` stay
covered. If `entryPoints`-style abbreviation is still producing noise, say so rather than filing 30
findings.

### 3. `density` — measurements per 100 words
Markers are numbers-with-units, dates, and commit SHAs. High density in an **always-loaded** file
means the file is carrying evidence, not rules — the exact split signal:

> keep the rule loaded · move the measurement to a linked reference · preserve section numbering so
> existing citations still resolve · say in the rule file where the evidence went.

Density in an on-demand file is not a finding. That is where evidence is supposed to live.

### 4. `toolEnforceable` — rules a formatter already applies
Only reported when a formatter config actually exists (`formatters` lists which). A prose rule about
quote style or indentation next to a `biome.json` is context spent restating something already
mechanically enforced. Low severity, trivial effort, real.

### Bonus: `overlappingHeadings`
The same heading in two always-loaded files. Not a defect by itself — a **place to look** for a
contradiction. The script cannot detect contradictions and does not claim to.

## The three work-tracking signals

A plan folder, a roadmap, a decision log and an issue ledger are all the same artefact: **a registry
of identified records with an index in front of it**. These three signals read that corpus. They
never judge the work — they judge whether the document still describes it.

### 5. `registryDefects` — the index and the bodies disagree
A file counts as a registry when **three or more `##`/`###` headings share one id family**
(`WP-3`, `D-1.2`, `AR-4-A`). Everything above the first id heading is the **index region**;
`indexStyle` says whether that region is a table, a list, anchors, or `none`.

Four defect kinds, all reported per file:

| Kind | What it means |
| --- | --- |
| `duplicateSections` | One id, two body sections. The anchor reaches only the first, so the second is invisible to every link — both line numbers are reported. |
| `bodyWithoutIndex` | A section the index never mentions. A bare prose mention of the id in the index region **suppresses** the accusation. |
| `indexWithoutBody` | An index row with no section. Reported only when at least **half** the rows do have bodies — below that the bodies live elsewhere and the whole file is a different shape. |
| `statusDrift` | The index row and the body's status region disagree **across classes** — one says open-class, the other closed-class. |

Two id rules that are easy to get wrong, and are pinned by tests: a dotted ordinal (`AR-1.1`) and a
letter suffix (`P0-A`) are **distinct ids**, never folded into their parent; and an id followed by a
letter, digit or hyphen (`P0-Answers`) is not an id at all.

`indexBodyCoverage` is the fraction of index rows that have bodies. Read it before filing anything:
a coverage of `0` with a table index usually means the bodies are in sibling files, not missing.

**Limits.** Index detection is **positional** — a registry whose index lives in another file is not
seen, and its sections then all look unindexed (the script says so in `notes`). The status
vocabulary is **closed**: open-class is open/active/pending/blocked/in progress/wip/todo/planned/
deferred, closed-class is resolved/done/closed/fixed/superseded/complete(d)/shipped/rejected/won't
fix. Same-class disagreement is never drift (`pending` vs `open` is not a defect), a hyphenated
compound is not a status word, and **the script reports the disagreement, never which side is
right** — both excerpts ship with the finding so a human decides.

### 5b. `distributedRegistries` — the index is here, the bodies are next door
Signal 5 is **positional**: it needs `## <ID>` bodies in the same file. The shape it cannot see is
the one a registry grows into once it outgrows one file — a short index of list items, each linking
to a sibling `ledger/<id>.md` that holds the evidence. This signal reads that shape.

A file qualifies when **three or more list rows in one id family** each link to a markdown file
**named for that row's id**. A link to the spec, the plan, or a neighbouring entry is not this row's
body, and is ignored — comparing against the wrong body invents drift.

| Kind | What it means |
| --- | --- |
| `duplicateRows` | One id, two index rows. A reader who stops at the first sees part of the record. |
| `missingBody` | The row links to a body file that is not a tracked markdown file. |
| `statusDrift` | The row and its body file disagree **across classes**. Both excerpts ship; the script never says which side is right. |

**Two things it deliberately refuses to read**, each one a measured false positive:

- **The checkbox.** A `[ ]` held open on purpose — the work is merged but the gate ran locally only —
  is a real, reasoned state in this corpus. Reading the box as the status reports it every run.
- **The whole row.** These rows run to thousands of characters and quote their own history back at
  themselves (*"the index line said `open` until…"*), so scanning the full text finds BOTH classes in
  nearly every row. The first version of this detector reported six drifts of which five were that.

What it reads instead: the row split on em-dashes into fields, skipping the id and the title, and the
**first field that lands in exactly one class**. A field carrying both is ambiguous by construction
and is passed over. The body side takes the first of the file's first 12 lines that announces itself
— leads with the id, with `status:`, or with a status word — and applies the same rule.

**Limit, and it is the interesting one:** that strictness buys precision with recall. An entry whose
status is stated only in a long unlabelled paragraph is skipped, and so is one whose declaration
field carries a quoted older status inside the first 160 characters. **A drift this signal does not
report is not thereby absent.** It is also blind to id families the shared id grammar does not match
(a two-letter prefix like `F-D1`), so a plan using those is simply not detected.

### 6. `stalePromises` — sentences that promised not to last
Purely informational places-to-look. The markers are lexical:

```
until … lands/ships/merges · temporary · delete me · will be removed
TODO: remove · placeholder · for now · stopgap
```

Matches inside **fenced** code blocks are skipped but **counted** (`skippedInCodeFences`) — an
example is not a promise, but a file with twenty of them is worth knowing about. Matches inside
**inline** code spans are kept and labelled `inCodeSpan`, because a promise about a flag usually
names the flag in backticks. An unterminated fence swallows the rest of the file; that is reported
as `unterminatedFence` rather than silently changing the count.

**Limit:** nothing here knows whether the awaited thing already happened — that is exactly the human
step. And the dominant false positive is real: UI copy describing the grey hint text inside an empty
input field matches one of the markers above and means nothing at all. Read the line before filing.

### 7. `orphanDocs` — markdown nothing points at
Islands only: **inbound 0 AND outbound 0** over the markdown-to-markdown link graph (inline links,
reference-style definitions, `#anchor` suffixes stripped).

Two neighbouring classes are reported as context, not as findings:

- `unlinkedHubs` — nothing links in, but the file links out. It is part of the graph.
- `citedByPathOnly` — no link, but another doc names its path in prose. Needs at least one directory
  segment to be recognised, and may abbreviate to the last two.

Excluded by convention, with counts: any `README.md`, root conventional files (CHANGELOG,
CONTRIBUTING, LICENSE, CODE_OF_CONDUCT, SECURITY), and tool-loaded surfaces (`.claude/**`, any
`SKILL.md`, `CLAUDE.md`, `AGENTS.md`). An excluded file's **outbound** links still count toward
everyone else's inbound.

**Limit:** the graph is markdown-to-markdown only. A doc linked from source, a script, a tool config
or an external site looks unlinked. **The remediation is to link it from an index, never to delete
it** — unlinked is not thereby stale.

## Turning observations into findings

| Observation | Finding shape |
| --- | --- |
| `DOC.totals` | Context for other findings. A finding on its own only with usage data to size it. |
| `DOC.duplication` | `frequency: per-request` when both files are always-loaded. Impact = the duplicated tokens. |
| `DOC.stale-citations` | Use `actionable`, not `total`. `line-out-of-range` is its own higher-severity finding. |
| `DOC.evidence-density` | The relocation finding. `estimated_impact` = the bytes that would move, labelled as an estimate. |
| `DOC.tool-enforceable` | `low` severity, `trivial` effort. Name the formatter that already enforces it. |
| `DOC.overlapping-headings` | `informational`, `confidence: low`. Frame as "check these for contradiction", never as "these contradict". |
| `DOC.registry-integrity` | One finding per file, not per defect — the fix is one pass over that registry. `duplicateSections` is the highest-confidence member; `statusDrift` is `confidence: medium` and must quote both excerpts. |
| `DOC.distributed-registry-integrity` | Same shape, one finding per index file. Its `statusDrift` is **precision-first**: state in `limitations` that a clean result is not proof of no drift. |
| `DOC.stale-promises` | `informational`, `confidence: low`. "N places to check", never "N stale promises". Never propose a bulk edit off this signal. |
| `DOC.orphan-docs` | `informational`. The remediation is **link or archive**, never delete. If islands are a large fraction of `totals.considered`, that is one finding about a missing index, not forty findings about forty files. |

**Findings in this group cluster.** When `DOC.registry-integrity`, `DOC.orphan-docs` and
`DOC.stale-promises` all fire over the same folder, the answer is a reorganisation, not a list of
edits — load `doc-reorg.md` and propose the ordered sequence instead.

## Limits — state these in every `DOC-` finding

- Duplication is lexical only.
- Contradictions are not detected at all.
- Whether a rule earns its cost is a judgement no script makes; if the finding depends on that
  judgement, say whose judgement it is.
- Token figures are `chars / 4` **estimates**. Label them every time.
- Registry index detection is **positional**; the status vocabulary is **closed** and cannot know
  which side of a disagreement is authoritative.
- The distributed-registry pass is tuned for **precision over recall** — a clean run is not proof
  that index and bodies agree.
- Promise markers are **lexical**.
- The orphan link graph is **markdown-to-markdown only**.
