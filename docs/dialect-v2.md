# Architecture diagram dialect v2 — reference

Dialect v2 is v1 (`docs/dialect-v1.md`, itself v0 plus a delta) plus one root key, `kind`,
which says what a diagram is. This file documents only that delta; read the v0 and v1
references first. Code: `src/spec/dialect/` (React-free). Fixtures:
`src/spec/dialect/__fixtures__/`, checked live at `#dev/spec-check`.

## 1. What v2 adds

| Key    | Where | Type                                                                       | Default        | Example          |
| ------ | ----- | -------------------------------------------------------------------------- | -------------- | ---------------- |
| `kind` | root  | enum: `architecture`, `marketecture`, `process`, `sequence`, `erd`, `tree` | `architecture` | `kind: sequence` |

```yaml
# yaml-language-server: $schema=./schema/arch-diagram.v2.schema.json
diagram: "2"
kind: architecture
title: Lakehouse on AWS
```

One kind per file, and only a `diagram: "2"` file reads `kind`. A v2 file that writes no `kind`
is an architecture diagram. v0 and v1 files never read it (§3), so every v0 and v1 file means
exactly what it meant before. Nothing is added to the parsed document or the compiled FlowSpec
for a file without `kind`: the AST and the FlowSpec carry a `kind` property only when a v2 file
writes a valid one. Code reads the kind through `diagramKind(astOrSpec)`
(`src/spec/dialect/types.ts`), which returns `architecture` when it is absent.

All six kinds are implemented (`IMPLEMENTED_KINDS`): `architecture`, `sequence` (§7, DG-92),
`marketecture` (§8, DG-93), `process` (§9, DG-94), `erd` (§10, DG-95), and `tree` (§11, DG-96).
Each kind compiles its own vocabulary and uses its corresponding layout.

### Connection protocols (all kinds)

Every connection type accepts `protocol` and `protocolRef`, with `secure` for security metadata
(`security` on sequence messages). `protocolRef` names a
catalog entry or workspace diagram (`ws/<path>`), as `docs/dialect-v1.md` describes, for example
`catalog/generic/protocols/web/https`. A workspace diagram shows its identity and card on the chip
in every kind.
Explicit `protocol` text wins, including ports, versions and an empty string; without it, the
catalog display label is used. `label` remains relationship text. `secure` accepts `tls`, `vpn`,
`private-link`, `sso`, or `none`; sequence messages use their existing `security` field instead.
The protocol icon replaces a security glyph while security remains available in accessible
text and details. The existing compact chip opens the same catalog details by hover or keyboard
focus, with Escape dismissal. Opening details does not affect layout.

| Diagram kind | Where to write the protocol fields                                                             |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Architecture | Each `flows` entry                                                                             |
| Sequence     | Each `messages` entry                                                                          |
| Marketecture | Each `arrows` entry                                                                            |
| Process      | Each `next` entry; on an `annotation` step, the fields apply to each association named by `at` |
| ERD          | Each `relations` entry; cardinality and identifying metadata remain independent                |
| Tree         | On a child node alongside `linkLabel`, describing its incoming connection; each `cross` entry  |

A tree root has no incoming connection and rejects these incoming-link fields. Process step
protocol fields are only valid on annotations; regular steps use their `next` connections.
References with neither a `catalog/` nor a `ws/` root are `bad-ref`, and missing catalog entries or
workspace diagrams are `ref-missing`; an unreadable workspace diagram is `ref-invalid`. Any catalog
entry is accepted. Catalog `usableIn` limits node placement
only: it does not prevent an existing protocol from being used on connections in any kind.

These references join node references in managed dependency discovery. Saved revisions,
publications, previews and offline HTML use the selected immutable catalog metadata, including
protocol identity, description, documentation and icons. Without protocol fields, each kind's
existing connection behavior remains unchanged. See the full [protocol reference contract](dialect-v1.md#protocol-catalog-references).

## 2. Keys a kind rejects

Some root keys have no meaning for some kinds. Writing one is a `not-for-kind` error on the key,
and its value is not read at all, a list included (the default applies, as for any value with an
error). One table (`NOT_FOR_KIND` in `types.ts`) drives the validator, the v2 schema branches and
the editor's completions.

| Kind           | Rejected root keys                                                     | Why                                                                                                 |
| -------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `architecture` | none                                                                   |                                                                                                     |
| `marketecture` | `zones`, `nodes`, `flows`, `direction`, `nodeStyle`, `visual`          | a composed layout has no flow axis; a marketecture draws regions, tiles and arrows (§8)             |
| `process`      | `zones`, `nodes`, `flows`, `nodeStyle`, `visual`, `items`              | a process is lanes, phases, steps and next edges (§9); it keeps `direction`, its flow axis          |
| `sequence`     | `zones`, `nodes`, `flows`, `direction`, `nodeStyle`, `visual`, `items` | time always runs down the lifelines; a sequence draws participants and messages (§7)                |
| `erd`          | `zones`, `nodes`, `flows`, `nodeStyle`, `visual`, `items`              | an erd is schemas, entities, views and relations (§10); it keeps `direction`, its layered axis      |
| `tree`         | `zones`, `flows`, `nodeStyle`, `visual`, `items`                       | a tree is nested nodes and cross links (§11); `nodes` is its own key and `direction` its depth axis |

A key a kind does not reject keeps its architecture meaning, except where the kind's own section
gives it another shape (`notes` in a sequence, §7.4; `notes` and story targets name marketecture ids, §8,
and process ids, §9; a process's `direction` defaults to `TB`, §9; `notes` and story targets name
erd ids, §10; `nodes`, `notes` and story targets are tree ids, §11).

## 3. The version rule

Local authoring reads `diagram:` `"0"`, `"1"` and `"2"` (`AUTHORING_READ_VERSIONS`). The app
still **writes** `"1"` (`DIALECT_VERSION`) for every new file; `"2"` is written only on request,
by the upgrade below. Opening or saving never rewrites a version.

**v0 and v1 files never read `kind`.** They are checked with the v1 root definition exactly as
before: a root `kind:` in a `diagram: "0"` or `"1"` file is the `unknown-prop` warning
`"kind" is not a prop of Diagram.`, with no `kind` in the AST or FlowSpec and no
`not-for-kind` or `kind-not-implemented`. Only `diagram: "2"` makes `kind` a key.

The managed platform engine reads `"0"`, `"1"` and `"2"` (DG-103): its `READ_VERSIONS` profile
follows local authoring, so a valid `diagram: "2"` document is supported and publishable there.
The platform still writes dialect `"1"` (`DIALECT_VERSION`), and v0 and v1 documents behave
exactly as before, diagnostics included. The platform's upgrade preview calls the default
`upgradeText(text)`, whose profile is unchanged: a `diagram: "2"` document is
`unsupported-version` there and is never rewritten.

```sh
# Opt in to v2: diagram "2" and, when the file writes no kind, kind: architecture on the line
# after diagram: (a v0/v1 schema modeline on line 1 is pointed at the v2 schema). Every file
# is recompiled first; a file whose drawing would change is not written. --dry-run reports
# without writing. Not combined with --ref-first.
pnpm dialect:upgrade --kind [--dry-run] [file-or-folder …]
```

Without `--kind`, the upgrade is the v0 to v1 step from `docs/dialect-v1.md` §3; locally (the
script and `#dev/spec-check` pass `upgradeText(text, { authoring: true })`) a v2 file is
reported `unchanged (2)` and never downgraded. A v0/v1 file with a stray root `kind:` is
upgraded only when v2 draws it the same apart from that warning (`kind: architecture`);
otherwise it is refused with "the migration would have drawn a node differently". Comments and layout outside the touched lines stay
byte for byte (`write-back.ts`'s source-map splice).

## 4. New issue codes

Same rules as v0 (`docs/dialect-v0.md` §10).

| Code                   | Severity | Message (template)                                                                                               | Fixture @ line:col                                                                            |
| ---------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `not-for-kind`         | error    | `"<key>" does not apply to a <kind> diagram; remove it.` (on the key)                                            | `invalid-direction-on-sequence.yaml` @ 4:1                                                    |
| `kind-not-implemented` | warning  | `The <kind> kind is not implemented yet; this diagram is drawn from its shared keys as an architecture diagram.` | on `kind` (2:7 in `scripts/tests/dialect-kind.test.mjs`); no fixture since `sequence` shipped |

An unknown kind is the existing `not-in-enum` error on the value, with the nearest kind as a
quick fix when one is close: `"kind" must be one of … Did you mean "sequence"?`
(`invalid-kind-unknown.yaml` @ 3:7, `suggestion: sequence`). `valid-kind-default.yaml` (v2
without `kind`) and `valid-kind-architecture.yaml` produce no issue. `unsupported-version`
keeps its v1 text byte for byte, `Dialect <value as JSON> is not supported; this app reads
dialects "0" and "1".`, because the managed engine shares it;
`issue-unsupported-version.yaml` now says `diagram: "99"`. `not-for-kind`,
`kind-not-implemented` and the `kind` enum error can only come from `diagram: "2"` files.

## 5. Schema

`schema/arch-diagram.v2.schema.json` is generated with the v1 file, from the same source
(never hand-edit it); `schema/arch-diagram.v1.schema.json` and the frozen v0 file stay byte
for byte:

```sh
pnpm schema:build
# → arch-diagram.v1.schema.json: 8 $defs
# → arch-diagram.v2.schema.json: 115 $defs (33 shared + ten sequence, §7.7, + fourteen marketecture, §8.7,
#   + thirteen process, §9.7, + nine tree, + seventeen erd, §10.8, + nineteen illustration)
```

The v2 root is one flat `oneOf`, discriminated first by `diagram:` and then by `kind`
(`additionalProperties: false` in every branch):

- the legacy branch: `diagram: "0"` or `"1"`, the v1 root keys plus `brand` and no `kind`, so a
  file that is valid against the v1 schema is valid here and a `kind` beside it is rejected;
- one branch per kind, each requiring `diagram: "2"` (`$defs/kindDiagram`): `architecture`
  with `kind` optional, every other kind requiring its own `kind` value, each listing the v1
  root keys minus that kind's rejected keys.

The root key schemas are written once under `$defs` (`rootTitle`, `rootZones`, …); the flow and
style `$defs` are v1's, and so are the zone and node ones but for `fill`, which also takes a custom
colour (§8.12.1). Every branch takes `brand`, written as a pattern property. The v1 schema does not
list `brand`: Atlas reads it in a v0/v1 file, a check against that schema alone refuses it. Neither
schema can say that a custom colour needs `brand: off`; Atlas's own check does.

The in-app editor keeps the v1 schema for a v0/v1 file, so it never offers `kind` there. In a
`diagram: "2"` file it completes from the branch of the file's `kind` (architecture when it is
absent or unknown). It derives that branch from the v1 schema and the same table rather than
importing the v2 file, which the managed image's build context does not carry;
`scripts/tests/dialect-kind.test.mjs` keeps the two equal.

Check files with an external validator, as for v1:

```sh
pnpm dlx ajv-cli@5 validate --spec=draft2020 --strict=true -s schema/arch-diagram.v2.schema.json -d "src/spec/dialect/__fixtures__/valid-*.yaml"
```

## 6. Compatibility

- The managed platform's diagnostic-code list does not include `not-for-kind` or
  `kind-not-implemented`, so its projection drops them; that is acceptable only because those
  codes come solely from `diagram: "2"` files, which the platform reports `unsupported`.
- `scripts/tests/dialect-kind-baseline.test.mjs` compares the AST, FlowSpec, view and full issue
  list (code, severity, path, message, range) of every committed workspace example, template
  and component (frozen copies under `scripts/fixtures/kind-baseline/corpus/`, resolved against
  a frozen catalog extract), every dialect fixture and five probes (`probes/`: v0/v1 files with
  a root `kind`, v2 without `kind`, `diagram: "99"`) with `compile.json`, captured from the
  pre-v2 code. `node scripts/kind-baseline.mjs` checks and names what changed; `--update`
  rewrites it and refuses when `CI` is set. The only recorded differences are
  `diagram: "2"` inputs: the five the pre-v2 code rejected, DG-92's six sequence fixtures (new
  inputs), `invalid-direction-on-sequence.yaml`, whose `nodes` is `not-for-kind` since DG-92, and
  DG-93's eight marketecture fixtures and DG-94's eight process fixtures (new inputs, in
  `compile.json` and `managed.json`). DG-94 also rewords one marketecture message, the arrow-sugar
  hint in `invalid-marketecture-arrows.yaml` (§9.4). Through the edge-sugar reader the three kinds
  share, DG-94 changes sequence and marketecture in three more ways no fixture covers: a quoted
  entry with a label and a plain entry with no space after the colon get their own hints instead
  of the generic one, and a number or boolean label keeps its text as written (`2.0`, not `2`).
  This holds in the map and object forms as well, so `label: 2.0` on a sequence message or a
  marketecture arrow, which was `wrong-type` ("must be a string") before DG-94, is now accepted
  input (a label of any other type, such as a list, is `wrong-type`: "must be text (a string,
  number or boolean)"). In the key tables, `text` for an edge `label` means exactly that: a string,
  number or boolean, read as written.
  The layout snapshot (`scripts/layout-baseline.mjs`) covers architecture inputs only; a fixture
  of another kind is left out of it.
- `scripts/tests/dialect-kind-managed.test.mjs` builds the managed engine and compares its
  inspection (status, ok, canPublish, supported, dialect version, issue code/severity/message)
  and default upgrade result for the same inputs with `managed.json`, captured from the pre-v2
  engine (`scripts/kind-managed-baseline.mjs`). Only a `diagram: "2"` file may report different
  issues, and it must stay `unsupported` and unpublishable.

## 7. The sequence kind (DG-92)

A `diagram: "2"`, `kind: sequence` file draws participants (lifelines), messages in time order,
combined fragments and notes. It reads four root keys of its own and rejects the architecture
keys (§2). Every other file treats `participants`, `messages` and `fragments` as before (an
`unknown-prop` warning) and never gets a `sequence` in its AST. Code:
`src/spec/dialect/normalize-sequence.ts`, `validate-sequence.ts`; the scene compiler
`src/spec/compile/compile-sequence.ts`; the scene and layout contract
`src/spec/flow-spec/sequence.ts`.

What ships (DG-92): `IMPLEMENTED_KINDS` includes `sequence`, so `compilesAsSequence` in
`src/spec/check-text.ts` (the one switch) sends the file through `compileSequence`, and the
`sequence` layout family (`src/layout/families/sequence.ts`) draws it on the canvas, in the live
view and in the published offline viewer, with the badge
"Sequence diagram". A `story` steps through messages and participants (§7.8). A published file
keeps its sequence notes (§7.9). The Create dialog offers Sequence, with the starters in
`workspace/starters/sequence/` (Blank, Request and response, HTTPS handshake, OAuth 2.0
authorization code) or a built-in blank when the Blank file is missing. Participants can be dragged into a new order on the canvas (§7.1). Not yet: the Full and
Compact lenses, the message-kind legend and export sheet paging.

```yaml
diagram: "2"
kind: sequence
title: HTTPS with session resumption
participants:
  - { id: client, title: Browser, type: actor }
  - { id: server, title: Web server }
messages:
  - client -> server: ClientHello
  - id: full
    from: server
    to: client
    label: ServerHello, Certificate
    kind: return
    protocol: TLS 1.3
fragments:
  - type: alt
    title: ticket valid
    from: 1
    to: full
    else:
      - { at: full, title: no ticket }
notes:
  - { at: [client, server], text: TLS 1.3 handshake, after: 1 }
```

Shared root keys keep their meaning: `title`, `description`, `documentation`, `theme`, `style`,
`legend`, `layout`, `styles`, `component`, `story`. A story step's `targets` name participant and
message ids, and a callout's `at` names a participant (§7.6). Under `layout: manual` the layout may
only reorder participants; no position is ever read or written.

### 7.1 `participants`

| Key      | Type                                                                          | Default                      |
| -------- | ----------------------------------------------------------------------------- | ---------------------------- |
| `id`     | id (required; the v0 id grammar)                                              |                              |
| `title`  | string                                                                        | the catalog label, else `id` |
| `type`   | enum: `actor`, `system`, `service`, `boundary`, `control`, `database`         | `service` (or from `ref`)    |
| `ref`    | `catalog/<vendor>/…/<entry>` or `ws/<folder>/…/<file name>`                   |                              |
| `icon`   | `vendor/name`                                                                 | the catalog entry's icon     |
| `expand` | boolean; only beside a `ws/` ref: `true` draws the diagram in a frame (§8.10) | `false`                      |

The list order is the column order, left to right. Without `participants`, every participant a
message names is inferred, in order of first appearance (`from` before `to`), with its id as title.
With `participants` (even `[]`), a message or note naming an unlisted id is `unknown-participant`.
A catalog `ref` supplies the title and icon the participant does not write, and its type when the
entry is an `actor` (`actor`) or a `datastore` (`database`); a missing entry is `ref-missing`, as
on a node. A `ws/` ref is a drill-in (DG-93 D4b, section 8.10): it supplies no title or icon, and
the participant opens the referenced document of any kind. With `expand: true` beside it
(DG-116) the participant's header grows into a frame that draws that diagram read-only, its
column widens to the frame and its lifeline starts below it; messages stay on the lifeline
(§8.10). `expand` without a `ws/` ref is `expand-not-diagram`.

**Reordering.** In edit mode a participant header can be dragged sideways (a line shows where it
will land), or moved one place with Alt+← / Alt+→ on the focused participant. Under
`layout: manual` the drop writes the new order and nothing else; under auto layout Atlas first asks
"Switch to manual layout?", and "Switch to manual" writes `layout: manual` and the order in one
undoable edit. With `participants:` written, its entries swap places (each keeps its exact text,
comments, style and line endings). With participants inferred, a `participants:` list of
`- id: x` entries is inserted before `messages:`: that list is the only way to record an order, so
after the first reorder the participants are authored. No position, `x` or coordinate key is ever
written; an order that is not a permutation of the participants, or text that does not parse, is
refused and the file is left untouched (`src/spec/dialect/sequence-edit.ts`). Read-only views never
reorder.

### 7.2 `messages`

Top to bottom; a message's 1-based position is how fragments and notes may name it.

| Written                       | Kind      |
| ----------------------------- | --------- |
| `a -> b: label` (or `a -> b`) | `sync`    |
| `a ->> b: label`              | `async`   |
| `a --> b: label`              | `return`  |
| `a -> a: label`               | `self`    |
| map form with `kind: create`  | `create`  |
| map form with `kind: destroy` | `destroy` |

The ends are participant ids (never dotted). Spaces around the arrow are optional, and an id
never ends in `-`, so `a-->b` reads as `a`, `-->`, `b`. As with flows, the sugar is a list
item's string (`- a -> b`) or its single key; the key's value is the label, empty, or a mapping
of the other message keys (no `from`/`to`; `kind` only after `->`). The map form is
`{ id?, from, to, label, kind, protocol, protocolRef, security, step }`:

