---
type: "Research Output"
title: "Diagram element edit modal and reference chooser: concept"
description: "Binding concept for editing nodes, zones, connections and the diagram through a right-click Edit modal with tabs and a live preview, choosing an element's identity and links through the shared reference picker, and one icon per asset kind across Atlas."
tags: ["research", "output"]
timestamp: "2026-10-31T13:10:00Z"
status: "draft"
---

# Diagram element edit modal and reference chooser: concept

## 1. Intent

A person editing a diagram should change an element by right-clicking it and choosing **Edit**, not by typing YAML or reading a generated form. The modal is the "nice looking UI" the owner asked for: tabs of well-labelled fields, a live picture of the element, and a proper chooser for what the element **is** and what it **links to**. The YAML stays the source of truth: every Save is one exact text edit, comments and order preserved.

Owner decisions are in the [interview note](../notes/2026-10-31-owner-interview.md) and marked **(owner)** below. Everything marked **(call)** was decided while writing this concept and may be changed by the owner; section 11 lists the questions still open.

## 2. What exists today

| Piece | State | Where |
| --- | --- | --- |
| Docked inspector | Generated form from the dialect definitions, opened from a top-bar toggle; `ref` and `icon` are plain text boxes; the UI review found its labels rough. | [inspector-pane.tsx](../../../../src/panes/inspector-pane.tsx), [form-spec.ts](../../../../src/spec/dialect/form-spec.ts), DG-14 |
| Exact write-back | Splices values into the YAML without re-serializing; from/to and direction are never edited. | [write-back.ts](../../../../src/spec/dialect/write-back.ts), [diagram-store.ts](../../../../src/state/diagram-store.ts) `applyEdit` |
| Right-click menu | Shared menu with an `edit` group that renders first; diagrams register no edit actions, only Add comment, Mark an area and Copy link. | [context-actions.ts](../../../../src/interaction/context-actions.ts), [context-targets.ts](../../../../src/interaction/context-targets.ts), DG-206 |
| Reference picker | Dialog with tree (Personal, Library, Catalog), search, kind filter, preview, Icons grid, and a choose-only mode that answers the chosen item. Used by documents and project pages only. | [reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx), DG-160, DG-202, DG-260 |
| Kind icons | A registry exists ([asset-kinds.ts](../../../../src/managed/asset-kinds.ts) `kindIcon`), but the picker ([reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx) `resultIcon`) and the media editor ([media-editor.tsx](../../../../src/document-editor/media-editor.tsx) `KIND_ICONS`) keep their own maps; catalog entry, component, story, section and web link have no shared icon. | |
| Node references | `ref` = identity: `catalog/<vendor>/…` (supplies title, icon, subtitle, description) or `ws/<path>` (another diagram, drill-in, or a component). `docs` = one documentation link (https or a hosted document section). `href` = one plain link. | [definitions.ts](../../../../src/spec/dialect/definitions.ts), [ids.ts](../../../../src/spec/dialect/ids.ts) `refForm`, [docs-link.ts](../../../../src/spec/dialect/docs-link.ts) |
| Atlas links (in progress elsewhere) | DG-283, active on its own branches: Atlas links open as Atlas tabs, every link gets a globe or asset-type icon, hover card with Preview and Open, on documents, diagram detail cards, story captions and project pages. | branch `wp/DG-283` |

No roadmap item covered right-click editing, a designed property modal, or a chooser for diagram references. DG-164 (diagram tool set) and DG-29 (catalog panel) are about inserting and toolbars, not editing. RS-24 (premium workspace, 2026-10-31) proposes a docked **Properties inspector**; this concept supersedes that part for editing (owner: modal, not side panel) and reuses its field grouping and copy rules (section 5.3).

## 3. Goals, non-goals, anti-goals

**Goals**

