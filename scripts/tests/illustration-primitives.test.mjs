/**
 * DG-171 / DG-172: the catalog's Illustration Primitives folder. The eight ready-made drawings of
 * the atlas-illustration kit ship as `public/icons/illustration-primitives/<stem>.svg`, byte for
 * byte the kit's fixtures, with their metadata in `catalog/illustration-primitives.yaml` and a
 * root of their own in `catalog/.folders.yaml`. Covers the files against the fixtures, the yaml
 * and the icon index; the managed upload check; the root; the release catalog as the managed
 * server merges it (catalog page, explorer, sidebar tree and MCP all read that merge); and a
 * fresh tenant's seed storing the folder.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";
import {
  catalogBrief,
  catalogEntryDetail,
  mergeCatalog,
  search,
} from "../../server/catalog-core.mjs";
import { catalogRoots } from "../../server/catalog-hierarchy.mjs";
import { hostedCatalogRepositories } from "../../server/managed/repositories/hosted-catalog.mjs";
import {
  illustrationPrimitives,
  mergeIllustrationPrimitivesHierarchy,
} from "../../server/managed/illustration-primitives-catalog.mjs";
import { seedCatalogIfEmpty } from "../../server/managed/hosted-catalog-seed.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FOLDER = "illustration-primitives";
const LABEL = "Illustration Primitives";
const STEMS = [
  "slab",
  "disc-stack",
  "screen-card",
  "cube",
  "hexagon-hub",
  "ring",
  "freehand-prop",
  "layer-pile",
];
const FIXTURES = join(root, ".claude/skills/atlas-illustration/fixtures");
const FILES = join(root, "public/icons", FOLDER);
const read = (rel) => readFile(join(root, rel), "utf8");

const work = await mkdtemp(join(tmpdir(), "atlas-illustration-primitives-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);

test("the folder holds the kit's eight fixtures, byte for byte, and nothing else", async () => {
  const files = (await readdir(FILES)).sort();
  assert.deepEqual(files, STEMS.map((s) => `${s}.svg`).sort());
  for (const stem of STEMS) {
    const shipped = await readFile(join(FILES, `${stem}.svg`));
    const fixture = await readFile(join(FIXTURES, `${stem}.svg`));
    assert.ok(shipped.equals(fixture), `${stem}.svg equals the kit fixture`);
  }
});

test("every drawing has its catalog entry and its icon index entry", async () => {
  const yaml = parse(await read(`catalog/${FOLDER}.yaml`));
  assert.deepEqual(Object.keys(yaml), STEMS);
  for (const stem of STEMS) {
    const entry = yaml[stem];
    assert.ok(entry.name, stem);
    assert.ok(
      entry.description.length > 10 && entry.description.length <= 140,
      stem,
    );
    assert.ok(entry.tags.includes("illustration"), stem);
    assert.equal(entry.curated, true, stem);
  }
  for (const path of ["public/icons/index.json", "src/icons/index.json"]) {
    const index = JSON.parse(await read(path));
    const own = Object.keys(index).filter((k) => k.startsWith(`${FOLDER}/`));
    assert.deepEqual(own.sort(), STEMS.map((s) => `${FOLDER}/${s}`).sort());
    for (const stem of STEMS)
      assert.deepEqual(
        index[`${FOLDER}/${stem}`],
        {
          path: `/icons/${FOLDER}/${stem}.svg`,
          label: index[`${FOLDER}/${stem}`].label,
          pack: FOLDER,
        },
        path,
      );
  }
});

test("every drawing passes the managed upload check as a contract SVG", async () => {
  for (const stem of STEMS) {
    const bytes = await readFile(join(FILES, `${stem}.svg`));
    const result = validateImageUpload({
      bytes: new Uint8Array(bytes),
      declaredType: "image/svg+xml",
    });
    assert.equal(result.ok, true, `${stem}: ${JSON.stringify(result)}`);
    const text = bytes.toString("utf8");
    // A contract SVG: named parts, and tokens whose fallbacks draw it as a plain <img> too.
    assert.match(text, /data-part="/, stem);
    assert.match(text, /var\(--ink, #[0-9A-Fa-f]{6}\)/, stem);
  }
});

test("the folders manifest has the root with its exact label, before Vendors", async () => {
  const hierarchy = parse(await read("catalog/.folders.yaml"));
  const ids = hierarchy.roots.map((r) => r.id);
  const at = ids.indexOf(FOLDER);
  assert.ok(at >= 0, "the root is listed");
  assert.equal(hierarchy.roots[at].label, LABEL);
  assert.equal(hierarchy.roots[at].group, undefined);
  assert.ok(at < ids.indexOf("vendors"), "listed before the Vendors group");
  assert.equal(hierarchy.labels[FOLDER], LABEL);
});

test("the release catalog, merged as the managed server merges it, shows the folder and its eight drawings", async () => {
  const release = engine.RELEASE_CATALOG;
  assert.equal(
    release.vendors[FOLDER],
    await read(`catalog/${FOLDER}.yaml`),
    "the content engine carries the folder's file",
  );
  const merged = mergeCatalog({
    index: engine.ICON_INDEX,
    iconNames: new Set(engine.ICON_NAMES),
    vendors: new Map(Object.entries(release.vendors)),
    parts: new Map(Object.entries(release.parts)),
    hierarchyText: release.hierarchy,
  });
  const own = merged.entries.filter((e) => e.vendor === FOLDER);
  assert.deepEqual(own.map((e) => e.slug).sort(), [...STEMS].sort());
  assert.deepEqual(
    merged.problems.filter((p) => p.includes(FOLDER)),
    [],
    "no problem names the folder",
  );
  for (const e of own) {
    assert.equal(e.name, `${FOLDER}/${e.slug}`);
    assert.equal(e.icon, `${FOLDER}/${e.slug}`, "its mark is its own drawing");
    assert.equal(e.iconPath, `/icons/${FOLDER}/${e.slug}.svg`);
    assert.ok(e.description, e.slug);
    assert.equal(e.curated, true);
  }
  // The top level as the catalog page, the explorer and the sidebar tree build it.
  const vendors = [...new Set(merged.entries.map((e) => e.vendor))];
  const roots = catalogRoots(
    { roots: merged.roots, labels: merged.labels },
    vendors,
  );
  const shelf = roots.find((r) => r.id === FOLDER);
  assert.ok(shelf, "a root of its own");
  assert.equal(shelf.label, LABEL);
  assert.equal(shelf.group, false);
  const group = roots.find((r) => r.group);
  assert.ok(!group.vendors.includes(FOLDER), "not inside Vendors");
  // MCP: find's catalog verb (local catalog_search) finds the drawings; catalog_get reads one.
  const found = search(merged.entries, "illustration", {
    vendor: FOLDER,
    limit: 50,
  }).map(catalogBrief);
  assert.equal(found.length, STEMS.length);
  assert.ok(found.every((r) => r.icon.startsWith(`${FOLDER}/`)));
  const pile = search(merged.entries, "layer pile", { limit: 5 }).map(
    catalogBrief,
  );
  assert.equal(pile[0]?.name, `${FOLDER}/layer-pile`);
  const detail = catalogEntryDetail(
    merged.entries,
    `${FOLDER}/layer-pile`,
    (e) => `ref: catalog/${e.name}`,
  );
  assert.equal(detail.label, "Layer pile");
  assert.equal(detail.icon, `${FOLDER}/layer-pile`);
});

test("a fresh tenant's seed stores the folder's file and the root", async () => {
  const inserted = [];
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    async query(sql, params) {
      if (sql.startsWith("INSERT INTO hosted_catalog_versions"))
        return { rowCount: 1, rows: [{ version: "1" }] };
      if (sql.startsWith("INSERT INTO hosted_catalog_sources"))
        inserted.push({ role: params[1], vendor: params[2], text: params[3] });
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await hostedCatalogRepositories(tx).hostedCatalog.seed({
    tenantId: "00000000-0000-4000-8000-000000000001",
    release: engine.RELEASE_CATALOG,
  });
  assert.equal(result.seeded, true);
  const vendor = inserted.find(
    (s) => s.role === "vendor" && s.vendor === FOLDER,
  );
  assert.equal(vendor?.text, await read(`catalog/${FOLDER}.yaml`));
  const hierarchy = inserted.find((s) => s.role === "hierarchy");
  assert.ok(
    parse(hierarchy.text).roots.some(
      (r) => r.id === FOLDER && r.label === LABEL,
    ),
  );
});

// The one-time correction for a tenant seeded before the folder shipped (schema 33).
const ROOT_LINES =
  "  - id: illustration-primitives\n    label: Illustration Primitives\n";
const LABEL_LINE = "  illustration-primitives: Illustration Primitives\n";
const FOLDER_OF = { vendor: "x: {}\n", label: LABEL };
const merge = (text) => mergeIllustrationPrimitivesHierarchy(text, FOLDER_OF);

test("the correction reads the folder from the release, or nothing", async () => {
  const hierarchy = await read("catalog/.folders.yaml");
  const vendor = await read(`catalog/${FOLDER}.yaml`);
  assert.deepEqual(
    illustrationPrimitives({ vendors: { [FOLDER]: vendor }, hierarchy }),
    { vendor, label: LABEL },
  );
  assert.equal(illustrationPrimitives({ hierarchy }), null);
  assert.equal(illustrationPrimitives({ vendors: { [FOLDER]: vendor } }), null);
  assert.equal(
    illustrationPrimitives({
      vendors: { [FOLDER]: vendor },
      hierarchy: hierarchy.replace(ROOT_LINES, ""),
    }),
    null,
  );
});

test("the correction turns the previous release's hierarchy into this one, byte for byte", async () => {
  const current = await read("catalog/.folders.yaml");
  const previous = current.replace(ROOT_LINES, "").replace(LABEL_LINE, "");
  assert.equal(
    previous.length,
    current.length - ROOT_LINES.length - LABEL_LINE.length,
  );
  assert.equal(merge(previous), current);
  assert.equal(merge(current), current, "nothing missing, nothing changed");
});

test("the correction only inserts, and leaves a hierarchy it cannot insert into alone", () => {
  const head = "version: 1\nfolders: {}\nentries: {}\n";
  // A label after every other label goes after the last one; comments stay.
  assert.equal(
    merge(
      `${head}roots:\n  - id: acme # first\n  - id: vendors\n    group: true\nlabels:\n  aws: AWS # ours\n`,
    ),
    `${head}roots:\n  - id: acme # first\n${ROOT_LINES}  - id: vendors\n    group: true\nlabels:\n  aws: AWS # ours\n${LABEL_LINE}`,
  );
  // Hand-ordered labels: it goes after the last label that sorts before it, not before the
  // first one that sorts after it.
  assert.equal(
    merge(
      `${head}roots:\n  - id: vendors\n    group: true\nlabels:\n  aws: AWS\n  team: Team\n  generic: Generic\n  k8s: K8s\n`,
    ),
    `${head}roots:\n${ROOT_LINES}  - id: vendors\n    group: true\nlabels:\n  aws: AWS\n  team: Team\n  generic: Generic\n${LABEL_LINE}  k8s: K8s\n`,
  );
  // No label sorts before it: it goes first.
  assert.equal(
    merge(
      `${head}roots:\n  - id: vendors\n    group: true\nlabels:\n  k8s: K8s\n`,
    ),
    `${head}roots:\n${ROOT_LINES}  - id: vendors\n    group: true\nlabels:\n${LABEL_LINE}  k8s: K8s\n`,
  );
  // A flow-style group item gets a flow-style sibling, at its own indentation.
  assert.equal(
    merge(`${head}roots:\n    - { id: vendors, group: true }\n`),
    `${head}roots:\n    - { id: illustration-primitives, label: Illustration Primitives }\n    - { id: vendors, group: true }\n`,
  );
  // No Vendors group: every vendor is a root already, so only the label is added.
  assert.equal(
    merge(`${head}roots:\n  - id: acme\nlabels:\n  zeta: Zeta\n`),
    `${head}roots:\n  - id: acme\nlabels:\n${LABEL_LINE}  zeta: Zeta\n`,
  );
  for (const unchanged of [
    `${head}roots: [{ id: acme }, { id: vendors, group: true }]\nlabels: { aws: AWS }\n`,
    head, // no roots and no labels: every vendor is a root under its own id
    "version: 1\nfolders: [\n",
    "version: 2\nfolders: {}\nentries: {}\n",
    "{ version: 1, folders: {}, entries: {} }\n",
  ])
    assert.equal(merge(unchanged), unchanged, unchanged);
  assert.equal(merge(null), null);
});

/**
 * The startup path over an in-memory stand-in for the three catalog tables: just the
 * statements the seed and this correction issue (anything else fails the test). The
 * PostgreSQL suite (`scripts/integration/hosted-catalog-store.test.mjs`) is the real check.
 */
