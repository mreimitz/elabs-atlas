/** DG-91 D4: node --test scripts/tests/create-dialog.test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const starters = await load("src/home/starters.ts");
const {
  BUILT_IN_BLANK,
  KindNotShippedError,
  applyIdentity,
  assertCreatableKind,
  buildText,
  StarterTextError,
  folderAncestors,
  folderTrail,
  folderTree,
  groupStarter,
  initialForBrowse,
  initialForFolder,
  listStarters,
  roleDirectory,
  roleOfFolder,
  starterGroup,
  starterPaths,
  startersInGroup,
  targetPath,
  textFor,
  withoutStarters,
  writeNew,
} = starters;
const { starterBody, starterMeta } = await load(
  "src/workspace/starters-core.ts",
);

/** What the removed `workspaceActions.create` wrote: the text "New diagram" has always produced. */
const todaysNewDiagram = (title) =>
  `diagram: "1"\ntitle: ${JSON.stringify(title)}\n`;
const blankFile = await readFile(
  `${root}/workspace/starters/architecture/blank.yaml`,
  "utf8",
);
const file = (path, extra = {}) => ({
  path,
  title: null,
  kind: path.startsWith("components/") ? "component" : "diagram",
  mtime: 1,
  size: 1,
  hasThumb: false,
  ...extra,
});

test("architecture blank is byte-identical to today's New diagram", () => {
  for (const title of [
    "Orbit AI platform overview",
    'Quote " and \\ backslash',
    "Ünïcode — dash",
    "a: b # c",
  ]) {
    for (const starterText of [blankFile, null]) {
      assert.equal(
        buildText({
          kind: "architecture",
          role: "diagram",
          name: title,
          description: "",
          starterText,
        }),
        todaysNewDiagram(title),
      );
    }
  }
  assert.equal(BUILT_IN_BLANK, todaysNewDiagram("Untitled diagram"));
});

test("a description adds exactly one description line after the title", () => {
  const text = buildText({
    kind: "architecture",
    role: "diagram",
    name: "Lakehouse",
    description: 'How "it" fits\nsecond line',
    starterText: blankFile,
  });
  assert.equal(
    text,
    `${todaysNewDiagram("Lakehouse")}description: ${JSON.stringify('How "it" fits\nsecond line')}\n`,
  );
  const doc = parseDocument(text).toJS();
  assert.equal(doc.diagram, "1");
  assert.equal(doc.kind, undefined);
  assert.equal(doc.description, 'How "it" fits\nsecond line');
});

test("architecture is written as diagram 1 with no kind line", () => {
  const text = buildText({
    kind: "architecture",
    role: "template",
    name: "T",
    description: "d",
    starterText: blankFile,
  });
  assert.match(text, /^diagram: "1"$/m);
  assert.doesNotMatch(text, /^kind:/m);
  assert.doesNotMatch(text, /diagram: "2"/);
});

test("component text carries a component block and matches the component route's shape", () => {
  const text = buildText({
    kind: "architecture",
    role: "component",
    name: "Tenant",
    description: "A tenant.",
    starterText: blankFile,
  });
  const doc = parseDocument(text).toJS();
  assert.equal(doc.title, "Tenant");
  assert.equal(doc.description, "A tenant.");
  assert.deepEqual(doc.component, { description: "A tenant." });
  // Without a description the component falls back to its name (the mock's preview).
  assert.equal(
    parseDocument(
      buildText({
        kind: "architecture",
        role: "component",
        name: "Tenant",
        description: "",
      }),
    ).toJS().component.description,
    "Tenant",
  );
});

test("a starter's own title, description and starter-only flags are replaced, the rest kept", () => {
  const starter = [
    "# keep this comment",
    'diagram: "1"',
    "title: Old title",
    "description: >",
    "  folded old",
    "  description",
    "direction: LR",
    "nodes: []",
    "",
  ].join("\n");
  assert.equal(
    applyIdentity(starter, "New", "Fresh"),
    [
      "# keep this comment",
      'diagram: "1"',
      'title: "New"',
      'description: "Fresh"',
      "direction: LR",
      "nodes: []",
      "",
    ].join("\n"),
  );
  assert.doesNotMatch(applyIdentity(starter, "New", ""), /description/);
  // No title line: one is added after `diagram:`.
  assert.equal(
    applyIdentity('diagram: "1"\nnodes: []\n', "N", ""),
    'diagram: "1"\ntitle: "N"\nnodes: []\n',
  );
});