1. Right-click › Edit on any node, zone, connection or the empty sheet (the diagram itself) opens one modal, in every diagram kind (owner).
2. The modal shows tabs of fields and a live preview; nothing reaches the diagram until Save; Cancel drops everything (owner).
3. A node has one **identity** and any number of **links**, both chosen through the existing reference picker, with a per-kind icon everywhere (owner).
4. Right-click on empty canvas › Add node here… starts with the chooser and ends in the same modal (owner).
5. Readers see links on the node card and as a badge on the node, with locked links for targets they may not open (owner).

**Non-goals (first version)**

- Editing several elements at once (owner).
- Removing the docked inspector; it stays until the modal is proven (owner).
- Drag-from-catalog insertion (DG-29), the diagram toolbar set (DG-164), double-click or keyboard opening (owner chose right-click only).

**Anti-goals: failure even if it works**

- A Save that rewrites lines it did not need to change, drops comments, or reorders keys.
- A generic auto-generated form with raw keys and grammar help text. The owner asked for a designed UI; a design review with screenshots gates landing.
- A second chooser that looks different from the document picker.
- Different icons for the same kind in different places.
- A locked link that reveals more about the target than the diagram itself already says.

## 4. Entry points (right-click menu, edit mode only)

All items register in the existing `edit` group, so they render above the comment and link groups. In view mode no edit item shows **(call)**: the owner's request is "in edit mode".

| Target | Items |
| --- | --- |
| Node, zone, connection, and each kind's elements (section 6) | **Edit…** (first), **Delete…** |
| Element inside an expanded reusable component | **Edit…** opens the modal read-only with "This belongs to the component *name*. Open the component to edit it." and an **Open component** button (owner) |
| Empty sheet | **Add node here…**, **Edit diagram…** **(call)**: the owner asked to edit the diagram itself; the empty sheet is the natural target |
| Empty space inside a zone | **Add node here…** adds the node as a child of that zone **(call)** |
| Marked area | unchanged (comments) |

The existing Delete key keeps working. Delete from the menu and from the modal footer asks for confirmation and says what else goes: "Delete *Engine WebSocket*? 3 connections to it are deleted too." **(call)**, following DG-14's rule that flows and notes touching a deleted element go with it.

## 5. The edit modal

### 5.1 Frame

- A large brand-ui `Dialog` registered as an overlay layer (DG-186), so Escape closes only the modal, and only after the discard check below.
- Header: kind icon, the element's type ("Node", "Connection", "Zone", "Diagram", or the kind's element name), and its title.
- Body: tabs on the left, about 60 percent of the width; the preview pane on the right (owner: form plus live preview).
- Footer: **Delete…** on the left (owner); **Cancel** and **Save changes** on the right. Save is disabled while nothing changed or a field is invalid.
- Width and spacing follow RS-24's tokens; on screens narrower than 960 px the modal is full screen and the preview collapses into a strip above the tabs that expands on tap **(call)**.

### 5.2 Saving

- Nothing is written until Save (owner). Save applies **one** text edit through `applyEdit`, so undo steps back the whole save (owner).
- Cancel, the close button, Escape or a click outside with unsaved changes asks "Discard your changes?" **(call)**.
- If the element changed in the YAML while the modal was open (the source editor, a collaborator, MCP), Save does not overwrite: the modal says "This element changed while you were editing" and offers **Reload** (keeps the modal, takes the new values) **(call)**.
- Every write keeps the YAML exact: only the changed keys' characters change; new keys go where DG-14 puts them. A failed or ambiguous write changes nothing and shows the reason.

### 5.2a Ids stay put, any lens

