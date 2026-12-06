/**
 * DG-140 D4a: the Document step of the Create dialog offers the document kinds and, for the
 * chosen kind, its outline and the readable templates; Create sends the preview's exact text in
 * the unchanged `POST /documents` body. Pure over scripted data: no server, static markup only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  folder,
  respond,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", replace() {} },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/document-create-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

const personal = folder({ name: "Dana's area", ownerIds: [SUBJECT] });
const diagrams = folder({
  name: "Diagrams",
  parentId: personal.id,
});
const templatesFolder = folder({ name: "Templates", slot: "public-templates" });

const SOLUTION = [
  "---",
  "kind: solution-design",
  'title: "{{title}}"',
  "---",
  "",
  "# Context",
  "",
].join("\n");
const template = (id, title, text) => ({ id, title, text });
const TEMPLATES = [
  template("t-sol-b", "Zeta design", SOLUTION),
  template("t-sol-a", "Alpha design", SOLUTION),
  template("t-plain", "Meeting notes", "# {{title}}\n\nNotes.\n"),
  template("t-odd", "Odd kind", "---\nkind: mystery\n---\n# {{title}}\n"),
];

test("the Document step offers six choices, Blank document first", () => {
  assert.equal(ui.DOCUMENT_KIND_CHOICES.length, 6);
  // Blank is selected by default and listed first in the cards.
  const html = renderToStaticMarkup(
    h(ui.DocumentChoicePicker, {
      choice: "blank",
      onChange() {},
      labelId: "kinds",
    }),
  );
  const labels = [...html.matchAll(/data-document-kind="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.equal(labels.length, 6);
  assert.match(html, /role="radiogroup"[^>]*aria-labelledby="kinds"/);
  assert.equal((html.match(/role="radio"/g) ?? []).length, 6);
  assert.equal((html.match(/aria-checked="true"/g) ?? []).length, 1);
  assert.deepEqual(labels, [
    "blank",
    "solution-design",
    "reference-architecture",
    "product-description",
    "research",
    "customer-story",
  ]);
  assert.match(html, /Customer story/);
  assert.match(html, /Blank document/);
  assert.match(html, /Solution design/);
});

test("Start from lists the outline first, then the kind's templates by title", () => {
  const sol = ui.DOCUMENT_KIND_CHOICES.find((c) => c.id === "solution-design");
  const options = ui.documentStartOptions(sol, TEMPLATES);
  assert.deepEqual(
    options.map((o) => [o.id, o.label]),
    [
      ["outline", "Solution design outline"],
      ["t-sol-a", "Alpha design"],
      ["t-sol-b", "Zeta design"],
    ],
  );
  // Kindless and unknown-kind templates are under Blank.
  const blank = ui.documentStartOptions(ui.BLANK_CHOICE, TEMPLATES);
  assert.deepEqual(
    blank.map((o) => [o.id, o.label]),
    [
      ["outline", "Blank document"],
      ["t-plain", "Meeting notes"],
      ["t-odd", "Odd kind"],
    ],
  );
  assert.equal(ui.documentStartOptions(ui.BLANK_CHOICE, [])[0].id, "outline");
});

test("the Start from list renders the selected choice's options with accessible roles", () => {
  const sol = ui.DOCUMENT_KIND_CHOICES.find((c) => c.id === "solution-design");
  const html = renderToStaticMarkup(
    h(ui.DocumentStartFrom, {
      id: "s",
      options: ui.documentStartOptions(sol, TEMPLATES),
      value: "outline",
      loading: false,
      onChange() {},
    }),
  );
  assert.match(html, /role="radiogroup"[^>]*aria-labelledby="s-label"/);
  assert.match(html, /Start from/);
  assert.match(html, /Solution design outline/);
  assert.match(html, /Alpha design/);
  assert.doesNotMatch(html, /Meeting notes/);
  assert.equal((html.match(/role="radio"/g) ?? []).length, 3);
});

test("the created text: an outline equals outlineFor, a template keeps its text with {{title}} filled", () => {
  for (const choice of ui.DOCUMENT_KIND_CHOICES)
    assert.equal(
      ui.documentCreateText(choice.id, "outline", TEMPLATES, "Billing"),
      ui.outlineFor(choice.id, "Billing"),
    );
  assert.equal(
    ui.documentCreateText("solution-design", "t-sol-a", TEMPLATES, "Billing"),
    SOLUTION.replace("{{title}}", "Billing"),
  );
  assert.equal(
    ui.documentCreateText("blank", "t-plain", TEMPLATES, "Billing"),
    "# Billing\n\nNotes.\n",
  );
  // A template of another kind is not reachable from this choice: the outline is written.
  assert.equal(
    ui.documentCreateText("research", "t-sol-a", TEMPLATES, "Billing"),
    ui.outlineFor("research", "Billing"),
  );
});

test("the Blank default is today's text, byte for byte", () => {
  for (const name of ["X", "  Two   words \n", "Untitled"])
    assert.equal(
      ui.documentCreateText("blank", "outline", [], name),
      ui.newDocumentSource(name),
    );
  assert.equal(ui.documentCreateText("blank", "outline", [], "X"), "# X\n");
  assert.deepEqual(ui.documentCreateBody("X", diagrams.id), {
    folderId: diagrams.id,
    title: "X",
    kind: "doc",
    yaml: "# X\n",
    schemaVersion: "1",
    dependencySelections: [],
  });
});

test("the POST body has exactly today's keys; the text is a copy, no template link", () => {
  const text = ui.documentCreateText(
    "solution-design",
    "t-sol-a",
    TEMPLATES,
    "Billing",
  );
  const body = ui.documentCreateBody("Billing", diagrams.id, text);
  assert.deepEqual(Object.keys(body), [
    "folderId",
    "title",
    "kind",
    "yaml",
    "schemaVersion",
    "dependencySelections",
  ]);
  assert.equal(body.yaml, text);
  assert.equal(body.kind, "doc");
  assert.equal(body.schemaVersion, "1");
  assert.deepEqual(body.dependencySelections, []);
});

test("documents.create sends the chosen text, and today's text when none is given", async () => {
  const sent = [];
  ui.configureManaged({
    client: ui.createManagedClient(async (input, init = {}) => {
      const path = new URL(String(input), "http://x").pathname;
      if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
      if (path === "/api/v1/documents" && init.method === "POST") {
        sent.push(JSON.parse(init.body));
        return respond(
          201,
          documentBody({ folderId: diagrams.id, kind: "doc" }),
          {
            ETag: '"1"',
          },
        );
      }
      return respond(200, { items: [], nextCursor: null });
    }),
  });
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personal,
        folders: [diagrams],
        cursor: null,
        createFolder: async () => personal,
      },
    },
  });
  await ui.managedCreateTarget.documents.create({
    name: "X",
    folder: diagrams.id,
  });
  await ui.managedCreateTarget.documents.create({
    name: "Billing",
    folder: diagrams.id,
    text: ui.outlineFor("research", "Billing"),
  });
  assert.equal(sent[0].yaml, "# X\n");
  assert.equal(sent[1].yaml, ui.outlineFor("research", "Billing"));
  assert.deepEqual(Object.keys(sent[1]), Object.keys(sent[0]));
});

function reader({ items, texts, failList = false, known = true }) {
  const calls = { area: 0, library: 0, published: [] };
  return {
    calls,
    getPublicArea: async () => {
      calls.area += 1;
      return {
        value: {
          root: folder({ slot: "public-root" }),
          children: { items: [templatesFolder], nextCursor: null },
        },
      };
    },
    listLibrary: async () => {
      calls.library += 1;
      if (failList) throw new Error("listing failed");
      return { items, nextCursor: null };
    },
    getPublishedDocument: async (id) => {
      calls.published.push(id);
      if (!(id in texts)) throw new Error("unreadable");
      return { snapshot: { root: { yaml: texts[id] } } };
    },
    known,
  };
}

test("the loader reads the Templates folder's doc documents with their text", async () => {
  const items = [
    { id: "a", title: "Alpha", kind: "doc" },
    { id: "d", title: "A diagram", kind: "diagram" },
    { id: "b", title: "Broken", kind: "doc" },
    { id: "c", title: "Gamma", kind: "doc" },
  ];
  const client = reader({ items, texts: { a: "# {{title}}\n", c: SOLUTION } });
  const list = await ui.loadDocumentTemplates(client);
  assert.deepEqual(
    list.map((t) => [t.id, t.title]),
    [
      ["a", "Alpha"],
      ["c", "Gamma"],
    ],
    "diagrams are not templates here and an unreadable one is left out",
  );
  assert.equal(list[1].text, SOLUTION);
  assert.deepEqual(client.calls.published.sort(), ["a", "b", "c"]);
  // The known folder saves the area request.
  const known = reader({ items: [], texts: {} });
  await ui.loadDocumentTemplates(known, [templatesFolder]);
  assert.equal(known.calls.area, 0);
});

// DG-555: the chart Create step offers the Templates folder's charts after its arrangements.
test("the chart loader reads the Templates folder's charts with their text", async () => {
  const items = [
    { id: "a", title: "Alpha", kind: "doc" },
    { id: "k", title: "Delivery chart", kind: "chart" },
    { id: "w", title: "A board", kind: "whiteboard" },
  ];
  const client = reader({
    items,
    texts: { a: "# A\n", k: "chart: 1\n", w: "whiteboard: 1\n" },
  });
  const list = await ui.loadChartTemplates(client);
  assert.deepEqual(list, [
    { id: "k", title: "Delivery chart", text: "chart: 1\n" },
  ]);
});

test("a failed listing throws so the dialog can offer only outlines", async () => {
  await assert.rejects(
    ui.loadDocumentTemplates(reader({ items: [], texts: {}, failList: true })),
    /listing failed/,
  );
  // Through the target: a server error is a rejection, never a half list.
  ui.configureManaged({
    client: ui.createManagedClient(async () => respond(500, {})),
  });
  await assert.rejects(ui.managedCreateTarget.documents.templates());
});

test("with no Templates folder there are no templates", async () => {
  const client = reader({ items: [], texts: {} });
  client.getPublicArea = async () => ({
    value: { root: folder({}), children: { items: [], nextCursor: null } },
  });
  assert.deepEqual(await ui.loadDocumentTemplates(client), []);
});

test("the Document step's words are in CREATE_LABELS", () => {
  assert.equal(ui.CREATE_LABELS.documentStep.startFrom, "Start from");
  assert.equal(
    ui.CREATE_LABELS.documentStep.outline(
      ui.DOCUMENT_KIND_CHOICES.find((c) => c.id === "research"),
    ),
    "Research outline",
  );
  assert.doesNotMatch(
    ui.CREATE_LABELS.documentDescription,
    /with that heading/,
  );
});

test("a template whose header cannot take the name blocks Create instead of keeping {{title}}", () => {
  const broken = template(
    "t-broken",
    "Broken header",
    "---\nkind: solution-design\ntitle: {{title}}\nowner: {unclosed\n---\n\n# Context\n",
  );
  assert.ok(
    ui
      .documentStartOptions(ui.BLANK_CHOICE, [broken])
      .some((o) => o.id === "t-broken"),
  );
  assert.equal(
    ui.documentCreateText("blank", "t-broken", [broken], "Billing"),
    null,
  );
  const preview = ui.documentPreview("blank", "t-broken", [broken], "Billing");
  assert.equal(preview.text, null);
  assert.equal(preview.error, ui.CREATE_LABELS.documentStep.titleRefused);
  assert.match(preview.error, /header could not take the name/);
  // A readable template and the outline are ready.
  assert.equal(
    ui.documentPreview("solution-design", "t-sol-a", TEMPLATES, "Billing")
      .error,
    null,
  );
  assert.equal(
    ui.documentPreview("solution-design", "outline", [broken], "Billing").error,
    null,
  );
});

test("template texts are read at most six at a time, in listing order", async () => {
  const items = Array.from({ length: 25 }, (_, i) => ({
    id: `d${i}`,
    title: `T${String(i).padStart(2, "0")}`,
    kind: "doc",
  }));
  let inFlight = 0;
  let max = 0;
  const client = reader({ items, texts: {} });
  client.getPublishedDocument = async (id) => {
    inFlight += 1;
    max = Math.max(max, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight -= 1;
    if (id === "d3") throw new Error("unreadable");
    return { snapshot: { root: { yaml: `# ${id}\n` } } };
  };
  const list = await ui.loadDocumentTemplates(client, [templatesFolder]);
  assert.ok(max <= 6, `at most 6 in flight, saw ${max}`);
  assert.ok(max > 1, "reads still run in parallel");
  assert.equal(list.length, 24);
  assert.deepEqual(
    list.map((t) => t.id),
    items.map((i) => i.id).filter((id) => id !== "d3"),
  );
});

test("the loading status is outside the radio group", () => {
  const html = renderToStaticMarkup(
    h(ui.DocumentStartFrom, {
      id: "s",
      options: ui.documentStartOptions(ui.BLANK_CHOICE, []),
      value: "outline",
      loading: true,
      onChange() {},
    }),
  );
  const open = html.indexOf('role="radiogroup"');
  const groupStart = html.lastIndexOf("<div", open);
  // The group's own closing tag: the first </div> after the last radio button.
  const groupEnd = html.indexOf("</div>", html.lastIndexOf("</button>"));
  const status = html.indexOf('role="status"');
  assert.ok(status > groupEnd && groupStart >= 0, "status follows the group");
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /Reading templates/);
});

test("a template titled like a design or a kind says in Start from what it holds; its stored title and id stay", () => {
  const whitepaper = template("t-white", "Whitepaper", "# {{title}}\n");
  const options = ui.documentStartOptions(ui.BLANK_CHOICE, [whitepaper]);
  assert.deepEqual(options[1], {
    id: "t-white",
    label: "Whitepaper sample text",
    hint: "A copy of a shared template.",
  });
  assert.equal(whitepaper.title, "Whitepaper");
  // The other kinds with the same clash.
  for (const [kind, title] of [
    ["customer-story", "Customer story"],
    ["solution-design", "Solution design"],
  ]) {
    const choice = ui.DOCUMENT_KIND_CHOICES.find((c) => c.id === kind);
    const text = `---\nkind: ${kind}\n---\n# {{title}}\n`;
    const listed = ui.documentStartOptions(choice, [
      template("t-kind", title, text),
    ]);
    assert.equal(listed[1].label, `${title} sample text`);
  }
});

test("a template named like a design of this tenant says so too; any other title stays its own", () => {
  const titled = (title) =>
    ui.documentStartOptions(
      ui.BLANK_CHOICE,
      [template("t", title, "# {{title}}\n")],
      ["Northwind report"],
    )[1].label;
  assert.equal(titled("Northwind report"), "Northwind report sample text");
  assert.equal(titled("northwind report "), "northwind report sample text");
  assert.equal(titled("Meeting notes"), "Meeting notes");
});
