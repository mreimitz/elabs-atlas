// DG-665: a person's card is titled with their name, so its line never says the name again.
// This finds every place in src/ that gives a card its line, and evaluates each line with the
// module's own labels and imports: a copy of the line's source is exported from the module that
// holds it, and run with a person whose name is easy to spot. A new place (or a new wrapper
// around the button) fails until it is listed in FILES with the data its line reads.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of [
  "Element",
  "Node",
  "MutationObserver",
  "KeyboardEvent",
  "Event",
  "CustomEvent",
  "localStorage",
])
  globalThis[name] = window[name];
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS = { escape: (value) => value };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
after(() => window.close());

const NAME = "Zora Quill";
const AT = "2026-10-02T12:00:00Z";
const person = {
  id: "s1",
  subjectId: "s1",
  name: NAME,
  displayName: NAME,
};

/**
 * The components that give a card its line, and the files where the name means that. A file
 * anywhere that imports from `design-shared` means the wrappers of that module.
 */
const WRAPPERS = {
  PersonButton: /./,
  PersonName: /^src\/design\//,
  PersonLine: /^src\/(design|explorer|managed\/project)\//,
  AuthorFace: /^src\/history\/timeline-entry\.tsx$/,
  PersonRow: /^src\/managed\/publish-folder-dialog\.tsx$/,
};

/**
 * Every file that gives a card its line: how many places it does so, and the data those lines
 * read (one scope, or one per branch worth taking). Everything else a line names comes from the
 * module itself.
 */
const one = (sites, ...scopes) => ({
  sites,
  scopes: scopes.length ? scopes : [{}],
});
const published = { theirs: "3", theirsVersion: "3", conflictBy: {} };
const versions = { versions: 2, ...person };
const coOwner = { ...person, folder: "Platform" };
const FILES = {
  "src/comments/thread-card.tsx": one(1, { thread: { createdAt: AT } }),
  "src/comments/thread-view.tsx": one(1, { entry: { createdAt: AT } }),
  "src/design/artwork-editor.tsx": one(1, published),
  "src/design/design-home.tsx": one(2, { scope: "Themes" }),
  "src/design/design-shared.tsx": one(4, {
    scope: "Themes",
    owner: { scope: "Themes" },
  }),
  "src/design/design-thumbnails.tsx": one(1, { scope: "Themes" }),
  "src/design/document-design-editor.tsx": one(2, published),
  "src/design/story-design-editor.tsx": one(2, published),
  "src/design/system-artwork-page.tsx": one(1),
  "src/design/theme-editor.tsx": one(2, published),
  "src/explorer/explorer-panel.tsx": one(5, {
    person: versions,
    revision: { createdAt: AT },
  }),
  "src/feedback/feedback-lists.tsx": one(2, {
    item: { createdAt: AT },
    settings: { updatedBy: person, updatedAt: AT },
  }),
  "src/feedback/feedback-overlay.tsx": one(1),
  "src/history/compare/compare-header.tsx": one(1, {
    revision: { createdAt: AT },
  }),
  "src/history/timeline-entry.tsx": one(3, {
    entry: { createdAt: AT },
    count: 2,
    oldestAt: AT,
    newestAt: AT,
  }),
  "src/managed/access-dialog.tsx": one(1, {
    self: false,
    named: true,
    noun: "diagram",
    document: { owner: person },
  }),
  "src/managed/access-owner.tsx": one(1, { staged: person }),
  "src/managed/access-people.tsx": one(2, {
    row: { role: "reader", saved: false, inert: true },
    through: "Through “Platform”",
  }),
  "src/managed/admin/bulk-dialogs.tsx": one(1),
  "src/managed/admin/invite-dialog.tsx": one(1),
  // The account's address is what this card says, unless the address is also its name.
  "src/managed/admin/users-panel.tsx": one(
    1,
    { user: { displayName: NAME, email: NAME }, status: "active" },
    { user: { displayName: NAME, email: null }, status: "invited" },
  ),
  "src/managed/design-properties.tsx": one(1, { published: "Jan 1" }),
  "src/managed/document-web/document-hero.tsx": one(1),
  "src/managed/document-web/masthead.tsx": one(1),
  // One scope per kind of row, filled in below from the real sentences.
  "src/managed/home/since-slot.tsx": one(1, { text: undefined }),
  "src/managed/inbox-button.tsx": one(1, { row: undefined }),
  "src/managed/navigation.tsx": one(1, { folder: { name: "Personal" } }),
  "src/managed/product/product-edit.tsx": one(1, { label: "Maintainers" }),
  "src/managed/product/product-page.tsx": one(2, {
    group: { label: "Maintainers" },
  }),
  "src/managed/project/project-page.tsx": one(1),
  "src/managed/project/project-people.tsx": one(4, {
    detail: "Owner",
    application: { createdAt: AT },
    grantCoOwners: new Set(["s1"]),
    owner: person,
    person: { ...person, since: "2026-09-12" },
    isCoOwner: true,
  }),
  "src/managed/project/project-person-dialog.tsx": one(1, {
    person: { ...person, role: "Contributor" },
  }),
  "src/managed/proposals.tsx": one(4, {
    design: undefined,
    coOwner,
    publication: { author: person, approver: person },
  }),
  "src/managed/publish-folder-dialog.tsx": one(8, {
    detail: undefined,
    tag: undefined,
    coOwner,
  }),
  "src/managed/publish-steps.tsx": one(1, { coOwner, again: false }),
  "src/managed/reference-picker/reference-picker-dialog.tsx": one(1, {
    personal: true,
  }),
  "src/managed/trash-view.tsx": one(2, {
    item: { deletedBy: person, owner: person, deletedAt: AT },
  }),
  "src/presence/editing-banner.tsx": one(
    1,
    { kind: "editing", request: undefined, lock: { holder: person } },
    {
      kind: "takeover-request",
      request: { requestedBy: person },
      lock: { holder: person },
    },
  ),
  "src/presence/people-list.tsx": one(1, { editing: true }, { editing: false }),
  "src/reviews/proposal-entry.tsx": one(2, {
    proposal: {
      author: person,
      decisionActor: person,
      createdAt: AT,
      decisionAt: AT,
      status: "approved",
    },
  }),
  "src/settings/announcements-tab.tsx": one(1, {
    item: { createdAt: AT, recipients: 3 },
  }),
  "src/shell/search-modal/result-preview.tsx": one(3, {
    comment: { createdAt: AT },
    entry: { createdAt: AT },
  }),
  "src/story-studio/section-studio.tsx": one(1),
  "src/story-studio/studio-chooser.tsx": one(3),
};