- **Stable internal names (follows from the owner's "id read-only").** In process and tree diagrams (and wherever a kind derives an element's id from its title or reference), a changed title or identity would silently rename the id and break arrows, story steps, focus links and comments that point at it. When a save would change a derived id, the save also writes the current id explicitly onto the element (`id: <current>`). That added key is part of the save, so the "only changed keys" rule still holds **(call)**.
- **Lens and story.** Edits are blocked today unless the canvas is in the technical lens at the start of the story (`mayChangeText` in `src/state/diagram-store.ts`), so viewing never changes the file. Edit… shows in every lens and story position; the modal edits the authored element, and an explicit Save is allowed through that guard; nothing else loosens it. The preview draws the current lens **(call)**.
- **Identity pin.** In hosted Atlas, a `ws/` identity resolves through the diagram's pinned component versions. Choosing a component or diagram as identity uses the existing component-link path, which pins its current publication; later updates follow the existing component status and replacement flow. Undo restores the text, and the pin follows the text as it does today **(call: no new pin policy)**.

### 5.3 Tabs (owner: tabs)

Tabs are built from the same dialect definitions as the docked inspector (one source with the validator and schema), but each field gets a designed control and plain copy. Grouping and copy follow RS-24 §"Properties inspector" **(call)**:

| Tab | Holds | Notes |
| --- | --- | --- |
| **Content** | title, subtitle, description, type, a note's text | Empty fields a reference supplies show the reference's value as a placeholder with "From *Engine API*". |
| **Appearance** | icon (with **Choose icon…**, the picker's Icons view), tone, badges (tag input), style classes, emphasis | The icon control shows the actual icon and name. |
| **Reference & links** | identity, links (section 7) | Only elements whose kind has a `ref` show the identity block; every element with links shows the links list. |
| **Layout & visibility** | layout role, zone settings, status, audience (with the export-omission consequence spelled out) | |
| **Technical** | internal name (id) read-only with a copy button (owner), raw reference path, raw icon key | For people who want the exact values; copy keeps them exact. |

A tab with an invalid field shows a marker; fields that do not apply to the element's kind are not shown. Help text uses the plain copy RS-24 proposes, never dialect grammar or roadmap codes.

### 5.4 Preview (owner: node alone)

- The element alone, enlarged, drawn by the **same renderer as the canvas** in the canvas's current lens, updating as fields change **(call: same renderer, so the preview cannot drift from the canvas)**.
- Connection: the arrow between two small stand-ins titled with its From and To nodes, with its label and style.
- Zone: the zone frame with its title, owner, badge and up to three child stand-ins.
- Diagram: its title block and legend preview.
- Below the picture, a one-line identity summary ("Catalog · the organization › Engine API") and the link badges as they will appear.

### 5.5 Connections (owner: From and To can change)

- **From** and **To** are searchable dropdowns of the diagram's nodes (title plus internal name, kind icon). Changing either re-routes the arrow on Save.
- This needs a new exact write for the arrow's endpoints, including the short forms `- a -> b` and `- a -> b: Label`; DG-14 never edited them. The write keeps the form as short as it can.
- The same applies to each kind's connections (sequence messages, process "next" edges, tree cross links, data-model relations), with the endpoint list limited to valid endpoints for that connection.

### 5.6 Diagram tab set

Edit diagram… opens the same modal with Content (title, description), Appearance (style profile and legend options the kind has), Layout (direction, layout mode) and Technical (diagram version, kind, read-only). No identity or links block **(call)**.

## 6. Every diagram kind (owner: all kinds)

The modal's fields come from the kind's definitions, but the **writes do not exist yet** for most kinds: finding an element's lines from its canvas id (`entryOf` in `src/state/entries.ts`), property writes, endpoint writes and delete with its knock-on deletions cover architecture zones, nodes and flows only. Sequence, process, tree and marketecture have one narrow canvas write each (reorder or position); ERD has none. Each other kind therefore needs its own element lookup, property, endpoint and delete writes. This roughly triples the work against an architecture-only first cut; the owner's answer stands (all kinds, one item), delivered kind by kind in this order: architecture, sequence, process, tree, marketecture, data model **(call: order by use)**. The cost was recorded for the owner (section 11). The element names and the "Add" item follow the kind **(call)**:

| Kind | Editable elements (definition) | Add here… offers |
| --- | --- | --- |
| Architecture | node, zone, flow | node (chooser first) |
| Sequence | participant, message, fragment, note | participant |
| Process | lane, phase, step, next edge | step |
| Marketecture | region, tile, caption, badge, arrow | tile |
| Tree | node, cross link | child node |
| Data model (ERD) | schema, entity, column, relation, the organization table | entity |
| Illustration | its parts, as its own editor exposes them | none in the first version; illustrations keep their own editor **(call)** |

Where a kind's element has a `ref` (participants, regions, tiles, lanes, steps, tree nodes, entities, nodes), the identity block shows; where it has none (architecture zones, flows), only links do.

## 7. Identity and links (owner: one identity plus any number of links)

### 7.1 Model

- **Identity**: what the element is. One reference, or none (a custom element). Kinds: **catalog entry**, **reusable component**, **another diagram** (drill-in). This is today's `ref`; its meaning does not change.
- **Links**: what opens from the element. Any number, each to one of: **document** (whole or one section), **diagram**, **story**, **image**, **illustration**, **project**, **product** (once the Products area exists), **web address** (https). Each link may carry a title.

### 7.2 File format

Two options were compared:

| Option | For | Against |
| --- | --- | --- |
| **A. New `links:` list beside `ref`** (recommended) | Additive; every valid file keeps its meaning; one list for all link kinds; titles fit naturally. | `docs` and `href` remain as older single-link keys. |
| B. Let `docs` take a list | No new key. | Changes the meaning and type of an existing key; `docs` is documentation-specific; validators and MCP clients that read `docs` as one string break. |

**Choice (call): A.** Shape, written as short as possible:

```yaml
links:
  - ws/7b1e…#section:auth                       # plain target
  - { to: ws/3d5b…#story:query-path, title: How a query flows }
  - { to: https://help.example.com/engine, title: Engine API help }
```

- A target is `ws/<id>` (any asset), `ws/<id>#section:<heading id>` (a document section, the existing `docs` grammar), `ws/<id>#story:<story id>` (a story of a diagram, new) or an `https://` address.
- When the chooser adds a link to an Atlas asset, it writes the asset's title at that moment as `title`, so readers without access still see what the author meant (section 8.3).
- Existing `docs` and `href` show in the links list as the first entries, labelled "Documentation" and "Link"; removing one removes that key; new links always go to `links` **(call)**. A file is never rewritten just because it was opened.
- Dialect, validator, schema (`pnpm schema:build`), editor completions, `docs/dialect-v1.md`, the MCP `spec_guide` and the `compose_*` tools all learn `links` in the same change (repo rule: keep them aligned). Unknown or unreadable targets are warnings, not errors, like `docs` today.

### 7.3 Choosing (owner: reuse the document picker)

- **Change…** (identity) opens the picker in choose mode limited to catalog, components and diagrams. **Remove** makes the element custom.
- **Add link…** opens the picker with every link kind, plus a **Web address** entry that takes a typed https address. Choosing a diagram offers "whole diagram" or one of its stories, as the document picker already offers story embeds.
- The picker keeps its tree, search, kind filter and preview; it gains the kinds it does not list yet (story as a choice, product later, web address) and uses the shared kind icons (section 9).
- Links can be reordered by drag and removed with ×; the order is the order readers see.

### 7.4 Changing the identity (owner: ask and show differences)

After a new identity is chosen, the modal shows a comparison before returning to the tabs:

```
Change reference to the organization › Engine REST?
                Yours                 From Engine REST
Title     [x]   Engine WebSocket      Engine REST API
Subtitle  [ ]   wss://<tenant>/app    /api/v1/*
Icon      [x]   ⚡ custom             ▤ engine-rest
                              [Back]  [Use Engine REST]
```

- Rows list only fields the person wrote that the new reference also supplies. Ticked = keep mine; unticked = remove my value so the reference supplies it **(call: ticked by default, so nothing typed is lost without a choice)**.
- With nothing to compare, the change applies directly. All of it is still only staged until Save.

## 8. What readers see

### 8.1 Badge on the node (owner)

A small marker in the node's corner shows the kind icons of its links (up to two icons, then "+N"). It renders on the canvas and in the published view; static picture exports (PNG, SVG, PDF, slides) leave it out **(call: a badge that cannot be clicked is noise; flagged in section 11)**.

### 8.2 Node card (owner)

The details card lists identity and links with their kind icons. Clicking a link follows DG-283's rules: an Atlas target opens as an Atlas tab, an outside one in a browser tab, hover shows the preview card with Preview and Open. A **story** link opens the story in present mode (owner).

### 8.3 Locked links (owner: locked, title visible)

- A reader who may not open the target sees the link's **authored title** (from the diagram they can already read), a lock icon and "Not available to you".
- The card never fetches or shows the target's real title, type, folder or summary for such a reader, and a missing target looks the same as an unreadable one. This keeps the server's not-found policy and matches DG-283's "unavailable" card **(call: the owner's wording was "You don't have access"; that sentence would tell the reader the target exists, so the neutral wording is proposed; flagged in section 11)**.
- The published view cannot know the reader, so it shows every link plainly; access is decided when the hosted target opens.

