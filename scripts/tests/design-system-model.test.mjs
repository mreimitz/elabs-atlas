// DG-603: the design system routes' redirects and the view model behind Design home and the
// overview page, mapped from the typed read-model fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/design/design-system-model.ts");
const fixtures = await load("src/design/design-system-fixtures.ts");
const guards = await load("src/managed/guards.ts");
const { FIXTURE_CORPORATE, FIXTURE_BASE, FIXTURE_DESIGN_SYSTEMS } = fixtures;

const HOME = { kind: "managed", view: "design" };
const THEME = FIXTURE_CORPORATE.members[0].documentId;
const STORY = FIXTURE_CORPORATE.members[1].documentId;
const DOC = FIXTURE_CORPORATE.members[2].documentId;
// a design the area lists that no package holds (a draft, or published before the backfill)
const LOOSE = "22222222-3333-4444-8555-666666666666";
const STRANGER = "11111111-2222-4333-8444-555555555555";
const context = {
  packages: [
    {
      documentId: FIXTURE_CORPORATE.id,
      members: FIXTURE_CORPORATE.members.map(({ documentId }) => ({
        documentId,
      })),
    },
  ],
  defaultSystem: FIXTURE_CORPORATE.id,
  designIds: [THEME, STORY, DOC, LOOSE],
};
const at = (system, page) => ({ ...HOME, system, page });

test("every former address redirects to its design system", () => {
  const redirect = (route) => model.designRedirect(route, context);
  const rows = [
    [{ ...HOME, section: "themes" }, HOME],
    // DG-606: the former story-design and document-design lists open the default system's page
    [{ ...HOME, section: "stories" }, at(FIXTURE_CORPORATE.id, "slides")],
    [{ ...HOME, section: "documents" }, at(FIXTURE_CORPORATE.id, "documents")],
    [{ ...HOME, section: "artwork" }, at(FIXTURE_CORPORATE.id, "artwork")],
    [
      { ...HOME, section: "themes", id: THEME },
      { ...at(FIXTURE_CORPORATE.id, "colours"), member: THEME },
    ],
    [
      { ...HOME, section: "stories", id: STORY },
      { ...at(FIXTURE_CORPORATE.id, "slides"), member: STORY },
    ],
    [
      { ...HOME, section: "documents", id: DOC },
      { ...at(FIXTURE_CORPORATE.id, "documents"), member: DOC },
    ],
    // a design in no system goes to `unfiled`, on the page of its kind
    [
      { ...HOME, section: "themes", id: LOOSE },
      { ...at("unfiled", "colours"), member: LOOSE },
    ],
    [
      { ...HOME, section: "stories", id: LOOSE },
      { ...at("unfiled", "slides"), member: LOOSE },
    ],
    [
      { ...HOME, section: "documents", id: LOOSE },
      { ...at("unfiled", "documents"), member: LOOSE },
    ],
    // an id the area does not list at all goes to Design home, never an error page
    [{ ...HOME, section: "themes", id: STRANGER }, HOME],
    [{ ...HOME, section: "stories", id: STRANGER }, HOME],
    [{ ...HOME, section: "documents", id: STRANGER }, HOME],
  ];
  for (const [from, to] of rows) assert.deepEqual(redirect(from), to);
  // no default system: artwork, slides and documents have nowhere to go but home
  for (const section of ["artwork", "stories", "documents"])
    assert.deepEqual(
      model.designRedirect(
        { ...HOME, section },
        { ...context, defaultSystem: null },
      ),
      HOME,
    );
  // current addresses need no redirect
  assert.equal(redirect(HOME), null);
  assert.equal(redirect(at(FIXTURE_CORPORATE.id)), null);
  assert.equal(redirect(at("unfiled", "colours")), null);
  assert.equal(redirect({ ...at("unfiled", "colours"), member: LOOSE }), null);
  // `unfiled` has no overview page of its own
  assert.deepEqual(redirect(at("unfiled")), HOME);
});

test("each list page draws its section list; the system's designs are filtered by the page", () => {
  const screen = (page) => model.pageScreen(page, FIXTURE_CORPORATE);
  for (const page of ["colours", "type", "logos"])
    assert.deepEqual(screen(page), { surface: "themes" });
  assert.deepEqual(screen("slides"), { surface: "stories" });
  assert.deepEqual(screen("documents"), { surface: "documents" });
  assert.deepEqual(screen("artwork"), { surface: "artwork" });
  for (const page of ["diagrams", "versions"])
    assert.deepEqual(screen(page), { surface: "theme", name: "corporate" });
  assert.equal(
    screen("usage"),
    null,
    "usage is its own page, drawn from the system read, with no existing screen",
  );
  assert.equal(model.pageSection("type"), "themes");
  assert.equal(model.pageSection("slides"), "stories");
  assert.equal(model.pageSection("artwork"), null);
});