test("components and templates keep their subfolder; a foreign folder falls back to the base", () => {
  assert.equal(
    targetPath("component", "Tenant", "components/Orbit/SaaS"),
    "components/Orbit/SaaS/tenant.yaml",
  );
  assert.equal(
    targetPath("template", "T", "templates/Demo"),
    "templates/Demo/t.yaml",
  );
  assert.equal(roleDirectory("component", "examples"), "components");
  assert.equal(roleDirectory("template", "components/x"), "templates");
  assert.equal(roleDirectory("diagram", "customers/acme"), "customers/acme");
});

test("the name-to-file-name rule is today's slug, never an overwrite of a blank name", () => {
  assert.equal(
    targetPath("diagram", "Orbit AI platform overview", "examples"),
    "examples/orbit-ai-platform-overview.yaml",
  );
  assert.equal(
    targetPath("diagram", "  Spaced   Out!  ", ""),
    "spaced-out.yaml",
  );
  assert.equal(
    targetPath("diagram", "???", "customers"),
    "customers/diagram.yaml",
  );
  assert.equal(
    targetPath("component", "Tenant", "examples"),
    "components/tenant.yaml",
  );
  assert.equal(
    targetPath("template", "My T", "examples"),
    "templates/my-t.yaml",
  );
  assert.equal(
    targetPath("diagram", "x".repeat(100), "").length,
    60 + ".yaml".length,
  );
});

test("kinds that are not shipped are refused", () => {
  // DG-93 D2b1: marketecture is creatable now; DG-94 P4a: process too; DG-95 E5: erd too;
  // DG-96 T3: tree too, so only a name that is no kind is refused.
  assert.equal(assertCreatableKind("tree"), "tree");
  for (const kind of ["nonsense"]) {
    assert.throws(() => assertCreatableKind(kind), KindNotShippedError);
    assert.throws(
      () =>
        buildText({
          kind,
          role: "diagram",
          name: "X",
          description: "",
          starterText: null,
        }),
      KindNotShippedError,
    );
  }
  assert.equal(assertCreatableKind("architecture"), "architecture");
  assert.throws(() =>
    buildText({
      kind: "architecture",
      role: "diagram",
      name: "  ",
      description: "",
    }),
  );
});

const template = (title, extra = "") =>
  `diagram: "1"\ntitle: ${title}\n${extra}description: About ${title}.\n`;

test("Start from lists the kind's starters then the same-kind templates", () => {
  const list = listStarters("architecture", [
    { path: "templates/b.yaml", text: template("Bravo"), title: "Bravo" },
    {
      path: "starters/architecture/wide.yaml",
      text: '# starter-summary: Wide one\ndiagram: "1"\n',
      title: null,
    },
    { path: "starters/architecture/blank.yaml", text: blankFile, title: null },
    { path: "templates/a.yaml", text: template("Alpha"), title: "Alpha" },
    {
      path: "templates/p.yaml",
      text: template("Proc", "kind: process\n"),
      title: "Proc",
    },
    {
      path: "starters/process/blank.yaml",
      text: 'diagram: "2"\nkind: process\n',
      title: null,
    },
    {
      path: "starters/architecture/pull.yaml",
      text: '# starter-label: Pull from MCP\n# starter-summary: Reads data\ndiagram: "1"\n',
      title: null,
    },
    { path: "templates/broken.yaml", text: null, title: "Broken" },
  ]);
  assert.deepEqual(
    list.map((e) => [e.id, e.label, e.origin]),
    [
      ["blank", "Blank", "starter"],
      ["pull", "Pull from MCP", "starter"],
      ["wide", "Wide", "starter"],
      ["templates/a.yaml", "Alpha", "template"],
      ["templates/b.yaml", "Bravo", "template"],
      ["templates/broken.yaml", "Broken", "template"],
    ],
  );
  assert.equal(
    list[0].description,
    "An empty canvas, ready for its first zone.",
  );
  assert.equal(list[1].description, "Reads data");
  assert.equal(list[3].description, "About Alpha.");
  assert.equal(list[5].unreadable, true);
  assert.equal(list[0].unreadable, false);
});

