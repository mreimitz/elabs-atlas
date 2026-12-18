---
type: "Roadmap Item"
title: "Source editor keeps the first typed character"
description: "Typing over selected text in a document's Source editor keeps every typed character, the first one included."
tags: ["roadmap", "DG-577"]
timestamp: "2026-12-18T00:30:00Z"
status: "active"
mcp: "n/a: a fault in the browser's text editor"
---

# Source editor keeps the first typed character

## Goal

Typing over selected text in a document's Source editor keeps every typed character, the first one included.

## Why it matters

Replacing a selected line in the Source editor can lose the first typed character without a sign. For a heading that is the mark that makes it a heading, so the document changes its structure and the author sees it only later.

## Milestones

- [x] The cause is known: the loss is reproduced with the editor setting that selects the text input method on and off, in Chromium; for Firefox and Safari the cause is read from the code (the collapsed selection is the HTML rule in every browser, and the input reading does not depend on the browser), and the check in those real browsers moved to DG-456 (lead decision 2026-12-18)
- [x] Typing over a selection keeps every character in the document Source editor, the diagram YAML editor and the documentation editor
- [x] A hosted browser check selects a line with Shift+Home, types over it and reads the whole new line

## Linked research

No linked research yet.

## Log

- 2026-12-07: Found by a chart walk step of DG-555.
  - To reproduce: open a document, Edit, Source view. On a new line type `# first`, press Shift+Home, type `# second`. The line reads ` second`: the `#` is lost.
  - Seen in headless Chromium driven by Playwright. Not tried by hand or in another browser.
  - Suspected, not proven: `editContext: false` in `EDITOR_OPTIONS` (`src/managed/markdown-document-workspace.tsx`). The chart Source editor does not lose the character. The diagram YAML editor (`src/panes/editor-pane.tsx`) and the documentation editor (`src/documentation/documentation-editor.tsx`) use the same setting and were not tried.
