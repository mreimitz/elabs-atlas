// DG-547 (RS-41 build plan 2026-12-06 §1, §2 and §4): theme packages. The package YAML
// (server/managed/design-packages.mjs), the next package text of a member published alone, the member
// rows a package publication writes, and the backfill's pure plan
// (server/managed/design-package-backfill.mjs `planPackageBackfill`): grouping, historic
// versions, designs on base, resume and orphans.
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_PACKAGE_MEMBERS,
  nextPackageText,
  packageEntries,
  packageMembers,
  packageRows,
  packageText,
  parsePackage,
  stepVersion,
  validatePackage,
  withMember,
} from "../../server/managed/design-packages.mjs";
import { planPackageBackfill } from "../../server/managed/design-package-backfill.mjs";
import { inDesignArea } from "../../server/managed/content-services.mjs";

const valid = {
  package: "corporate",
  label: "Corporate",
  version: "1.0.0",
  theme: "corporate",
  "theme-version": "1.4.0",
  "story-designs": { "deck-b": "2.0.0", "deck-a": "2.1.0" },
  "document-designs": { whitepaper: "1.2.0" },
};
const codes = (value) => validatePackage(value).map((d) => d.path);

test("a valid package parses; its members list the theme first", () => {
  const { manifest, diagnostics } = parsePackage(packageText(valid));
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(packageMembers(manifest), [
    { kind: "theme", name: "corporate", version: "1.4.0" },
    { kind: "story-template", name: "deck-a", version: "2.1.0" },
    { kind: "story-template", name: "deck-b", version: "2.0.0" },
    { kind: "document-design", name: "whitepaper", version: "1.2.0" },
  ]);
});

test("an invalid package says what is wrong, in plain sentences", () => {
  assert.deepEqual(codes([]), [""]);
  assert.deepEqual(codes({ ...valid, extra: 1 }), ["/extra"]);
  assert.deepEqual(codes({ ...valid, package: "Corporate" }), ["/package"]);
  assert.deepEqual(codes({ ...valid, version: "1.0" }), ["/version"]);
  assert.deepEqual(codes({ ...valid, theme: undefined }), ["/theme"]);
  assert.deepEqual(codes({ ...valid, "theme-version": "x" }), [
    "/theme-version",
  ]);
  assert.deepEqual(codes({ ...valid, "story-designs": ["deck-a"] }), [
    "/story-designs",
  ]);
  assert.deepEqual(
    codes({ ...valid, "document-designs": { Bad: "1.0.0", ok: "one" } }),
    ["/document-designs/Bad", "/document-designs/ok"],
  );
  assert.deepEqual(codes({ package: "empty", version: "1.0.0" }), [""]);
  const many = Object.fromEntries(
    Array.from({ length: MAX_PACKAGE_MEMBERS }, (_, i) => [`d${i}`, "1.0.0"]),
  );
  assert.deepEqual(codes({ ...valid, "story-designs": many }), [""]);
  for (const d of validatePackage({ ...valid, version: 3 }))
    assert.match(d.message, /^[A-Z].*\.$/);
  // Not YAML, or past the bound: the YAML diagnostics, no manifest.
  assert.equal(parsePackage("package: [").manifest, null);
  assert.equal(parsePackage("x".repeat(64001)).manifest, null);
});

test("the package text is deterministic: documented key order, members sorted by name", () => {
  const text = packageText(valid);
  assert.equal(
    text,
    [
      "package: corporate",
      "label: Corporate",
      "version: 1.0.0",
      "theme: corporate",
      "theme-version: 1.4.0",
      "story-designs:",
      "  deck-a: 2.1.0",
      "  deck-b: 2.0.0",
      "document-designs:",
      "  whitepaper: 1.2.0",
      "",
    ].join("\n"),
  );
  assert.equal(
    packageText({ ...valid, "story-designs": { ...valid["story-designs"] } }),
    text,
  );
});

