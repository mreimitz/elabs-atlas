/**
 * DG-547: a document's pages draw the design and the theme of one theme package version. The
 * paged view and the PDF (`loadPrintDesign`), the editor's artwork flags (`loadDocumentDesignArt`)
 * and the cover logo (`loadDocumentCoverMark`) read the same version, through the publication
 * reads of a reader without design rights.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// An SSR server rather than `runnerImport`: `loadDocumentDesignArt` imports its modules on demand.
const server = await ssrTestServer(root);
after(() => server.close());
const E = await server.ssrLoadModule(
  "/scripts/tests/helpers/document-package-design-entry.ts",
);

const NAME = "whitepaper";
const ACCENT = "--atlas-brand-brand-accent";

const art = (version) => `art-${version.replaceAll(".", "-")}`;
const logo = (version) => `logo-${version.replaceAll(".", "-")}`;
/** Document design `version`: its cover art names the version, so a page shows which one drew. */
const design = (version, extra = {}) => ({
  design: NAME,
  version,
  family: "whitepaper",
  theme: "house",
  zones: {
    art: { on: "cover", anchor: "top-right", content: { art: art(version) } },
  },
  ...extra,
});
const theme = (version, accent, extra = {}) => ({
  theme: "house",
  version,
  brand: { accent },
  logos: { primary: logo(version) },
  ...extra,
});

/**
 * A client over designs, themes and the theme package `house-package`. `releases` are the
 * package's versions, oldest first: `[version, design version, theme version]`.
 */
function world({
  designs = [design("1.0.0")],
  themes = [theme("1.0.0", "#111111"), theme("1.1.0", "#222222")],
  releases = [
    ["1.0.0", "1.0.0", "1.0.0"],
    ["1.1.0", "1.0.0", "1.1.0"],
  ],
  current = releases.at(-1),
  defaults,
} = {}) {
  const calls = [];
  const documents = new Map();
  const add = (id, kind, manifests) =>
    documents.set(
      id,
      manifests.map((manifest, at) => ({
        manifest,
        publication: {
          id: `${id}-${manifest.version}`,
          documentId: id,
          number: at + 1,
          createdAt: `2026-12-0${at + 1}T00:00:00Z`,
          kind,
        },
      })),
    );
  add("design", "document-design", designs);
  add("theme", "theme", themes);
  const member = (documentId, kind, name, version) => ({
    documentId,
    kind,
    name,
    version,
    publicationId: `${documentId}-${version}`,
    changed: true,
  });
  const members = ([, designVersion, themeVersion]) => [
    member("theme", "theme", "house", themeVersion),
    member("design", "document-design", NAME, designVersion),
  ];
  add(
    "package",
    "design-package",
    releases.map(([version]) => ({ package: "house-package", version })),
  );
  documents
    .get("package")
    .forEach((one, at) => (one.publication.members = members(releases[at])));
  const answer = (one) => ({
    document: { id: one.publication.documentId },
    publication: one.publication,
    snapshot: { root: { yaml: stringify(one.manifest) } },
  });
  return {
    calls,
    documents,
    getDesignArea: async () => ({
      value: {
        defaults,
        children: {
          items: [
            { id: "documents", slot: "design-documents" },
            { id: "themes", slot: "design-themes" },
          ],
        },
        ...(current
          ? {
              packages: [
                {
                  documentId: "package",
                  name: "house-package",
                  label: null,
                  version: current[0],
                  publicationId: `package-${current[0]}`,
                  members: members(current),
                },
              ],
            }
          : {}),
      },
    }),
    listLibrary: async ({ folderId }) => ({
      items: [
        folderId === "documents"
          ? { id: "design", kind: "document-design" }
          : { id: "theme", kind: "theme" },
      ],
    }),
    getPublishedDocument: async (id) => answer(documents.get(id).at(-1)),
    listPublications: async (id) => {
      calls.push(`list:${id}`);
      return {
        items: documents
          .get(id)
          .map((one) => one.publication)
          .reverse(),
        nextCursor: null,
      };
    },
    getPublicationSnapshot: async (id) => {
      calls.push(`snapshot:${id}`);
      for (const list of documents.values())
        for (const one of list)
          if (one.publication.id === id) return answer(one);
      throw new E.ManagedApiError(404, "not-found", "Not found");
    },
  };
}

const print = (client, pins = {}) =>
  E.loadPrintDesign(client, NAME, { design: NAME, ...pins });