test("DG-92: Sequence is creatable; its built-in Blank writes diagram 2 + kind sequence and compiles clean", async () => {
  const { checkText } = await load("src/spec/check-text.ts");
  const { ICON_NAMES } = await load("src/icons/icon-names.ts");
  assert.equal(assertCreatableKind("sequence"), "sequence");
  const list = listStarters("sequence", []);
  assert.deepEqual(
    list.map((e) => [e.id, e.builtIn, e.path]),
    [["blank", true, "starters/sequence/blank.yaml"]],
  );
  assert.equal(
    starters.builtInBlankText("sequence"),
    starters.BUILT_IN_SEQUENCE_BLANK,
  );
  const text = buildText({
    kind: "sequence",
    role: "diagram",
    name: "Login",
    description: "Who calls whom",
    starterText: list[0].text,
  });
  assert.match(text, /^diagram: "2"$/m);
  assert.match(text, /^kind: sequence$/m);
  assert.match(text, /^title: "Login"$/m);
  assert.match(text, /^description: "Who calls whom"$/m);
  const checked = checkText(text, ICON_NAMES);
  assert.deepEqual(
    checked.issues,
    [],
    "the built-in sequence blank has no issue",
  );
  assert.ok(checked.sequence, "it compiles through the sequence pipeline");
  assert.equal(checked.spec.edges.length, 2);
  // The skeleton itself, unnamed, is just as clean.
  assert.deepEqual(
    checkText(starters.BUILT_IN_SEQUENCE_BLANK, ICON_NAMES).issues,
    [],
  );
  // A sequence starter file, once there, replaces the built-in one.
  const fromFile = listStarters("sequence", [
    {
      path: "starters/sequence/blank.yaml",
      text: '# starter-label: Blank\ndiagram: "2"\nkind: sequence\ntitle: T\n',
    },
  ]);
  assert.deepEqual(
    fromFile.map((e) => [e.id, e.builtIn]),
    [["blank", false]],
  );
});

test("DG-94: Process is creatable; its built-in Blank writes diagram 2 + kind process and compiles clean", async () => {
  const { checkText } = await load("src/spec/check-text.ts");
  const { ICON_NAMES } = await load("src/icons/icon-names.ts");
  assert.equal(assertCreatableKind("process"), "process");
  const list = listStarters("process", []);
  assert.deepEqual(
    list.map((e) => [e.id, e.builtIn, e.path]),
    [["blank", true, "starters/process/blank.yaml"]],
  );
  assert.equal(list[0].description, "A start, one task and an end.");
  assert.equal(
    starters.builtInBlankText("process"),
    starters.BUILT_IN_PROCESS_BLANK,
  );
  const text = buildText({
    kind: "process",
    role: "diagram",
    name: "Onboarding",
    description: "Who does what",
    starterText: list[0].text,
  });
  assert.match(text, /^diagram: "2"$/m);
  assert.match(text, /^kind: process$/m);
  assert.match(text, /^title: "Onboarding"$/m);
  assert.match(text, /^description: "Who does what"$/m);
  const checked = checkText(text, ICON_NAMES);
  assert.deepEqual(
    checked.issues,
    [],
    "the built-in process blank has no issue",
  );
  assert.ok(checked.process, "it compiles through the process pipeline");
  assert.deepEqual(
    checked.spec.nodes.map((n) => [n.id, n.type, n.data.stepType]),
    [
      ["start", "proc/step", "start"],
      ["task", "proc/step", "task"],
      ["done", "proc/step", "end"],
    ],
  );
  assert.equal(checked.spec.edges.length, 2);
  // The skeleton itself, unnamed, is just as clean.
  assert.deepEqual(
    checkText(starters.BUILT_IN_PROCESS_BLANK, ICON_NAMES).issues,
    [],
  );
  // A process starter file, once there, replaces the built-in one.
  const fromFile = listStarters("process", [
    {
      path: "starters/process/blank.yaml",
      text: '# starter-label: Blank\ndiagram: "2"\nkind: process\ntitle: T\n',
    },
  ]);
  assert.deepEqual(
    fromFile.map((e) => [e.id, e.builtIn]),
    [["blank", false]],
  );
});

// DG-95 E5 refine 2: with no erd starter on disk (deleted, or an older workspace), Create →
// Data model still writes an erd file, from the built-in Blank; with the disk Blank there is
// exactly one Blank, the file.
test("DG-95: Data model without starters on disk writes an erd file from the built-in Blank", async () => {
  const { checkText } = await load("src/spec/check-text.ts");
  const { ICON_NAMES } = await load("src/icons/icon-names.ts");
  assert.equal(assertCreatableKind("erd"), "erd");
  const list = listStarters("erd", []);
  assert.deepEqual(
    list.map((e) => [e.id, e.builtIn, e.path]),
    [["blank", true, "starters/erd/blank.yaml"]],
  );
  assert.equal(starters.builtInBlankText("erd"), starters.BUILT_IN_ERD_BLANK);
  const text = buildText({
    kind: "erd",
    role: "diagram",
    name: "Orders",
    description: "",
    starterText: list[0].text,
  });
  assert.match(text, /^diagram: "2"$/m);
  assert.match(text, /^kind: erd$/m);
  assert.match(text, /^title: "Orders"$/m);
  const checked = checkText(text, ICON_NAMES);
  assert.deepEqual(checked.issues, [], "the built-in erd blank has no issue");
  assert.ok(checked.erd, "it compiles through the ERD pipeline");
  // A Blank picked with no starter text falls back to the same erd text, never architecture.
  const bare = buildText({
    kind: "erd",
    role: "diagram",
    name: "Orders",
    description: "",
    starterText: null,
  });
  assert.match(bare, /^kind: erd$/m);
  // The disk Blank, once there, replaces the built-in one: one Blank, not two.
  const disk = await readFile(
    `${root}/workspace/starters/erd/blank.yaml`,
    "utf8",
  );
  const fromFile = listStarters("erd", [
    { path: "starters/erd/blank.yaml", text: disk },
  ]);
  assert.deepEqual(
    fromFile.map((e) => [e.id, e.builtIn]),
    [["blank", false]],
  );
});