test("withMember sets a member, replaces the theme and follows a rename", () => {
  const renamed = withMember(valid, {
    kind: "story-template",
    name: "deck-c",
    version: "3.0.0",
    was: "deck-a",
  });
  assert.deepEqual(renamed["story-designs"], {
    "deck-b": "2.0.0",
    "deck-c": "3.0.0",
  });
  const theme = withMember(valid, {
    kind: "theme",
    name: "corporate",
    version: "2.0.0",
  });
  assert.equal(theme["theme-version"], "2.0.0");
  assert.equal(valid["theme-version"], "1.4.0", "the input is not changed");
});

test("stepVersion: a pre-release steps to its own release first", () => {
  assert.equal(stepVersion("1.0.0-pinned.3", "major"), "1.0.0");
  assert.equal(stepVersion("1.2.3", "major"), "2.0.0");
  assert.equal(stepVersion("1.2.3", "minor"), "1.3.0");
  assert.equal(stepVersion("1.2.3", "patch"), "1.2.4");
  assert.equal(stepVersion("nope", "patch"), null);
});

test("a member published alone gives the next package version (the backfill)", () => {
  const member = (kind, name, version, was = name) =>
    nextPackageText(valid, { kind, name, version, was });
  assert.equal(member("theme", "corporate", "1.4.0"), null, "already held");
  const parsed = (text) => parsePackage(text).manifest;
  assert.equal(parsed(member("theme", "corporate", "1.4.1")).version, "1.0.1");
  assert.equal(parsed(member("theme", "corporate", "1.5.0")).version, "1.1.0");
  assert.equal(parsed(member("theme", "corporate", "2.0.0")).version, "2.0.0");
  const added = parsed(member("document-design", "brief", "1.0.0"));
  assert.equal(added.version, "1.1.0");
  assert.equal(added["document-designs"].brief, "1.0.0");
  const renamed = parsed(member("story-template", "deck-c", "2.1.0", "deck-a"));
  assert.equal(renamed.version, "2.0.0");
  assert.deepEqual(Object.keys(renamed["story-designs"]), ["deck-b", "deck-c"]);
  // From a historic version: its own release.
  const historic = nextPackageText(
    { ...valid, version: "1.0.0-pinned.2" },
    { kind: "theme", name: "corporate", version: "1.4.1", was: "corporate" },
  );
  assert.equal(parsed(historic).version, "1.0.0");
});

const entry = (kind, name, version, n, documentId = `${kind}-${name}`) => ({
  kind,
  name,
  version,
  publicationId: `p-${name}-${version}-${n}`,
  documentId,
});

test("packageRows maps each member to its publication, marks changes and lists the missing", () => {
  const entries = [
    entry("theme", "corporate", "1.4.0", 1),
    entry("story-template", "deck-a", "2.1.0", 1),
    entry("story-template", "deck-b", "2.0.0", 1),
  ];
  const previous = [
    {
      kind: "theme",
      name: "corporate",
      memberPublicationId: "p-corporate-1.4.0-1",
    },
    {
      kind: "story-template",
      name: "deck-a",
      memberPublicationId: "p-deck-a-2.0.0-1",
    },
  ];
  const { manifest } = parsePackage(packageText(valid));
  const { rows, missing } = packageRows(manifest, entries, previous);
  assert.deepEqual(
    rows.map((r) => [r.kind, r.name, r.memberPublicationId, r.changed]),
    [
      ["theme", "corporate", "p-corporate-1.4.0-1", false],
      ["story-template", "deck-a", "p-deck-a-2.1.0-1", true],
      ["story-template", "deck-b", "p-deck-b-2.0.0-1", true],
    ],
  );
  assert.deepEqual(missing, [
    { kind: "document-design", name: "whitepaper", version: "1.2.0" },
  ]);
});

test("packageEntries leaves out a publication that is not a valid package", () => {
  const rows = [
    {
      publicationId: "a",
      documentId: "d",
      createdAt: "2026-12-01T00:00:00.000Z",
      number: 1,
      current: false,
      text: packageText(valid),
      members: [
        {
          kind: "theme",
          name: "corporate",
          version: "1.4.0",
          memberPublicationId: "t1",
          memberDocumentId: "t",
        },
      ],
    },
    { publicationId: "b", text: "package: [", members: [] },
  ];
  const out = packageEntries(rows);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "corporate");
  assert.deepEqual(out[0].members, [
    {
      kind: "theme",
      name: "corporate",
      version: "1.4.0",
      publicationId: "t1",
      documentId: "t",
    },
  ]);
});

