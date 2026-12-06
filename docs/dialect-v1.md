# Architecture diagram dialect v1 — reference

Dialect v1 is v0 (`docs/dialect-v0.md`, which stays frozen as written) plus a handful of new
keys, all under DG-26: `component` / `story` / `visual` at the root, `docs` / `status` on a
zone or node, and `ref` / `expand` on a node. This file documents only the delta; for the
pipeline, the zones/nodes/flows/styles/notes keys, ids and positions unchanged from v0, read
`docs/dialect-v0.md` first. Code: `src/spec/dialect/` (React-free). Fixtures:
`src/spec/dialect/__fixtures__/`, checked live at `#dev/spec-check`.

## 1. What v1 adds

| Key             | Where      | Type                                              | Default | Example                                                    |
| --------------- | ---------- | ------------------------------------------------- | ------- | ---------------------------------------------------------- |
| `component`     | root       | `{ icon?, description?, extensionPoints? }`       | none    | `component: { description: A tenant. }`                    |
| `documentation` | root       | string (Markdown, at most 100,000 UTF-8 bytes)    | none    | `documentation: \|` followed by an indented Markdown block |
| `story`         | root       | `{ steps, autoplay? }` (Stories)                  | none    | `story: { steps: [] }`                                     |
| `visual`        | root       | typed visual structure (DG-36)                    | none    | `visual: {}`                                               |
| `acts`          | root       | list of lists of top-level zone ids (DG-122)      | story   | `acts: [[edge], [cloud], [warehouse, distribution]]`       |
| `docs`          | zone, node | string (a URL or a document section link)         | none    | `docs: https://docs.example.com/guide`                     |
| `links`         | zone, node | list of link targets or `{ to, title }` (DG-286)  | none    | `links: [{ to: ws/<id>, title: Payments design }]`         |
| `status`        | zone, node | enum: `ok`, `degraded`, `down`, `planned`         | none    | `status: degraded`                                         |
| `audience`      | zone, node | enum: `internal`, `customer` (architecture)       | none    | `audience: internal`                                       |
| `ref`           | node       | string, a reference path (§2)                     | none    | `ref: catalog/aws/rds`                                     |
| `expand`        | node       | boolean; only on a diagram reference              | `false` | `expand: true`                                             |
| `fill`          | zone, node | a theme fill name (DG-415, dialect-v0 §5.5)       | none    | `fill: infra`                                              |
| `outline`       | zone, node | enum: `solid`, `dashed` (DG-415, dialect-v0 §5.5) | none    | `outline: dashed`                                          |

`component` marks and describes a diagram meant to be referenced by another one (its icon and
one-sentence description, shown where the reference collapses). `story` defines a guided
walkthrough (§3). `acts` puts the story's acts in rank bands, inferred from the story when
unwritten (`docs/dialect-v0.md` §3.3). `visual` is a typed structure consumed by the visual lens. See [composition and view switching](layout-composition.md) for grouping, summaries, exact zone boundaries and flow provenance.
`docs` and `status` appear in node details. Status is authored on the node; catalog references
can supply description and documentation when those fields are unwritten (§2.2). The details
reader resolves that catalog metadata without adding fields to the source YAML. Any
unrecognized top-level, zone or node key is still `unknown-prop` (a warning), as in v0.

`badge` (owner decision 2026-10-21) is an optional chip after an architecture zone's title,
any short text: `badge: Customer managed`. Without it the zone shows no chip. `owner` sets only
the zone's border, fill and legend entry; it no longer draws its word (for example
"CUSTOMER MANAGED" or "SAAS") as a chip, which the text could not switch off. Screen readers
still announce the owner. A zone's `badge` is not a zone-only key, so it does not make an entry
a zone.

`style: { canvas: dark }` (DG-416) is read in v1 exactly as in v0 (`docs/dialect-v0.md` §2): the
dark diagram canvas in every lens and host, independent of the application's light or dark mode.
A v1 story's scenes and a document's embedded figure draw it the same way. `style: { canvas: none }`
(DG-468) draws no ground panel (no fill, border, radius or shadow) for architecture and
marketecture, in v1 as in v0; any other kind refuses it with `not-for-kind`.

