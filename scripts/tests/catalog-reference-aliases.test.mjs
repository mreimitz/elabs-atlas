import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (name) =>
  (
    await runnerImport(`${root}${name}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await load("src/server-surface.ts");
const { createViewerSnapshot } = await load("src/viewer/create-snapshot.ts");

const moved = {
  name: "generic/analytics/bi-dashboard",
  legacyName: "generic/bi-dashboard",
  aliases: ["acme/old-dashboard", "BI dashboard", "dashboard"],
  vendor: "generic",
  slug: "bi-dashboard",
  label: "BI dashboard",
  icon: "lucide/chart-no-axes-combined",
  kind: "service",
  tags: ["analytics"],
};

test("moved and merged catalog aliases resolve as node references", () => {
  const entries = [moved];
  const catalog = api.catalogLookupOf(entries);
  for (const oldId of [moved.legacyName, "acme/old-dashboard"]) {
    assert.equal(catalog.get(oldId), moved);
    const checked = api.checkDiagram(
      `diagram: "1"\nnodes: [{id: dashboard, ref: catalog/${oldId}}]\n`,
      entries,
    );
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    assert.equal(checked.spec.nodes[0].data.catalogEntry, moved.name);
    assert.equal(checked.spec.nodes[0].data.icon, moved.icon);
  }
});

test("real catalog identities take precedence over another entry's alias", () => {
  const aliasOwner = {
    ...moved,
    name: "generic/analytics/modern-dashboard",
    slug: "modern-dashboard",
    aliases: ["generic/analytics/bi-dashboard"],
  };
  const actualIdentity = {
    ...moved,
    name: "generic/analytics/bi-dashboard",
    aliases: [],
    icon: "lucide/chart-pie",
  };
  for (const entries of [
    [aliasOwner, actualIdentity],
    [actualIdentity, aliasOwner],
  ]) {
    const lookup = api.catalogLookupOf(entries);
    assert.equal(lookup.get(actualIdentity.name), actualIdentity);
    const checked = api.checkDiagram(
      `diagram: "1"\nnodes: [{id: dashboard, ref: catalog/${actualIdentity.name}}]\n`,
      entries,
    );
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    assert.equal(checked.spec.nodes[0].data.catalogEntry, actualIdentity.name);
    assert.equal(checked.spec.nodes[0].data.icon, actualIdentity.icon);
  }
});

test("human-readable aliases remain search terms, not catalog references", () => {
  const catalog = api.catalogLookupOf([moved]);
  assert.equal(catalog.has("BI dashboard"), false);
  assert.equal(catalog.has("dashboard"), false);
  const checked = api.checkDiagram(
    'diagram: "1"\nnodes: [{id: dashboard, ref: catalog/generic/dashboard}]\n',
    [moved],
  );
  assert.ok(checked.issues.some((issue) => issue.code === "ref-missing"));
});

test("viewer snapshot keeps an old ref resolvable and embeds its current icon", async () => {
  const entry = {
    ...moved,
    name: "vendor/current-dashboard",
    legacyName: undefined,
    aliases: ["vendor/old-dashboard"],
    vendor: "vendor",
    slug: "current-dashboard",
    icon: "vendor/current-dashboard",
    curated: true,
  };
  const loadedIcons = [];
  const snapshot = await createViewerSnapshot({
    text: 'diagram: "1"\nnodes: [{id: old-dashboard, ref: catalog/vendor/old-dashboard}, {id: current-dashboard, ref: catalog/vendor/current-dashboard}]\n',
    theme: "light",
    catalog: [entry],
    iconNames: new Set([entry.icon, "lucide/box"]),
    loadDocument: async () => {
      throw Error("No documents expected");
    },
    loadIcon: async (name) => {
      loadedIcons.push(name);
      return {
        label: "Current dashboard",
        src: "data:image/svg+xml;base64,PHN2Zy8+",
      };
    },
  });
  assert.match(
    snapshot.documents["published.yaml"],
    /catalog\/vendor\/old-dashboard/,
  );
  assert.deepEqual(
    snapshot.catalog.map((item) => item.name),
    [entry.name],
  );
  assert.equal(snapshot.catalog.length, 1);
  assert.deepEqual(loadedIcons, [entry.icon]);
  assert.deepEqual(Object.keys(snapshot.icons), [entry.icon]);
});
