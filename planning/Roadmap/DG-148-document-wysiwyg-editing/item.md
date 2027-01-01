---
type: "Roadmap Item"
title: "WYSIWYG document editing with live embeds"
description: "Documents can be edited in WYSIWYG and split mode with live embedded figures and cards, once @elabs-ai/components-editor exposes custom directive views, forwards preview extensions in split mode and supports heading attribute ids."
tags: ["roadmap", "DG-148", "v2", "V2", "documents"]
timestamp: "2026-12-20T10:02:34Z"
status: "blocked"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 13 of 13"
milestone: "Later"
release: "v2"
depends_on: ["DG-139"]
mcp: "n/a: editor UI over existing document calls"
---

# WYSIWYG document editing with live embeds

## Goal

Documents can be edited in WYSIWYG and split mode with live embedded figures and cards, once @elabs-ai/components-editor exposes custom directive views, forwards preview extensions in split mode and supports heading attribute ids.

## Why it matters

Owner decision D30: WYSIWYG follows the source-first release after upstream changes U1–U3 in elabs-components (RS-10 §8).

## Order and dependencies

Delivery order 13 of 13 in the document track (RS-10 §15). Depends on DG-139.

## Notes

Superseded for Atlas by DG-158 (owner decision 2026-10-17, RS-12 D1): Atlas builds its own visual editor now and lifts it into brand-ui later. This item stays as the record of the upstream asks and becomes the lift itself: once the Atlas engine is stable, U1–U3 are sent together with the engine, and Atlas adopts the released package through /update-brand-ui.

Upstream asks, filed in elabs-components, not built here: U1 custom directive views in `MarkdownEditor`; U2 split mode forwards preview `extensions`, `resolveTransclusion` and `resolveWikilink`; U3 heading attribute ids in parse, outline and `scrollToHeading`.

Parked (owner decision 2026-10-14): the rest of the document track is built without this item; it stays open until elabs-components releases U1–U3. Atlas does not patch or fork the package for it. The request below is ready to send to the elabs-components owner; it is sent by the owner, not from this repository.

### Request to elabs-components (ready to send)

> **Subject:** `@elabs-ai/components-editor` — three additions so Atlas can offer WYSIWYG document editing
>
> Atlas (6.0.0 today) is adding Markdown documents that embed live diagrams, stories and catalog cards with container directives such as `::diagram{ref="ws/<uuid>" lens="visual"}`, and that give every heading a stable id such as `## Scope {#s-9fa}`. The source editor with a live preview already works with the public 6.0.0 API (`MarkdownWorkspace` in `source` mode, `MarkdownPreview` with `extensions.directives`, `SlashCommand`, `EditorCompletionProvider`). WYSIWYG and split modes need three changes in the package:
>
> 1. **U1 — custom directive views in `MarkdownEditor`.** A public way to register a React node view per directive name, for example a `directiveViews: Record<string, ComponentType<DirectiveViewProps>>` prop on `MarkdownEditor` and `MarkdownWorkspace`, where the props carry the directive name, attributes, label and children and a way to update attributes. Today an unknown directive renders the "unknown block" chip (`src/markdown-editor/directive-views.tsx`). Round-trip must stay exact: a directive the view does not change serialises byte for byte.
> 2. **U2 — split mode forwards the preview options.** In `MarkdownWorkspace` split mode, pass `extensions`, `resolveTransclusion` and `resolveWikilink` through to the preview pane exactly as `MarkdownPreview` receives them. Today split mode renders a bare preview, so embeds and wikilinks disappear there.
> 3. **U3 — heading attribute ids.** Parse `{#id}` at the end of an ATX heading as the heading's id (not as text), use it in `DocumentOutline` and the outline data, and let `scrollToHeading` accept it; a heading without one keeps today's slug. The attribute must survive a WYSIWYG edit of the heading text.
>
> **Acceptance (what Atlas will test after upgrading):** a document containing `::diagram`, `::story` and `::element` directives and `{#id}` headings opens in WYSIWYG and split mode with Atlas's views rendered live; editing text around them and switching modes leaves every directive line and heading id byte-identical; the outline lists the headings by their ids and clicking one scrolls to it.
>
> **Compatibility:** all three are additive; existing callers see no change. A minor release is enough.

## Milestones

- [ ] Upstream U1–U3 released and adopted through /update-brand-ui
- [ ] WYSIWYG and split modes with live embeds and preserved round-trip

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
