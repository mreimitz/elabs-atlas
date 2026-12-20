/**
 * DG-228 D4: Properties › Template for a story. Pin and Switch template change only the front
 * matter's `template-version:` line (every other byte, comment and line ending kept); the
 * sources are the story's own slides and each shared section's story once; a story whose two
 * sources pin different versions lists each with its own version (acceptance A2), the opening and
 * ending pages follow latest read-only, and only the story's own source offers Pin and Switch.
 * Every panel fixture is first checked against the contract (`StoryTemplatePanel`). Static
 * rendering, no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { managedValidator, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const panelModule = (
  await runnerImport(`${root}scripts/tests/helpers/story-template-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    // The slide renderer's stylesheet is not needed to render the rows as text.
    plugins: [
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  })
).module;
const {
  setTemplateVersion,
  pinnedVersion,
  templateSources,
  switchVersions,
  StoryTemplateRows,
  followsLatest,
  compareBefore,
  comparesAVersion,
  previousPublication,
  readPrevious,
  packagedDesign,
  readPackageVersions,
  PropertiesPanelLoading,
} = panelModule;

const STORY = uuid(7401);
const LINKED = uuid(7402);
const TEMPLATE = uuid(7403);
const pub = (n) => uuid(7410 + n);
const AT = "2026-11-07T09:30:00.000Z";
const ref = (version, n) => ({
  version,
  publicationId: pub(n),
  publicationNumber: n,
  publishedAt: AT,
});

const STORY_TEXT = [
  "---",
  "# The deck for the board",
  "title: Quarterly review",
  "template: house   # the brand",
  "kind: pitch",
  "story:",
  "  sections:",
  `    - link: ws/${LINKED}#se-gov`,
  "      id: in-gov",
  '      title: "Governance"',
  "      exits: {}",
  `    - link: ws/${LINKED}#se-risk`,
  "      id: in-risk",
  '      title: "Risk"',
  "      exits: {}",
  "    - link: lib#se-other",
  "      id: in-key",
  '      title: "A fixture key"',
  "      exits: {}",
  "---",
  "",
  "--- {#s-cover layout=cover}",
  "# Welcome",
  "",
].join("\n");

test("Pin and Switch change only the template-version line", () => {
  const pinned = setTemplateVersion(STORY_TEXT, "1.0.0");
  assert.equal(
    pinned,
    STORY_TEXT.replace(
      "template: house   # the brand\n",
      "template: house   # the brand\ntemplate-version: 1.0.0\n",
    ),
  );
  assert.equal(pinnedVersion(pinned), "1.0.0");
  assert.equal(pinnedVersion(STORY_TEXT), null);
  // Switch replaces the value in place, its comment kept.
  const commented = pinned.replace(
    "template-version: 1.0.0",
    "template-version: 1.0.0  # held for the board",
  );
  assert.equal(
    setTemplateVersion(commented, "1.1.0"),
    commented.replace("1.0.0  #", "1.1.0  #"),
  );
  // Follow latest removes the line and gives back the original bytes.
  assert.equal(setTemplateVersion(pinned, null), STORY_TEXT);
  assert.equal(setTemplateVersion(STORY_TEXT, null), STORY_TEXT);
  // Windows line endings stay Windows line endings.
  const crlf = STORY_TEXT.replace(/\n/g, "\r\n");
  assert.equal(
    setTemplateVersion(crlf, "2.0.0"),
    crlf.replace(
      "template: house   # the brand\r\n",
      "template: house   # the brand\r\ntemplate-version: 2.0.0\r\n",
    ),
  );
  // No front matter, or no template named: nothing to pin.
  const bare = "--- {#s-a}\n# A\n";
  assert.equal(setTemplateVersion(bare, "1.0.0"), bare);
  const untemplated = "---\ntitle: X\n---\n\n--- {#s-a}\n";
  assert.equal(setTemplateVersion(untemplated, "1.0.0"), untemplated);
  // A nested key named template-version is not the story's pin.
  const nested = STORY_TEXT.replace(
    "kind: pitch",
    "kind: pitch\nnotes:\n  template-version: 9.9.9",
  );
  assert.equal(pinnedVersion(nested), null);
  assert.equal(
    setTemplateVersion(nested, "1.0.0"),
    nested.replace(
      "template: house   # the brand\n",
      "template: house   # the brand\ntemplate-version: 1.0.0\n",
    ),
  );
});

test("the sources are the story's own slides, then each linked story once", () => {
  assert.deepEqual(templateSources(STORY_TEXT, STORY), [
    { documentId: STORY, label: "This story's slides", own: true },
    { documentId: LINKED, label: "Governance", own: false },
  ]);
  assert.deepEqual(templateSources("not a story", STORY), [
    { documentId: STORY, label: "This story's slides", own: true },
  ]);
});

test("a shared section without a title is named as a shared section", () => {
  const untitled = STORY_TEXT.replace(
    '      title: "Governance"\n',
    "",
  ).replace('      title: "Risk"\n', '      title: "  "\n');
  assert.doesNotMatch(untitled, /Governance|Risk/);
  assert.deepEqual(templateSources(untitled, STORY), [
    { documentId: STORY, label: "This story's slides", own: true },
    { documentId: LINKED, label: "A shared section", own: false },
  ]);
});

const ownPanel = {
  documentId: STORY,
  template: "house",
  templateDocument: { documentId: TEMPLATE, title: "House brand" },
  mode: "pinned",
  resolved: ref("1.0.0", 1),
  latest: ref("1.2.0", 3),
  step: "minor",
  changes: [
    {
      version: "1.2.0",
      publicationId: pub(3),
      publishedAt: AT,
      step: "minor",
      summary: "A wider quote layout.",
    },
    {
      version: "1.1.0",
      publicationId: pub(2),
      publishedAt: AT,
      step: "minor",
      summary: "",
    },
  ],
  migration: null,
};
const linkedPanel = {
  ...ownPanel,
  documentId: LINKED,
  resolved: ref("1.1.0", 2),
  changes: [ownPanel.changes[0]],
};

const render = (props) =>
  renderToStaticMarkup(
    h(StoryTemplateRows, {
      rows: [
        {
          source: {
            documentId: STORY,
            label: "This story's slides",
            own: true,
          },
          state: { status: "ready", panel: ownPanel },
        },
        {
          source: { documentId: LINKED, label: "Governance", own: false },
          state: { status: "ready", panel: linkedPanel },
        },
      ],
      pinned: "1.0.0",
      canWrite: true,
      onPin() {},
      onCompare() {},
      ...props,
    }),
  );
const rows = (html) => html.split('data-slot="story-template-source"').slice(1);
const visible = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("two sources pinned to different versions each show their own (A2)", () => {
  const validate = managedValidator("StoryTemplatePanel");
  for (const panel of [ownPanel, linkedPanel])
    assert.ok(validate(panel), JSON.stringify(validate.errors));
  const html = render();
  const [own, linked] = rows(html);
  assert.match(own, /data-mode="pinned" data-version="1.0.0"/);
  assert.match(linked, /data-mode="pinned" data-version="1.1.0"/);
  // DG-329: the own row is the one line, its versions short; a shared section reads in full.
  assert.match(visible(own), /Design House brand 1\.0 · pinned to 1\.0/);
  assert.match(visible(linked), /House brand 1\.1/);
  assert.match(visible(own), /Latest is 1\.2, a minor update\./);
  // What changed up to latest: the newest shows, the earlier one waits behind its button (P23).
  // The button holds both its labels in one cell, the one not said hidden, so it keeps one width
  // as it toggles (P30).
  assert.match(
    visible(own),
    /What changed Show 1 earlier change Show fewer changes 1\.2 A wider quote layout\./,
  );
  assert.match(
    own,
    /<span>Show 1 earlier change<\/span><span class="invisible" aria-hidden="true">Show fewer changes<\/span>/,
  );
  assert.doesNotMatch(visible(own), /1\.1 No summary/);
  assert.match(visible(linked), /1\.2 A wider quote layout\./);
  assert.doesNotMatch(visible(linked), /1\.1 No summary/);
  // The opening and ending pages follow latest and cannot be pinned.
  const pages = html
    .split('data-slot="story-template-pages"')[1]
    .split("</li>")[0];
  assert.match(
    visible(pages),
    /Opening and ending pages always follow the latest version, even when the story is pinned\./,
  );
  assert.doesNotMatch(pages, /<button/);
  // Only the story's own source offers Follow latest, Pin and Switch version.
  assert.match(own, /data-slot="story-template-versions"/);
  assert.match(visible(own), /Follow latest Pin 1\.0/);
  assert.match(own, /data-slot="story-template-switch"/);
  assert.doesNotMatch(linked, /story-template-(versions|switch)"/);
  assert.match(visible(linked), /Pinned in its own story\./);
  for (const row of [own, linked])
    assert.match(row, new RegExp(`href="#m/doc/${TEMPLATE}"`));
  assert.match(html, /data-slot="story-template-compare"/);
  // Plain words: no ids or template names in what the panel says.
  assert.doesNotMatch(visible(html), /[0-9a-f]{8}-[0-9a-f]{4}-/);
  assert.doesNotMatch(visible(html), /\bhouse\b/);
});

test("following latest offers Pin; a reader gets no actions; Switch offers each version once", () => {
  const latest = render({ pinned: null });
  const [own] = rows(latest);
  assert.match(own, /data-mode="latest" data-version="1.2.0"/);
  assert.match(visible(own), /following latest/);
  assert.match(visible(own), /Follow latest Pin 1\.2/);
  assert.doesNotMatch(visible(own), /What changed/, "nothing to catch up on");
  const reader = render({ canWrite: false, onCompare: null });
  assert.doesNotMatch(reader, /story-template-(versions|switch|compare)"/);
  assert.match(reader, /data-slot="story-template-open"/);
  assert.deepEqual(switchVersions(ownPanel), ["1.2.0", "1.1.0", "1.0.0"]);
  assert.deepEqual(switchVersions({ ...ownPanel, changes: [] }), [
    "1.2.0",
    "1.0.0",
  ]);
});

test("a source following latest compares the publication before the latest, or nothing", () => {
  const following = { ...ownPanel, mode: "latest", resolved: ref("1.2.0", 3) };
  const previous = { id: pub(2), number: 2 };
  // The story's own slides follow latest when its text pins nothing (whatever the saved head says).
  assert.equal(followsLatest(ownPanel, true, null), true);
  assert.equal(followsLatest(following, true, "1.0.0"), false);
  // A shared section follows latest when its own story pins nothing.
  assert.equal(followsLatest(following, false, "1.0.0"), true);
  assert.equal(followsLatest(linkedPanel, false, null), false);

  assert.deepEqual(compareBefore(ownPanel, true, null, previous), {
    publicationId: pub(2),
    version: null,
  });
  assert.deepEqual(compareBefore(following, false, "1.0.0", previous), {
    publicationId: pub(2),
    version: null,
  });
  // Never latest against latest: with no earlier publication the source has nothing to compare.
  assert.equal(compareBefore(ownPanel, true, null, null), null);
  assert.equal(compareBefore(following, false, null, null), null);
  // DG-329: a pin at the latest, or a section resolved at it, is a version beside itself. It stays
  // a side, so a section beside a story with a real change is drawn as unchanged, but it offers
  // nothing alone.
  const pinAtLatest = compareBefore(
    ownPanel,
    true,
    ownPanel.latest.version,
    previous,
  );
  assert.equal(pinAtLatest?.version, ownPanel.latest.version);
  assert.equal(comparesAVersion(ownPanel, pinAtLatest), false);
  const sectionAtLatest = { ...linkedPanel, resolved: linkedPanel.latest };
  assert.equal(
    comparesAVersion(
      sectionAtLatest,
      compareBefore(sectionAtLatest, false, null, previous),
    ),
    false,
  );
  assert.equal(
    comparesAVersion(ownPanel, compareBefore(ownPanel, true, null, previous)),
    true,
    "a follower's compare shows the newest change",
  );
  assert.equal(
    comparesAVersion(
      ownPanel,
      compareBefore(ownPanel, true, "1.0.0", previous),
    ),
    true,
  );
  // Pinned sources keep their pin: the own slides as the text pins them, a linked one as resolved.
  assert.deepEqual(compareBefore(ownPanel, true, "1.1.0", null), {
    publicationId: pub(2),
    version: "1.1.0",
  });
  assert.deepEqual(compareBefore(linkedPanel, false, null, null), {
    publicationId: pub(2),
    version: "1.1.0",
  });
});

test("the previous publication is the highest numbered below the latest, read page by page", async () => {
  const at = (n) => ({ id: pub(n), number: n });
  assert.deepEqual(previousPublication([at(1), at(4), at(2), at(3)], 4), at(3));
  assert.deepEqual(previousPublication([at(5), at(4)], 4), null);
  assert.equal(previousPublication([], 4), null);

  // Pages in any order: the best so far survives a page without a better one.
  const pages = [
    { items: [at(1), at(6)], nextCursor: "b" },
    { items: [at(3)], nextCursor: "c" },
    { items: [at(2)], nextCursor: null },
  ];
  const calls = [];
  const client = {
    listPublications: async (documentId, options) => {
      calls.push([documentId, options.cursor ?? null, options.limit]);
      return pages[calls.length - 1];
    },
  };
  const signal = new AbortController().signal;
  assert.deepEqual(await readPrevious(client, TEMPLATE, 6, signal), at(3));
  assert.deepEqual(calls, [
    [TEMPLATE, null, 100],
    [TEMPLATE, "b", 100],
    [TEMPLATE, "c", 100],
  ]);
  // The one right before the latest ends the reading early.
  calls.length = 0;
  assert.deepEqual(await readPrevious(client, TEMPLATE, 2, signal), at(1));
  assert.equal(calls.length, 1);
  // A template with only its latest publication has no previous one.
  const lone = {
    listPublications: async () => ({ items: [at(1)], nextCursor: null }),
  };
  assert.equal(await readPrevious(lone, TEMPLATE, 1, signal), null);
});

// DG-329: Properties › Design, on what the design list adds to the own row.
const designData = {
  themes: [{ name: "corporate", label: "Corporate" }],
  themeSummaries: [
    { name: "corporate", isDefault: true, versions: [{ version: "1.2.0" }] },
  ],
  storyDesigns: [
    {
      name: "corporate",
      label: "Corporate",
      version: "1.4.0",
      theme: "corporate",
      isDefault: true,
      versions: [],
      model: { layouts: [] },
    },
    {
      name: "second",
      label: "Second",
      version: "2.0.0",
      theme: "corporate",
      isDefault: false,
      versions: [],
      model: { layouts: [] },
    },
  ],
  documentDesigns: [],
  owners: [{ person: { id: "p1", name: "Dana Reed" }, scope: "All designs" }],
  changes: [],
};
const ownRow = (state) => ({
  source: { documentId: STORY, label: "This story's slides", own: true },
  state,
});
const renderOwn = (named, state, props = {}) =>
  renderToStaticMarkup(
    h(StoryTemplateRows, {
      rows: [ownRow(state)],
      pinned: null,
      canWrite: true,
      onPin() {},
      onCompare: null,
      design: {
        named,
        designs: {
          status: "ready",
          hosted: { data: designData, entries: new Map(), absent: false },
        },
        onRetry() {},
        onSwitch() {},
        readOnlyNote: "Only the story’s editors can change its design.",
      },
      ...props,
    }),
  );
const line = (html) =>
  visible(
    html
      .split("data-design-line")[1]
      .split("</p>")[0]
      .replace(/^[^>]*>/, ""),
  )
    .replace(/\s+·/g, " ·")
    .trim();

test("the one line: design, its theme, following or pinned; no control pins the theme", () => {
  const html = renderOwn("corporate", {
    status: "ready",
    panel: {
      ...ownPanel,
      template: "corporate",
      templateDocument: { documentId: TEMPLATE, title: "Corporate" },
      latest: { ...ownPanel.latest, version: "1.4.0" },
    },
  });
  assert.equal(
    line(html),
    "Design Corporate 1.4 · Theme Corporate 1.2 · following latest",
  );
  // The only radios are the design's own two; its theme's version is never offered to pin.
  assert.equal(html.match(/role="radio"/g).length, 2);
  assert.match(visible(html), /Follow latest Pin 1\.4/);
  assert.doesNotMatch(visible(html), /Pin 1\.2/);
  const pinned = renderOwn(
    "corporate",
    {
      status: "ready",
      panel: {
        ...ownPanel,
        template: "corporate",
        templateDocument: { documentId: TEMPLATE, title: "Corporate" },
      },
    },
    { pinned: "1.0.0" },
  );
  assert.equal(
    line(pinned),
    "Design Corporate 1.0 · Theme Corporate 1.2 · pinned to 1.0",
  );
});

test("a story without template: says it uses the default, and offers no Pin", () => {
  const html = renderOwn(null, { status: "unnamed" });
  assert.equal(
    line(html),
    "Design Corporate 1.4 · Theme Corporate 1.2 · following latest",
  );
  assert.match(html, /data-slot="design-default-note"/);
  assert.match(visible(html), /Uses the default design/);
  assert.doesNotMatch(html, /story-template-versions/);
  assert.match(html, /data-slot="design-switch"/);
});

test("the block's states: restricted names the people to ask, a conflict overwrites nothing, read-only has no controls", () => {
  const restricted = renderOwn("secret", {
    status: "failed",
    message: "Forbidden",
  });
  assert.match(restricted, /data-design-state="restricted"/);
  assert.match(
    visible(restricted),
    /The design secret is not available to you/,
  );
  const conflict = renderOwn(
    "house",
    { status: "ready", panel: ownPanel },
    { pinned: "9.9.9" },
  );
  assert.match(conflict, /data-design-state="conflict"/);
  assert.match(
    visible(conflict),
    /asks for 9\.9\.9; the latest is 1\.2\. Nothing has been changed\./,
  );
  assert.match(conflict, /data-version="9\.9\.9"/);
  const reader = renderOwn(
    "corporate",
    { status: "failed", message: "x" },
    { canWrite: false },
  );
  assert.match(reader, /data-design-state="read-only"/);
  assert.doesNotMatch(reader, /story-template-versions|design-switch/);
  assert.match(
    visible(reader),
    /Only the story’s editors can change its design\./,
  );
  const loading = renderOwn(
    "corporate",
    { status: "loading" },
    {
      design: {
        named: "corporate",
        designs: { status: "loading" },
        onRetry() {},
        onSwitch() {},
        readOnlyNote: "",
      },
    },
  );
  assert.match(loading, /data-design-state="loading"/);
  const failed = renderOwn(
    "corporate",
    { status: "failed", message: "It broke" },
    {
      design: {
        named: "corporate",
        designs: { status: "failed" },
        onRetry() {},
        onSwitch() {},
        readOnlyNote: "",
      },
    },
  );
  assert.match(failed, /data-design-state="error"/);
  assert.match(
    visible(failed),
    /The design could not be loaded It broke Try again/,
  );
});

// DG-547: the design of a theme package is pinned by the package's version.
const packages = [
  {
    documentId: uuid(7490),
    name: "corporate",
    label: "Corporate",
    version: "1.2.0",
    publicationId: uuid(7491),
    members: [
      {
        documentId: TEMPLATE,
        kind: "story-template",
        name: "corporate",
        version: "1.4.0",
        publicationId: pub(3),
      },
    ],
  },
];
const packageHistory = {
  all: true,
  versions: [
    { version: "1.2.0", designs: { corporate: "1.4.0" } },
    { version: "1.1.0", designs: { corporate: "1.3.0" } },
    { version: "1.0.0", designs: { corporate: "1.3.0" } },
    { version: "1.0.0-pinned.1", designs: { corporate: "1.0.0" } },
    { version: "0.9.0", designs: { other: "1.0.0" } },
  ],
};
const storyNaming = (...lines) =>
  ["---", "template: corporate", ...lines, "---", "", "--- {#s-a}", ""].join(
    "\n",
  );
const packagedIn = (text, read = packageHistory, data = {}) =>
  packagedDesign(text, "story", { ...designData, packages, ...data }, read);

test("DG-547: a design's theme package: what Pin writes, what the pin holds, what is missing", () => {
  const follows = packagedIn(storyNaming(), null);
  assert.deepEqual(follows, {
    latest: "1.2.0",
    pinned: null,
    versions: [],
    design: null,
    missing: false,
    pending: false,
  });
  const held = packagedIn(storyNaming("package-version: 1.1.0"));
  assert.equal(held.design, "1.3.0", "the design's version in that package");
  // Only versions that hold the design, and none the move to packages made for older pins.
  assert.deepEqual(held.versions, ["1.2.0", "1.1.0", "1.0.0"]);
  assert.equal(
    packagedIn(storyNaming("package-version: 1.1.0"), null).pending,
    true,
  );
  assert.equal(
    packagedIn(storyNaming("package-version: 1.2.0"), null).design,
    "1.4.0",
    "the latest is known before the history is read",
  );
  const moved = packagedIn(storyNaming("package-version: 1.0.0-pinned.1"));
  assert.equal(moved.design, "1.0.0");
  assert.ok(moved.versions.includes("1.0.0-pinned.1"), "its own pin is shown");
  for (const gone of ["9.9.9", "0.9.0"]) {
    const text = storyNaming(`package-version: ${gone}`);
    assert.equal(packagedIn(text).missing, true, gone);
    assert.equal(
      packagedIn(text, { ...packageHistory, all: false }).missing,
      false,
      "an older version may lie past the ones read",
    );
  }
  // A design in no package keeps its own pin; the server ignores a package pin there.
  const alone = storyNaming("package-version: 1.1.0");
  assert.equal(packagedIn(alone, null, { packages: [] }), null);
  assert.equal(packagedDesign(alone, "story", null, null).pinned, "1.1.0");
});

test("DG-547: the block of a packaged design pins the package and says which number is which", () => {
  const panel = {
    ...ownPanel,
    template: "corporate",
    templateDocument: { documentId: TEMPLATE, title: "Corporate" },
    latest: { ...ownPanel.latest, version: "1.4.0" },
  };
  const at = (text, pinned = null) =>
    renderOwn(
      "corporate",
      { status: "ready", panel },
      {
        pinned,
        design: {
          named: "corporate",
          designs: {
            status: "ready",
            hosted: { data: designData, entries: new Map(), absent: false },
          },
          onRetry() {},
          onSwitch() {},
          readOnlyNote: "",
          packaged: packagedIn(text),
        },
      },
    );
  const follows = at(storyNaming());
  assert.match(line(follows), /^Design Corporate 1\.4 .* following latest$/);
  assert.match(visible(follows), /Follow latest Pin package 1\.2/);
  const held = at(storyNaming("package-version: 1.1.0"), "1.1.0");
  assert.match(held, /data-mode="pinned" data-version="1.3.0"/);
  assert.match(line(held), /^Design Corporate 1\.3 .* pinned to package 1\.1$/);
  assert.match(visible(held), /Latest is package 1\.2\./);
  assert.match(visible(held), /Follow latest Pin package 1\.1/);
  assert.match(held, /data-slot="story-template-switch"/);
  // A pin written before packages still reads as the design's own version.
  const own = at(storyNaming("template-version: 1.0.0"), "1.0.0");
  assert.match(line(own), /^Design Corporate 1\.0 .* pinned to 1\.0$/);
  const gone = at(storyNaming("package-version: 9.9.9"), "9.9.9");
  assert.match(gone, /data-design-state="conflict"/);
  assert.match(visible(gone), /asks for 9\.9\.9; the latest is 1\.2\./);
  assert.match(visible(gone), /Follow latest Pin package 1\.2/);
});

test("DG-547: the package's versions are read newest first, with the designs each holds", async () => {
  const yaml = {
    [pub(1)]:
      "package: corporate\nversion: 1.0.0\ntheme: corporate\nstory-designs:\n  corporate: 1.3.0\n",
    [pub(2)]:
      "package: corporate\nversion: 1.1.0\ntheme: corporate\nstory-designs:\n  corporate: 1.4.0\ndocument-designs:\n  report: 2.0.0\n",
  };
  const client = {
    listPublications: async () => ({
      items: [
        { id: pub(1), number: 1 },
        { id: pub(2), number: 2 },
      ],
    }),
    getPublicationSnapshot: async (id) => ({
      snapshot: { root: { yaml: yaml[id] } },
    }),
  };
  const { signal } = new AbortController();
  assert.deepEqual(
    await readPackageVersions(client, uuid(7490), "story", signal),
    {
      versions: [
        { version: "1.1.0", designs: { corporate: "1.4.0" } },
        { version: "1.0.0", designs: { corporate: "1.3.0" } },
      ],
      all: true,
    },
  );
  assert.deepEqual(
    (await readPackageVersions(client, uuid(7490), "document", signal))
      .versions[0].designs,
    { report: "2.0.0" },
  );
});

// DG-611: with the design cards above, the block says only what the cards do not.
const hiddenDesign = (named, readOnlyNote = "") => ({
  named,
  designs: {
    status: "ready",
    hosted: { data: designData, entries: new Map(), absent: false },
  },
  onRetry() {},
  onSwitch() {},
  readOnlyNote,
  hideChoice: true,
});

test("with the cards above, the line holds only version, theme and pin mode", () => {
  const state = {
    status: "ready",
    panel: {
      ...ownPanel,
      template: "corporate",
      templateDocument: { documentId: TEMPLATE, title: "Corporate" },
      latest: { ...ownPanel.latest, version: "1.4.0" },
    },
  };
  const html = renderOwn("corporate", state, {
    design: hiddenDesign("corporate"),
  });
  assert.equal(
    line(html),
    "Version 1.4 · Theme Corporate 1.2 · following latest",
  );
  assert.doesNotMatch(line(html), /Design/);
  // The design's stored title above the line is not drawn either: its name is on the card.
  assert.doesNotMatch(html, /House brand/);
  const pinned = renderOwn("corporate", state, {
    design: hiddenDesign("corporate"),
    pinned: "1.0.0",
  });
  assert.equal(
    line(pinned),
    "Version 1.0 · Theme Corporate 1.2 · pinned to 1.0",
  );
});

test("with the cards above, a read-only block does not repeat the reason the cards give", () => {
  const html = renderOwn(
    "corporate",
    { status: "failed", message: "x" },
    {
      canWrite: false,
      design: hiddenDesign(
        "corporate",
        "Only the story’s editors can change its design.",
      ),
    },
  );
  assert.match(html, /data-design-state="read-only"/);
  assert.doesNotMatch(html, /design-read-only/);
  assert.doesNotMatch(visible(html), /Only the story’s editors/);
});

test("with the cards above, a conflict keeps its notice and the line says the version is missing", () => {
  const html = renderOwn(
    "house",
    { status: "ready", panel: ownPanel },
    { pinned: "9.9.9", design: hiddenDesign("house") },
  );
  // No slot above the cards is mounted here, so the notice stays in its block.
  assert.match(html, /data-slot="design-conflict"/);
  assert.match(line(html), /version 9\.9\.9 not found$/);
  assert.doesNotMatch(line(html), /Design|9\.9\.9 ·/);
});

test("with the cards above, a person who can read no design is still told who to ask", () => {
  const html = renderOwn(
    null,
    { status: "unnamed" },
    {
      design: {
        ...hiddenDesign(null),
        designs: {
          status: "ready",
          hosted: {
            data: { ...designData, storyDesigns: [], documentDesigns: [] },
            entries: new Map(),
            absent: false,
          },
        },
      },
    },
  );
  assert.match(html, /data-slot="design-none-ask"/);
  assert.match(visible(html), /Ask someone who manages designs\./);
  // The cards say none matches; no second "none" alert repeats it.
  assert.doesNotMatch(html, /data-slot="design-none"/);
});

test("with the cards above, readable designs and none named send no one to ask, even with no readable default", () => {
  // The cards offer the readable designs; they are the way forward. Neither story design is
  // the default here, so nothing named resolves to nothing known.
  const html = renderOwn(
    null,
    { status: "unnamed" },
    {
      design: {
        ...hiddenDesign(null),
        designs: {
          status: "ready",
          hosted: {
            data: {
              ...designData,
              storyDesigns: designData.storyDesigns.map((design) => ({
                ...design,
                isDefault: false,
              })),
            },
            entries: new Map(),
            absent: false,
          },
        },
      },
    },
  );
  assert.ok(designData.storyDesigns.length > 0);
  assert.doesNotMatch(html, /data-slot="design-none-ask"/);
  assert.doesNotMatch(visible(html), /Ask someone/);
  assert.doesNotMatch(html, /data-slot="design-none"/);
});

test("with the cards above, the loading block draws the reduced shape", () => {
  const loadingDesign = (hideChoice) => ({
    named: null,
    designs: { status: "loading" },
    onRetry() {},
    onSwitch() {},
    readOnlyNote: "Only the story’s editors can change its design.",
    hideChoice,
  });
  const reduced = visible(
    renderOwn(null, { status: "loading" }, { design: loadingDesign(true) }),
  );
  assert.doesNotMatch(reduced, /Choose a design|Switch design/);
  assert.doesNotMatch(reduced, /Uses the default design/);
  assert.doesNotMatch(reduced, /Only the story’s editors/);
  // Without the cards the same block still offers the picker and the default note.
  const full = visible(
    renderOwn(null, { status: "loading" }, { design: loadingDesign(false) }),
  );
  assert.match(full, /Choose a design/);
});

test("the dialog's loading fallback for a diagram draws no theme picker when the cards choose", () => {
  const loading = (hideChoice) =>
    visible(
      renderToStaticMarkup(
        h(PropertiesPanelLoading, {
          kind: "diagram",
          text: "---\ntheme: corporate\n---\n",
          readOnly: false,
          editing: true,
          hideChoice,
        }),
      ),
    );
  const reduced = loading(true);
  assert.doesNotMatch(reduced, /Switch theme|Choose a theme/);
  // The status rows stay: the theme's host line is still drawn.
  assert.match(reduced, /Theme/);
  // Without the cards above, the same fallback keeps the picker's place.
  assert.match(loading(false), /Switch theme/);
});