test("designs split into a system's own and those in no system", () => {
  const packages = context.packages;
  const own = model.inSystem(FIXTURE_CORPORATE.id, packages);
  const loose = model.inSystem("unfiled", packages);
  for (const id of [THEME, STORY, DOC]) {
    assert.equal(own(id), true);
    assert.equal(loose(id), false);
  }
  assert.equal(own(LOOSE), false);
  assert.equal(loose(LOOSE), true);
  // every design is on exactly one side
  const ids = context.designIds;
  assert.equal(ids.filter(own).length + ids.filter(loose).length, ids.length);
  assert.equal(model.unfiledCount(ids, packages), 1);
  assert.equal(model.unfiledCount([THEME, STORY, DOC], packages), 0);
  const entries = new Map([
    ["themes:corporate", THEME],
    ["stories:summit", LOOSE],
  ]);
  assert.deepEqual(model.unfiledSummary(entries, packages), {
    count: 1,
    page: "slides",
  });
  assert.equal(model.unfiledSummary(undefined, packages).count, 0);
});

test("an existing screen's own navigation stays inside the system, naming the design", () => {
  const id = FIXTURE_CORPORATE.id;
  const idOf = (section, name) =>
    section === "themes" && name === "corporate" ? THEME : undefined;
  const nav = (next, page) => model.screenAddress(next, id, { page, idOf });
  assert.deepEqual(nav({ surface: "themes" }), at(id, "colours"));
  assert.deepEqual(nav({ surface: "themes" }, "type"), at(id, "type"));
  assert.deepEqual(nav({ surface: "stories" }), at(id, "slides"));
  assert.deepEqual(nav({ surface: "theme", name: "corporate" }, "colours"), {
    ...at(id, "colours"),
    member: THEME,
  });
  assert.deepEqual(nav({ surface: "overview" }), HOME);
  assert.deepEqual(model.screenAddress({ surface: "themes" }, undefined), HOME);
});

test("the local navigation lists every page once, in the prototype's groups", () => {
  const ids = model.LOCAL_NAVIGATION.map((item) => item.id);
  assert.deepEqual(ids, [
    "overview",
    "colours",
    "type",
    "logos",
    "artwork",
    "slides",
    "documents",
    "diagrams",
    "usage",
    "versions",
  ]);
  assert.deepEqual([...ids.slice(1)].sort(), [...model.NAVIGATED_PAGES].sort());
});

test("a card draws the brand board, owners, usage and last publisher", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const [corporate, base] = FIXTURE_DESIGN_SYSTEMS.systems.map((system) =>
    model.systemCard(system, now),
  );
  assert.equal(corporate.label, "Corporate");
  assert.equal(corporate.chip, "Published 1.4.0");
  assert.equal(corporate.isDefault, true);
  assert.equal(corporate.swatches.length, 6);
  assert.equal(corporate.font, "Source Sans 3");
  assert.equal(corporate.counts, "16 colours · 2 fonts · 16 artworks");
  assert.equal(corporate.ownersLabel, "2 owners");
  assert.equal(corporate.usage, "Used by 142 assets");
  assert.equal(corporate.lastPublished.name, "Anna Keller");
  assert.equal(corporate.lastPublished.label, "Published 17 Dec");
  assert.equal(corporate.href, `#m/design/${FIXTURE_CORPORATE.id}`);
  assert.equal(base.chip, "Built in");
  assert.equal(base.isDefault, false);
  assert.equal(base.ownersLabel, null);
  assert.equal(base.lastPublished, null);
  assert.equal(base.note, "Ships with Atlas");
  assert.equal(base.href, "#m/design/base");
});

test("the overview maps hero colours, health, type and links", () => {
  const overview = model.systemOverview(
    FIXTURE_CORPORATE,
    new Date("2026-12-19T12:00:00Z"),
  );
  assert.equal(overview.chip, "Published 1.4.0");
  // The bar's chip says Published; the hero's line keeps the version and date as facts.
  assert.equal(overview.published, "Version 1.4.0 · 17 Dec");
  assert.equal(overview.usage, "Used by 142 assets");
  assert.equal(overview.hero.length, 6);
  assert.deepEqual(overview.hero[0], {
    role: "brand.surface-dark",
    label: "Surface dark",
    hex: "#272e38",
  });
  assert.equal(overview.allColours, "All 16 colours");
  // every health item appears once, with its status and its action link
  assert.deepEqual(
    overview.health.map((row) => row.id),
    FIXTURE_CORPORATE.health.map((row) => row.id),
  );
  const warning = overview.health.find((row) => row.status === "warning");
  assert.equal(
    warning.text,
    "Infrastructure on Ground is 2.8:1 (graphics need 3:1)",
  );
  assert.deepEqual(warning.action, {
    label: "Fix",
    href: `#m/design/${FIXTURE_CORPORATE.id}/colours`,
  });
  assert.equal(overview.health[0].action, null);
  assert.equal(overview.type.heading, "Source Sans 3");
  assert.equal(
    overview.type.caption,
    "Headings and text · Source Sans 3 600 · Source Sans 3 400",
  );
  assert.equal(overview.links.slides, "13 layouts");
  assert.equal(overview.links.documents, "2 designs");
  const base = model.systemOverview(FIXTURE_BASE);
  assert.equal(base.chip, "Built in");
  assert.equal(base.published, null);
  assert.deepEqual(base.health, []);
});