| Key           | Type                                                                                                                  | Default                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `id`          | id; shares one id space with the participants                                                                         |                                           |
| `from`/`to`   | participant id (required)                                                                                             |                                           |
| `label`       | text                                                                                                                  |                                           |
| `kind`        | enum: `sync`, `async`, `return`, `self`, `create`, `destroy`                                                          | `self` when `from == to`, else `sync`     |
| `protocol`    | string (the architecture flow's mono chip)                                                                            |                                           |
| `protocolRef` | catalog entry or workspace diagram (`ws/<path>`); compact icon and existing catalog details, as on architecture flows | catalog label supplies omitted `protocol` |
| `security`    | enum: `tls`, `vpn`, `private-link`, `sso`, `none` (the flow's `secure` chip)                                          |                                           |
| `step`        | integer ≥ 1 (a duplicate is `duplicate-step`)                                                                         |                                           |

A message from a participant to itself is a self message, and only that is: `kind: self` with two
different ends, or another kind (written, or from `->>`/`-->`) with equal ends, is `self-message`.

### 7.3 `fragments`

| Key         | Type                                                              | Default |
| ----------- | ----------------------------------------------------------------- | ------- |
| `type`      | enum: `alt`, `opt`, `loop`, `par`, `break`, `critical` (required) |         |
| `title`     | string: the first operand's guard or label                        |         |
| `from`      | message id or 1-based position (required)                         |         |
| `to`        | message id or 1-based position                                    | `from`  |
| `else`      | list of `{ at, title? }`: further alternatives (`alt` only)       |         |
| `and`       | list of `{ at, title? }`: further parallel branches (`par` only)  |         |
| `fragments` | nested fragments                                                  |         |

Range rules: positions are **1-based** (the first message is 1) and ranges are inclusive. A
reference to no message (an unknown id, or a position past the last message) is
`unknown-message`; `to` before `from` is `fragment-range`; a nested fragment must lie within its
parent's range (`fragment-nesting`). Sibling fragments may overlap.

Operands (owner decision 2026-10-04, following Mermaid): an `alt` lists its further
alternatives under `else`, a `par` its further parallel branches under `and`. Both lists have the
same entries: each names the first message of the next operand (a dashed separator is drawn above
it) and, optionally, its guard. The fragment's own `title` is the first operand's guard, so a
two-way `alt` needs exactly one `else` entry and a two-branch `par` exactly one `and` entry. Every
`at` must lie after `from` and at or before `to`, in ascending order (`fragment-range`
otherwise).

```yaml
fragments:
  - type: alt
    title: ticket valid
    from: hello
    to: 10
    else:
      - { at: full, title: no ticket }
  - type: par
    title: fetch profile
    from: 11
    to: 14
    and:
      - { at: 13, title: fetch orders }
```

The wrong key is `bad-fragment`, on the key, and its value is not read: `else` on a `par` suggests
`and`, `and` on an `alt` suggests `else` (the issue's `suggestion` is the key to write). On any
other type either key is `bad-fragment` without a suggestion: those fragments have one operand.
The compiler merges both into one list, `SeqFragmentData.branches`.

### 7.4 `notes`

| Key     | Type                                                | Default                     |
| ------- | --------------------------------------------------- | --------------------------- |
| `at`    | participant id, or a list of exactly two (required) |                             |
| `side`  | enum: `over`, `left`, `right`                       | `right`; `over` for two ids |
| `text`  | string (required)                                   |                             |
| `after` | message id or 1-based position                      | above the first message     |

A note on two participants is drawn over both; another `side` there is `bad-note`. `after` places
the note below that message (an unknown one is `unknown-message`). In a sequence file `notes`
has this shape instead of the architecture `{ at, text }`.

### 7.5 What the compiler produces

`compileSequence` turns the AST into a FlowSpec with `kind: sequence` and one node per
participant (`seq/participant`, id = the participant id), fragment (`seq/fragment`, `frag:<n>`
in pre-order) and note (`seq/note`, `note:<n>`), one edge per message (`seq/message`, id = the
message `id`, else `msg:<n>`), plus the activation bars paired from sync/return messages. All
indices in the scene are 0-based. The full field list and the layout output contract are the type
comments of `src/spec/flow-spec/sequence.ts`.

### 7.6 Issue codes

| Code                  | Severity | Message (template)                                                                                                                                                                                 | Fixture @ line:col                                 |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `bad-message`         | error    | `Message "<text>" is not a message; write "a -> b" (sync), "a ->> b" (async) or "a --> b" (return); …`                                                                                             |                                                    |
| `self-message`        | error    | `"<a>" sends this message to itself, which makes it a self message, not <kind>. …` / `A self message goes from a participant to itself; …`                                                         | `invalid-sequence-arch-keys.yaml` @ 17:5           |
| `unknown-participant` | error    | `No participant has the id "<id>"; add it to "participants" or fix the name. Did you mean "<id>"?` (`suggestion`)                                                                                  | `invalid-sequence-unknown-participant.yaml` @ 8:15 |
| `unknown-message`     | error    | `No message has the id "<id>".` / `There is no message <n>; this diagram has <count> messages (the first is 1).`                                                                                   | `invalid-sequence-fragment-range.yaml` @ 14:9      |
| `fragment-range`      | error    | `"to" is message <n>, before "from" message <m>; …` / operand start outside or out of order                                                                                                        | `invalid-sequence-fragment-range.yaml` @ 11:9      |
| `fragment-nesting`    | error    | `This <type> fragment spans messages <a>–<b>, outside its enclosing <type> fragment (messages <c>–<d>); …`                                                                                         | `invalid-sequence-fragment-range.yaml` @ 19:9      |
| `bad-fragment`        | error    | `A par fragment lists its parallel branches under "and"; … Rename "else" to "and".` (on the key; `suggestion: and`) / the alt mirror (`suggestion: else`) / `A <type> fragment has one operand; …` | `invalid-sequence-else-on-par.yaml` @ 12:5         |
| `bad-note`            | error    | `A note on two participants is drawn over both; …`                                                                                                                                                 |                                                    |

`duplicate-id`, `bad-id`, `bad-ref`, `ref-missing`, `unknown-icon`, `duplicate-step` and
`unknown-story-target` keep their v0/v1 meaning on participants, messages and story steps.
`invalid-sequence-arch-keys.yaml` pins `not-for-kind` on all six rejected keys;
`invalid-sequence-else-on-par.yaml` pins both wrong operand keys (12:5 and 17:5, with their
suggestions) and an `else` on a `loop` (21:5). `valid-sequence-min.yaml` and
`valid-sequence-full.yaml` (every message kind, nested fragments, an `alt` with an `else`, a `par`
with an `and`, notes, a story) carry no issue.

### 7.7 Schema and editor

The `sequence` branch of `schema/arch-diagram.v2.schema.json` lists the shared keys plus
`participants`, `messages`, `fragments` and the sequence `notes`, and leaves out the six rejected
keys (`additionalProperties: false`). Its `$defs` are `seqParticipant`, `seqMessageItem`,
`seqMessageObject`, `seqMessageShorthandValue`, `seqFragment` (recursive), `seqNote` and the four
`rootSequence*` lists, generated by `sequenceSchemas()` in `src/spec/dialect/schema.ts`.
`seqFragment` also forbids `else` unless `type` is `alt` and `and` unless it is `par` (an
`allOf` of `if`/`then`). The editor completes a sequence file from the same function, so it
offers the sequence keys there and nowhere else; inside a fragment it offers only that type's
operand key (`else` on an alt, `and` on a par, neither otherwise). The v0 and v1 schema files are
unchanged.

### 7.8 Stories over messages

A `story` in a sequence file is the shared `story` key. Each step lights the messages and
participants it names, in written order, and dims the rest; a message target also lights its two
participants, and a callout pins a participant. The camera frames the rows of the step messages
(arrow, label, self loop), not the full height of the lifelines; a callout pin stands on its
lifeline just above those rows. Without a `story`, the messages that carry `step:` form the
walk-through, one step per number in ascending order, as flows do in an architecture file. Code:
`src/story/sequence-story.ts`.

### 7.9 Publishing

The offline viewer draws a sequence file exactly as the canvas does, notes included (owner
decision 2026-10-04: a sequence note is part of the picture). The publisher keeps the sequence keys
with their public fields only: `participants` (`id`, `title`, `type`, `ref`, `icon`), `messages`
(every written form; `id`, `from`, `to`, `label`, `kind`, `protocol`, `protocolRef`, `security`, `step`),
`fragments` (`type`, `title`, `from`, `to`, `else`, `and`, nested `fragments`; operands `at`,
`title`) and `notes` (`at`, `side`, `text`, `after`). A participant `ws/` ref is left out: it supplies
nothing to the picture yet (§7.1), and kept it would name a file the snapshot does not embed; a
`catalog/` ref stays, with its entry embedded. An architecture file keeps today's rule: its
notes and metrics stay out. The viewer shows no Technical/Visual switch for a sequence. Code:
`src/viewer/manifest.ts`.

## 8. The marketecture kind (DG-93)

A `diagram: "2"`, `kind: marketecture` file draws a slide-style box model: nested regions
(panels, bands, columns, rows, grids, stacks, hubs) holding tiles, captions and badges, with
optional arrows. It reads three root keys of its own, `regions`, `arrows` and `items` (§8.11), and
rejects the architecture keys (§2). Every other file treats `regions` and `arrows` as before (an
`unknown-prop` warning; `items` is `not-for-kind` in a process, sequence, erd or tree file) and never gets a `marketecture` in its AST. Code:
`src/spec/dialect/normalize-marketecture.ts`, `validate-marketecture.ts`; the scene compiler
`src/spec/compile/compile-marketecture.ts`; the scene contract
`src/spec/flow-spec/marketecture.ts`. The values are the `lane-grid` layout family's own
(`src/layout/families/lane-grid-model.ts`), one to one.

What ships (DG-93): the vocabulary, its diagnostics, the schema branch, completions and the
scene compiler (D2a), and drawing (D2b1): `IMPLEMENTED_KINDS` includes `marketecture`, so
`compilesAsMarketecture` in `src/spec/check-text.ts` (the one switch) sends the file through
`compileMarketecture`, and the `lane-grid` layout family draws it on the canvas, in the live view
and in the published offline viewer, with the Slide and Canvas lenses and a 16:9 export. A
marketecture file gets no `kind-not-implemented` warning. Manual layout is §8.9, drill-in
references §8.10.

```yaml
diagram: "2"
kind: marketecture
title: Analytics platform
regions:
  - id: outcomes
    type: row
    connector: chevron
    children:
      - id: analyze
        type: column
        title: Analyze
        children:
          - ref: catalog/connectivity/data-warehouse
            size: bullet
          - Visual discovery
      - id: act
        type: column
        title: Act
        children:
          - {
              label: Alerts,
              size: card,
              caption: A message when a number moves.,
              badges: [new],
            }
  - id: foundation
    type: band
    title: AI foundation
    children:
      - ref: catalog/connectivity/data-lake
      - text: Shared by every capability above.
      - badge: Governed
arrows:
  - foundation -> outcomes: powers
```

Shared root keys keep their meaning: `title`, `description`, `documentation`, `theme`, `style`,
`legend`, `layout`, `styles`, `component`, `notes`, `story`. A note's `at` and a story callout's
`at` name a region, tile, caption or badge; a story step's `targets` may also name an arrow
(§8.6). Under `layout: manual` the layout may only reorder children within a region and change
weights (owner decision 2026-10-04); no position is ever read or written.

### 8.1 `regions` and `children`

`regions` lists the slide's top-level regions, top to bottom; they stack inside the file's root
(an invisible vertical `stack`). It holds regions only: a tile, caption or badge there is a
`misplaced-item` error. A region nests whatever its `children` list holds, in order. An entry in
`children` is told apart by its keys, as a zone is told from a node:

| Entry   | Decided by                                                                                                    | Written                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| region  | any of `type`, `title`, `direction`, `gap`, `padding`, `align`, `justify`, `columns`, `connector`, `children` | `- type: grid` …                                               |
| tile    | any of `label`, `caption`, `size`, `badges`, `members`, or none of the other kinds' keys (`- ref: …`)         | `- label: Apps`, `- ref: catalog/…`, or a bare string `- Apps` |
| caption | `text`                                                                                                        | `- text: One sentence.`                                        |
| badge   | `badge`                                                                                                       | `- badge: New`                                                 |

`id`, `icon`, `ref`, `expand`, `weight`, `slot` and `span` are shared and decide nothing. `role` (a
region's) and `emphasis` (a tile's) decide nothing either: on the wrong entry each is a
`not-for-element` error on the key, and the value is not used (DG-121). An entry with keys of two
kinds is `ambiguous-entry`. Region keys:

| Key              | Type                                                                          | Default                     |
| ---------------- | ----------------------------------------------------------------------------- | --------------------------- |
| `type`           | enum: `panel`, `band`, `column`, `row`, `grid`, `stack`, `hub`                | required                    |
| `role`           | enum: `layer`, `pillar`, `platform`, `foundation`, `hub`, `aside`             | none (§8.1.1)               |
| `id`             | id                                                                            | derived (§8.5)              |
| `title`          | string (header band)                                                          | none; a `ref` supplies it   |
| `icon`           | `vendor/name` (header icon)                                                   | none; a `ref` supplies it   |
| `ref`            | `catalog/…` or `ws/…`                                                         | none                        |
| `expand`         | boolean; only beside a `ws/` ref: `true` draws the diagram in a frame (§8.10) | `false`                     |
| `direction`      | enum: `row` (left to right), `column` (top to bottom)                         | by type                     |
| `gap`            | number, 0–400 px                                                              | by type                     |
| `padding`        | number, or `{ top, right, bottom, left }`, 0–400 px each                      | by type                     |
| `align`          | enum: `start`, `center`, `end`, `stretch` (cross axis)                        | by type                     |
| `justify`        | enum: `start`, `center`, `end`, `between` (spare main axis)                   | `start` (`center` on a hub) |
| `weight`         | number ≥ 0 (share of the parent's main axis)                                  | own size                    |
| `slot`           | integer ≥ 0 (shared row across sibling columns)                               | none                        |
| `span`           | integer 1–12 (cells of its band or grid the entry takes)                      | 1                           |
| `columns`        | integer 1–12, **grid only**                                                   | 3                           |
| `connector`      | `chevron`, **horizontal row only**                                            | none                        |
| `fill`           | a theme fill name (§8.12)                                                     | none (today's look)         |
| `outline`        | enum: `solid`, `dashed` (§8.12)                                               | none                        |
| `titlePlacement` | enum: `header`, `cell` (§8.1.3)                                               | `header` (today's look)     |
| `titleFill`      | a theme fill name, the title cell's (§8.1.3)                                  | `infra`                     |
| `children`       | list of entries (above)                                                       | empty                       |

The type sets the defaults (`LANE_GRID_REGION_DEFAULTS`): `panel` framed and stacked, `band` a
full-width strip of children in a row, `column` one pillar, `row` children side by side, `grid`
equal tracks wrapping row by row, `stack` an invisible vertical group, `hub` a row centred on its
middle child. `columns` on another type and `connector` on another type, or on a row written
`direction: column`, are `bad-region` errors on the key, and the value is not used. A `slot`
lines rows up across sibling columns: the region whose child regions hold slotted entries aligns
them (the compiler sets the engine's `alignSlots` there; there is no key for it).

A `span` greater than its grid's `columns` (3 when not written) is the `bad-span` warning on the
key; the entry is drawn as wide as the grid. In a band or row a span is that many equal cells.

#### 8.1.1 Roles (DG-121)

A `role` says what a region is, and the `lane-grid` family derives its layout from it, so a
slide needs no hand-written weights, slots or justify. A role never changes the region's `type`
and never moves an entry; it writes only keys the author left out, and a written `direction`,
`weight`, `justify`, `slot` or `gap` always wins (the engine traces each derived value).

| Role         | Defaults it writes (only where the key is not written)                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `layer`      | left-to-right children, stretched to the full width; three or more tile cells (a `span: k` tile counts k) share it equally, two spread apart |
| `platform`   | as `layer`, drawn with a muted fill                                                                                                          |
| `foundation` | as `layer`, drawn with a muted fill                                                                                                          |
| `pillar`     | top-to-bottom children, an equal share of its row; sibling pillars with the same tile count line their rows up                               |
| `aside`      | top-to-bottom children, as wide as its content (takes no spare width)                                                                        |
| `hub`        | nothing beyond the `hub` type                                                                                                                |

Consecutive `layer`, `platform` and `foundation` regions in a column share one gutter height, so
arrows between them and their label chips line up.

#### 8.1.2 `sheet` (root key, DG-121)

`sheet` is the slide's shape: `16:9` (the default), `4:3` or `free`. Under `16:9` or `4:3` the
regions are laid out at that aspect in every lens, and the spare space goes to the bands and
pillars rather than to an empty margin; a region with a written `weight`, `justify` or `slack`
keeps its space. `free` keeps the content's own size (the drawing before DG-121). Owner decision
2026-10-10: the default applies to saved files too, so an existing marketecture now fills 16:9;
write `sheet: free` to keep the previous shape. The Slide lens draws the sheet behind the
picture; the Canvas lens draws the same filled layout without it.

#### 8.1.3 `titlePlacement` and `titleFill` (DG-417)

`titlePlacement: cell` draws a region's title as a filled label cell at the start of the region,
in place of the header band: one cell of the row, as wide and as tall as a tile beside it, the
title in bold, centred, in the ink that reads on the fill. The cell's fill is `titleFill` (the
names of §8.12), `infra` when not written. `header` (the default) is today's header band.

```yaml
- id: consumers
  type: row
  role: layer
  title: Consumers and channels
  titlePlacement: cell
  children:
    - { label: Analytics hub, fill: accent }
    - { label: Embedded apps, fill: accent }
```

- A cell needs a horizontal region: a `row` or `band`, or a region with `role: layer`,
  `platform` or `foundation`, not written `direction: column`, and not a `grid` or `hub`. On
  another region, or on one without a `title`, `titlePlacement: cell` is a `bad-region` error on
  the key and the value is not used (the header is drawn).
- `titleFill` without `titlePlacement: cell` is a `bad-region` warning on the key.
- The cell is the region's title, not an entry: it has no id of its own to name, it is not
  selected, reordered, counted as a tile or given a weight handle, and the region's accessible
  name is still its title. Its scene node is `<region id>.title` (an id no entry can have).

#### 8.1.4 `density` (root key, DG-416)

`density` is the text size for the room: `standard` (the default, or no key) keeps the item
style's sizes and draws exactly as before; `presentation` is for a deck slide read from across a
room. Under `presentation`, whatever `items` says:

- tile labels are bold 26 px (32 px lines), captions 18 px regular (24 px lines), region titles
  18 px bold uppercase with 0.06 em letter spacing, at the top or in a band's side heading;
- every chip and tile is framed (radius 6 px), fills its cell on both axes (an equal share of its
  region unless it writes a `weight`; stretched across unless the region writes `align`) and
  centres its text; an icon is optional and sits left of the label;
- cards keep their left-aligned anatomy at the larger sizes;
- a `bullet` stays a list line (DG-463): an 18 px semibold label on 24 px lines with a 16 px
  caption, left-aligned after its dot or icon, wrapped onto as many lines as it needs and never
  cut, and measured as tall as its lines;
- free text (a region's `text` entry, such as a chevron stage's description) draws at 18 px on
  24 px lines, wrapped at about 400 px and never cut;
- in a region whose children line up in slot rows (`alignSlots: true`, or the columns of a
  `role: pillar` row), the framed tiles share the column's free height by `weight` (1 each), so
  a pillar with fewer tiles fills its column instead of leaving space below them; the gap between
  tiles stays the region's gap.

The lane-grid measurement uses the same larger sizes (the uppercase title included), so a label
widens its tile instead of running past the frame; long tile and card labels wrap to three lines
and end in an ellipsis after that, as in the other styles. Another value is `not-in-enum`; a process, sequence,
ERD, tree or illustration writing `density` is `not-for-kind`, as `items` is.

#### 8.1.5 `style: { canvas: dark }` (DG-416)

`style.canvas` chooses the ground, independent of the application's light or dark mode:
`default` (or no key) draws as before; `dark` draws the Slide lens's sheet and the Canvas lens's
background in the content theme's `diagram.ground` role; panels, bands, columns, grids and layer
rows fill with `diagram.zone` and stroke with `diagram.muted` (the ground tier too); titles,
labels, captions, arrow labels, icons, arrows and chevrons are `diagram.typography`; unfilled
tiles keep a `diagram.muted` frame on a transparent fill; badges keep the theme's pill roles. It
holds in both lenses, the live view, the published viewer, PNG and SVG export, and document and
story embeds (one renderer path). The diagram root carries `--atlas-diagram-canvas-line`
(`diagram.muted`) and `--atlas-diagram-canvas-ink` (`diagram.typography`) for renderers that
need them. Architecture diagrams take the same key (`docs/dialect-v0.md` §2); any other kind
writing it is `not-for-kind` and draws its default canvas. The two keys combine:

```yaml
diagram: "2"
kind: marketecture
title: Platform
density: presentation
style: { canvas: dark }
regions:
  - id: apps
    type: band
    title: Applications
    children: [Portal, Mobile, Partner API]
```

### 8.2 Tiles

| Key                            | Type                                                                          | Default                                                 |
| ------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| `label`                        | string                                                                        | a catalog `ref`'s `tile.short`, else its name           |
| `caption`                      | string                                                                        | a catalog `ref`'s `tile.caption` on `card` and `bullet` |
| `icon`                         | `vendor/name`                                                                 | a catalog `ref`'s icon                                  |
| `size`                         | enum: `chip` (pill), `tile` (icon above label), `card`, `bullet` (list line)  | `tile`                                                  |
| `emphasis`                     | enum: `hero` (a card with a tinted frame), `normal`, `muted` (a bullet line)  | `normal`                                                |
| `ref`                          | `catalog/…` or `ws/…`                                                         | none                                                    |
| `expand`                       | boolean; only beside a `ws/` ref: `true` draws the diagram in a frame (§8.10) | `false`                                                 |
| `badges`                       | list of strings                                                               | none                                                    |
| `members`                      | list of strings or `{ label, icon }`, **card only**                           | none                                                    |
| `fill`                         | a theme fill name (§8.12)                                                     | none (today's look)                                     |
| `outline`                      | enum: `solid`, `dashed` (§8.12)                                               | none                                                    |
| `id`, `weight`, `slot`, `span` | as on a region                                                                |                                                         |

A tile needs a `label` or a `ref` (`missing-prop` otherwise). `emphasis` sets the size only when
`size` is not written: a written size always wins, and a `hero` keeps its tinted frame. A bare string in `children` is a
tile with that label and the default size. `members` on a size other than `card` is the
`bad-tile` warning (only a card draws member rows).

**Catalog supply.** A `ref: catalog/…` supplies what the tile does not write, by the same
precedence as a node's `SUPPLIED_KEYS` (DG-26): the label is the entry's `tile.short`, else its
name; the caption is the entry's `tile.caption`, only on a `card` or `bullet` (a chip or tile
shows its label alone); the icon is the entry's. A written value always wins, an explicit `""`
included (it draws nothing); a key written with no value (`label:`) counts as not written. A
region's catalog ref supplies its `title` (`tile.short`, else the name) and `icon` the same way.
An unknown entry is `ref-missing` with the nearest name as a quick fix. A `ref: ws/…` is a
drill-in (section 8.10): it supplies nothing to the picture; without a label the tile shows the file
name. With `expand: true` beside a `ws/` ref (DG-116), on a tile or a region, the element becomes
a frame that draws the referenced diagram read-only and takes the space it needs in its row
(§8.10).

### 8.3 Captions and badges

A caption is `- text: …` (free text, wraps at 360 px); a badge is `- badge: …` (a standalone
pill). Both take `id`, `weight`, `slot` and `span`.

### 8.4 `arrows`

Optional connectors between regions and tiles, straight or with one bend:

```yaml
arrows:
  - foundation -> outcomes # sugar
  - foundation -> outcomes: powers # sugar with a label
  - analyze -> act: # sugar with keys
      route: elbow
  - { id: ask, from: clients, to: mcp, label: ask, route: straight }
  - clients <-> inference # two-way (DG-417)
  - clients <-> inference: sync # two-way with a label
  - { from: inference, to: gateway, direction: both }
```

| Key         | Type                                                       | Default                                                            |
| ----------- | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `from`      | region or tile id                                          | required                                                           |
| `to`        | region or tile id                                          | required                                                           |
| `label`     | text                                                       | none                                                               |
| `route`     | enum: `auto`, `straight`, `elbow` (single-bend orthogonal) | `auto`: straight when the two boxes face each other, else one bend |
| `id`        | id (for stories)                                           | `<from>-><to>` (`#2`, `#3` for repeats)                            |
| `direction` | enum: `forward`, `both` (DG-417)                           | `forward`: one head, at `to`                                       |

`direction: both` draws a head at each end; the route and the label are as for a one-way arrow.
Between two neighbouring entries (adjacent children of one region) a two-way arrow is at least
40 px long, so its heads never overlap: the gap it crosses widens, counting the padding between
each end and the gap, unless the region's `gaps` pins that gap (DG-427).
The sugar takes `->` (one head) or `<->` (`direction: both`, DG-417), between plain ids; the
default id of `a <-> b` is `a->b`, as for `a -> b`. A `direction` in the value of a `<->` sugar is
refused (the sugar already says it); another value is `not-in-enum`. The process kind's `next`
and cross-lane arrows still take `->` only. An end that names no region or tile is
`unknown-endpoint` (with the nearest id); an end that names a caption or badge, an arrow from an
entry to itself and an arrow between an entry and a region it sits in are `bad-arrow`. A reported
arrow is not drawn.

### 8.5 Ids

Every region, tile, caption and badge has an id, and arrows share the id space: a story step may
name any of them. Write an `id` for anything an arrow, note or story names. Otherwise the id is
derived, deterministically for a given text: from the last segment of the `ref`
(`catalog/connectivity/data-warehouse` → `data-warehouse`), else from the title (a region) or label (a tile or
badge) in lower-case words joined by `-` (`Main row` → `main-row`), else the region's type or
`tile`/`caption`/`badge`; a derived id that starts with a digit gets the entry's kind in front
(`tile-9-lives`). Repeats get `-2`, `-3`, … in document order, and a derived id never takes an
authored one, an arrow's included: a tile `- Sync` beside an arrow `{ id: sync, … }` becomes
`sync-2`. An arrow without an `id` is `<from>-><to>`, then `#2`, `#3`; it never takes an entry
id either (only an entry id already reported `bad-id` could contain `>`). Two authored ids that
clash are `duplicate-id`: a second entry, with everything inside it, is not drawn, and neither is
an arrow whose authored id repeats an entry's, so no node and edge of the scene share an id.

### 8.6 Issue codes

| Code                 | Severity | Message (template)                                                                                                                                                                                                                                                                         | Fixture @ line:col                                           |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `bad-region`         | error    | `Only a grid has columns; this region is a <type>. …` / `Only a row draws chevrons …` / `Chevrons point along a row; …` / `A title cell starts a horizontal region …` / `A title cell shows the region's title; …` (on the key); a warning for `titleFill paints a title cell; …` (DG-417) | `invalid-marketecture-region-keys.yaml` @ 7:5, 8:5, 13:9     |
| `bad-tile`           | warning  | `Only a card draws member rows; this tile is size <size>. …` (on the key)                                                                                                                                                                                                                  | `invalid-marketecture-tiles.yaml` @ 10:26                    |
| `bad-arrow`          | error    | `Arrow "<text>" is not an arrow; …` / `"<id>" is a caption; an arrow connects regions and tiles.` / same end twice / `"<inner>" is inside "<outer>"; …`                                                                                                                                    | `invalid-marketecture-arrows.yaml` @ 14:15, 15:5, 16:5, 17:5 |
| `misplaced-item`     | error    | `A <tile\|caption\|badge> sits inside a region; "regions" lists regions only. …`                                                                                                                                                                                                           | `invalid-marketecture-placement.yaml` @ 5:5                  |
| `bad-span`           | warning  | `This entry spans <n> cells but its grid has <m> columns, so it is drawn <m> wide. …` (on the key)                                                                                                                                                                                         | `marketecture-roles-dialect.test.mjs`                        |
| `empty-marketecture` | warning  | `This marketecture draws nothing: it has no regions. Write regions: …` (on `regions` when written, else on `kind`; the file still compiles) (DG-426)                                                                                                                                       | `marketecture-guessed-shape.test.mjs`                        |
| `not-for-element`    | error    | `Only a region has a role (…); this entry is a <tile\|caption\|badge>. …` / `Only a tile has an emphasis (…); …` (on the key)                                                                                                                                                              | `marketecture-roles-dialect.test.mjs`                        |

Existing codes keep their meaning here: `unknown-endpoint` on an arrow end
(`invalid-marketecture-arrows.yaml` @ 13:15, `suggestion: analyze`), `duplicate-id`
(`invalid-marketecture-duplicate-id.yaml` @ 9:15, 10:9, 15:11), `ambiguous-entry`
(`invalid-marketecture-placement.yaml` @ 9:9), `ref-missing` (@ 10:14, with its quick fix),
`not-in-enum` for a size, region type, role, emphasis, sheet, density, fill or outline (§8.12), an arrow
`direction`, a `titlePlacement` or a `legend` map key (§8.4, §8.1.3, §8.13) (`invalid-marketecture-tiles.yaml` @ 8:29,
`invalid-marketecture-region-keys.yaml` @ 15:15), `out-of-range` for a negative weight (@ 9:33) or a span outside 1–12,
`missing-prop` for a tile with neither label nor ref (@ 11:9), `unknown-icon`,
`bad-id`, `bad-ref`, `unknown-note-target` and `unknown-story-target`.
`unknown-prop` keeps its code and severity, but the keys of a guessed bands-of-tiles shape get words that
name the shape to write (DG-426): `bands`, `layers` or `rows` at the root name `regions` with `type: band`
and `children:`; `tiles` or `items` on a region at any depth name `children:`. A `regions` value of the
wrong type is `wrong-type` only, not also `empty-marketecture`.
`invalid-marketecture-arch-keys.yaml` pins `not-for-kind` on all six rejected keys. Since D2b1
no marketecture fixture carries `kind-not-implemented`. `valid-marketecture-min.yaml`
and `valid-marketecture-full.yaml` (every region type and tile size, catalog-ref tiles, a chevron
row, a hub, slots, arrows of every form, notes and a story) carry no other issue. The three deck
fixtures (`valid-marketecture-deck-platform.yaml`, `-offline-ai.yaml`, `-hybrid.yaml`, DG-417)
use fills, outlines, title cells, a legend map and two-way arrows, and carry no issue.

### 8.7 Schema and editor

The `marketecture` branch of `schema/arch-diagram.v2.schema.json` lists the shared keys plus
`regions`, `arrows`, `sheet`, `density` and `legend` (DG-417: `rootMarketectureLegend`, the shared modes plus a
map whose keys are the fill names and outlines), and leaves out the six rejected keys (`additionalProperties:
false`; no position rule, since there are no nodes). Its `$defs` are `mkRegion` (recursive through
`mkChild`), `mkChild` (a string or one of the four entries), `mkTile`, `mkCaption`, `mkBadge`,
`mkArrowItem`, `mkArrowObject`, `mkArrowShorthandValue` and the `rootMarketecture*` lists and
`rootMarketectureSheet` and `rootMarketectureDensity` enums (DG-416),
generated by `marketectureSchemas()` in `src/spec/dialect/schema.ts`. `mkRegion` forbids
`columns` unless `type` is `grid` and `connector` unless it is `row` (an `allOf` of
`if`/`then`). The editor completes a marketecture file from the same function, so it offers
`regions` and `arrows` there and nowhere else; inside `children` it offers the keys of all four
entries. A `ref:` completes catalog entries usable in a marketecture (DG-93 D4a). The v0 and v1
schema files are unchanged by the marketecture kind; DG-416 adds `style.canvas` to the shared
`style` key of the v1 and v2 schemas (the v0 schema file lists no root `style`).

### 8.8 What the compiler produces

`compileMarketecture` turns the AST into a FlowSpec with `kind: marketecture` that the
`lane-grid` family reads unchanged (its scene attachment contract,
`src/layout/families/lane-grid.ts`): one root `mk/region` node `@marketecture` (an invisible
`stack`), one `mk/region`, `mk/tile`, `mk/caption` or `mk/badge` node per entry (id = the entry's
id, FlowSpec `parent` = its region, siblings in document order, `data.laneGrid` = the engine's
item with the catalog copy applied, `data.catalogEntry` once a catalog ref resolved), and one
`mk/arrow` edge per drawn arrow (ports `out` → `in`, `data.laneGrid` = `{ label, route }`).
`marketectureDocument(ast)` returns the same content as a `LaneGridDocument`, and
`laneGridDocumentFromScene` rebuilds exactly that document from the scene. The root carries no
`sheet`: the _Slide_ lens fits a 16:9 sheet at view time (D2b), so there is no authored `sheet`
key. The field list is the type comments of `src/spec/flow-spec/marketecture.ts`.

### 8.9 Manual layout (DG-93 D2c)

`layout: manual` on a marketecture lets the canvas write exactly two things: the **order** of one
region's `children` (or of the top-level `regions`) and the **`weight`** of the two children on
either side of a gap. Never a position. A tile or region drags to a new place among its siblings
(a bar shows where; dropping it in another region is refused and the tile snaps back), a handle in
the gap between two flex children resizes them, and `Alt` + arrow keys move or `Alt` `Shift` +
arrow keys resize the focused child (`docs/keyboard.md`). Under auto layout the same gesture
first asks "Switch to manual layout?". The text edit (`src/spec/dialect/marketecture-edit.ts`)
moves each entry whole, with its comments, quote and flow or block style and the file's line
endings; every result is parsed again and refused unless only the order (or the weight) differs.
A derived id (§8.5) can depend on document order when two entries would derive the same id, so a
reorder that would hand one entry another's id writes the old id down as an `id:` on the entries
affected (a bare string tile becomes `{ label, id }`), and a file without such repeats gains
nothing. A weight on a bare string tile likewise turns it into `{ label, weight }`. Once the
neighbours carry weights, a weight change keeps their total, so no other child resizes. The first
resize in a region that still has spare room along its main axis and no weights hands that spare
room to the resized pair: weighted children share all free space and a child never shrinks below
its own size, so the pair grows while the other children keep their size (those after the pair
shift along); the preview shows exactly this. A grid, a hub of three or more children and the
children of a column under a slot-aligned row take no weights.

### 8.10 Drill-in references, frames and Promote lens (DG-93 D4b, DG-116)

RS-08 section 5 names three reference behaviours. **Expansion** draws a referenced workspace
diagram in place: an architecture node naming an architecture file and a subprocess naming a
process expand inline (read-only imported contents, v1 §2.5 and §9.11), and since DG-116 (owner
decisions 2026-10-10 and 2026-10-27) every other element that can reference a workspace diagram
draws it in a **frame** (below). **Identity only** stays what it was: a `catalog/…` ref supplies
title, icon and the rest by `SUPPLIED_KEYS` precedence. **Drill-in** opens a referenced document
of any kind in the read-only nested canvas; it is what a `ws/` ref does without `expand: true`.

| Element                     | Referenced kind | Without `expand`                            | With `expand: true`                     |
| --------------------------- | --------------- | ------------------------------------------- | --------------------------------------- |
| architecture node           | architecture    | collapsed composite node (unchanged)        | inline expansion (unchanged, v1 §2.5)   |
| architecture node           | any other kind  | drill-in card: the composite card and badge | frame inside the node                   |
| sequence participant        | any kind        | drill-in                                    | frame in the participant's header       |
| marketecture region or tile | any kind        | drill-in                                    | frame as the region or tile             |
| tree node                   | any kind        | drill-in                                    | frame as the node's box                 |
| ERD table or view           | any kind        | drill-in                                    | frame below the last column             |
| process subprocess          | process         | drill-in                                    | inline expansion (unchanged, §9.11)     |
| process subprocess          | any other kind  | drill-in                                    | frame inside the step (§9.11)           |
| process lane                | any kind        | drill-in                                    | `expand-lane` warning; drill-in (§9.11) |

**Resolution.** Participant, region, tile, tree node and ERD table `ws/` refs join the resolver's
file list (`diagramRefsOf`), so they load and cache as node refs do. Navigation-only links may
point both ways (owner decision 2026-10-05): a drill-in resolves its target's title, icon,
description and kind one level deep and takes no part in cycle detection or the depth limit, so
A's node may open M while M's tiles open A. An element that asks to expand (`expand: true`, or a
reader's temporary expand, below) follows its reference whatever the referenced kind, so an
inline expansion and a frame keep the bounded depth (8) and cycle rules exactly, across kinds: a
loop made only of expansions and frames (an architecture node framing a sequence whose
participant frames that architecture) is `ref-cycle`, and a chain deeper than 8 levels is
`ref-depth`, both on the `ref`. A missing or unreadable reference is `ref-missing` or
`ref-invalid` on the element's `ref`, exactly as on a node, and the element draws collapsed. A
reference never changes the host diagram's layout family: a frame only makes its host bigger.
Code: `src/spec/dialect/ids.ts` (`frameHolders`, `frameRefsOf`), `src/spec/compose/resolver.ts`.

**Frames (DG-116).** An element with `expand: true` and a `ws/` ref naming a diagram (any kind
except the two inline expansions of the table) grows into a framed box that draws the referenced
diagram read-only in its own kind's layout, as its own canvas would. The content is drawn at its
natural layout size, capped at about 640 × 480 and zoomed to fit (never enlarged); a frame is not
resizable. Until the diagram inside has been laid out once, the frame holds a 320 × 200
placeholder and then takes its measured size. Nothing inside a frame can be selected for editing,
dragged or deleted, and nothing inside is written back; cards and chips inside open on hover and
with `?` as they do on their own canvas. Edit the referenced file to change what a frame shows.
Code: `src/spec/compose/frames.ts`, `src/spec/compose/frame-types.ts`; each host's scene data
carries the planned frame as `data.frame`.

How each host makes room (owner decision 2026-10-27):

- **Architecture node.** The node grows to hold the frame; the automatic layout places the bigger
  box like any other.
- **Sequence participant.** The header grows into the frame, the participant's column widens to
  the frame's width, and the lifeline starts below the frame. Messages attach to the lifeline as
  before, never to the frame's content.
- **Marketecture tile or region.** The tile or region becomes the frame and takes the space it
  needs in its row; its siblings keep their order, weight and span.
- **Tree node.** The node's box becomes the frame, and the tree spacing lays out around its size.
- **ERD table or view.** Its header and columns are drawn as before; the frame hangs below the
  last column inside the table's outline. Relations keep attaching to their column rows (or the
  header), so no relation anchor moves.
- **Process subprocess.** The step holds the frame (§9.11). A lane never holds one.

```yaml
# A sequence participant that draws the architecture it stands for
diagram: "2"
kind: sequence
participants:
  - id: client
    type: actor
  - id: api
    title: Orders API
    ref: ws/platform/orders-api
    expand: true # the frame sits in the header; the lifeline starts below it
messages:
  - client -> api: Place order
```

```yaml
# An ERD table that draws, below its columns, the process that fills it
diagram: "2"
kind: erd
entities:
  - name: orders
    ref: ws/processes/order-intake
    expand: true # header and columns unchanged; relations still anchor on the rows
    columns: [id uuid pk, customer_id uuid fk, ordered_at timestamptz]
  - name: customers
    columns: [id uuid pk, name text]
relations:
  - orders.customer_id -> customers.id: many-one
```

**Connections.** A connection to an expanded host attaches to the host, never to the frame's
content: an architecture flow, a marketecture arrow, a tree link or cross link and a process next
edge end on the host's box, which holds the frame; a sequence message stays on the lifeline and
an ERD relation on its column row (above). A connection never attaches to an element inside
another kind's frame: a dotted architecture flow end (`host.inner`) whose head is a node framing
another kind is `unknown-endpoint` on that end (`<ref> has no id "<inner>".`, since only an
architecture has nodes to point at) and is not drawn. Dotted ends into an architecture node's own
inline expansion keep their v1 meaning.

**Bounds.** Inline expansions and frames share one budget per compile: at most 1,000 imported
elements and 8 reference levels, spent depth-first in document order. A frame reserves the whole
diagram it draws before any of it: every element of that file, whatever its kind (zones, nodes
and flows; participants, messages and fragments; regions, their children and arrows; lanes,
steps and next edges; tree nodes and cross links; entities and relations; illustration elements
and arrows), and what that diagram expands or frames in turn spends from the same budget. A host
whose expansion or frame would pass either bound stays collapsed with an `expand-limit` warning
on the `expand` of the compiled file's own host that leads to it (`“<id>” is drawn collapsed:
expansion is limited to 8 reference levels and 1000 imported elements.`), and the canvas offers
it as a drill-in; it never draws part of a diagram. A drill-in spends nothing.

**Manual layout.** Under `layout: manual` every reference stays collapsed, so no frame is drawn,
and `expand: true` on a participant, region, tile, tree node, ERD table, or a subprocess naming
another kind is `expand-ignored` (info) on `expand`: `This diagram is drawn collapsed because the
diagram around it is arranged by hand ("layout: manual").` A node keeps its v1 `expand-ignored`;
a subprocess naming a process keeps its §9.11 behaviour.

**Reader expand and collapse.** Every host whose `ws/` ref names another kind's diagram offers
expand and collapse on the canvas, as an architecture node naming an architecture already did.
In View mode the choice is temporary: it changes no YAML and leaves no unsaved state; the compile
receives it as read-only `expand` and `collapse` sets of the root document's element ids, where
`collapse` wins over authored `expand: true` (as for nodes, v1 §2.5). Inside a frame only authored
`expand: true` counts. In Edit mode the same control writes `expand: true` on the element, or
removes its `expand` key, and keeps the rest of the text, comments included. A temporary expand
spends the same budget and follows the same bounds as an authored one.

**Stories.** A story shows the diagram's authored expansions and frames. A step that targets an
expanded host fits the whole host, frame included, in the camera. A step cannot expand or
collapse a host (not part of DG-116).

**Export and publishing.** Image export (PNG, SVG) shows what the canvas shows, frames included:
it waits until every frame has left its placeholder size, within the export's usual wait for the
canvas (10 seconds). A published page draws every authored `expand: true` frame exactly as the canvas does: the
snapshot embeds the framed documents as it embeds drill-in targets (below), so the offline page
makes no external request. A reader of the published page can expand or collapse the other hosts
with a `ws/` ref without saving anything.

**Schema and editor.** `expand` (boolean, default `false`) is a key of `seqParticipant`,
`mkRegion`, `mkTile`, `treeNode` and `erdEntity` in `schema/arch-diagram.v2.schema.json`, beside
the existing `node`, `nodeAuto`, `procStep` and `procStepAuto`; `procLane` has none. All come from
one field definition (`FRAME_EXPAND`, `src/spec/dialect/definitions.ts`), and the editor completes
the key, then `true` and `false`, from the same schema functions on each of those entries and never
on a lane (`scripts/tests/yaml-context.test.mjs`).

**Issue codes.** The DG-116 codes and the existing ones it extends:

| Code                 | Severity | Message (template)                                                                                                                                               | On                                                                                                                                     |
| -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `expand-not-diagram` | warning  | `"expand" applies only to an element whose ref names a diagram (ws/…); here it does nothing.` (a node keeps its v1 text, `… only to a node whose ref names …`)   | `expand` on a participant, region, tile, tree node or ERD table without a `ws/` ref (a `ws/` ref with a bad grammar is `bad-ref` only) |
| `expand-ignored`     | info     | `This diagram is drawn collapsed because the diagram around it is arranged by hand ("layout: manual").`                                                          | `expand: true` on those hosts, and on a subprocess naming another kind, under `layout: manual`                                         |
| `expand-limit`       | warning  | `“<id>” is drawn collapsed: expansion is limited to 8 reference levels and 1000 imported elements.`                                                              | `expand` of the host whose inline expansion or frame passes the shared budget or depth                                                 |
| `expand-lane`        | warning  | `A lane only opens the diagram it names; "expand" does nothing here. To draw a diagram in place, give a subprocess step the ref and write "expand: true" there.` | `expand` on a process lane (§9.11)                                                                                                     |

`expand-kind` (DG-94 P4d: `expand: true` on a subprocess naming another kind) is retired: such a
subprocess now draws a frame and reports nothing. Visible change, recorded with the delivery: a
file whose `expand: true` names another kind, which warned and drilled in before, now draws a
frame.

**What the reader sees.** A drill-in never moves anything: the scene, the layout input and every
rect stay as compiled, and only the drawn node is marked. A tile gets a second frame behind it (the
collapsed card's stack, in the gap above it) and a kind badge on its top edge with the referenced
document's icon; a participant gets the same badge on its header; a region opens without a mark of
its own (the region renderer is outside D4b). The tooltip names the referenced document's kind,
title and description, and the node's accessible name ends with "opens the <kind> diagram “<title>”.
Press Enter or double-click to open it read-only." Enter or a double-click opens it through the
existing `&into=<id>` route; the breadcrumb and Escape come back. The parent's editor, selection,
scroll, camera and lens are kept, because the parent workspace stays mounted (hidden and inert)
under the nested canvas. Since DG-116 a drill-in card or mark whose ref names another kind also
offers expand and collapse (above), which draws the frame in place instead of opening the nested
canvas. Each drill-in inside the nested canvas adds a hop to the `&into=` chain, and a chain may
name the same document again, so a reader can bounce between two documents that link both ways (A →
M → A → …); Escape and the breadcrumb step back one hop at a time through the repeats. The chain
holds at most 16 hops (`MAX_DRILL_HOPS`): the hop that would make it 17 cuts out the oldest loop
instead (the hops between a document, the root included, and its next visit), so the chain still
ends on the same document and nothing is reported. Only a chain more than 16 different documents
deep, which has no loop to cut, does not open further. Code: `src/interaction/drill-refs.ts`,
`src/interaction/drill-target.ts`, `src/spec/compile/compile-arch.ts` (`componentKind`).

**Publishing.** Since DG-115 (owner decision 2026-10-27) the publisher keeps a participant's,
region's or tile's `ws/` ref, as it keeps an architecture node's: the snapshot embeds the
referenced document (and what it references in turn) and renames the ref to its embedded copy
(`ws/embedded/component-<n>.yaml`), so the published page shows the same card and opens the same
drill-in as the canvas. The publisher writes what the ref would otherwise derive, so the renamed
ref changes nothing drawn: an id the ref derived (section 8.5) and a tile's label (written, else
the file name). Before DG-115 these refs were dropped and a published tile had no drill-in. The
document limits of §9.11 apply: more than 100 documents or 12 MB refuses the publish with the
existing message, and no ref is dropped to fit. Since DG-116 a host keeps `expand: true` beside
its renamed ref exactly when the canvas draws its frame, so the published page draws the same
frames from the embedded documents (Export and publishing, above).

**Replacements.** `component_replacements` lists tiles, regions and participants whose `ref`
names the component's catalog entry, as it does nodes. Because a `ws/` ref supplies nothing to
these, an occurrence whose label or title the catalog supplies, or whose id the ref derives
(section 8.5), is blocked with a reason until that key is written.

**Promote lens to marketecture diagram.** In an architecture file, the top bar's _Promote lens to
marketecture diagram_ button (also in the compact menu, in Edit and View) writes a **new** file
next to the source, `<source>-overview.yaml` (`-2`, `-3`, … when taken; never an overwrite), and
opens it. The source's text and history are untouched. The file is the visual lens as drawn
(`lensLaneGridDocument`): the control plane becomes a `band` on top, the lanes a `row` of `column`
regions, every box a `card` tile with its member rows and slot, and every tile carries
`ref: ws/<source>`. Each lens flow between two promoted tiles is a candidate arrow, kept in lens
order only while the drawing stays free of `checkLaneGridGeometry` issues at natural size and on
the 16:9 sheet; a flow left out is named in a comment at the top of the file. The title is
"<source title> — overview" and the description is the source's (else a sentence naming it).
Every architecture example and template of the frozen corpus promotes to a file with zero issues
and zero geometry issues (`scripts/tests/promote-lens.test.mjs`). Code: `src/visual/promote-lens.ts`.

### 8.11 `items`: how items and headings are drawn

`items` selects the presentation of marketecture tiles and headings. An omitted value uses
`feature`. Content, authored ordering, references, arrows, and explicit `gap` / `padding`
remain unchanged. Existing diagrams receive the current visual treatment without a YAML rewrite.

| Value        | Presentation                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| `classic`    | Original compact geometry and small text, with the current neutral frames and icons.                           |
| `icon-badge` | Unboxed 28 px icon in a 32 px slot beside a 17 px semibold label. The name is retained for file compatibility. |
| `icon-top`   | Unboxed 30 px icon above an 18 px semibold label.                                                              |
| `feature`    | Unboxed 30 px icon in a 40 px slot above an 18 px bold label.                                                  |

The icon-led styles share these rules:

- **Spacing:** 8 px item insets, 8 px between stacked icon and label, 12 px between side icon
  and label, and 4 px between label and caption. Feature items have 12 px horizontal insets.
  Stacks and panels default to 16 px gaps. Authored spacing overrides remain authoritative.
- **Headings:** top headers reserve 48 px, with 24 px horizontal insets. Titled bands with
  children use a 216 px side heading with matching 24 px insets. Its 20 px title has a
  24 px line height. Measurement and drawing use the same side inset.
- **Cards:** a restrained full border, 16 px content insets, and a 40 px header. The icon,
  member list, and caption share a left alignment; the label follows the icon. There is
  8 px of separation below the header rule. Captions are 16 px; member rows are 17 px.
- **Dense groups:** `icon-top` and `feature` use the side icon presentation above four
  siblings. Cards always keep their left-aligned anatomy.
- **Text:** labels wrap to two lines (three in the side layout), captions to two. Overflow
  ends in an ellipsis; the accessible name preserves the complete text. Lines wrap at
  124 px with six or more siblings, 150 px with five, and wider with four or fewer.
- **Surfaces:** panels, bands, and cards have neutral borders and separate surface tones
  in both themes. Icons have no colored background; bands and columns have no decorative
  accent rail. Theme bindings follow the selected application theme. Selection, focus,
  story markers, arrows, and badges retain their functional cues.

The shared lane-grid measurement and React renderers serve Canvas, Slide, PNG/SVG, and the
interactive HTML viewer. The Slide lens scales the drawing to its sheet; natural-size text
metrics are not a promise of minimum on-screen font size at every zoom or viewport.
An unknown value produces a positioned `not-in-enum` diagnostic and uses `feature` for the
preview. The schema and editor help expose the same four values.

### 8.12 `fill` and `outline` (DG-415)

A region or tile may write `fill` and `outline`; an architecture node or zone takes the same two
keys (dialect-v0.md, "Fills and outlines"). Neither has a default: a box without them draws
exactly as before.

`fill` paints the box's background with a role of the diagram's theme, never a colour:

| Name                                     | Theme role painted | Label                                    |
| ---------------------------------------- | ------------------ | ---------------------------------------- |
| `hero`, `other`, `zone`, `pill`, `muted` | `diagram.<name>`   | `Hero`, `Other`, `Zone`, `Pill`, `Muted` |
| `zone-<x>`                               | `diagram.zone-<x>` | `<X> zone` (`Vendor cloud zone`, …)      |
| `accent`, `highlight`, `contrast`        | `brand.<name>`     | `Accent`, `Highlight`, `Contrast`        |
| `paper`                                  | `brand.surface`    | `Paper`                                  |
| `infra`                                  | `diagram.infra`    | `Infrastructure`                         |

`zone-<x>` is any `zone-*` role the theme's `diagram` group defines (`zone-vendor-cloud`,
`zone-sources`, `zone-customer-managed`, `zone-customer-vpc`, `zone-targets`). `diagram.infra`
is a theme role of its own (default `brand.accent-2`), so a theme can move it like any other.

- A filled box loses its own stroke unless `outline` is written. Its words, captions and line
  marks take whichever of `brand.ink-inverse` and `brand.ink-strong` has the higher WCAG contrast
  on the fill's resolved colour in the diagram's theme and scheme; when the theme moves the fill,
  the ink follows. Pills keep their own colours.
- `emphasis: hero` with a `fill`: the fill is the ground and the accent border stays the marker.
  A region's `role: platform|foundation` muting gives way to a written fill.
- `outline: solid` draws a 2 px line round the box, `dashed` a 2 px line of 8 px dashes and 6 px
  gaps, in the theme's `diagram.muted` when the theme writes it, else the canvas's muted ink. A
  dashed box without a fill has no background.
- An unknown name is `not-in-enum` with the nearest name as `suggestion`; a literal colour
  (`#…`, `rgb(…)`, `oklch(…)`, a CSS colour name) is `not-in-enum` with "Use a theme fill name
  (…), not a colour.", followed by how to switch the diagram off brand (§8.12.1). A wrong
  `outline` is `not-in-enum`. The value is not used.
- In a process, sequence, erd or tree file the two keys are `not-for-kind` on the element.

Canvas, live view, published viewer, export and embeds draw the same thing (one renderer,
`src/nodes/fill-paint.tsx`).

#### 8.12.1 `brand`: custom colours in `fill` and `titleFill` (DG-610)

The root key `brand` stands beside `theme` in every kind and every dialect version:

| Written                                                                                                                                                                | The diagram is                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| no line, or `brand: on`                                                                                                                                                | on brand: a fill is a theme fill name, as above |
| `brand: off`                                                                                                                                                           | off brand: a fill may also be a custom colour   |
| anything else: `Off`, `"off "`, `false`, `null`, an empty value, a list, the key in another letter case (`Brand:`), a `brand` line inside a top-level merge key (`<<`) | in error, and no custom colour is accepted      |

The error is one `not-in-enum` on the line that names the accepted spelling. A text that does not
parse, a duplicate `brand` key included, is no diagram at all.

Off brand, `fill` and `titleFill` take a theme fill name or exactly one of these forms, with
nothing before or after it:

| Form                                | Digits and numbers                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `"#rgb"`, `"#rgba"`                 | hexadecimal digits in either case; each digit counts twice                                                                  |
| `"#rrggbb"`, `"#rrggbbaa"`          | hexadecimal digits in either case                                                                                           |
| `rgb(<red>, <green>, <blue>)`       | whole numbers 0 to 255, without a sign or a leading zero, with commas; up to four spaces may stand on each side of a number |
| `rgba(<red>, <green>, <blue>, <a>)` | as `rgb`; `<a>` is 0 to 1 with at most six decimals (`0`, `0.5`, `.5`, `1`)                                                 |

```yaml
diagram: "2"
kind: marketecture
brand: off
regions:
  - title: Partner platform
    type: band
    fill: "#1f8f52"
    children:
      - { label: Portal, fill: accent }
```

Write a `#` value in quotes: YAML reads `fill: #1f8f52` as a comment and the fill as empty. Any
other value (a colour name, `hsl(…)`, `var(…)`, a percentage) is `not-in-enum` with a message that
lists these forms and the fill names, and is not used.

The colour is read into numbers and the normalized diagram carries the one text written from them,
`#rrggbb` or `#rrggbbaa`; the written text stays in the source and reaches no style. The colour is
the box's background, the same in light and dark, and its words and icons take whichever of the two
theme inks contrasts more with it; what lies behind a half-transparent colour is not read, so it is
measured as laid on the canvas (the dark canvas's ground, else the app's canvas in the light or dark
scheme the diagram is drawn in).

`legend: auto` leaves custom colours out, and a legend map takes none. The rule covers `fill` and
`titleFill` of a zone, node, region or tile only. An illustration element's `fill` keeps its own
names in both modes, and an illustration's artwork may hold colours on brand too. The code is
`src/spec/brand-rules.mjs`.

##### Stories

A story takes the same `brand` line in its front matter, with the same states. Off brand, an element
of its text may carry one `style` with `color`, `background-color` or both:

```html
<span style="color: #1f5f32; background-color: #f2faf4">Live</span>
```

A box or an element, such as a callout or a card, takes the same two as attributes, each at most
once, in any quoting of a directive's attribute:

```markdown
:::box{#b-a x=10 y=10 w=40 h=30 color="#1f5f32" background-color="#f5f0dc"}
Words in the box.
:::
```

- Each attribute is one of the colour forms above. Another value is dropped with an error (L-103),
  and on brand both are refused (L-103). Text in the box is drawn in the box's text colour; an
  element or a `style` inside with a colour of its own, and a part the design colours, such as a
  link or a highlight, keep theirs. The element a box names with `primitive=` shows the box's ground.
- Titles, subtitles, plain text outside a box or an element, embeds and slide headers take neither
  attribute.
- A blank line ends an HTML block, so `<div style="…">` followed by a blank line colours nothing. The
  story gets a warning (L-103); give a box or an element the colours instead.

For a `style`:

- The value is one or two declarations, at most 200 characters, each a property in lower case, `:`
  and one of the colour forms above. Names, `var(…)`, `!important`, comments, escapes and every other
  property are refused.
- One refused part drops the whole `style`, with an error (L-103, for a font L-104) that names the
  tag, what is wrong and what to write. So do a second `style` on the tag, a `style` in single
  quotes, without quotes or in upper case, one on an `img`, a `br` or an icon, and one that a
  `:value` or `:calc` result wrote or touches.
- Only a tag of the whole text takes a `style`. What reads as a tag only because a table row, a list
  or a line was split inside a quoted attribute is drawn as on brand, without the `style`, also when
  a formula result wrote the colour. A heading ends a text: the line after it is read as a text of
  its own.
- On brand, a `style` is refused as in every story before (L-101, L-103).
- A colour in prose, a heading or a code span is refused in both modes, and the front matter takes
  none.
- The waiting screen takes no custom colours, also in a story off brand. An embedded diagram follows
  its own `brand` line, not the story's.
- Text whose ink or ground is a custom colour is measured. Below 4.5:1 the story gets a warning
  (L-109) with the slide, the two colours and the ratio; text in the colour of its ground, or fully
  transparent, "cannot be read". A custom ground replaces the element's own fill class, so a
  transparent one is measured on the ground around the element. A forbidden pair of the design's own
  colours stays an error.

The published markup is written from the colour's numbers, never from the written text. A document
takes no custom colour.

### 8.13 `legend`: the key in the sheet (DG-417)

The root `legend` of a marketecture file draws a key of its fills and outlines in the sheet,
under the regions:

| Value                                | Draws                                                                                                                                                                                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `none` (the default, or not written) | no key (today's look)                                                                                                                                                                                                                           |
| `auto`                               | one entry per distinct `fill`, `outline` and title-cell fill the file draws, in first-use order (regions depth first, in document order), labelled with the role's label (§8.12: `Accent`, `Infrastructure`; `Solid outline`, `Dashed outline`) |
| a map `{ <name>: <label> }`          | exactly those entries, in written order, with those labels; a key is a fill name (§8.12) or `solid`/`dashed`                                                                                                                                    |

```yaml
legend:
  accent: Analytics
  infra: Infrastructure
  dashed: Customer-owned or optional
```

The key is one row: a 16 px swatch per entry (a square in the fill, or a solid or dashed square
outline) followed by its label in 12 px text, in the canvas ink a dark canvas sets, else the region
title colour. It takes part in layout: the regions keep a band of 36 px under them and the sheet is
at least as wide as the row. An unknown map key is `not-in-enum` on `legend.<key>` with the nearest
name as `suggestion`; a label that is not text is `wrong-type`. Either entry is left out. `auto`
in a file without a fill or outline draws nothing. `none`, and the shared list form
(`[owners, providers, edges]`), keep their meaning for the canvas legend panel; `none` hides it.
Canvas, live view, published viewer, export and embeds draw the same key (the root region's
renderer, `src/nodes/marketecture/region-node.tsx`).

## 9. The process kind (DG-94)

A `diagram: "2"`, `kind: process` file describes a flowchart with swimlanes: lanes (one per
role, team or persona), optional phases across them, steps of ten types and the `next` edges
between them. It reads four root keys of its own, `lanes`, `phases`, `steps` and `next`, keeps
`direction` (its flow axis, `TB` unless written) and rejects the other architecture keys (§2).
Every other file treats the four keys as before (an `unknown-prop` warning) and never gets a
`process` in its AST. Code: `src/spec/dialect/normalize-process.ts`, `validate-process.ts` (with
the helpers the kinds share, `kind-shared.ts`); the scene compiler
`src/spec/compile/compile-process.ts`; the scene contract `src/spec/flow-spec/process.ts`.

What ships: the vocabulary, its diagnostics, the schema branch, completions and the scene
compiler (DG-94 P1); the `swimlane-layered` layout family (P2) and the process shapes (P3); and,
since P4a, **drawing is switched on**: `IMPLEMENTED_KINDS` includes `process`, so
`compilesAsProcess` in `src/spec/check-text.ts` (the one switch) is true, a process file compiles
to its own scene with no `kind-not-implemented` warning, and the canvas, the live view and the
offline viewer draw it, with a lane legend, stories, export and a Create option (§9.10). Taking
`process` out of `IMPLEMENTED_KINDS` is still the whole switch back. Since P4c a step can be
dragged within its lane under `layout: manual` (§9.10), and since P4d a subprocess's `ws/` ref is
resolved: it drills into the referenced diagram, or with `expand: true` draws the referenced
process inline (§9.11); since DG-116 `expand: true` naming another kind draws that diagram in a
frame inside the step (§8.10, §9.11).

Starters and personas (DG-94 P4b): four starters ship in `workspace/starters/process/`: `blank`,
`swimlanes` ("With swimlanes"), `approval` and `sales-handoff` (the showcase: three lanes, three
phases, two Yes/No decisions, a merge, a revise loop, a subprocess, an annotation and a story).
The MCP `diagram_create({ kind: "process", starter })` writes them, and the Create dialog lists
them under Process (§9.10). Four
personas join the generic catalog under People for lane titles and icons: `developer`,
`data-steward`, `executive` and `support-engineer` (`catalog/generic/people/<slug>`; the legacy
`catalog/generic/<slug>` form resolves too). They carry a `layoutRole` for architecture diagrams,
which a process ignores, and no `usableIn`, so every kind offers them.

```yaml
diagram: "2"
kind: process
title: Sales hand-off
lanes:
  - { id: sales, ref: catalog/generic/business-user, title: Sales }
  - ref: catalog/generic/administrator # id "administrator", title "Administrator"
phases:
  - { id: qualify, title: Qualify }
  - { id: close, title: Close }
steps:
  - { id: lead, type: start, title: Lead received, lane: sales, phase: qualify }
  - { id: fit, type: decision, title: Good fit?, lane: sales, phase: qualify }
  - { id: lost, type: end, title: Lost, lane: sales, phase: qualify }
  - id: review
    type: subprocess
    title: Contract review
    ref: ws/starters/process/approval
    lane: administrator
    phase: close
  - { type: annotation, title: Legal answers within two days., at: review }
next:
  - lead -> fit
  - fit -> review: Yes
  - {
      from: fit,
      to: lost,
      label: No,
      condition: budget below 10k,
      default: true,
    }
```

Shared root keys keep their meaning: `title`, `description`, `documentation`, `theme`, `style`,
`legend`, `layout`, `styles`, `component`, `notes`, `story`. A note's `at` and a story callout's
`at` name a step or a lane; a story step's `targets` name lanes, phases, steps and next edges
(§9.9). Under `layout: manual` a step may carry the `position` a drag wrote (§9.3, §9.10).

### 9.1 `lanes`

| Key     | Type                                            | Default                                |
| ------- | ----------------------------------------------- | -------------------------------------- |
| `id`    | id                                              | derived (§9.5)                         |
| `title` | string (the lane header)                        | the catalog entry's label, else the id |
| `ref`   | `catalog/<vendor>/…/<entry>`: a persona or role | none                                   |
| `icon`  | `vendor/name`                                   | the catalog entry's icon               |

The list order is the order across the flow axis: with `direction: TB` the flow runs down and
lanes are columns, left to right; with `LR` it runs right and lanes are rows, top to bottom. A
lane's `ref` names a catalog entry (a role, which supplies the title and icon) or, since DG-115,
a workspace diagram (`ws/<path>`): the lane's title strip then opens that diagram read-only on
Enter or a double-click, as a subprocess step does, and its card shows the diagram. A missing
`ws/` file is `ref-missing` and an unreadable one `ref-invalid`, at `lanes[i].ref`; a `ws/` ref
supplies no title. A lane's title strip with a reference is a hover and keyboard target (the card
after 500 ms, and `?`); the lane's body stays click-through to the steps and canvas beneath it. A
ref without a root gets a quick fix only when it is a catalog one (`generic/users` →
`catalog/generic/users`). A lane never draws its diagram in place: `expand` on a lane is the
`expand-lane` warning on the key and is not read, and the lane stays a drill-in (DG-116, §9.11).
When `lanes` lists at
least one lane, every step sits in one (§9.3); without lanes the process is a plain flowchart.

### 9.2 `phases`

| Key     | Type                 | Default        |
| ------- | -------------------- | -------------- |
| `id`    | id                   | derived (§9.5) |
| `title` | string (band header) | the id         |

Optional bands perpendicular to the lanes, in flow order: with `TB` they are rows top to bottom,
with `LR` columns left to right. Every step of a phase comes before every step of the next phase
along the flow. When `phases` lists at least one phase, every step sits in one.

### 9.3 `steps`

| Key           | Type                                                                                                         | Default                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `id`          | id                                                                                                           | derived (§9.5)                            |
| `type`        | enum: `start`, `end`, `task`, `decision`, `gateway`, `document`, `data`, `event`, `annotation`, `subprocess` | `task`                                    |
| `title`       | string (text in the shape)                                                                                   | the catalog entry's label, else the id ¹  |
| `lane`        | lane id; **required when lanes are declared**                                                                | an annotation's: its first target's lane  |
| `phase`       | phase id; **required when phases are declared**                                                              | an annotation's: its first target's phase |
| `description` | string (tooltip and details card)                                                                            |                                           |
| `icon`        | `vendor/name`                                                                                                | the catalog entry's icon                  |
| `ref`         | `catalog/…` on any step (what it is); `ws/…` on a **subprocess only** (the diagram it opens)                 |                                           |
| `expand`      | boolean, **subprocess only**, needs a `ws/` ref: `true` draws a process inline, another kind in a frame      | `false`                                   |
| `gateway`     | enum: `exclusive` (one branch), `parallel` (every branch), **gateway only**                                  | `exclusive`                               |
| `at`          | step id or list of step ids, **annotation only**: the steps the note explains                                |                                           |
| `position`    | `{ x, y }`, either may be left out, **under `layout: manual` only**: where a drag put the step (§9.10)       | the automatic place                       |

¹ A `start`, `end` or `gateway` with neither an authored title nor a catalog one has no text.

A key marked "only" on another step type is `bad-step` on the key, and its value is not read;
so is a `ws/` ref outside a subprocess, and `expand: true` without a `ws/` ref. On a step other
than a subprocess (an unknown type included), a ref without a root gets a quick fix only when it
is a catalog one. An
unknown `type` is `not-in-enum` with the nearest type as a quick fix; the step reads as a task,
and nothing that depends on its type is judged or kept (its `gateway`, `expand`, `at` and a `ws/`
ref are left out without a second report). A `decision` is the flowchart diamond with a question;
a `gateway` is the small diamond that splits or merges paths (a parallel gateway forks and joins,
an exclusive one picks or merges one path). An annotation is not part of the flow: it takes no
`next` edge and attaches through `at`, one link per step named (a step named twice is linked
once); an `at` that names another annotation is `bad-annotation` on that value.

**Lanes are required, strictly.** With lanes declared, a step without `lane` is `missing-prop`
(an error, on the step) and a `lane` that names no lane is `unknown-lane` (with the nearest lane
as a quick fix, or naming the phase or step it is); without lanes, a `lane` is `unknown-lane`
too. `phase` follows the same rules with `unknown-phase`. The compiled scene still places the
reported step, in the first lane (and phase), so one mistake never hides a step. A lane or phase
whose id repeats an earlier one is `duplicate-id` and is not in the scene; a step that names that
id resolves to the earlier entry or, when the earlier entry is of the other kind, gets the hint
that names it (`"x" is a lane, not a phase.`). Strict is the safe start: it can be relaxed later
without breaking a file, never tightened.

**Catalog supply.** A `ref: catalog/…` on a lane or step supplies what it does not write, by the
same precedence as a node's `SUPPLIED_KEYS` (DG-26): the title is the entry's label, the icon is
the entry's. A written value always wins, an explicit `""` included; a key written with no value
(`title:`) counts as not written. An unknown entry is `ref-missing` with the nearest name as a
quick fix. The editor's `ref:` completion offers only entries a process can place (`usableIn`,
DG-93 D4a); the personas carry no `usableIn`, so they are offered everywhere.

**Subprocess references.** A subprocess's `ws/` ref is carried to the scene as written and
resolved like a node's (DG-94 P4d, §9.11). Without `expand` it is a drill-in (§8.10: it only
navigates, so it takes no part in cycle detection or the depth limit); with `expand: true`
naming a process it is an inline expansion, and naming another kind a frame inside the step
(DG-116); both keep the cycle and depth rules. A missing or
unreadable file is `ref-missing` or `ref-invalid` on the `ref`, and the step is drawn as a
collapsed subprocess (a task with the `+` marker).

### 9.4 `next`

What follows what, between step ids:

```yaml
next:
  - check -> ship # sugar
  - check -> ship: Yes # sugar with a label
  - check -> hold: # sugar with keys
      label: No
      default: true
  - { id: retry, from: hold, to: check, condition: stock arrived, step: 3 }
```

| Key         | Type                                                       | Default                                 |
| ----------- | ---------------------------------------------------------- | --------------------------------------- |
| `from`/`to` | step id (required)                                         |                                         |
| `label`     | text: shown at the branch origin (Yes / No)                |                                         |
| `condition` | string: the guard this branch is taken under               |                                         |
| `default`   | boolean: the branch taken when no other holds              | `false`                                 |
| `step`      | integer ≥ 1: story order (a duplicate is `duplicate-step`) |                                         |
| `id`        | id (for stories)                                           | `<from>-><to>` (`#2`, `#3` for repeats) |

The sugar takes `->` only, between plain ids, as for marketecture arrows (§8.4); a number or
boolean after the colon is the label as written (`- a -> b: 2.0` is labelled `2.0`, `0x1F` stays
`0x1F`), in the map and object forms too (`{ label: 2.0 }`), and a quoted or tagged number or
boolean (`!!bool "true"`) is its text without the quote marks. The whole entry is the YAML key,
so two forms are one string whose label is never read, and each gets its own hint (as do
sequence messages and marketecture arrows): a quoted `- "a -> b: Yes"` is told to drop the outer
quotes, and a plain `- a -> b:Yes` to put a space after the colon. A number or boolean needs no
quotes either (`- "a -> b: 2.0"` is told `a -> b: 2.0`), because it is kept as written. When YAML
would still read the label as something else (`null`, `~`, a comment `#1`, a tag, a second `: `),
or it holds flow indicators (`,[]{}`), or the entry sits in a flow list (`next: [...]`), the hint
quotes the label alone instead: `a -> b: "null"`; a label already in quotes is kept as written. An end
that names no step is `unknown-endpoint` (with the nearest step id); an end that names a lane, a
phase or an annotation, a second `default: true` from the same step and a string that is not the
sugar are `bad-next`. A reported edge is not in the scene, except a second default, which stays
as an ordinary branch. An edge from a step to itself is allowed (a retry loop). An edge into a
`start` step or out of an `end` step is the `terminal-flow` warning; a `decision` with fewer
than two outgoing edges is the `decision-branches` warning (on its `type`).

### 9.5 Ids

Lanes, phases, steps and next edges share one id space, so a note, story or edge names any of
them unambiguously. Without an `id` the id is derived, deterministically for a given text: from
the last segment of the `ref` (`catalog/generic/data-engineer` → `data-engineer`), else from the
title in lower-case words joined by `-` (`Sales team` → `sales-team`), else `lane`, `phase` or
the step's type (`start`, `gateway`, …); a derived id that starts with a digit gets that word in
front (`task-9-lives`). Repeats get `-2`, `-3`, … in the order lanes, phases, steps, each in
document order, and a derived id never takes an authored one, a next edge's included. A next edge
without an `id` is `<from>-><to>`, then `#2`, `#3`. Two authored ids that clash are
`duplicate-id`: the later lane, phase or step is not in the scene, and neither is a next edge
whose authored id repeats any other id. The ids the scene adds for annotation links never equal
another scene id (§9.8).

### 9.6 Issue codes

| Code                | Severity | Message (template)                                                                                                                                                                                                                                                     | Fixture @ line:col                                                                |
| ------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `bad-step`          | error    | `Only a <type> has "<key>"; this step is a <type>. …` / `Only a subprocess opens another diagram; …` / `expand: true draws a referenced process inline; …` (on the key)                                                                                                | `invalid-process-steps.yaml` @ 6:29, 7:29, 8:29, 9:51, 10:29                      |
| `bad-annotation`    | error    | `"<id>" is an annotation; an annotation explains a step, not another annotation.` (on the value)                                                                                                                                                                       | `invalid-process-steps.yaml` @ 12:59                                              |
| `bad-next`          | error    | `"<text>" is not a next edge; …` / `"<text>" is quoted as one string, so its label is not read; …` / `"<text>" has no space after the colon, …` / `"<id>" is an annotation; …` / `"<id>" is a lane; next edges join steps.` / `"<id>" already has a default branch; …` | `invalid-process-next.yaml` @ 24:5, 22:13, 23:13, 20:14                           |
| `unknown-lane`      | error    | `No lane has the id "<id>". Did you mean "<id>"?` (`suggestion`) / `"<id>" is a phase, not a lane; …` / `This process declares no lanes; …`                                                                                                                            | `invalid-process-lanes.yaml` @ 12:33, 14:46; `invalid-process-steps.yaml` @ 14:45 |
| `unknown-phase`     | error    | `No phase has the id "<id>".` (as `unknown-lane`)                                                                                                                                                                                                                      | `invalid-process-lanes.yaml` @ 15:56                                              |
| `decision-branches` | warning  | `A decision branches, but "<id>" has no / one outgoing next edge; add at least two …`                                                                                                                                                                                  | `invalid-process-next.yaml` @ 12:24                                               |
| `terminal-flow`     | warning  | `"<id>" is a start step: the flow begins there, so nothing leads into it. …` / the end mirror                                                                                                                                                                          | `invalid-process-next.yaml` @ 25:13, 25:5                                         |
| `expand-lane`       | warning  | `A lane only opens the diagram it names; "expand" does nothing here. To draw a diagram in place, give a subprocess step the ref and write "expand: true" there.` (on `expand`; DG-116; replaces P4d's `expand-kind`)                                                   | unit tests (DG-116)                                                               |

Existing codes keep their meaning here: `missing-prop` for a step without its lane or phase
(`invalid-process-lanes.yaml` @ 13:5, 16:5), `unknown-endpoint` on a next end
(`invalid-process-next.yaml` @ 16:14, `suggestion: work`) and on an annotation's `at` at the element
written (`invalid-process-steps.yaml` @ 11:53), `duplicate-id` (`invalid-process-ids.yaml` @ 6:11,
9:11, 13:11), `ref-missing` (`invalid-process-lanes.yaml` @ 6:23, with its quick fix; a lane's `ws/`
ref, @ 7:21, reports nothing since DG-115), `not-in-enum` for a step type
(`invalid-process-steps.yaml` @ 5:20, `suggestion: decision`), `unknown-icon` (@ 13:37),
`duplicate-step` (`invalid-process-next.yaml` @ 21:11), and since P4d `ref-invalid`, `ref-cycle`,
`ref-depth` and `expand-limit` on a subprocess's `ws/` ref or `expand` (§9.11), since DG-116
`expand-ignored` on a subprocess naming another kind under `layout: manual` (§8.10),
`unknown-note-target` and `unknown-story-target` (`invalid-process-ids.yaml` @ 16:11, 20:47, 22:17),
`bad-id`. `invalid-process-arch-keys.yaml` pins `not-for-kind` on all five rejected keys
(`direction` there is accepted). Since drawing is switched on (P4a) no process fixture carries
`kind-not-implemented` any more; a process file reports it only when `process` is taken out of
`IMPLEMENTED_KINDS`. `valid-process-min.yaml`, `valid-process-nolanes.yaml` and
`valid-process-full.yaml` (three persona lanes, three phases, every step type, two decisions with
Yes/No, an exclusive merge, a parallel split and join, a drill-in and an expanding subprocess, a
default edge, an annotation, notes and a story) carry no other issue.

### 9.7 Schema and editor

The `process` branch of `schema/arch-diagram.v2.schema.json` lists the shared keys plus `lanes`,
`phases`, `steps`, `next` and its own `direction` (`TB` by default), and leaves out the five
rejected keys (`additionalProperties: false`). It has its own position rule (DG-94 P4c), in an
`allOf` so the branch's `if` stays the architecture one: without `layout: manual`, `steps` items are
`procStepAuto`, which has no `position`. Its thirteen `$defs` are `procLane` (its `ref` a catalog
reference only), `procPhase`, `procStep`, `procStepAuto`, `procNextItem`, `procNextObject`,
`procNextShorthandValue`, `rootProcessDirection` and the five `rootProcess*` lists
(`rootProcessStepsAuto` included), generated by `processSchemas()` in `src/spec/dialect/schema.ts`.
The editor offers `position` inside a step only under `layout: manual`, as it does for a node. As
normalize does, `procStep` judges only a known step type (or none, a task): it forbids `gateway`,
`expand` and `at` on another type and a `ws/` ref outside a subprocess, and needs a `ws/` ref beside
`expand: true` on a subprocess (an `allOf` of `if`/`then`); an unknown type is one error, on `type`.
`procLane` has no `expand`: a lane never holds a frame, so the schema reports the key as unknown and
normalize reports `expand-lane` (DG-116). These rules, the region and fragment ones of §7.7 and
§8.7, normalize and the editor's key filter all come from one table, `TYPE_OWNED_KEYS`
(`src/spec/dialect/types.ts`); the editor now also offers `columns` only on a grid and `connector`
only on a row. A shorthand's value may be null, a label (string, number or boolean) or a mapping,
and the map form's `id`, `from` and `to` follow the id grammar, exactly as normalize reads them; the
sequence message and marketecture arrow `$defs` follow the same rule. The editor completes a process
file from the same function, so it offers the four keys there and nowhere else, and inside a step it
offers `gateway`, `expand` or `at` only on a step of that type. Its node, zone, flow and
component-reference snippets are not offered in a process file (nor in a sequence or marketecture
one), since their root keys are rejected there. The v0 and v1 schema files are unchanged.

### 9.8 What the compiler produces

`compileProcess` turns the AST into a FlowSpec with `kind: process`: one `proc/lane` node per
lane, one `proc/phase` node per phase and one `proc/step` node per step (id = the dialect id;
lanes, then phases, then steps, each in authored order), one `proc/next` edge per next edge in
the scene and one `proc/association` edge from an annotation to each step its `at` names. An
association's id is `assoc:<annotation>-><step>`, with `#2`, `#3` added should another scene id
already be that (only an authored id reported `bad-id` can contain ":"), so no two scene ids are
equal. No node has a FlowSpec `parent`: a step belongs to a lane and a phase at once, so
membership is data (`data.lane`, `data.phase`), set on every step whenever the scene holds a lane
(a phase) node. Every node and edge carries `order`: its dense 0-based position among the
scene's nodes (edges) of that type, in authored order (for associations, the annotations'
authored order, then their `at` order). Entries the dialect dropped leave no gap, so the orders
of one type are exactly 0 … n − 1. `spec.layout.direction` is the flow axis, and
`ProcessCompileView` repeats it with the lane and phase ids in order. The field list, and what a
layout family and the renderers will each need, are the type comments of
`src/spec/flow-spec/process.ts`. The `swimlane-layered` family lays this scene out and the process
renderers draw it (§9.10).

### 9.9 Stories, notes and the legend

A `story` in a process file is the shared `story` key. The dialect checks it: a step's `targets`
name lanes, phases, steps and next edges, and a callout names a step or a lane
(`unknown-story-target` otherwise). A note (`notes: [{ at, text }]`) names a step or a lane. A next
edge's `step:` numbers the walk-through as a flow's does in an architecture file and a message's
in a sequence (RS-08 section 8: process edges are natural story steps), and it is carried into the
scene (`ProcNextData.step`).

Playing a story (DG-94 P4a). Each step lights what it names, in written order, and dims the rest:
a step target lights that step; a next edge lights itself and its two ends; a lane or phase
target lights its band and every step inside it (an annotation included, since it takes its
target's lane and phase), as a zone target means its contents in an architecture file. A callout
on a step pins and lights the step; a callout on a lane only pins it (no band lights or dims for
it, and the camera takes in the pin, not the lane). Without a `story`, the next edges that carry
`step:` form the walk-through,
one step per number in ascending order, titled from their ends (`Discovery call → Qualified?`) or
their label (`Qualified?: Yes`). Bands are the frame of the picture, so they stay undimmed unless
the step lights a band; then the other bands dim. The camera frames every lit band, every lit step
with its outside label, every lit next edge's route and branch label (a route can bend outside
both of its ends) and every callout pin. A target the scene does not hold was already reported by
the dialect and is skipped. Code: `src/story/process-story.ts`.

The automatic legend lists the lanes the picture draws, in lane order, each with the icon and
title its header shows, together with the step shapes and connection styles actually present.
A process without lanes still explains its drawn step shapes and connections. `legend: none`
shows no legend. An explicit section list includes lanes only with `owners`, and connections
only with `edges`; automatic node-shape entries do not override that section choice.

All diagram kinds have automatic keys derived from their visible content: architecture owners,
providers and flows; sequence participants and message kinds; marketecture regions, capabilities
and arrows; tree nodes, branch controls, hierarchy and cross-links; and data-model tables, visible
key symbols and relationship cardinalities. Hidden elements and columns omitted by a detail lens
do not contribute symbols. The Legend button stays in the bottom control row; its scrollable
content opens above it. These rules also apply to the offline viewer.
Code: `buildLegendForKind` in `src/chrome/build-legend.ts`.

### 9.10 Drawing, manual layout, publishing and Create (DG-94 P4a, P4c)

**Drawing.** The compiled scene becomes React Flow nodes and edges in `src/state/process-graph.ts`
(names with lane and phase, inert bands, z order; `decorateProcessGraph`), and the
`swimlane-layered` family (`src/layout/families/swimlane-layered.ts`, the default family for
`process`) ranks, bands and routes it with the browser's own text metrics; the renderers are
`src/nodes/process/` and `src/edges/process-edge.tsx`. ELK ranks asynchronously, so the compile
carries no geometry: every word of a process sizes a shape or a band, so any change to its words
lays it out again, and while that runs the steps and edges already drawn keep their last geometry
and route (no flash of empty shapes on a keystroke). The canvas source line reads
"Atlas · N steps · M lanes" (the live view "Live · …"). The fit frames the layout's own bounds,
outside labels and margins included. A process has no lens: the lens control is not shown, `L`
does nothing and a `lens=visual` link shows the same drawing. Steps and next edges are keyboard
stops with their names ("Decision: Qualified?, Sales lane, Qualify phase"); bands are never
focused. Notes are not drawn on a process yet.

**Manual layout (DG-94 P4c).** The Auto | Manual control is offered. Manual writes only
`layout: manual`: the steps keep their automatic place, and a step gets a `position` when it is
dragged. The line goes into the header block, as for every kind: right after the first of
`legend`, `nodeStyle`, `direction`, `description`, `title` and `diagram` that the file has, in
that order of preference (`manualEdit`, `src/layout/layout-edits.ts`).

Under Manual a step drags **across its lane**. The rule (`src/layout/process-drag-rule.ts`,
applied while dragging and by the layout, so the preview is the drop and every view draws the
same picture):

- **Inside its cell.** The step's whole drag footprint (its shape, the text beside it, its branch
  labels on every side they may take, side stubs, loops and route escapes) stays inside its
  lane content ∩ phase content, however far the pointer goes (`dragClamp`).
- **In its row along the flow.** Along the flow axis (y with `TB`, x with `LR`) the step keeps
  the row its rank gives it. A step dragged above its predecessor would turn a forward edge
  against the flow (`checkProcessGeometry` reports `against-flow`) and could land on another
  row's steps or routing channels. The ranks are the process logic and the drawing keeps them;
  the place across the lane is the author's. Free placement inside the cell was measured on
  the sales hand-off: at least three in four drops gave a geometry error (against-flow, overlap, an
  edge through a step); with this rule none did. So a step is never dragged above its
  predecessor, and no back edge is drawn that the file does not have.
- **Between its in-row neighbours across the flow.** It slides freely inside the cell, but stops
  short of a step of its own cell whose row overlaps its own (an annotation beside it included):
  the gap is the room both footprints need, or the automatic spacing when that is smaller, so
  the automatic place is always allowed. Written positions that collide (by hand) are packed in
  the automatic order: each step lands as near its written place as the steps before and after it
  allow, never on top of one (three 100 px steps written onto one spot of a 450 px cell land side
  by side). The automatic places are always such a packing.

The drop writes only that step's `position` (`setStepPosition`,
`src/spec/dialect/process-edit.ts`), one text edit and one undo step: the across-flow
coordinate in px from the step's cell's top-left, so `position: { x: 40 }` with `TB` and
`position: { y: 24 }` with `LR`. Relative to the cell, so a lane added before it or a wider phase
never pushes the step out of place. A coordinate the drag did not set (the other direction's)
stays as written, and the along-flow one is not read (the row decides it). The edit keeps the
step's quotes, flow or block style and comments, and is refused unless only that position
changes. `Esc` during a drag, or leaving edit mode, puts the step back and writes nothing. A
written position is not structure: after a drop, a nudge, their undo or a typed position the
steps are placed again with their edges re-routed, but the camera stays where the user put it
(no fit, no animation); the dragged step's edges are hidden from the drag until their new routes
are drawn. The family keeps each scene's prepared sizing, so such a re-place is one placement
round with no measuring or ranking; each run is for the positions of the text it started from and
is dropped for a fresh one when the text moved on (quick nudges, undo and redo), and a failed run
shows the edges again and is retried once in full. The canvas, the live view, a drill-down and the
component preview all re-place this way. Steps an inline expansion imported (§9.11) are read-only:
they never drag, a nudge only says so, and a position they bring from their own file is not read.
A selection drag of one step is a drag of that step; a drag of several steps is refused
from its start. `Alt` + arrow across the flow nudges the focused step 16 px, one edit per press (a
held key's repeats are ignored), announced in a polite live region ("Discovery call moved: 40 px
from the left of the Sales lane.", read again when repeated); along the flow, or at the end of its
range, it announces instead of moving (`docs/keyboard.md`, the Settings shortcut list). A plain
arrow does nothing on a step. Read-only views (view mode, presenting, the live view, a drill-down,
the offline viewer) never drag.

Under Auto the first drag (or nudge) asks "Switch to manual layout?": Switch writes
`layout: manual` and that step's position in one edit; Put it back returns the step and writes
nothing. Back to Auto asks "Remove positions" only when a step has a written position, and then
removes `layout: manual` and every step position (`writtenPositions`, `autoEdit`). Re-layout
under Manual lays the process out again with its written positions and writes nothing. A
`position` without `layout: manual` is `position-without-manual` (an error, as for a node) and is
not read; under manual, a `position` without `x` or `y` (`position: {}`) is `missing-prop`, and
`position:` with no value is `wrong-type`. Either way it is a written position that Back to Auto
removes. Code: `src/layout/use-process-drag.ts`; the family attaches each step's range as
`geometry.drag`.

**Export.** PNG and SVG hold the whole drawing, outside step labels included, plus the title block;
a process has no sheet ratio, so the picture is the layout's own size (a top-to-bottom process
exports taller than wide).

**Publishing.** The offline viewer draws a process file as the canvas does, without the canvas-only
drill-in mark (§9.11). The publisher keeps the process keys with their public fields only: `lanes`
(`id`, `title`, `ref`, `icon`), `phases` (`id`, `title`), `steps` (`id`, `type`, `title`, `lane`,
`phase`, `description`, `icon`, `ref`, `expand`, `gateway`, `at`, `position`) and `next` (every
written form; `id`, `from`, `to`, `label`, `condition`, `default`, `step`). Notes stay out, as an
architecture file's do (a process does not draw them). Since DG-115 a drill-in subprocess's and a
lane's `ws/` ref stays, as a sequence participant's and a marketecture tile's do (§8.10): the
snapshot embeds the diagram and renames the ref, so the published page opens the same drill-in. A
step or lane that wrote no `id` gets the id the dialect derived written in its place (§9.5 derives
it from the ref's last segment, so the renamed ref would otherwise change the id and break the
edges, notes and story steps that name it). A drill-in subprocess carries no `expand`; a subprocess
whose expansion or frame the canvas draws keeps its ref and `expand: true` (§9.11). A `catalog/` ref
on a lane or step stays, with its entry embedded. Code: `src/viewer/manifest.ts`,
`src/viewer/create-snapshot.ts`.

### 9.11 Subprocess drill-in, inline expansion and frames (DG-94 P4d, DG-116)

| Element                                      | Referenced kind | Behaviour                                                                       |
| -------------------------------------------- | --------------- | ------------------------------------------------------------------------------- |
| subprocess, `ref: ws/…`, no `expand`         | any             | drill-in                                                                        |
| subprocess, `ref: ws/…`, `expand: true`      | process         | inline expansion                                                                |
| subprocess, `ref: ws/…`, `expand: true`      | any other kind  | frame inside the step (DG-116; it was the `expand-kind` warning and a drill-in) |
| subprocess, `expand: true`, loop or limits   | any             | `ref-cycle` / `ref-depth` / `expand-limit`; see below                           |
| subprocess, `expand: true`, `layout: manual` | any other kind  | `expand-ignored` (info); drill-in                                               |
| lane, `ref: ws/…`, any `expand`              | any             | `expand-lane` warning on `expand`; drill-in                                     |

**Resolution.** A subprocess's `ws/` ref joins the resolver's file list (`diagramRefsOf`), so it
loads and caches as a node's does. A drill-in resolves its target's title, icon, description and
kind one level deep and takes no part in cycle detection or the depth limit, so two processes may
open each other. An expansion or a frame follows the same bounded rules as an architecture node's
(§8.10), across kinds: a loop made only of expansions and frames is `ref-cycle` on the `ref` and
draws the plain step (no expansion, no drill-in); deeper than 8 levels is `ref-depth`. An
expansion or frame that would import more than the 1,000 elements left of the compile's one
budget (shared with every frame, §8.10), or nest more than 8 levels inside the compile, stays
collapsed with an `expand-limit` warning on the outermost host's `expand` (reported by the
compile, which expands once), and the canvas offers it as a drill-in. A missing or unreadable
file is `ref-missing` or `ref-invalid` and draws the plain step. Code:
`src/spec/compose/resolver.ts`, `src/spec/dialect/validate.ts` (`subprocessRefIssues`,
`frameIssues`), `src/spec/compose/expand-process.ts`, `src/spec/compile/compile-process.ts`.

**Frame (DG-116).** A subprocess with `expand: true` naming a diagram of another kind holds that
diagram, read-only and in its own kind's layout, in a frame inside the step, by the frame rules of
§8.10 (natural size capped at about 640 × 480 and zoomed to fit; nothing inside is editable; cards
and chips inside open on hover and `?`). The step keeps its lane, phase, id, incoming and outgoing
next edges, notes, annotations and story targets; it only grows to hold the frame, and its edges
attach to the step's box. No step is imported, so nothing is rewired. Under `layout: manual` the
step stays a drill-in and `expand: true` is `expand-ignored`; a subprocess naming a process
expands under manual layout as before.

```yaml
# A subprocess that draws the sequence it stands for
steps:
  - { id: start, type: start, lane: ops }
  - id: handshake
    type: subprocess
    lane: ops
    ref: ws/flows/token-handshake # a sequence diagram
    expand: true # drawn in a frame inside the step
  - { id: done, type: end, lane: ops }
next: [start -> handshake, handshake -> done]
```

**Lanes.** A lane's `ws/` ref only opens its diagram (DG-115). A lane does not host a frame (owner
decision 2026-10-27): `expand` on a lane, true or false, is the `expand-lane` warning on the key,
its value is not read, and the lane stays a drill-in. To draw a diagram in place, give a
subprocess step the ref and write `expand: true` there.

**Drill-in.** The step keeps its rect and text; the canvas adds a second outline behind it, up and
to the right (a stack), and a kind badge on its top edge with the referenced document's icon,
starting just right of the top centre so a top-to-bottom flow's arriving arrow stays clear. The
tooltip names the document's kind, title and description, and the accessible name ends
"opens the <kind> diagram “<title>”. Press Enter or double-click to open it read-only." Enter or a
double-click opens it read-only through `&into=<step id>`; the breadcrumb and Escape come back
with focus on the step, and the parent's editor, selection, camera and history are kept (§8.10).
Code: `src/interaction/drill-refs.ts` (`proc/step`), `src/nodes/process/step-node.tsx`.

**Inline expansion.** `compileProcess` draws the referenced process inline: the host step stays
(its incoming edges, notes, annotations and story targets keep naming it) and shows the expanded
marker `−` instead of `+`; the child's steps follow it, read-only, with the DG-26 prefixing rule:
every imported id is `<host>.<child id>` (nested: `<host>.<sub>.<id>`), and since an id never
contains a dot it never equals an authored or derived one. Imported steps take the host's lane
and phase (the child's own lanes and phases are not drawn), so the existing layout family lays
them out with no frame. The wiring, at each level, where "the child" is the referenced process
and its terminals are its own `start` and `end` steps (never those a nested expansion kept):

- **Terminals.** The child's terminals are not drawn, unless it has no other step; then they are
  drawn and wired as ordinary steps.
- **Entry.** The host leads to the drawn steps the child's starts lead to, each edge keeping the
  child edge's label, condition and default. When that is none (no start, or no start leads to a drawn
  step), the host leads to the child's source steps (drawn steps that no drawn edge enters, ends
  excepted), else to its first drawn step.
