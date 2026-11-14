/**
 * GitHub #21: the header the reader draws from a document's front matter (its eyebrow, title and
 * subtitle, DG-249) is shown and typed in place above the visual editor's body. A change rewrites
 * only its front matter key; the body and every other byte stay. A body that writes its own main
 * hero has no such header; a body whose first heading repeats the title keeps that heading as the
 * title. The pane is mounted under jsdom over the editing session's text.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let m;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // The pane asks whether it is on a phone; jsdom answers no media query.
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  React = await import("react");
  client = await import("react-dom/client");
  m = (
    await runnerImport("virtual:document-header-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:document-header-test"
              ? "\0document-header-test"
              : null,
          load: (id) =>
            id === "\0document-header-test"
              ? `export * from "${root}src/managed/document-header.tsx";\n` +
                `export { VisualPane } from "${root}src/managed/markdown-visual-pane.tsx";\n` +
                `export { markdownTextActions, markdownTextStore } from "${root}src/managed/editing/use-managed-editing.ts";`
              : null,
        },
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    })
  ).module;
});

after(() => window?.close());

// The owner's document: a whitepaper whose body opens with a dark band (GitHub #21).
const BODY = [
  ":::band{tone=dark}",
  '::decoration{src="catalog/design/streak" at="dark"}',
  "",
  ":::lead",
  "Data products accelerate outcomes.",
  ":::",
  ":::",
  "",
  "Body text.",
  "",
].join("\n");
const WHITEPAPER = [
  "---",
  "# the cover's fields",
  "kind: doc",
  "design: whitepaper",
  "title: Maximizing Data Value in the Age of AI",
  "subtitle: Data products accelerate outcomes while enhancing governance",
  "category: Data quality and governance",
  "author: Acme",
  "---",
  BODY,
].join("\n");

test("GitHub #21: the header lines of a body without a main hero are the front matter's", () => {
  const header = m.documentHeaderOf(WHITEPAPER, "Draft name");
  assert.equal(header.shown, true);
  assert.equal(header.writable, true);
  assert.deepEqual(header.category, {
    value: "Data quality and governance",
    placeholder: "Add a category",
  });
  // Without a category the reader's eyebrow is the kind's label.
  assert.equal(
    m.documentHeaderOf("---\nkind: research\n---\nText.\n", "N").category
      .placeholder,
    "Research",
  );
  assert.deepEqual(header.title, {
    value: "Maximizing Data Value in the Age of AI",
    placeholder: "Draft name",
  });
  assert.deepEqual(header.subtitle, {
    value: "Data products accelerate outcomes while enhancing governance",
  });
  // A written main hero holds these lines itself.
  const hero = m.documentHeaderOf(
    `---\ntitle: T\n---\n:::hero\n# Own title\n:::\n\nText.\n`,
    "N",
  );
  assert.equal(hero.shown, false);
  // A first `#` heading repeating the title is the title the reader draws.
  const repeated = m.documentHeaderOf(
    `---\ntitle: Same  title\n---\n# Same title\n\nText.\n`,
    "N",
  );
  assert.equal(repeated.shown, true);
  assert.equal(repeated.title, null);
  // No front matter: the name is the title, nothing is written yet.
  const bare = m.documentHeaderOf("Text.\n", "Plain name");
  assert.deepEqual(bare.title, { value: "", placeholder: "Plain name" });
  assert.equal(bare.category.value, "");
});

test("GitHub #21: a header change rewrites only its key; a blank one removes it", () => {
  const retitled = m.withHeaderField(WHITEPAPER, "title", "New title");
  assert.equal(
    retitled,
    WHITEPAPER.replace(
      "title: Maximizing Data Value in the Age of AI",
      "title: New title",
    ),
  );
  const cleared = m.withHeaderField(WHITEPAPER, "subtitle", "  ");
  assert.equal(
    cleared,
    WHITEPAPER.replace(
      "subtitle: Data products accelerate outcomes while enhancing governance\n",
      "",
    ),
  );
  // A line break typed or pasted is a space; a value YAML would misread is quoted.
  const quoted = m.withHeaderField(WHITEPAPER, "category", "Risk:\nhigh ");
  assert.match(quoted, /\ncategory: (["'])Risk: high \1\n/);
  assert.ok(quoted.endsWith(`---\n${BODY}`), "the body stays");
  // A new key goes after the last one; the comment stays.
  const plain = `---\n# kept\nkind: doc\n---\n${BODY}`;
  assert.equal(
    m.withHeaderField(plain, "subtitle", "Sub"),
    `---\n# kept\nkind: doc\nsubtitle: Sub\n---\n${BODY}`,
  );
  // No front matter, or an empty one: the field starts one.
  assert.equal(
    m.withHeaderField("Text.\n", "title", "T"),
    "---\ntitle: T\n---\nText.\n",
  );
  assert.equal(m.withHeaderField("Text.\n", "title", ""), "Text.\n");
  assert.equal(
    m.withHeaderField("---\n---\nText.\n", "title", "T"),
    "---\ntitle: T\n---\nText.\n",
  );
  // A front matter that cannot be rewritten in place is left alone.
  assert.equal(
    m.withHeaderField("---\ntitle: [\n---\nText.\n", "title", "T"),
    null,
  );
});

async function mountPane(text, readOnly = false) {
  m.markdownTextActions.load(text, "ws/header-test");
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  try {
    await React.act(async () => {
      reactRoot.render(
        React.createElement(m.VisualPane, { path: "ws/header-test", readOnly }),
      );
    });
  } catch (error) {
    console.error(error.errors ?? error);
    throw error;
  }
  for (let i = 0; i < 50 && !host.querySelector(".ProseMirror"); i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return { host, unmount: () => React.act(async () => reactRoot.unmount()) };
}

function type(field, value) {
  const set = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  ).set;
  set.call(field, value);
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("GitHub #21: Edit shows the band-opened document's eyebrow, title and subtitle and types them in place", async () => {
  const { host, unmount } = await mountPane(WHITEPAPER);
  const group = host.querySelector('[data-slot="document-header-fields"]');
  assert.ok(group, "the header stands above the body");
  const editorRoot = host.querySelector(
    '[data-slot="atlas-visual-editor-root"]',
  );
  assert.ok(
    group.compareDocumentPosition(editorRoot) &
      window.Node.DOCUMENT_POSITION_FOLLOWING,
    "the header comes before the body",
  );
  const title = host.querySelector('[data-slot="document-header-title"]');
  const subtitle = host.querySelector('[data-slot="document-header-subtitle"]');
  const category = host.querySelector('[data-slot="document-header-category"]');
  assert.equal(title.value, "Maximizing Data Value in the Age of AI");
  assert.equal(
    subtitle.value,
    "Data products accelerate outcomes while enhancing governance",
  );
  assert.equal(category.value, "Data quality and governance");
  assert.equal(title.readOnly, false);
  await React.act(async () => type(title, "Maximizing Data Value"));
  const text = m.markdownTextStore.get().text;
  assert.equal(
    text,
    WHITEPAPER.replace(
      "title: Maximizing Data Value in the Age of AI",
      "title: Maximizing Data Value",
    ),
  );
  assert.equal(
    host.querySelector('[data-slot="document-header-title"]').value,
    "Maximizing Data Value",
  );
  await unmount();
});

test("GitHub #21: a reader's pane shows the header read-only", async () => {
  const { host, unmount } = await mountPane(WHITEPAPER, true);
  const title = host.querySelector('[data-slot="document-header-title"]');
  assert.ok(title);
  assert.equal(title.readOnly, true);
  await unmount();
});