// The backfill plan. A tenant with theme corporate (1.0.0, then 2.0.0), its story design
// deck (1.0.0, then 2.0.0), a document design on base, and a second theme with nothing of its
// own; the default theme is corporate.
let clock = 0;
const design = (kind, name, version, extra = {}) => ({
  kind,
  name,
  version,
  publicationId: `${kind}:${name}@${version}`,
  documentId: `doc:${kind}:${name}`,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
  current: false,
  theme: null,
  ...extra,
});
const tenant = () => {
  clock = 0;
  const designs = [
    design("theme", "corporate", "1.0.0"),
    design("story-template", "deck", "1.0.0", { theme: "corporate" }),
    design("theme", "corporate", "2.0.0", { current: true }),
    design("story-template", "deck", "2.0.0", {
      theme: "corporate",
      current: true,
    }),
    design("document-design", "paper", "1.0.0", { current: true }),
    design("theme", "plain", "1.0.0", { current: true }),
    design("story-template", "orphan-deck", "1.0.0", {
      theme: "missing",
      current: true,
    }),
  ];
  return {
    designs,
    defaultTheme: "corporate",
    packages: [],
    memberships: new Map(),
    pairs: [
      // Content pinned on deck 1.0.0 that resolved theme 1.0.0, twice (one version).
      {
        design: "story-template:deck@1.0.0",
        theme: "theme:corporate@1.0.0",
      },
      {
        design: "story-template:deck@1.0.0",
        theme: "theme:corporate@1.0.0",
      },
      // Content pinned on the current deck that resolved the current theme: the release.
      {
        design: "story-template:deck@2.0.0",
        theme: "theme:corporate@2.0.0",
      },
      // Content pinned on the current deck with the old theme: a second historic version.
      {
        design: "story-template:deck@2.0.0",
        theme: "theme:corporate@1.0.0",
      },
    ],
  };
};
const manifests = (plan) =>
  Object.fromEntries(
    plan.packages.map((p) => [
      p.name,
      p.texts.map((t) => parsePackage(t).manifest),
    ]),
  );

test("backfill: each theme starts a package; designs join their theme's, base designs the default's", () => {
  const plan = planPackageBackfill(tenant());
  const out = manifests(plan);
  assert.deepEqual(Object.keys(out).sort(), ["corporate", "plain"]);
  assert.ok(plan.packages.every((p) => p.documentId === null));
  const release = out.corporate.at(-1);
  assert.deepEqual(release, {
    package: "corporate",
    version: "1.0.0",
    theme: "corporate",
    "theme-version": "2.0.0",
    "story-designs": { deck: "2.0.0" },
    "document-designs": { paper: "1.0.0" },
  });
  assert.deepEqual(out.plain, [
    {
      package: "plain",
      version: "1.0.0",
      theme: "plain",
      "theme-version": "1.0.0",
    },
  ]);
  // A design naming a theme that does not exist joins nothing.
  assert.equal(plan.counts.unplaced, 1);
  assert.deepEqual(
    { ...plan.counts, unplaced: undefined },
    {
      packages: 2,
      created: 2,
      historic: 2,
      releases: 2,
      orphans: 0,
      unplaced: undefined,
    },
  );
});

test("backfill: one historic version per distinct pinned or held-back pair, oldest design first, below 1.0.0", () => {
  const out = manifests(planPackageBackfill(tenant())).corporate;
  assert.deepEqual(
    out.map((m) => [
      m.version,
      m["story-designs"].deck,
      m["theme-version"],
      m["document-designs"].paper,
    ]),
    [
      ["1.0.0-pinned.1", "1.0.0", "1.0.0", "1.0.0"],
      ["1.0.0-pinned.2", "2.0.0", "1.0.0", "1.0.0"],
      ["1.0.0", "2.0.0", "2.0.0", "1.0.0"],
    ],
  );
});

