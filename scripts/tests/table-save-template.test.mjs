/**
 * DG-587: a saved table template in the Create window: the person's own templates beside the
 * shared ones, what a new table takes from one, and the template drawn as a map from its text.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { newTemplateText } from "../../src/spec/table-workbook.mjs";
import { tableTemplate } from "../../src/spec/table-templates.mjs";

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
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { loadTableTemplates, templatesFolderIfAny } = await load(
  "src/managed/document-create-templates.ts",
);
const draft = await load("src/home/create/table-draft.ts");
const { templateHasRows, templateTables } = await load(
  "src/managed/tables/table-template-text.ts",
);

const TASKS = "11111111-1111-4111-8111-111111111111";
const PROJECTS = "22222222-2222-4222-8222-222222222222";
const projects = [
  "table: 1",
  "title: Projects",
  "one: project",
  "columns:",
  "  - { key: name, label: Project, type: text }",
  "views:",
  "  - { id: all, name: All, kind: grid }",
  "",
].join("\n");
const tasks = [
  "table: 1",
  "title: Tasks",
  "one: task",
  "columns:",
  "  - { key: name, label: Task, type: text }",
  `  - { key: project, label: Project, type: link, table: ws/${PROJECTS} }`,
  "views:",
  "  - { id: all, name: All, kind: grid }",
  "",
].join("\n");
const saved = (rows) =>
  newTemplateText({
    title: "Our plan",
    about: "How we plan",
    tables: [
      { id: TASKS, yaml: tasks, rows: rows ? [{ name: "Build" }] : null },
      { id: PROJECTS, yaml: projects, rows: rows ? [{ name: "Atlas" }] : null },
    ],
  });
const own = (id, text, title = "Our plan") => ({ id, title, text });

/** A Templates folder holding `items` (`[{ id, kind, title, text }]`). */
const reader = (items) => ({
  getPublicArea: async () => ({
    value: {
      children: {
        items: [{ id: "templates", slot: "public-templates" }],
        nextCursor: null,
      },
    },
  }),
  listLibrary: async () => ({ items, nextCursor: null }),
  getPublishedDocument: async (id) => {
    const { text } = items.find((item) => item.id === id);
    return { snapshot: { root: { yaml: text }, components: [] } };
  },
});

test("one's own templates come first, and one everybody has too is offered once", async () => {
  const both = saved(false);
  const list = await loadTableTemplates(
    reader([
      { id: "shared", kind: "workbook", title: "Our plan", text: both },
      { id: "single", kind: "table", title: "Projects", text: projects },
      { id: "plain", kind: "doc", title: "Letter", text: "# Letter" },
      {
        id: "owning",
        kind: "workbook",
        title: "In use",
        text: "workbook: 1\ntitle: In use\n",
      },
    ]),
    [],
    async () => [own("mine", saved(true)), own("sent", both)],
  );
  assert.deepEqual(
    list.map(({ id }) => id),
    ["mine", "shared", "single"],
  );
});

test("one's own templates are offered when the shared ones cannot be read, and the other way round", async () => {
  const mine = await loadTableTemplates(
    {
      getPublicArea: async () => {
        throw new Error("Resource was not found.");
      },
    },
    [],
    async () => [own("mine", saved(false))],
  );
  assert.deepEqual(
    mine.map(({ id }) => id),
    ["mine"],
  );
  const shared = await loadTableTemplates(
    reader([
      { id: "single", kind: "table", title: "Projects", text: projects },
    ]),
    [],
    async () => {
      throw new Error("offline");
    },
  );
  assert.deepEqual(
    shared.map(({ id }) => id),
    ["single"],
  );
});

test("several tables start from a saved template under the new name, with its purpose", () => {
  const templates = [own("mine", saved(true))];
  const start = draft.initialTable("template:mine");
  assert.equal(draft.makesWorkbook(start, templates), true);
  assert.equal(draft.hasExamples(start, templates), true);
  const made = draft.readTableMake(
    draft.tableText(start, templates, "Next year").text,
  );
  assert.match(made.workbook, /title: Next year/);
  assert.match(made.workbook, /about: How we plan/);
  assert.deepEqual(made.tables.map(({ key }) => key).sort(), [
    "projects",
    "tasks",
  ]);
  assert.equal(made.withRows, false);
});

test("a saved template of one table makes one table, and says when it has no rows", () => {
  const templates = [
    own(
      "one",
      newTemplateText({
        title: "Our projects",
        tables: [{ id: PROJECTS, yaml: projects, rows: null }],
      }),
    ),
  ];
  const start = draft.initialTable("template:one");
  assert.equal(draft.makesWorkbook(start, templates), false);
  assert.equal(draft.hasExamples(start, templates), false);
  const made = draft.readTableMake(
    draft.tableText(start, templates, "Mine").text,
  );
  assert.equal(made.workbook, null);
  assert.equal(made.tables.length, 1);
  assert.match(made.tables[0].yaml, /title: Mine/);
});

test("a template is drawn from its text: tables, connections and rows", () => {
  const map = templateTables(saved(true));
  assert.deepEqual(
    map.map(({ id, title, rows }) => [id, title, rows]),
    [
      ["tasks", "Tasks", 1],
      ["projects", "Projects", 1],
    ],
  );
  assert.deepEqual(map[0].links, [
    {
      key: "project",
      table: { id: "projects", title: "Projects" },
      unmatched: 0,
    },
  ]);
  assert.equal(templateTables("workbook: 1\ntitle: In use\n"), null);
  assert.equal(templateTables(projects), null);
  assert.equal(templateHasRows(tableTemplate("plan").tables), true);
});

test("no Public area is no Templates folder, any other failure is a failure", async () => {
  const failing = (status) => ({
    getPublicArea: async () => {
      throw Object.assign(new Error("refused"), { status });
    },
  });
  assert.equal(await templatesFolderIfAny(reader([]), []), "templates");
  assert.equal(await templatesFolderIfAny(failing(404), []), null);
  await assert.rejects(templatesFolderIfAny(failing(503), []), /refused/);
});
