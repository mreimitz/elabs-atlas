---
type: "Roadmap Item"
title: "Dialect v1 + composition core: reference-first nodes (ref: catalog/… and ws/…), expand, dotted ids, component:, description/docs/status, resolver, propagation, v0→v1 and reference-first migration (R1 cut)"
description: "Dialect v1 + composition core: reference-first nodes (ref: catalog/… and ws/…), expand, dotted ids, component:, description/docs/status, resolver, propagation, v0→v1 and reference-first migration (R1 cut)"
tags: ["roadmap","DG-26","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
release: "R1 (slimmed 2026-09-27: phase, metrics, volume and rename refactoring cut; see \"R1 scope\")"
effort: "L (about 6 days since the amendment: Part 1a about 1.5, Part 1b about 2, Part 2 about 1.5, Part 3 about 1)"
depends_on: ["DG-21","DG-24","DG-67","DG-68","DG-69","DG-70"]
source: "planning/Roadmap/plans/current.md:38 (1d, reference-first nodes, and the maintainer's answers recorded there); planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §4.2–4.3 (:114-142), V1–V5 (:28-32; V2's override rule and V5's components-only root superseded by CURRENT.md:38), V9 (:36), V13 (:40); planning/Roadmap/plans/2026-09-27-success-plan.md:50 (R1 row), :69 (R2 row); docs/findings/DG-67-templates.md:120-166 (grammar questions)"
---


## Delivery status — 2026-09-28

Parts 1a/1b are already on main. Part 2 is now merged and pushed (`9727d6ea`, validation hardening `9ef4f284`). The resolver, metadata inheritance, bounded cycle/depth checks, dotted endpoint validation, dependency propagation and browser/MCP parity passed independent review and the actual browser/MCP regression. The editor integration followed in `159f8a7f`, including collapsed inner endpoints and bounded completion traversal. Evidence: `../.evidence/roadmap-integration/references/` and `../.evidence/roadmap-integration/reference-completions/`.

Part 3 is merged and pushed: worker `71922b71`, merge `72c0c9fd`, documentation head `011b96de`. Inline projection is bounded, imported content is read-only (including zone resize), manual roots stay collapsed, and obsolete layout results cannot replace a new graph. Independent review passed; 353 Node tests, 104 browser spec checks, four theme/viewport cases and actual MCP proofs passed. Root repeated the integrated browser/MCP proof and 19 focused Node checks before pushing. Evidence: `../.evidence/roadmap-inline/` and `../.evidence/roadmap-composites/inline-integrated/`. DG-26 is complete within the current R1 scope; dedicated composite controls and drill-down remain DG-27. Historical broader grammar below does not restore cut metrics/extension-point features.


> **Amended 2026-09-27 (maintainer ruling and answers, CURRENT.md:38, item 1d):** nodes are reference-first. A node says what it is with one path in `ref:`: `catalog/<pack>/<entry>` for a catalog item (`catalog/aws/rds`), or `ws/<folder>/…/<file name>` for another diagram (`ws/components/analytics-cloud-tenant`), which replaces the plan's `use: components/<path>`. Every key written beside `ref:` overrides what the reference supplies; the plan's "an instance may set only title, expand and position" (V2) is gone. His answers are applied: a diagram path ends in the file name (completion finds a diagram by its title and writes the file name), its first segment is the literal `ws`, stand-in icons stay custom (`nat`, `replicate`, `licensing`), and the templates stay editable. The revision also accepts every file and folder name the workspace tree accepts, names a diagram reference "Diagram reference" in the inspector, gives the agent tools a hint toward `ref:`, and fits the item after DG-69 and DG-70. Part 1 is split into 1a (removes the "newer format" placeholder; diagram references) and 1b (catalog references end to end; the seven workspace files move to references). Renamed names are listed under "Renamed by the amendment". One question is left for the maintainer (the gateway question in Ruling 8: may the two data-gateway nodes reference their exact catalog parts?); the text follows the recommendation.

> **MIGRATION IS PART OF THIS ITEM (maintainer, 2026-09-27, CURRENT.md:17):** ship the v0→v1 upgrader and run it over `workspace/examples/*.yaml` in place (commit the migrated files; `diagram: "1"`), so no file in the workspace shows the "newer format" placeholder after this item. v0 files still open (N3, PRODUCT.md:61). **Amended (CURRENT.md:38):** the migration is also reference-first: a node whose icon is a catalog item gets `ref:` and keeps `title`/`subtitle` only where they differ; nodes with no catalog item, and stand-ins drawn with an icon that is not really theirs, stay custom (Part 1b).

# DG-26 Dialect v1 + composition core

**Line basis.** Every `path:line` in this file holds on `main` at `96a105da`, and equally at `d21be4dc` (= `origin/main` late on 2026-09-27; its commits since `96a105da` are chart merges, and `git diff --quiet 96a105da d21be4dc -- apps/diagram` exits 0). The main checkout has one untracked file, `apps/diagram/--full-page` (a 1440x900 PNG, a stray browser-command output): never add it; your worktree does not have it. Under `apps/diagram/` that tree equals `1e5de2c9`, and its last code change there is `c8fed5b7`: `96a105da` only merges chart files (`packages/charts`, an ADR, a roadmap file) and `1e5de2c9` only adds `workspace/examples/analytics-server-enterprise-onprem.thumb.png`. It contains DG-68 (merge `2d196060`, from `git log`; follow-ups `1daceb9c`), the port-dots change (`807c4034`), the catalog crumbs (`4af6a3e0`, `63b42e8d`) and the maintainer's `nodeStyle: icon` in the onprem example (`c8fed5b7`, onprem :12). Since the hardening's basis `f5891537`, lines moved only in files no step anchors: `canvas-pane.tsx` (`issueVersion` is now :104-107, `unsupportedVersion` :148; the labels stay at :52-54), `service-node.tsx` and `entry-view.tsx`; this file cites the new numbers. Step 0.3's 32 anchors were re-run on `96a105da`, and each printed exactly one line. DG-69 and DG-70 run before DG-26 (CURRENT.md:8, :18) and are not on `main` yet; they edit `catalog-fs.mjs`, `catalog-service.ts`, `catalog.mjs`, `compose.mjs`, `live-reload.ts` and `SKILL.md`, which this item cites. Once they merge, find each cited line in those files by its quoted text, not by its number (Orchestrator notes, "Parallel lanes"). Paths are relative to `apps/diagram/`.

**Read first.** These are tracked on `main` (`git ls-files` lists them; CURRENT.md:28, which says they are untracked, is stale), so read them in your worktree: `PRODUCT.md` (:51 "P4" = the library-harvest phase; :61 N3 dialect compatibility; :69 N11 accessibility), `docs/2026-09-27-success-plan.md` (:50 this item's row, :69 R2), `docs/2026-09-27-atlas-v2-plan.md` (:28-32 V1–V5, :36 V9, :40 V13, :114-142 §4.2–4.3; wherever it says `use: components/<path>`, read `ref: ws/components/<path>` as this item defines it), `docs/demo-script.md` (:9-20), `docs/findings/DG-67-templates.md` (:120-166). Only this file (under the git-excluded `roadmap/`) is pasted into the dispatch, so the ruling and the maintainer's answers are restated here: the Amended note above, Rulings 7-10 and "Design → References".

## R1 scope

| | What | Why |
| --- | --- | --- |
| **Keep** | `ref:` (catalog and diagram paths), `expand`, dotted ids, `component:` (`icon`, `description`), resolver, propagation, `description` / `docs` / `status` | success-plan :50 "Kept" column, with `use:` replaced by `ref:` (CURRENT.md:38) |
| **Keep (added by the maintainer)** | the v0→v1 upgrader, run in place over `workspace/examples/*.yaml`; no "newer format" placeholder anywhere in the workspace; v0 still opens | banner; CURRENT.md:17 |
| **Keep (added by the maintainer)** | reference-first nodes: written keys override what the reference supplies; the seven workspace files migrate reference-first, stand-in icons staying custom; the catalog snippet and the MCP tools write `ref:`; a diagram path ends in the file name and starts with `ws` | CURRENT.md:38 |
| **Carry, do not check** | `component.extensionPoints` (an open list), `story:` (DG-31 defines it), `visual:` (DG-36 defines it) | extension points belong to protected components, R2 (success-plan :69); the platform concept's points carry `max: 6` (platform-and-security-concept :71), so a closed shape now would be wrong |
| **Cut** | `phase`, `metrics`, `volume` ("move to live-ops"), rename refactoring (rewriting `ref:` paths when a diagram moves) | success-plan :50 "Cut / deferred", binding (CURRENT.md:8) |
| **Cut with `phase`** | the top-level `phases:` list (plan :137) | it only labels `phase` values |
| **Defer to R2** | `protection`, `instanceMay`, `releases` (`@1.4` versions), attaching a flow at an extension point | success-plan :69 (protected components); platform concept :86, :90 |
| **Settled by the maintainer** | a workspace name: none in R1. `ws/` names the one local workspace; what it means once there are several spaces is decided with them | CURRENT.md:38; spaces arrive with DG-57 (:33) and the platform concept (:28) |
| **Defer to R2** | an upgrader chain with a dry-run diff; a corpus test | DG-60 (R2) |
| **Not here** | composite look, drill-down, labelled ports, the expand toggle, the layout of an expanded reference under `layout: manual` | DG-27 (`DG-27-composite-rendering.md:19`, :33-36) |
| **Not here** | completing both path forms after `ref: ` in the editor (recorded as DG-28's requirement under "Names other items use") | CURRENT.md:38; DG-28 :20 |
| **Not here** | showing the catalog's description and docs on the details card | DG-25 (reads `data.catalogEntry`, see "Names other items use") |
| **Not here** | status drawn on the canvas (a dot, `planned` ghosted) | DG-33, out of R1 (CURRENT.md:9) |

Order: Part 1a fixes what the maintainer sees (the placeholder) and merges alone. Parts 1b, 2 and 3 follow, each merging green on its own. Nothing stays on a branch longer than a fortnight (CURRENT.md:14).

**The interim look after Part 1a:** template 1's `tenant` draws as a plain service box titled "tenant" with no component icon, because the node writes no `title:` (landscape :79-81) and the referenced diagram's title and icon arrive with Part 2. DG-27 gives it the composite look. A catalog reference written by hand draws its id and no icon until Part 1b fills it; no workspace file has one before 1b. Say this in Part 1a's changelog line and findings, so the Monday review does not read it as a bug. **After Part 1b** nothing on the canvas changes: the migration is built so every drawing stays identical, and a catalog edit now updates the drawing live. **The catalog is thin:** only three vendor entries carry a name or description today (`catalog/aws.yaml:3` glue, `azure.yaml:3`, `org.yaml:3`), so a bare `ref: catalog/aws/rds` is titled "Rds", the icon file's label. The migrated files keep their own titles, so they do not show it, but a new node written the default way does. Say so in 1b's changelog line and findings, and suggest running the catalog fill loop (plan V9; `catalog_missing`/`catalog_update`) before the examples are shown as the default way.

## Rulings

The orchestrator made these rulings; the maintainer may overturn any of them on a Friday (the precedent is `~/.claude/open-decisions/elabs-components.md:231`). They are not questions for him.

1. **Never write on open.** Atlas reads v0 files as they are and upgrades them in memory. Only the migration script writes, and it is run once over the committed files (the banner). Later v0 files are upgraded on purpose with `node scripts/upgrade-workspace.mjs <path>`. The reference-first rewrite (1b) is script-only too: opening a file with custom nodes never adds `ref:`. _Trade-off:_ a v0 file edited in the app can gain v1-only keys (the inspector offers Ref, Docs and Status) while its first line still says `"0"`, which empties the marker N3 relies on. DG-60 (R2) owns that; DG-26 adds no save-time bump.
2. **The modeline moves with the version.** When the upgrader changes the version, it also rewrites a line-1 `yaml-language-server` modeline that names the v0 schema to name the v1 schema. Otherwise VS Code flags `ref`, `docs` and `status` in valid files.
3. **DG-23 may start after Part 1a merges** (CURRENT.md:17, :41). Part 1a therefore carries every name Home reads: `diagramRefsOf`, `refFileOf`, `catalogRefsOf`, `ArchDiagram.component.description` and `.icon`.
4. **A reference that names nothing is an error, `ref-missing`, for both forms** (plan :133: "a destructive-toned placeholder"). The MCP write gate already refuses any text with an error (`server/spec-bridge.mjs:49-58`), so an agent must write a referenced diagram first and cannot write a catalog path that does not exist.
5. **`layout: manual` + `expand: true` draws the reference collapsed**, with an info-level `expand-ignored` issue (not a warning; the file is legitimate). The first drag of any node offers to switch to manual (`src/layout/use-manual-layout.ts:2-3`), and manual never re-lays out (:124-126), so the real fix (lay out the inside automatically) is DG-27's, which already owns "expanded instance = zone" in `src/layout/*` (DG-27 :19).
6. **`component.extensionPoints` is an open list** (see the scope table).
7. **Lucide glyphs are icons, never catalog items.** The catalog keeps them "as icons, never filled or edited" (`src/catalog/catalog-service.ts:21-22`; `server/catalog-fs.mjs:36`), so `catalog/lucide/<x>` is `ref-missing` with the message "write icon: lucide/<x> instead". A node on a glyph stays custom, as the ruling's Grafana example (`lucide/activity`) does. A generic catalog entry that DG-69 adds (no icon, `generic: true`) is a catalog item like any other: `ref: catalog/generic/<x>` works, and the node draws the kind's glyph.
8. **Stand-ins stay custom (maintainer's answer, CURRENT.md:38).** A reference says what a node *is*. The test for a node whose icon is a catalog item: does the node's own text say it is that product? If it names something else drawn with a borrowed icon, it is a stand-in and stays custom. The maintainer named the three stand-ins: lakehouse `nat` (:38-41, "NAT gateway" on `aws/virtual-private-cloud`), pipeline `replicate` (:82-86, "Replication Service" on `org/org`, its own comment says the index has no Replicate icon) and onprem `licensing` (:105-109, "the organization license backend" on `org/org`). The same test keeps three borderline nodes as references: pipeline `nia` (:94-98) and `lakehouse` (:99-103) run on EC2, which their subtitles say ("Amazon EC2, on-demand instance", "Amazon EC2 Auto Scaling group, Spot Instances"), so they reference `aws/ec2` and `aws/ec2-auto-scaling` and keep their own titles; lakehouse `analytics-cloud` (:92-95) is Analytics Cloud and references `org/cloud` (catalog label "Analytics Cloud"), keeping its title. Where the rule needs a choice, this item makes it (the choices file in step 1b.9): `users` and `answers-users` (on `lucide/users`) reference the part `generic/users`, whose icon they already use; `dbx-jobs` references the part `databricks/jobs` and `snow-db` the part `snowflake/database`. The two data-gateway nodes (gateway example :40-43, landscape :62-66) keep the icon entry `org/data-gateway` until the maintainer answers the gateway question: their titles equal the names of the parts `org/data-gateway-movement` and `-direct` (`catalog/parts/<org>.yaml:3-10`, :11-18), but those parts add a `customer-hosted` badge the drawing does not have today.
9. **Any folder may be referenced, and the root is `ws` (maintainer's answer, CURRENT.md:38).** The ruling's path is `<workspace>/<folder>/…`, not `components/` only; this supersedes plan V5 (:32) and `workspace/README.md:18-20` rule 1. The first segment is the literal `ws`: it names the one local workspace (the folder on disk is `workspace/`, `server/workspace-fs.mjs:24-25`). The last segment is the file name without `.yaml`, not the title: the tree lists titles (`src/shell/workspace-tree.tsx:396`) and shows the file name only on hover (:385) and in the rename dialog, so completion (DG-28) finds a diagram by its title and writes its file name. `components/` stays the shelf for reusable diagrams and still cannot be moved or trashed (`server/workspace-fs.mjs:274`, :309).
10. **Every name the workspace tree accepts can be referenced.** The tree lets the maintainer name a folder or file anything except an empty name, a name with `/` or `\`, `.` and `..` (`src/shell/workspace-tree.tsx:470-472`), and the server refuses only NUL, absolute paths and `..` (`server/workspace-fs.mjs:100-127`). A folder such as "Demo Banking" (his week-4 diagram, CURRENT.md:20) must therefore be referenceable: a segment is any run of characters without `/`, `\` or a control character that does not start with `.` (the tree hides dotfiles, `server/workspace-fs.mjs:137`, :169). Two exclusions keep the path unambiguous: nothing under the root `_trash` (`server/workspace-fs.mjs:26-27`, :173), and no `.yaml`/`.yml` ending (the path names the file without its extension; `bad-ref` suggests the path without it). Writers quote the value when YAML needs it (`yamlScalar`, `src/spec/dialect/write-back.ts:66-78`). `@` is allowed in a name today, so R2's release suffix (`origin: components/org-answers@1.4`, platform concept :86) will need its own syntax (DG-57's to design).

The maintainer answered four questions on 2026-09-27 (CURRENT.md:38): the path's last segment is the file name, its first segment is `ws`, stand-in icons stay custom, and the templates stay editable (nothing locks them; his open decision at `~/.claude/open-decisions/elabs-components.md:260-261` is answered by that). One question is left, and it changes only step 1b.9: whether the two data-gateway nodes reference their exact catalog parts (the gateway question). The text follows the recommendation (keep the icon entry). His edit to the onprem example (`nodeStyle: icon`, :12) is committed (`c8fed5b7`).

## Verified facts

At `main` `96a105da` (under `apps/diagram/` the same as `c8fed5b7`) unless marked. The full list is in `docs/verified-apis.md` § "DG-26 (hardened 2026-09-27, amended for reference-first nodes)".

**Version gate and placeholder**

- `src/spec/dialect/types.ts:2` "Dialect v0 vocabulary …"; `:5` `export const DIALECT_VERSION = "0";`; `ArchDiagram` `:117`, `version: typeof DIALECT_VERSION` `:118`.
- `src/spec/dialect/definitions.ts:58` `diagram: "0" | 0;` (RootInput); `:78` `description: "brand-ui architecture diagram, dialect v0."`; `:81-85` the `diagram` enum, `values: ["0", 0]` at `:82`.
- `src/spec/dialect/normalize.ts:60-71` not-a-diagram (message `:67`); `:72-83` `if (String(raw.diagram) !== DIALECT_VERSION)` returns `unsupported-version` at path `diagram` with no AST (message `:79`); `:299` `version: DIALECT_VERSION`; `:301` `description` (DG-68).
- `src/panes/canvas-pane.tsx:104-107` `issueVersion` extracts `/Dialect "([^"]*)"/` (:106); `:148` `unsupportedVersion`; `:52-54` "This diagram uses a newer format" / "Atlas cannot draw format ${version} yet. …".

**Entries, ids, issues**

- `normalize.ts:24-25` `ZONE_ONLY`/`NODE_ONLY` from `Object.keys(X_DEF.fields)`. `.fields` holds only a definition's own fields: `title`/`subtitle`/`description` come from `headerGroup` (`definitions.ts:141`, `:183`). A key added to `NODE_DEF.fields` only (`ref`, `expand`) is therefore node-only with no new code; a key added to both (`docs`, `status`) is neither.
- `normalize.ts:16` `type Rec`; `:55-57` `pick`; `:86-90` `check(def, rec, path)` returns the bad keys; `:92` `rootBad`.
- `normalize.ts:102-183` `readEntry(entry, path, forced, nestParent)`: `:109-124` classification (`ambiguous-entry`), only when `forced` is undefined (`:112` the node-key filter); `:125` `check(kind === "zone" ? ZONE_DEF : NODE_DEF, entry, path)`; `:127-136` `bad-id`; `:137-146` `parent-conflict`; `:147` `parent`; `:148-158` `common` (`:152` title defaults to the id; `position` typed `{ x: number; y: number }`); `:159-167` zone push; `:172-181` node push (`:175` `type ?? "service"`). Top-level `zones:`/`nodes:` items are forced (`:185-186`); a zone's `children` are classified (`:168-171`).
- `normalize.ts:192-209` `endsFrom` keeps the authored ends plus `direction` (`:204-208`); `:216` and `:226` the two bad-flow messages.
- `src/spec/dialect/ids.ts:4` `ID_SOURCE` (no `.`, no `:`); `:8` `ARROW_PATTERN` (groups 1 from, 2 arrow, 3 to); `:10` `ARROW_RE` with the `d` flag; `:12-16` `ARROW_DIRECTION`. The file has no imports.
- `definitions.ts:41` `TONES` (= `STATUS_TONES`, which includes `destructive`: `packages/ui/src/lib/status-tone.ts:12`); `:44` `OPEN_ENTRY` (`field.object({ fields: {}, open: true })`); `:45-51` `POSITION`; `:52-55` `CLASS_LIST`; `:57-72` `RootInput` (`:58` `diagram: "0" | 0`, `:67-68` `zones`/`nodes` typed `readonly Record<string, unknown>[]` beside `field.array({ of: OPEN_ENTRY })`, `:70` `styles?: Record<string, unknown>` beside `styles: OPEN_ENTRY` at `:109`); `:74-121` `ROOT_DEF` (`:94` `theme`); `:137-163` `ZONE_DEF`; `:179-205` `NODE_DEF` (`:186` type default "service", `:188` icon, `:189` badges); `:222-249` `FLOW_DEF` (`:228-229` free-string `from`/`to`, `:240` free-string `schedule`).
- `packages/ui/src/lib/definition/field.ts:13-15`: a `FieldMap<P>` field's value type "must match the prop's type exactly (readonly and mutable arrays count as the same)"; `:37` `FieldTier = "essential" | "advanced"`; `:82` `FieldOptions.description`; `:84-87` `StringFieldOptions` (`min`, `max`); `:116-120` `ObjectFieldOptions` (`fields`, `open`); `:122-127` `ArrayFieldOptions`; `:243-250` `ObjectValue` (optional keys for fields without `required: true`, plus an index signature when `open`); `:299` `FieldMap`; `:356-358` `field.object`, `:361-363` `field.array`. So `field.object({ fields: { icon: string, description: string, extensionPoints: array of OPEN_ENTRY } })` describes `{ icon?: string; description?: string; extensionPoints?: readonly Record<string, unknown>[] }`, not `Record<string, unknown>`. `src/spec/dialect/form-spec.ts:89`: a field with no `tier` goes to the inspector's Advanced group.
- `src/spec/dialect/issues.ts:7-36` `ISSUE_SEVERITY` (28 codes; `missing-owner` warning `:27`, `unknown-endpoint` error `:29`, `zone-endpoint` info `:30`); `:41-44` `KEY_ANCHORED`; `:46-54` `ArchIssue` (`:52-53` `suggestion`, "a replacement value for the key at `path`"); `:56-58` `issue(code, path, message)`.
- `src/spec/dialect/validate.ts:8` `validateArch(ast, iconNames)`; `:74-86` `missing-owner` (top-level zones need `owner:`); `:103` flow loop, `:104` end loop, `:106-113` `zone-endpoint`, `:114-118` `unknown-endpoint`; `:151-165` `unknown-icon` with a `nearestName` suggestion; `:180-190` notes (`unknown-note-target`).
- `src/spec/dialect/index.ts:9-16` `ArchCheckResult`; `:18-39` `checkArchYaml(text, iconNames)` (validates only with an AST, `:26`); `:41-42` re-export `parseArchYaml`, `normalizeArch`.
- `src/spec/dialect/parse.ts:15` `parseArchYaml`; `raw` is `undefined` on a YAML error (`:48`).
- `src/spec/dialect/write-back.ts:1-11` bans a `yaml` Document round trip; `:36-46` `applyEdits`; `:61-65` + `:66-78` `yamlScalar` (exported; quotes a string only when a plain scalar would not read back as the same string); `:101-108` `valueAt` (exported); `:110-116` `KeyInfo` (`value` range); `:118-126` `MapInfo` (`flow`); `:129-133` `trimEnd`; `:143-156` `mapAt`; `:182-199` `removeKey` (private; removes the whole line, a trailing comment included); `:202-220` `replaceValue` (private); `:279-291` `setEntryKeys(text, path, patch, options?)` returns `string | null`; `""` is the top level. No helper renames a key.
- `src/spec/dialect/nearest-name.ts:24-40` `nearestName(name, names)`: limit `max(2, floor(len/3))`, same vendor wins a tie (half an edit), then alphabetical order.

**Compile and rendering**

- `src/spec/check-text.ts:46-81` `checkText(text, iconNames)` returns `{ ast, spec, view, origin, issues, ok }` (`:49-51` null AST, `:52` `compileArch(checked.ast)`).
- `src/state/compile-text.ts:18` `archRegistry`; `:34-40` `compileText(text)` → `checkText(text, ICON_NAMES)`. Call sites: `src/state/diagram-store.ts:60`, `:87`, `:122`; `src/dev/spec-check-view.tsx:78`; `src/io/document-controls.tsx:74`.
- `src/spec/compile/compile-arch.ts:36-47` `CompiledNodeData`; `:49-58` `CompiledZoneData`; `:60-73` `CompiledFlowData`; `:75-87` `ArchCompileView`; `:97-100` `compact`; `:165` `compileArch(ast)`; `:166` `manual`; `:167-169` `firstById` (`:169` `archNodes`); `:170-171` `zoneIds`/`nodeIds` (collected before any node is added); `:175` `origin`; `:177-182` `add(node, from: string)` (origin keyed `nodes[i]`); `:184-185` `validParent`; `:188-194` `ownerOf` (owner inheritance); `:222-247` node loop (`:223` `applyStyles`, `:224` badges merged with the styles' badges, `:225-236` the data object, `:230` variant from `nodeStyle`, `:240` `NODE_TYPE_KEY[node.type]`); `:253` notes drop an unknown `at`; `:275` `endpoints`; `:277` skip unknown ends; `:278` key `${flow.from}->${flow.to}`; `:292` `floating`; `:295` edge origin; `:297` id.
- `src/spec/compile/arch-definitions.ts:16-23` `NODE_TYPE_KEY`; `:33-37` `ALL_PORTS`; `:39-50` `NODE_FIELDS`; `:52-61` `ZONE_FIELDS`; `:63-75` `FLOW_FIELDS`; `:77-87` `node()`; `:89-105` `ARCH_DEFINITION_LIST`.
- `src/spec/flow-spec/types.ts:18` `FlowSpecNode` (no `draggable`); `:59` `FlowFieldKind` includes `"string[]"`; `:71` unknown data keys are allowed.
- `src/spec/compile/registry.ts:64-67` `Equals`/`Assert`; `:69-87` `VocabularyParity` (`:80` `NODE_TYPE_KEY` values equal `ComponentNodeType`; `:83` `CompiledNodeData extends ArchNodeData`); `:90-94` `MARKED_KIND`; `:116` `decorate` (`title` map `:117-119`, zones `:124-128`, `:129` `MARKED_KIND` lookup).
- `src/nodes/arch-node-data.ts:17-34` `ArchNodeData extends Record<string, unknown>`; `:37-44` `ARCH_NODE_TYPE`; `:58-64` `ARCH_KIND_DEFAULT_ICON` (service `lucide/box`, actor `lucide/user`, datastore `lucide/database`, queue `lucide/layers`, external `lucide/globe`), drawn when a node has no icon (`src/nodes/service-node.tsx:143`, `:185`; `src/interaction/details-card.tsx:127`). `src/nodes/node-types.ts:14` and `:32` both read `// end DG-06` (imports, then map entries).
- `src/nodes/service-node.tsx:267-308` `ServiceNode` (the function at `:268`) draws `kind="service"` (`:302`); both layouts draw `data.subtitle` (`:166-168`, `:197-198`); `:99` `archNodeAriaLabel`.
- `src/interaction/details-card.tsx:34-36` `detailKind` returns undefined for any type outside `ARCH_NODE_TYPE`, so a composite gets no hover card.
- `@xyflow/system@0.0.78` `dist/umd/types/nodes.d.ts:36` `draggable?`, `:39` `deletable?`. `@xyflow/react@12.11.1` renders `data-testid="rf__edge-<id>"` and `data-id` on every edge.

**State, autosave, live reload**

- `src/workspace/workspace-store.ts:258-277` `open()`: `readFile` `:266`, `workspaceStore.set` `:268-274`, `diagramActions.load` `:275`; `:283-293` `attach`; `:330-359` `checkDisk`; `:379` `create` writes `diagram: "0"`.
- `src/workspace/use-autosave.ts:25` `AUTOSAVE_DELAY_MS = 800`; `:123-141` subscription, dirty = `text !== loadedText` (`:133`). `src/state/history.ts:49-66` compares `state.text`.
- `src/state/diagram-store.ts:9` seed `?raw` import from `../../workspace/examples/` (Vite reaches outside `src/` with `?raw`); `:59-80` the seed compile at module load (`initialState` calls `compileText` at `:60`); `:82` `pending`; `:84-98` `compileNow` (module-private; sets `compiledText` to the same text); `:100` `diagramActions`; `:116-134` `load` (`:127` `loadCount`).
- `src/workspace/live-reload.ts:5-6` names `onWorkspaceEvent` as DG-26's hook; `:34-40` `onWorkspaceEvent`; `:138-146` `onopen` (`:140` `if (opened)`); `:161` listeners called; `:171` `useLiveReload`.
- `src/workspace/client.ts:48-52` `WorkspaceEvent`; `:57-66` `WorkspaceApiError` (`status`); `:116-118` `thumbPathOf`; `:121-127` `readFile` (mtime = `Number(X-Workspace-Mtime)`, so 0 without the header); `server/workspace-plugin.mjs:192` sets that header.
- `src/shell/diagram-shell.tsx:76` `useLiveReload()`.
- `src/state/entries.ts:8-12` `DiagramEntry`; `:15-32` `entryOf` (null without an origin; zones by path first, then nodes); `:39-75` `pathsToDelete` (`:67` flows by exact end).
- `src/panes/use-canvas-delete.ts:47-59` `onBeforeDelete` → `editActions.deleteElements`, returns false. `src/layout/layout-edits.ts:53-58` `writable()`; `src/layout/reparent.ts:32-40` `dropTarget`, `:243-259` `dropsOf` (zones `:249-254`, filter `:251`).
- `src/panes/inspector-pane.tsx:27-35` `INSPECTOR_LABELS` (`kind` `:34`); `:37-40` `COMMON`; `:47-70` `FORMS`; `:76-84` `writtenKeys` (the keys written in the text); `:103-126` `EntryForm` (`:104` `FORMS[entry.kind]`, `:105-108` the seed in `useState`, `:106` `entryFormValues(spec, def, written)`, `:121` aria-label); `:155-156` the form re-seeds only when `compiledText` changes; `:173` panel title; `:194` the form's key `${entry.id}:${seed.n}`. `src/state/entries.ts:8-12` `DiagramEntry` (node variant `{ kind: "node"; id; path; node: ArchNodeSpec }`).
- `src/spec/dialect/form-spec.ts:125-138` `entryFormValues(spec, def, written)` uses `written[name] ?? defaults[name]`, so an unwritten `type` shows "service"; `:144` `seedFormSpec`; `:168-190` `entryFormPatch`. `packages/ui/src/components/schema-form/schema-form.tsx:732` renders a field's `description` as its help text.

**Schema, scripts, MCP**

- `src/spec/dialect/schema.ts:25-28` `withIdPattern`; `:30-33` `withoutPosition`; `:35-126` `buildArchSchema` (`:36` `const node = withIdPattern(fragment(NODE_DEF));`, `:41-51` `zoneWith`, `:64`/`:72` `ARROW_PATTERN`, `:84-85` `zonesBase`/`nodesBase`, `:89` title "(dialect v0)", `:102-114` `if`/`then`/`else` (node items `:106`, `:112`), `:115-124` 8 `$defs`).
- `scripts/build-schema.mjs:3` `runnerImport`; `:15-18` writes `schema/arch-diagram.v0.schema.json`; `:20` logs `<file>: <n> $defs`. `package.json:11` typecheck:local, `:12` lint:local, `:13` schema:build. No test script.
- Root `package.json:20` `"format:check": "prettier --check ."`; `.github/workflows/ci.yml:49` runs it; `.prettierignore` does not exclude `apps/diagram`. `src/dev/spec-check-view.tsx:20-28` globs `*.yaml.txt` for fixtures Prettier cannot parse (comment `:21`).
- `src/server-surface.ts:1-28` (`:6-7` imports `checkText`, `ICON_NAMES`; `:22` re-exports `entrySnippet`; `:26-28` synchronous `checkDiagram(text)`). `server/spec-bridge.mjs:13` `SURFACE`; `:28-42` `validate` (`:30` `surface.checkDiagram(text)`); `:49-58` `assertValid` (`:54` the `(${i.code} at ${i.path})` suffix, `:55` "Nothing was written: the YAML has errors."); `:60` returns `{ load, validate, assertValid }`.
- `server/workspace-fs.mjs:24-25` `ROOT` (the folder is `apps/diagram/workspace`); `:26-27` `TRASH = "_trash"`; `:28` "The only root `use:` resolves from …"; `:29` `COMPONENTS`; `:35` `DIAGRAM_FILE = /\.ya?ml$/i`; `:100-127` `safe()` refuses only a NUL, an absolute path and `..` (`:103` turns `\` into `/`); `:130-139` `relOf` skips `_trash/` and dotfiles (`:137`); `:155-173` `list()` skips dotfiles and symlinks (`:169`) and the root `_trash` (`:173`); `:42-53` `WorkspaceError`; `:56` `notFound` (404); `:64` `titleOf`; `:181` kind `component` for files under `components/`; `:197` `read(rel)` returns `{ path, text, bytes, mtime, size }`; `:274`, `:309` refuse to move or trash `components/`.
- `server/mcp/tools/spec.mjs:37` `(await ctx.bridge.load()).checkDiagram(text)`, `:44` "(v0)"; `workspace.mjs:88` `diagram: "0"`; `compose.mjs:13-25` `NODE_FIELDS` (`:17` icon "vendor/name, e.g. aws/lambda or lucide/users."; no `ref`, `expand`, `docs`, `status`), `:41-53` `editFile` (`:44` `surface.checkDiagram(file.text)`, `:45` "does not parse as a diagram", `:50` `assertValid`, `:52` returns the write result plus `warnings`), `:56-68` `resolveTarget` (`:58` accepts `->` and `<->` only, so a `<-` flow is addressed by its authored ends), `:77` `compose_set {path, target, patch}` (`:78-83` description "Returns { path, mtime, size, warnings }"), `:104` `compose_add_nodes` (`:105-107` description, `:118` `required: ["id"]`, `:119` `additionalProperties: false`). `server/mcp/tools/index.mjs:12` comment "DG-26 `compose_use_component`".
- `mcp/prompts/author-diagram.md:14` "(dialect v0)", `:25-27` loop step 2 (icons as `vendor/name`), `:43` "## Dialect v0 cheat-sheet", `:46` `diagram: "0"`; `mcp/skills/atlas/SKILL.md:8`, `:33`; `mcp/README.md:63`; `src/catalog/entry-snippet.ts:2`, `:19`; `src/examples/index.ts:5-6`.

**References and the catalog (amendment)**

- `server/catalog-fs.mjs:121-192` `readAll(iconNames)`: one entry per icon name with `label: icon?.label ?? slug` (`:132`) and `icon: name` (`:135`); each `catalog/<vendor>.yaml` overlays `metadata` (`:140-156`; `:100-111`: `name` → `label`, `description`, `docs`, `kind`, `tags`, `aliases`, `docs_unverified`); each part in `catalog/parts/<vendor>.yaml` is an entry of its own (`:157-190`) with `label: slug` (`:177`) then metadata, its own `icon`, which must be a known icon name (`:169-170`), and `part: { subtitle, badges }` (`:183-186`). A part inherits nothing from its icon entry. `:34` `KINDS`, `:36` `LUCIDE_VENDOR`, `:40` `SLUG`, `:66-72` `yamlFiles` (sorted, `.yaml` only, no dotfiles), `:85-94` `parseCatalog`.
- `server/workspace-plugin.mjs:236-243` `GET /api/catalog/all` → `readAll((await bridge.load()).ICON_NAMES)`; `:246-266` `watchCatalog` (SSE event `catalog`); `:303-304` MCP resources are an R1-cut stub; `:314-317` `hotUpdate` returns `[]` for workspace (`:315`) and catalog (`:316`) files.
- `src/catalog/catalog-service.ts:9-10` the fallback comment; `:12` imports React; `:16` imports `public/icons/index.json`; `:21-22` `LUCIDE_VENDOR`; `:24-27` `CatalogPart`; `:29-52` `CatalogEntry`; `:60-73` `indexEntries`; `:85` initial state; `:98-115` `load` (`:103-108` sets the live entries, `:112` index-only fallback, used only while not live; no sequence guard, so two overlapping loads can land out of order); `:117-121` `ensureLoaded`; `:123` reloads on the `catalog` event; `:127` `catalogService`; `:184-190` `subscribe` starts the first load.
- `src/catalog/entry-snippet.ts:8-14` `SnippetEntry`; `:17-28` `entrySnippet` (`:20` id rule, `:21` type, `:22` icon, `:23` `title: e.label`, `:24-25` subtitle/badges); `src/catalog/entry-view.tsx:32` `snippetHeading: "Use it in a diagram"`, `:152` calls it; `server/mcp/tools/catalog.mjs:31-34` `catalog_search` (`:33` "Use a result's `icon` as a node's icon:"), `:50-77` `catalog_get` (`:53-54` "a ready-to-paste node in dialect v0", `:73` `surface.entrySnippet(entry)`).
- `src/spec/dialect/entry-text.ts:16-23` `nodeItem` sorts only `id` first.
- `src/icons/icon-names.ts:13-16` `ICON_NAMES` = the 667 index names + 40 `lucide/*` = 707.
- The catalog is thin: only three vendor entries carry a `name` or `description` (`catalog/aws.yaml:3-8` glue, `catalog/azure.yaml:3-6` virtual-networks, `catalog/<org>.yaml:3-8` data-gateway); every other icon entry is titled by its index label (`aws/rds` → "Rds").
- `catalog/parts/<org>.yaml:3-10` `data-gateway-direct` (name "Data Gateway – Direct Access", icon `org/data-gateway`, kind service, subtitle "Direct Access", badges `[customer-hosted]`); `:11-18` `data-gateway-movement` (the same with "Data Movement").
- `src/shell/workspace-tree.tsx:396` file rows show `entry.title`; `:442` folder rows show `entry.name`; `:112-113` a file row's hover text is title + file name ("the row shows no file"); `:96` rename changes the file name, never the title; `:117` "A name cannot be empty or contain “/”."; `:470-472` a file or folder name is valid unless empty, containing `/` or `\`, `.` or `..`. `src/io/files.ts:13-22` `yamlFileName` slugs a new diagram's title (60 characters, `.yaml`).

**Workspace**

- Line 1 of the four examples is `# yaml-language-server: $schema=../../schema/arch-diagram.v0.schema.json`; `diagram: "0"` at clickhouse-cloud-stack :7, lakehouse-aws :2, analytics-cloud-data-gateway :9, analytics-server-enterprise-onprem :8.
- The three v1 files say `diagram: "1"` at landscape :13, pipeline :12, tenant :11. Stale comments: line 2 of each ("(The v1 schema file arrives with DG-26; …)"); landscape :12, pipeline :11, tenant :10 ("The current app reads dialect "0" only."); tenant :6 (`use: components/analytics-cloud-tenant`); tenant :20-21 promise `protection`/`instanceMay`/`releases` from DG-26 (R2 by success-plan :69); landscape :67-70 and :77-78 explain `use:` by plan V2.
- Template 1 (`templates/analytics-cloud-customer-landscape.yaml`): `erp` :37-44 (`:39-40` comments naming icons, `:41` `icon: microsoft/sql-server`); gateway :62-66; zone `org` :71-78 (owner saas, title "Analytics Cloud (EU)"); the reference :79-81 (`id: tenant`, `use: components/analytics-cloud-tenant` at :80, `expand: false`, no `title:`); :82-83 a comment naming `icon: databricks/databricks`; flows :130-143. Nine flows end on `tenant`: `gateway -> tenant` :131, `tenant <- idp` :143, and seven dotted ones (:132, :135, :136, :138, :140, :141, :142). Two carry an inner target (`qtdi` :132, `answers` :135) and five an inner source (`qtdi` :136; `qca` :138, :140, :142; `answers` :141). First-use order of inner ids: `qtdi`, `answers`, `qca`. `notes:` :145 (`at: gateway`), `story:` :149, `visual:` :181.
- Template 2 has no reference; `replicate` :82-86 (`icon: org/org # intended: a Replication Service icon; the icon index has none`); `nia` :94-98 (`aws/ec2`, "Network Integration Agent", subtitle "Amazon EC2, on-demand instance"); `lakehouse` :99-103 (`aws/ec2-auto-scaling`, "Open Lakehouse Cluster", subtitle "Amazon EC2 Auto Scaling group, Spot Instances"); `catalog` :126-131 (`docs:` :131 equals `catalog/aws.yaml:6`); `story:` :191, `visual:` :233. `components/analytics-cloud-tenant.yaml`: `component:` :17-24, 5 nodes :26-47 (`docs:` :35), 2 flows :49-51. No workspace file uses `status:`. Lakehouse `nat` :38-41 (`icon: aws/virtual-private-cloud` at :39, "NAT gateway", "Egress"); lakehouse `analytics-cloud` :92-95 (`org/cloud`, "Analytics Cloud", "SaaS"). Onprem `licensing` :105-109 (`type: external`, `icon: org/org` at :107, "the organization license backend"). The data-gateway nodes: gateway example :40-43 ("Data Gateway – Data Movement", subtitle "Linux VM, outbound only") and landscape :62-66 ("Data Gateway – Direct Access", subtitle "Customer-hosted, outbound only").
- Other mentions of `use:` outside the planning docs: `src/workspace/live-reload.ts:6`, `src/fixtures/composite-mock.ts:7`, `:10` (comments), `server/workspace-fs.mjs:28`, `workspace/README.md:18`.
- The maintainer's own commits after DG-68: `577aaea2` sets `direction: LR` in the gateway example (:12) and `fc142231` in the clickhouse example (:10); `1daceb9c` rewrote the descriptions of the onprem example (:10) and template 1 (:15); `c8fed5b7` sets `nodeStyle: icon` in the onprem example (:12). The migrations touch none of these lines.

**Measured by the drafter in memory on `main` before DG-68 (esbuild bundle, nothing written; not re-run in this pass). DG-68 and the later commits change no node, edge or `diagram:` line.**

- `setEntryKeys(text, "", { diagram: "1" })` on each example changes exactly one line (7 / 2 / 9 / 8), keeps the line count, and is a no-op on a second run. `0` becomes `"1"`, `'0'` becomes `'1'`, a trailing comment stays.
- Today's `checkDiagram`: clickhouse ok 14 nodes / 9 edges (2 `zone-endpoint`); lakehouse ok 19 / 14 (2); gateway ok 13 / 8 (0); onprem ok 21 / 13 (2); component, template 1, template 2: `unsupported-version`, no AST.
- With the version forced to "0": component ok 5 / 2 (`unknown-prop` on `component` and `nodes[1].docs`); template 1: 18 / 3 with `bad-flow` ×7 and `unknown-prop` on `docs` ×4, `use`, `expand`, `story`, `visual`, plus one `zone-endpoint`; template 2 ok 28 / 13 (`unknown-prop` on `docs` ×8, `story`, `visual`; 5 `zone-endpoint`).
- `#dev/spec-check`: 35 fixture rows (33 `.yaml`, 2 `.yaml.txt`; 7 `valid-*`) + 2 `SAME_AST` pairs = "37 of 37".
- The dotted-end grammar (`END_SOURCE` below) inside `ARROW_PATTERN` matches every template flow with group indices intact and rejects `a..b`, `.a`, `a.` and `tenant. qca`.
- Gates on `main`: `tsc --noEmit` 0 errors; `eslint .` 0 errors / 12 warnings in `src/`. The main checkout also shows 56 `no-undef` errors in git-ignored `.evidence/merge-2026-09-27/**/*.mjs`: lint in your worktree only.

**Measured by the reviser for the amendment on `1e5de2c9` (read-only Node scripts in the scratchpad; nothing written in the repo)**

- `readAll` (imported from `server/catalog-fs.mjs`) with the app's 707 icon names: 722 entries, 15 parts, 0 problems. `aws/glue` "AWS Glue"; `aws/rds` "Rds" (index label, no catalog name); `microsoft/sql-server` "SQL Server 2022"; `org/data-gateway` "Data Gateway"; parts: `generic/users` "Users", actor, icon `lucide/users`; `clickhouse/cloud` "ClickHouse Cloud", datastore, icon `clickhouse/clickhouse`, subtitle "Cloud", badges `[managed]`; `databricks/jobs` "Databricks Jobs", service, subtitle "Jobs"; `snowflake/database` "Snowflake database", datastore, subtitle "Database". No vendor file sets `kind`.
- All 667 index names match `^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*$`.
- `nearestName`'s algorithm (copied from nearest-name.ts) over the 682 non-glyph names: `aws/rdss` → `aws/rds`; `aws/rsd` → `aws/fsx` (a tie at distance 2 with `aws/rds`, alphabetical order wins), so the fixtures use `rdss`.
- A model of the reference-first rules of step 1b.8 over the seven files, with the maintainer's answers in the choices file (`nat`, `replicate` and `licensing` custom; not the code, which does not exist yet): 55 nodes get a catalog reference, 1 node already has a diagram reference, 25 nodes stay custom; 22 keys drop (16 `title`, 5 `type`, 1 `docs`); every reference replaces an `icon:` line in place; 986 lines become 964, a diff of 55 insertions and 77 deletions. With the two gateways on their parts instead (the other answer to the gateway question): 24 keys drop, 962 lines, and both gateways gain a `customer-hosted` badge.
- The diagram-path grammar of step 1a.3 (`grammar-check.mjs` in the scratchpad, with and without the `u` flag): accepts `ws/components/analytics-cloud-tenant`, `ws/a/b/c`, `ws/Demo Banking/MCP Sales app landscape`, `ws/drafts/v1.2 draft`, `ws/_drafts/x`, `ws/_trashy`, `ws/Überblick/Karte`; rejects `ws`, `ws/`, `ws/_trash`, `ws/_trash/x`, `ws/a//b`, `ws/a/../b`, `ws/./x`, `ws/.hidden/x`, `ws/a/.`, `ws/x.yaml`, `ws/x.YML`, `ws/a\b`, `workspace/components/x`, `components/x`, `./ws/x`.
- No workspace name exists anywhere: the folder is fixed (`server/workspace-fs.mjs:24-25`), the UI says "Workspace" (`src/shell/rail-nav.tsx:31`) and "Local workspace" (`src/shell/diagram-shell.tsx:55`), and the plan says "Single user, single workspace" (`docs/2026-09-27-atlas-v2-plan.md:211`). The maintainer chose the literal root `ws` (CURRENT.md:38).

**UNVERIFIED (not run by the drafter or the reviser; each is either a Check in the steps or a stop condition):**

- The spec-check totals (63 / 72 / 78 / 81) are counted from the rows the steps add, not run.
- The reference-first model predicts 1b.9's numbers; it is not the implementation, and 1b.9's dry run is the measurement.
- The `RootInput` typing for `component`, `story` and `visual` (1a.2) has not been compiled; 1a.2's typecheck is the first Check.
- Whether ajv in strict mode accepts the schema's root `if` with the new keys, and how VS Code's YAML extension compiles the `ref` pattern with the `u` flag.
- `mergeCatalog` equal to `/api/catalog/all` (1b.3), focus after the inspector re-mounts on a catalog change (1b.6), propagation latency (2.4), and how ELK lays out an expanded reference (Part 3).
- DG-69 and DG-70 are not on `main`: the `icon: null` entry shape and the live view's compile path are read from their item files only.

## Grammar (DG-67's 15 questions, `docs/findings/DG-67-templates.md:120-166`)

| # | Question | Answer |
| --- | --- | --- |
| 1 | `controlPlane` and a `vendor-cloud` lane | DG-36's to decide. DG-26 carries `visual:` as an open object and does not check it; template 1's reading (both) stands until DG-36. |
| 2 | A diagram-reference node as a box member | DG-36's to decide. DG-26 makes the reference one node with its own id (`tenant`). Every edge that ends inside it has that node as `source`/`target` plus `data.innerSource`/`innerTarget`, and the composite carries `data.ports` (inner ids in first-use order), so a box aggregates by the node id alone. |
| 3 | Story targets for flows written with `<-` | DG-31's to decide. DG-26 keeps the authored ends (`from: tenant.qca`, `to: users`, `direction: back`; normalize.ts:204-208) and builds the edge id from them (`tenant.qca->users`, compile-arch.ts:278), so either reading can be matched. |
| 4 | Flows that start at a zone, in the visual lens | Legal in the technical lens (`zone-endpoint` is info, issues.ts:30; validate.ts:106-113). Whether `visual.flows` may add a line is DG-36's. |
| 5 | Pill case | DG-36's; `visual:` is not checked in R1. |
| 6 | A hero signal on a node | DG-37's (the theme binds the hero, CURRENT.md:16). DG-26 adds no key. |
| 7 | A box outside every lane | DG-36's. |
| 8 | Box items that are not nodes | Closed as content: they go in subtitles and descriptions. No grammar change. |
| 9 | A step that frames the whole picture | DG-31's; `story:` is an open object in R1. |
| 10 | `description` and `docs` on a reference node | **Decided (amended, CURRENT.md:38):** any key written on a reference node overrides what the reference supplies; plan V2's "no per-instance overrides" (:29) is superseded. Without them, a diagram reference shows `component.description`, else the file's `description` (Part 2); a catalog reference shows the catalog entry's (DG-25 reads it through `data.catalogEntry`). |
| 11 | "Zone `org` as a `use:`" | **Decided:** `ref` is a node key, and a zone holds the reference node, as template 1 does (:71-81). In a zone's `children`, `ref` together with a zone-only key (`children`, `kind`, `owner`, `provider`, `collapsed`, `direction`) is `ambiguous-entry` (normalize.ts:109-124, derived from the definitions). An entry with `ref` under the top-level `zones:` list is also `ambiguous-entry`, with its own message (step 1a.4). |
| 12 | Extension points and dotted flows | **Decided for R1:** `component.extensionPoints` is accepted and carried, not checked: an open list, so the platform concept's `max: 6` (platform-and-security-concept :71) passes. The shape and its enforcement are R2's (success-plan :69). Dotted flows may target any inner id of a diagram reference (V4). The tenant comment that promises protection from DG-26 (tenant :20-21) is corrected in step 1a.13. |
| 13 | The diagram's `theme:` key | Kept: `theme` is a v0 root key (definitions.ts:94), and v1 is a superset. Whether it picks the hero is DG-37's. |
| 14 | The schema modeline | Part 1a creates `schema/arch-diagram.v1.schema.json`, where the templates and the component already point (line 1). The migration moves the examples' line-1 modeline to v1 (Ruling 2). The v0 schema file stays, frozen, for v0 fixtures. |
| 15 | Visual ids and technical ids | DG-36's. DG-26 guarantees technical ids never contain `.` or `:` (ids.ts:4). A dotted end exists only as a flow end through a diagram-reference node (and, from Part 3, as the compiled id of an inlined node), so "visual ids never repeat a technical id" stays checkable. |

## Design

**Versions.** The app writes dialect `"1"` (`DIALECT_VERSION`) and reads `"0"` and `"1"` (`READ_VERSIONS`, string or number, as today's enum accepts `0`, definitions.ts:82). v1 is a superset of v0 (plan :135, "§4.3 … (superset of v0)"), so one normalizer reads both. The AST's `version` is always `"1"`; `sourceVersion` records what the file said. A v0 file may use v1 keys; nothing warns (N3: within a major only additive keys). Any other value is `unsupported-version`, and its message keeps the `Dialect "<v>"` prefix that canvas-pane.tsx:104-107 extracts.

**Upgrade: in memory on every read, on disk only by the script (Ruling 1).** Writing on open was rejected because:

1. Changing the editor text after `load` makes the tab dirty; autosave then writes 800 ms later (use-autosave.ts:25) just because someone looked, and the change is an undo step that puts `"0"` back.
2. Writing outside the store moves the mtime; `checkDisk` calls a write "ours" only when `mtime <= current.mtime` (workspace-store.ts:330-359), so the next autosave would get a 409 and a false conflict toast.
3. Static preview, share links (`loadText`) and the MCP's `diagram_read` have no writer on open.
4. Nothing needs the write: the parser reads both versions, and a custom node is valid.

Safe by construction: autosave's dirty flag is `text !== loadedText` (use-autosave.ts:133) and history compares `state.text` (history.ts:49-66); the in-memory upgrade, the catalog fill and `recompile()` never touch `text`.

**The upgraders** are text edits: `upgradeText` is `setEntryKeys(text, "", { diagram: "1" })` (write-back.ts:279), measured to change one line and be idempotent, plus the line-1 modeline (Ruling 2); `refFirstText` (1b) renames `icon:` to `ref:` in place and removes keys equal to what the reference supplies. Neither touches another line or round-trips a `yaml` Document (write-back.ts:1-11).

**References (CURRENT.md:38).** `ref:` is a node key holding one path:

```
ref          := catalog-ref | diagram-ref
catalog-ref  := "catalog/" pack "/" entry     pack, entry: [a-z0-9][a-z0-9-]*
diagram-ref  := "ws" ("/" segment)+           segment: one or more characters other than "/", "\" and
                                              control characters, not starting with "."
                not the root "_trash" folder or anything in it; not ending in ".yaml" or ".yml" (any case)
```

- The first segment decides the form. Paths are absolute: no `./`, no `..` (a segment cannot start with `.`).
- `catalog/<pack>/<entry>` names a `CatalogEntry` by its `name` (`catalog/aws/glue` → `aws/glue`): an icon entry, a part, or (after DG-69) a generic entry without an icon. The grammar covers every catalog name today (all 667 index names; parts pass catalog-fs.mjs:40). `catalog/lucide/*` is never a catalog item (Ruling 7).
- `ws/<folder>/…/<file name>` names the file `<folder>/…/<file name>.yaml` in the one local workspace (`ws/components/analytics-cloud-tenant` → `components/analytics-cloud-tenant.yaml`; `ws/Demo Banking/mcp-sales-app-landscape` → `Demo Banking/mcp-sales-app-landscape.yaml`). Any folder (Ruling 9) and any name the tree accepts (Ruling 10). The last segment is the file name, not the title; the tree lists titles, so completion (DG-28) matches the typed text against both and writes the file name (Ruling 9).
- A value with a character YAML reads specially (`: `, ` #`, a leading quote) is written quoted; every writer goes through `yamlScalar` (write-back.ts:66-78). A path with spaces needs no quotes.
- Not referenceable in R1: a `.yml` file (workspace-fs.mjs:35 lists it, but `refFileOf` adds `.yaml`; the app itself names new files `.yaml`, files.ts:13-22), a dotfile (the tree hides it), anything in the root `_trash`. `@` is an ordinary character, so R2's release versions (`origin: components/org-answers@1.4`, platform concept :86) need their own syntax; that is DG-57's.
- A node without `ref:` is a custom node and stays valid (the ruling: "not the default").

**What a reference supplies (precedence).** The node's own key always wins; below it, left to right:

| Key | Catalog part | Catalog entry (and a part's icon entry) | Default | Diagram reference (Part 2) |
| --- | --- | --- | --- | --- |
| `title` | the part's `name`, else its slug (catalog-fs.mjs:177, :103) | `name` from the vendor file, else the icon index label, else the slug (:132, :103) | the node id (normalize.ts:152) | the diagram's `title:`, else the file name |
| `subtitle` | `subtitle` (:184) | none | none | none |
| `icon` | the part's own `icon` (:169-170) | its own `icon` (:135); none for a generic entry DG-69 adds, and then nothing is filled | the kind's glyph at render (arch-node-data.ts:58-64) | `component.icon`, else the kind's glyph |
| `type` | `kind` (:101, :106) | `kind` (no vendor file sets one today; DG-69 makes it required on new entries); a part without `kind` takes its icon entry's | `service` (normalize.ts:175) | not supplied. A `type` written on a diagram reference is kept in the AST but not drawn in R1: the composite's data has no type. Documented in `docs/dialect-v1.md` (1b.11) as a known gap until DG-27 |
| `badges` | `badges` (:185) | none | none | none |
| `description` | `description` | `description`; a part without one takes its icon entry's (plan V9 :36) | none | `component.description`, else the file's `description:` |
| `docs` (+ `docsUnverified`) | `docs` | `docs`; a part without them takes its icon entry's | none | none |

- `title`, `subtitle`, `icon`, `type` and `badges` (`SUPPLIED_KEYS`) are filled into the AST before validation, only for the keys the node does not write (`unwritten`, recorded by the normalizer). `badges: []` written on the node clears supplied badges. Style badges from `class:` still merge at compile (compile-arch.ts:224).
- `description` and `docs` of a catalog reference are applied by the reader from `data.catalogEntry` (`suppliedBy`, exported for DG-25), so the drawing does not change and the card can say where the text comes from. A diagram reference's description is copied into the composite's data (Part 2).
- `tone`, `href`, `class`, `text`, `docs`, `status` are never supplied.

**Catalog references (1b).** A node whose `ref` is a catalog path is an ordinary node; `resolveCatalogRefs` fills it and sets `catalogEntry` before validation. A thin catalog entry supplies little: `ref: catalog/aws/rds` alone is titled "Rds", the icon index label, because only three vendor entries carry a name today (the interim-look paragraph). A name the catalog lacks is `ref-missing`, with "Did you mean" from `nearestName`. The browser compiles against the catalog it has: the bundled catalog (the same merge as the server's `readAll`, built from `catalog/*.yaml` and `catalog/parts/*.yaml` at build time) until `/api/catalog/all` answers, then the live one; a catalog change recompiles without touching the text. The MCP checks against `readAll` read fresh on every call.

**Diagram references.** A node whose `ref` is a diagram path compiles to one node of type `arch/composite` (interim renderer `ServiceNode`; DG-27 replaces it). Its data: the node's own data (written keys), `component` (the file path `components/<path>.yaml`, the key DG-25 reads), `ports` (inner ids this file's flows name, first-use order; plan :133 "the ports needed by inner-targeted flows"), and from Part 2 `count`, the referenced title/icon/description where not written, or `broken`/`pending`. `expand` means something only on a diagram reference; elsewhere it is `expand-not-diagram` (warning).

**Dotted ends (V4).** `END_SOURCE = ID(\.ID)*` is the flow-end grammar. A flow end resolves to an id in the file when one matches exactly; otherwise to the longest dotted prefix that is a collapsed diagram reference, with the rest as the inner end. The edge id uses the authored ends, so `tenant.qtdi -> warehouse` and `tenant.qca <- warehouse` stay distinct; `source`/`target` is the reference node; `data.innerSource`/`innerTarget` carries the inner end. A flow with both ends inside the same reference is `inner-flow` (warning) and is not drawn while that reference is collapsed (it would be a loop). Notes attach only to ids in this file: a dotted `at:` is `unknown-note-target`. A catalog reference has no inside: a dotted end through it is `unknown-endpoint`.

**Resolution (Part 2).** Synchronous over a file map (`ComponentFiles`), so `checkText`/`compileText` stay synchronous; loading is async and injected (`loadFile`). A cycle and nesting deeper than 8 propagate up the chain to the diagram's own reference; a missing or unreadable file deeper down stays local to the diagram that references it. A failed read is recorded as `{ error }` and is not retried in a loop. The browser preloads in `open()` and whenever a compile names a file that is not loaded; `onWorkspaceEvent` refreshes a changed file; `diagramActions.recompile()` never touches the text, the dirty flag or undo. The MCP bridge loads the same map through `workspace-fs.mjs` `read`.

**Broken references** draw as a destructive-toned placeholder that also says why in words, never colour alone (N11, PRODUCT.md:69): subtitle "Missing: ws/components/nope", "Cannot read: …", "References itself: …", "Nested too deep: …" or "Not a diagram path: …", and the same words in its accessible name. A catalog reference that names nothing draws as a plain node (its id, the kind's glyph) and lists `ref-missing`; it has nothing to show in a placeholder.

**Inline expansion (Part 3).** A pre-pass rewrites the AST before ids are collected (compile-arch.ts:167-171): an expanded diagram reference becomes a zone with the node's id and path, and the referenced diagram's zones, nodes and flows are copied in with ids prefixed `<node id>.` (plan :133). Inlined entries get no origin, so they are read-only everywhere `entryOf` is used. `compileArch(ast, components?, { expand?: ReadonlySet<string> })` lets DG-31 expand a reference for one compile without writing the file.

## Steps

### Part 0: Preconditions (no commit)

**0.1 Base and worktree.**

- **Files:** none.
- **Do:** branch `diagram/dg-26-dialect-v1` from the current `main` (DG-68 is on it; DG-69 and DG-70 should be) in your own worktree. Never work in the main checkout: the maintainer and the parallel lanes use it. If the `diagram/ref-1a` build already carries Part 1a, continue on it instead and reconcile it with this item first (Orchestrator notes). Part 1b, 2 and 3 each branch again from `main` after the previous part merged (`diagram/dg-26-part-1b`, `diagram/dg-26-part-2`, `diagram/dg-26-part-3`).
- **Check:** from `apps/diagram`: `grep -c 'description: pick(raw, "description", rootBad)' src/spec/dialect/normalize.ts` prints `1`, and `grep -c '^description:' workspace/examples/*.yaml workspace/templates/*.yaml` prints `:1` for all six files. Either fails: stop.

**0.2 Baseline gates.** From `apps/diagram` in the worktree:

- `pnpm run typecheck:local` → 0 errors.
- `pnpm run lint:local` → 0 errors. Write down the warning count (12 on `main` before DG-68); it is the ceiling for every Part.
- `pnpm run schema:build && git diff --exit-code schema/` → exit 0.
- Dev server on your own port, in the background: `node scripts/copy-themes.mjs >/dev/null && pnpm exec vite --port <PORT> --strictPort`. Use `http://localhost:<PORT>`, never 127.0.0.1. Never touch :5180 (maintainer) or :5195 (orchestrator).
- `http://localhost:<PORT>/#dev/spec-check` reads "37 of 37 checks pass".
- `curl -s http://localhost:<PORT>/api/catalog/all | node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>{const b=JSON.parse(s);console.log(`${b.entries.length} entries, ${b.problems.length} problems`)})'` prints `722 entries, 0 problems` on `96a105da` (the reviser measured these through `readAll` directly). DG-69 adds generic entries before DG-26 runs, so expect more: write the count down; the 1b bundle row and checks use what you measured. Problems must still be 0.
- `#d/templates/analytics-cloud-customer-landscape.yaml` shows "This diagram uses a newer format". Save `~/Documents/DEV/elabs/elabs-components/apps/diagram/.evidence/dg-26/p0-01-newer-format-before.png`. (All PNGs go under that folder in the main checkout; the scratchpad is wiped on restart.)

**0.3 Anchors.** From `apps/diagram`. Each command prints exactly one line (the expected line number is in the comment). If one does not, stop and report it. Before Part 1b, 2 and 3, re-run the anchors that part edits on the new `main`.

```sh
grep -nF 'export const DIALECT_VERSION = "0";' src/spec/dialect/types.ts                            # 5
grep -nF 'values: ["0", 0],' src/spec/dialect/definitions.ts                                        # 82
grep -nF 'const NODE_ONLY = ' src/spec/dialect/normalize.ts                                         # 25
grep -nF 'if (String(raw.diagram) !== DIALECT_VERSION) {' src/spec/dialect/normalize.ts             # 72
grep -nF 'const bad = check(kind === "zone" ? ZONE_DEF : NODE_DEF, entry, path);' src/spec/dialect/normalize.ts   # 125
grep -nF 'export const ARROW_PATTERN' src/spec/dialect/ids.ts                                       # 8
grep -nF 'for (const end of ["from", "to"] as const) {' src/spec/dialect/validate.ts               # 104
grep -nF 'ast.notes.forEach((n) => {' src/spec/dialect/validate.ts                                  # 180
grep -nF 'export function compileArch(ast: ArchDiagram): ArchCompileResult {' src/spec/compile/compile-arch.ts   # 165
grep -nF 'const zoneIds = new Set(zones.map((z) => z.id));' src/spec/compile/compile-arch.ts         # 170
grep -nF 'const data: CompiledNodeData = compact({' src/spec/compile/compile-arch.ts                 # 225
grep -nF 'if (!endpoints.has(flow.from) || !endpoints.has(flow.to)) continue;' src/spec/compile/compile-arch.ts  # 277
grep -nF 'const kind = node.type ? MARKED_KIND.get(node.type) : undefined;' src/spec/compile/registry.ts        # 129
grep -nF 'if (gone.has(flow.from) || gone.has(flow.to)) paths.add(flow.path);' src/state/entries.ts # 67
grep -nF 'const { def, spec } = FORMS[entry.kind];' src/panes/inspector-pane.tsx                    # 104
grep -nF 'async open(path: string): Promise<void> {' src/workspace/workspace-store.ts               # 258
grep -nF 'const text = `diagram: "0"' src/workspace/workspace-store.ts                              # 379
grep -nF 'export function onWorkspaceEvent' src/workspace/live-reload.ts                            # 35
grep -nF 'if (isZoneNode(node) && !node.hidden) {' src/layout/reparent.ts                           # 251
grep -nF '<TableCaption>Dialect v0 fixtures</TableCaption>' src/dev/spec-check-view.tsx             # 123
grep -nF 'use: components/analytics-cloud-tenant' workspace/templates/analytics-cloud-customer-landscape.yaml # 80
grep -nF 'useLiveReload();' src/shell/diagram-shell.tsx                                             # 76
grep -nF 'let state: CatalogState = {' src/catalog/catalog-service.ts                               # 85
grep -nF 'set({ entries: new Map(indexEntries().map((e) => [e.name, e])), loaded: true });' src/catalog/catalog-service.ts   # 112
grep -nF 'title: e.label,' src/catalog/entry-snippet.ts                                             # 23
grep -nF 'export function entryFormValues(' src/spec/dialect/form-spec.ts                           # 125
grep -nF 'export async function readAll(' server/catalog-fs.mjs                                     # 121
grep -nF 'const checked = surface.checkDiagram(text);' server/spec-bridge.mjs                       # 30
grep -nF 'const { ast } = surface.checkDiagram(file.text);' server/mcp/tools/compose.mjs            # 44
grep -nF 'const { ast } = (await ctx.bridge.load()).checkDiagram(text);' server/mcp/tools/spec.mjs  # 37
grep -nF "Use a result's \`icon\` as a node's icon:" server/mcp/tools/catalog.mjs                   # 33
grep -nF 'if (file.startsWith(catalog.CATALOG_ROOT + path.sep)) return [];' server/workspace-plugin.mjs   # 316
```

`readFile(path)` appears four times in `workspace-store.ts` (:145, :266, :286, :337); the one Part 2 edits is the first line inside `open()` (:266).

**0.4 Probe helper** for the MCP checks. Put `lib.mjs` in your scratchpad, never in the repo:

```js
export const PORT = Number(process.env.PORT);
let id = 0;
export async function tool(name, args) {
  const res = await fetch(`http://localhost:${PORT}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const r = await res.json();
  if (r.error) return { error: r.error };
  const text = r.result.content.map((c) => c.text).join("\n");
  try {
    return { isError: r.result.isError === true, value: JSON.parse(text) };
  } catch {
    return { isError: r.result.isError === true, value: text };
  }
}
```

Editing a `server/*.mjs` file restarts the dev server; wait for it before probing.

### Part 1a: v1 reads, the ref grammar, diagram references, the version migration (one merge)

Goal: every file in `workspace/` opens and draws; the examples say `"1"` in git; template 1 says `ref:` instead of `use:`, and `use:` is gone from the app; a v0 file still opens and is not written; the MCP accepts v1 and leaves a newer dialect alone.

**1a.1 Vocabulary.**

- **Files:** `src/spec/dialect/types.ts`.
- **Do:** header (:2) becomes "Dialect v1 vocabulary (a superset of v0) and the normalized AST. React-free, dependency-free." Then:

```ts
/** The dialect this app writes: new files, the upgrader's target. */
export const DIALECT_VERSION = "1";
/** Every dialect this app reads (N3: an older major still opens). */
export const READ_VERSIONS = ["0", "1"] as const;
export type DialectVersion = (typeof READ_VERSIONS)[number];
/** Plan V13. DG-25 shows it on the card; the canvas look is DG-33's (out of R1). */
export const NODE_STATUS = ["ok", "degraded", "down", "planned"] as const;
export type NodeStatus = (typeof NODE_STATUS)[number];
/**
 * Keys a reference supplies when the node does not write them (CURRENT.md:38). Part 1b fills
 * them for catalog references; Part 2 reads title and icon for diagram references.
 * `description` and `docs` are applied by the reader (DG-25), not filled.
 */
export const SUPPLIED_KEYS = ["title", "subtitle", "icon", "type", "badges"] as const;
export type SuppliedKey = (typeof SUPPLIED_KEYS)[number];

/** `component:` (plan §4.2): marks and describes a diagram meant to be referenced. */
export interface ArchComponentSpec {
  icon?: string;
  description?: string;
  /** Carried, not checked: the shape and its enforcement are R2's (success-plan :69). */
  extensionPoints?: readonly Record<string, unknown>[];
}
// ArchZoneSpec += docs?: string; status?: NodeStatus;
// ArchNodeSpec += docs?: string; status?: NodeStatus;
//   /** `catalog/<pack>/<entry>` or `ws/<folder>/…/<file name>`, as written. */ ref?: string;
//   /** Only with `ref`: the SUPPLIED_KEYS this node does not write. */ unwritten?: readonly SuppliedKey[];
//   /** As written. Means something only on a diagram reference: false = one node, true = inline (Part 3). */ expand?: boolean;
// ArchDiagram (:117): `version` stays `typeof DIALECT_VERSION` (now "1");
//   += sourceVersion: DialectVersion; component?: ArchComponentSpec;
//      /** DG-31 defines it; open in R1. */ story?: Record<string, unknown>;
//      /** DG-36 defines it; open in R1. */ visual?: Record<string, unknown>;
```

- **Check:** `pnpm run typecheck:local` reports errors only in `normalize.ts` (the missing `sourceVersion`), which 1a.4 fixes. An error anywhere else: stop and report.

**1a.2 Definitions.**

- **Files:** `src/spec/dialect/definitions.ts`.
- **Do, first (typecheck before anything else in this step):** `RootInput` (:57-72) is checked field by field against `ROOT_DEF`: a field's value type must equal the prop's type exactly (`packages/ui/src/lib/definition/field.ts:13-15`). `COMPONENT` below is a closed `field.object`, so its prop is the exact shape, not `Record<string, unknown>`. Change `RootInput` to `diagram: "1" | 1 | "0" | 0;` and add

```ts
  // DG-26 — each type equals the value type of its field in ROOT_DEF (field.ts:13-15).
  component?: {
    icon?: string;
    description?: string;
    extensionPoints?: readonly Record<string, unknown>[];
  };
  story?: Record<string, unknown>; // paired with OPEN_ENTRY, like styles (:70, :109)
  visual?: Record<string, unknown>; // paired with OPEN_ENTRY
  // end DG-26
```

  Add `COMPONENT` (below) and the three `ROOT_DEF` fields, then run `pnpm run typecheck:local`. It must report no error in `definitions.ts`. If it rejects `component`, try the shape `ObjectValue` spells out (field.ts:243-250) before anything else; if that fails too, stop: it is a `packages/ui` gap to report as a P4 (library-harvest, PRODUCT.md:51) item, not to patch. `zones`/`nodes` already pair `readonly Record<string, unknown>[]` with `field.array({ of: OPEN_ENTRY })` (:67-68, :105-106), so `extensionPoints` follows a pattern that compiles today.
- **Do, then:**
  - Add `NODE_STATUS` and `type NodeStatus` to the `./types` import (:13-39).
  - Declare the new consts right after `CLASS_LIST` (:52-55), above `RootInput` (:57). They must sit above every definition that uses them (a `const` read during module initialisation before its declaration throws).

```ts
// DG-26 — v1 keys (plan §4.3, CURRENT.md:38). No `tier` on DOCS/STATUS/EXPAND: the inspector
// shows them under Advanced (form-spec.ts:89). REF is essential: it is what the node is.
const DOCS = field.string({
  description: "Link to the product's documentation (https://…).",
});
const STATUS = field.enum({
  values: NODE_STATUS,
  description:
    "Run state: ok, degraded, down or planned. Shown on the details card (DG-25).",
});
const REF = field.string({
  min: 1,
  tier: "essential",
  description:
    "What this node is: catalog/<pack>/<entry> for a catalog item (catalog/aws/rds), or ws/<folder>/<file name> for another diagram (ws/components/analytics-cloud-tenant). Keys written beside it override what it supplies.",
});
const EXPAND = field.boolean({
  default: false,
  description:
    "Only when ref names a diagram: false draws it as one node, true draws its content inline as a zone.",
});
const COMPONENT = field.object({
  fields: {
    icon: field.string({
      description: "Icon (vendor/name) of this diagram when another diagram references it.",
    }),
    description: field.string({
      description: "One sentence about this diagram (Home, the collapsed reference).",
    }),
    // Carried, not checked in R1: the point shape and protection are R2's (success-plan :69).
    extensionPoints: field.array({ of: OPEN_ENTRY }),
  },
  description: "Describes this diagram as a reusable part (it usually lives under components/).",
});
// end DG-26
```

- `RootInput` (:57-72): as in the first sub-step.
- `ROOT_DEF`: description (:78) "brand-ui architecture diagram, dialect v1."; the `diagram` enum (:81-85) becomes `values: ["1", 1, "0", 0]` with `description: 'Dialect version: "1". Files that say "0" still open.'`; add after `notes`: `component: COMPONENT,` `story: OPEN_ENTRY, // DG-31 replaces it with its definition` `visual: OPEN_ENTRY, // DG-36 replaces it with its definition`. Leave each definition's own `version:` untouched.
- `ZoneInput`/`NodeInput` gain `docs?: string; status?: NodeStatus;`; `NodeInput` also gains `ref?: string; expand?: boolean;`. `ZONE_DEF.fields` gains `docs: DOCS, status: STATUS`; `NODE_DEF.fields` gains `ref: REF, expand: EXPAND, docs: DOCS, status: STATUS`. Because `ref` and `expand` are in `NODE_DEF.fields` only, `NODE_ONLY` (normalize.ts:25) picks them up by itself; `docs` and `status` are in both, so they classify nothing.
- There is no separate definition for a reference node (the hardened text's `INSTANCE_DEF` is gone): it is a node, and every node key is allowed on it.
- **Check:** `pnpm run typecheck:local` shows no error in `definitions.ts` (errors in `normalize.ts` from 1a.1 remain until 1a.4). If `field.object`, `field.array`, `field.enum` or `min` on `field.string` rejects an option used here, stop: that is a `packages/ui` gap to report as a P4 (library-harvest, PRODUCT.md:51) item, not to patch.

**1a.3 Ids, dotted ends and reference paths.**

- **Files:** `src/spec/dialect/ids.ts`; `normalize.ts:216` and `:226` (messages only).
- **Do:** in `ids.ts`, add `import type { ArchDiagram } from "./types";` (types.ts has no imports, so no cycle), then:

```ts
/** A flow end: an id, or `<node>.<inner id>` through a node whose ref is a diagram (V4). No capture groups inside. */
export const END_SOURCE = `${ID_SOURCE}(?:\\.${ID_SOURCE})*`;
/** `a -> b`, `a <- b`, `a <-> b`; each end an id or a dotted end. Groups: 1 from, 2 arrow, 3 to. */
export const ARROW_PATTERN = `^\\s*(${END_SOURCE})\\s*(<->|->|<-)\\s*(${END_SOURCE})\\s*$`;

// DG-26 — `ref:` paths (CURRENT.md:38). The first segment names the form.
export const CATALOG_REF_ROOT = "catalog";
/** The one local workspace (the maintainer's answer, CURRENT.md:38). */
export const WORKSPACE_REF_ROOT = "ws";
const NAME_SOURCE = "[a-z0-9][a-z0-9-]*"; // the catalog's own names (server/catalog-fs.mjs:40, the icon index)
/** `catalog/<pack>/<entry>`. */
export const CATALOG_REF_SOURCE = `${CATALOG_REF_ROOT}/${NAME_SOURCE}/${NAME_SOURCE}`;
/**
 * One folder or file name: whatever the workspace tree accepts (workspace-tree.tsx:470-472) and
 * lists (no dotfiles, workspace-fs.mjs:169): no "/", no "\", no control character, no leading ".".
 * Spaces, capitals, "_", "@" and non-ASCII letters are fine.
 */
const SEGMENT_SOURCE = String.raw`(?!\.)[^/\\\x00-\x1f]+`;
/** `ws/<folder>/…/<file name>`: not the root `_trash` or anything in it; the file name without `.yaml`/`.yml`. */
export const DIAGRAM_REF_SOURCE = `${WORKSPACE_REF_ROOT}(?!/_trash(?:/|$))(?!.*\\.[Yy][Aa]?[Mm][Ll]$)(?:/${SEGMENT_SOURCE})+`;
export const REF_RE = new RegExp(`^(?:${CATALOG_REF_SOURCE}|${DIAGRAM_REF_SOURCE})$`);
const CATALOG_REF_RE = new RegExp(`^${CATALOG_REF_SOURCE}$`);
const DIAGRAM_REF_RE = new RegExp(`^${DIAGRAM_REF_SOURCE}$`);
export type RefForm = "catalog" | "diagram";
/** The form a ref claims by its first segment, valid or not; undefined without a known root. */
export function refForm(ref: string): RefForm | undefined {
  if (ref.startsWith(`${CATALOG_REF_ROOT}/`)) return "catalog";
  if (ref === WORKSPACE_REF_ROOT || ref.startsWith(`${WORKSPACE_REF_ROOT}/`)) return "diagram";
  return undefined;
}
/** `catalog/aws/glue` → `aws/glue` (the CatalogEntry name); undefined unless a valid catalog ref. */
export const catalogNameOf = (ref: string): string | undefined =>
  CATALOG_REF_RE.test(ref) ? ref.slice(CATALOG_REF_ROOT.length + 1) : undefined;
/** `ws/components/x` → `components/x.yaml`, the workspace file; undefined unless a valid diagram ref. */
export const refFileOf = (ref: string): string | undefined =>
  DIAGRAM_REF_RE.test(ref) ? `${ref.slice(WORKSPACE_REF_ROOT.length + 1)}.yaml` : undefined;
/** The id before the first dot: `tenant.qca` → `tenant`. */
export const endHead = (end: string): string => end.split(".", 1)[0] ?? end;
/** The part after the first dot, or undefined. */
export const endInner = (end: string): string | undefined => {
  const dot = end.indexOf(".");
  return dot === -1 ? undefined : end.slice(dot + 1);
};
/** The workspace files an AST references, first use, no duplicates (DG-23's tree check, the resolver). */
export function diagramRefsOf(ast: Pick<ArchDiagram, "nodes">): string[] {
  const files = ast.nodes.flatMap((n) => {
    const file = n.ref !== undefined ? refFileOf(n.ref) : undefined;
    return file !== undefined ? [file] : [];
  });
  return [...new Set(files)];
}
/** The catalog names an AST references, first use, no duplicates. */
export function catalogRefsOf(ast: Pick<ArchDiagram, "nodes">): string[] {
  const names = ast.nodes.flatMap((n) => {
    const name = n.ref !== undefined ? catalogNameOf(n.ref) : undefined;
    return name !== undefined ? [name] : [];
  });
  return [...new Set(names)];
}
// end DG-26
```

Both bad-flow messages become `Flow "…" is not "a -> b"; ids use letters, digits, "_" and "-", and "." only after the id of a node whose ref is a diagram.`

- **Check:** `node -e` with the new source:
  - `new RegExp(ARROW_PATTERN, "d")` matches `salesforce -> tenant.qtdi` with `indices[1]` = [0,10] and `indices[3]` = [14,25]; `tenant.qca <- warehouse`, `a-b->c` and `a.b.c<->d` match with groups 1 and 3 as the two ends; `a..b -> c`, `.a -> b` and `tenant. qca -> x` do not match.
  - `DIAGRAM_REF_SOURCE` prints exactly `ws(?!/_trash(?:/|$))(?!.*\.[Yy][Aa]?[Mm][Ll]$)(?:/(?!\.)[^/\\\x00-\x1f]+)+`.
  - `REF_RE`, and the same source compiled with the `u` flag (what the schema's `pattern` gets in 1a.11), accept `catalog/aws/rds`, `catalog/generic/users`, `ws/components/analytics-cloud-tenant`, `ws/a/b/c`, `ws/Demo Banking/MCP Sales app landscape`, `ws/drafts/v1.2 draft`, `ws/_drafts/x`, `ws/_trashy`, `ws/Überblick/Karte`; and reject `catalog/aws`, `catalog/aws/rds/x`, `catalog/AWS/rds`, `ws`, `ws/`, `ws/_trash`, `ws/_trash/x`, `ws/a//b`, `ws/a/../b`, `ws/./x`, `ws/.hidden/x`, `ws/a/.`, `ws/x.yaml`, `ws/x.YML`, `ws/a\b` (a backslash), `workspace/components/x`, `components/analytics-cloud-tenant`, `./ws/x`. (The reviser ran exactly these through the source above; a difference means the source was copied wrong.)
  - `refFileOf("ws/components/analytics-cloud-tenant")` is `components/analytics-cloud-tenant.yaml`; `refFileOf("ws/Demo Banking/MCP Sales app landscape")` is `Demo Banking/MCP Sales app landscape.yaml`; `catalogNameOf("catalog/aws/glue")` is `aws/glue`; `refForm("ws")` is `"diagram"`; `refForm("workspace/components/x")` and `refForm("components/x")` are undefined.
  - `issue-bad-flow.yaml` (`a => b`) is unaffected.

**1a.4 Normalize.**

- **Files:** `src/spec/dialect/normalize.ts`, `issues.ts`.
- **Do:**
  - `issues.ts`: add `"bad-ref": "error"`, `"inner-flow": "warning"`, `"expand-not-diagram": "warning"`; add `"expand-not-diagram"` to `KEY_ANCHORED` (:41-44).
  - Version gate (:72-83):

```ts
const version = String(raw.diagram); // DG-26
if (!(READ_VERSIONS as readonly string[]).includes(version)) {
  return {
    ast: null,
    issues: [
      issue(
        "unsupported-version",
        "diagram",
        `Dialect ${JSON.stringify(version)} is not supported; this app reads dialects "0" and "1".`,
      ),
    ],
  };
}
```

- not-a-diagram message (:67): `…the file needs a top-level "diagram" key set to "1".`
- Module level, after `pick` (:55-57):

```ts
// DG-26 — why a `ref:` is not a reference path; null when it is one (ids.ts REF_RE).
function badRef(ref: string): { message: string; suggestion?: string } | null {
  if (REF_RE.test(ref)) return null;
  const bare = ref.replace(/\.ya?ml$/i, "");
  if (bare !== ref) {
    return {
      message: `"${ref}" names a file; write the path without ".yaml".`,
      ...(REF_RE.test(bare) && { suggestion: bare }),
    };
  }
  // The folder on disk is called "workspace"; the path's root is "ws" (CURRENT.md:38).
  if (ref === "workspace" || ref.startsWith("workspace/")) {
    const fixed = `${WORKSPACE_REF_ROOT}${ref.slice("workspace".length)}`;
    return {
      message: `A diagram path starts with "${WORKSPACE_REF_ROOT}/", not "workspace/".`,
      ...(REF_RE.test(fixed) && { suggestion: fixed }),
    };
  }
  const trash = `${WORKSPACE_REF_ROOT}/_trash`;
  if (ref === trash || ref.startsWith(`${trash}/`)) {
    return { message: `"${ref}" is in the trash; restore the diagram before referencing it.` };
  }
  if (refForm(ref) === undefined) {
    return {
      message: `"${ref}" needs a root: catalog/<pack>/<entry> for a catalog item, or ws/<folder>/<file name> for another diagram.`,
    };
  }
  return {
    message: `"${ref}" is not a reference path: write catalog/<pack>/<entry> in lowercase (catalog/aws/rds) or ws/<folder>/<file name> (ws/components/analytics-cloud-tenant); no name may be empty, start with "." or contain "\\".`,
  };
}
// end DG-26
```

- In `readEntry`, right after the classification block (:109-124), before :125:

```ts
// DG-26 — `ref` is a node key; a forced zone (top-level `zones:`) cannot carry one.
if (kind === "zone" && "ref" in entry) {
  issues.push(
    issue(
      "ambiguous-entry",
      path,
      '"ref" makes this entry a node; move it to "nodes:" or into a zone\'s "children".',
    ),
  );
  return;
}
// end DG-26
```

(An unforced `children` entry with `ref` and a zone key is already `ambiguous-entry` through `NODE_ONLY`.)

- `common` (:148-158) gains `docs: pick<string>(entry, "docs", bad), status: pick<NodeStatus>(entry, "status", bad),`.
- The node push (:172-181):

```ts
} else {
  // DG-26
  const ref = pick<string>(entry, "ref", bad);
  const refProblem = ref !== undefined ? badRef(ref) : null;
  if (refProblem) {
    const found = issue("bad-ref", joinPath(path, "ref"), refProblem.message);
    issues.push(refProblem.suggestion ? { ...found, suggestion: refProblem.suggestion } : found);
  }
  // end DG-26
  nodes.push({
    ...common,
    type: pick(entry, "type", bad) ?? "service",
    // … variant, badges, tone, href, text as today …
    // DG-26
    ...(ref !== undefined && {
      ref,
      unwritten: SUPPLIED_KEYS.filter((k) => !(k in entry)),
    }),
    expand: pick<boolean>(entry, "expand", bad),
    // end DG-26
  });
}
```

- The returned AST (:297-): `version: DIALECT_VERSION` stays; add `sourceVersion: version as DialectVersion,` `component: pick(raw, "component", rootBad),` `story: pick(raw, "story", rootBad),` `visual: pick(raw, "visual", rootBad),` each with `// DG-26`.
- Imports: `READ_VERSIONS`, `SUPPLIED_KEYS`, `type DialectVersion`, `type NodeStatus` from `./types`; `REF_RE`, `refForm`, `WORKSPACE_REF_ROOT` from `./ids`.
- **Check:** `pnpm run typecheck:local` → 0 errors. Behaviour is checked by the fixtures in 1a.14.

**1a.5 Validate dotted ends, inner flows, dotted notes, expand.**

- **Files:** `src/spec/dialect/validate.ts`.
- **Do:** import `endHead`, `refForm` from `./ids`. Before the flow loop (:103):

```ts
// DG-26 — nodes whose ref is a diagram: the only heads a dotted flow end may have (V4).
const diagramRefOf = new Map(
  ast.nodes.flatMap((n) =>
    n.ref !== undefined && refForm(n.ref) === "diagram" ? [[n.id, n.ref] as const] : [],
  ),
);
```

Inside the end loop (:104), before the zone test:

```ts
const head = endHead(id); // DG-26
if (head !== id) {
  if (!diagramRefOf.has(head)) {
    out.push(
      issue(
        "unknown-endpoint",
        joinPath(f.path, end),
        zones.has(head) || nodes.has(head)
          ? `"${head}" does not reference a diagram, so "${id}" cannot point inside it.`
          : `No node or zone has the id "${head}".`,
      ),
    );
  }
  continue; // Part 2 checks the part after the dot against the referenced diagram
}
```

After the end loop, still per flow:

```ts
// DG-26 — both ends inside one referenced diagram: a loop on the collapsed node; it belongs there.
const fromHead = endHead(f.from);
const inside = diagramRefOf.get(fromHead);
if (
  inside !== undefined &&
  fromHead === endHead(f.to) &&
  (f.from !== fromHead || f.to !== fromHead)
) {
  out.push(
    issue(
      "inner-flow",
      f.path,
      `Both ends are inside "${fromHead}"; draw this flow in ${inside} instead.`,
    ),
  );
}
```

Next to the icon checks (:151-165):

```ts
// DG-26 — `expand` means something only on a diagram reference.
for (const n of ast.nodes) {
  if (n.expand === undefined || (n.ref !== undefined && refForm(n.ref) === "diagram")) continue;
  out.push(
    issue(
      "expand-not-diagram",
      joinPath(n.path, "expand"),
      '"expand" applies only to a node whose ref names a diagram (ws/…); here it does nothing.',
    ),
  );
}
```

Notes (:180-190): when `endHead(n.at) !== n.at`, the `unknown-note-target` message is `A note attaches to an id in this file; "${n.at}" is inside a referenced diagram.` (compile-arch.ts:253 already drops the note).

- **Check:** fixtures `issue-dotted-endpoint.yaml`, `issue-inner-flow.yaml`, `issue-dotted-note.yaml`, `issue-expand-not-diagram.yaml` (1a.14).

**1a.6 Compile diagram references and dotted edges.**

- **Files:** `src/nodes/arch-node-data.ts`, `src/spec/compile/arch-definitions.ts`, `compile-arch.ts`, `registry.ts`, `src/nodes/node-types.ts`.
- **Do:**
  - `arch-node-data.ts`, after `ARCH_NODE_TYPE` (:37-44):

```ts
// DG-26 — a collapsed diagram reference (interim renderer ServiceNode; DG-27 draws it).
export const ARCH_COMPOSITE_TYPE = "arch/composite";
// end DG-26
```

- `arch-definitions.ts` (a separate key, not in `NODE_TYPE_KEY`, whose values `registry.ts:80` asserts equal `ComponentNodeType`):

```ts
// DG-26 — `registry.ts` asserts this equals ARCH_COMPOSITE_TYPE.
export const COMPOSITE_TYPE_KEY = "arch/composite";
// NODE_FIELDS (:39-50) += docs: { kind: "string" }, status: { kind: "string" }
// ZONE_FIELDS (:52-61) += docs: { kind: "string" }, status: { kind: "string" }
// FLOW_FIELDS (:63-75) += innerSource: { kind: "string" }, innerTarget: { kind: "string" }
const COMPOSITE_FIELDS = {
  ...NODE_FIELDS,
  component: { kind: "string", required: true },
  ports: { kind: "string[]" },
  count: { kind: "number" },
  broken: { kind: "boolean" },
  pending: { kind: "boolean" },
} as const satisfies Record<string, FlowFieldDefinition>;
// ARCH_DEFINITION_LIST (:89-105) +=
//   { id: COMPOSITE_TYPE_KEY, kind: "node", label: "Diagram reference", fields: COMPOSITE_FIELDS, targets: ALL_PORTS },
```

- `compile-arch.ts` types:

```ts
// CompiledNodeData += docs?: string; status?: NodeStatus;
// CompiledZoneData += docs?: string; status?: NodeStatus;   (the zone loop passes zone.docs, zone.status)
// CompiledFlowData += innerSource?: string; innerTarget?: string;
/** A collapsed diagram reference (DG-27 draws it; DG-25's card reads `component`). */
export type CompiledCompositeData = CompiledNodeData & {
  /** `components/<path>.yaml` (the workspace file), or the `ref:` as written when it is not a valid diagram path. */
  component: string;
  /** Inner ids this file's flows name, first-use order (plan §4.2: "the ports needed by inner-targeted flows"). */
  ports?: string[];
  /** Inner node count (Part 2). */
  count?: number;
  /** The reference is broken; `subtitle` says why in words (N11). */
  broken?: true;
  /** The referenced file is not loaded yet (always in Part 1a; until the load lands in Part 2). */
  pending?: true;
};
/** Words on a composite (N11: never colour alone). Part 2 adds the other reasons. */
export const COMPOSITE_LABELS = { badPath: "Not a diagram path: " } as const;
```

- `compile-arch.ts`, after `validParent` (:184-185):

```ts
// DG-26 — the data every node carries (was inline at :223-236); a diagram reference starts from it.
const nodeData = (node: ArchNodeSpec): CompiledNodeData => {
  const styled = applyStyles(node.class, ast.styles);
  const badges = [...new Set([...(node.badges ?? []), ...styled.badges])];
  return compact({
    title: node.title,
    subtitle: node.subtitle,
    icon: node.icon,
    badges: badges.length > 0 ? badges : undefined,
    variant: node.type === "note" ? undefined : (node.variant ?? ast.nodeStyle),
    tone: node.tone ?? styled.tone,
    description: node.description,
    href: node.href,
    classes: node.class ? [...node.class] : undefined,
    text: node.text,
    docs: node.docs,
    status: node.status,
  });
};
const isDiagramRef = (node: ArchNodeSpec) =>
  node.ref !== undefined && refForm(node.ref) === "diagram";
// Collapsed diagram references, and the inner ids this file's flows name (ports, first-use order).
const compositeIds = new Set(archNodes.filter(isDiagramRef).map((n) => n.id));
const compositeEnd = (end: string): { id: string; inner: string } | null => {
  for (let dot = end.lastIndexOf("."); dot > 0; dot = end.lastIndexOf(".", dot - 1)) {
    const head = end.slice(0, dot);
    if (compositeIds.has(head)) return { id: head, inner: end.slice(dot + 1) };
  }
  return null;
};
const portsOf = new Map<string, string[]>();
for (const flow of ast.flows) {
  for (const end of [flow.from, flow.to]) {
    const found = compositeEnd(end);
    if (!found) continue;
    const ports = portsOf.get(found.id) ?? [];
    if (!ports.includes(found.inner)) portsOf.set(found.id, [...ports, found.inner]);
  }
}
// end DG-26
```

- The node loop (:222-247): the data object at :223-236 becomes `const data = nodeData(node);`, and first thing in the loop:

```ts
// DG-26 — a node whose ref is a diagram compiles to one collapsed composite node.
if (isDiagramRef(node)) {
  const ref = node.ref as string;
  const file = refFileOf(ref);
  const data: CompiledCompositeData = compact({
    ...nodeData(node),
    component: file ?? ref,
    ports: portsOf.get(node.id),
    ...(file === undefined
      ? { subtitle: `${COMPOSITE_LABELS.badPath}${ref}`, tone: "destructive" as const, broken: true as const }
      : { pending: true as const }),
  });
  add(
    compact({
      id: node.id,
      type: COMPOSITE_TYPE_KEY,
      data,
      parent: validParent(node.id, node.parent),
      position: manual && node.position ? { ...node.position } : undefined,
    }),
    node.path,
  );
  continue;
}
// end DG-26
```

A catalog reference compiles as a plain node from its keys in Part 1a (Part 1b fills them first).

- Flow loop (:274-303): replace the skip at :277 with

```ts
// DG-26 — an end is an id in this file, or `<node>.<inner>` on a collapsed diagram reference.
const from = endOf(flow.from);
const to = endOf(flow.to);
if (!from || !to || !endpoints.has(from.id) || !endpoints.has(to.id)) continue;
// inner-flow (validate.ts warns): both ends inside one collapsed reference would draw a loop.
if (from.id === to.id && (from.inner !== undefined || to.inner !== undefined)) continue;
// end DG-26
```

with `const endOf = (end: string) => (endpoints.has(end) ? { id: end, inner: undefined } : compositeEnd(end));` declared once above the loop. The key at :278 stays `${flow.from}->${flow.to}` (the authored ends). `floating` (:292) tests `zoneIds.has(from.id) || zoneIds.has(to.id)`; the edge gets `source: from.id`, `target: to.id`, and `data` gains `innerSource: from.inner, innerTarget: to.inner` (dropped by `compact` when undefined).

- `registry.ts`: append `Assert<Equals<typeof COMPOSITE_TYPE_KEY, typeof ARCH_COMPOSITE_TYPE>>` and `Assert<CompiledCompositeData extends ArchNodeData ? true : false>` to `VocabularyParity` (:69-87). In `decorate`, before the `MARKED_KIND` lookup (:129):

```ts
// DG-26 — "<title>, diagram reference" plus, when broken, the reason in words (N11).
if (node.type === COMPOSITE_TYPE_KEY) {
  const data = node.data as CompiledCompositeData;
  const name = `${title.get(node.id) ?? node.id}, ${COMPOSITE_ARIA.kind}`;
  return { ...node, ariaLabel: data.broken && data.subtitle ? `${name}, ${data.subtitle}` : name };
}
```

Declare `const COMPOSITE_ARIA = { kind: "diagram reference" } as const;` as a labels constant, as `KIND_LABEL` is. The maintainer's word is "another diagram", and any folder may be referenced (Ruling 9), so the visible and spoken name is "diagram reference", not "component".

- `node-types.ts`: after the imports' `// end DG-06` (:14): `// DG-26 — collapsed diagram references` / `import { ARCH_COMPOSITE_TYPE } from "./arch-node-data";` / `// end DG-26`. After the map's `// end DG-06` (:32): `// DG-26 — collapsed diagram references (interim; DG-27 replaces ServiceNode with its composite node)` / `[ARCH_COMPOSITE_TYPE]: ServiceNode,` / `// end DG-26`.
- **Check:** `pnpm run typecheck:local` → 0 errors (the parity tuple compiles). Edge counts are checked by the workspace rows in 1a.14.

**1a.7 Delete and inspect references.**

- **Files:** `src/state/entries.ts`, `src/panes/inspector-pane.tsx`.
- **Do:**
  - `entries.ts:67` becomes `if (gone.has(endHead(flow.from)) || gone.has(endHead(flow.to))) paths.add(flow.path); // DG-26: dotted ends`. Deleting `tenant` then also removes the seven dotted flows.
  - `inspector-pane.tsx`: `INSPECTOR_LABELS.kind` (:34) gains `diagramRef: "Diagram reference"`. Add

```ts
// DG-26 — a node whose ref names a diagram is labelled "Diagram reference"; its form is the node
// form (Ref under the essential fields, Expand, Docs and Status under Advanced).
const kindLabel = (entry: DiagramEntry) =>
  INSPECTOR_LABELS.kind[
    entry.kind === "node" && entry.node.ref !== undefined && refForm(entry.node.ref) === "diagram"
      ? "diagramRef"
      : entry.kind
  ];
```

The form's aria-label (:121) and the panel title (:173) use `kindLabel(entry)`. `FORMS` does not change.

- No hover card for a composite: `detailKind` (details-card.tsx:34-36) returns undefined for it. That is DG-25's; do not touch `details-card.tsx` (a shared file).
- **Check:** browser, in 1a.15.

**1a.8 The version upgrader.**

- **Files:** `src/spec/dialect/upgrade.ts` (new); `src/server-surface.ts` gains `export { upgradeText } from "./spec/dialect/upgrade"; // DG-26` and `export { catalogRefsOf, diagramRefsOf, refFileOf, refForm } from "./spec/dialect/ids"; // DG-26`.
- **Do:**

```ts
/**
 * DG-26 — dialect 0 → 1 as a text edit (N3: an upgrader for every major step; DG-60 chains the next).
 * v1 is a superset of v0: the version key changes and, on line 1 only, a yaml-language-server
 * modeline that names the v0 schema. Never a yaml Document round trip (write-back.ts). React-free.
 */
import { parseArchYaml } from "./parse";
import { setEntryKeys } from "./write-back";
import { DIALECT_VERSION, READ_VERSIONS, type DialectVersion } from "./types";

export type UpgradeReason = "yaml-error" | "not-a-diagram" | "unsupported-version" | "no-exact-edit";
export interface UpgradeResult {
  text: string;
  /** What the file said; null when it is not a readable diagram. */
  from: DialectVersion | null;
  changed: boolean;
  /** 1-based lines that changed. */
  lines: number[];
  reason?: UpgradeReason;
}

const MODELINE_V0 = /^(# yaml-language-server: \$schema=\S*)arch-diagram\.v0\.schema\.json(\s*)$/;

export function upgradeText(text: string): UpgradeResult {
  const same = (from: DialectVersion | null, reason?: UpgradeReason): UpgradeResult => ({
    text,
    from,
    changed: false,
    lines: [],
    ...(reason !== undefined && { reason }),
  });
  const { raw } = parseArchYaml(text);
  if (raw === undefined) return same(null, "yaml-error");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || !("diagram" in raw)) {
    return same(null, "not-a-diagram");
  }
  const version = String((raw as Record<string, unknown>).diagram);
  if (!(READ_VERSIONS as readonly string[]).includes(version)) return same(null, "unsupported-version");
  const from = version as DialectVersion;
  if (from === DIALECT_VERSION) return same(from);
  const edited = setEntryKeys(text, "", { diagram: DIALECT_VERSION });
  if (edited === null) return same(from, "no-exact-edit");
  const after = edited.split("\n");
  const modeline = MODELINE_V0.exec(after[0] ?? "");
  if (modeline) after[0] = `${modeline[1]}arch-diagram.v1.schema.json${modeline[2] ?? ""}`;
  const before = text.split("\n");
  const lines = after.flatMap((line, i) => (line === before[i] ? [] : [i + 1]));
  return { text: after.join("\n"), from, changed: true, lines };
}
```

- **Check:** the Upgrade rows (1a.14) and the dry run (1a.10).

**1a.9 The migration script.**

- **Files:** `scripts/upgrade-workspace.mjs` (new); `package.json` adds `"dialect:upgrade": "node scripts/upgrade-workspace.mjs"`.
- **Do:**

```js
/** DG-26 — `node scripts/upgrade-workspace.mjs [--dry-run] [file-or-folder …]` (default: workspace). */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspace = join(root, "workspace");
const { module } = await runnerImport(
  fileURLToPath(new URL("../src/spec/dialect/upgrade.ts", import.meta.url)),
  { root, configFile: false, logLevel: "error" },
);
// args: "--dry-run" anywhere; the rest are targets (default ["workspace"]), resolved against apps/diagram.
// Walk each target for *.yaml, skipping any "_trash" path segment. Collect the paths, relative to
// workspace/, and SORT them (readdir order differs between filesystems) before printing.
// Per file, one line:
//   "<rel>: 0 → 1 (lines 1, 7)"      changed
//   "<rel>: unchanged (1)"           already "1"
//   "<rel>: cannot read (<reason>)"  any reason
// Write only when changed and not --dry-run.
// Last line: "<n> of <total> files would change" (dry run) or "<n> of <total> files upgraded".
// Exit 1 when any file "cannot read"; otherwise 0.
```

- **Check:** see 1a.10. Run the script with `node scripts/upgrade-workspace.mjs …` in every Check (how `pnpm` forwards `--dry-run` through a script is not verified here).

**1a.10 Migrate the examples to dialect 1 (their own commit).**

- **Files:** `workspace/examples/*.yaml`.
- **Do and Check:**
  - `node scripts/upgrade-workspace.mjs --dry-run workspace` prints exactly:

```
components/analytics-cloud-tenant.yaml: unchanged (1)
examples/clickhouse-cloud-stack.yaml: 0 → 1 (lines 1, 7)
examples/lakehouse-aws.yaml: 0 → 1 (lines 1, 2)
examples/analytics-cloud-data-gateway.yaml: 0 → 1 (lines 1, 9)
examples/analytics-server-enterprise-onprem.yaml: 0 → 1 (lines 1, 8)
templates/analytics-cloud-customer-landscape.yaml: unchanged (1)
templates/data-integration-cloud-pipeline.yaml: unchanged (1)
4 of 7 files would change
```

- `node scripts/upgrade-workspace.mjs workspace/examples` prints "4 of 4 files upgraded".
- `git diff --stat -- workspace/examples` shows "4 files changed, 8 insertions(+), 8 deletions(-)".
- `git diff -U0 -- workspace/examples | grep '^[-+][^-+]'` shows only modeline and `diagram:` lines.
- A second `--dry-run workspace` prints "0 of 7 files would change".
- Commit only these four files: `chore(diagram): migrate the four examples to dialect 1 (DG-26)`.

**1a.11 Schema v1.**

- **Files:** `src/spec/dialect/schema.ts`, `scripts/build-schema.mjs`, `package.json`.
- **Do:**
  - `schema.ts`: import `CATALOG_REF_SOURCE` and `DIAGRAM_REF_SOURCE`. Title (:89) `"brand-ui architecture diagram (dialect v1)"`. Add a `withRefPattern` next to `withIdPattern` (:25-28) that sets `pattern` on `ref` to the string `"^(?:" + CATALOG_REF_SOURCE + "|" + DIAGRAM_REF_SOURCE + ")$"` (the same P4 gap: `field.string` has no pattern), and make :36 `const node = withRefPattern(withIdPattern(fragment(NODE_DEF)));`. No new `$defs`: a reference node is a node. The flow patterns pick up the new `ARROW_PATTERN` by themselves.
  - `scripts/build-schema.mjs`: the output URL (:15-18) becomes `../schema/arch-diagram.v1.schema.json`, and the log line (:20) names `arch-diagram.v1.schema.json`.
  - `package.json:13` becomes `"schema:build": "node scripts/build-schema.mjs && prettier --write schema/arch-diagram.v1.schema.json"`. Leave every other script as it is.
  - `schema/arch-diagram.v0.schema.json`, today the only file in `schema/`, stays in git unchanged and is never regenerated: v0 fixtures and any v0 file a user keeps still point at it (Ruling 2 moves only the migrated examples).
  - The schema's `pattern` on `ref` is the same source as `REF_RE`. JSON Schema validators (ajv 8, VS Code's YAML extension) may compile it with the `u` flag; the 1a.3 Check already runs the lists with `u`.
- **Check:**
  - `pnpm run schema:build` prints `arch-diagram.v1.schema.json: 8 $defs`.
  - `git status --short schema/` shows only `?? schema/arch-diagram.v1.schema.json`; `git diff --exit-code schema/arch-diagram.v0.schema.json` exits 0.
  - Network-dependent (only `ajv@6.15.0`, which has no draft 2020-12, is installed locally): `pnpm dlx ajv-cli@5 validate --spec=draft2020 --strict=true -s schema/arch-diagram.v1.schema.json -d "workspace/{examples,templates,components}/*.yaml"` prints "valid" for all 7 files (after 1a.13), and the same with `-d "src/spec/dialect/__fixtures__/valid-*.yaml"` for every file. If there is no network, or strict mode rejects the unchanged root `if` without a `type` (schema.ts:102), record it in the findings and carry on; it is not a stop.

**1a.12 v0 wording and the newer-format rule (CURRENT.md:44).**

- **Files:** `src/workspace/workspace-store.ts:379`, `server/mcp/tools/{workspace,spec,catalog,compose}.mjs`, `mcp/prompts/author-diagram.md`, `mcp/skills/atlas/SKILL.md`, `mcp/README.md`, `src/catalog/entry-snippet.ts:2,19`, `src/examples/index.ts:5-6`.
- **Do:**
  - `create` writes `` `diagram: "${DIALECT_VERSION}"\ntitle: …` ``.
  - `workspace.mjs:88`: `'The YAML document, starting with diagram: "1" (files that say "0" are read too).'`
  - "v0" becomes "v1" in `spec.mjs:44`, `catalog.mjs:54`, `SKILL.md:8`, `:33`, `README.md:63`, `entry-snippet.ts:2`, `:19` (1b rewrites the snippet and the catalog wording again).
  - `examples/index.ts:5-6`: drop "the dialect has no diagram-level `description` key yet (DG-13 findings: dialect v0.1 input)" (DG-68 added the key).
  - `compose.mjs` `editFile` (:44-45): keep the whole result as `checked` (`editFile` destructures only `ast` today) and, when `checked.ast` is null:

```js
const newer = checked.issues.find((i) => i.code === "unsupported-version");
throw new Error(
  newer
    ? `${path} is written in a newer dialect than this Atlas reads (${newer.message}) Leave the file alone: do not change its version or rewrite it.`
    : `${path} does not parse as a diagram; fix it with diagram_write.`,
);
```

- `author-diagram.md`: :14 "(dialect v1)"; after "Fix every error" in step 3 add "An `unsupported-version` error means the file is in a newer dialect than this Atlas reads: leave it alone."; :43 "## Dialect v1 cheat-sheet"; :46 `diagram: "1" # required; files that say "0" still open`; add a `docs:` line and a `status:` line to a node, and a diagram reference (`- id: tenant` / `ref: ws/components/analytics-cloud-tenant` / `expand: false`) with one dotted flow `- erp -> tenant.qtdi: CDC`, plus one sentence: "A diagram path is `ws/` plus the folders and the file name without `.yaml`; quote it when YAML needs quotes." Catalog references come in 1b.10.
- **Check:** `grep -rn -e 'dialect v0' -e 'diagram: "0"' -e '(v0)' -e 'reads dialect "0"' src server mcp scripts package.json | grep -v __fixtures__` prints nothing.

**1a.13 Workspace text: `use:` becomes `ref:`, stale comments.**

- **Files:** the two templates, `components/analytics-cloud-tenant.yaml`, `workspace/README.md`, `server/workspace-fs.mjs:28`, `src/workspace/live-reload.ts:5-6`, `src/fixtures/composite-mock.ts:7`, `:10`. Replace lines; do not delete or add any, so every line number cited in this item stays valid.
- **Do:**
  - Landscape :80 becomes `        ref: ws/components/analytics-cloud-tenant` (the only non-comment line this step changes).
  - Line 2 of all three YAML files becomes `# Schema: schema/arch-diagram.v1.schema.json (pnpm run schema:build).`
  - Landscape :12, pipeline :11 and tenant :10 become `# Written in dialect v1 (plan §4.3).`
  - Landscape :67-70 become: `  # The item calls \`org\` a reference to components/analytics-cloud-tenant. A reference` / `  # (\`ref:\`) is a node key and a zone cannot carry one, so \`org\` stays the SaaS zone` / `  # with owner and provider, and holds the node \`tenant\`, whose ref names the tenant` / `  # diagram (reference-first nodes, DG-26).`
  - Landscape :77-78 become: `      # No title, icon or description here: they come from the referenced diagram. Any key` / `      # written on this node overrides what the reference supplies (DG-26).`
  - Tenant :6-7 become: `# \`ref: ws/components/analytics-cloud-tenant\` and reaches an inner node through that` / `# node's id, for example \`tenant.qtdi\` or \`tenant.answers\`.`
  - Tenant :20-21 become `  # Recorded for R2 (protected components): nothing reads or enforces these points yet;` / `  # flows attach straight to inner ids such as tenant.qtdi. Shape from the platform concept §3.3.`
  - `workspace/README.md:18-20` (rule 1) become: `1. **Any folder can be referenced.** \`ref: ws/<folder>/…/<file name>\` in a diagram` / `   points at \`<folder>/…/<file name>.yaml\` in this folder (write the path without \`.yaml\`). \`components/\` is` / `   the shelf for reusable diagrams: it cannot be moved or trashed.`
  - `workspace-fs.mjs:28`: `/** The shelf for reusable diagrams (plan V1): it cannot be moved or trashed. Any folder can be referenced (DG-26). */`
  - `live-reload.ts:5-6`: "… DG-26 subscribes with `onWorkspaceEvent` (a referenced diagram changed → resolve its `ref:` again)."
  - `composite-mock.ts:7`, `:10`: `use: components/<path>` → `ref: ws/components/<path>`, `` `use:` `` → `` `ref:` ``.
- **Check:**
  - `grep -rnF '`use:`' src server mcp workspace scripts` and `grep -rnF 'use: components' src server mcp workspace scripts` print nothing (fixed strings, so BSD and GNU grep agree).
  - `grep -rnwF 'use:' src server mcp workspace scripts` prints exactly one line, `src/icons/icon-names.ts:6` ("Every icon name the YAML may use: …", plain prose).
  - `grep -rn -e 'DG-26 adds' -e 'reads dialect "0"' workspace` prints nothing.
  - `git diff --numstat -- workspace src/workspace/live-reload.ts src/fixtures/composite-mock.ts server/workspace-fs.mjs` shows equal added and deleted counts per file, and `git diff -U0 -- workspace/templates workspace/components | grep '^[-+][^-+]' | grep -v '^[-+][[:space:]]*#'` prints only the two `use:`/`ref:` lines of landscape :80.

**1a.14 Fixtures and the spec-check page.**

- **Files:** `src/spec/dialect/__fixtures__/`, `src/dev/spec-check-view.tsx`.
- **Do:**
  - `issue-unsupported-version.yaml:2` becomes `diagram: "2"`; its expect line (`unsupported-version @ 2:10`) is unchanged.
  - Nine new fixtures. Each starts `# yaml-language-server: $schema=../../../../schema/arch-diagram.v1.schema.json` / `diagram: "1"` and ends with `# expect:` lines. Fill each position from the page, then confirm it points at the intended token. Every top-level zone needs `owner:` (validate.ts:74-86; without it the fixture gets a `missing-owner` warning, issues.ts:27).
    - `valid-v1-min.yaml`: one node. Expect none.
    - `valid-v1-keys.yaml` (also the classification regression: `docs`/`status` are in both definitions): root `description`; `component: { icon: org/cloud, description: …, extensionPoints: [{ id: sources, max: 6 }] }`; `story: { steps: [] }`; `visual: { lanes: [] }`; a titled top-level zone with `kind`, `owner`, `docs`, `status: degraded` and `children`; inside it a titled node with `type: datastore`, `docs` and `status: planned`. Expect none.
    - `valid-ref-dotted.yaml`: a zone whose `children` hold a diagram reference `t` (`ref: ws/components/leaf`, `expand: false`), a diagram reference `u` (`ref: ws/Demo Banking/MCP Sales app landscape`, a name with spaces, written unquoted) and a node `a`, plus a catalog reference `r` (`ref: catalog/aws/rds`); a top-level node `b`; flows `a -> t.x` (string), `t.x <- b: label` (shorthand) and `{ from: t.y, to: a }` (object form). Expect none (Part 1a draws `u` as pending).
    - `issue-bad-ref.yaml`: four nodes: `ref: ws/components/tenant.yaml` (the row asserts `suggestion` = `ws/components/tenant`), `ref: components/analytics-cloud-tenant` (needs a root), `ref: workspace/components/tenant` (the row asserts `suggestion` = `ws/components/tenant`) and `ref: ws/_trash/old` (the trash message). Expect `bad-ref` four times.
    - `issue-ref-in-zones.yaml`: `zones: [{ id: t, owner: saas, ref: ws/components/x }]`. Expect `ambiguous-entry`.
    - `issue-dotted-endpoint.yaml`: `a.b -> c` where `a` is a plain node, and `r.x -> c` where `r` is a catalog reference. Expect `unknown-endpoint` twice.
    - `issue-dotted-note.yaml`: a diagram reference `t` and a note `at: t.x`. Expect `unknown-note-target`.
    - `issue-inner-flow.yaml`: a diagram reference `t` and `t.x -> t.y`. Expect `inner-flow`.
    - `issue-expand-not-diagram.yaml`: a node `a` with `expand: true` and a node `r` with `ref: catalog/aws/rds` and `expand: false`. Expect `expand-not-diagram` twice.
  - `spec-check-view.tsx` (new code in `// DG-26` sections; captions and titles in one `SPEC_CHECK_LABELS` object):

```ts
// DG-26 — the seven workspace files: dialect "1", no error or warning, the measured shape.
const WORKSPACE = import.meta.glob<string>(
  ["../../workspace/examples/*.yaml", "../../workspace/templates/*.yaml", "../../workspace/components/*.yaml"],
  { query: "?raw", import: "default", eager: true },
);
/** nodes / edges each file compiles to. Rows iterate THESE keys: a file saved later is not a row. */
const WORKSPACE_SHAPE: Record<string, readonly [nodes: number, edges: number]> = {
  "components/analytics-cloud-tenant.yaml": [5, 2],
  "examples/clickhouse-cloud-stack.yaml": [14, 9],
  "examples/lakehouse-aws.yaml": [19, 14],
  "examples/analytics-cloud-data-gateway.yaml": [13, 8],
  "examples/analytics-server-enterprise-onprem.yaml": [21, 13],
  "templates/analytics-cloud-customer-landscape.yaml": [18, 10], // 17 ids + 1 note; 10 flows
  "templates/data-integration-cloud-pipeline.yaml": [28, 13],
};
// A row passes when: the file is in WORKSPACE (key "../../workspace/" + name); checkArchYaml's
// ast.sourceVersion === "1"; no issue of severity "error" or "warning" in any stage of
// compileText; spec node/edge counts equal WORKSPACE_SHAPE; roundTrips(compiled) !== false.
// Template 1's row also asserts: node "tenant" has type "arch/composite" and
// data.component === "components/analytics-cloud-tenant.yaml"; 9 edges have source or target
// "tenant"; 2 carry innerTarget and 5 innerSource; data.ports equals ["qtdi", "answers", "qca"].

// DG-26 — the upgrader over the valid-* fixtures (7 say "0", 3 say "1"):
// from "0": up.changed && labels(checkArchYaml(up.text)) equal labels(checkArchYaml(text))
//           && canonical(ast) equal (canonical also drops `sourceVersion`) && !upgradeText(up.text).changed
// from "1": !up.changed
```

The page total counts every group: fixture rows + pairs + workspace rows + upgrade rows. The fixture caption (:123) becomes "Dialect fixtures (v0 and v1)"; the new tables are "Workspace files" and "Upgrade 0 → 1".

- **Check:** `#dev/spec-check` reads "63 of 63 checks pass" (44 fixture rows + 2 pairs + 7 workspace rows + 10 upgrade rows). Save `p1a-01-spec-check.png`.

**1a.15 Browser proof.** Your dev server; PNGs under `~/Documents/DEV/elabs/elabs-components/apps/diagram/.evidence/dg-26/`.

- The four examples (`#d/examples/<name>.yaml`) each draw, and Problems lists no error or warning: `p1a-02-clickhouse.png`, `p1a-03-lakehouse.png`, `p1a-04-gateway.png`, `p1a-05-onprem.png`.
- `#d/components/analytics-cloud-tenant.yaml` draws 5 nodes and 2 flows: `p1a-06-tenant-component.png`.
- `#d/templates/analytics-cloud-customer-landscape.yaml` draws `tenant` as one box titled "tenant" (the interim look) inside "Analytics Cloud (EU)". In agent-browser, `eval` `[...document.querySelectorAll('.react-flow__edge')].filter((e) => /(^|->)tenant(\.|->|$)/.test(e.dataset.id ?? "")).length` returns 9: `p1a-07-landscape-template.png`.
- `#d/templates/data-integration-cloud-pipeline.yaml` draws: `p1a-08-pipeline-template.png`.
- v0 still opens and is not written:
  - `mkdir -p workspace/scratch-dg26 && sed 's/^diagram: "1"/diagram: "0"/' workspace/examples/lakehouse-aws.yaml > workspace/scratch-dg26/v0-lakehouse.yaml`; note `stat -f %m workspace/scratch-dg26/v0-lakehouse.yaml`.
  - Open `#d/scratch-dg26/v0-lakehouse.yaml` and wait 5 s. The drawing matches p1a-03; the mtime is unchanged; `grep -c '^diagram: "0"' workspace/scratch-dg26/v0-lakehouse.yaml` prints 1; the tab shows no unsaved marker; Undo changes nothing. Save `p1a-09-v0-still-opens.png`.
- A newer dialect: the same copy with `"2"` shows "This diagram uses a newer format" and "Atlas cannot draw format 2 yet.": `p1a-10-newer-format-2.png`.
- Select `tenant` in template 1 in edit mode (E for the editor, then click it; if `diagram/view-direction` merged, view mode makes the inspector read-only, CURRENT.md:35): the panel title reads "Diagram reference · tenant"; Ref shows `ws/components/analytics-cloud-tenant` among the essential fields; Expand, Docs and Status sit under Advanced: `p1a-11-reference-inspector.png`. In agent-browser, the tenant node's accessible name is "tenant, diagram reference".
- Select any service node: Docs and Status sit under Advanced: `p1a-12-node-docs-status.png`.
- MCP, with `PORT=<port> node` and the probe:
  - `tool("spec_validate", { text })` for each of the 7 files returns `ok: true`.
  - `tool("spec_compile", { text: <landscape> })` returns `diagram.sourceVersion === "1"` and the `tenant` node with `ref: "ws/components/analytics-cloud-tenant"`.
  - `tool("spec_schema", {})` returns a schema whose `title` contains "(dialect v1)".
  - `tool("compose_set", { path: "scratch-dg26/v0-lakehouse.yaml", target: "", patch: { title: "x" } })` on the `"2"` copy returns an error containing "Leave the file alone", and the file is unchanged.
- `rm -r workspace/scratch-dg26`. `git status --short workspace` shows nothing beyond this Part's commits.

**1a.16 Gates, findings, changelog, merge.**

- Run "Test / gate" below.
- Write `docs/findings/DG-26-dialect-v1.md`: what shipped, the measurements (dry-run output, spec-check total, the edge counts), the gates, the interim look, the maintainer's answers this Part implements (`ws`, the file name, every tree name), problems.
- Extend the newest line of `docs/releases/CHANGELOG.md` (:3, dated 2026-09-27; the header :1 says one line per fortnight, newest first) or, in a new fortnight, add one above it, for example: "DG-26 part 1a: the four examples are migrated to dialect 1, and both templates and the tenant component open; the tenant box shows its id until the diagram-reference part lands."
- Run `docs/demo-script.md` in the browser and record which steps pass. Step 2 opens the template directly (`#d/templates/…`) until DG-23 builds "New from template"; step 4 waits for DG-27; step 7's completion waits for DG-28.
- Merge Part 1a to `main`.

### Part 1b: Catalog references end to end, the reference-first migration (one merge)

Goal: `ref: catalog/<pack>/<entry>` draws exactly what the catalog says, everywhere (first paint, offline preview, the MCP), and updates live; the seven workspace files are reference-first with identical drawings and every comment kept; the catalog snippet and the MCP tools write references.

**1b.1 Resolve catalog references.**

- **Files:** `src/spec/dialect/catalog-refs.ts` (new), `issues.ts`, `types.ts`. Read `server/catalog-fs.mjs` `readAll` as it is on `main` when 1b starts: DG-69 (ordered before DG-26, CURRENT.md:8) adds entries without an icon and a required `kind`, and `CatalogRefEntry` must fit what it returns.
- **Do:**
  - `issues.ts`: add `"ref-missing": "error"`.
  - `types.ts`: `ArchNodeSpec` += `/** The catalog entry name ("aws/glue") once a catalog reference resolved. */ catalogEntry?: string;`
  - `catalog-refs.ts`:

```ts
/**
 * DG-26 — catalog references (CURRENT.md:38): `ref: catalog/<pack>/<entry>` supplies what the
 * node does not write. Pure and React-free: the browser passes the bundled or live catalog
 * (src/catalog/catalog-bundle.ts), the MCP passes readAll's entries (server/catalog-fs.mjs).
 */
import { catalogNameOf, refForm } from "./ids";
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import type { ArchDiagram, ArchNodeType } from "./types";

/** The fields of a CatalogEntry this reads; readAll's entries and src/catalog's CatalogEntry both fit. */
export interface CatalogRefEntry {
  name: string;
  vendor: string;
  label: string;
  /** The icon name; absent or null for a generic entry without one (DG-69). */
  icon?: string | null;
  kind?: ArchNodeType;
  description?: string;
  docs?: string;
  docsUnverified?: boolean;
  part?: { subtitle?: string; badges?: readonly string[] };
}
export type CatalogLookup = ReadonlyMap<string, CatalogRefEntry>;
/** Generic glyphs: icons, never catalog items (catalog-service.ts:21-22; Ruling 7). */
export const GLYPH_VENDOR = "lucide";

/** name → entry, without the glyphs. */
export function catalogLookupOf(entries: Iterable<CatalogRefEntry>): CatalogLookup;

export interface Supplied {
  title: string;
  subtitle?: string;
  /** Undefined for an entry without an icon: the kind's glyph draws (arch-node-data.ts:58-64). */
  icon?: string;
  type?: ArchNodeType;
  badges?: readonly string[];
  description?: string;
  docs?: string;
  docsUnverified?: boolean;
}
/**
 * What an entry supplies (the precedence table in "Design"): title = label; subtitle and badges =
 * the part's; icon = entry.icon ?? undefined; type, description and docs = the entry's, else, for
 * a part, its icon entry's (catalog.get(entry.icon)). DG-25 calls this for description and docs.
 */
export function suppliedBy(entry: CatalogRefEntry, catalog: CatalogLookup): Supplied;

export interface ResolvedCatalogRefs {
  ast: ArchDiagram;
  issues: ArchIssue[];
}
/**
 * For each node with a valid catalog ref: when the catalog has the name, a new node object with
 * `catalogEntry` and each key in `unwritten` that the entry supplies (title, subtitle, icon,
 * type, badges); otherwise `ref-missing` at `<path>.ref` and the node unchanged. An invalid ref
 * was reported as bad-ref (normalize) and is skipped. Never mutates `ast`.
 */
export function resolveCatalogRefs(
  ast: ArchDiagram,
  catalog: CatalogLookup,
  iconNames: ReadonlySet<string>,
): ResolvedCatalogRefs;
```

`ref-missing` messages (the name is `catalogNameOf(ref)`):

- the name is an icon (`iconNames.has(name)`, a glyph): `"${name}" is an icon with no catalog item; write "icon: ${name}" instead of the ref.` No suggestion.
- otherwise: `No catalog item "${name}".` plus, when `nearestName(name, catalog.keys())` finds one, ` Did you mean "catalog/${near}"?` and `suggestion: "catalog/${near}"`.

- `catalog-refs.ts` also exports the hint the agent tools return (1b.10). It is never an issue: a custom node stays valid, and a human author sees nothing.

```ts
/**
 * Custom nodes (no `ref:`) whose `icon:` names a catalog item: the MCP tools hint at the
 * reference (CURRENT.md:38, "the MCP tools must write reference-first nodes"). Glyphs are not
 * catalog items (Ruling 7), so a glyph node gets no hint. `ids` limits it to the nodes a call wrote.
 */
export function refHints(
  ast: ArchDiagram,
  catalog: CatalogLookup,
  ids?: ReadonlySet<string>,
): string[];
// One string per node, in document order:
// `Node "${id}" uses the icon of the catalog item ${name}. If the node is that item, write
//  "ref: catalog/${name}" instead of "icon: ${name}" (title, type, subtitle and badges then come
//  from the catalog). Keep "icon:" when the node only borrows the picture.`
```

- **Check:** `pnpm run typecheck:local` → 0; `grep -n "react" src/spec/dialect/catalog-refs.ts` prints nothing.

**1b.2 Thread the catalog through checking and compiling.**

- **Files:** `src/spec/dialect/index.ts`, `src/spec/check-text.ts`, `src/spec/compile/compile-arch.ts`, `arch-definitions.ts`, `src/state/compile-text.ts`.
- **Do:**
  - `index.ts`:

```ts
// DG-26 — what references resolve against. Without a source, references stay as written.
export interface ReferenceSources {
  /** Catalog references are filled from it (Part 1b). */
  catalog?: CatalogLookup;
  // Part 2 adds: files?: ComponentFiles;
}
```

`checkArchYaml(text, iconNames, sources: ReferenceSources = {})`: after `normalizeArch`, when there is an AST and `sources.catalog`, `const filled = resolveCatalogRefs(ast, sources.catalog, iconNames); ast = filled.ast; found.push(...filled.issues);`, then `validateArch(ast, iconNames)` as today. The result's `ast` is the filled one. Re-export `catalog-refs.ts` from `index.ts`.

- `checkText(text, iconNames, sources: ReferenceSources = {})` passes `sources` on (check-text.ts:46-47).
- `compile-arch.ts`: `CompiledNodeData` += `catalogEntry?: string`; `nodeData` passes `catalogEntry: node.catalogEntry`. `arch-definitions.ts` `NODE_FIELDS` += `catalogEntry: { kind: "string" }`.
- `compile-text.ts`: `compileText(text: string, sources: ReferenceSources = { catalog: currentCatalog() })` → `checkText(text, ICON_NAMES, sources)` (`currentCatalog` from `src/catalog/catalog-bundle.ts`, 1b.3). The five call sites stay unchanged.
- **Check:** `pnpm run typecheck:local` → 0; `#dev/spec-check` still reads "63 of 63".

**1b.3 The bundled catalog.**

- **Files:** `src/catalog/catalog-entry.ts`, `catalog-merge.ts`, `catalog-bundle.ts` (new); `src/catalog/catalog-service.ts`.
- **Do:**
  - `catalog-entry.ts`: `CatalogPart` and `CatalogEntry` move here unchanged from catalog-service.ts:24-52; catalog-service.ts re-exports them (`export type { CatalogEntry, CatalogPart } from "./catalog-entry";`), so every importer keeps working.
  - `catalog-merge.ts` (React-free): `export function mergeCatalog(input: { index: Record<string, { path: string; label: string; pack: string }>; iconNames: ReadonlySet<string>; vendors: Readonly<Record<string, string>>; parts: Readonly<Record<string, string>> }): { entries: CatalogEntry[]; problems: string[] }` — a line-for-line port of `readAll` as it is on `main` when 1b starts (catalog-fs.mjs:121-192 today, plus whatever DG-69 changed there: its generic entries without an icon, and `kind` required) with `metadata` (:100-111), `parseCatalog` (:85-94, `parseDocument`/`isMap` from `yaml`, which the app already uses), `KINDS` (:34) and `SLUG` (:40). Every entry carries the same keys and values as `readAll`'s: an icon entry sets `iconPath` from the index's `path` only when the index has the name (:137); a part has no `iconPath`. `vendors`/`parts` map a vendor to its file text; iterate their keys sorted, as `yamlFiles` does (:66-72). Keep every problem string identical, so the two merges can be compared.
  - `catalog-bundle.ts` (React-free):

```ts
/**
 * DG-26 — the catalog the build ships: the same merge as the dev server's /api/catalog/all, from
 * the files as built. First paint, `vite preview`, static builds and the spec-check page compile
 * catalog references against it; the live catalog replaces it once it loads (catalog-service.ts).
 */
const VENDORS = import.meta.glob<string>("../../catalog/*.yaml", { query: "?raw", import: "default", eager: true });
const PARTS = import.meta.glob<string>("../../catalog/parts/*.yaml", { query: "?raw", import: "default", eager: true });
// key → vendor: the file name without ".yaml" (skip names starting with ".").
export const BUNDLED_CATALOG: { entries: readonly CatalogEntry[]; problems: readonly string[] };
/** The bundled catalog as a lookup (deterministic: the spec-check rows use it). */
export function bundledCatalog(): CatalogLookup;
/** The live catalog once loaded, else the bundled one. compileText's default. */
export function currentCatalog(): CatalogLookup;
/** catalog-service.ts calls this after every successful load; bumps catalogVersion; listeners are told. */
export function setCatalogEntries(entries: readonly CatalogEntry[]): void;
export function onCatalogChange(listener: () => void): () => void;
/** A counter that setCatalogEntries bumps: the inspector keys its form on it (1b.6). */
export function catalogVersion(): number;
```

- `catalog-service.ts`: guard `load()` (:98-115) against overlapping calls, which can resolve out of order today and would now install stale entries and recompile with them: a module-level `let loadSeq = 0; // DG-26`, `const seq = ++loadSeq;` first in `load()`, and after each `await`, `if (seq !== loadSeq) return;`. The success branch (:103-108) also calls `setCatalogEntries(body.entries)`; the fallback (:112) becomes `set({ entries: new Map(BUNDLED_CATALOG.entries.map((e) => [e.name, e])), problems: BUNDLED_CATALOG.problems, loaded: true });` (`live` stays false). Remove `IndexEntry`, `indexEntries` and the `index.json` import (:16, :54-73) if nothing else uses them. The header (:9-10) says the fallback is "the bundled catalog: every icon plus the catalog files as built (`live: false`)".
- **Check:**
  - `pnpm run typecheck:local` → 0.
  - In agent-browser on your dev server, compare the two merges by name, with keys sorted, so key order and entry order do not matter (parts are entries, so this covers them): `eval` `(async () => { const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v; const byName = (es) => JSON.stringify(canon([...es].sort((a, b) => a.name.localeCompare(b.name)))); const b = (await import('/src/catalog/catalog-bundle.ts')).BUNDLED_CATALOG; const l = await (await fetch('/api/catalog/all')).json(); return byName(b.entries) === byName(l.entries) && b.problems.length === 0 && l.problems.length === 0; })()` returns `true`. When it returns `false`, print the first name whose canonical JSON differs and fix `mergeCatalog`, never `readAll`.
  - A Vite error that `../../catalog/*.yaml` is outside what it may glob: stop (see Stop conditions).

**1b.4 Live recompile.**

- **Files:** `src/state/diagram-store.ts`, `src/catalog/catalog-sync.ts` (new), `src/shell/diagram-shell.tsx`.
- **Do:**
  - `diagram-store.ts`, a `// DG-26` section at the end of `diagramActions` (:100):

```ts
  // DG-26 — the catalog or a referenced diagram changed: compile the same text again. Never sets
  // text, loadedText or loadCount, so the tab stays clean and undo is untouched.
  recompile() {
    clearTimeout(pending);
    compileNow();
  },
  // end DG-26
```

- `catalog-sync.ts`:

```ts
/** DG-26 — keeps catalog references live: a catalog change recompiles the open diagram. Never touches the text. */
export function useCatalogSync(): void {
  useEffect(() => {
    const offService = catalogService.subscribe(() => undefined); // starts the first load (:184-190)
    const offChange = onCatalogChange(() => diagramActions.recompile());
    return () => {
      offService();
      offChange();
    };
  }, []);
}
```

- `diagram-shell.tsx:76`: `useCatalogSync(); // DG-26` next to `useLiveReload()`.
- The first live load recompiles once, by design: the seed compile at module load (`diagram-store.ts:59-80`) and any compile before `/api/catalog/all` answers use the bundled catalog, and `setCatalogEntries` then recompiles the open diagram against the live one. When the two are equal the drawing does not change. An extra compile in a trace is this, not a bug.
- **DG-70's live view:** if `src/panes/live-view.tsx` is on `main` and renders outside `DiagramShell` (DG-70 says it compiles with the existing compile path), add `useCatalogSync(); // DG-26` there too, so the live view redraws on a catalog change. If it compiles through its own store rather than `diagramStore`, `diagramActions.recompile()` does not reach it: stop and report.
- **Check:** browser, in 1b.13.

**1b.5 Server: check against the catalog.**

- **Files:** `src/server-surface.ts`, `server/spec-bridge.mjs`, `server/mcp/tools/compose.mjs`, `server/mcp/tools/spec.mjs`.
- **Do:**
  - `server-surface.ts`: `checkDiagram(text: string, catalog?: readonly CatalogRefEntry[])` returns `checkText(text, ICON_NAMES, catalog ? { catalog: catalogLookupOf(catalog) } : {})`; export `catalogLookupOf`, `suppliedBy`, `type CatalogRefEntry` (DG-26).
  - `server-surface.ts` also exports `refHints` (1b.1).
  - `spec-bridge.mjs`: `import { readAll } from "./catalog-fs.mjs";` and

```js
  // DG-26 — the catalog as it is now (read fresh per call), checking against it, and the hints.
  async function catalogEntries() {
    const surface = await load();
    return (await readAll(surface.ICON_NAMES)).entries;
  }
  async function check(text) {
    const surface = await load();
    return surface.checkDiagram(text, await catalogEntries());
  }
  /** Hints for the nodes `ids` names (1b.10); [] when the text has no AST. */
  async function refHints(text, ids) {
    const surface = await load();
    const entries = await catalogEntries();
    const { ast } = surface.checkDiagram(text, entries);
    return ast ? surface.refHints(ast, surface.catalogLookupOf(entries), new Set(ids)) : [];
  }
  // end DG-26
```

`validate` (:30) calls `await check(text)`; the bridge returns `{ load, catalogEntries, check, refHints, validate, assertValid }`.

- `compose.mjs:44` becomes `const checked = await ctx.bridge.check(file.text);` (the 1a.12 message logic reads `checked`); `spec.mjs:37` becomes `const { ast } = await ctx.bridge.check(text);`.
- **Check:** the MCP probes in 1b.13.

**1b.6 The inspector shows what the reference supplies.**

- **Files:** `src/spec/dialect/form-spec.ts`, `src/panes/inspector-pane.tsx`.
- **Do:**
  - `entryFormValues(spec, def, written, inherited: ReadonlySet<string> = new Set())` (:125-138): a field in `inherited` gets no default (`written[name] ?? (inherited.has(name) ? undefined : defaults[name])`), so an enum shows `UNSET` and a text field is empty.
  - `INSPECTOR_LABELS` += `fromReference: "From the reference: "`.
  - `EntryForm` (:103-126), in the `useState` seed (:105-108): the supplied values live on the catalog entry, not on the `DiagramEntry`. Look it up from the node the compiled (filled) AST carries:

```ts
// DG-26 — what the node's catalog reference supplies; nothing while the entry is unknown.
const catalog = currentCatalog();
const found =
  entry.kind === "node" && entry.node.catalogEntry !== undefined
    ? catalog.get(entry.node.catalogEntry)
    : undefined;
const supplied = found ? suppliedBy(found, catalog) : undefined;
const inherited = new Set(
  (entry.kind === "node" ? (entry.node.unwritten ?? []) : []).filter(
    (key) => supplied?.[key] !== undefined,
  ),
);
// end DG-26
```

  `found` is undefined for a custom node, a diagram reference and a catalog name the catalog lacks: then nothing is inherited and the form is today's. Seed with `entryFormValues(spec, def, written, inherited)`; each inherited field's `description` becomes `${INSPECTOR_LABELS.fromReference}${value}` (the schema form renders it as help text, schema-form.tsx:732). Typing a value writes the key (an override); clearing it removes the key and the reference supplies it again. Diagram references are unchanged here.
  - What that gives for the fixtures (the fifth reference-first row pins it, 1b.12): `glue` (`catalog/aws/glue`, no `kind` in `catalog/aws.yaml:3-8`, and no vendor file sets one) inherits title and icon; its Type is not inherited, so it shows "service", the definition's default (`form-spec.ts:125-138`). `people` (`catalog/generic/users`, a part with `kind: actor`) inherits Type: it shows `UNSET` with the help text "From the reference: actor".
  - Re-seed on a catalog change: the form re-mounts only when `compiledText` changes (:155-156), and `recompile()` keeps the text, so a catalog that loads after the node was selected would leave old help text. Read `const version = useSyncExternalStore(onCatalogChange, catalogVersion);` in the pane and make the form's key (:194) `` `${entry.id}:${seed.n}:${version}` ``.
- **Check:** the fifth reference-first row (1b.12); browser, in 1b.13.

**1b.7 Rename a key in place.**

- **Files:** `src/spec/dialect/write-back.ts`.
- **Do:**

```ts
/**
 * DG-26 — rename one key of the map at `path` and set its value in ONE splice from the key's start
 * to the value's end (trimEnd), so the key keeps its line and position and a trailing comment
 * stays. Block and flow maps. `null` when `from` is missing or has no value, or `to` exists.
 */
export function renameEntryKey(
  text: string,
  path: string,
  from: string,
  to: string,
  value: WriteValue,
): string | null;
// Read the map as setEntryKeys does (:279-291), `mapAt` (:143-156); own = info.keys.find(k => k.key === from);
// insert `${to}: ${yamlValue(value, info.flow)}` from own.keyStart to trimEnd(text, ...own.value); applyEdits (:36-46).
```

- **Check:** `node -e` (or a spec-check row if simpler): on `'diagram: "1"\nnodes:\n  - id: a\n    icon: aws/glue # note\n'`, `renameEntryKey(text, "nodes[0]", "icon", "ref", "catalog/aws/glue")` returns the same text with line 4 `    ref: catalog/aws/glue # note`; on `- { id: a, icon: aws/glue }` it gives `- { id: a, ref: catalog/aws/glue }`; with `to` = `id` it returns null.

**1b.8 The reference-first rewrite.**

- **Files:** `src/spec/dialect/upgrade.ts`, `src/server-surface.ts`, `scripts/upgrade-workspace.mjs`.
- **Do:**

```ts
// DG-26 — reference-first (CURRENT.md:38). Script-only (Ruling 1); a text edit like upgradeText.
export interface RefFirstResult {
  text: string;
  /** Nodes that gained a `ref: catalog/…`. */
  refs: number;
  /** "<node path>.<key>" of each key removed because it equals what the reference supplies. */
  dropped: string[];
  reason?: UpgradeReason;
}
/** node id → catalog name, or "custom" to leave the node as it is. */
export type RefChoices = Readonly<Record<string, string>>;
export function refFirstText(text: string, catalog: CatalogLookup, choices: RefChoices = {}): RefFirstResult;
```

Rules, per node in document order, re-parsing after each node:

1. Skip a node that already has `ref`, and every zone.
2. `name = choices[id] ?? <the written icon>` (the raw value, `valueAt`); skip when undefined, `"custom"`, or not in `catalog` (glyphs are not, Ruling 7).
3. `entry = catalog.get(name)`. If the written icon equals `entry.icon` or `entry.name` (after DG-69 an `icon:` may name a catalog entry, `org/data-integration-cloud`): `renameEntryKey(text, path, "icon", "ref", "catalog/<name>")`. Otherwise add `ref` after `id` with `setEntryKeys(text, path, { ref: … }, { after: "id" })` and keep the icon (an override).
4. With `s = suppliedBy(entry, catalog)`: remove each of `title`, `subtitle`, `type`, `badges`, `description`, `docs` whose written raw value deep-equals `s[key]`, unless the key's line has a `#` after its value or the line above is a comment line (`/^\s*#/`). Remove with `setEntryKeys(text, path, { [key]: undefined })`.
5. A null edit at any point: return the text unchanged so far with `reason: "no-exact-edit"`.

- `server-surface.ts`: export `refFirstText`. The script `runnerImport`s `src/server-surface.ts` instead of `upgrade.ts` (both React-free) and imports `readAll` from `../server/catalog-fs.mjs`. New flags: `--ref-first` (run `refFirstText` instead of `upgradeText`) and `--choices <file.json>` (`{ "<rel>": { "<node id>": "<catalog name>" | "custom" } }`). The catalog is `catalogLookupOf((await readAll(ICON_NAMES)).entries)`. Per file: `<rel>: <n> references, <m> keys dropped` (`1 key`, `1 reference` in the singular), or `<rel>: unchanged`; last line `<N> references and <M> dropped keys in <k> of <total> files` plus ` (dry run)` on a dry run. Exit 1 on any `reason`.
- **Check:** in 1b.9.

**1b.9 Migrate the seven files reference-first (their own commit).**

- **Files:** `workspace/components/analytics-cloud-tenant.yaml`, `workspace/examples/*.yaml`, `workspace/templates/*.yaml`.
- **Do, first, in the code commit (lines replaced in place; the count stays):**
  - Landscape :39-40 (comment lines): `            # For Oracle use ref: catalog/oracle/db. For PostgreSQL use` / `            # ref: catalog/azure/database-postgresql-server, or icon: lucide/database (a glyph).`
  - Landscape :83 (a comment line): `  # this zone, and on the node \`ref: catalog/databricks/databricks\` and \`title: Databricks SQL\`.`
  - Lakehouse :39 is `nat`'s icon line (`icon: aws/virtual-private-cloud`), not a comment line: append ` # a stand-in: a NAT gateway, not the VPC, so no ref (maintainer, 2026-09-27)` to it. The maintainer answered this (CURRENT.md:38).
  - Onprem :107 is `licensing`'s icon line (`icon: org/org`): append ` # a stand-in: the license backend, not the organization platform, so no ref (maintainer, 2026-09-27)`.
  - Pipeline :83 already carries a comment that says the same for `replicate`; leave it.
  - These icon lines stay custom, so the migration never removes them; a key the migration does remove (`setEntryKeys` with `undefined`, write-back.ts:182-199) goes with its whole line, trailing comment included, which is why rule 4 of 1b.8 skips any key whose line has a comment.
- **Do, then:** write the choices file to your scratchpad (never in the repo) and paste it into the findings:

```json
{
  "examples/lakehouse-aws.yaml": { "nat": "custom", "dbx-jobs": "databricks/jobs", "snow-db": "snowflake/database" },
  "examples/analytics-cloud-data-gateway.yaml": { "users": "generic/users" },
  "examples/analytics-server-enterprise-onprem.yaml": { "users": "generic/users", "licensing": "custom" },
  "templates/analytics-cloud-customer-landscape.yaml": { "users": "generic/users", "answers-users": "generic/users" },
  "templates/data-integration-cloud-pipeline.yaml": { "replicate": "custom" }
}
```

- **Check:**
  - `node scripts/upgrade-workspace.mjs --ref-first --choices <choices.json> --dry-run workspace` prints (predicted by the drafter's model of the rules above, see "Verified facts"; a difference is a stop, not a number to tune toward):

```
components/analytics-cloud-tenant.yaml: 4 references, 3 keys dropped
examples/clickhouse-cloud-stack.yaml: 5 references, 1 key dropped
examples/lakehouse-aws.yaml: 12 references, 3 keys dropped
examples/analytics-cloud-data-gateway.yaml: 7 references, 4 keys dropped
examples/analytics-server-enterprise-onprem.yaml: 6 references, 2 keys dropped
templates/analytics-cloud-customer-landscape.yaml: 8 references, 5 keys dropped
templates/data-integration-cloud-pipeline.yaml: 13 references, 4 keys dropped
55 references and 22 dropped keys in 7 of 7 files (dry run)
```

  - The dropped keys the model predicts: tenant `qca`, `answers`, `automate` titles; clickhouse `clickpipes` title; lakehouse `glue` title, `snow-db` type, `salesforce` title; gateway `erp`, `mssql`, `qca` titles and `users` type; onprem `s4` title and `users` type; landscape `sap`, `warehouse`, `salesforce` titles, `users` and `answers-users` types; pipeline `sap`, `snowflake`, `databricks` titles and `catalog` docs. Nodes that stay custom (25) include clickhouse `grafana` (`lucide/activity`, the ruling's example), the three stand-ins lakehouse `nat`, pipeline `replicate` and onprem `licensing`, pipeline `kafka`, tenant `catalog`. Pipeline `nia` and `lakehouse` reference `aws/ec2` and `aws/ec2-auto-scaling` and keep their titles and subtitles (Ruling 8).
  - Run it without `--dry-run`. `git diff --stat -- workspace` shows "7 files changed, 55 insertions(+), 77 deletions(-)"; `cat workspace/{components,examples,templates}/*.yaml | wc -l` prints 964. Work in your own worktree from `main`, so no unrelated hunk is in these diffs.
  - Comments survive: every removed line (`git diff -U0 -- workspace | grep '^-[^-]'`) that contains `#` has an added line ending in the same `# …` text.
  - Drawings do not change: a scratchpad `drawn-same.mjs` `runnerImport`s `src/server-surface.ts` and `readAll`, and for each of the 7 files compiles `git show HEAD:workspace/<rel>` and the working-tree file with `checkDiagram(text, entries)`. It compares every node's `id`, `type`, `parent`, `position` and `data` (without `catalogEntry`, and without the `description`/`docs` keys the dry run listed as dropped; DG-25 shows those from the catalog) and every edge, and prints `<rel>: same` for all 7.
  - A second dry run with the same choices prints `0 references and 0 dropped keys in 0 of 7 files (dry run)`; `node scripts/upgrade-workspace.mjs --dry-run workspace` still prints "0 of 7 files would change".
  - Commit only the seven files: `chore(diagram): the workspace files reference the catalog (DG-26)`.
  - If the maintainer answers the gateway question with "reference the parts" after this step ran: add `"gateway": "org/data-gateway-movement"` to the gateway example's choices and `"gateway": "org/data-gateway-direct"` to the landscape's, re-run the dry run (predicted: 24 dropped keys, 962 lines, both titles dropped), let `drawn-same.mjs` accept exactly the two new `customer-hosted` badges, and commit that as its own change. Before this step, just use the answer.

**1b.10 The snippet, the MCP tools and the prompt write references.**

- **Files:** `src/catalog/entry-snippet.ts`, `server/mcp/tools/catalog.mjs`, `compose.mjs`, `index.mjs`, `mcp/prompts/author-diagram.md`, `mcp/skills/atlas/SKILL.md`. DG-69 and DG-70 edit `catalog.mjs`, `compose.mjs` and `SKILL.md` first: find each line below by its quoted text, and keep their changes (DG-70's `view` in the tool results, DG-69's catalog wording).
- **Do:**
  - `entry-snippet.ts`: header (:2) "a node for one catalog entry: `id` + `ref:` (reference-first, CURRENT.md:38)"; `SnippetEntry` += `name: string; vendor: string;` (both are on `CatalogEntry` and on readAll's entries, so `entry-view.tsx:152` and `catalog.mjs:73` pass the entry as today);

```ts
export function entrySnippet(e: SnippetEntry): string {
  // An id starts with a letter; an icon stem like "3scale" gets a prefix.
  const id = /^[a-z]/.test(e.slug) ? e.slug : `n-${e.slug}`;
  // The catalog supplies title, icon, type, subtitle and badges (DG-26).
  if (e.vendor !== GLYPH_VENDOR) return nodeItem({ id, ref: `${CATALOG_REF_ROOT}/${e.name}` });
  // A generic glyph is an icon, not a catalog item: a custom node (Ruling 7).
  return nodeItem({ id, icon: e.icon, title: e.label });
}
```

- `catalog.mjs:33`: "Use a result's `name` as a node's `ref: catalog/<name>` (title, icon, type, subtitle and badges come with it); a `lucide/*` result is a glyph: use it as `icon:` on a custom node." `:53-54`: "…its metadata and a ready-to-paste reference node (`yaml`: `id` + `ref:`; a glyph gives an `icon:` node)."
- `compose.mjs` `NODE_FIELDS` (:13-25) += `ref: { type: "string", description: "What the node is: catalog/<pack>/<entry> (from catalog_search, e.g. catalog/aws/rds) or ws/<folder>/<file name> for another diagram. Title, icon, type, subtitle and badges come from it; write them only to differ." }`, `expand: { type: "boolean", description: "Only on a node whose ref is a diagram: true draws it inline." }`, `docs: { type: "string" }`, `status: { type: "string", enum: ["ok", "degraded", "down", "planned"] }`; `icon`'s description (:17) becomes "vendor/name: only for a node with no catalog item (e.g. lucide/activity) or to override the reference's icon."
- `compose.mjs`, hints (the ruling: "the MCP tools must write reference-first nodes"): `editFile(path, ctx, edit, hintIds)` (:41-53) gains a fourth parameter. After the write (:51), `const hints = hintIds && hintIds.length > 0 ? await ctx.bridge.refHints(next, hintIds) : [];` and the return (:52) becomes `{ ...written, warnings, ...(hints.length > 0 && { hints }) }`, keeping any key DG-70 added (`view`). `compose_add_nodes` passes `nodes.map((n) => n.id)`; `compose_set` passes `[target]` when the target is a zone or node id and `patch.icon` is a string, else nothing. Both descriptions (:78-83, :105-107) add `hints?` to the "Returns { … }" list: "hints: nodes whose icon names a catalog item; write ref: catalog/<name> if the node is that item." `required` stays `["id"]`: a custom node is valid. No issue code is added, so a human author sees no hint.
- `index.mjs:12`: the comment no longer promises `compose_use_component` ("DG-26: `compose_add_nodes` writes `ref:` nodes; no separate tool").
- `author-diagram.md` loop step 2 (:25-27): "Find what each node is: `catalog_search`, then write `ref: catalog/<name>`; add `title:`/`subtitle:` only where this diagram needs other words. A node with no catalog item is custom: `icon: lucide/<glyph>` plus `title:`. A `ref-missing` error suggests the nearest name." The cheat-sheet's nodes become references (`- id: glue` / `ref: catalog/aws/glue`), plus one custom node on a glyph.
- `SKILL.md` conventions: "Nodes are reference-first: `ref: catalog/<pack>/<entry>`; write title, icon or type only to differ; `icon: lucide/*` only on custom nodes."
- **Check:** `grep -rn "as a node's icon" server mcp` prints nothing; the probes in 1b.13, including the hints probe.

**1b.11 docs/dialect-v1.md.**

- **Files:** `docs/dialect-v1.md` (new). `docs/dialect-v0.md` stays frozen: it documents dialect 0 and its messages as they were.
- **Do:** v1 = v0 plus these keys (a table: root `component` / `story` / `visual`; zone and node `docs` / `status`; node `ref` / `expand`); references (the grammar, the two forms, "written keys override", the precedence table, glyphs are not catalog items, what cannot be referenced in R1, that any name the workspace tree accepts works and a value is quoted only when YAML needs it); the known gaps: a bare catalog reference is titled by the icon's label ("Rds") until the catalog fill loop names the entry, and a `type` written on a diagram reference is not drawn until DG-27; the version rule (reads "0" and "1", writes "1") and both script modes; every new issue code with its fixture and exact message; the schema command; the cut keys (`phase`, `metrics`, `volume`, `phases:`) and who owns them (DG-33, out of R1). Part 2 adds the diagram-reference section.
- **Check:** `pnpm exec prettier --check docs/dialect-v1.md` passes.

**1b.12 Fixtures and the spec-check page.**

- **Files:** `src/spec/dialect/__fixtures__/`, `src/dev/spec-check-view.tsx`.
- **Do:**
  - `valid-ref-catalog.yaml`: nodes `glue` (`ref: catalog/aws/glue`), `people` (`ref: catalog/generic/users`), `ch` (`ref: catalog/clickhouse/cloud`) and `ch2` (`ref: catalog/clickhouse/cloud`, `title: Analytics DB`, `badges: []`). Expect none.
  - `issue-ref-missing.yaml`: nodes with `ref: catalog/aws/rdss` and `ref: catalog/lucide/users`. Expect `ref-missing` twice.
  - Every dialect fixture row and workspace row compiles with `{ catalog: bundledCatalog() }` passed explicitly, so the page never depends on what the live catalog says.
  - A "Reference-first" table, 5 rows over those fixtures: (1) `glue` has title "AWS Glue", icon `aws/glue`, `catalogEntry` "aws/glue" and no `description` in its data; (2) `people` has type `NODE_TYPE_KEY.actor`, icon `lucide/users`, title "Users"; (3) `ch` has subtitle "Cloud" and badges `["managed"]`, and `ch2` has no badges and title "Analytics DB"; (4) the `rdss` issue has `suggestion` "catalog/aws/rds" and the `lucide/users` one none; (5) the inspector's values, through `entryFormValues(entryFormSpec(NODE_DEF, { omit: ["parent", "position"], readOnly: ["id"] }), NODE_DEF, written, inherited)` (the node form's options, inspector-pane.tsx:59-64; its `...COMMON` labels and `multiline` do not change the values) with `written` = the keys the fixture writes and `inherited` built as in 1b.6: for `glue`, `title` is absent and `type` is "service"; for `people`, `inherited` contains `type` and `type` is `UNSET` (form-spec.ts:13, the value an enum gets when nothing applies, :135).
  - A "Catalog bundle" row: `BUNDLED_CATALOG.problems` is empty and it has one entry per icon name plus the parts (722 as measured before DG-69; after DG-69, the count 0.2 measured).
  - The workspace rows also assert how many nodes carry `data.catalogEntry`: tenant 4, clickhouse 5, lakehouse 12, gateway 7, onprem 6, landscape 8, pipeline 13 (55).
- **Check:** `#dev/spec-check` reads "72 of 72 checks pass" (46 fixture rows + 2 pairs + 7 workspace rows + 11 upgrade rows + 5 reference-first rows + 1 bundle row). Save `p1b-01-spec-check.png`.

**1b.13 Browser proof.**

- `#d/examples/lakehouse-aws.yaml` looks the same as `p1a-03`: `p1b-02-lakehouse-references.png`.
- A live catalog edit reaches the drawing and not the file:
  - Note `stat -f %m workspace/examples/lakehouse-aws.yaml`. The `glue` node shows "AWS Glue" (supplied; the migration dropped its equal title).
  - In agent-browser, set a `MutationObserver` on the `glue` node that stores `Date.now()` when its text contains "AWS Glue X". Then a `node -e` one-liner prints `Date.now()` and replaces the line `name: AWS Glue` under `glue:` in `catalog/aws.yaml` (:3-8) with `name: AWS Glue X` (`text.replace(/^(\s*name: AWS Glue)$/m, "$1 X")`).
  - Within 10 s the node shows "AWS Glue X"; report the delay. The diagram's mtime is unchanged; the tab shows no unsaved state; Undo changes nothing. Save `p1b-03-catalog-edit-before.png` and `p1b-04-catalog-edit-after.png`.
  - Restore with the reverse one-liner; `git diff --exit-code -- catalog/aws.yaml` exits 0.
- In edit mode, select `glue` in the editor: Title is empty with the help text "From the reference: AWS Glue"; Type shows "service" (the catalog gives glue no kind, so the default shows, 1b.6). Then add a node `people` with `ref: catalog/generic/users` in the editor and select it: Type shows no value, with the help text "From the reference: actor": `p1b-05-inspector-supplied.png`.
- The form follows a catalog change: reload the page, select `glue` at once (before `/api/catalog/all` answers; throttle the network in agent-browser if it is too fast), and after the live catalog loads the help text still reads "From the reference: AWS Glue" without reselecting. With the live edit above ("AWS Glue X") and `glue` selected, the help text changes to "From the reference: AWS Glue X" within 10 s.
- The catalog entry page for `aws/rds` (from the catalog pages) shows the snippet `- id: rds` / `ref: catalog/aws/rds`: `p1b-06-snippet-ref.png`.
- A scratch copy of the lakehouse with `ref: catalog/aws/rdss` on one node lists `ref-missing` "No catalog item "aws/rdss". Did you mean "catalog/aws/rds"?": `p1b-07-ref-missing.png`. Remove it.
- The bundle-equals-live `eval` from 1b.3 returns `true`.
- MCP, with the probe:
  - `tool("catalog_get", { name: "aws/rds" })` returns `yaml` `- id: rds\n  ref: catalog/aws/rds\n`; `tool("catalog_get", { name: "lucide/users" })` returns an `icon: lucide/users` node.
  - On a scratch copy of the lakehouse: `tool("compose_add_nodes", { path, nodes: [{ id: "rds2", ref: "catalog/aws/rds" }] })` succeeds; `tool("spec_compile", { text })` shows node `rds2` with `icon: "aws/rds"`, `title: "Rds"` and `catalogEntry: "aws/rds"`.
  - `tool("spec_validate", { text })` with `ref: catalog/aws/rdss` returns `ok: false` and `ref-missing` with `suggestion: "catalog/aws/rds"`; with `ref: catalog/lucide/users`, the message says `write "icon: lucide/users"`.
  - Hints: on the scratch copy, `tool("compose_add_nodes", { path, nodes: [{ id: "db2", icon: "aws/rds", title: "Orders DB" }, { id: "g2", icon: "lucide/activity", title: "Grafana" }] })` succeeds, and its result's `hints` has exactly one string, which names `db2` and `ref: catalog/aws/rds`. `tool("compose_set", { path, target: "db2", patch: { title: "Orders" } })` returns no `hints` key (the patch sets no icon).
  - `tool("diagram_create", …)` with the `rdss` text returns "Nothing was written", and the file does not exist.
  - Remove the scratch files; `git status --porcelain workspace/ catalog/` prints nothing.

**1b.14 Gates, findings, changelog, merge.** "Test / gate", update the findings (the choices file, the dry-run output, the drawn-same output, the delay), extend the changelog line ("DG-26 part 1b: nodes name their catalog item with `ref:`; the seven workspace files moved over with identical drawings, and a catalog edit updates every diagram that uses the item. Most catalog items still carry only the icon's label (a bare `ref: catalog/aws/rds` is titled "Rds") until the catalog fill loop names them"), run the demo script, merge Part 1b.

### Part 2: Resolver, propagation, MCP (one merge)

**2.1 The resolver.**

- **Files:** `src/spec/compose/resolver.ts` (new).
- **Do:**

```ts
/**
 * DG-26 — diagram references (`ref: ws/…`, plan §4.2, V1; CURRENT.md:38). Pure and
 * synchronous over a file map, so checkText/compileText stay synchronous; the one async helper
 * gets its I/O as `loadFile` (browser: workspace/component-loader.ts; MCP: server/spec-bridge.mjs). React-free.
 */
import { normalizeArch } from "../dialect/normalize";
import { parseArchYaml } from "../dialect/parse";
import { diagramRefsOf, refFileOf } from "../dialect/ids";
import type { ArchDiagram } from "../dialect/types";

export const MAX_COMPONENT_DEPTH = 8;
/** A loaded file; null = it does not exist; { error } = it could not be read (not retried in a loop). */
export type ComponentFile = { text: string; mtime: number } | null | { error: string };
/** "components/x.yaml" (any folder) → its file. An absent key = not loaded yet. */
export type ComponentFiles = ReadonlyMap<string, ComponentFile>;
/** Never throws: a failure is returned as { error }. */
export type LoadFile = (path: string) => Promise<ComponentFile>;
export type ComponentEntry =
  | { status: "ok"; path: string; mtime: number; ast: ArchDiagram; title: string; icon?: string; description?: string; count: number }
  | { status: "missing"; path: string }
  | { status: "invalid"; path: string; reason: string } // YAML error, not a diagram, newer dialect, or { error }
  | { status: "cycle"; path: string; chain: readonly string[] }
  | { status: "too-deep"; path: string; chain: readonly string[] };
export type ComponentTable = ReadonlyMap<string, ComponentEntry>;

/** Files reachable from `ast` within MAX_COMPONENT_DEPTH that `files` does not hold yet. */
export function neededFiles(ast: ArchDiagram, files: ComponentFiles): string[];
/** Loads everything reachable, level by level, reusing `files`; at most MAX_COMPONENT_DEPTH + 1 rounds. */
export async function loadComponentFiles(
  ast: ArchDiagram,
  loadFile: LoadFile,
  files?: ComponentFiles,
): Promise<Map<string, ComponentFile>>;
/** Pure. Every path reachable from `ast`, resolved; an absent path (not loaded) has no entry. */
export function buildComponentTable(ast: ArchDiagram, files: ComponentFiles): ComponentTable;
```

- `diagramRefsOf`/`refFileOf` come from `ids.ts` (Part 1a).
- `buildComponentTable` resolves depth first with a path stack, in this order per path: already on the stack → `cycle` (a file referencing itself included); stack length ≥ `MAX_COMPONENT_DEPTH` → `too-deep`; absent from `files` → no entry (pending); `null` → `missing`; `{ error }` → `invalid`; parse + normalize without an AST → `invalid` (reason: the first error's message); otherwise resolve its own diagram references, and if any of them is `cycle` or `too-deep`, this path takes that status and chain too (they propagate); `missing` and `invalid` below stay local. Memoize by path; a path reached twice keeps its first result.
- For `ok`: `title` = `ast.title`, else the file's basename without `.yaml`; `icon` = `ast.component?.icon`; `description` = `ast.component?.description ?? ast.description`; `count` = `ast.nodes.length`. Cache the parsed AST by path + mtime (plan :133 "caches by path + mtime").
- **Check:** `pnpm run typecheck:local` → 0; `grep -rn "react" src/spec/compose` prints nothing.

**2.2 Thread the files through checking and compiling.**

- **Files:** `src/spec/dialect/index.ts`, `validate.ts`, `issues.ts`, `src/spec/check-text.ts`, `src/spec/compile/compile-arch.ts`, `src/state/component-files.ts` (new), `src/state/compile-text.ts`.
- **Do:**
  - `issues.ts`: `"ref-invalid"`, `"ref-cycle"`, `"ref-depth"`, all `"error"` (`ref-missing` exists since 1b).
  - `ReferenceSources` += `files?: ComponentFiles`. `checkArchYaml(text, iconNames, sources)`: with an AST and `sources.files`, `components = buildComponentTable(ast, sources.files)`, then `validateArch(ast, iconNames, components)`. `ArchCheckResult` gains `components?: ComponentTable`.
  - `validateArch(ast, iconNames, components?)`: per node with a valid diagram ref, look up `refFileOf(ref)`. No entry = pending = no issue. The issue sits at `<node path>.ref`:
    - missing (`ref-missing`): `ws/components/x does not exist (components/x.yaml).`
    - invalid: `ws/components/x cannot be read as a diagram: <reason>.`
    - cycle: `ws/components/a references itself: a.yaml → b.yaml → a.yaml.`
    - too-deep: `References to diagrams nest more than 8 deep: <chain>.`
  - Dotted ends whose head is a diagram reference with an `ok` entry: the part after the dot must be a zone or node id of that diagram. A further dot must pass through a diagram reference there, recursively through the table (an inner reference that is not `ok` adds no issue here; its own file reports it). Otherwise `unknown-endpoint`: `ws/components/x has no id "nope".`
  - `checkText(text, iconNames, sources)` calls `compileArch(ast, checked.components)`.
  - `state/component-files.ts` (new, React-free module state; `compileText` reads it synchronously):

```ts
/** DG-26 — the referenced diagram files the open tab has loaded, by workspace path ("components/x.yaml"). */
import type { ComponentFile, ComponentFiles } from "../spec/compose/resolver";
let files = new Map<string, ComponentFile>();
export const currentComponentFiles = (): ComponentFiles => files;
export function putComponentFiles(next: ComponentFiles): void {
  files = new Map([...files, ...next]);
}
export function dropComponentFile(path: string): void {
  if (!files.has(path)) return;
  files = new Map(files);
  files.delete(path);
}
export function clearComponentFiles(): void {
  files = new Map();
}
```

- `compileText(text, sources: ReferenceSources = { catalog: currentCatalog(), files: currentComponentFiles() })`; the five call sites stay unchanged.
- `compileArch(ast, components?)`, for a collapsed diagram reference with a valid path (`COMPOSITE_LABELS` gains `missing: "Missing: "`, `invalid: "Cannot read: "`, `cycle: "References itself: "`, `tooDeep: "Nested too deep: "`):
  - `ok`: `title` = `node.unwritten?.includes("title") ? entry.title : node.title`; `icon` = `node.unwritten?.includes("icon") ? entry.icon : node.icon`; `description` = `node.description ?? entry.description`; add `count`; no `pending`.
  - `missing`/`invalid`/`cycle`/`too-deep`: `title: node.title`, `subtitle: <label><node.ref>`, `tone: "destructive"`, `broken: true`.
  - no entry (or `components` undefined): `pending: true`, as in Part 1a.
- **Check:** `pnpm run typecheck:local` → 0; `#dev/spec-check` still reads "72 of 72".

**2.3 Resolver fixtures and rows.**

- **Files:** `src/spec/compose/__fixtures__/*.yaml` (the diagrams), `src/spec/compose/__fixtures__/components/**` (the file map), `spec-check-view.tsx` ("Diagram references" table).
- **Do:**
  - The map: an eager `?raw` glob over `__fixtures__/components/**/*.yaml` and `**/*.yaml.txt`, keyed `components/<rel>` with a trailing `.txt` removed, each value `{ text, mtime: 1 }`.
  - `components/leaf.yaml`: nodes `x`, `y`, flow `x -> y`. `components/cycle-a.yaml` references `ws/components/cycle-b`, which references `ws/components/cycle-a`. `components/deep-1.yaml` … `deep-9.yaml`, each referencing the next. `components/broken.yaml.txt`: a YAML syntax error, as `.yaml.txt` because root `prettier --check .` (package.json:20, ci.yml:49) cannot parse it (the repo's convention, spec-check-view.tsx:21).
  - Six rows, each with `# expect:` lines, run through `checkArchYaml(text, ICON_NAMES, { catalog: bundledCatalog(), files: FIXTURE_COMPONENTS })` and `compileText(text, { catalog: bundledCatalog(), files: FIXTURE_COMPONENTS })`, no I/O:
    - `compose-ok.yaml`: node `t` with `ref: ws/components/leaf` plus `a -> t.x`. Expect none; the row also asserts `t`'s data has `count: 2`, no `pending`, no `broken`.
    - `compose-missing.yaml`: `ref: ws/components/nope`. Expect `ref-missing`.
    - `compose-cycle.yaml`: `ref: ws/components/cycle-a`. Expect `ref-cycle`.
    - `compose-depth.yaml`: `ref: ws/components/deep-1`. Expect `ref-depth`.
    - `compose-inner-unknown.yaml`: `a -> t.nope` on a leaf reference. Expect `unknown-endpoint`.
    - `compose-invalid.yaml`: `ref: ws/components/broken`. Expect `ref-invalid`.
  - The dialect fixture rows pass `{ catalog: bundledCatalog(), files: new Map() }`, so the page never depends on what the open tab has loaded.
  - The workspace rows now compile with a map built from the `components/*.yaml` part of `WORKSPACE` (keys without `../../workspace/`), and also assert every `arch/composite` node has no `pending` and no `broken`, and template 1's `tenant` has `count: 5` and title "Analytics Cloud tenant".
- **Check:** `#dev/spec-check` reads "78 of 78 checks pass" (72 + 6 diagram-reference rows). Save `p2-01-spec-check.png`.

**2.4 Browser loading and live propagation.**

- **Files:** `src/workspace/component-loader.ts` (new), `src/workspace/component-sync.ts` (new), `src/workspace/live-reload.ts`, `src/workspace/workspace-store.ts`, `src/shell/diagram-shell.tsx`.
- **Do:**
  - `component-loader.ts` (imports only `./client`, `../spec/**` and `../state/component-files`, so `workspace-store.ts` can import it without a cycle):

```ts
/** DG-26 — reads referenced diagram files for the resolver. Never throws. */
export const loadComponentFile: LoadFile = async (path) => {
  try {
    const file = await readFile(path);
    // No X-Workspace-Mtime header (Number(null) = 0): not the workspace API, e.g. the static
    // preview's SPA fallback answering with index.html (CURRENT.md:47). Missing, never diagram text.
    return file.mtime > 0 ? file : null;
  } catch (error) {
    if (error instanceof WorkspaceApiError && error.status === 404) return null;
    return { error: error instanceof Error ? error.message : String(error) };
  }
};
/** What `text` needs before its first draw. Retries paths that failed before. Never throws. */
export async function preloadComponents(text: string): Promise<void>;
// parse + normalize `text`; no AST → return. Reuse currentComponentFiles() minus its { error }
// entries; putComponentFiles(await loadComponentFiles(ast, loadComponentFile, reused)).
```

- `workspace-store.ts` `open()` (:258-277). Declare `let openSeq = 0; // DG-26` at module level. Then:

```ts
  async open(path: string): Promise<void> {
    const seq = ++openSeq; // DG-26: only the latest open() may load
    // … saveNow, UnsavedEditsError, as today (:259-265) …
    const { text, mtime } = await readFile(path); // :266
    // DG-26 — referenced diagrams first, so the first draw is resolved; then set and load together.
    if (seq !== openSeq) return;
    await preloadComponents(text);
    if (seq !== openSeq) return;
    // end DG-26
    workspaceStore.set({ … }); // :268-274, unchanged
    diagramActions.load(text, path); // :275
    remember(path);
  },
```

Nothing runs between `workspaceStore.set` and `diagramActions.load`, so a live-reload event never sees the new path with the old text.

- **DG-70's live view:** if `src/panes/live-view.tsx` is on `main` and opens a diagram without `workspaceStore.open()` (DG-70 adds `watchPath(path, onChange)` to `live-reload.ts`), call `await preloadComponents(text)` before its first compile and mount `useComponentSync()` beside `useCatalogSync()` there, in `// DG-26` sections. Keep DG-70's `watchPath` as it is: `onWorkspaceEvent` and `watchPath` both listen to the same stream, and DG-26 adds a listener, not a second stream.
- `live-reload.ts`, in a `// DG-26` section after `onWorkspaceEvent` (:34-40; after DG-70 merged, find it by its text):

```ts
const reopenListeners = new Set<() => void>();
/** The stream reconnected (the dev server restarted): events may have been missed. */
export function onWorkspaceReopen(listener: () => void): () => void {
  reopenListeners.add(listener);
  return () => {
    reopenListeners.delete(listener);
  };
}
```

Inside `if (opened) { … }` (:140), add `reopenListeners.forEach((listener) => listener()); // DG-26`.

- `diagramActions.recompile()` exists since 1b.4.
- `component-sync.ts`:

```ts
/** DG-26 — keeps the open diagram's referenced diagrams loaded and live. Never touches the text. */
export function useComponentSync(): void {
  useEffect(() => {
    let running = false;
    let again = false;
    const refresh = async (): Promise<void> => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          const { ast } = diagramStore.get().compiled;
          if (!ast) break;
          putComponentFiles(await loadComponentFiles(ast, loadComponentFile, currentComponentFiles()));
          diagramActions.recompile();
        } while (again);
      } finally {
        running = false;
      }
    };
    const run = () => void refresh().catch(() => undefined);
    const offEvent = onWorkspaceEvent((event) => {
      if (!currentComponentFiles().has(event.path)) return; // not a file this tab references
      dropComponentFile(event.path);
      run();
    });
    const offReopen = onWorkspaceReopen(() => {
      clearComponentFiles();
      run();
    });
    const offStore = diagramStore.subscribe(() => {
      const { ast } = diagramStore.get().compiled;
      if (ast && neededFiles(ast, currentComponentFiles()).length > 0) run();
    });
    return () => {
      offEvent();
      offReopen();
      offStore();
    };
  }, []);
}
```

A `null` or `{ error }` entry is present in the map, so `neededFiles` does not ask for it again and the subscription cannot loop; a workspace event for that path (the file appears or changes) retries it.

- `diagram-shell.tsx:76`: `useComponentSync(); // DG-26` next to `useCatalogSync()`.
- **Check (browser):**
  - Template 1's `tenant` shows the title "Analytics Cloud tenant" and the `org/cloud` icon: `p2-02-composite-resolved.png`.
  - Record `stat -f %m workspace/templates/analytics-cloud-customer-landscape.yaml`.
  - In agent-browser, set a `MutationObserver` on the tenant node that stores `Date.now()` when its text contains "Analytics Cloud tenant X". Then run a `node -e` one-liner that prints `Date.now()` and replaces `title: Analytics Cloud tenant` with `title: Analytics Cloud tenant X` in `workspace/components/analytics-cloud-tenant.yaml`.
  - Poll up to 10 s: the node shows "…X". Report the delay (the plan wants it within about 1 s; the watcher and SSE latency is not verified). The template's mtime is unchanged; the tab shows no unsaved state; Undo changes nothing. Save `p2-03-propagation-before.png` and `p2-04-propagation-after.png`.
  - Restore with the reverse one-liner. `git diff --exit-code -- workspace/components/analytics-cloud-tenant.yaml` exits 0, and `git status --porcelain workspace/` prints nothing.
  - Race: in one agent-browser `eval`, set `location.hash` to `#d/templates/analytics-cloud-customer-landscape.yaml` and at once to `#d/examples/lakehouse-aws.yaml`. After 3 s the lakehouse diagram is shown and the breadcrumb names it: `p2-05-open-race.png`.

**2.5 Broken references in the browser.**

- **Files:** none committed (scratch files).
- **Do:** copies of template 1 under `workspace/scratch-dg26/`: one with `ref: ws/components/nope`; one with `ref: ws/components/scratch-dg26/a`, where `workspace/components/scratch-dg26/a.yaml` references `ws/components/scratch-dg26/b` and `b` references `ws/components/scratch-dg26/a`; one with an extra flow `tenant.nope -> warehouse`; one with `ref: ws/scratch-dg26/Demo Banking/leaf` pointing at `workspace/scratch-dg26/Demo Banking/leaf.yaml`, a diagram outside `components/` in a folder whose name has a space (Rulings 9 and 10). Create that file with the tree's "New folder" and "New diagram here" or with `mkdir -p "workspace/scratch-dg26/Demo Banking"` and a copy of `components/analytics-cloud-tenant.yaml`.
- **Check:**
  - The first shows a destructive placeholder whose subtitle reads "Missing: ws/components/nope", and Problems lists `ref-missing`: `p2-06-missing-placeholder.png`. The same view in greyscale (agent-browser `eval` `document.documentElement.style.filter = "grayscale(1)"`) still says "Missing": `p2-07-missing-greyscale.png`.
  - The second lists `ref-cycle`, and the placeholder reads "References itself: …": `p2-08-cycle.png`.
  - The third lists `unknown-endpoint` "…has no id "nope"": `p2-09-inner-unknown.png`.
  - The fourth resolves (title and count from `scratch-dg26/Demo Banking/leaf.yaml`): `p2-10-any-folder.png`.
  - Remove every scratch file (`rm -r workspace/scratch-dg26 workspace/components/scratch-dg26`); `git status --porcelain workspace/` prints nothing.

**2.6 MCP.**

- **Files:** `src/server-surface.ts`, `server/spec-bridge.mjs`, `server/mcp/tools/compose.mjs`, `mcp/prompts/author-diagram.md`.
- **Do:**
  - `server-surface.ts`:

```ts
import { loadComponentFiles, type LoadFile } from "./spec/compose/resolver";
import { catalogLookupOf, normalizeArch, parseArchYaml, type CatalogRefEntry } from "./spec/dialect";
/** DG-26 — checkDiagram with both reference forms resolved (the MCP write gate). */
export async function checkDiagramResolved(
  text: string,
  loadFile: LoadFile,
  catalog?: readonly CatalogRefEntry[],
) {
  const { raw, sourceMap } = parseArchYaml(text);
  const ast = raw === undefined ? null : normalizeArch(raw, sourceMap).ast;
  const files = ast ? await loadComponentFiles(ast, loadFile) : undefined;
  return checkText(text, ICON_NAMES, {
    ...(catalog && { catalog: catalogLookupOf(catalog) }),
    ...(files && { files }),
  });
}
```

- `spec-bridge.mjs`: `import { read, WorkspaceError } from "./workspace-fs.mjs";` and a `loadFile(rel)` that returns `{ text, mtime }` from `read` (:197), `null` for a 404 `WorkspaceError`, `{ error }` otherwise. `check(text)` (1b.5) calls `surface.checkDiagramResolved(text, loadFile, entries)`. `assertValid`'s suffix (:54) becomes `` `(${i.code}${i.path ? ` at ${i.path}` : ""})` `` (CURRENT.md:48: "(yaml-syntax at )").
- `resolveTarget` (:56-68): `""` and `flow:` targets are unchanged (`flow:tenant.qca->users` still finds the `<-` flow by its authored ends). Only an entry target that contains a dot and whose head is a diagram reference is refused: `"<t>" is inside <ref>; edit that file (<file>).` Any other unknown id keeps today's message.
- `author-diagram.md`: a "Diagram references" paragraph: `ref: ws/<folder>/<file name>` (the file's workspace path from `workspace_tree`, without `.yaml`) draws that diagram as one node; write the referenced diagram first, because a missing one blocks the write; reach its inner nodes as `<node id>.<inner id>` in flows; keys written on the node override the diagram's title, icon and description.
- **Check (probe):**
  - `spec_validate` of template 1's text returns `ok: true`; with `ref: ws/components/nope` it returns `ok: false` with `ref-missing`.
  - `diagram_create` with that text returns "Nothing was written", and the file does not exist.
  - On a scratch copy of template 1: `compose_add_nodes` with `{ id: "t2", ref: "ws/components/analytics-cloud-tenant" }` succeeds and returns no `hints`; `compose_set` with target `tenant.qca` is refused with "edit that file"; `compose_set` with target `flow:tenant.qca->users` and `patch: { label: "x" }` succeeds.
  - `diagram_write` of text with a YAML syntax error: the error line ends `(yaml-syntax)`, not `(yaml-syntax at )`.
  - Remove the scratch copy.

**2.7 docs/dialect-v1.md: diagram references.**

- **Files:** `docs/dialect-v1.md`.
- **Do:** a "Diagram references" section: resolution (any folder, file name without `.yaml`, live), the broken-reference words, dotted ids only through a diagram reference, `expand`, the four `ref-*` codes with fixtures and exact messages.
- **Check:** `pnpm exec prettier --check docs/dialect-v1.md` passes.

**2.8 Gates, changelog, merge.** "Test / gate", update the findings, extend the changelog line ("the tenant shows the referenced diagram's title and icon and updates live"), run the demo script, merge Part 2.

### Part 3: Inline expansion (one merge)

**3.1 Inline.**

- **Files:** `src/spec/compose/inline.ts` (new), `compile-arch.ts`, `arch-definitions.ts`, `validate.ts`, `issues.ts`.
- **Do:**

```ts
/**
 * DG-26 — expanded diagram references (plan V3, :133). Before ids are collected, each expanded
 * reference becomes a zone with the node's id and path, and the referenced diagram's zones, nodes
 * and flows are copied in with ids prefixed "<node id>.". React-free, pure.
 */
export interface ExpandedAst {
  /** The same diagram with expanded references inlined. */
  ast: ArchDiagram;
  /** Every inlined zone and node id (and inner flow key) → where it comes from. No origin. */
  inner: ReadonlyMap<string, { component: string; id: string }>;
  /** Zone ids that stand for an expanded reference. */
  instanceZones: ReadonlySet<string>;
}
export function expandInstances(
  ast: ArchDiagram,
  table: ComponentTable,
  expand?: ReadonlySet<string>,
): ExpandedAst;
```

- A diagram reference expands when `node.expand === true || expand?.has(node.id)`, its entry is `ok`, and `ast.layout !== "manual"`.
- It leaves `nodes` and enters `zones` as `{ path: node.path, id: node.id, parent: node.parent, kind: "generic", title: node.unwritten?.includes("title") ? entry.title : node.title, collapsed: false }`, with no `owner` (it inherits, compile-arch.ts:188-194 `ownerOf`).
- Each zone and node of the referenced diagram is copied with `id: "<node id>.<id>"`, `parent` = the prefixed parent or, at its top level, the node id, and no `position`. A nested diagram reference keeps `ref`/`expand` and expands by the same rule (its prefixed id can be in `expand`), at most `MAX_COMPONENT_DEPTH` deep. Its flows are copied with both ends prefixed. Its notes are not copied. Catalog references inside it were filled when its file was checked.
- Outer flows need no rewrite: `tenant.qca` now matches the inlined node's id exactly (step 1a.6's `endOf` tries the exact id first), and a plain `tenant` end is the zone (`floating`).
- `compileArch(ast, components?, options?: { expand?: ReadonlySet<string> })`: first thing, `const expanded = components ? expandInstances(ast, components, options?.expand) : undefined; const src = expanded?.ast ?? ast;`. Everything from :167 on reads `src` (zones, nodes, flows, notes), so :170-171 collect the inlined ids. `add(node, from)` takes `from: string | undefined` and writes no origin when it is undefined; inlined zones, nodes and flows pass undefined. Inlined data gets `inner: true`; the expanded zone's data gets `component` and `count`. `ArchCompileView` gains `inner?: Record<string, { component: string; id: string }>`. `CompiledZoneData`/`CompiledNodeData` gain `inner?: true`; `CompiledZoneData` gains `component?: string; count?: number`. Declare the new keys in `arch-definitions.ts` too (`ZONE_FIELDS` += `component`, `count`, `inner`; `NODE_FIELDS` += `inner`); flow-spec validation allows unknown keys (`src/spec/flow-spec/types.ts:71`), so this documents them rather than unblocking anything.
- `issues.ts`: `"expand-ignored": "info"`. `validateArch`: for a diagram reference with `expand: true` under `layout: manual`, at `<path>.expand`: `This diagram is drawn collapsed because the diagram around it is arranged by hand ("layout: manual").`
- **Check:** new fixtures `compose-inline.yaml` (node `t` referencing leaf with `expand: true`, a node `a`, flows `a -> t.x` and `a -> t`; expect none; the row asserts nodes `a`, `t` (an `arch/zone`), `t.x`, `t.y`, both inner nodes with parent `t`, 3 edges, the `a -> t.x` edge targets `t.x` with no `innerTarget`, and `origin` has no key for an inner id) and `compose-inline-manual.yaml` (the same under `layout: manual` with positions; expect `expand-ignored`; `t` compiles to `arch/composite`), plus an override row (`compose-ok` compiled with `compileArch(ast, components, { expand: new Set(["t"]) })`: `t` is an `arch/zone` with 2 inner nodes). `#dev/spec-check` reads "81 of 81 checks pass" (78 + 2 fixtures + 1 override row): `p3-01-spec-check.png`.

**3.2 Inner nodes are read-only on the canvas.**

- **Files:** `src/spec/compile/registry.ts` (`decorate`), `src/layout/reparent.ts`.
- **Do:**
  - `decorate` sets `draggable: false, deletable: false` on nodes whose `data.inner === true` (React Flow node props, `@xyflow/system` nodes.d.ts:36, :39; `FlowSpecNode` has no such key).
  - `reparent.ts:251` becomes `if (isZoneNode(node) && !node.hidden && node.data.component === undefined && node.data.inner !== true) {` so nothing can be dropped into an expanded reference. If `ZoneData` does not admit those keys, read them through `(node.data as Record<string, unknown>)`; never `any`.
  - Delete is already a no-op for inner ids: `useCanvasDelete` → `editActions.deleteElements` → `pathsToDelete` → `entryOf`, which returns null without an origin, so there is no path and `deleteElements` returns false. The inspector and `writable()` (layout-edits.ts:53-58) skip them the same way.
- **Check (browser):**
  - A scratch copy of template 1 with `expand: true` draws `tenant` as a zone with 5 inner nodes and 2 inner flows (23 nodes, 12 edges): `p3-02-expanded.png`.
  - Clicking an inner node shows no editable form; Delete does nothing; a drag does not move it and asks nothing about manual layout: `p3-03-inner-readonly.png`.
  - The same copy with `layout: manual` draws the tenant collapsed and Problems lists `expand-ignored` (info): `p3-04-manual-collapsed.png`.
  - Remove the scratch files.

**3.3 Gates, changelog, merge.** "Test / gate", update the findings, extend the changelog line, run the demo script, merge Part 3.

## Stop conditions

Stop and report instead of guessing when:

- DG-68 is not on `main` (0.1), or any anchor in 0.3 does not print exactly one line.
- `schema:build` on the untouched base gives a diff (0.2).
- The version dry run in 1a.10 shows any change other than the version line and the line-1 modeline, or a changed line count.
- After a migration a "Workspace files" row fails (counts or issues differ from the measured shape).
- An existing fixture's expected issues change.
- A `use:` survives in `src`, `server`, `mcp`, `workspace` or `scripts` after 1a.13.
- The reference-first dry run in 1b.9 differs from the predicted per-file counts, `drawn-same.mjs` reports any difference, or a removed comment has no matching added line. Report the difference; never adjust the rules to hit the numbers.
- The bundled catalog and `/api/catalog/all` differ (1b.3), or Vite will not glob `../../catalog/*.yaml` from `src/catalog/`.
- Opening a file writes it: an mtime, the `diagram:` line or a `ref:` line changes on disk after only opening (1a.15, 1b.13, 2.4). That is exactly what this item forbids.
- Propagation (a catalog edit or a referenced diagram's edit) seems to need a change to the text, the dirty flag or undo.
- A change under `packages/` seems needed, such as a field kind `@elabs-ai/components-ui/definition` lacks. Report it as a P4 (library-harvest phase, PRODUCT.md:51) gap; do not patch the library.
- A new dependency seems needed (ORCHESTRATOR-PROMPT-ATLAS.md:12).
- React, the DOM or `lucide-react` would be imported under `src/spec/**`, `src/server-surface.ts`, `src/catalog/catalog-merge.ts` or `src/catalog/catalog-bundle.ts`.
- A shared file (`top-bar.tsx`, `app.tsx`, `mode-store.ts`, `diagram-store.ts`, `canvas-pane.tsx`, `details-card.tsx`, `edge-style.ts`; ORCHESTRATOR-PROMPT-ATLAS.md:14) needs more than an appended `// DG-26` section.
- Your worktree shows uncommitted changes you did not make, or a diff Check includes a hunk this step did not write: stop and ask the orchestrator. Never stash, check out or commit a file you did not change. (The main checkout has only the untracked stray `apps/diagram/--full-page`, see "Line basis"; work in your own worktree anyway.)
- `diagram/view-direction` (CURRENT.md:35) merged first: read its diff before 1b.4. It makes view mode read-only (no inspector edits, no drag) and keeps a per-viewer direction in memory. If `compileNow` or `load` now takes that direction, `recompile()` must pass it the same way; that is an ordinary merge inside the appended `// DG-26` section, not a stop. Stop only if `recompile()` would need to change lines outside that section. Run every inspector Check in edit mode.
- DG-69 or DG-70 changed a line this item edits (`catalog-fs.mjs` `readAll`, `catalog-service.ts`, `catalog.mjs`, `compose.mjs`, `live-reload.ts`, `SKILL.md`) so that the step cannot keep both changes: keep theirs, add this item's beside it, and stop only when the two contradict (for example, DG-70's live view compiles through a store `recompile()` does not reach).
- The maintainer answers the gateway question (Ruling 8) after step 1b.9 ran: that is not a stop; follow the last bullet of 1b.9.

## Acceptance

- **After Part 1a:**
  - Every file in `workspace/` (4 examples, 2 templates, 1 component) opens and draws. None shows "This diagram uses a newer format"; Problems shows no error or warning.
  - In git, the four examples say `diagram: "1"`; their migration commit changes only the version line and the line-1 modeline.
  - Template 1 says `ref: ws/components/analytics-cloud-tenant`; no `use:` is left in the app, its tools or the workspace. A diagram in a folder with a space in its name can be referenced (the fixtures prove the grammar; Part 2 proves it in the browser).
  - A copy of an example with `diagram: "0"` opens, draws the same, and is not written. A copy with `"2"` shows the newer-format panel naming "2".
  - Template 1 draws `tenant` as one box titled "tenant" (interim, no component icon) inside "Analytics Cloud (EU)", with 9 edges ending on it, 7 of them carrying an inner end.
  - Selecting `tenant` shows the panel "Diagram reference · tenant" with its Ref.
  - The MCP validates all seven files as ok, refuses to compose a "2" file with "Leave the file alone", and `spec_schema` returns the v1 schema.
- **After Part 1b:**
  - The seven files are reference-first: 55 nodes carry `ref: catalog/…`, 22 redundant lines are gone, every comment is kept, and each drawing is identical to before. The three stand-ins (`nat`, `replicate`, `licensing`) stay custom and say why in a comment.
  - Renaming an item in the catalog file changes the drawn title of every node that does not write its own, live, without touching the diagram's file or making it unsaved.
  - The catalog the build ships equals the dev server's, so catalog references draw the same on first paint and without the dev server.
  - The inspector shows what the reference supplies as help text; typing overrides it.
  - The catalog page and `catalog_get` give `id` + `ref:`; `compose_add_nodes` writes `ref:`, and when an agent writes `icon:` naming a catalog item instead, the tool result carries a hint toward `ref:`; the MCP refuses a text whose catalog item does not exist and suggests the nearest one.
- **After Part 2:**
  - `tenant` shows the referenced diagram's title and icon.
  - Editing the referenced file changes the open diagram without touching the diagram's file or making it unsaved (target about 1 s).
  - A missing path shows a red placeholder that says "Missing: …" (legible in greyscale) plus `ref-missing`; a cycle shows `ref-cycle`; `tenant.nope` shows `unknown-endpoint`; a diagram outside `components/` can be referenced.
  - The MCP refuses a diagram whose referenced diagram is missing, and refuses to edit `tenant.qca` in the diagram.
- **After Part 3:** `expand: true` draws the tenant as a zone with its inner nodes and flows; inner nodes cannot be dragged, deleted or edited; under `layout: manual` it stays collapsed with `expand-ignored`.

## Test / gate

Per Part, from `apps/diagram` in your worktree:

- `pnpm run typecheck:local` → 0 errors.
- `pnpm run lint:local` → 0 errors and no more warnings than the 0.2 baseline. Never lint in the main checkout (git-ignored `.evidence/**/*.mjs` adds 56 unrelated errors).
- From the worktree root: `pnpm brand-ui audit --strict apps/diagram/src` → "--strict: exiting 0".
- `#dev/spec-check` → "63 of 63" (Part 1a), "72 of 72" (Part 1b), "78 of 78" (Part 2), "81 of 81" (Part 3). If a step adds a fixture, the total is fixture rows + 2 pairs + 7 workspace rows + upgrade rows (one per `valid-*` fixture) + reference-first rows + the bundle row + diagram-reference rows.
- `node scripts/upgrade-workspace.mjs --dry-run workspace` → "0 of 7 files would change", exit 0.
- `pnpm run schema:build && git diff --exit-code schema/` → exit 0.
- `git diff --stat $(git merge-base HEAD origin/main) -- packages/` → empty. Compare with the merge-base, not `origin/main`, which moves.
- `pnpm exec prettier --check` on every changed file.
- Wave gate (orchestrator, repo root): `pnpm typecheck && pnpm lint && pnpm check && pnpm check:test`; the app stays absent from the first two (ORCHESTRATOR-PROMPT-ATLAS.md:15). Then the local-mode smoke (:16): open Home, open a diagram, edit, switch lens, present, export.
- Every PNG named in the Steps exists under `~/Documents/DEV/elabs/elabs-components/apps/diagram/.evidence/dg-26/`.

## Renamed by the amendment

| In the hardened text | Now | Why |
| --- | --- | --- |
| `use: components/<path>` (node key) | `ref: ws/<folder>/…/<file name>` | CURRENT.md:38 and the maintainer's answers there |
| the draft's root word `workspace` (`WORKSPACE_REF_ROOT = "workspace"`) | `ws` (`WORKSPACE_REF_ROOT = "ws"`) | the maintainer's answer, CURRENT.md:38 |
| the draft's segment `[A-Za-z0-9][A-Za-z0-9_-]*` (no spaces, dots or leading `_`) | any name the tree accepts: no `/`, `\`, control character or leading `.`; not the root `_trash`; no `.yaml`/`.yml` ending (`SEGMENT_SOURCE`) | Ruling 10 |
| the "Component" inspector label and "component" in the accessible name (`INSPECTOR_LABELS.kind.component`, `COMPOSITE_ARIA`), the definition label "Component" | "Diagram reference" (`INSPECTOR_LABELS.kind.diagramRef`), "diagram reference" | any diagram can be referenced (Ruling 9) |
| `INSTANCE_DEF`, `InstanceInput`, `INSTANCE_ONLY`, the instance form (`FORMS.instance`) | deleted: a diagram reference is an ordinary node; `NODE_DEF` gains `ref` and `expand` | written keys override (V2 superseded) |
| `USE_SOURCE`, `USE_RE` | `CATALOG_REF_SOURCE`, `DIAGRAM_REF_SOURCE`, `REF_RE`, plus `CATALOG_REF_ROOT`, `WORKSPACE_REF_ROOT`, `refForm`, `catalogNameOf` | two path forms |
| `REF_SOURCE` (dotted flow end) | `END_SOURCE` | "ref" now names the key |
| `refHead`, `refInner` | `endHead`, `endInner` | same |
| `componentFileOf(use)` | `refFileOf(ref)` (undefined for an invalid path) | same |
| `usesOf(ast)` | `diagramRefsOf(ast)`, plus `catalogRefsOf(ast)` | two forms |
| `inheritTitle` | `unwritten` (every supplied key the node does not write) | overrides for all keys |
| `bad-use` | `bad-ref` | |
| `use-override` | dropped | overrides are allowed |
| `component-missing`, `component-invalid`, `component-cycle`, `component-depth` | `ref-missing` (both forms), `ref-invalid`, `ref-cycle`, `ref-depth` | |
| fixtures `valid-use-dotted`, `issue-bad-use`, `issue-use-override`, `issue-use-in-zones` | `valid-ref-dotted`, `issue-bad-ref`, (none), `issue-ref-in-zones` | |
| `COMPOSITE_LABELS` "Uses itself: ", "Not a component path: " | "References itself: ", "Not a diagram path: " | |
| `compose_use_component` (DG-35 :72, :116, :644) | not built: `compose_add_nodes` with `ref` | one tool writes both forms |
| Part 1; PNGs `p1-*` | Parts 1a and 1b; PNGs `p1a-*`, `p1b-*` | size |
| spec-check totals 63 / 69 / 72 | 63 / 72 / 78 / 81 | Part 1b's rows (including the inspector-values row) |

**Kept, because other items cite them:** `expand`, `component:` (`ArchComponentSpec`), `arch/composite`, `ARCH_COMPOSITE_TYPE`, `COMPOSITE_TYPE_KEY`, `CompiledCompositeData` (`component`, `ports`, `count`, `broken`, `pending`), `data.innerSource`/`innerTarget`, `ComponentFile`, `ComponentFiles`, `LoadFile`, `ComponentTable`, `loadComponentFiles`, `buildComponentTable`, `neededFiles`, `MAX_COMPONENT_DEPTH`, `currentComponentFiles`, `checkDiagramResolved`, `upgradeText`, `READ_VERSIONS`, `DIALECT_VERSION`, `NODE_STATUS`, `inner-flow`, `expand-ignored`, `expandInstances`, `ArchCompileView.inner`, `diagramActions.recompile`.

**New names:** `SUPPLIED_KEYS`, `SuppliedKey`, `unwritten`, `catalogEntry`, `bad-ref`, `ref-missing`, `expand-not-diagram`, `CatalogRefEntry`, `CatalogLookup`, `catalogLookupOf`, `GLYPH_VENDOR`, `suppliedBy`, `resolveCatalogRefs`, `ReferenceSources`, `mergeCatalog`, `BUNDLED_CATALOG`, `bundledCatalog`, `currentCatalog`, `setCatalogEntries`, `onCatalogChange`, `useCatalogSync`, `catalogVersion`, `refHints`, `renameEntryKey`, `refFirstText`, `RefFirstResult`, `RefChoices`, `bridge.check`, `bridge.catalogEntries`, `bridge.refHints`, the `hints` key of the compose tools' results, `COMPOSITE_LABELS.missing|invalid|cycle|tooDeep|badPath`.

## Names other items use

- **DG-23 (Home), from Part 1a:** `diagramRefsOf(ast)` replaces its `use:` text scan (`USE_LINE`, `resolvesTo`, `usersOf`; DG-23-home.md:893). A broken-reference chip is "`refFileOf(ref)` is not in the tree", which needs no resolver; `ref-missing` (Part 2) is the same rule inside the open diagram. Any folder can be referenced now (Ruling 9), so "who uses this" applies to every diagram, not only `components/`. `catalogRefsOf(ast)` lists the catalog items a diagram uses. `ArchDiagram.component?.description` and `.icon` feed the components column (DG-23-home.md:64). The health tile is cut (success-plan :53). CURRENT.md:17 and :39 supersede DG-23-home.md:34 ("runs in week 5, after DG-26/27/28"; CURRENT.md:3: "this file wins").
- **DG-24 (catalog service, done per CURRENT.md:8):** Part 1b moves `CatalogEntry`/`CatalogPart` to `src/catalog/catalog-entry.ts` (re-exported from catalog-service.ts, so importers keep working), replaces the index-only fallback (catalog-service.ts:112) with the bundled merge, and makes `entrySnippet` write `id` + `ref:`. `mergeCatalog` must stay a copy of `readAll`'s rules; a later item may make `readAll` call it through the bridge so there is one merge.
- **DG-25 (card):** for a node with `ref:`, `data.catalogEntry` is the catalog key (DG-25 :47 says "the catalog key is the node's icon"; that stays true for custom nodes only). `suppliedBy(entry, catalog)` gives the description and docs to show when the node writes none, with the part-to-icon-entry fallback (plan V9 :36); DG-26 does not copy them into `data`. `CompiledNodeData.docs`/`status`; `NodeStatus` = `ok | degraded | down | planned` (its `ArchNodeStatus`, DG-25 :83); `data.component` = `components/<path>.yaml` on `arch/composite` nodes, so its `componentPathOf` (:57) needs no change. The composite has no hover card yet (details-card.tsx:34-36); that is DG-25's. Its re-hardening drops the metrics row (:568; metrics are cut here and belong to DG-33) and the `?details-fixture` page flag, since "DG-26 deletes the fixture" (:17, :804) cannot happen once DG-25 builds after DG-26.
- **DG-27 (composite):** the definition label and accessible name are "Diagram reference"/"diagram reference", not "Component"; `ARCH_COMPOSITE_TYPE`/`COMPOSITE_TYPE_KEY = "arch/composite"`; `CompiledCompositeData { component, ports?, count?, broken?, pending? }` on top of the node's own data (written keys override); `data.ports` (DG-27 :33) is the labelled-port list; edges carry `data.innerSource`/`innerTarget`. It replaces the interim `ServiceNode` entry in node-types.ts's DG-26 section, writes `expand` from its toggle (:34), reads `ArchCompileView.inner` for drill-down, owns the layout of an expanded reference under `layout: manual` (Ruling 5), and decides whether a `type` written on a diagram reference means anything (it is kept in the AST, not in the composite's data).
- **DG-28 (language service), a requirement from the ruling and the maintainer's answer (CURRENT.md:38; DG-28 :20):** after `ref: `, complete both path forms: `catalog/` → packs → entries (the entry's label as detail and its icon mark as preview, from `catalogService`), and `ws/` → folders → diagrams. The maintainer thinks in titles, because the tree lists titles (workspace-tree.tsx:396): match what he types against each diagram's title as well as its file name, show the title, and insert the file name without `.yaml` (titles from the workspace list and `titleOf`, workspace-fs.mjs:64). Insert the value quoted when YAML needs quotes (`yamlScalar`, write-back.ts:66-78); a name with spaces needs none. `/` is already a trigger character (DG-28 :37). Names: `REF`'s description, `CATALOG_REF_SOURCE`, `DIAGRAM_REF_SOURCE`, `REF_RE`, `refForm`, `END_SOURCE`, the issue codes; `bad-ref` and `ref-missing` carry a `suggestion` for its quick-fixes if they come back (cut in R1, success-plan :52); `ArchCheckResult.components` and `currentComponentFiles()` give the inner ids for `tenant.` completions (demo step 7, demo-script.md:15). Its banner :20 (`<workspace>/<folder>/…/<diagram>`, now `ws/<folder>/…/<file name>`) and its lines :29 ("the workspace index (`components/`)"), :34, :36 ("missing `expand` on `use:`") and :41 ("`use: comp` lists components") predate the answers: re-harden them against this item.
- **DG-30 (particles):** its dependency on DG-26 is nominal: `volume` is cut and `schedule` already accepts `on-demand` (definitions.ts:240). It may drop DG-26 from `depends_on`.
- **DG-31 (story):** `ArchDiagram.story` (open object in R1); `compileArch(ast, components, { expand })` expands a reference for one step without writing the file (DG-31 :37; demo step 9, demo-script.md:17). Under `layout: manual` that override is ignored until DG-27 lays out expanded references.
- **DG-33 (live ops, out of R1):** owns the cut keys `phase`, `metrics`, `volume`, `phases:` and status drawn on the canvas.
- **DG-35 (MCP):** `compose_use_component` (DG-35 :72, :116, :644; tools/index.mjs:12) is superseded: `compose_add_nodes` writes `{ id, ref }` from Part 1b, returns `hints` for icon-only nodes that name a catalog item, and the author prompt and skill are reference-first. `atlas://schema/v1` is not added: MCP resources are an R1-cut stub (workspace-plugin.mjs:303-304); `spec_schema` returns the v1 schema. `ctx.bridge.check(text)` resolves both forms. Re-harden DG-35's lines :72, :116 and :644.
- **DG-36 (lenses):** `ArchDiagram.visual` (open object in R1); replace `OPEN_ENTRY` in `ROOT_DEF` with its definition.
- **DG-43 (publish):** `ComponentFiles`, `loadComponentFiles`, `bundledCatalog()` and `checkText(text, icons, { catalog, files })` let a viewer with no workspace client embed the referenced diagrams as a map and still fill catalog references.
- **DG-60 (R2):** `upgradeText` is the first link of the upgrader chain, `refFirstText` a second kind of rewrite; `READ_VERSIONS`/`DIALECT_VERSION`; the v0-file-gains-v1-keys trade-off (Ruling 1).
- **MCP:** `checkDiagram(text, catalog?)`, `checkDiagramResolved(text, loadFile, catalog?)`, `upgradeText`, `refFirstText`, `catalogLookupOf`, `suppliedBy`, `refForm`, `refFileOf`, `diagramRefsOf`, `catalogRefsOf` on `server-surface.ts`.

## Deferred

- `phase`, `metrics`, `volume` and `phases:` (success-plan :50; the volume axis is also cut from DG-30, :55). Owner: DG-33.
- Rewriting `ref:` paths when a diagram moves or is renamed (rename refactoring, cut in success-plan :50). Moving a referenced diagram shows "Missing: …" in the diagrams that reference it: visible, never silent. A catalog item renamed in the catalog files shows `ref-missing` the same way.
- Protection, `instanceMay`, `releases` (`@1.4`), the extension-point shape and attaching at a point: R2 (success-plan :69). References across spaces: R2 (DG-57 :33; platform concept :28, :90). A workspace name is settled for R1 by the maintainer: none, the root is the literal `ws` (CURRENT.md:38); what `ws/` means once there are several spaces, and the syntax of a release suffix (`@` is a legal name character today), are decided with DG-57.
- Completing both path forms in the editor: DG-28 (the requirement above). Showing the catalog's description and docs on the card: DG-25.
- Status on the canvas: DG-33. Quick-fixes for broken references: cut from DG-28 (success-plan :52). An upgrader chain with a diff UI: DG-60 (R2).
- Registering the templates for "New from template": DG-23 (DG-67 findings :168).

## Audit follow-ups (CURRENT.md:42-50)

- **Folded in:** :44 MCP vs dialect 1 (step 1a.12); :47 static preview, for referenced-diagram loading only (step 2.4's `mtime > 0` test), and catalog references draw in a static build from the bundled catalog (1b.3); :48 the "(yaml-syntax at )" suffix (step 2.6); :43 the template-edit decision is answered: the templates stay editable (CURRENT.md:38), so nothing here locks them.
- **Left:** :47 for opening a diagram (`readFile` still accepts the SPA fallback as diagram text); :48's icon-name suggestions in the prompt (the new `ref-missing` suggestion and the compose hints cover catalog references only); :49 the seven unused `server-surface.ts` exports (this item adds used ones) and the other stale comments; :45 phone view mode; :46 `use-theme-transition.ts` (library); :50 no automated tests.

## Orchestrator notes

- **Dispatch:** paste this file only; the builder reads the tracked docs itself but cannot read `roadmap/CURRENT.md` (git-excluded), so the ruling and the answers are restated in the Amended note, Rulings 7-10 and "Design → References". Append the "DG-26 (hardened 2026-09-27, amended for reference-first nodes)" section to `docs/verified-apis.md` with the item.
- **The maintainer's answers are in (CURRENT.md:38):** the file name, `ws`, stand-ins custom, templates editable. Nothing blocks 1a. The one open question (the gateway question in Ruling 8) changes only 1b.9's choices file and counts, and it can be answered before or after that step (1b.9's last bullet).
- **The running build (`diagram/ref-1a`, worktree `.claude/worktrees/ref-1a`, from `807c4034`) started from the pre-revision draft** (CURRENT.md:38: "Building now … Parts 1a then 1b of the amended DG-26 draft"). Before it merges, diff it against this item. As last read on 2026-09-27 (tip `b160c773`, "DG-26 fixtures + spec-check page … (1a.14)", worktree clean; it moves while it runs), it already uses the root `ws`, but its segment rule differs from 1a.3: it refuses a leading `_` in every segment (this item refuses only the root `_trash`, so `ws/_drafts/x` works), accepts a leading `.` in a name, a backslash and control characters, and refuses only a lowercase `.yaml`/`.yml` ending. It also labels the reference "Component" in the inspector. Steps 1a.3, 1a.4 (the `workspace/` and `_trash` messages), 1a.6, 1a.7, 1a.13 (the greps), 1a.14 (the four-node `issue-bad-ref`, the spaced path in `valid-ref-dotted`) and 1a.15 are what changed. The branch is the builder's to finish; do not touch it from here.
- **Models:** opus for every Part (1a changes the normalizer and the compiler, the core every later item reads; 1b adds the catalog fill, a second merge of the catalog and a rewrite of the committed files; Part 2 adds async loading and a race guard; Part 3 rewrites the compile input). Steps 1a.12, 1a.13, 1b.10 and 1b.11 are fully specified wording and could be sonnet's, but keep them in the same lane so each Part merges once. After each Part, an independent browser verifier (sonnet) re-runs the Checks, and a `brand-ui-reviewer` lane looks at the reference inspector (1a.7, 1b.6), the broken placeholder (2.2, 2.5) and the expanded zone (3.2).
- **Merges:** each Part merges to `main` on its own after its gates. DG-23 may start after 1a (Ruling 3); re-harden it against `main` after 1a. DG-25 and DG-28 should build after 1b (they read `catalogEntry`, `suppliedBy` and the ref grammar).
- **Re-harden:** DG-28 (its banner :20, and :29, :34, :36, :41), DG-35 (:72, :116, :644), DG-23 (:893's names), DG-25 (:47's catalog key), DG-27 (the "Diagram reference" label).
- **Shared files:** `diagram-store.ts` (1b) gets an appended `// DG-26` section only; `diagram-shell.tsx` one line in 1b and one in Part 2; `node-types.ts` and `registry.ts` get `// DG-26` sections.
- **Parallel lanes:** `diagram/view-direction` (CURRENT.md:35, now the read-only view mode) and `diagram/lens-switch` (CURRENT.md:39) are in flight; `diagram/catalog-crumbs` merged (`4af6a3e0`, CURRENT.md:36). DG-69 and DG-70 run before DG-26 (CURRENT.md:8, :18). view-direction may touch `diagram-store.ts` (see the stop condition); DG-69 changes `readAll`, which 1b.3 ports; DG-70 adds `view` to the compose results and a live view that 1b.4 and 2.4 may have to reach. Dispatch each Part from whatever `main` is then, re-run 0.3's anchors, and find lines in files those items changed by their quoted text. If DG-69 lands after 1b, it must update `mergeCatalog` in the same change (1b.3's equality Check catches a miss).
- **Planning docs still say `use:`** (`docs/2026-09-27-atlas-v2-plan.md:16`, :29, :32, :126, :133, :141, :196, :214; `docs/2026-09-27-platform-and-security-concept.md:16`, :30, :51, :84; `docs/2026-09-27-success-plan.md:50`; `docs/2026-09-27-visual-lens-concept.md:67`). CURRENT.md:3 says CURRENT wins; this item does not edit them. Whether to mark them superseded is the maintainer's call.
- **Demo script step 6** (`docs/demo-script.md:14`: rename Postgres and "pick icon `sap/s4hana`") still works after 1b, but it writes an icon override on a node whose `ref:` says SQL Server; under reference-first the natural step is "change the ref to `catalog/sap/s4hana`". Flag it at the Monday review; it is his script, so this item does not edit it.
- **The DG-68 findings line:** CURRENT.md:34 says the "Left open" line about short descriptions is resolved and should be fixed "with the next diagram commit". If DG-26 Part 1a is that commit, fold the one-line fix into it; it is not DG-26 work otherwise.
- **Open decisions file:** mark `~/.claude/open-decisions/elabs-components.md:260-261` ("may the newer-format templates be edited in the app?", still "Status: open") resolved: the maintainer answered "templates stay editable" (CURRENT.md:38). Record the gateway question (Ruling 8) there until he answers.
- **Afterwards:** move this file to `roadmap/_to_delete/`.
- Keep `src/spec/**` React-free. The only I/O is the injected `loadFile` and the catalog passed in. The resolver and the catalog fill are P4 (library-harvest) candidates for `flow/spec` composition.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-26-dialect-v1-composition.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-26
title: "Dialect v1 + composition core: reference-first nodes (ref: catalog/… and ws/…), expand, dotted ids, component:, description/docs/status, resolver, propagation, v0→v1 and reference-first migration (R1 cut)"
status: done
hardened: 2026-09-27 # second pass: builder and scope critique applied; line basis re-read on main 96a105da, whose apps/diagram tree equals c8fed5b7 (DG-68 merged)
amended: 2026-09-27 # maintainer ruling CURRENT.md:38 (1d) and his answers there: nodes are reference-first, `ref: ws/…` ends in the file name, stand-ins stay custom, templates stay editable; Part 1 split into 1a and 1b
release: R1 (slimmed 2026-09-27: phase, metrics, volume and rename refactoring cut; see "R1 scope")
priority: P0
effort: L (about 6 days since the amendment: Part 1a about 1.5, Part 1b about 2, Part 2 about 1.5, Part 3 about 1)
wave: 2
depends_on: [DG-21, DG-24, DG-67, DG-68, DG-69, DG-70] # DG-21/24/67/68 done (DG-68 merged in 2d196060, git log; it added `description:` to the same six YAML files). DG-69 and DG-70 are ordered before DG-26 (CURRENT.md:8, :18) and are not on main at 96a105da; see Orchestrator notes, "Parallel lanes".
blocks: [DG-27, DG-28, DG-30, DG-31, DG-36, DG-29, DG-33, DG-56, DG-57, DG-60] # out of R1: DG-29, DG-33 (CURRENT.md:9); R2: DG-56, DG-57, DG-60 (success-plan :69). DG-30's dependency is nominal (see "Names other items use"). DG-23, DG-25 and DG-35 read names from this item without listing it.
agent: brand-ui-component-builder
model: opus
touches:
  # Part 1a: v1 reads, the ref grammar with diagram references, the version upgrader, the version migration
  - apps/diagram/src/spec/dialect/types.ts, ids.ts, definitions.ts, normalize.ts, validate.ts, issues.ts, schema.ts
  - apps/diagram/src/spec/dialect/upgrade.ts (new; v0 → v1 as a text edit)
  - apps/diagram/src/spec/dialect/__fixtures__/ (9 new fixtures; issue-unsupported-version.yaml moves to "2")
  - apps/diagram/src/spec/compile/compile-arch.ts, arch-definitions.ts, registry.ts
  - apps/diagram/src/nodes/arch-node-data.ts (ARCH_COMPOSITE_TYPE), src/nodes/node-types.ts (DG-26 sections)
  - apps/diagram/src/state/entries.ts (dotted flow ends in pathsToDelete)
  - apps/diagram/src/panes/inspector-pane.tsx ("Diagram reference" label)
  - apps/diagram/src/workspace/workspace-store.ts (create writes dialect "1"), src/workspace/live-reload.ts and src/fixtures/composite-mock.ts (comments only)
  - apps/diagram/src/dev/spec-check-view.tsx (workspace rows, upgrade rows)
  - apps/diagram/src/server-surface.ts (upgradeText, refForm, refFileOf, diagramRefsOf, catalogRefsOf)
  - apps/diagram/src/catalog/entry-snippet.ts, src/examples/index.ts (comments only)
  - apps/diagram/scripts/upgrade-workspace.mjs (new), scripts/build-schema.mjs, package.json (scripts only)
  - apps/diagram/schema/arch-diagram.v1.schema.json (new, generated; the v0 file stays, frozen)
  - apps/diagram/server/mcp/tools/spec.mjs, workspace.mjs, compose.mjs, catalog.mjs (wording, newer-format rule), server/workspace-fs.mjs (comment :28)
  - apps/diagram/mcp/prompts/author-diagram.md, mcp/skills/atlas/SKILL.md, mcp/README.md
  - apps/diagram/workspace/examples/*.yaml (migrated in place: version line + line-1 modeline)
  - apps/diagram/workspace/templates/analytics-cloud-customer-landscape.yaml (:80 use: → ref:, comment lines), templates/data-integration-cloud-pipeline.yaml and components/analytics-cloud-tenant.yaml (comment lines only), workspace/README.md (rule 1)
  - apps/diagram/docs/findings/DG-26-dialect-v1.md (new), docs/releases/CHANGELOG.md (this fortnight's line)
  # Part 1b: catalog references end to end, the reference-first migration
  - apps/diagram/src/spec/dialect/catalog-refs.ts (new: suppliedBy, resolveCatalogRefs, refHints), index.ts, types.ts, issues.ts, form-spec.ts, write-back.ts (renameEntryKey), upgrade.ts (refFirstText), __fixtures__/ (2 new)
  - apps/diagram/src/spec/check-text.ts, src/spec/compile/compile-arch.ts, arch-definitions.ts, src/state/compile-text.ts, src/state/diagram-store.ts (DG-26 section: recompile)
  - apps/diagram/src/catalog/catalog-entry.ts, catalog-merge.ts, catalog-bundle.ts, catalog-sync.ts (new), catalog-service.ts (bundled fallback, a load sequence guard), entry-snippet.ts
  - apps/diagram/src/panes/inspector-pane.tsx (values the reference supplies; re-seed on a catalog change), src/shell/diagram-shell.tsx (mount), src/dev/spec-check-view.tsx
  - apps/diagram/src/panes/live-view.tsx (only if DG-70 put it on main: catalog sync)
  - apps/diagram/src/server-surface.ts, server/spec-bridge.mjs (check, catalogEntries, refHints), server/mcp/tools/compose.mjs (ref field, hints), spec.mjs, catalog.mjs, index.mjs (comment)
  - apps/diagram/scripts/upgrade-workspace.mjs (--ref-first)
  - apps/diagram/mcp/prompts/author-diagram.md, mcp/skills/atlas/SKILL.md
  - apps/diagram/workspace/components/*.yaml, examples/*.yaml, templates/*.yaml (reference-first, in place; before that, in the code commit: landscape comment lines :39-40 and :83, and a trailing comment on the icon lines lakehouse :39 and onprem :107)
  - apps/diagram/docs/dialect-v1.md (new), docs/findings/DG-26-dialect-v1.md, docs/releases/CHANGELOG.md
  # Part 2: resolver, propagation, MCP
  - apps/diagram/src/spec/compose/resolver.ts (new), src/spec/compose/__fixtures__/ (new)
  - apps/diagram/src/spec/dialect/index.ts, validate.ts, issues.ts, src/spec/check-text.ts, src/spec/compile/compile-arch.ts, src/state/compile-text.ts
  - apps/diagram/src/state/component-files.ts (new), src/workspace/component-loader.ts (new), src/workspace/component-sync.ts (new)
  - apps/diagram/src/shell/diagram-shell.tsx (mount), src/workspace/live-reload.ts (DG-26 section), src/workspace/workspace-store.ts (open preloads), src/panes/live-view.tsx (only if DG-70 put it on main: preload)
  - apps/diagram/src/dev/spec-check-view.tsx (Components table; workspace rows resolve)
  - apps/diagram/src/server-surface.ts, server/spec-bridge.mjs, server/mcp/tools/compose.mjs, mcp/prompts/author-diagram.md
  - apps/diagram/docs/dialect-v1.md (diagram references section)
  # Part 3: inline expansion
  - apps/diagram/src/spec/compose/inline.ts (new), src/spec/compile/compile-arch.ts, arch-definitions.ts, registry.ts, src/spec/dialect/validate.ts, issues.ts
  - apps/diagram/src/layout/reparent.ts (dropsOf filter), src/dev/spec-check-view.tsx, src/spec/compose/__fixtures__/
source: roadmap/CURRENT.md:38 (1d, reference-first nodes, and the maintainer's answers recorded there); docs/2026-09-27-atlas-v2-plan.md §4.2–4.3 (:114-142), V1–V5 (:28-32; V2's override rule and V5's components-only root superseded by CURRENT.md:38), V9 (:36), V13 (:40); docs/2026-09-27-success-plan.md:50 (R1 row), :69 (R2 row); docs/findings/DG-67-templates.md:120-166 (grammar questions)
```