test("backfill: a pass resumes after the last published version, and is idempotent once released", () => {
  const facts = tenant();
  const first = planPackageBackfill(facts);
  const corporate = first.packages.find((p) => p.name === "corporate");
  const asPublished = (text) => {
    const manifest = parsePackage(text).manifest;
    return { version: manifest.version, manifest, members: [] };
  };
  // Stopped after pinned.1: the rest only.
  const resumed = planPackageBackfill({
    ...facts,
    packages: [
      {
        documentId: "pkg-corporate",
        name: "corporate",
        published: [asPublished(corporate.texts[0])],
      },
    ],
  });
  const again = resumed.packages.find((p) => p.name === "corporate");
  assert.equal(again.documentId, "pkg-corporate");
  assert.deepEqual(again.texts, corporate.texts.slice(1));
  // Created but not published: everything, into that document.
  const created = planPackageBackfill({
    ...facts,
    packages: [
      { documentId: "pkg-corporate", name: "corporate", published: [] },
    ],
  }).packages.find((p) => p.name === "corporate");
  assert.equal(created.documentId, "pkg-corporate");
  assert.deepEqual(created.texts, corporate.texts);
  // Released, and holding every current member: nothing.
  const current = facts.designs.filter((d) => d.current);
  const holding = (name) =>
    current
      .filter(
        (d) =>
          d.name === name ||
          (name === "corporate" && (d.name === "deck" || d.name === "paper")),
      )
      .map((d) => ({ memberPublicationId: d.publicationId }));
  const released = {
    ...facts,
    packages: ["corporate", "plain"].map((name) => {
      const p = first.packages.find((x) => x.name === name);
      const manifest = parsePackage(p.texts.at(-1)).manifest;
      return {
        documentId: `pkg-${name}`,
        name,
        published: [
          { version: manifest.version, manifest, members: holding(name) },
        ],
      };
    }),
  };
  const done = planPackageBackfill(released);
  assert.deepEqual(done.packages, []);
  assert.equal(done.counts.historic + done.counts.releases, 0);
});

test("backfill: of two package documents of one name, the one with publications, else the one memberships point to, is used", () => {
  const facts = tenant();
  const corporate = planPackageBackfill(facts).packages.find(
    (p) => p.name === "corporate",
  );
  const first = parsePackage(corporate.texts[0]).manifest;
  const published = {
    documentId: "pkg-published",
    name: "corporate",
    published: [{ version: first.version, manifest: first, members: [] }],
  };
  const draft = { documentId: "pkg-draft", name: "corporate", published: [] };
  // Two passes raced and each created one: in either listing order, the published one.
  for (const packages of [
    [published, draft],
    [draft, published],
  ]) {
    const plan = planPackageBackfill({ ...facts, packages });
    const chosen = plan.packages.find((p) => p.name === "corporate");
    assert.equal(chosen.documentId, "pkg-published");
    assert.deepEqual(chosen.texts, corporate.texts.slice(1));
  }
  // Neither published: the one a membership points to, in either order.
  const pointed = {
    documentId: "pkg-pointed",
    name: "corporate",
    published: [],
  };
  const memberships = new Map([
    [
      "doc:document-design:paper",
      {
        packageDocumentId: "pkg-pointed",
        kind: "document-design",
        name: "paper",
      },
    ],
  ]);
  for (const packages of [
    [pointed, draft],
    [draft, pointed],
  ]) {
    const plan = planPackageBackfill({ ...facts, packages, memberships });
    assert.equal(
      plan.packages.find((p) => p.name === "corporate").documentId,
      "pkg-pointed",
    );
  }
});

