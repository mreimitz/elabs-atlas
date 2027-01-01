/**
 * DG-467: the revision-history preview reads the document design's figures.diagram-frame default
 * itself, as the live preview does, so a revision's diagram embeds without their own frame draw
 * the frame its design chose, never a default of the view around it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: entry } = await runnerImport(
  `${root}scripts/tests/helpers/revision-frame-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);

function Probe() {
  return createElement(
    "output",
    null,
    String(entry.useDiagramFrameDefault() ?? "unset"),
  );
}

test("DG-467: the revision preview provides its own design's frame default, not the view's", () => {
  const text = '---\nkind: note\n---\n# T\n\n::diagram{ref="ws/d1"}\n';
  const outer = (children) =>
    renderToStaticMarkup(
      createElement(
        entry.DiagramFrameDefaultContext.Provider,
        { value: "card" },
        children,
      ),
    );
  // Control: a default set around the view reaches a figure that reads none of its own.
  assert.equal(outer(createElement(Probe)), "<output>card</output>");
  // The revision's own design read decides (nothing read yet here: no default, so the embed's
  // own frame or card); the view's default does not leak in.
  assert.equal(
    outer(
      createElement(entry.RevisionFrameDefault, { text }, createElement(Probe)),
    ),
    "<output>unset</output>",
  );
  const source = readFileSync(`${root}src/managed/revision-body.tsx`, "utf8");
  assert.match(
    source,
    // DG-569: one read of the revision's design gives both its frame default and its artwork;
    // DG-326: on the major the document's approval recorded.
    /const art = useDocumentDesignArt\(\s*text,\s*true,\s*documentId \? \{ documentId \} : null,?\s*\);\s*const diagramFrame = art\?\.diagramFrame \?\? null;/,
  );
  assert.match(
    source,
    // DG-557: an earlier revision's converted charts, and the charts an approval publishes, are
    // provided inside the frame default.
    /<RevisionFrameDefault text=\{revision\.yaml\}>\s*<ConvertedChartsProvider charts=\{charts\}>\s*<ApprovalChartsProvider value=\{approval\}>\s*<MarkdownPreview text=\{body\}/,
  );
});
