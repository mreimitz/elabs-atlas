# WYSIWYG document editing with live embeds Update Log

## 2026-12-20

* **Blocked (2026-12-20)**: The three upstream changes this item adopts are still unreleased. Checked read only: `@elabs-ai/components-editor` 6.0.0 (Atlas's pin) and 6.1.0 (newest on the registry) have no custom directive view registration on `MarkdownEditor` or `MarkdownWorkspace` (U1), no `extensions`, `resolveTransclusion` or `resolveWikilink` on `MarkdownWorkspaceProps` for split mode (U2), and no `{#id}` heading attribute parsing; `scrollToHeading` takes a slug only (U3). Atlas does not patch or fork the package (owner decision 2026-10-14). Releasing the item takes the owner's step: sending the ready request in [item.md](item.md) to the elabs-components owner, then adopting the release through `/update-brand-ui`.

## 2026-10-14

* **Initialization**: Created roadmap item [item.md](item.md).
* **Parked (2026-10-14)**: Owner decision: build the rest of the document track (DG-136 to DG-147) without WYSIWYG; this item stays open until elabs-components releases the three upstream changes. The ready-to-send request is in [item.md](item.md) under "Request to elabs-components"; the owner sends it. No Atlas code was changed for this item.