test("backfill: an orphan member publication is appended as the next version on every pass", () => {
  const facts = tenant();
  const first = planPackageBackfill(facts);
  const p = first.packages.find((x) => x.name === "corporate");
  const manifest = parsePackage(p.texts.at(-1)).manifest;
  const current = facts.designs.filter((d) => d.current);
  // Released; then deck 2.1.0 was approved by code that does not know packages, and a new
  // document design joined.
  const deck = current.find((d) => d.name === "deck");
  const later = {
    ...facts,
    designs: [
      ...facts.designs.map((d) =>
        d.name === "deck" ? { ...d, current: false } : d,
      ),
      design("story-template", "deck", "2.1.0", {
        theme: "corporate",
        current: true,
      }),
      design("document-design", "memo", "1.0.0", {
        theme: "corporate",
        current: true,
      }),
    ],
    memberships: new Map([
      [deck.documentId, { packageDocumentId: "pkg-corporate", name: "deck" }],
    ]),
    packages: [
      {
        documentId: "pkg-corporate",
        name: "corporate",
        published: [
          {
            version: "1.0.0",
            manifest,
            members: current
              .filter((d) => ["corporate", "deck", "paper"].includes(d.name))
              .map((d) => ({ memberPublicationId: d.publicationId })),
          },
        ],
      },
    ],
  };
  const plan = planPackageBackfill(later);
  const corporate = plan.packages.find((x) => x.name === "corporate");
  assert.equal(corporate.documentId, "pkg-corporate");
  const versions = corporate.texts.map((t) => parsePackage(t).manifest);
  assert.deepEqual(
    versions.map((m) => [
      m.version,
      m["story-designs"].deck,
      m["document-designs"].memo,
    ]),
    [
      ["1.1.0", "2.1.0", undefined],
      ["1.2.0", "2.1.0", "1.0.0"],
    ],
  );
  assert.equal(plan.counts.orphans, 2);
});

test("backfill: designs on base or naming no theme wait for a default theme", () => {
  const facts = tenant();
  const plan = planPackageBackfill({ ...facts, defaultTheme: null });
  const corporate = manifests(plan).corporate.at(-1);
  assert.equal(corporate["document-designs"], undefined);
  assert.equal(plan.counts.unplaced, 2);
});

test("DG-611: follow, the front-matter word for the folder's design system, is no package or design name", async () => {
  const { FOLLOW } = await import("../../src/spec/theme-resolution.mjs");
  const { FOLLOW_KEYWORD, followNameRefusal } =
    await import("../../server/managed/design-names.mjs");
  assert.equal(FOLLOW_KEYWORD, FOLLOW);
  assert.equal(followNameRefusal("corporate", "theme"), null);
  assert.match(followNameRefusal("follow", "theme package"), /reserved word/);
  for (const [value, path] of [
    [{ ...valid, package: "follow" }, "/package"],
    [{ ...valid, theme: "follow" }, "/theme"],
    [
      { ...valid, "story-designs": { follow: "1.0.0" } },
      "/story-designs/follow",
    ],
    [
      { ...valid, "document-designs": { follow: "1.0.0" } },
      "/document-designs/follow",
    ],
  ]) {
    const found = validatePackage(value);
    assert.deepEqual(
      found.map((d) => d.path),
      [path],
    );
    assert.equal(found[0].code, "package-invalid");
    assert.match(found[0].message, /follow is a reserved word/);
  }
  assert.equal(
    parsePackage(packageText({ ...valid, package: "follow" })).manifest,
    null,
  );
});

test("DG-611: a published design system in a folder is not the workspace's own", () => {
  const candidate = (extra) => ({
    documentId: "d",
    publicationId: null,
    slot: null,
    designArea: false,
    ...extra,
  });
  // A folder system with a publication: neither its name nor its package counts as official.
  assert.equal(inDesignArea(candidate({ publicationId: "p" })), false);
  // A person's draft in a Personal folder.
  assert.equal(inDesignArea(candidate()), false);
  // An official package, published or not, in Design › Themes or deeper in the Design area.
  assert.equal(
    inDesignArea(candidate({ slot: "design-themes", designArea: true })),
    true,
  );
  assert.equal(
    inDesignArea(candidate({ publicationId: "p", designArea: true })),
    true,
  );
});