- **Exit.** Each drawn step that leads to a child end leads where the host led. A start that leads
  straight to an end is a skip path: the host itself leads where it led, so an optional
  subprocess stays optional. When no drawn step reaches an end (no end, or none reachable), the
  child's sink steps (drawn steps with no drawn outgoing edge) lead where the host led, else its
  last drawn step.
- **Matching.** A host next edge whose label names an end (its title or id, case and outer spaces
  ignored) leaves only from that end's steps, so `review -> pay: Approved` follows the child's
  "Approved" end; a host edge that names no end leaves from every end that no host edge names
  (from every end when all are named).
- **Edge data.** An exit edge takes, field by field, the label, condition and default of the child
  edge that led to the end when that edge has the field, else the host edge's; when the host
  label named the end, all three are the host edge's. Over the whole result, whatever the wiring,
  a step keeps one default branch: the first in order. The first edge drawn for a host next edge keeps that edge's
  id and story number; the others get `#2`, `#3` and no story number, and every id stays unique
  across all levels. The child's own story numbers are not drawn.
- **Protocol data.** Rewired exits inherit the child's protocol identity, display text and
  security even when the host label selects an end. An explicit host `protocolRef` replaces
  the child's reference and resolved catalog details together, including the catalog-label
  fallback when host `protocol` is omitted. Explicit host `protocol` and `secure` override
  those individual values; otherwise the child's values remain. Distinct protocol identities
  are retained when otherwise equivalent exit paths are deduplicated.