## 9. One icon per kind across Atlas (owner)

- One registry, extending [asset-kinds.ts](../../../../src/managed/asset-kinds.ts), holds the icon of every asset kind (each diagram kind, document, image, illustration, presentation, project, product, component, template) and of the reference-only kinds: catalog entry, story, document section and web address.
- Every place listed by the owner uses it: the picker, the edit modal, the node badge, the reader's node card, the Catalog, the Explorer and the sidebar tree. The picker's `resultIcon` and the media editor's `KIND_ICONS` are replaced by it.
- DG-283 adds asset-type icons to links; both items must use this one registry. Whichever lands first creates it, the other adopts it.
- The icon set is checked once by the design reviewer in light and dark before landing; no new icon artwork is drawn (lucide set) **(call)**.

## 10. Adding a node (owner: chooser first, from right-click on empty canvas)

1. Right-click empty sheet (or inside a zone) › **Add node here…**
2. The picker opens in identity mode with an extra first entry, **Blank node**, for a custom element.
3. The edit modal opens pre-filled from the choice; the Content tab is active.
4. Save inserts the node: in a manual layout at the clicked position; in an automatic layout without a position, under the zone that was clicked or at the top level. Cancel inserts nothing.
5. The internal name is derived from the title and made unique (shown read-only, as for other nodes) **(call)**.