/** What a page shows of its versions: the theme's accent, the cover logo and the cover art. */
const shown = (page) => ({
  accent: page.variables[ACCENT],
  logo: page.logo.art,
  art: page.placements[0]?.art,
});
const look = (accent, themeVersion, designVersion) => ({
  accent,
  logo: logo(themeVersion),
  art: `design/${art(designVersion)}`,
});

/** Package 1.1.0 changed the theme and the design. */
const both = () => ({
  designs: [design("1.0.0"), design("1.1.0")],
  releases: [
    ["1.0.0", "1.0.0", "1.0.0"],
    ["1.1.0", "1.1.0", "1.1.0"],
  ],
});

test("a document pinned to a package version draws that version's design and theme", async () => {
  const client = world(both());
  assert.deepEqual(
    shown(await print(client, { "package-version": "1.0.0" })),
    look("#111111", "1.0.0", "1.0.0"),
  );
  // Only the design and the theme that version names are read, beside the package's own texts.
  assert.deepEqual(
    client.calls.filter(
      (call) =>
        call.startsWith("snapshot:") && !call.startsWith("snapshot:package"),
    ),
    ["snapshot:design-1.0.0", "snapshot:theme-1.0.0"],
  );
});

test("a pinned document is unchanged by a theme minor; a following one changes with it", async () => {
  const before = world({
    releases: [["1.0.0", "1.0.0", "1.0.0"]],
    themes: [theme("1.0.0", "#111111")],
  });
  const after = world();
  const old = look("#111111", "1.0.0", "1.0.0");
  for (const pins of [
    { "package-version": "1.0.0" },
    { "design-version": "1.0.0" },
  ]) {
    assert.deepEqual(shown(await print(before, pins)), old);
    assert.deepEqual(
      shown(await print(after, pins)),
      old,
      JSON.stringify(pins),
    );
  }
  assert.deepEqual(shown(await print(before)), old);
  assert.deepEqual(
    shown(await print(after)),
    look("#222222", "1.1.0", "1.0.0"),
  );
});

test("a following document draws the package's release, not a newer publication outside it", async () => {
  // Theme and design 1.2.0 are published but no package version holds them.
  const client = world({
    designs: [design("1.0.0"), design("1.2.0")],
    themes: [theme("1.0.0", "#111111"), theme("1.2.0", "#333333")],
    releases: [["1.0.0", "1.0.0", "1.0.0"]],
  });
  assert.deepEqual(
    shown(await print(client)),
    look("#111111", "1.0.0", "1.0.0"),
  );
});

test("the editor's artwork and the cover logo follow the pages' package version", async () => {
  const client = world(both());
  for (const [pin, version] of [
    ["package-version: 1.0.0\n", "1.0.0"],
    ["", "1.1.0"],
  ]) {
    const found = await E.loadDocumentDesignArt(
      `---\ndesign: ${NAME}\n${pin}---\n\nText\n`,
      client,
    );
    assert.equal(found.placements[0].art, `design/${art(version)}`);
    const read = await E.loadDocumentDesign(client, NAME, {
      design: NAME,
      ...(pin ? { "package-version": version } : {}),
    });
    const mark = await E.loadDocumentCoverMark(client, read);
    assert.equal(mark.art, logo(version));
  }
});

test("one design publication in two package versions keeps two themes apart", async () => {
  // Package 1.0.0 and 1.1.0 both hold design 1.0.0, with theme 1.0.0 and 1.1.0.
  const client = world();
  const mark = async (pins) => {
    const read = await E.loadDocumentDesign(client, NAME, {
      design: NAME,
      ...pins,
    });
    assert.equal(read.publicationId, "design-1.0.0");
    return (await E.loadDocumentCoverMark(client, read)).art;
  };
  assert.equal(await mark({ "package-version": "1.0.0" }), logo("1.0.0"));
  assert.equal(await mark({}), logo("1.1.0"));
  assert.equal(await mark({ "package-version": "1.0.0" }), logo("1.0.0"));
});

test("a pinned package version that does not exist is never drawn as the latest", async () => {
  const client = world(both());
  const pins = { design: NAME, "package-version": "9.0.0" };
  assert.equal(await E.loadDocumentDesign(client, NAME, pins), null);
  // As an unknown `design-version:`: the release's own whitepaper, no published theme.
  const page = await print(client, pins);
  assert.notEqual(page.variables?.[ACCENT], "#222222");
  assert.notEqual(page.logo.art, logo("1.1.0"));
  // A custom design has no release look to fall back to.
  const custom = world();
  const area = await custom.getDesignArea();
  area.value.packages[0].members[1].name = "house-paper";
  custom.getDesignArea = async () => area;
  await assert.rejects(
    E.loadPrintDesign(custom, "house-paper", {
      design: "house-paper",
      "package-version": "9.0.0",
    }),
    /“house-paper” has no readable published version/,
  );
});

