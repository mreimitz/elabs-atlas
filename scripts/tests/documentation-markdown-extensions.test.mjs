/**
 * The safe Markdown renderer's optional extensions (DG-140, shared with DG-137). Without
 * extensions the output is byte-identical to the renderer before they existed; a `transform`
 * gets the parsed tree and returns a new one, applied in order; `nodes` draws node types the
 * renderer does not know; a built-in node type keeps its own drawing.
 *
 * The golden lives in `scripts/tests/fixtures/documentation-markdown/plain.txt`, one tag per
 * line; it was captured from the renderer before extensions existed. After an intended change
 * to the renderer's output (or a brand UI update that changes its classes), regenerate it with
 *
 *   UPDATE_GOLDEN=1 node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/documentation-markdown-extensions.test.mjs
 *
 * and review the diff.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const golden = fileURLToPath(
  new URL("./fixtures/documentation-markdown/plain.txt", import.meta.url),
);
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { MarkdownPreview } = await load(
  "src/managed/markdown-document-workspace.tsx",
);

/** Every node type the renderer draws, plus front matter and a directive it does not know. */
const SAMPLE = [
  "---",
  "kind: research",
  "---",
  "# Title *em* **strong** ~~del~~ `code`",
  "",
  "Para with a [link](https://example.com), an [anchor](#steps), a [bad](javascript:x) and line  ",
  "break.",
  "",
  "## Steps",
  "",
  "- one",
  "- [x] done",
  "- [ ] open",
  "",
  "1. first",
  "2. second",
  "",
  "> quoted",
  "",
  "```sh",
  "pnpm check",
  "```",
  "",
  "---",
  "",
  "| A | B |",
  "| - | - |",
  "| 1 | **2** |",
  "",
  "<div>raw</div>",
  "",
  "![alt text](https://x.example/y.png)",
  "",
  ":::guidance",
  "Guide **me**.",
  ":::",
  "",
].join("\n");

const html = (props) =>
  renderToStaticMarkup(createElement(DocumentationMarkdown, props));
const lines = (markup) => `${markup.replace(/></g, ">\n<")}\n`;

test("without extensions the output is byte-identical to the plain renderer", () => {
  const plain = html({ text: SAMPLE });
  if (process.env.UPDATE_GOLDEN === "1") writeFileSync(golden, lines(plain));
  assert.equal(lines(plain), readFileSync(golden, "utf8"));
  assert.equal(html({ text: SAMPLE, extensions: [] }), plain);
  assert.equal(html({ text: SAMPLE, extensions: [{}] }), plain);
  // The document preview passes no extensions unless given some; it draws the prose as a
  // document's (its heading scale, owner request 2026-10-21) and changes nothing else.
  const preview = renderToStaticMarkup(
    createElement(MarkdownPreview, { text: SAMPLE }),
  );
  assert.ok(
    preview.includes(
      plain.replace(
        'data-slot="documentation-prose"',
        'data-slot="documentation-prose" data-variant="document"',
      ),
    ),
    "the preview holds the plain prose",
  );
  assert.equal(
    renderToStaticMarkup(
      createElement(MarkdownPreview, { text: SAMPLE, extensions: [] }),
    ),
    preview,
  );
});

test("transforms run in order on the parsed tree and leave it unchanged", () => {
  const seen = [];
  let parsed;
  const keepHeadings = {
    transform: (tree) => {
      parsed = structuredClone(tree);
      seen.push(tree);
      return {
        ...tree,
        children: tree.children.filter((node) => node.type === "heading"),
      };
    },
  };
  const renameFirst = {
    transform: (tree) => {
      seen.push(tree);
      const [first, ...rest] = tree.children;
      return {
        ...tree,
        children: [
          { ...first, children: [{ type: "text", value: "Renamed" }] },
          ...rest,
        ],
      };
    },
  };
  const out = html({ text: SAMPLE, extensions: [keepHeadings, renameFirst] });
  assert.equal(seen.length, 2);
  assert.ok(
    seen[1].children.every((node) => node.type === "heading"),
    "the second transform gets the first one's tree",
  );
  assert.deepEqual(seen[0], parsed, "the parsed tree is not changed");
  assert.match(out, /<h3[^>]*>Renamed<\/h3>/);
  assert.match(out, /<h4[^>]*>Steps<\/h4>/);
  assert.doesNotMatch(out, /<p/, "only the headings are drawn");
});