## 11. Open questions for the owner

1. **Locked link wording.** "Not available to you" (neutral, same for missing and forbidden) instead of "You don't have access", to keep the not-found privacy rule. Accept?
2. **Badge in static exports.** Leave the link badge out of PNG, SVG, PDF and slides?
3. **RS-24's docked Properties inspector.** RS-24 (same day) proposes a docked inspector; this concept treats editing as a modal and keeps the dock only until it is removed. Confirm the dock is retired for editing, so RS-24 is revised accordingly by its author.

4. **All kinds at once costs about three times an architecture-first cut** (section 6). The owner chose all kinds in one item; offered again: ship architecture first and the other kinds as later milestones of the same item, landing separately?

Building may start without these answers; each one changes only a small, isolated part, and kinds are built in order anyway.

**Sequencing with DG-283 (call).** Milestones that do not touch links (modal frame, architecture writes, other kinds, Add node here) start now. The link icons, node badge, node card links and locked links start after DG-283 reaches main, reusing its access lookup and icon registry rather than building a second one.

## 12. Acceptance checks

Checked by unit tests (write-back, model) and the hosted browser walk unless noted.

1. In edit mode, right-click on a node, zone and connection in each diagram kind shows **Edit…** first and **Delete…**; in view mode neither shows.
2. Edit… opens the modal with the element's values, the tabs of section 5.3 and the preview; changing the title updates the preview within one frame and changes nothing on the canvas or in the YAML.
3. Save writes one edit: a byte comparison shows only the changed keys' text differs; one undo restores the original text exactly; comments and key order survive.
4. Cancel and Escape with changes ask to discard; after discarding, the YAML is byte-identical.
5. A save after the element changed elsewhere shows the conflict message and does not overwrite.
6. Changing a connection's From and To re-routes it; the arrow keeps its short form where possible (unit tests for each form).
7. Choosing a new identity with typed overrides shows the comparison; ticked values survive, unticked ones are removed and the reference's values show.
8. Adding links of each kind (document section, diagram, story, image, illustration, project, web address) writes `links` as in section 7.2; existing `docs` and `href` show as links and survive untouched unless removed.
9. A file without `links` is byte-identical after opening and closing the modal; every valid file of the compatibility corpus keeps its meaning.
10. Validator, schema, completions, `spec_guide` and MCP `compose_*` accept `links`; an unreadable target is a warning.
11. The node badge and the reader's card show the links with the registry's icons; a story link opens present mode; a locked link shows the authored title, lock and "Not available to you", identical for missing and forbidden targets (server test).
12. Add node here… on the empty sheet and inside a zone: chooser, then modal, then the node appears at the click (manual) or in the zone (automatic); Cancel adds nothing.
13. An element of an expanded component opens read-only with Open component.
14. Delete from the menu and from the footer asks, names the connections that go with it, and is one undo step.
15. The same kind shows the same icon in the picker, modal, badge, card, Catalog, Explorer and sidebar tree (one registry; a unit test fails on a second map).
16. Keyboard: Shift+F10 opens the menu on a focused element; the modal traps focus, tabs are arrow-key operable, Escape behaves as in check 4; screen-reader names on all controls.
17. Phone width: modal full screen, preview strip, all tabs reachable.
18. Design review: screenshots of the modal (each tab), the identity comparison, the picker in identity and link mode, the badge and the card, light and dark, reviewed before landing.
19. Gates: `pnpm gate --full`, the walk steps this item adds, and `pnpm gate --db` for the server lookup behind locked links.