function tablesStandIn() {
  const state = {
    version: null,
    receipt: null,
    sources: new Map(),
    history: [],
    // DG-339: the change notices the transactions committed.
    events: [],
  };
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    outbox: { enqueue: (event) => state.events.push(event) },
    async query(sql, p) {
      const rows = (r) => ({ rowCount: r.length, rows: r });
      if (sql.startsWith("INSERT INTO hosted_catalog_versions")) {
        if (state.version !== null) return rows([]);
        state.version = 1n;
        return rows([{ version: "1" }]);
      }
      if (sql.startsWith("SELECT version FROM hosted_catalog_versions"))
        return rows(
          state.version === null ? [] : [{ version: String(state.version) }],
        );
      if (sql.startsWith("SELECT illustration_primitives_v1_at"))
        return rows([{ illustration_primitives_v1_at: state.receipt }]);
      if (
        sql.startsWith(
          "SELECT role,vendor,revision,source_text FROM hosted_catalog_sources",
        )
      )
        return rows(
          [...state.sources]
            .map(([k, v]) => ({
              role: k.split("|")[0],
              vendor: k.split("|")[1],
              ...v,
            }))
            .filter(
              (r) =>
                (r.role === "vendor" && r.vendor === p[1]) ||
                r.role === "hierarchy",
            ),
        );
      if (sql.startsWith("UPDATE hosted_catalog_versions SET version=")) {
        state.version = BigInt(p[1]);
        return rows([]);
      }
      if (sql.startsWith("INSERT INTO hosted_catalog_sources")) {
        state.sources.set(`${p[1]}|${p[2]}`, {
          revision: p[4],
          source_text: p[3],
        });
        return rows([]);
      }
      if (sql.startsWith("INSERT INTO hosted_catalog_history")) {
        state.history.push({
          version: p[2],
          action: p[3],
          role: p[4],
          vendor: p[5],
          oldText: p[8],
          newText: p[9],
        });
        return rows([]);
      }
      if (
        sql.startsWith(
          "UPDATE hosted_catalog_versions SET illustration_primitives_v1_at",
        )
      ) {
        state.receipt = new Date();
        return rows([]);
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  const store = {
    transaction: (fn) => fn(hostedCatalogRepositories(tx)),
  };
  return { state, store };
}

test("startup gives a tenant seeded before the folder its file, root and label once; a fresh seed only the receipt", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const vendor = await read(`catalog/${FOLDER}.yaml`);
  // Without the Generic curation marker the earlier corrections stay out of this release.
  const hierarchy = (await read("catalog/.folders.yaml")).replace(
    "genericCuration: 2\n",
    "",
  );
  const previous = hierarchy.replace(ROOT_LINES, "").replace(LABEL_LINE, "");
  const release = { vendors: { [FOLDER]: vendor }, hierarchy };

  const { state, store } = tablesStandIn();
  await seedCatalogIfEmpty(
    store,
    { vendors: { acme: "widget: {}\n" }, hierarchy: previous },
    { tenantId },
  );
  state.receipt = null; // seeded by the release before this one
  const seededHistory = state.history.length;
  assert.deepEqual(state.events, [], "a first seed advances no version");
  assert.deepEqual(await seedCatalogIfEmpty(store, release, { tenantId }), {
    seeded: false,
    version: "2",
  });
  // DG-339: the upgrade advances the version once and says so once, naming
  // no resource.
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].type, "catalog.changed");
  assert.equal(state.events[0].resourceId, null);
  assert.match(state.events[0].requestId, /^catalog-[0-9a-f-]{36}$/);
  assert.equal(state.sources.get(`vendor|${FOLDER}`).source_text, vendor);
  assert.equal(state.sources.get("hierarchy|").source_text, hierarchy);
  assert.equal(state.sources.get("vendor|acme").source_text, "widget: {}\n");
  assert.deepEqual(
    state.history
      .slice(seededHistory)
      .map((h) => [h.version, h.action, h.role, h.vendor]),
    [
      ["2", "upgrade", "vendor", FOLDER],
      ["2", "upgrade", "hierarchy", ""],
    ],
  );
  assert.ok(state.receipt);
  // The next start changes nothing.
  assert.deepEqual(await seedCatalogIfEmpty(store, release, { tenantId }), {
    seeded: false,
    version: "2",
  });
  assert.equal(state.history.length, seededHistory + 2);
  assert.equal(state.events.length, 1, "an unchanged start says nothing");

  const fresh = tablesStandIn();
  assert.deepEqual(
    await seedCatalogIfEmpty(fresh.store, release, { tenantId }),
    {
      seeded: true,
      version: "1",
    },
  );
  assert.ok(fresh.state.receipt);
  assert.deepEqual(
    fresh.state.history.filter((h) => h.action === "upgrade"),
    [],
  );
  assert.deepEqual(fresh.state.events, []);
});