test("the client guards accept the contract's shapes and refuse the rest", () => {
  assert.deepEqual(
    guards.parseDesignSystemList(FIXTURE_DESIGN_SYSTEMS),
    FIXTURE_DESIGN_SYSTEMS,
  );
  assert.deepEqual(
    guards.parseDesignSystem(FIXTURE_CORPORATE),
    FIXTURE_CORPORATE,
  );
  assert.deepEqual(guards.parseDesignSystem(FIXTURE_BASE), FIXTURE_BASE);
  assert.throws(() =>
    guards.parseDesignSystem({ ...FIXTURE_CORPORATE, surprise: true }),
  );
  assert.throws(() =>
    guards.parseDesignSystem({ ...FIXTURE_CORPORATE, health: [{ id: "x" }] }),
  );
  // DG-606: a colour pair holds two `#rrggbb` values (the contract's), never "".
  const infrastructure = (fill) => ({
    ...FIXTURE_CORPORATE,
    diagrams: {
      ...FIXTURE_CORPORATE.diagrams,
      infrastructure: { ...FIXTURE_CORPORATE.diagrams.infrastructure, fill },
    },
  });
  assert.throws(
    () => guards.parseDesignSystem(infrastructure({ light: "", dark: "" })),
    /infrastructure\.fill\.light/,
  );
  assert.throws(() =>
    guards.parseDesignSystem(infrastructure({ light: "#E6E8EB", dark: "" })),
  );
  const upper = guards.parseDesignSystem(
    infrastructure({ light: "#E6E8EB", dark: "#2F3742" }),
  );
  assert.deepEqual(upper.diagrams.infrastructure.fill, {
    light: "#E6E8EB",
    dark: "#2F3742",
  });
});

test("DG-611-d: the home health lists only what needs a look and maps the Trash action", () => {
  const rows = model.homeHealth([
    { id: "other", status: "ok", text: "Fine", action: null },
    {
      id: "trashed-choice",
      status: "warning",
      text: "2 folders still choose a design system in the Trash.",
      action: { kind: "open", page: "trash" },
    },
    { id: "bare", status: "warning", text: "Look", action: null },
  ]);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["trashed-choice", "bare"],
  );
  assert.deepEqual(rows[0].action, { label: "Open Trash", href: "#m/trash" });
  assert.equal(rows[1].action, null);
  assert.deepEqual(model.homeHealth(undefined), []);
});

test("DG-611-d: Start from sends basedOn only for an official system, copy names the folder", () => {
  const design = { name: "acme", label: "Acme" };
  const base = { design, folderId: "f1", basedOn: "o1", copyOf: "c1" };
  assert.deepEqual(model.newSystemRequest({ ...base, from: "official" }), {
    newPackage: design,
    folderId: "f1",
    basedOn: "o1",
  });
  assert.equal(
    "basedOn" in model.newSystemRequest({ ...base, from: "empty" }),
    false,
  );
  assert.deepEqual(model.newSystemRequest({ ...base, from: "copy" }), {
    packageId: "c1",
    asNew: design,
    folderId: "f1",
  });
  assert.equal(
    "basedOn" in
      model.newSystemRequest({ ...base, from: "official", folderId: "" }),
    false,
  );
  assert.equal(
    model.followLine({ follow: 1 }),
    "1 asset in this folder will follow it",
  );
  assert.equal(model.followLine(null), null);
});

test("DG-610: the parser reads the off-brand assets of the usage, does without them, and refuses a malformed list", () => {
  const asset = {
    id: "00000000-0000-4000-8000-000000000001",
    kind: "story",
    title: "x".repeat(512),
  };
  const withOffBrand = (offBrand) => ({
    ...FIXTURE_CORPORATE,
    usage: { ...FIXTURE_CORPORATE.usage, offBrand },
  });
  const good = withOffBrand({ total: 1, complete: false, assets: [asset] });
  assert.deepEqual(guards.parseDesignSystem(good), good);
  // A server from before the field.
  assert.equal(
    "offBrand" in guards.parseDesignSystem(FIXTURE_CORPORATE).usage,
    false,
  );
  for (const bad of [
    null,
    [],
    { total: 1, assets: [asset] },
    { total: -1, complete: true, assets: [] },
    { total: 501, complete: true, assets: [] },
    { total: 1, complete: "yes", assets: [asset] },
    { total: 1, complete: true, assets: [asset], hidden: 3 },
    { total: 501, complete: true, assets: Array(501).fill(asset) },
    ...[{ kind: "table" }, { id: "x" }, { title: "" }, { owner: "a" }].map(
      (over) => ({ total: 1, complete: true, assets: [{ ...asset, ...over }] }),
    ),
  ])
    assert.throws(
      () => guards.parseDesignSystem(withOffBrand(bad)),
      undefined,
      JSON.stringify(bad)?.slice(0, 120),
    );
});