## 13. Left to the builder

Exact pixel sizes within RS-24's tokens, the order of fields inside a tab, how the preview stand-ins look, the badge's corner and size, the internal structure of the modal component, and how the docked inspector and the modal share their form code (they must share definitions; whether they share components is the builder's call).

# Citations

- [Owner interview 2026-10-31](../notes/2026-10-31-owner-interview.md).
- [Research topic](../topic.md).
- [DG-14 inspector and write-back](../../../Roadmap/completed/DG-14-inspector-and-write-back/item.md), [DG-160 reference picker](../../../Roadmap/completed/DG-160-reference-picker-dialog-with/item.md), [DG-202 icon browser](../../../Roadmap/completed/DG-202-icon-browser/item.md), [DG-206 context menu](../../../Roadmap/completed/DG-206-canvas-text-context-menu/item.md), [DG-164 diagram tool set](../../../Roadmap/DG-164-diagram-tool-set-for/item.md), [DG-29 catalog panel](../../../Roadmap/DG-29-catalog-panel-palette/item.md).
- [RS-24 premium workspace design specification](../../RS-24-premium-workspace-design/outputs/design-specification.md).
- [Dialect definitions](../../../../src/spec/dialect/definitions.ts), [reference forms](../../../../src/spec/dialect/ids.ts), [document links](../../../../src/spec/dialect/docs-link.ts), [write-back](../../../../src/spec/dialect/write-back.ts), [form spec](../../../../src/spec/dialect/form-spec.ts).
- [Context actions](../../../../src/interaction/context-actions.ts), [context targets](../../../../src/interaction/context-targets.ts), [details card body](../../../../src/interaction/details-card-body.tsx).
- [Asset kinds](../../../../src/managed/asset-kinds.ts), [reference picker](../../../../src/managed/reference-picker/reference-picker-dialog.tsx), [media editor](../../../../src/document-editor/media-editor.tsx), [inspector pane](../../../../src/panes/inspector-pane.tsx).