test("a document that names no design draws the default design's package version, pins included", async () => {
  const client = world(both());
  assert.deepEqual(
    shown(
      await E.loadPrintDesign(client, NAME, { "package-version": "1.0.0" }),
    ),
    look("#111111", "1.0.0", "1.0.0"),
  );
  const latest = look("#222222", "1.1.0", "1.1.0");
  assert.deepEqual(shown(await E.loadPrintDesign(client, NAME, null)), latest);
  // Pins beside another design's name are not this design's.
  assert.deepEqual(
    shown(
      await E.loadPrintDesign(client, NAME, {
        design: "other",
        "package-version": "1.0.0",
      }),
    ),
    latest,
  );
});

test("a frozen theme that extends another, or a design naming none, still reads the published themes", async () => {
  const client = world({
    themes: [
      theme("1.0.0", "#111111", { extends: "parent" }),
      theme("1.1.0", "#222222", { extends: "parent" }),
    ],
  });
  client.documents.set("parent", [
    {
      manifest: {
        theme: "parent",
        version: "1.0.0",
        brand: { "accent-2": "#abcdef" },
      },
      publication: {
        id: "parent-1.0.0",
        documentId: "parent",
        number: 1,
        createdAt: "2026-12-01T00:00:00Z",
        kind: "theme",
      },
    },
  ]);
  const list = client.listLibrary;
  client.listLibrary = async (options) => {
    const page = await list(options);
    if (options.folderId === "themes")
      page.items.push({ id: "parent", kind: "theme" });
    return page;
  };
  const page = await print(client, { "package-version": "1.0.0" });
  assert.equal(page.variables[ACCENT], "#111111");
  assert.equal(page.variables["--atlas-brand-brand-accent-2"], "#abcdef");

  const unnamed = design("1.0.0");
  delete unnamed.theme;
  const byDefault = world({
    designs: [unnamed],
    defaults: {
      theme: "theme",
      "story-template": null,
      "document-design": null,
    },
  });
  assert.equal(
    (await print(byDefault, { "package-version": "1.0.0" })).variables[ACCENT],
    "#111111",
  );
});

/** The design's publications name the package they came out with; no current one holds it. */
function dropped() {
  const client = world({ ...both(), current: null });
  for (const one of client.documents.get("design"))
    one.publication.package = {
      documentId: "package",
      name: "house-package",
      version: "1.0.0",
      publicationId: "package-1.0.0",
    };
  client.documents.get("theme").push({
    manifest: theme("1.2.0", "#333333"),
    publication: {
      id: "theme-1.2.0",
      documentId: "theme",
      number: 3,
      createdAt: "2026-12-03T00:00:00Z",
      kind: "theme",
    },
  });
  return client;
}

test("a design its package dropped keeps the last package version that held it", async () => {
  assert.deepEqual(
    shown(await print(dropped())),
    look("#222222", "1.1.0", "1.1.0"),
  );
  // A package this person may not read is none to them: the latest design and theme.
  const hidden = dropped();
  hidden.listPublications = async () => {
    throw new E.ManagedApiError(404, "not-found", "Not found");
  };
  assert.deepEqual(
    shown(await print(hidden)),
    look("#333333", "1.2.0", "1.1.0"),
  );
});

test("without a package, or before its first release, the pages are as before packages", async () => {
  for (const [what, client] of [
    ["no package", world({ ...both(), current: null })],
    [
      "no release yet",
      world({ ...both(), releases: [["1.0.0-pinned.1", "1.0.0", "1.0.0"]] }),
    ],
  ]) {
    assert.deepEqual(
      shown(await print(client)),
      look("#222222", "1.1.0", "1.1.0"),
      what,
    );
    const read = await E.loadDocumentDesign(client, NAME, null);
    assert.equal(read, await E.loadPublishedDocumentDesign(client, NAME), what);
    assert.equal(read.through, undefined, what);
  }
  // An old pin picks that design version and follows the latest theme.
  const client = world({ ...both(), current: null });
  assert.deepEqual(
    shown(await print(client, { "design-version": "1.0.0" })),
    look("#222222", "1.1.0", "1.0.0"),
  );
  assert.deepEqual(
    client.calls.filter((call) => call.includes("package")),
    [],
  );
});

// ── DG-326: a document approved on an old major keeps drawing it ────────────────────────────