Imported steps are dashed and their names end "part of the expanded subprocess “<host title>”,
read-only" (a nested host adds "expanded inline: its steps follow it"); they are never dragged
and have no editor origin (selecting one moves no cursor, nothing is written back). Scene fields:
`ProcStepData.expanded`, `expandedFrom`, `inner`, and `inner` on imported next and association
edges (`src/spec/flow-spec/process.ts`). Code: `src/spec/compose/expand-process.ts`.

**Publishing.** The publisher decides per step from the canvas's own compile of each document it
embeds that has a step asking to expand (other documents are not compiled). It reads the expansion
and drill-in targets and the documents they reference, each once, at most 100 (`MAX_DOCUMENTS`); a
loader error with status 404 reads as not found, as in the editor. A subprocess keeps its `ref` and
`expand: true` exactly when that compile draws its expansion (`data.expanded`) or, since DG-116, its
frame (`data.frame`), whichever way the document is embedded (the root, an expansion, an
architecture node's reference). Every other subprocess keeps its `ws/` ref as a drill-in without
`expand` (DG-115; before, the ref was dropped): a drill-in, and an expansion or frame the canvas
draws collapsed at the element budget. The snapshot embeds each kept expansion's process, each
frame's diagram and each drill-in's diagram, so the viewer draws the expanded steps and frames as
the canvas does and opens the same drill-ins. One case keeps a mark in the viewer: a nested
expansion that its own document draws, but that the bigger expansion around it draws collapsed at
the depth or element bound; both pictures then show it collapsed with the drill mark, and the viewer
opens its embedded document. A step of the root document that asks to expand a missing, unreadable,
cyclic or too-deep document refuses the publish with "Cannot embed referenced diagram “<file>”: "
and the canvas's own `ref-*` message for that step (`ws/proc/nope does not exist
(proc/nope.yaml).`). Such a step inside an embedded document stays collapsed on the canvas (which
reports nothing there); since DG-115 its ref is kept as a drill-in, so its missing target refuses
the publish with the same message rather than being dropped. The refusal collects every missing or
unreadable document in the embedded set, adds "It is linked from this diagram." (or from the linking
document's file) to each, and ends "Fix or remove the link and publish again." ("each link" when
there are several; owner decision 2026-10-27). Code: `src/viewer/create-snapshot.ts`
(`expansionsOf`), `src/viewer/manifest.ts` (`PublishedExpansion`; without a judge every subprocess
keeps its `ws/` ref without `expand`).

**Replacements.** `component_replacements` does not list process lanes or steps yet (it lists
nodes, participants, regions and tiles), so a subprocess is never offered as a replacement; a
subprocess's `ws/` ref is part of a component's dependency closure, which the review excludes.

**Create.** Process is selectable in the Create window, and Start from lists the four starters
(Blank, With swimlanes, Approval, Sales hand-off). When `starters/process/blank.yaml` is missing,
Blank writes the built-in skeleton: a start, one task and an end, which compiles with no issue
(`BUILT_IN_PROCESS_BLANK`, `src/home/starters.ts`).

## 10. The entity-relationship kind (DG-95)

An `erd` file draws a data model: tables and views with typed columns, grouped in optional
schemas, joined by relations with crow's-foot cardinality. It opts in exactly like the other
kinds (`diagram: "2"`, `kind: erd`). The shared keys keep their meaning (`title`, `description`,
`documentation`, `layout`, `theme`, `style`, `legend`, `notes`, `story`, `component`); the five
keys of §2 are `not-for-kind`. Atlas draws an erd file (§10.10): entity cards with their column
rows, relations with crow's-foot ends anchored on the rows, in three view modes.

```yaml
diagram: "2"
kind: erd
title: Order to cash
direction: LR # LR (default) | TB: the layered axis
detail: columns # columns (default) | keys | names: the default view mode
arrangement: layered # layered (default) | stress | star
schemas:
  - name: sales
    title: Sales
entities:
  - name: customers
    schema: sales
    rows: 120000
    hints: { role: dimension, source: lib://DataFiles/customers.qvd }
    columns:
      - id uuid pk
      - name: Customer Name
        type: text
        pii: true
        nullable: true
  - name: orders
    schema: sales
    columns: [id uuid pk, customer_id uuid fk, ordered_at timestamptz]
  - name: order_lines
    schema: sales
    columns: [order_id uuid pk fk, line_no int pk, quantity int]
views:
  - name: active_customers
    columns: [id uuid pk, name text]
relations:
  - orders.customer_id -> customers.id: many-one
  - id: order-lines
    from: order_lines.order_id
    to: orders.id
    cardinality: zero-many-one
    identifying: true
    label: contains
```

`src/spec/dialect/__fixtures__/valid-erd-spec.yaml` is this example in full (every form, a map
end for names with spaces, notes and a story).

### 10.1 Root keys

| Key           | Type                               | Default   | Meaning                                                                                     |
| ------------- | ---------------------------------- | --------- | ------------------------------------------------------------------------------------------- |
| `direction`   | `LR` \| `TB`                       | `LR`      | the layered axis (as in v1)                                                                 |
| `detail`      | `columns` \| `keys` \| `names`     | `columns` | what each entity shows: every column; pk, fk and related columns; headers only              |
| `arrangement` | `layered` \| `stress` \| `star`    | `layered` | ELK layered with orthogonal routes; ELK stress for large models; concentric around `center` |
| `center`      | entity id or name                  | —         | `arrangement: star` only: the entity in the middle                                          |
| `schemas`     | list of mappings (at most 200)     | —         | groups of entities, drawn as frames                                                         |
| `entities`    | list of mappings (at most 1000)    | —         | the tables                                                                                  |
| `views`       | list of mappings (at most 1000)    | —         | views: the same keys as an entity, drawn with a view icon                                   |
| `relations`   | list of sugar or mappings (≤ 5000) | —         | how entities refer to each other                                                            |

No erd key exists at the architecture root, so `OWN_KEYS.erd` is empty: `direction`, `notes` and
`story` keep their architecture shape. Tables and views are one ordered list: the `entities` and
`views` lists in the order their root keys are written, each in its own order.

### 10.2 Schemas, entities and views

A schema is `name` (required), optional `id`, `title` (header text; else the name) and
`description`. An entity or a view is `name` (required; how the source spells it, spaces
allowed), optional `id`, `schema` (a schema id or name; omitted: top level), `title` (else the
referenced title, else the name), `description`, `rows` (approximate row count, a number ≥ 0),
`hints` (§10.4), `ref`, `expand` and `columns` (at most 1000).

`ref` (DG-115, owner decision 2026-10-27) names a catalog entry (`catalog/<vendor>/<entry>`) or a
workspace diagram (`ws/<path>`). A catalog entry supplies an unwritten `title` and the table's card
(description, documentation, its icon on the card only); a `ws/` diagram makes the table open it
read-only on Enter or a double-click, and its card shows the diagram. A reference never supplies
columns and never changes the drawn table: header icon, columns and size are the same with and
without it. The one exception is `expand: true` beside a `ws/` ref (DG-116, §8.10): the table keeps
its header and columns exactly as drawn and draws the referenced diagram read-only in a frame below
the last column, inside the table's outline, so the table grows by the frame's height (and its width
when the frame is wider); relations keep attaching to their column rows. `expand` without a `ws/`
ref is `expand-not-diagram`. A missing reference is `ref-missing` (a catalog one with its
nearby-name suggestion), an unreadable `ws/` file `ref-invalid`, a value without a root `bad-ref`,
all at `entities[i].ref`. A table with a reference or a description opens the shared card after a
500 ms hover and with `?`.

A file names an entity (a relation end, `center`) or a schema (an entity's `schema`) by its id
or, when no id matches, by its exact name: a table named `order_lines` has the id `order-lines`
(§10.6), and both `order_lines.order_id` and `order-lines.order_id` reach it. Notes and stories
name ids only, as everywhere.

### 10.3 Columns

A column is a string or a mapping. The string sugar is `<name> [<type>] [pk] [fk] [nullable]
[pii]`: whitespace-separated tokens, the first is the name, the words `pk`, `fk`, `nullable` and
`pii` are flags anywhere after it, and the first other token is the type (as the source spells
it: `uuid`, `numeric(12,2)`). Any further token is `bad-column` (the column is kept with its name,
type and flags). A name or a type with spaces needs the mapping form: `name` (required), `type`,
`pk`, `fk`, `nullable`, `pii` (booleans) and `description`. Column names are unique within an
entity (`duplicate-column` on the repeat, which is left out). Several `pk` columns are a
composite key, which is allowed.

### 10.4 Model hints

`hints:` on an entity or a view holds the source model's view of the table: `role` (`fact` |
`dimension`), `source` (a file path or connection name, as written), and the flags
`synthetic-key`, `link-table` and `data-island`. Nothing is inferred from the graph: the hints are
carried as written (or as an import wrote them). Another key is `bad-hint` (on the key, with the
nearest hint as a quick fix); a bad `role` is `not-in-enum` with the nearest role. `hints:` on a
schema, a column or a relation is `not-for-element` (on the key) and is not read.

An organization pack may spell the key otherwise (DG-354, docs/organization-pack.md, "Dialect
aliases"). If a pack `acme` spells it `acme:`, that key reads as `hints:`, issues name it as
written, the code is reported as the pack's code (for example `bad-acme`), the messages use the
pack's words (for example "Acme hints"), and completions and the pack's schema
(`pack/acme/schema/arch-diagram.v2.schema.json`) offer `acme`. The table below shows the core
codes and words. With the neutral pack, such a key is unknown. `data-island: true` on an entity
that has relations is the warning `data-island-related`.

### 10.5 Relations

A relation joins a `from` end (by convention the foreign-key side) to a `to` end. Three forms,
read like the other kinds' edge sugar (`kind-shared.ts`):

- `- orders.customer_id -> customers.id` (cardinality `many-one`);
- `- orders.customer_id -> customers.id: one-one`: the value after the colon is the cardinality,
  or a mapping of the relation keys below (without `from` and `to`);
- the mapping `{ id?, from, to, cardinality?, identifying?, label?, description?, protocol?, protocolRef?, secure? }`.

An end is `<entity>` (anchored on the entity's header) or `<entity>.<column>`, the entity by id
or name (§10.2). A string end, in the sugar or after `from:` / `to:`, is split at the "." whose
left side is the longest entity id or name, so names and columns may hold spaces
(`Fact Sales.Customer ID -> Dim Customer.Customer ID`); an end in the sugar holds no ":" or ">".
The map end `{ entity, column? }` takes any entity and column
(`{ entity: Sales Facts, column: Customer ID }`).
`cardinality` is `<from>-<to>`, each of `one`, `many`, `zero-one`, `zero-many` (sixteen values;
the split is unique since `zero` alone is not a value); omitted, `many-one`. A self relation is
allowed.

### 10.6 Ids

Schemas, tables and views, and relations share one id space. Without an `id`, an entity's or a
schema's id is derived from its `name` by the rule of the other kinds (`slugBase` in
`kind-shared.ts`, mirrored by the model import in `server/`): lower-case ASCII words
joined by `-` (`Sales Facts` → `sales-facts`, `order_lines` → `order-lines`), at most 48
characters; `entity` (`schema`) when nothing is left; `entity-<slug>` (`schema-<slug>`) when it
starts with a digit. Entities are derived first, in their order (§10.1), then schemas, so adding a
schema never renames an entity; repeats get `-2`, `-3`, and a derived id never takes an authored
id (a schema's, an entity's or a relation's). A relation without an `id` is `<from>-><to>` over
the ends as written (`orders.customer_id->customers.id`; a map end as `<entity>.<column>`), then
`#2`, `#3`. Two authored ids that clash are `duplicate-id`: entities keep their id first, then
schemas, then relations, and the later one is not in the scene.

### 10.7 Issue codes

| Code                  | Severity | Message (template)                                                                                           | Fixture @ line:col                                                                     |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `bad-column`          | error    | `"<text>" has more than a name, a type and flags: "<extra>" is not read …` / `An empty column; …`            | `invalid-erd-columns.yaml` @ 10:9                                                      |
| `duplicate-column`    | error    | `"<name>" is already a column of this table; a column name is written once per entity.`                      | `invalid-erd-columns.yaml` @ 9:9, 13:15                                                |
| `bad-relation`        | error    | `"<text>" is not a relation; …` / `"<value>" is not a cardinality: … Did you mean "<pair>"?`                 | `invalid-erd-relations.yaml` @ 14:5, 13:21 (`suggestion: many-one`)                    |
| `unknown-entity`      | error    | `No entity or view has the id or name "<x>". Did you mean "<id>"?` (on the entity part; on `center`)         | `invalid-erd-ends.yaml` @ 10:27, 12:21, 14:11; `invalid-erd-center-unknown.yaml` @ 5:9 |
| `unknown-column`      | error    | `"<entity>" has no column "<x>". Did you mean "<column>"?` (on the column part)                              | `invalid-erd-ends.yaml` @ 11:12, 13:38                                                 |
| `unknown-schema`      | error    | `No schema has the id or name "<x>". …`                                                                      | `scripts/tests/erd-dialect.test.mjs`                                                   |
| `not-for-element`     | error    | `Hints belong to an entity or a view, not a <schema / column / relation>; remove "hints" here.` (on the key) | `invalid-erd-hints.yaml` @ 6:5, 19:52; `invalid-erd-columns.yaml` @ 14:9               |
| `bad-hint`            | error    | `"<key>" is not a hint; write role, source, synthetic-key, link-table or data-island.` (on the key)          | `invalid-erd-hints.yaml` @ 12:7 (`suggestion: synthetic-key`)                          |
| `center-ignored`      | warning  | `center places an entity in the middle of a star; this diagram is arranged <arrangement>. …`                 | `invalid-erd-center.yaml` @ 4:9                                                        |
| `data-island-related` | warning  | `"<id>" is marked as a data island but has <n> relations; …`                                                 | `invalid-erd-hints.yaml` @ 15:26                                                       |

Existing codes keep their meaning: `not-in-enum` for `detail`, `arrangement` and a hint `role`
(`invalid-erd-hints.yaml` @ 11:13, `suggestion: fact`), `missing-prop` for an entry without
`name`, `duplicate-id` (`invalid-erd-relations.yaml` @ 16:11), `bad-id`, `unknown-note-target`
and `unknown-story-target`, and `not-for-kind` for the five keys of §2
(`invalid-erd-relations.yaml` @ 4:1). A relation with an unknown entity or column is not in the scene; a
bad cardinality reads as `many-one`. The `valid-erd-*.yaml` fixtures (minimal, the example above,
sugar and map forms, views before tables, schemas, hints, a star with `center`) carry no
other issue.

### 10.8 Schema and editor

The `erd` branch of `schema/arch-diagram.v2.schema.json` lists the shared keys plus the eight keys
of §10.1 (its own `direction`), leaves out the five rejected keys (`additionalProperties: false`;
no position rule) and adds seventeen `$defs`, generated by `erdSchemas()` in
`src/spec/dialect/schema.ts`: `erdSchema`, `erdEntity` (tables and views), `erdHints`,
`erdColumnItem` (the sugar as a pattern: one name, flags anywhere, at most one type) and
`erdColumn`, `erdEndObject`, `erdRelationItem`, `erdRelationObject`,
`erdRelationShorthandValue` (a shorthand's value is null, one of the sixteen cardinalities or a
mapping) and the eight `rootErd*` keys. Ajv's strict mode compiles it. The editor completes an erd
file from the same function: the erd keys at the root of an erd file and nowhere else, entity,
column, hint and relation keys inside them, and the cardinalities as values. After `from:` / `to:` and in a sugar key inside `relations` it
suggests every drawn entity by id and every column as `<entity id>.<column>`
(`src/editor/endpoint-metadata.ts`). Its entry snippets
there are an entity, a relation and a schema; the node, zone, flow and component-reference
snippets are not offered, since their root keys are rejected. The v0 and v1 schema files are
unchanged.

### 10.9 What the compiler produces

`compileErd` (`src/spec/compile/compile-erd.ts`) turns the AST into the scene of
`src/spec/flow-spec/erd.ts`, a FlowSpec with `kind: erd`: one `erd/schema` node per schema, then
one `erd/entity` node per table or view (in the order of §10.1), and one `erd/relation` edge per
relation whose ends resolve (source the `from` entity, target the `to` entity, nominal ports `out`
→ `in`). Every node and edge carries `order`, its dense 0-based position among those of its type.
No node has a FlowSpec `parent` (an entity's schema is `data.schema`) and no node has a position,
under `layout: manual` too; `spec.layout.engine` is `elk`. An entity carries every column in
authored order, `linked` on each column a drawn relation names; a relation carries both
cardinalities (default `many` → `one`), `fromColumn` / `toColumn` when its ends name columns,
`identifying`, `label` and `description`. `ErdCompileView` holds `layout`, `direction`, `detail`,
`arrangement`, the schema ids in order, and `center` only with `arrangement: star`: the entity
`center` names, else the first entity whose `hints.role` is `fact`, else none (the layout family
then picks the entity with the most relations). The validator and the compiler read one resolver
(`resolveErd` in `validate-erd.ts`), so what is reported is exactly what is left out. The output
is deterministic. The model import's output (`erdFromModel`) parses, validates without error
and compiles with every relation end resolved; the ERD layout family lays a 20-table model out
from this scene with no geometry issue in all three detail modes
(`scripts/tests/erd-dialect.test.mjs`).

### 10.10 Drawing

`compilesAsErd` in `src/spec/check-text.ts` is the one switch: it is on because
`IMPLEMENTED_KINDS` includes `erd` (DG-95 E5). Taking `erd` out of that table is the whole
switch back: the file then compiles from its shared keys with `kind-not-implemented`.

- **Layout.** The `erd` layout family (`src/layout/families/erd-layered.ts`, contract
  `src/spec/flow-spec/erd-layout.ts`) lays the scene out with `direction`, `detail`,
  `arrangement` and `center` from `ErdCompileView`; text is measured in the browser. The layout
  is always automatic: `layout: manual` is read but nothing can be dragged, and the Auto | Manual
  control is not offered.
- **Drawing.** Entity cards (`src/nodes/erd/`), schema frames (none with `star`) and relations
  with crow's-foot ends (`src/edges/erd-relation-edge.tsx`) on the canvas, the live view, a
  preview and the published viewer, one shared path. Relation ends sit on their row's middle (the
  header's when the row is hidden); several ends on one anchor are spread within its band.
- **View modes.** _All columns_, _Keys_ and _Names_ (the top bar's Detail control, the compact
  bar's options menu, the `L` key, and the published viewer's header) choose the detail drawn.
  The file's `detail` is the default; a choice is view state for that document (never written,
  no undo entry, forgotten on reload) and gives way when the file's own `detail` changes.
  Switching lays the same scene out again. The editor's live view draws the file's `detail`.
- **Publishing.** The published file keeps the ERD keys of §10.1–§10.5 (model hints under the
  key as written) except a hint's `source`, which is not drawn and can name internal storage. Notes stay private, as for
  architecture. A table's `ws/` ref stays, renamed to its embedded copy, as in §8.10 (DG-115), with its
  `expand: true` when the canvas draws its frame (DG-116).
- **Export.** PNG and SVG are the drawing at zoom 1, sized from the layout (no sheet ratio).
- **Create.** The Create dialog offers _Data model_ with the starters in `starters/erd/` (Blank,
  Star schema, Data model); a workspace without `starters/erd/blank.yaml` gets a built-in Blank
  (two tables and one relation) instead, so Data model always writes an erd file.

## 11. The tree kind (DG-96)

A `tree` file draws a hierarchy: nodes with nested children, laid out as a tidy tree (one layer
per depth, top to bottom or left to right) or as a radial mind map around the root, with optional
dashed cross links that never move a node. It opts in like the other kinds (`diagram: "2"`,
`kind: tree`). The shared keys keep their meaning (`title`, `description`, `documentation`,
`layout`, `theme`, `style`, `legend`, `notes`, `story`, `component`); `zones`, `flows`,
`nodeStyle` and `visual` are `not-for-kind` (§2). `nodes` is the tree's own key: its entries are
tree nodes, never architecture nodes.

```yaml
diagram: "2"
kind: tree
title: Release breakdown
direction: TB # TB (default) | LR: the depth axis of a tidy tree
variant: tidy # tidy (default) | radial
nodes:
  - title: Ship the release
    children:
      - title: Build
        children: [Compile, Package]
      - Test
      - { id: publish, title: Publish, ref: ws/release/publish-flow }
cross:
  - test -> publish: gates
story:
  steps:
    - title: Build
      targets: [build]
```

### 11.1 `nodes`

An entry is a title scalar (a string, number or boolean, as written; `.nan` and `.inf` are
refused) or a mapping with `id`, `title`, `description`, `details`, `linkLabel`, `icon`, `ref`,
`expand` and nested `children`.
On a child node, `protocol`, `protocolRef`, and `secure` describe its incoming connection.
More than one top-level entry is a forest: the roots are drawn side by side (tidy) or as the first
ring around an empty centre (radial). Nesting is capped at 32 levels; the children of a node on
level 32 are not drawn (`bad-node`). `ref: catalog/<vendor>/<entry>` supplies the title and icon a
node does not write; `ref: ws/<path>` is a drill-in, or with `expand: true` a frame (§11.6).

A node may add a `description` below its title. The card shows at most two lines; the complete
text remains available on hover, keyboard focus, or touch. Optional `details` adds up to eight
ordered plain-text label/value rows, with a nonempty string for each label and value. These
fields describe the node; they do not introduce charts, indicators, or numeric aggregation.
Within each depth, cards share a width derived from that level's longest title, bounded to
128–240 px; longer titles wrap. Descriptions and details can increase the shared height of
that level, but cannot widen cards. Levels containing only titles retain compact cards.

Branches start expanded. The control on a branch opens or closes its descendants; the canvas
controls expand or collapse every branch. This is reader state only and never changes YAML.
Closing a parent retains its descendants' individual choices for reopening. Reloading or
opening another document resets branches to expanded. A walkthrough temporarily expands
all branches and restores the reader's choices when it ends. Referenced trees opened by
drill-in have their own independent branch state, reset when that drill-in is reopened.

```yaml
nodes:
  - title: Data platform
    description: Shared services for governed data products.
    details:
      - { label: Owner, value: Data engineering }
      - { label: Responsibility, value: Ingestion and curation }
```

A child may set `linkLabel` to nonblank text or a symbol on its incoming parent-child
connection. For example, `{ title: Reporting, linkLabel: Supports }` or
`{ title: Optional capability, linkLabel: "◇" }`. A root has no incoming connection, so
`linkLabel` on a root is an error with a source-position diagnostic. Labels are displayed
as plain text; they never calculate values or change the hierarchy. Schema validation checks
the text shape; the dialect also checks whether the node has a parent.

### 11.2 `cross`

Extra links between any two nodes, drawn dashed, routed after placement and never moving a node:
`a -> b`, `a -> b: label` (unquoted label after a colon), or the map form `{ id, from, to, label, protocol?, protocolRef?, secure? }`;
the sugar's value may also be a map (`a -> b: { id, label }`) as long as it does not repeat `from`
or `to`.

### 11.3 `variant` and `direction`

`variant: tidy` (default) lays the tree out in one band per depth along `direction` (`TB`
default, or `LR`); parents are centred over their children and links are orthogonal elbows on a
shared bus. `variant: radial` draws a mind map: depth d on ring d, siblings clockwise within their
parent's wedge, links as smooth curves. A radial tree ignores `direction`; a written one is a
`direction-ignored` note (info): the line is kept, so the tree is laid out along it again once
it is tidy.

### 11.4 Ids

A node's id is its authored `id`, else derived from its ref (the last segment), else its title,
else `node`, against authored node ids only (`Data integration` → `data-integration`; repeats get
`-2`, `-3`). A cross link's id is its authored `id`, else `<from>-><to>` (`#2`, `#3` for repeats).
Nodes and cross links share one id space, so a story or note can name either. Nothing inside a
subtree whose authored id repeats, or past the depth cap, is checked or drawn, and references into
it are quiet: one mistake is reported once.

### 11.5 Issue codes

| Code                   | Severity | Message (template)                                                                                                                   |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `bad-node`             | error    | a blank title (`This node's title is blank; …`) or a node past the depth cap (`A tree nests at most 32 levels …`)                    |
| `bad-cross`            | error    | `"<text>" is not a cross link; …`, a self link (`"a -> a" links a node to itself; …`), a sugar that repeats `from`/`to`              |
| `redundant-cross`      | warning  | `"<child>" is already a child of "<parent>", so this cross link draws a second line between them; …`, or a repeated cross link       |
| `direction-ignored`    | info     | `A radial tree is drawn around its root, so "direction" is ignored; remove it, or write variant: tidy to lay the tree out along it.` |
| `unknown-endpoint`     | error    | a cross link end that names no node, with the nearest id as a quick fix                                                              |
| `unknown-story-target` | error    | `No node or cross link has the id "<id>"; a tree story targets their ids.`                                                           |
| `unknown-note-target`  | error    | `No node has the id "<id>".`                                                                                                         |

Fixtures: `valid-tree-min.yaml`, `valid-tree-full.yaml`, `valid-tree-forest.yaml`,
`valid-tree-radial.yaml` and the `invalid-tree-*.yaml` files in `src/spec/dialect/__fixtures__/`.

### 11.6 Stories, notes and drill-in

- **Stories.** A step that names a node lights and frames that node's whole subtree: the node,
  every node whose parent chain reaches it, and the links between them. A step naming a cross
  link lights it and its two ends. Several targets light and frame the union; everything else
  dims, as in the other kinds. Callouts pin to a node. A tree has no walk-through without an
  authored story. The story camera frames the lit cards, links, cross routes and labels, on the
  canvas, in the published viewer and in its export.
- **Notes.** `notes` anchor to node ids.
- **Drill-in.** A node with `ref: ws/<path>` opens that diagram read-only (Enter or double-click),
  of any kind; without `expand: true` it navigates only. A target that does not exist is
  `ref-missing` on the `ref`, as for a participant's or tile's drill-in (§8.10). The card shows a
  mark at the end of its row: the target's own `icon`, else its kind's (DG-96 T4: architecture
  layers, marketecture a dashboard, sequence two arrows, process a workflow, ERD a table, tree a
  folder tree); the kind and title are in the tooltip and the card's name. A target that starts
  or stops resolving without a text change lays the tree out again, so the card is measured with
  or without the mark.
- **Frame (DG-116).** With `expand: true` beside the `ws/` ref, the node's box becomes a frame that
  draws the referenced diagram read-only in its own kind's layout (§8.10), and the tree spacing
  lays out around the frame's size; links and cross links attach to the node's box. `expand`
  without a `ws/` ref is `expand-not-diagram`; under `layout: manual` the node stays a drill-in
  and `expand: true` is `expand-ignored`.

### 11.7 Drawing, manual layout, publishing and Create (DG-96 T3)

`compilesAsTree` in `src/spec/check-text.ts` is the one switch: it is on because
`IMPLEMENTED_KINDS` includes `tree`. Taking `tree` out of that table is the whole switch back: the
file then compiles from its shared keys with `kind-not-implemented`.

- **Compiler.** `compileTree` (`src/spec/compile/compile-tree.ts`) emits the scene of
  `src/spec/flow-spec/tree.ts`: `tree/node` nodes in preorder, one `tree/link` edge per child and
  one `tree/cross` edge per cross link whose ends resolve; no positions, under `layout: manual`
  too.
- **Layout.** The `tree` layout family (`src/layout/families/tree.ts`, contract
  `src/spec/flow-spec/tree-layout.ts`) places the cards with `variant` and `direction`; card boxes
  are measured in the browser at their natural size and the web fonts the titles and labels need
  are loaded first. Cross links are routed over the fixed cards.
- **Drawing.** Tree cards (`src/nodes/tree/`), parent → child links and dashed cross links with
  their label pills (`src/edges/tree-link-edge.tsx`, `src/edges/tree-cross-edge.tsx`) on the
  canvas, the live view, a drill-down, a preview and the published viewer, one shared path. Cards
  and cross links are keyboard focusable and named (a card names its parent and depth); parent →
  child links are hidden from assistive technology.
- **Shape.** In edit mode the top bar shows _Tidy_ | _Radial_ and, for a tidy tree only, the depth
  axis (top to bottom, left to right). Each is a text edit; choosing _Radial_ keeps `direction` (Tidy restores it), and a new
  `variant:` or `direction:` line goes into the header, after `title:` (else `kind:`).
  The view mode and the published viewer draw the authored shape.
- **Manual layout (DG-96 T4).** The Auto | Manual control is offered; Manual writes only
  `layout: manual`. Under it the canvas writes exactly one thing: the **order** of one node's
  `children` (or of the root `nodes`). Never a position, never another parent. A card drags only
  along its siblings' axis (along x top to bottom, along y left to right, round its ring in a
  radial tree, where siblings run clockwise from 12 o'clock), from just before the first sibling
  to just after the last; a bar shows where it would land and its links are hidden while it moves.
  On release it is put back, the order is written and the tree is laid out again. `Alt` + arrow
  moves the focused card one place (`←` `→` top to bottom, `↑` `↓` left to right, any arrow in a
  radial tree, `→` `↓` clockwise; `docs/keyboard.md`), announced politely ("Analytics moved to
  position 2 of 5, after Data integration."). Alt + arrow is taken only where it reorders (DG-96
  T4c, `src/interaction/card-keys.ts`): in edit mode, on a focused card of a tree, marketecture,
  sequence or process diagram, every Alt + arrow is the card's, even one that moves nothing (off
  the card's axis, already first or last, a held key's repeat, including the repeats that land on
  the "Switch to manual layout?" prompt the first press opened, which ask nothing more), so it
  never reads as the browser's History Back or Forward. A held key stays claimed once claimed
  (DG-96 T4e): after the canvas claims an Alt + arrow (on a card, or inside a layout prompt), it
  holds that key's `code` and claims (`preventDefault` only) every repeat (`event.repeat`) of
  that code with Alt down and no Ctrl or Cmd, on any target (the prompt as it closes, `<body>`,
  the workspace), until that key's key-up, any fresh keydown (which lets it go before the canvas
  may claim that press and hold it again) or the window's blur. A fresh press is never claimed
  this way, so a swallowed key-up (macOS sends none for a key released while Cmd is down) cannot
  claim a later Option + arrow; Cmd + Option, Ctrl + Alt and AltGr + arrow are never claimed. A
  key never claimed first is never claimed: a single press, or a held key that began elsewhere
  (Option + ↑ / ↓ scrolling on a Mac), stays the browser's in every mode and on every surface. A
  fresh Alt + ← or → (History Back, Forward) inside a layout prompt ("Switch to manual layout?",
  "Switch to auto layout?", marked by their own class) is claimed for every kind, the
  architecture prompt opened by React Flow's Alt + arrow nudge included; Alt + ↑ / ↓ there stay
  the browser's (Option + ↑ / ↓ scrolls the dialog), and every other confirm dialog leaves Alt +
  arrow to the browser. Everywhere else the key is left to the browser: view mode, presenting,
  a locked lens, the live view, a drill-down, the published viewer, and the kinds without keyboard
  reorder. A text field inside a card (the shell keymap's text-entry rule) and a widget with its
  own Alt + arrow keys (combobox, listbox, slider, menu, menu button) keep the key. One exception
  to the browser keeping it, as `docs/keyboard.md` says: on a node selected in edit mode on a kind
  whose arrow keys move nodes (architecture), React Flow's own node handler takes the arrow keys,
  with or without Alt, to nudge the node, as it always has. In edit mode a card's
  screen-reader description names Alt + arrow instead of promising arrow-key moves. One gesture is one edit and one undo step; a drag of
  several cards is refused. Each write names the order the canvas drew: if the text has moved on
  (a second Alt + arrow before the first one's layout lands), it is refused and nothing moves. A
  refusal is announced with its reason ("That change could not be written. This list cannot be
  reordered in place."). A gesture cut short (edit mode left mid-drag) puts the card back where the
  layout has it now, shows its links and drops the bar, and puts it there once more when the
  pointer is released or cancelled (a blur, Tab or the window losing focus does not end the
  drag). A card dragged before its first layout goes back to where the drag found it. Only the
  dragged cards are put back: a rename or move of the file mid-drag still puts the card back and
  drops it to its own stacking order, and opening another document makes a new canvas, so none of
  its nodes is touched. Under auto layout the same gesture first asks "Switch to manual
  layout?": Switch writes `layout: manual` and the order in one edit, Put it back writes nothing.
  View mode, presenting, the live view, a drill-down, a preview and the published viewer never
  drag. The text edit (`src/spec/dialect/tree-edit.ts`) moves each entry whole, with its comments,
  quotes, flow (`children: [a, b]`) or block style, string shorthand and the file's line endings,
  and every result is parsed again and refused unless only that order differs and every comment is
  still there; a list that holds an entry the tree does not draw (a repeated id, an invalid entry)
  is not reordered, and that reason is the one given, before the drawn order is compared. Ids
  never change: a derived id (§11.4) depends on document order when two nodes would derive the
  same id, so a reorder that would hand one node another's id, at any depth below the moved
  entries, writes the old id down as an `id:` on the nodes affected (a string entry becomes
  `{ title, id }`, keeping the title's characters, a trailing no-break space included, and a
  comment on a block scalar's `|` or `>` line), as the marketecture reorder does (§8.9); a file
  without such repeats gains nothing. Re-layout lays
  the tree out again and writes nothing.
- **Publishing.** The published file keeps `variant`, the nested `nodes` (`id`, `title`,
  `description`, `details` (only `label` and `value`), `linkLabel`, `icon`, `ref`, `children`,
  and `expand: true` when the canvas draws the node's frame, DG-116) and `cross` in every form.
  Notes stay private, as for architecture.
- **Export.** PNG and SVG are the whole drawing at zoom 1, cross routes and labels included (no
  sheet ratio).
- **Create.** The Create dialog offers _Tree_ with the starters in `starters/tree/` (Blank,
  Capability tree, Decomposition); a workspace without `starters/tree/blank.yaml` gets a built-in
  Blank (a root with two children).

## 12. Story targets on illustration parts (DG-173)

A story step may name one part of an element's inline illustration: `targets: [figure#layer-3]`
is `<elementId>#<partId>`. The separator is `#` because `.` already means "inside a referenced
diagram" and `a.extra` stays an `unknown-story-target` error. The element resolves exactly as
`figure` does (camera, framing, dimming), and the step also carries
`parts: { figure: ["layer-3"] }` (written order, no repeats). The part id must be a plain id
(`[A-Za-z_][A-Za-z0-9_-]*`); anything else is an `unknown-story-target` error. The compiler does
not know asset content, so a part the asset lacks is a silent no-op at run time, never a
diagnostic. Inside a referenced component only the component box is lit, so a part there is
dropped. Part targets are not arrows and count as ordinary element targets (`camera: fit`).
Implementation: `src/story/resolve-story.ts`; the canvas and the published viewer publish the
active step's map through `IllustrationStoryContext` (`src/illustration/runtime/`).

## 13. Illustration references: `art:` and `::image` slots (DG-170, DG-172)

A contract SVG (a drawing with `data-part` groups and `var(--ink)`-style tokens) is drawn inline,
so it takes the theme's colours. Plain SVG and raster pictures stay `<img>`.

- **`art`** on a marketecture tile and on an architecture node: `design/<slug>` (a bundled
  illustration), `catalog/illustration-primitives/<slug>` (one of the catalog's Illustration
  Primitives, the kit's ready-made drawings, drawn from `/icons/illustration-primitives/<slug>.svg`)
  or `ws/<id>` (an Image asset in the workspace). No other catalog folder is art: its entries are
  icons, placed with `icon:` or `ref:`. It is drawn in place of the icon; the icon (or the
  catalog entry's) is the fallback while it loads and in the offline viewer.
  Precedence: written `art` over a catalog entry's over the default. A value of any other shape
  warns `unknown-art` (shape only; existence is not checked). `art` is kept in the compiled node
  and the viewer manifest.
- **`::image` slots**: `label` (text for the drawing's `label` slot, at most 80 characters),
  `icon` (an icon name drawn in the `icon` slot), `accent` (`green`, `teal` or `navy`, for the
  `accent` slot) and `highlight` (a `data-part` id to emphasise). They apply only to a contract
  SVG and are ignored for other pictures.

## 14. The illustration kind (DG-174)

`kind: illustration` draws a whitepaper figure in the brand line style: hubs, stacks, rings,
cylinders and arrows, placed by hand. It is its own kind, written for a figure; Atlas never derives
it from a technical diagram.

```yaml
diagram: "2"
kind: illustration
projection: flat
title: Retrieval-augmented generation
elements:
  - {
      id: retriever,
      type: tile,
      label: Retriever,
      icon: lucide/search,
      at: [256, 64],
    }
  - {
      id: llm,
      type: tile,
      label: Language model,
      icon: lucide/brain,
      at: [480, 64],
      emphasis: subject,
    }
  - { id: vectors, type: disc-stack, at: [312, 320] }
arrows:
  - retriever -> vectors: { id: search, label: nearest passages }
  - retriever -> llm
story:
  steps:
    - { title: Search, targets: [search, vectors] }
```

### 14.1 Root

| Key          | Value                                                           |
| ------------ | --------------------------------------------------------------- |
| `projection` | `flat` (the default) or `iso` (section 15).                     |
| `elements`   | The figure's elements, drawn in file order (later ones on top). |
| `arrows`     | Arrows between shapes, drawn after every element.               |
| `figure`     | A figure model instead of elements and arrows (section 16).     |

The architecture, sequence, process, tree and ERD keys (`zones`, `nodes`, `flows`, `direction`,
`nodeStyle`, `visual`, `items`, `labelMode`, `labelPlacement`, `acts`) are `not-for-kind`. `title`,
`description`, `documentation`, `theme`, `notes` and `story` keep their meaning. `layout` is
accepted but has no effect: the figure is never arranged.

### 14.2 Placement

Every element has `at`. Under `projection: flat` it is `[x, y]` in pixels on the 8 px grid: the
top-left corner of a box (tile, region, slab, card, screen, cube, the top layer of a stack), the
centre of a hexagon or ring, the centre of the base of a cylinder or disc stack, the anchor point
of a caption, label or badge, and the dot of a leader (`to` is its tail). A value off the grid is
an `off-grid` warning naming the nearest grid point, where it is drawn. Sizes (`size`) are
`[w, h]` (a cube: `[side]`), on the grid too. Coordinates and sizes stay within 0..4096; each list
holds at most 300 items.

### 14.3 Elements

| `type`       | Keys besides `id`, `type`, `at`, `emphasis`               | Default size         |
| ------------ | --------------------------------------------------------- | -------------------- |
| `tile`       | `label`, `ref`, `icon`, `art`, `caption`, `size`, `frame` | 112 × 88             |
| `caption`    | `text`, `anchor`, `width`, `strong`, `small`              | -                    |
| `badge`      | `letter`                                                  | -                    |
| `region`     | `size`, `title`, `fill`, `line`                           | 320 × 192            |
| `slab`       | `size`, `texture`                                         | 192 × 96             |
| `stack`      | `size`, `layers`, `gap`                                   | 192 × 64 per layer   |
| `card`       | `size`, `title`, `fill`                                   | 160 × 96             |
| `screen`     | `size`, `icon`                                            | 128 × 88             |
| `cube`       | `size`                                                    | 48                   |
| `cylinder`   | `radius`, `height`                                        | radius 32, height 48 |
| `disc-stack` | `radius`, `count`                                         | radius 32, 3 discs   |
| `hexagon`    | `radius`, `title`, `fill`, `icon`                         | radius 64            |
| `ring`       | `radius`, `thickness`, `segments`, `line`                 | radius 72, 24 thick  |
| `label`      | `text`, `anchor`, `for`, `width`, `strong`, `small`       | -                    |
| `leader`     | `to`, `text`, `for`, `width`                              | -                    |

- A key of another type is a `bad-element` error (anchored on the key).
- `fill` is `paper` or `wash`; a card or hexagon also takes `accent`, `accent-2` or `ink`, a solid fill
  drawn with paper ink and a paper icon on it (a region with one of those is `bad-element`). A
  region's `line` is `solid` or `dashed`; `anchor` is `start`, `middle` or `end`.
- `width` on a caption, label or leader wraps its text at that many pixels (words kept whole,
  one `text` element per line, 1.3 line height); omitted, the text stays on one line. `strong`
  sets a caption or label in the bold weight without the subject's accent (a name, a heading);
  `small` in the small text size (a note, an eyebrow). Free text standing inside a filled box (a
  card, a screen, a framed tile, a region or hexagon with a fill) takes that box's ink: paper on
  a solid fill, ink on paper or wash, whatever surface the figure sits on.
- A hexagon's `icon` (vendor/name) is drawn above its title, centred; an unknown name is
  `unknown-icon` and the hexagon is drawn without it.
- A tile's `frame` is `box` (the default) or `none`: the icon and label without the box, as a
  whitepaper draws a bare line icon; arrows still attach to the tile's box. A tile whose `label`
  is written empty (`label: ""`) is its icon alone, and a bare tile's icon then fills the box.
- A stack's `layers` are listed bottom first; each has `id`, `emphasis` and `texture`. Layers sit
  one grid-rounded step apart (`gap`, default 16, is the space between them). A ring's
  `segments` run clockwise from the top; each has `id`, `label`, `icon` and `emphasis` (the icon
  sits just outside the ring at the segment's middle, the label beyond it). A ring's `line` is
  `solid` (the default) or `dashed`, a cycle: each segment is a dashed arc ending in an arrowhead,
  its icon stands on the ring where the segment starts and its bold label beyond, as a lifecycle
  wheel is drawn. A stack without
  `layers` is `missing-prop`; a stack or ring with none is not drawn.
- `ref` on a tile is a catalog reference only (`catalog/…`), never a component; it supplies the
  label and icon the tile does not write. A component reference is `bad-ref`.
- `art: design/<slug> | catalog/illustration-primitives/<slug> | ws/<id>` draws a contract
  illustration in the tile in place of its icon, as in section 13.
- `for` on a label or leader names the element it describes (`unknown-endpoint` if none has
  that id).
- Ids are optional on elements (derived from the label, title, text or ref, else the type) and
  share one space with layer, segment and arrow ids (`duplicate-id`). A drawn id is a
  `data-part`, so it starts with a letter and has at most 64 characters.

### 14.4 Arrows

`arrows` holds `a -> b`, `a <- b` and `a <-> b` strings, the same with a mapping value
(`a -> b: { label: …, line: dashed }`), or objects with `from` and `to`. Keys: `id`, `label`,
`line` (`solid`, `double`, `dashed`, `dotted`), `head` (`end`, `start`, `both`, `none`; objects
only, the sugar names the heads), `route` (`auto`, `straight`, `elbow`) and `emphasis`. Ends are
shapes (tile, region, slab, stack, card, screen, cube, cylinder, disc-stack, hexagon, ring), never
text or marks. An unwritten id is `<from>-><to>`; the drawing's part is the authored id, else
`<from>-to-<to>`. `auto` draws straight where the two shapes face each other and with one bend
otherwise; two overlapping shapes leave no room, and the compile reports `arrow-not-drawn` (a
warning; the rest of the figure still draws).

### 14.5 The subject

`emphasis: subject` marks the one thing the figure is about: drawn in the accent colour with the
1.5 px stroke (a caption or label in the subject weight). At most one element, layer, segment or
arrow carries it; each further one is `too-many-subjects`, naming the one already chosen.
Everything else is drawn with 1 px hairlines in the seven colour tokens (`ink`, `ink-faint`,
`paper`, `wash`, `shade`, `accent`, `accent-2`); a file cannot name any other colour or stroke.

### 14.6 Stories and notes

A story target names an element, an arrow (by its dialect id), or `<element>#<layer or segment>`
(`product#contract`); anything else is `unknown-story-target`. A callout's `at` and a note's `at`
name an element. The whole figure is one node, so a step lights the figure and carries the parts
it names (`parts: { figure: [...] }`); the drawing highlights them as for an inline illustration
(section 12).

### 14.7 Drawing, canvas and publishing

- The compile produces one node, `illustration/figure` (id `figure`, else `figure-2`, … so it
  never equals an element id), and no edges. Its data carries the normalized figure, its drawn
  size, the icons and art references it names, and each arrow's part id.
- The node draws the figure as a contract SVG (`data-part` on every element, layer, segment and
  arrow) through `InlineIllustration`, so it takes the theme's colours, hover and story parts like
  any inline illustration. The canvas offers no direction, re-layout or dragging: the layout
  family is `illustration` with `manual: none`.
- Icons are read from the icon index and converted for the drawing. An icon the contract cannot
  carry (a Lucide glyph, a raster, an SVG with `<use>`, a clip, a mask or a gradient) is drawn as a
  placeholder box. Art loads as in section 13; in the offline viewer it falls back to the tile's
  icon, else the placeholder. The published viewer embeds every icon the figure names and keeps
  the illustration keys in its manifest.
- Create offers _Illustration_ with the starters in `starters/illustration/`; a workspace without
  `starters/illustration/blank.yaml` gets a built-in Blank (two tiles and one arrow).
- Whitepaper examples: `src/spec/dialect/__fixtures__/illustration/` (fragmented, centralized,
  federated, anatomy, RAG).

### 14.8 Implementation and the isometric seams

The drawing kit (camera, primitives, scene, tokens, SVG writer and icon converter) lives in
`src/illustration/kit/`; the `.claude/skills/atlas-illustration` skill re-exports it, so the
skill's hand-made assets and the app's figures come from one renderer. A mirrored TypeScript
renderer was rejected because two copies would drift. `src/illustration/kind/render-scene.ts`
turns a figure into kit parts; `src/spec/` stays React-free.

The isometric projection (DG-175) plugs in at four places, each keyed by projection:
`IMPLEMENTED_PROJECTIONS` (`src/spec/dialect/illustration-types.ts`), the point rule in
`normalize-illustration.ts` (iso reads `[col, row, level]` cells), `ILLUSTRATION_CAMERAS` and
`cameraFor` (the camera), and `ELEMENT_BOXES` (the screen box an arrow attaches to). With no
camera, the renderer draws nothing and the file still checks. DG-175 filled them; section 15
describes the result.

Known limit: the kit's own flat `stack` primitive places layers off the grid, so
`render-scene.ts` composes a stack from slabs one grid-rounded step apart.

### 14.9 Free drawings (DG-183)

An illustration may be drawn by hand (or by an AI client) instead of placed: the root `svg` holds
one SVG drawing, written as a literal block, and `parts` documents its parts. The drawing is the
whole figure, so `svg` beside `elements`, `arrows` or `scene` is `bad-svg`.

```yaml
diagram: "2"
kind: illustration
title: Streaming data pipeline
svg: |
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 280">
    <g data-part="processor" data-hover="glow">
      <rect x="248" y="72" width="144" height="136" rx="12" fill="var(--wash)" stroke="var(--ink)"/>
      <circle data-part="status" data-motion="pulse" cx="372" cy="92" r="6" fill="var(--accent)"/>
    </g>
    <path data-part="load" data-motion="draw flow" d="M392 140 H480" stroke="var(--accent)"/>
  </svg>
parts:
  processor:
    {
      title: Stream processor,
      documentation: Filters and joins events as they arrive.,
    }
  status: { title: Running }
story:
  steps:
    - {
        title: Process,
        targets: [processor],
        callouts: [{ at: status, text: Pulses while it runs. }],
      }
```

- **Rules.** The drawing follows the contract of an uploaded illustration (section 13: the `data-*`
  attributes; no script, event attributes, links, images, `foreignObject` or external references),
  checked by the same code as an upload (`server/managed/svg-contract.mjs`, figure mode). Paint with
  the seven colour tokens as `var(--token)` so the figure follows the theme; a literal colour is
  accepted but stays the same in light and dark. A figure additionally admits:
  - SMIL animation: `animate`, `animateTransform` and `animateMotion` (with `mpath` to a local
    path), changing shapes, colours, opacity and transforms only; never `href`, `style`, an event
    attribute or a `url()` value. `set` is refused.
  - One `<style>` per drawing holding only `@keyframes` and rules whose selectors are element
    names, `#id`, `[data-part=…]`, `[data-motion=…]`, `[data-hover=…]`, descendant combinators and
    `:hover`/`:focus`, over drawing properties (fill, stroke, opacity, transform, animation and
    the like). No `@import`, `@media`, `@font-face`, comments, quoted strings, escapes, `url()`,
    `!important` or `var()` of a name other than the tokens; an animation must name a keyframe of
    the same sheet. Atlas scopes the sheet to the one drawing, renames its ids and keyframes, and
    plays it only under `prefers-reduced-motion: no-preference` on screen.
  - `data-motion="draw | flow | pulse"` (up to all three, space separated): Atlas draws the
    element on at load, runs a dash along it, or pulses it. Every motion, the drawing's own
    animation included, stops under reduced motion and in print, which shows the rest state.
  - Limits: 256 KiB of SVG text, 5 000 elements, 512 rules and keyframe blocks.
- **Size.** The root `<svg>` writes `viewBox` (or `width` and `height`, with or without `px`); the
  figure is that size, scaled to fit 4096 px. A drawing without one is `bad-svg`.
- **Parts.** Each `data-part` id is a part the figure exposes: hover, keyboard focus, story
  highlights and callouts work on it. `parts.<id>` takes `title` and `documentation` (Markdown),
  shown in the part's hover card. A `parts` key the drawing does not name is `unknown-part`, with
  the nearest id as a quick fix; `parts` without `svg` is `bad-svg`.
- **Stories and notes** name parts: a story target, a callout's `at` and a note's `at` must be a
  `data-part` of the drawing, else `unknown-story-target` or `unknown-note-target` (`The drawing
has no data-part="…"`, with the nearest id). A step's parts include the parts drawn inside the
  named one, as in section 12.
- **Errors.** A refused drawing is one `bad-svg` error whose range is the line of the block where
  the check stopped; the editor's message names the line and column inside the drawing. A hosted
  save, a publication and an MCP write go through the same check, so none stores a refused drawing;
  their diagnostics carry the code and that YAML position with the hosted generic message.
- **Drawing.** The canvas, the published viewer and an exported HTML view draw the drawing as
  written and play its motion. A picture of the figure (PNG or SVG export, and a document's
  embedded figure) shows the rest state, as print does. Clicking a part opens no inspector form;
  the part's card shows its documentation.
- **Compile.** The figure node's data carries `svg` (empty when refused), `parts` and `partCount`;
  the viewer manifest keeps both keys. Example: `src/spec/dialect/__fixtures__/illustration/animated-pipeline.yaml`.

| Code           | Severity | Message (template)                                                                             |
| -------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `bad-svg`      | error    | The upload refusal sentence, then `(line <n>, column <m> of the drawing)`; or the rule broken. |
| `unknown-part` | error    | `The drawing has no data-part="<id>"; did you mean "<near>"?` (on the `parts` key)             |

## 15. Isometric illustrations (DG-175)

`projection: iso` draws the same figure in the isometric camera of the drawing standard: slabs
whose right faces take the `shade` tone, stacks of plates, solids and props standing on them, face
details, and arrows along the iso axes. Everything in section 14 holds except where this section
says otherwise.

```yaml
diagram: "2"
kind: illustration
projection: iso
title: Five platform layers
elements:
  - id: pile
    type: stack
    at: [0, 0, 0]
    size: [4, 4]
    gap: 2
    layers:
      - { id: sources }
      - { id: storage, texture: true }
      - { id: semantics, emphasis: subject }
  - {
      id: storage-note,
      type: leader,
      at: [4, 2, 2],
      to: [6, 0, 2],
      text: Storage,
      for: pile,
    }
story:
  steps:
    - { title: Sources, targets: [pile#sources] }
    - { title: Storage, targets: [pile#storage] }
```

### 15.1 Cells

Every `at` (and a leader's `to`) is a cell `[col, row, level]` of whole numbers. A cell is 32 px
and a level 16 px; `col` runs down-right on screen, `row` down-left and `level` up, so a figure is
written without arithmetic. Columns and rows run from -64 to 64, levels from -64 to 64.

- The level of an element is the height of the surface it stands on. A slab's top face is at its
  level (the plate hangs below it), so a card, screen, tile or cube on a slab at level 0 is at
  level 0 too.
- `at` is the back corner of a footprint (tile, slab, stack, card, screen, cube, block, panel),
  the centre of a cylinder, cone, disc stack, hexagon or ring, the anchor of a caption, label or
  badge, and a leader's dot. A pipe has no `at`: it runs through its `path` of cells. A leader whose `to` is `[col + k, row - k, same level]` runs straight right.
- `[x, y]` (two numbers) is a `bad-element` error: pixels belong to `projection: flat`. A value
  between cells is an `off-grid` warning naming the nearest cell, where it is drawn. A value off
  the sheet is `out-of-range` (an error), drawn at the edge.

### 15.2 Sizes and lengths

| `type`       | `size`                                     | Default            |
| ------------ | ------------------------------------------ | ------------------ |
| `tile`       | `[w, d]` cells; the drawing stands upright | 1 × 1              |
| `slab`       | `[w, d]` cells                             | 4 × 3              |
| `stack`      | `[w, d]` cells per layer; `gap` in levels  | 4 × 4, gap 2       |
| `card`       | `[w, d]` cells, a sheet lying on the floor | 2 × 2              |
| `screen`     | `[w, h]`: width in cells, height in levels | 2 × 3              |
| `cube`       | one number: its side in cells              | 1                  |
| `cylinder`   | `radius` in cells, `height` in levels      | radius 1, height 2 |
| `disc-stack` | `radius` in cells, `count`                 | radius 1, 3 discs  |
| `hexagon`    | `radius` in cells                          | radius 2           |
| `ring`       | `radius` and `thickness` in cells, flat    | radius 3, band 1   |
| `block`      | `[w, d]` cells; `height` in levels         | 1 × 1, height 1    |
| `panel`      | `[w, h]`: width in cells, height in levels | 2 × 2              |
| `cone`       | `radius`, `top` in cells; `height` levels  | radius 1, top 0, 2 |
| `pipe`       | `path`: two or more cells                  | none               |

Every size, radius, band, height and gap is a whole number: a fraction is `off-grid`, a value
below 1 or above its limit (24 cells for a side, radius or band; 64 levels for a height; 16 for a
gap) is `out-of-range`. A size of the wrong shape (a pair on a cube, one number on a slab) is
`bad-element`. A stack's first layer has its top at `at`; each next layer's top is `gap` levels
higher, so a gap above 1 explodes the pile.

The solids (DG-182) exist only under `projection: iso`; under `flat` each is a `bad-element`
error on its `type`, and is not drawn.

- `block`: a solid box, `size: [w, d]` and `height`; `rounded: true` rounds its upright corners.
- `panel`: an upright board, `size: [w, h]`. `facing: left` (the default) puts its front on the
  left face and runs it along the columns; `facing: right` puts it on the right face, along the
  rows. Any other value is `bad-element`. `lift` (levels, default 0) hangs it above its `at`.
- `cone`: `radius` at the base, `top` the radius of its top (0 a point, more a frustum), `height`.
- `pipe`: `path` is a list of 2 to 16 cells, each leg running along one axis (`col`, `row` or
  `level`). A diagonal leg, a single cell or a repeated cell is a `bad-element` error, and the
  pipe is not drawn; a missing `path` is `missing-prop`, and an `at` on a pipe is `bad-element`.
  A pipe is not an arrow end.

### 15.3 What iso refuses

`region` has no isometric meaning: under `projection: iso` it is a `bad-element` error on its
`type`, and it is not drawn (draw the area as a slab). Every other type keeps its keys.

### 15.4 Depth and arrows

- The painter's order is computed from the camera and never written: of two shapes that overlap
  on screen, the farther one is drawn first, and a stack is drawn bottom layer first. Labels,
  captions and leaders are drawn over the shapes by default. Labels and captions with
  `textPlane: top` participate in depth ordering, so nearer solids can hide them.
- An arrow runs along the iso axes. Two shapes apart on the floor are joined straight along `col`
  or `row` where their footprints face each other, else with one bend (along `col`, then
  `row`); a lower end climbs to the higher end's level. Two shapes one above the other are joined
  by one upright line that stops short of the upper shape (below an upright prop's label).
  `route: straight` draws one direct line. Two shapes that overlap at one height leave no room:
  the compile reports `arrow-not-drawn`.

### 15.5 Drawing

Strokes, colours, the subject, stories, the figure node and publishing are as in section 14: one
contract SVG through `InlineIllustration`, so the theme (light and dark), hover, story parts and
print behave the same. Slabs and stack layers carry `data-hover="lift"`; a stack's layers are
parts, so a story can step through a pile layer by layer (`pile#storage`). Iso examples:
`layer-pile`, `saas-three-slabs` and `exploded-stack` in `src/spec/dialect/__fixtures__/illustration/`.
`data-warehouse-scene` and `edge-device-scene` show the solids, face details and a scene.
An isometric stack with two or more layers can be opened on screen: hover a layer, click to
hold it, or step through the layers with the arrow keys. With no selection or hover, the top
layer stays focused and its objects are raised. Escape returns to that resting focus; a
walkthrough holds its target layer open for that step. Layers above it lift
as a group with a small overlap at the back corner. Stack baseplates have rounded corners.
The focused layer stays opaque while other layers fade and desaturate. Numbered story markers
for illustration parts sit beside their targets and travel with an opening layer.
Reduced motion changes this state instantly;
print retains the authored rest state.

Props entirely inside a stack footprint at exactly a layer's elevation belong to that layer
and move with it. Labels and leaders naming the stack with `for` at that elevation also move
with the layer. Arrows whose two endpoints belong to the same layer move together. Other
parts remain outside. Keep related parts on the same elevation and avoid overlapping stack
footprints when using this convention. The resting canvas hugs the artwork, with room at the
right for story controls. Opening can extend beyond that resting frame without permanent blank
headroom. Original positions and part IDs remain unchanged in the saved document.

The iso rules live in `src/spec/dialect/illustration-iso.ts` and
`normalize-illustration-iso.ts`; the drawing in `src/illustration/kind/render-iso.ts`.

Stack objects rest at 2.5% of their authored height while their layer is unfocused, then
rise to full height during the 400 ms opening transition. Their floor footprint stays fixed.
Reduced motion applies the final geometry immediately; printing restores authored geometry.
A walkthrough targeting a stack part frames that layer's artwork and labels rather than the
whole figure. This framing is shared by the interactive camera and step exports.

### 15.6 Face details

A `block`, `slab` or `cube` takes `details: { top, left, right }`, one list per face (`left` is
the face toward +row, `right` toward +col); a `cylinder` takes `top` only, and a `panel` takes one
list, drawn on its front. Other types take no details (`bad-element`), and so does a face a type
lacks (a `front` on a block).

```yaml
- id: warehouse
  type: block
  at: [5, 0, 0]
  size: [3, 3]
  height: 3
  details:
    left:
      - { text: [8, 8, 48], lines: 3 }
      - { bars: [8, 26, 40, 16], values: [0.3, 0.6, 0.9, 0.5], accent: 2 }
    right:
      - { ports: [10, 36], count: 4, pitch: 12 }
```

Each detail names exactly one preset, as the key that holds its place. Coordinates are whole
pixels on the face, `u` right and `v` down from the face's back top corner (a value between pixels
is an `off-grid` warning, drawn at the nearest):

| Preset   | Place                   | Options                                                         |
| -------- | ----------------------- | --------------------------------------------------------------- |
| `text`   | `[u, v, w]`             | `lines` (1 to 8), `gap` px, `accent: true`                      |
| `bars`   | `[u, v, w, h]`          | `values` (1 to 16 numbers, 0 to 1), `accent` (a bar index)      |
| `spark`  | `[u, v, w, h]`          | `values`, `accent: true`                                        |
| `label`  | string, 1–80 characters | `at: [u, v]` baseline, `size` px (default 12), `accent` boolean |
| `grille` | `[u, v, w, h]`          | `pitch` px                                                      |
| `ports`  | `[u, v]`                | `count` (1 to 16), `pitch` px, `r` px                           |
| `led`    | `[u, v]`                | `r` px                                                          |
| `screen` | `[u, v, w, h]`          | none                                                            |
| `icon`   | `icon: <name>`          | `at: [u, v]`, `size` px; the name as for a tile's `icon`        |

The colours are the house tones; the only colour choice is `accent`. An unknown preset, two
presets in one detail, an unknown key or a colour key (`fill`, `stroke`) is a `bad-element` error.
A face is `w × h` pixels: a top `w × d` cells, a left face `w` cells by the height, a right face
`d` cells by the height, a slab's side 8 px high, a panel's front its `size`. A detail that reaches
past its face is an `out-of-range` warning that names the face's size, and it is drawn where it is
written: a face does not clip its details.

### 15.7 Scene

A root `scene` (only under `projection: iso`; under `flat` it is a `bad-element` error) stages the
whole figure: the faded floor grid is drawn first, then every element and arrow inside one group
that lifts gently on hover. Each part keeps its own hover, and stories step through the elements by
their own ids as before.

```yaml
scene:
  grid: true # the floor grid (default true)
  float: true # the figure floats on hover (default true)
  plinth: true # a base under the figure; absent or false: none
```

- There is no plinth unless the file asks for one. `plinth: true` fits one under the elements, a
  cell past their footprint, its top at the lowest element's level. A mapping
  `plinth: { at, size, height }` places it: `at` is its back corner cell and the level of its
  top, where the figure stands; `size` is `[w, d]` cells and `height` levels (default 1). A key
  left out of the mapping is fitted.
- The grid reaches three cells past the figure (or the plinth) on the ground level.
- Without a `scene`, the figure is drawn exactly as before: no grid, no group, no plinth.
- The scene's parts take the id `scene` (and `scene-grid`, `scene-plinth`); when an element
  already uses one, they take the next free `scene-2`, `scene-3`, ….

Isometric `label`, `caption`, `card` and `hexagon` elements accept `textPlane: top` to
project their text onto the top surface. The default, `textPlane: screen`, preserves upright
text and existing diagrams. This changes the text basis, not the element's placement or ID.

## 16. Figure models (DG-472)

An illustration may be described as an object instead of placed or drawn: the root `figure` holds
one `atlas-figure/1` model (solids, how the parts mount on one another, one hero or one hero
family and its states), and `parts` documents the model's parts. Atlas derives the still from the
model in the line look. A figure is the whole figure: exactly one of the four bodies `elements`
(with `arrows`), `scene`, `svg` and `figure` is written.

```yaml
diagram: "2"
kind: illustration
title: A crate with a lid
figure:
  model: atlas-figure/1
  intro: stack
  hero: lid
  parts:
    - id: body
      solids:
        - rrect: [-60, -40, 60, 40]
          r: 6
          span: [0, 48]
          marks:
            - { face: front, rrect: [-24, 16, 24, 34], r: 2 }
    - id: lid
      mounts: { on: body, from: up }
      solids:
        - { rrect: [-63, -43, 63, 43], r: 7, span: [48, 57], crease: 2.6 }
      states:
        lift: { move: [0, 0, 4] }
        off: { move: [0, 0, 16] }
      on: { hover: lift, click: { to: off, hold: 800 } }
      clock: tween
parts:
  body: { title: Crate }
  lid: { title: Lid, documentation: Lifts off to show what the crate holds. }
story:
  steps:
    - {
        title: The lid,
        targets: [lid],
        callouts: [{ at: body, text: Holds the parts. }],
      }
```

Six worked models: `src/illustration/figure/models/*.figure.yaml`.

### 16.1 The model

A model is data. Every value is a number, a part or state id, a word from a closed list, or (only
`dense`) `true` or `false`. There are no expressions, no script, no reference outside the file,
no colour and no timing value other than `hold`. An unknown field is refused at every level.

| Field                | Value                                                                                                                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`              | `atlas-figure/1` (required).                                                                                                                                                                                          |
| `intro`              | `stack` (each part arrives along its `mounts.from`, the hero last), `draw` (its lines draw on) or `none` (required).                                                                                                  |
| `hero`               | One part id, or a hero family: a list of 2 to 12 part ids with the same solids up to a move and the same states, `on` and `clock` (required).                                                                         |
| `parts`              | 1 to 24 parts (required). The first is the root and mounts on nothing; every other part mounts on one earlier part, without a cycle.                                                                                  |
| `dense`              | `true` when the figure has more than 16 solids (repeats counted).                                                                                                                                                     |
| part `id`            | A part id (`[A-Za-z][A-Za-z0-9_-]{0,63}`), unique in the figure.                                                                                                                                                      |
| part `mounts`        | `{ on: <part id>, from: up \| front \| side \| [x, y, z] }`: the part it rests on and the direction it arrives from (a word, or a unit axis vector: one of `[±1, 0, 0]`, `[0, ±1, 0]`, `[0, 0, ±1]`).                 |
| part `solids`        | 1 or more solids; at most 80 in the figure, repeats counted.                                                                                                                                                          |
| part `tone`          | `edge`, `mid` or `lo`. The hero takes no tone.                                                                                                                                                                        |
| part `states`        | Only on the hero or a part of its family: 1 to 4 named poses `{ move: [x, y, z], turn: { about: [x, y, z], axis: x \| y \| z, degrees } }`. `rest` is the pose every part returns to and is not a state name.         |
| part `on`            | `{ hover: <state>, click: <state> \| { to: <state>, hold: 0..5000 } }`; `hold` is milliseconds.                                                                                                                       |
| part `clock`         | `tween` or `spring`.                                                                                                                                                                                                  |
| solid footprint      | Exactly one of `rrect: [x0, y0, x1, y1]` (with optional corner `r`), `circle: <radius>` with `at: [x, y]`, or `polygon:` 3 to 64 points `[x, y]`.                                                                     |
| solid `axis`, `span` | The axis it is extruded along (`x`, `y` or `z`, default `z`) and the extent `[from, to]` along it.                                                                                                                    |
| solid `crease`       | A number: the ring drawn round an upright solid's top (axis `z` only, never on a repeated solid; under half the footprint's shorter side).                                                                            |
| solid `marks`        | Line drawings on one face (a `line` has exactly two ends, and they differ): `{ face: up \| front \| side, line: [[x, y], [x, y]] \| rrect: […] (with `r`) \| circle: <radius> with `at` }`; at most 32 in the figure. |
| solid `repeat`       | `{ count: 2..24, step: [x, y, z] }`: the solid repeated along a step.                                                                                                                                                 |

Every coordinate, radius, move and step lies within plus or minus 1000 model units; `degrees`
within plus or minus 360. The still's geometry is checked too: a part rests on the face it mounts
on, and no state pushes a part into the part it mounts on.

### 16.2 The still is derived

The still is never written in the file and never stored beside the model: the normalized document
keeps the model exactly as written, and the compile derives the still from it, the same still for
the same model and title. The figure node's data carries it as a free drawing's does (section
14.9: `svg`, `parts`, `partCount`), so the canvas, the published viewer and an exported view draw
it through the free drawing's path; the viewer manifest keeps `figure` and `parts`. A refused
model is not derived (`svg` is empty). The still's accessible name (its root label and title) is
the figure's title without what the figure contract refuses in an attribute value (colons, hidden
characters, characters XML does not allow, backslashes; brackets become square brackets), at most
160 characters, while the figure keeps the title as written.

Named frames (the assembly part of the way through, the hero in its click state) are not part of
the file format. The hosted build tools return them with the still, in the response only
([hosted MCP tools](managed-mcp.md)).

### 16.3 Parts, stories and notes

Each model part is a named part of the figure: hover, keyboard focus, story highlights and
callouts work on it. `parts.<id>` takes `title` and `documentation` (Markdown), shown in the part's
hover card. A `parts` key that names no model part is `unknown-part`, with the nearest id as a
quick fix. A story target, a callout's `at` and a note's `at` must be a model part id, else
`unknown-story-target` or `unknown-note-target` (`The figure has no part "…"`, with the nearest
id).

### 16.4 Refusals

- `figure` beside `elements`, `arrows`, `scene` or `svg` is a `bad-figure` error on that key.
- `figure` that is not a mapping is `wrong-type`.
- `projection` beside `figure` is accepted and ignored, as beside a free drawing: the still is
  always drawn at the line look's camera.
- Every finding of the model and of its still's geometry is a `bad-figure` error on the field it
  names, for example `figure.parts[2].mounts.on` for a mounting cycle or
  `figure.parts[0].solids[0].repeat.count` for a count out of bounds. The message begins with that
  path. Nothing in a figure throws; every refusal is an issue.
- A still the figure contract (section 14.9) refuses, or one with no size, is a `bad-figure` error at
  `figure`, and its `svg` is empty.

| Code           | Severity | Message (template)                                                                                           |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `bad-figure`   | error    | `<path>: <what is wrong>`; or `A figure model (figure) is the whole figure; remove <key>, or remove figure.` |
| `unknown-part` | error    | `The figure has no part "<id>"; did you mean "<near>"?` (on the `parts` key)                                 |

### 16.5 Not in version 1

A part that follows the pointer continuously, cut-outs and openings, more than one hero family,
free curves, text on a face, and camera moves written in the file. How the figure is drawn (its
style and hero drawing) is not part of the model; it is the file's `display` (section 16.6).

### 16.6 Display: style and hero drawing (DG-476)

The root `display`, beside `figure` and never inside it, says how the figure is drawn. It is
optional; without it the figure is drawn as before: the line style, the hero in the accent line.

```yaml
display:
  style: line # line, accent, dots, pencil or walls (default line)
  hero: dark-line # accent-line or dark-line, for style line only (default accent-line)
```

| Style    | Live figure                                                                            | Still (page, document, export)       |
| -------- | -------------------------------------------------------------------------------------- | ------------------------------------ |
| `line`   | Line drawing; the hero's outline in the accent (or ink, `dark-line`)                   | The same line still                  |
| `accent` | Line drawing; the hero filled with the accent, its side a darker tone                  | The same, with the solid accent hero |
| `dots`   | The drawing as a grid of dots                                                          | The line still                       |
| `pencil` | Drawn by hand in pencil, shaded by hatching; the hero in accent pencil                 | The line still                       |
| `walls`  | Thin outlines, each wall printed with a band of digits or a grid; the hero flat accent | The line still                       |

The accent comes from the page's theme, light or dark, as every other tone does; the accent's
side tone is derived from it per theme. A file never holds a colour.

- `dots`, `pencil` and `walls` are drawn by the live figure only, and each is loaded only when a
  figure on the page uses it. When it cannot load, or the browser draws no live figure, the
  figure is drawn in line and stays usable.
- Printing a page prints what the screen shows: a `line` or `accent` figure prints its still; a
  live figure in another style prints a frame of itself at rest, drawn at 300 dpi of its size on
  the page (its longest side at most 8192 pixels, or the browser's limit if lower). A frame larger
  than 50 MB as PNG is printed as it is and announced, never reduced; a frame that cannot be drawn
  prints the line still and is announced.
- A document reference may draw the figure another way than its file says:
  `::diagram{ref=… figurestyle=… figurehero=…}` takes the same words and lays them over the file's
  `display`, key by key (the file is unchanged). A reference to anything but a figure model
  ignores them.

| Code         | Severity | Message (template)                                                                                              |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------- |
| `bad-figure` | error    | `A figure's style is line, accent, dots, pencil or walls, not "<value>".` (on `display.style`)                  |
| `bad-figure` | error    | `A figure's hero is accent-line or dark-line, not "<value>"; …` (on `display.hero`)                             |
| `bad-figure` | error    | `"<key>" is not a key of display; it reads style and hero …` (on `display.<key>`)                               |
| `bad-figure` | error    | `display says how a figure model is shown; write a figure, or remove display.` (on `display`, without `figure`) |
| `bad-figure` | warning  | `The hero drawing is the line style's choice; …` (on `display.hero`, beside a style other than `line`)          |