const printer = ts.createPrinter({ removeComments: true });

/** What a name is bound to around `node`: a prop passed on, or a local constant. */
function binding(node, name) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isFunctionLike(at)) {
      const prop = at.parameters.some((parameter) =>
        ts.isObjectBindingPattern(parameter.name)
          ? parameter.name.elements.some((e) => e.name.getText() === name)
          : parameter.name.getText() === name,
      );
      if (prop) return { prop: at.name?.getText() };
    }
    if (ts.isBlock(at))
      for (const statement of at.statements)
        if (ts.isVariableStatement(statement))
          for (const declared of statement.declarationList.declarations)
            if (declared.name.getText() === name)
              return { value: declared.initializer };
  }
  return {};
}

/** The component's own short names for a module's labels (`const L = …LABELS`). */
function aliases(node, expression, data) {
  const found = new Map();
  const visit = (part) => {
    if (ts.isIdentifier(part) && !data.includes(part.text)) {
      const { value } = binding(node, part.text);
      if (value && ts.isIdentifier(value))
        found.set(part.text, `const ${part.text} = ${value.text};`);
    }
    ts.forEachChild(part, visit);
  };
  visit(expression);
  return [...found.values()].join(" ");
}

/** Every place in src/ that gives a card its line. */
function places() {
  const found = [];
  for (const path of globSync("src/**/*.tsx", { cwd: root }).sort()) {
    const file = path.replaceAll("\\", "/");
    const text = readFileSync(`${root}${file}`, "utf8");
    // Another name for the button, or a call without JSX, would not be found below.
    assert.doesNotMatch(
      text,
      /PersonButton as |(createElement|\bh)\(\s*PersonButton/,
      file,
    );
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const print = (node) =>
      printer.printNode(ts.EmitHint.Expression, node, source);
    const visit = (node) => {
      const opens =
        ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);
      const tag = opens ? node.tagName.getText() : "";
      const shared = /from "[^"]*\/design-shared"/.test(text);
      if (WRAPPERS[tag]?.test(file) || (tag in WRAPPERS && shared)) {
        const attributes = node.attributes.properties;
        // A wrapper with no `line` of its own says its `detail`, else its `tag`.
        const given =
          attributes.find((a) => a.name?.getText() === "line") ??
          attributes.find((a) => a.name?.getText() === "detail") ??
          attributes.find((a) => a.name?.getText() === "tag");
        const value = given?.initializer;
        const expression =
          value && ts.isJsxExpression(value) ? value.expression : value;
        found.push({ file, tag, node, expression, print });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

const all = places();

test("every place that gives a card its line is listed here", () => {
  const count = {};
  for (const { file } of all) count[file] = (count[file] ?? 0) + 1;
  assert.deepEqual(
    count,
    Object.fromEntries(
      Object.entries(FILES).map(([file, { sites }]) => [file, sites]),
    ),
  );
});

test("no person's card repeats the name it is titled with", async () => {
  const appended = new Map();
  const evaluated = [];
  for (const place of all) {
    const { file, node, print } = place;
    let { expression } = place;
    // A wrapper's caller that gives nothing says the wrapper's own fallback, listed with it.
    if (!expression) continue;
    const scopes = FILES[file]?.scopes ?? [{}];
    if (ts.isIdentifier(expression) && !(expression.text in scopes[0])) {
      const bound = binding(node, expression.text);
      if ("prop" in bound) {
        assert.ok(
          bound.prop in WRAPPERS,
          `${file}: ${bound.prop} passes a card line on; add it to WRAPPERS`,
        );
        continue;
      }
      expression = bound.value ?? expression;
    }
    const source = print(expression);
    const data = [...new Set(scopes.flatMap((scope) => Object.keys(scope)))];
    const exported = `__cardLine${evaluated.length}`;
    appended.set(
      file,
      `${appended.get(file) ?? ""}\nexport const ${exported} = ({ ${data.join(", ")} }) => { ${aliases(node, expression, data)} return (${source}); };`,
    );
    evaluated.push({ file, source, exported });
  }

  const ENTRY = "virtual:person-card-lines-test";
  const { module } = await runnerImport(ENTRY, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      atlasPack(root),
      {
        name: "card-lines",
        enforce: "pre",
        // Styles are not read here, and this import runs without vite's style pipeline.
        resolveId: (id) =>
          id === ENTRY
            ? `\0${ENTRY}`
            : id.endsWith(".css")
              ? "\0no-style.js"
              : null,
        load: (id) =>
          id === "\0no-style.js"
            ? "export default {};"
            : id === `\0${ENTRY}`
              ? [
                  ...[...appended.keys()].map(
                    (file, n) => `export * as f${n} from "${root}${file}";`,
                  ),
                  `export { inboxRow } from "${root}src/managed/inbox.ts";`,
                  `export { sinceRowText } from "${root}src/managed/home/page-model.ts";`,
                ].join("\n")
              : null,
        transform(code, id) {
          const lines = appended.get(id.slice(root.length));
          return lines ? { code: `${code}\n${lines}`, map: null } : null;
        },
      },
    ],
  });
  const modules = new Map(
    [...appended.keys()].map((file, n) => [file, module[`f${n}`]]),
  );

  // The two surfaces whose line is a sentence composed elsewhere: every kind of row.
  const inboxSource = readFileSync(`${root}src/managed/inbox.ts`, "utf8");
  const events = [
    ...inboxSource
      .slice(inboxSource.indexOf("function documentLine"))
      .split("export function inboxDetail")[0]
      .matchAll(/case "([a-z-]+)":/g),
  ].map((match) => match[1]);
  const rows = events
    .filter((event) => !/^(part-|override-|template-)/.test(event))
    .flatMap((event) =>
      [1, 3].map((count) => ({
        row: module.inboxRow({
          id: "n1",
          event,
          read: false,
          actor: person,
          count,
          createdAt: AT,
          stage: "building",
          version: "1.0",
          document: { documentId: "d1", kind: "diagram", title: "Order flow" },
        }),
      })),
    );
  assert.ok(rows.length > 20, "the inbox's kinds of row");
  const modelSource = readFileSync(
    `${root}src/managed/home/page-model.ts`,
    "utf8",
  );
  const kinds = [
    ...modelSource
      .slice(modelSource.indexOf("export function sinceRowText"))
      .split("export function nothingChangedSince")[0]
      .matchAll(/case "([a-z-]+-[a-z]+)":/g),
  ].map((match) => match[1]);
  assert.ok(kinds.length > 5, "the kinds of Since row");
  const since = kinds.map((kind) => ({
    text: module.sinceRowText(
      {
        kind,
        actor: person,
        at: AT,
        count: 2,
        status: "approved",
        target: { type: "document", id: "d1", title: "Order flow" },
      },
      "Atlas",
      new Date("2026-10-03T12:00:00Z"),
    ),
  }));
  const composed = {
    "src/managed/inbox-button.tsx": rows,
    "src/managed/home/since-slot.tsx": since,
  };

  const repeats = [];
  for (const { file, source, exported } of evaluated)
    for (const scope of composed[file] ?? FILES[file]?.scopes ?? [{}]) {
      const line = modules.get(file)[exported](scope);
      assert.equal(typeof line, "string", `${file}: ${source}`);
      // A capital, or a figure ("3 new comments on …").
      if (line.includes(NAME) || /^[a-z]/.test(line))
        repeats.push(`${file}: ${line}`);
    }
  assert.deepEqual([...new Set(repeats)], []);
});