One frame per embed (DG-468, owner decision 2026-11-29): when a document draws a frame around an
embedded diagram (`::diagram{frame}` `plain` or `card`; on paper only a chosen `card`), the diagram
is drawn without its own ground panel; with `frame="none"` the diagram's own canvas is the only
frame. Without a written frame (or a design's `figures.diagram-frame`) a document draws none on
the Web (DG-568): no card and no light ground panel. A `dark` canvas keeps its ground everywhere.

`audience` (DG-138) says who may see an architecture zone or node in exported output.
`internal` draws an outline "Internal" badge first in the node's badge row, or in the zone's
header before its `badge` chip, and leaves the element out of customer output; `customer` means
the same as leaving the key out. Customer output leaves out an internal element with
everything inside it, every flow with an end on a removed element, and every zone the removal
leaves empty. A chain of flows is cut at the removed element: each hop touching it goes and no
flow is added to bridge the gap. Notes, `supports` entries, story step targets, callouts and
acts, and visual-lens entries naming a removed element go with it, as does a story step whose
targets were all removed and any comment attached to a removed item. An internal element
inside a referenced component is left out before the component is expanded, and an internal
reference node goes with its expansion. The figure is then laid out again from what remains,
so no gap or placeholder shows where the element was. Text written in the elements that stay
(titles, descriptions, notes, step text) is not rewritten, so wording there that mentions a
removed element remains. An `audience` value other than `internal` or `customer`, or an
internal mark the omission cannot act on (for example behind a YAML alias), refuses customer
output rather than passing the text through. The key is the author's local choice: a catalog or diagram reference never supplies it, and the
other diagram kinds (sequence, process, tree, ERD, marketecture) do not accept it. An internal
element inside an inline-expanded diagram keeps it.

`docs` (DG-147) takes an `https://` link, which is unchanged, or a link to one section of a
hosted document, in one of two forms: `ws/<document id>#section:<heading id>`, and
`ws/<document id>#part:<part path>/section:<heading id>` for a section inside one part of a
research document (the part path starts with `notes/`, `outputs/` or `sources/`, for example
`notes/a`). The document id is a lower-case UUID and the heading id is the id shown for that
heading in the document. Any other value that starts with `ws/` (a whole document, a part with
no section, another fragment such as `#step:x`, an upper-case UUID, a malformed heading id,
text after the section, a value over 1,024 characters, or an old `ws/components/x.yaml` path)
gets one `docs-section-link` warning at the `docs` value. It is never an error, so diagrams
written before this rule still save and load unchanged; the value simply opens nothing.
Empty, relative and other values are not checked by this rule.

`links` (DG-286) lists what opens from a zone or node, any number, in the order readers see
them. Each item is a target, or `{ to, title }` with the title readers see; the editor's
chooser writes the target's title at the moment it is chosen, so a reader who may not open the
target still sees what was meant. A target is one of: a workspace item, `ws/<id>` (a document,
diagram, image, illustration, project, product or presentation; the id is a lower-case UUID);
one section of a document, in the two `docs` forms above; a diagram's story,
`ws/<id>#story`, or `ws/<id>#story:<step id>` to open at one step (step ids as in Stories, below); or an
`https://` web address. Any other target (a part with no section, `http://`, another fragment,
text with leading or trailing spaces) gets one `link-target` warning at that item. It is never
an error; the item simply opens nothing. `links` is written only when an author or the editor
writes it: a file without it loads and saves unchanged, and `docs` and `href` keep their own
meaning beside it. An unknown target is reported only where it is opened (details, not the
validator), since the validator does not read the workspace.

Root `documentation` holds optional longer context for diagrams, examples, templates and
components. It remains separate from the short `description`, the component summary and the
node `docs` URL. Catalog entries support the same field. The Documentation dialog reads it;
local authoring switches between YAML and Documentation in the existing editor pane.
The brand Markdown editor has Editor and read-only Viewer modes; changes use the same
autosave and conflict handling as YAML. Blank content
removes the optional field. Readers support headings, emphasis, lists, tables, quotes, code
and safe links; HTML is escaped and image references display their alt text. No attachment
upload is provided. Interactive HTML retains documentation in its read-only viewer. See
[the documentation contract](catalog-documentation-api.md) for persistence and conflicts.

## 2. References

`ref:` is a node key holding one path. A zone cannot carry one — writing `ref:` on an entry
that also has a zone-only key (`kind`, `owner`, `provider`, `collapsed`, `direction`,
`children`) is `ambiguous-entry`, same as any other zone/node key clash. A node without `ref:`
is a custom node and stays valid — reference-first is a convention this app writes to, not a
requirement it enforces on every node (stand-ins with no matching catalog item, and nodes with
none, are meant to stay custom).

### 2.1 The two forms

```
ref          := catalog-ref | diagram-ref
catalog-ref  := "catalog/" pack "/" entry     pack, entry: [a-z0-9][a-z0-9-]*
diagram-ref  := "ws" ("/" segment)+           segment: any character except "/", "\", or a
                                              control character; never leading or trailing
                                              whitespace (the tree trims a name on create);
                                              not starting with "_" or "."; never exactly "."
                                              or ".."; the LAST segment (the file name) is
                                              written without ".yaml" or ".yml" — either is
                                              stripped from what you type, never rejected
```

- The first segment decides the form: `catalog/…` names a catalog item; `ws/…` names another
  diagram in this workspace (the literal word `ws`, never `workspace`). Anything else — no
  known root, a bare file name, a name ending `.yaml`/`.yml` on a _catalog_ ref — is `bad-ref`.
- `catalog/<pack>/<entry>` names a `CatalogRefEntry` by its `name` (`catalog/aws/glue` →
  `aws/glue`): an icon entry or a part. `catalog/lucide/*` is never a valid catalog reference —
  a Lucide glyph is an icon, not a catalog item (Ruling 7); write `icon: lucide/<name>` on a
  custom node instead. `find` with verb `catalog` and `catalog_get` (MCP) and the catalog entry pages give
  the exact name to write.
- `ws/<folder>/…/<file name>` names the file `<folder>/…/<file name>.yaml` in the one local
  workspace (`ws/components/data-platform` → `components/data-platform.yaml`). Any
  folder and any file name the workspace tree itself accepts works here too — spaces,
  capitals, punctuation, unicode all fine (`ws/Demo Banking/landscape`). The last segment is
  the file **name**, not the diagram's `title:`.
- A value with a sequence YAML would misread — `: ` (colon-space, key syntax), ` #` (space
  then hash, a comment start anywhere in the value, not only when leading), or a leading quote
  — is written quoted by every writer in this app (`write-back.ts`'s `yamlScalar`); a plain
  path with spaces needs no quotes of its own.
- **Not referenceable in R1:** a `.yml`-extensioned file (the tree lists it, but a `ws/` path
  always resolves to `.yaml`), a dotfile (the tree hides dotfiles), anything under the root
  `_trash` folder (a leading `_` segment is rejected). A `.` or `..` segment (a relative path)
  is rejected outright, not stripped.

### 2.2 Precedence: what a reference supplies

The node's own written key always wins. Catalog reference values follow these precedence
rules; diagram references are described in §2.4:

| Key                                       | Catalog part supplies                               | Catalog icon entry supplies                                        | Node default (no ref, or ref fills nothing) |
| ----------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- |
| `title`                                   | the part's name, else its slug                      | the vendor file's `name`, else the icon index label, else the slug | the node's `id`                             |
| `subtitle`                                | the part's own `subtitle`                           | none                                                               | none                                        |
| `icon`                                    | the part's own `icon`                               | its own `icon`                                                     | the type's glyph, at render                 |
| `type`                                    | the part's own `kind`, else its icon entry's        | its own `kind`                                                     | `service`                                   |
| `badges`                                  | the part's own `badges`                             | none                                                               | none                                        |
| `artifacts`                               | the part's own `artifacts` (DG-240)                 | none                                                               | none                                        |
| `replicas`                                | the part's own `replicas` (DG-240)                  | none                                                               | none                                        |
| `description`, `docs`                     | the part's metadata, falling back to its icon entry | the entry's metadata, read by node details                         | none                                        |
| `tone`, `href`, `class`, `text`, `status` | never supplied                                      | never supplied                                                     | none                                        |

- `title`, `subtitle`, `icon`, `type`, `badges`, `artifacts` and `replicas` (`SUPPLIED_KEYS`) are filled into the AST
  before validation — only for the keys the node's text does not already have
  (`node.unwritten`, recorded by the normalizer from the raw entry via `isSuppliedKeyWritten`,
  not from what the reference happens to supply). A key left with no value at all (`title:`,
  YAML null) counts as unwritten for reference resolution, but still produces a `wrong-type`
  diagnostic; omit the key to inherit without a diagnostic. An explicit empty value
  (`subtitle: ""`) is a written override instead: it draws nothing, the same as `badges: []` —
  neither ever falls back to the reference's value. `type: ""` is a `not-in-enum` error;
  `icon: ""` warns `unknown-icon` and uses the type glyph.
- A catalog part's default deployment facts (DG-240), `artifacts` (1 to 8 `{ name, version }`)
  and `replicas` (1 to 999), are inherited as a whole: a node that writes `artifacts` replaces
  the part's list, and `artifacts: []` draws no chips. `replicas` has no empty value, so a node
  overrides it only by writing its own count. An invalid part value gets a
  `catalog-artifacts-invalid` or `catalog-replicas-invalid` catalog diagnostic and is ignored.
- `description` and `docs` are **not** in `SUPPLIED_KEYS`. Authored values stay in compiled
  data; node details reads the catalog fallback for unwritten values. An explicit empty
  description or documentation value suppresses that fallback. Documentation links allow
  only safe URLs. The inspector's supplied text/list fields show "From the reference: …"
  help while inherited.
  Type offers a "From the reference: …" option even after an override; choosing it removes
  the written key. **Clear subtitle**, or clearing a subtitle after editing, writes `subtitle: ""`;
  **Use reference subtitle** removes that override. Help updates while editing without
  remounting fields or closing portaled menus. Description and documentation inheritance is
  shown by node details; it is not written into the inspector form or YAML.

### 2.3 Catalog references (built in Part 1b)

A node whose `ref` is a catalog path is an ordinary node once resolved: `resolveCatalogRefs`
fills its unwritten `SUPPLIED_KEYS` and sets `catalogEntry` to the entry's name, before
validation runs. A thin catalog entry supplies little — `ref: catalog/aws/rds` alone is
titled "Rds" (the icon index's label) until the catalog fill loop gives the entry a real
`name:`. A name the catalog does not have is `ref-missing`, with a "Did you mean …" suggestion
from the nearest known name when one is close enough.

The browser compiles against whatever catalog it has: the **bundled** catalog (built into the
app from `catalog/*.yaml` and `catalog/parts/*.yaml` at build time — the same merge the dev
server's `/api/catalog/all` computes) until the live catalog loads, then the live one. A live
catalog edit recompiles the open diagram without touching its text, undo history or dirty
flag. The MCP tools check against `readAll()` read fresh on every call, never a cache.

**Uploaded images and replaced logos (DG-97).** An `icon:` may also name an uploaded image,
`custom/<name>`: an SVG or PNG in `catalog/images/`, added from a catalog entry's editor. A
shipped icon's vendor-file entry may name a replacement image in its own `icon:` (an image,
never a `lucide/*` glyph); every node that draws that icon name, by `icon:` or by `ref:`, then
draws the replacement in the app, in exports and in published HTML, and the diagram's own text
is unchanged. Both need the dev server: a static build without it knows neither, so a
`custom/` name warns `unknown-icon` and a replaced logo draws its original.

**Generic artwork.** The icons of the `catalog/generic/...` references come from the active icon pack; an organization pack may supply its own artwork set, with colour-preserving variants for Light and Dark and extra catalog folders. Existing reference paths and node semantics are unchanged by such a set. Its specifics live in the active pack's docs.

### Protocol catalog references

Connections in all six diagram kinds accept an optional
`protocolRef: catalog/<vendor>/<folder>/…/<entry>`. This is separate from the relationship's
`label` and node `ref`. Architecture flows retain the supported legacy syntax; other kinds use
the native connection locations documented in [dialect v2](dialect-v2.md#connection-protocols-all-kinds). For example:

```yaml
flows:
  - users -> waf:
      label: Hub and apps
      kind: request
      protocol: HTTPS 443
      protocolRef: catalog/generic/protocols/web/https
      secure: tls
```

The written `protocol` controls chip text exactly, including ports, versions, and an explicit
empty string. If omitted, the referenced catalog entry's display label is used. The reference
supplies the compact catalog icon and the established catalog-details popover, without replacing
the security metadata or adding a second security glyph. Without `protocolRef`, existing text,
security glyphs and label measurement are unchanged. Catalog icons use the existing 12-pixel glyph size and do not introduce wrapping. A chip without
a security glyph needs that glyph slot; the label cluster remains governed by its widest row. The chip supports hover and keyboard
focus; Escape dismisses its details.

A protocol reference names a catalog entry (`catalog/<vendor>/<entry>`) or a workspace diagram of any kind (`ws/<path>`); any other value, including an icon reference, is a `bad-ref` error. A missing catalog path is `ref-missing`, with a nearby-name suggestion when available. A workspace diagram resolves one level deep: the chip shows its own icon, else its kind's icon, and its title when `protocol` is omitted (an explicit `protocol`, including `""`, is kept). Its card shows the kind, description, documentation, a preview and "Open diagram". A connection reference never expands and never produces `ref-cycle` or `ref-depth`; two documents may name each other. A missing workspace diagram is `ref-missing` and an unreadable one `ref-invalid`, both at the connection's `protocolRef`. Any catalog entry is accepted; editor completion lists entries tagged `protocol` first.
`usableIn` controls node placement, not protocol connection identity: an existing protocol entry
can be used on connections in every diagram kind without changing the catalog. The tag preserves protocol identity
through catalog readers that normalize `kind: protocol` to the drawable node kind `service`: placed as a node, a protocol draws as a normal node with its icon and ports, its card says "Protocol", and a published page keeps it (DG-115; before, publishing left such a node out).
No implicit text-to-protocol matching occurs. Missing references retain the authored protocol text
and security metadata while validation reports the problem; they never silently choose another item.

Protocol references participate in catalog dependency discovery alongside node references. Managed
revisions and publications resolve against their selected immutable catalog dependency snapshots,
including existing pins, rather than the mutable catalog head. Offline viewers include referenced
catalog details and icon assets. The resolved catalog object is derived data, never written into YAML.

### 2.4 Diagram references

A `ws/` reference resolves the named workspace YAML before its first draw. By default it is
one collapsed `arch/composite` node. The referenced diagram supplies its title, `component.icon`,
and `component.description` (falling back to its top-level description); explicitly written
node values win, including an empty description. The compiled data includes the referenced
file path, inner node count, and the inner ids used by parent flows. Its stacked card shows
the referenced kind/product mark, node count and named endpoints. An explicit `type:` chooses
the collapsed mark's kind. Named endpoints attach to their own measured row handles.

Double-click or Enter inspects the referenced diagram in a read-only canvas; breadcrumbs
and Escape return to the parent without replacing its editor or undo history. The route
`#d/<parent-path>&into=tenant.nested` identifies nested instances. **Open diagram** opens
the source in its own Edit tab through the normal save/conflict guard. Expansion in View is
temporary; expansion of an authored instance in Edit writes `expand:`. Imported descendants
remain read-only, and manual-layout diagrams keep inline expansion disabled.

Missing files, invalid diagrams, reference cycles, and nesting deeper than eight diagrams
produce positioned errors and a destructive card with a written reason. Unloaded references
remain pending. Changes to referenced files, including creation or deletion, recompile the
parent without editing or saving its YAML or changing its undo history. A reconnect reloads
references because events may have been missed.

A dotted flow end reaches inside a diagram reference (`tenant.qtdi -> warehouse`). Every
segment must exist in the resolved diagram; another dot requires another diagram-reference
node. Missing or invalid references report their own problem without cascading unknown-id
errors. Both ends inside one collapsed reference produce an `inner-flow` warning because the
box cannot draw that loop. Once the actual endpoints are expanded, that flow draws normally.
Notes cannot reach inside references.

MCP validation and write tools use the same resolver. An invalid reference refuses the write.
`compose_set` cannot modify an inner node through its parent: edit the referenced file.
It can still edit a parent flow whose endpoint is dotted.

### 2.5 Inline expansion

Under automatic layout, `expand: true` turns a resolved reference into a zone containing its
referenced nodes, zones and flows. The wrapper keeps the instance id and its authored source
entry. Each imported id is prefixed with the instance id (`tenant.qtdi`); nested references
can expand again. Parent links and flow endpoints use the same prefix. A plain `tenant`
endpoint attaches to the wrapper boundary, while `tenant.qtdi` attaches to that inner node.
Child catalog metadata, styles and node style remain local to that source diagram. Imported
positions and notes are not copied; the surrounding automatic layout places the contents.

The imported contents are read-only. They have no source origin in the parent diagram,
cannot be dragged or deleted, and cannot receive reparented nodes. Edit the referenced file
to change them. The wrapper remains an authored reference, so deleting it removes that
reference and the parent's attached flows, not the referenced file.

`layout: manual` keeps references collapsed and retains their authored positions; requested
expansion adds the informational `expand-ignored` issue. Expansion is also bounded to eight
reference levels and 1,000 imported nodes, zones and flows per compilation. Each child
diagram reserves its whole immediate contents before import. If the remaining budget is too
small, that instance stays collapsed with a positioned `expand-limit` warning; it never
shows an incomplete subset of its own nodes or flows. Nested references may remain collapsed
inside an otherwise expanded parent.

In a version 2 document, `expand: true` on a node whose `ws/` ref names a diagram of another
kind draws that diagram read-only in a frame instead of importing its elements (DG-116). Frames
share this budget, counting every element of the framed diagram, and the same
`expand-not-diagram`, `expand-ignored` and `expand-limit` issues apply to the other kinds'
hosts (participants, regions, tiles, tree nodes, ERD tables and subprocess steps). See
`docs/dialect-v2.md` sections 8.10 and 9.11.

For temporary exploration, `compileArch(ast, components, { expand, collapse })` and
`compileText(text, { files, catalog, expand, collapse })` accept sets of qualified instance
ids. `expand` reveals additional references, and `collapse` takes precedence over both
`expand` and authored `expand: true`. These options never change the source AST, YAML,
history or dirty state. Manual layout still wins. `view.inner` maps imported graph ids to
`{ component, id }` in their own source diagram; these addresses are navigation metadata,
not writable parent origins.

## Stories

An explicit story takes precedence over the numbered `step:` fields on flows. Without a
`story` key, those numbers still create an implicit walkthrough in ascending order. Explicit
`story: { steps: [] }` disables the walkthrough.

```yaml
story:
  steps:
    - title: Capture an order
      targets: [orders-db, cdc]
      text: The **Orders DB** publishes changes to the CDC connector.
      duration: 8
    - title: Deliver the event
      targets: ["cdc -> topics", "topics -> clickpipes"]
      text: Kafka retains the event; ClickPipes consumes it.
      callouts: [{ at: clickpipes, text: Encrypted ingestion }]
```

Each step requires a nonblank `title` and at least one target. `text` supports paragraphs,
bold/emphasis, inline code and safe HTTP(S)/email links. HTML and media syntax stay literal
text. `duration` defaults to eight seconds and accepts finite values from 1 to 300. A story has at
most 100 steps; each step has at most 100 targets and 20 callouts. A callout requires a
nonblank endpoint `at` and nonblank `text`.

A step may carry an optional `id` (DG-137), the stable target a document uses to reference
that step (`::story{step=st-2m1}`); titles and positions may change, the id does not. An id is
`st-` followed by 3 to 8 lowercase letters or digits (`^st-[a-z0-9]{3,8}$`) and is unique
within the diagram's story. A malformed id is a positioned `bad-id` error and a repeated one a
positioned `duplicate-id` error on its second use; both reject the story like any other
malformed step. A diagram without step ids stays valid and compiles exactly as before; the id
does not change playback. The hosted editor and the MCP diagram write add an id to every step
that lacks one when they save, as one new `id: st-xxx` line directly after the step's `title`
line (inside the braces, after the last key, for a step written as `{ … }`); every other byte
of the file stays as written, and a step that already has an `id` key is never changed. A step
written as a YAML alias or carrying an anchor gets no id, since it would be shared; nor does a
step whose `title` is an alias or a keep-chomping block scalar (`|+`, `>+`), where the new line
would change the title. Such a step can still be given an id by hand. Hand-written
ids must follow the same pattern and stay unique. The field is part of dialect version 1 and
of every kind in version 2.

```yaml
story:
  steps:
    - title: Capture an order
      id: st-2m1
      targets: [orders-db, cdc]
```

Targets name nodes, zones, diagram instances or qualified inner IDs such as `tenant.qca`.
Flow expressions use `->`, `<-` or `<->` and must resolve to an existing flow with that
direction. An expression matching parallel flows is ambiguous and is rejected. Unknown
endpoints, invalid traversal through a catalog item and unavailable nested references produce
positioned errors. A malformed story never falls back to a partial or implicit story.

Playback starts only through the story controls. `autoplay` remains a readable boolean for
compatibility; `true` produces an informational message that Play is required. Play runs once,
then stops at the last step. There is no kiosk loop. Scrubbing pauses and seeks within the
current step. Node or mixed targets are framed together; flow-only targets are followed in
written order, with equal shares of the step duration. Back arrows are followed in reverse.
Reduced motion uses instant framing instead of animated camera travel.

Stories use the technical lens. The visual lens offers an explicit action to switch and start
one. Viewer exploration, transient component expansion and playback do not write the diagram
or alter undo history. User pan/zoom pauses camera travel; switching documents, lenses or
nested inspection ends the active story. The pure MCP live view does not run stories.

## 3. The version rule

`diagram:` reads `"0"` and `"1"` (`READ_VERSIONS`); this app always **writes** `"1"`
(`DIALECT_VERSION`). Any other value is `unsupported-version`. **A v0 file is never rewritten
by opening or saving it:** the normalizer (`normalize.ts`) reads a `"0"` or `"1"` file directly
and draws either the same way — `upgradeText` is never called on open or save; it runs only
from the migration script below and from `#dev/spec-check`'s own round-trip self-test. So a
file's first line can still say `"0"` after a session in the app; only a script writes to disk,
and only when it is run on purpose. Two, mutually exclusive, script modes migrate files on disk
without opening them (`scripts/upgrade-workspace.mjs`):

```sh
# 0 → 1 syntax upgrade (upgradeText): in place, on every *.yaml under the target (default:
# workspace), skipping _trash. --dry-run reports without writing.
node scripts/upgrade-workspace.mjs [--dry-run] [file-or-folder …]

# Reference-first migration (refFirstText, 1b.9): once, over every *.yaml under the target
# (default: workspace), skipping _trash — the same walk as the plain upgrade above, not just
# the files choices names. Refuses (and fails) a file the plain upgrade above has not
# touched yet — adding ref: beside diagram: "0" would leave a mixed file. choices shape:
# { "<workspace-relative path>": { "<node id>": "<catalog name>" | "catalog/<name>" |
# "custom" } } (either form of the name works). scripts/ref-first-choices.json (committed) is
# always applied first — it is exactly what migrated the seven shipped workspace files, so a
# bare --ref-first re-run is a no-op on them; --choices <file.json> merges on top of it, per
# file and then per node id. In a file with no ref nodes, a node not named in either is tried
# against its own written icon as the catalog name. Once any node writes ref, only explicitly
# named choices convert further nodes, preserving stand-ins in copied or moved diagrams;
# "custom" (or an icon that is not a catalog name) leaves the node exactly
# as written. Each file reports its own line — a bad choice, a node left custom on purpose, a
# key pinned to keep the drawing the same, or "<n> references, <n> keys dropped" — and the run
# fails (without writing anything, on any file) if any file was unreadable or named a choice
# with no matching node or catalog entry. Anchors, aliases, descriptions and docs stay written.
# Every rewritten file is compiled and compared against the original (all drawing fields,
# ignoring only catalogEntry provenance); a diagnostic error or changed drawing writes nothing.
# Never run together with a dialect upgrade.
node scripts/upgrade-workspace.mjs --ref-first [--choices <file.json>] [--dry-run] [file-or-folder …]
```

Both modes preserve every comment and the file's layout exactly except for the keys they
touch (`write-back.ts`'s source-map splice, never a YAML Document round-trip).

## 4. New issue codes

Same rules as v0 (`docs/dialect-v0.md` §10): severity decides `ok`; every code has a fixture;
position is the issue's start.

| Code                  | Severity | Message (template)                                                                                                                                                                                                                                                           | Fixture @ line:col                            |
| --------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `bad-ref`             | error    | One message per cause (`normalize.ts` `badRef()`) — see the list below.                                                                                                                                                                                                      | `issue-bad-ref.yaml` @ 5:10 through 29:10     |
| `ref-missing`         | error    | `No catalog item "<name>".` (+ `Did you mean "catalog/<near>"?` when one is close) · `"<name>" is an icon with no catalog item; write "icon: <name>" instead of the ref.`                                                                                                    | `issue-ref-missing.yaml` @ 5:10 and 7:10      |
| `inner-flow`          | warning  | `Both ends are inside "<id>"; draw this flow in <ref> instead.`                                                                                                                                                                                                              | `issue-inner-flow.yaml` @ 7:5                 |
| `self-flow`           | warning  | `This flow connects "<id>" to itself, so its arrow loops back to the same element; check that it should not end somewhere else.` (DG-286)                                                                                                                                    | `scripts/tests/flow-repeat-warnings.test.mjs` |
| `duplicate-flow`      | warning  | `"<from> <arrow> <to>" is already drawn; this one is drawn as another arrow with the id "<from>-><to>#<n>", and a story step that names "<from> -> <to>" would match more than one.` Same from, to and direction only: a reply (`a <- b` beside `a -> b`) is silent (DG-286) | `scripts/tests/flow-repeat-warnings.test.mjs` |
| `expand-not-diagram`  | warning  | `"expand" applies only to a node whose ref names a diagram (ws/…); here it does nothing.` (on the key)                                                                                                                                                                       | `issue-expand-not-diagram.yaml` @ 5:5 and 8:5 |
| `expand-ignored`      | info     | Requested expansion stays collapsed under manual layout.                                                                                                                                                                                                                     | `compose/compose-inline-manual.yaml`          |
| `expand-limit`        | warning  | An instance stays collapsed at the depth or imported-element budget.                                                                                                                                                                                                         | inline expansion unit stress fixture          |
| `direction-with-flow` | warning  | `"<id>" writes both "flow: <flow>" and "direction: <axis>"; flow wins, so remove "direction".` (on the key; DG-122, `docs/dialect-v0.md` §3.2)                                                                                                                               | `scripts/tests/zone-flow.test.mjs`            |
| `docs-section-link`   | warning  | `A docs value under ws/ links to a document section: ws/<document id>#section:<heading id> or ws/<document id>#part:<part path>/section:<heading id>. This value opens nothing.` (on the value; DG-147)                                                                      | `scripts/tests/docs-link-dialect.test.mjs`    |
| `link-target`         | warning  | `A link opens a workspace item (ws/<id>), one section of a document (ws/<id>#section:<heading id>), a diagram's story (ws/<id>#story, or ws/<id>#story:<step id> from one step) or a web address (https://…). This value opens nothing.` (on the item; DG-286)               | `scripts/tests/element-links.test.mjs`        |

`bad-ref`'s exact message depends on why the path is not one of the two forms (§2.1); a
`suggestion` is set where the fix is unambiguous:

- No known root, but the shape of a bare `<pack>/<name>` pair: `"<ref>" needs a root: write
"catalog/<pack>/<name>" for a catalog item, or "ws/<pack>/<name>" for a diagram.` (suggests
  the catalog form.)
- The old `workspace/…` root: `"workspace" is not a reference root; the diagram form starts
with "ws": write "<suggestion>".` (suggests the `ws/` form.)
- The pre-amendment `components/…` root: `"<ref>" needs a root: write "<suggestion>" for a
diagram, or "catalog/<pack>/<entry>" for a catalog item.` (suggests the `ws/` form.)
- No root at all and no other shape matches: `"<ref>" needs a root: catalog/<pack>/<entry> for
a catalog item, or ws/<folder>/…/<file name> for another diagram.`
- `catalog/…` with the wrong shape: `"<ref>" is not a valid catalog reference: write
catalog/<pack>/<entry>, lowercase (catalog/aws/rds).` — when only the case is wrong, this
  suggests the lowercased form.
- `ws` with nothing after it: `"ws" needs at least one folder or file after "ws":
ws/<folder>/…/<file name>.`
- `ws/…` whose first bad segment is `_trash`: `"<ref>" is in the trash; restore the diagram
before referencing it.`
- `ws/…` whose first bad segment is empty or blank: `"<ref>" has an empty or blank folder/file
name; a reference cannot skip a segment.`
- `ws/…` whose first bad segment is exactly `.` or `..`: `"<ref>" has a "<segment>" segment; a
reference names an exact path, never "." or "..".`
- `ws/…` whose first bad segment starts or ends with a space: `"<ref>" names "<segment>",
which starts or ends with a space; the workspace trims names.`
- `ws/…` whose first bad segment starts with `_` (not `_trash`): `"<ref>" names "<name>", which
starts with "_" (reserved, like _trash); a reference cannot use it.`
- `ws/…` whose first bad segment starts with `.`: `"<ref>" names "<name>", which starts with
"." (hidden); a reference cannot use it.`
- `ws/…` whose first bad segment has a character the grammar refuses (`\`, a control
  character): `"<ref>" contains a backslash; the workspace does not accept it in a name.`
  (or "a control character"). Control characters in the displayed path are escaped.

`unsupported-version`'s message changed with v1: `Dialect <value as JSON> is not supported;
this app reads dialects "0" and "1".` A `ref` on a zone-only entry is reported as
`ambiguous-entry`, not a new code (`issue-ref-in-zones.yaml` @ 4:5): `"ref" makes this entry a
node; move it to "nodes:" or into a zone's "children".`

A value with an error is not copied into the AST, exactly as in v0 — a bad `ref` never
cascades into `ref-missing` on the same node.

## 5. Schema

`schema/arch-diagram.v1.schema.json` is generated the same way as v0's, from the same source
(never hand-edit it):

```sh
pnpm --filter @elabs-ai/diagram schema:build
```

`ref`, `expand`, `docs`, `status`, `component`, `story` and `visual` all appear as ordinary
fields of the existing zone/node/root `$defs` — no new recursion or hand-written fragment was
needed for them (`schema.ts`'s hand-added pieces are still only `children:`, the flow
shorthand, the `styles:` map, the id pattern and the `position` rule, as in v0).

## 6. Cut, for now

`phase`, `metrics`, `volume` and the top-level `phases:` list (success-plan "Cut / deferred")
are not part of v1: they belong to live-ops status drawn on the canvas, owned by DG-33
(out of R1). `phases:` was cut together with `phase` because it only labels `phase` values.
Rename refactoring — rewriting a `ref:` path when the file it names moves — is also cut for
R1; `diagram_move`/`diagram_trash` do not touch any other file's `ref:` text.

## Component publication

`component.catalog` stores the full source catalog reference. `component.state` is the managed Draft/Published reference projection. See [component lifecycle](component-lifecycle.md) for local release storage, reuse and selective replacement.