// DG-94: the Process strip says what ships: drag within a lane (P4c) and no lenses.
test("the Process strip names what ships", async () => {
  const source = await readFile(`${root}/src/home/create-dialog.tsx`, "utf8");
  const block = /process: \{[\s\S]*?facts: \[([\s\S]*?)\],/.exec(source)?.[1];
  assert.ok(block, "the process strip is in the dialog");
  assert.match(block, /"Swimlane layered"/);
  assert.match(block, /"Drag within a lane"/);
  assert.doesNotMatch(block, /coming/);
  assert.match(block, /"No lenses"/);
});

// DG-94 P4a refine 1: the refusal names the creatable kinds as a list ("A, B, C and D"), not
// "A and B and C and D".
test("a refused kind names the creatable kinds as one list", async () => {
  assert.equal(
    starters.listText(["Architecture", "Sequence", "Marketecture", "Process"]),
    "Architecture, Sequence, Marketecture and Process",
  );
  assert.equal(starters.listText(["Architecture"]), "Architecture");
  assert.equal(
    starters.listText(["Architecture", "Sequence"]),
    "Architecture and Sequence",
  );
  // The dialog's refusal (its module needs a browser, so read its source) goes through it.
  const source = await readFile(`${root}/src/home/create-dialog.tsx`, "utf8");
  const announce =
    /announceComing: \(label: string\) =>([\s\S]*?)can be created now/.exec(
      source,
    )?.[1];
  assert.ok(announce, "the refusal text is in the dialog");
  assert.match(announce, /listText\(/);
  assert.doesNotMatch(announce, /join\(" and "\)/);
});

test("a missing blank starter file falls back to the built-in text", () => {
  const list = listStarters("architecture", []);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "blank");
  assert.equal(list[0].text, null);
  assert.equal(
    buildText({
      kind: "architecture",
      role: "diagram",
      name: "X",
      description: "",
      starterText: list[0].text,
    }),
    todaysNewDiagram("X"),
  );
});

test("the base starters directory lists Blank and the Deployment starter for architecture", async () => {
  const sources = [];
  for (const name of await readdir(`${root}workspace/starters/architecture`))
    sources.push({
      path: `starters/architecture/${name}`,
      text: await readFile(
        `${root}workspace/starters/architecture/${name}`,
        "utf8",
      ),
    });
  // Every file local mode lists as a diagram (`.yaml` and `.yml`, server/workspace-fs.mjs);
  // the story-template manifest among them is not a diagram template (DG-222).
  for (const name of (await readdir(`${root}workspace/templates`)).filter((n) =>
    /\.ya?ml$/i.test(n),
  ))
    sources.push({
      path: `templates/${name}`,
      text: await readFile(`${root}workspace/templates/${name}`, "utf8"),
    });
  const labels = listStarters("architecture", sources).map((e) => e.label);
  assert.deepEqual(labels, [
    "Blank",
    "Deployment", // DG-236
  ]);
  // A copy of each template keeps its body and takes the entered identity.
  for (const entry of listStarters("architecture", sources).slice(1)) {
    const text = buildText({
      kind: "architecture",
      role: "diagram",
      name: "Mine",
      description: "Mine, described",
      starterText: entry.text,
    });
    const doc = parseDocument(text).toJS();
    assert.equal(doc.title, "Mine");
    assert.equal(doc.description, "Mine, described");
    assert.equal(doc.diagram, "1");
  }
});

test("starter paths are found per kind and hidden from the library tree", () => {
  const files = [
    file("starters/architecture/blank.yaml"),
    file("starters/architecture/nested/x.yaml"),
    file("starters/process/blank.yaml"),
    file("examples/a.yaml"),
  ];
  assert.deepEqual(starterPaths(files, "architecture"), [
    "starters/architecture/blank.yaml",
  ]);
  const tree = {
    folders: ["examples", "starters", "starters/architecture", "customers"],
    files,
  };
  const visible = withoutStarters(tree);
  assert.deepEqual(visible.folders, ["examples", "customers"]);
  assert.deepEqual(
    visible.files.map((f) => f.path),
    ["examples/a.yaml"],
  );
  const plain = { folders: ["examples"], files: [file("examples/a.yaml")] };
  assert.equal(withoutStarters(plain), plain);
  const folders = [
    "components",
    "components/Orbit",
    "components/Orbit/SaaS",
    "templates",
    "templates/Demo",
    "starters",
    "_trash",
    "examples",
    "customers/acme",
  ];
  // One hierarchy, as the sidebar shows it: Diagrams (the root), Components, Templates; never
  // the starters or the trash; a missing `customers` parent is filled in.
  const outline = (nodes) =>
    nodes.map((node) =>
      node.children.length > 0
        ? { [`${node.name}=${node.path}`]: outline(node.children) }
        : `${node.name}=${node.path}`,
    );
  assert.deepEqual(outline(folderTree(folders)), [
    {
      "Diagrams=": [
        { "customers=customers": ["acme=customers/acme"] },
        "examples=examples",
      ],
    },
    {
      "Components=components": [
        { "Orbit=components/Orbit": ["SaaS=components/Orbit/SaaS"] },
      ],
    },
    { "Templates=templates": ["Demo=templates/Demo"] },
  ]);
  // A folder an entry point asked for that the tree does not list yet is offered too.
  assert.deepEqual(outline(folderTree([], ["components/New/Deep"]))[1], {
    "Components=components": [
      { "New=components/New": ["Deep=components/New/Deep"] },
    ],
  });
});

test("the folder decides the role, and reads as the sidebar names it", () => {
  assert.equal(roleOfFolder(""), "diagram");
  assert.equal(roleOfFolder("examples"), "diagram");
  assert.equal(roleOfFolder("components"), "component");
  assert.equal(roleOfFolder("components/Orbit/SaaS"), "component");
  assert.equal(roleOfFolder("templates/Demo"), "template");
  // A folder merely named like a root is not under it.
  assert.equal(roleOfFolder("components-old"), "diagram");
  assert.deepEqual(folderTrail(""), ["Diagrams"]);
  assert.deepEqual(folderTrail("examples"), ["Diagrams", "examples"]);
  assert.deepEqual(folderTrail("components"), ["Components"]);
  assert.deepEqual(folderTrail("components/Orbit/SaaS"), [
    "Components",
    "Orbit",
    "SaaS",
  ]);
  assert.deepEqual(folderTrail("templates/Demo"), ["Templates", "Demo"]);
  assert.deepEqual(folderAncestors(""), []);
  assert.deepEqual(folderAncestors("customers/acme"), ["", "customers"]);
  assert.deepEqual(folderAncestors("components"), []);
  assert.deepEqual(folderAncestors("components/Orbit/SaaS"), [
    "components",
    "components/Orbit",
  ]);
});

test("Start from's groups: Blank, the examples and the templates, filtered by every word", () => {
  const entries = listStarters("architecture", [
    { path: "starters/architecture/blank.yaml", text: 'diagram: "1"\n' },
    {
      path: "starters/architecture/edge.yaml",
      text: '# starter-label: Edge gateway\n# starter-summary: An API edge.\ndiagram: "1"\n',
    },
    {
      path: "templates/orbit-landscape.yaml",
      text: 'diagram: "1"\ntitle: Orbit landscape\ndescription: Where the data lives.\n',
    },
    {
      path: "templates/Customers/acme/acme-lakehouse.yaml",
      text: 'diagram: "1"\ntitle: Acme lakehouse\n',
    },
    {
      path: "templates/Customers/beta.yaml",
      text: 'diagram: "1"\ntitle: Beta stack\n',
    },
    {
      path: "templates/sequence-only.yaml",
      text: 'diagram: "2"\nkind: sequence\ntitle: Not architecture\n',
    },
  ]);
  const labels = (list) => list.map((entry) => entry.label);
  // DG-200: Start from is Blank, Template or Example; each lists its own entries.
  assert.deepEqual(
    entries.map((entry) => starterGroup(entry)),
    ["blank", "example", "template", "template", "template"],
  );
  assert.deepEqual(labels(startersInGroup(entries, "blank")), ["Blank"]);
  assert.deepEqual(labels(startersInGroup(entries, "example")), [
    "Edge gateway",
  ]);
  assert.deepEqual(labels(startersInGroup(entries, "template")), [
    "Acme lakehouse",
    "Beta stack",
    "Orbit landscape",
  ]);
  // Every word must match the label, the description or the path, in any case, within the group.
  assert.deepEqual(labels(startersInGroup(entries, "template", "ACME")), [
    "Acme lakehouse",
  ]);
  assert.deepEqual(
    labels(startersInGroup(entries, "template", "customers beta")),
    ["Beta stack"],
  );
  assert.deepEqual(labels(startersInGroup(entries, "template", "data lives")), [
    "Orbit landscape",
  ]);
  assert.deepEqual(startersInGroup(entries, "template", "edge"), []);
  assert.deepEqual(labels(startersInGroup(entries, "example", "edge")), [
    "Edge gateway",
  ]);
  assert.deepEqual(
    startersInGroup(entries, "example", "nothing like this"),
    [],
  );
  // Choosing a group picks its first entry; Blank is always Blank.
  assert.equal(groupStarter(entries, "blank"), "blank");
  assert.equal(groupStarter(entries, "example"), "edge");
  assert.equal(
    groupStarter(entries, "template"),
    "templates/Customers/acme/acme-lakehouse.yaml",
  );
});

test("a group with nothing readable starts from Blank", () => {
  const entries = listStarters("architecture", [
    { path: "starters/architecture/blank.yaml", text: 'diagram: "1"\n' },
    { path: "templates/broken.yaml", text: null },
  ]);
  assert.deepEqual(
    startersInGroup(entries, "template").map((entry) => entry.unreadable),
    [true],
  );
  // An unreadable template is listed (and refused) but never chosen for the person.
  assert.equal(groupStarter(entries, "template"), "blank");
  // No examples at all (hosted mode's templates are documents, not starters): Blank.
  assert.equal(groupStarter(entries, "example"), "blank");
  assert.equal(groupStarter([], "template"), "blank");
});

test("an entry point's folder preselects the role", () => {
  assert.deepEqual(initialForFolder("customers/acme"), {
    role: "diagram",
    folder: "customers/acme",
  });
  assert.deepEqual(initialForFolder(""), { role: "diagram", folder: "" });
  assert.deepEqual(initialForFolder("components"), {
    role: "component",
    folder: "components",
  });
  assert.deepEqual(initialForFolder("components/Orbit/SaaS"), {
    role: "component",
    folder: "components/Orbit/SaaS",
  });
  assert.deepEqual(initialForFolder("templates/Demo"), {
    role: "template",
    folder: "templates/Demo",
  });
});

// ── One starter, one result (shared with MCP diagram_create) ─────────────────────────────

test("starterBody drops the leading starter metadata and nothing else", () => {
  const file =
    '# starter-label: Two zones\n# starter-summary: Two zones side by side.\n# kept comment\ndiagram: "1"\ntitle: T\ndescription: its own\nnodes: []\n';
  assert.deepEqual(starterMeta(file), {
    label: "Two zones",
    summary: "Two zones side by side.",
  });
  assert.equal(
    starterBody(file, "architecture"),
    '# kept comment\ndiagram: "1"\ntitle: T\ndescription: its own\nnodes: []\n',
  );
  assert.doesNotMatch(starterBody(file, "architecture"), /starter-/);
  // `mcp:` is not a thing: a root key by that name is just a root key.
  assert.match(
    starterBody('diagram: "1"\nmcp: true\n', "architecture"),
    /^mcp: true$/m,
  );
});

test("the shipped blank starter is the plain skeleton through starterBody and the dialog", () => {
  assert.equal(
    starterBody(blankFile, "architecture"),
    todaysNewDiagram("Untitled diagram"),
  );
  assert.doesNotMatch(
    starterBody(blankFile, "architecture"),
    /description|starter-/,
  );
  assert.equal(
    buildText({
      kind: "architecture",
      role: "diagram",
      name: "Same",
      description: "",
      starterText: blankFile,
    }),
    todaysNewDiagram("Same"),
  );
});

test("architecture output is v1 whatever the starter says (dialect:upgrade --kind)", () => {
  const upgraded =
    '# yaml-language-server: $schema=../../schema/arch-diagram.v2.schema.json\ndiagram: "2"\nkind: architecture\ntitle: Landscape\nnodes: []\n';
  const body = starterBody(upgraded, "architecture");
  assert.equal(
    body,
    '# yaml-language-server: $schema=../../schema/arch-diagram.v1.schema.json\ndiagram: "1"\ntitle: Landscape\nnodes: []\n',
  );
  for (const role of ["diagram", "component", "template"]) {
    const text = buildText({
      kind: "architecture",
      role,
      name: "Copy",
      description: "d",
      starterText: upgraded,
    });
    assert.doesNotMatch(text, /diagram: "2"|^kind:|v2\.schema/m, role);
    assert.match(text, /^diagram: "1"$/m, role);
  }
  // Single-quoted and bare spellings too.
  assert.equal(
    starterBody("diagram: 2\nkind: 'architecture'\n", "architecture"),
    'diagram: "1"\n',
  );
});

// ── Writing: once, exclusively, in the role's own directory ───────────────────────────────

const input = (over = {}) => ({
  kind: "architecture",
  role: "diagram",
  name: "Tenant",
  description: "d",
  folder: "",
  starter: listStarters("architecture", [
    { path: "starters/architecture/blank.yaml", text: blankFile },
  ])[0],
  ...over,
});

test("a component is written once through the exclusive create, into its subfolder", async () => {
  const calls = [];
  const io = {
    createUniqueFile: async (folder, stem, text) => {
      calls.push({ folder, stem, text });
      return `${folder}/${stem}.yaml`;
    },
  };
  const path = await writeNew(
    input({ role: "component", folder: "components/Orbit/SaaS" }),
    io,
  );
  assert.equal(path, "components/Orbit/SaaS/tenant.yaml");
  assert.equal(calls.length, 1, "exactly one write");
  assert.equal(
    calls[0].text,
    'diagram: "1"\ntitle: "Tenant"\ndescription: "d"\ncomponent:\n  description: "d"\n',
  );
  await writeNew(input({ role: "template", folder: "templates/Demo" }), io);
  assert.equal(calls[1].folder, "templates/Demo");
  await writeNew(input({ role: "diagram", folder: "customers/acme" }), io);
  assert.equal(calls[2].folder, "customers/acme");
});

test("a failed write surfaces its error and nothing else is attempted", async () => {
  let attempts = 0;
  const io = {
    createUniqueFile: async () => {
      attempts += 1;
      throw new Error("disk full");
    },
  };
  await assert.rejects(
    writeNew(input({ role: "component", folder: "components" }), io),
    /disk full/,
  );
  assert.equal(attempts, 1);
});

test("an unreadable starter is refused with a message about the file, not the name", async () => {
  const broken = listStarters("architecture", [
    { path: "templates/gone.yaml", text: null, title: "Gone" },
  ]).find((e) => e.id === "templates/gone.yaml");
  assert.throws(() => textFor(input({ starter: broken })), StarterTextError);
  assert.throws(() => textFor(input({ starter: broken })), /could not read/);
  let wrote = false;
  await assert.rejects(
    writeNew(input({ starter: broken }), {
      createUniqueFile: async () => (wrote = true),
    }),
    StarterTextError,
  );
  assert.equal(wrote, false);
  // A starter whose YAML is not a mapping blames the starter, and a good one never blames the name.
  const bad = { ...broken, unreadable: false, text: "- just\n- a list\n" };
  assert.throws(
    () => textFor(input({ starter: bad })),
    /not a valid diagram file/,
  );
  assert.doesNotThrow(() =>
    textFor(input({ name: 'Name with "quotes": and # hashes\nand a newline' })),
  );
});

test("the preview text is the written text: textFor feeds both", async () => {
  let written = "";
  await writeNew(input(), {
    createUniqueFile: async (_folder, _stem, text) => (
      (written = text),
      "x.yaml"
    ),
  });
  assert.equal(written, textFor(input()));
});

// ── Refine round 2 ───────────────────────────────────────────────────────────────────────

test("a misfiled starter keeps its real kind: not normalised, not listed under the wrong kind", () => {
  const misfiled =
    '# starter-label: Misfiled\n# yaml-language-server: $schema=../../schema/arch-diagram.v2.schema.json\ndiagram: "2"\nkind: sequence\ntitle: Misfiled\n';
  const body = starterBody(misfiled, "architecture");
  assert.match(body, /^diagram: "2"$/m, "v2 kept");
  assert.match(body, /^kind: sequence$/m, "its kind is still visible");
  assert.doesNotMatch(body, /starter-label/);
  const list = listStarters("architecture", [
    {
      path: "starters/architecture/misfiled.yaml",
      text: misfiled,
      title: null,
    },
    {
      path: "starters/architecture/ok.yaml",
      text: 'diagram: "1"\n',
      title: null,
    },
  ]);
  assert.deepEqual(
    list.map((e) => e.id),
    ["blank", "ok"],
    "the misfiled starter is not offered (blank is the built-in)",
  );
  // The architecture rule still applies to a file that is architecture, bare or spelled out.
  assert.equal(
    starterBody('diagram: "2"\ntitle: T\n', "architecture"),
    'diagram: "1"\ntitle: T\n',
  );
  // Another kind is returned as written apart from the metadata.
  assert.equal(
    starterBody(
      '# starter-label: S\ndiagram: "2"\nkind: sequence\n',
      "sequence",
    ),
    'diagram: "2"\nkind: sequence\n',
  );
});

test("starterBody strips only the leading metadata block and keeps the file's bytes", () => {
  // CRLF stays CRLF.
  assert.equal(
    starterBody(
      '# starter-label: X\r\ndiagram: "2"\r\ntitle: T\r\n',
      "architecture",
    ),
    'diagram: "1"\r\ntitle: T\r\n',
  );
  // A lookalike after the first real line is an ordinary comment and is kept.
  const later = 'diagram: "1"\n# starter-label: not metadata\ntitle: T\n';
  assert.equal(starterBody(later, "architecture"), later);
  // Other leading comments and blank lines in the block are kept; trailing blank lines too.
  const text =
    '# note\n# starter-summary: S\n\n# more\ndiagram: "1"\ntitle: T\n\n\n';
  assert.equal(
    starterBody(text, "architecture"),
    '# note\n\n# more\ndiagram: "1"\ntitle: T\n\n\n',
  );
  // No final newline stays none.
  assert.equal(starterBody('diagram: "1"', "architecture"), 'diagram: "1"');
  // starterMeta reads exactly the lines starterBody removes.
  assert.deepEqual(starterMeta(later), {});
});

test("the Home toolbar preselects the browsed folder for the role it creates", () => {
  assert.deepEqual(
    initialForBrowse("component", "components", "components/Orbit/SaaS"),
    {
      role: "component",
      folder: "components/Orbit/SaaS",
    },
  );
  assert.deepEqual(initialForBrowse("component", "diagrams", "examples"), {
    role: "component",
    folder: "",
  });
  assert.deepEqual(initialForBrowse("diagram", "templates", "templates/Demo"), {
    role: "template",
    folder: "templates/Demo",
  });
  assert.deepEqual(initialForBrowse("diagram", "templates", ""), {
    role: "template",
    folder: "",
  });
  assert.deepEqual(initialForBrowse("diagram", "diagrams", "customers/acme"), {
    role: "diagram",
    folder: "customers/acme",
  });
  // Owner rule (2026-10-05): "Create…" while inside a folder starts in that folder, so inside
  // Components it makes a component there.
  assert.deepEqual(
    initialForBrowse("diagram", "components", "components/Orbit/SaaS"),
    {
      role: "component",
      folder: "components/Orbit/SaaS",
    },
  );
  assert.deepEqual(initialForBrowse("diagram", "components", ""), {
    role: "component",
    folder: "",
  });
  assert.equal(
    roleDirectory(
      "component",
      initialForBrowse("diagram", "components", "").folder,
    ),
    "components",
  );
  assert.deepEqual(initialForBrowse("diagram", "recent", "examples"), {
    role: "diagram",
    folder: "",
  });
  assert.deepEqual(initialForBrowse("diagram", "catalog", "orbit"), {
    role: "diagram",
    folder: "",
  });
});

// DG-93 D2c: the Marketecture strip says what ships: tile reorder and region weights under manual.
test("the Marketecture strip's Draggable line names what ships", async () => {
  const source = await readFile(`${root}/src/home/create-dialog.tsx`, "utf8");
  const block = /marketecture: \{[\s\S]*?facts: \[([\s\S]*?)\],/.exec(
    source,
  )?.[1];
  assert.ok(block, "the marketecture strip is in the dialog");
  assert.match(
    block,
    /"Reorder tiles and resize regions under layout: manual"/,
  );
  assert.doesNotMatch(block, /Nothing yet|coming/);
  assert.doesNotMatch(
    source,
    /Reordering tiles and resizing regions by hand comes next/,
  );
});

// Owner rule (2026-10-05): Catalog's "Create component" is the Create dialog, so a component made
// from an entry can be any kind; the entry's reference and icon go into its component block.
test("a component made from a catalog entry links back to it, in any kind", () => {
  const link = {
    catalog: "catalog/generic/analytics/ai-agent",
    icon: "lucide/bot",
  };
  for (const kind of ["architecture", "marketecture", "sequence", "process"]) {
    const text = buildText({
      kind,
      role: "component",
      name: "AI agent",
      description: "Software that uses a model and tools to carry out tasks.",
      link,
    });
    const doc = parseDocument(text);
    assert.equal(doc.errors.length, 0, kind);
    assert.deepEqual(doc.toJS().component, {
      icon: "lucide/bot",
      catalog: "catalog/generic/analytics/ai-agent",
      description: "Software that uses a model and tools to carry out tasks.",
    });
  }
  // Only a component keeps the link: a diagram or template made with it writes none.
  for (const role of ["diagram", "template"])
    assert.doesNotMatch(
      buildText({
        kind: "architecture",
        role,
        name: "X",
        description: "",
        link,
      }),
      /catalog/,
    );
  // A starter with its own component block gets the link set in it; its own icon stays.
  const own = buildText({
    kind: "architecture",
    role: "component",
    name: "Y",
    description: "",
    starterText:
      'diagram: "1"\ntitle: T\ncomponent:\n  icon: aws/lambda\n  description: Own.\n',
    link,
  });
  assert.deepEqual(parseDocument(own).toJS().component, {
    icon: "aws/lambda",
    description: "Own.",
    catalog: "catalog/generic/analytics/ai-agent",
  });
});