test("an unknown node type is drawn through `nodes`, with its drawn children and key", () => {
  const keys = [];
  const callout = {
    transform: (tree) => ({
      ...tree,
      children: tree.children.map((node) =>
        node.type === "containerDirective"
          ? { type: "callout", name: node.name, children: node.children }
          : node,
      ),
    }),
    nodes: {
      callout: (node, children, key) => {
        keys.push(key);
        return createElement(
          "aside",
          { key, "data-callout": node.name },
          children,
        );
      },
    },
  };
  const out = html({ text: SAMPLE, extensions: [callout] });
  assert.match(
    out,
    /<aside data-callout="guidance"><p[^>]*>Guide <strong>me<\/strong>\.<\/p><\/aside>/,
  );
  assert.equal(keys.length, 1);
  assert.equal(typeof keys[0], "number");
  // A type the parser itself produces and the renderer does not know is drawn the same way.
  const direct = html({
    text: SAMPLE,
    extensions: [
      {
        nodes: {
          containerDirective: (node, children, key) =>
            createElement(
              "section",
              { key, "data-direct": node.name },
              children,
            ),
        },
      },
    ],
  });
  assert.match(direct, /<section data-direct="guidance"><p[^>]*>Guide/);
  // A name an object inherits (`constructor`, `toString`) is not a node renderer.
  const inherited = html({
    text: "a",
    extensions: [
      {
        transform: (tree) => ({
          ...tree,
          children: [
            { type: "constructor", children: [{ type: "text", value: "b" }] },
            { type: "toString", value: "c" },
          ],
        }),
        nodes: {},
      },
    ],
  });
  assert.equal(
    inherited,
    '<div data-slot="documentation-prose" class="flex min-w-0 flex-col gap-4 break-words [&amp;_table]:min-w-0 [&amp;_p]:leading-relaxed">bc</div>',
  );
});

test("a built-in node type cannot be overridden", () => {
  const replace = () => createElement("blink", null, "replaced");
  const nodes = Object.fromEntries(
    [
      "root",
      "text",
      "paragraph",
      "heading",
      "strong",
      "emphasis",
      "delete",
      "inlineCode",
      "code",
      "blockquote",
      "list",
      "listItem",
      "link",
      "thematicBreak",
      "break",
      "table",
      "html",
      "image",
      "yaml",
    ].map((type) => [type, replace]),
  );
  const out = html({ text: SAMPLE, extensions: [{ nodes }] });
  assert.equal(lines(out), readFileSync(golden, "utf8"));
  assert.doesNotMatch(out, /replaced/);
});

test("a task item's mark takes the bullet's place, beside its text (owner report 2026-10-18)", () => {
  const out = html({ text: "- [ ] Open milestone\n- [x] Done milestone\n" });
  const items = out.match(/<li[^>]*>.*?<\/li>/gs) ?? [];
  assert.equal(items.length, 2);
  for (const [item, state, label] of [
    [items[0], "open", "Incomplete"],
    [items[1], "done", "Completed"],
  ]) {
    const open = item.match(/^<li[^>]*>/)[0];
    assert.match(open, new RegExp(`data-task="${state}"`));
    // No disc beside the mark, and the mark and the text share one line.
    assert.match(open, /\blist-none\b/);
    assert.match(open, /\bflex\b/);
    assert.match(
      item,
      new RegExp(
        `^<li[^>]*><span role="img" aria-label="${label}"[^>]*>[✓○]</span><div[^>]*><p[^>]*>`,
      ),
    );
  }
});