/** Package 2.0.0 is a major: it holds design 2.0.0 and theme 2.0.0. */
const major = (extra = {}) => ({
  designs: [design("1.0.0"), design("2.0.0")],
  themes: [theme("1.0.0", "#111111"), theme("2.0.0", "#999999")],
  releases: [
    ["1.0.0", "1.0.0", "1.0.0"],
    ["2.0.0", "2.0.0", "2.0.0"],
  ],
  ...extra,
});

/**
 * `client` with the document `doc`, whose current publication `doc-1` carries `approved` (absent
 * when undefined); `published` false: the document has no publication yet.
 */
function approvedDocument(client, approved, { published = true } = {}) {
  const publication = {
    id: "doc-1",
    documentId: "doc",
    number: 1,
    createdAt: "2026-12-10T00:00:00Z",
    kind: "doc",
    ...(approved === undefined ? {} : { approved }),
  };
  const answer = {
    document: { id: "doc" },
    publication,
    snapshot: { root: { yaml: `---\ndesign: ${NAME}\n---\n` } },
  };
  const { getPublishedDocument, getPublicationSnapshot } = client;
  client.getPublishedDocument = async (id) => {
    if (id !== "doc") return getPublishedDocument(id);
    client.calls.push("published:doc");
    if (!published) throw new E.ManagedApiError(404, "not-found", "Not found");
    return answer;
  };
  client.getPublicationSnapshot = async (id) =>
    id === "doc-1" && published ? answer : getPublicationSnapshot(id);
  return client;
}

const onPackage = (version) => ({
  design: { name: NAME, version: "1.0.0" },
  package: { name: "house-package", version },
});

test("a document approved on package 1.x draws 1.x after package 2.0.0, in its print and editor", async () => {
  const old = look("#111111", "1.0.0", "1.0.0");
  for (const approval of [{ documentId: "doc" }, { publicationId: "doc-1" }]) {
    const client = approvedDocument(world(major()), onPackage("1.0.0"));
    assert.deepEqual(
      shown(await E.loadPrintDesign(client, NAME, { design: NAME }, approval)),
      old,
      JSON.stringify(approval),
    );
    const art = await E.loadDocumentDesignArt(
      `---\ndesign: ${NAME}\n---\n\nText\n`,
      client,
      approval,
    );
    assert.equal(art.placements[0].art, old.art, JSON.stringify(approval));
  }
  // Read without its record (a document never approved), it follows the new major.
  assert.deepEqual(
    shown(await print(approvedDocument(world(major()), onPackage("1.0.0")))),
    look("#999999", "2.0.0", "2.0.0"),
  );
});

test("a document approved before packages holds its design's major through the package", async () => {
  const client = approvedDocument(world(major()), {
    design: { name: NAME, version: "1.0.0" },
    package: null,
  });
  assert.deepEqual(
    shown(
      await E.loadPrintDesign(
        client,
        NAME,
        { design: NAME },
        { documentId: "doc" },
      ),
    ),
    look("#111111", "1.0.0", "1.0.0"),
  );
});

test("a design in no package holds the design major its approval recorded", async () => {
  const client = approvedDocument(world(major({ current: null })), {
    design: { name: NAME, version: "1.0.0" },
    package: null,
  });
  const read = await E.loadDocumentDesign(
    client,
    NAME,
    { design: NAME },
    { documentId: "doc" },
  );
  assert.equal(read.version, "1.0.0");
  assert.equal(read.through, undefined);
  // Without the record: the latest.
  assert.equal(
    (await E.loadDocumentDesign(client, NAME, { design: NAME })).version,
    "2.0.0",
  );
});

test("records that do not apply leave a document following the latest", async () => {
  const latest = look("#999999", "2.0.0", "2.0.0");
  for (const [what, client] of [
    ["no record", approvedDocument(world(major()), undefined)],
    [
      "never published",
      approvedDocument(world(major()), onPackage("1.0.0"), {
        published: false,
      }),
    ],
    [
      "another design's record, another package's",
      approvedDocument(world(major()), {
        design: { name: "other", version: "1.0.0" },
        package: { name: "other-package", version: "1.0.0" },
      }),
    ],
  ])
    assert.deepEqual(
      shown(
        await E.loadPrintDesign(
          client,
          NAME,
          { design: NAME },
          { documentId: "doc" },
        ),
      ),
      latest,
      what,
    );
  // A package pin wins over the record, as on the server.
  const pinned = approvedDocument(world(major()), onPackage("1.0.0"));
  assert.deepEqual(
    shown(
      await E.loadPrintDesign(
        pinned,
        NAME,
        { design: NAME, "package-version": "2.0.0" },
        { documentId: "doc" },
      ),
    ),
    latest,
  );
});
