import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import YAML from "yaml";
import { createPresentationContractServices } from "../../server/managed/story-contract-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

/**
 * DG-321 D2 (milestone "Defaults and MCP read tools serve the effective contract"): the
 * story contract (`GET /api/v1/story-contract` and the MCP tool story verb contract, both
 * server/managed/story-contract-services.mjs `contract`) carries the template publication's
 * effective theme, resolved over the design publications the caller may read. An in-memory
 * transaction stands in for the store; the reader's `publication.read` decision is a set of
 * unreadable publication ids.
 */
/**
 * The resolver's fact cache is process-wide; each test starts cold. Loaded on demand, so on a
 * tree without the resolver each test still fails on its own assertion, not on the import.
 */
const clearDesignResolutionCache = async () =>
  (
    await import("../../server/managed/design-resolution.mjs").catch(() => null)
  )?.clearDesignResolutionCache?.();
const TENANT = randomUUID();
const ACTOR = { id: randomUUID(), tenantId: TENANT };
const SECRET_ACCENT = "#ABCDEF";
const theme = YAML.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/design/corporate.theme.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const themeAt = (version, accent) =>
  YAML.stringify({ ...theme, version, brand: { ...theme.brand, accent } });
const design = async (version) =>
  YAML.stringify({
    ...(await sampleDesign()),
    template: "house",
    version,
    theme: "corporate",
  });
const api = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: "managed-api", components: api.components });
/**
 * Validates against the contract's EffectiveTheme, compiled on first use, so a schema without
 * it fails the assertion that validates, not the file's load.
 */
let compiledTheme;
function validTheme(value) {
  compiledTheme ??= api.components?.schemas?.EffectiveTheme
    ? ajv.compile({ $ref: "managed-api#/components/schemas/EffectiveTheme" })
    : false;
  if (!compiledTheme) {
    validTheme.errors = [
      { message: "schema/managed-api.v1.json has no EffectiveTheme" },
    ];
    return false;
  }
  const ok = compiledTheme(value);
  validTheme.errors = compiledTheme.errors;
  return ok;
}

/** Theme and story design publications in memory; `calls` lists every design-record read. */
function world() {
  const publications = [];
  const releases = [];
  const texts = new Map();
  const calls = [];
  let clock = 0;
  let storyDefault = null;
  const publish = (kind, text, documentId = randomUUID()) => {
    const revisionId = randomUUID();
    texts.set(revisionId, text);
    for (const p of publications)
      if (p.documentId === documentId) p.current = false;
    const row = {
      publicationId: randomUUID(),
      number:
        publications.filter((p) => p.documentId === documentId).length + 1,
      documentId,
      kind,
      revisionId,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
      current: true,
      live: true,
    };
    publications.push(row);
    return row;
  };
  /** A release `version` of the theme package `house` that freezes `members` (kind, name, version, row). */
  const release = (version, members) => {
    const revisionId = randomUUID();
    texts.set(
      revisionId,
      YAML.stringify({
        package: "house",
        version,
        theme: "corporate",
        "theme-version": version,
      }),
    );
    for (const r of releases) r.current = false;
    releases.push({
      publicationId: randomUUID(),
      documentId: "house-package",
      number: releases.length + 1,
      revisionId,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
      current: true,
      text: null,
      members: members.map(([kind, name, at, row]) => ({
        kind,
        name,
        version: at,
        memberPublicationId: row.publicationId,
        memberDocumentId: row.documentId,
      })),
    });
  };
  const counted =
    (name, fn) =>
    async (...args) => {
      calls.push(name);
      return fn(...args);
    };
  const tx = {
    designRecords: {
      designPublications: counted("designPublications", async () =>
        publications
          .filter((p) =>
            ["theme", "story-template", "document-design"].includes(p.kind),
          )
          .map((p) => ({ ...p })),
      ),
      publications: counted("publications", async (ids) =>
        publications
          .filter((p) => ids.includes(p.publicationId))
          .map((p) => ({ ...p })),
      ),
      packagePublications: async () => releases.map((r) => ({ ...r })),
      revisionTexts: counted(
        "revisionTexts",
        async (ids) => new Map(ids.map((id) => [id, texts.get(id)])),
      ),
      approvedRecords: counted("approvedRecords", async () => new Map()),
      defaults: counted("defaults", async () => ({
        theme: null,
        "story-template": storyDefault,
        "document-design": null,
      })),
    },
    presentationTemplates: {
      publications: async () =>
        publications.filter((p) => p.kind === "story-template"),
      revisionText: async (id) =>
        texts.has(id) ? { text: texts.get(id) } : null,
    },
  };
  return {
    tx,
    publish,
    release,
    calls,
    setStoryDefault: (documentId) => (storyDefault = documentId),
  };
}

/**
 * The contract services over `w`, for a reader who may not read `unreadable` publications;
 * `decided` collects the id of every `publication.read` decision.
 */
function services(w, unreadable = new Set(), decided = []) {
  return createPresentationContractServices({
    context: {
      settings: { tenantId: TENANT },
      store: { read: async (fn) => fn(w.tx) },
      authenticate: async () => ({ now: new Date(), readBudget: {} }),
      load: async (_tx, _actor, _state, action, resource) => ({
        action,
        resource,
      }),
      decide: (_facts, actor, _now, action, resource) => {
        assert.equal(actor, ACTOR);
        assert.equal(action, "publication.read");
        decided.push(resource.id);
        if (unreadable.has(resource.id)) throw new StoreError("not-found");
      },
    },
    contentCompatibility: {
      presentationContract: async (manifest) => ({
        template: manifest.template,
      }),
    },
  });
}

test("the story contract carries the template's effective theme, live", async () => {
  await clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0", "#009845"));
  const t2 = w.publish("theme", themeAt("1.1.0", "#123456"), t1.documentId);
  const d = w.publish("story-template", await design("1.0.0"));
  const found = await services(w).contract({ actor: ACTOR, template: "house" });
  assert.equal(found.publicationId, d.publicationId);
  assert.deepEqual(found.contract, { template: "house" });
  assert.equal(
    validTheme(found.theme),
    true,
    JSON.stringify(validTheme.errors),
  );
  assert.deepEqual(found.theme.theme, {
    name: "corporate",
    version: "1.1.0",
    publicationId: t2.publicationId,
  });
  assert.deepEqual(
    found.theme.design,
    {
      kind: "story-template",
      name: "house",
      version: "1.0.0",
      publicationId: d.publicationId,
    },
    "the design without its manifest",
  );
  assert.deepEqual(
    found.theme.chain.map((l) => [l.layer, l.name, l.version]),
    [
      ["design", "house", "1.0.0"],
      ["theme", "corporate", "1.1.0"],
      ["base", "base", found.theme.chain.at(-1).version],
    ],
  );
  assert.deepEqual(found.theme.problems, []);
  assert.equal(found.theme.effective.light.roles["brand.accent"], "#123456");
  assert.equal(found.theme.root.attributes["data-atlas-theme"], "corporate");
});

test("the tenant's default design answers tenantDefault as a save resolves it, or not-found (DG-329)", async () => {
  await clearDesignResolutionCache();
  const w = world();
  const d = w.publish("story-template", await design("1.0.0"));
  const asDefault = { actor: ACTOR, tenantDefault: true, theme: false };
  await assert.rejects(services(w).contract(asDefault), { code: "not-found" });
  w.setStoryDefault(d.documentId);
  const found = await services(w).contract(asDefault);
  assert.equal(found.template, "house");
  assert.deepEqual(found.contract, { template: "house" });
  // One the person may not read is the same as none.
  await assert.rejects(
    services(w, new Set([d.publicationId])).contract(asDefault),
    { code: "not-found" },
  );
  // The flag stands alone, and a call without it still needs a name.
  assert.throws(
    () => services(w).contract({ ...asDefault, template: "house" }),
    { code: "invalid-input" },
  );
  assert.throws(() => services(w).contract({ actor: ACTOR }), {
    code: "invalid-input",
  });
});

test("a theme the reader may not read gives the contract no value of it", async () => {
  await clearDesignResolutionCache();
  const w = world();
  const secret = w.publish("theme", themeAt("1.0.0", SECRET_ACCENT));
  const d = w.publish("story-template", await design("1.0.0"));
  const found = await services(w, new Set([secret.publicationId])).contract({
    actor: ACTOR,
    template: "house",
  });
  assert.equal(found.publicationId, d.publicationId);
  assert.equal(
    validTheme(found.theme),
    true,
    JSON.stringify(validTheme.errors),
  );
  assert.equal(found.theme.theme.name, "base");
  assert.equal(found.theme.theme.publicationId, null);
  assert.deepEqual(
    found.theme.problems.map((p) => [p.code, p.name]),
    [["theme-not-found", "corporate"]],
    "named only as the design's own text names it",
  );
  const answer = JSON.stringify(found);
  assert.doesNotMatch(answer, new RegExp(SECRET_ACCENT, "i"));
  assert.ok(!answer.includes(secret.publicationId), "no unreadable id");
  assert.ok(!answer.includes("theme:corporate"), "no unreadable origin");
});

test("the contract decides readability for the chain it visits, not for every design", async () => {
  await clearDesignResolutionCache();
  const w = world();
  // The tenant: 300 other themes and 100 other story designs, none of which the chain names.
  const brand = await sampleDesign();
  for (let i = 0; i < 300; i++)
    w.publish("theme", YAML.stringify({ ...theme, theme: `other-${i}` }));
  for (let i = 0; i < 100; i++)
    w.publish(
      "story-template",
      YAML.stringify({ ...brand, template: `other-${i}`, version: "1.0.0" }),
    );
  // The chain: house -> corporate (two versions) -> parent-brand -> base.
  const parent = w.publish(
    "theme",
    YAML.stringify({ ...theme, theme: "parent-brand", version: "1.0.0" }),
  );
  const c1 = w.publish("theme", themeAt("1.0.0", "#009845"));
  const corporateText = (version) =>
    YAML.stringify({
      ...YAML.parse(themeAt(version, "#123456")),
      extends: "parent-brand",
    });
  w.publish("theme", corporateText("1.1.0"), c1.documentId);
  w.publish("story-template", await design("1.0.0"));
  const decided = [];
  const found = await services(w, new Set(), decided).contract({
    actor: ACTOR,
    template: "house",
  });
  assert.ok(found.theme, "the contract carries the effective theme");
  assert.deepEqual(
    found.theme.chain.map((l) => [l.layer, l.name]),
    [
      ["design", "house"],
      ["theme", "corporate"],
      ["parent", "parent-brand"],
      ["base", "base"],
    ],
  );
  assert.equal(found.theme.chain[2].publicationId, parent.publicationId);
  // The template's own publication (resolveTemplate; resolution takes it as its own layer), then
  // the versions the chain uses: corporate 1.1.0 (1.0.0 is never asked) and parent-brand. Each is
  // decided once; none of the 400 other design publications is.
  assert.deepEqual(
    decided,
    found.theme.chain.slice(0, 3).map((l) => l.publicationId),
  );
});

test("after 30 theme package releases the contract needs no more decisions than after 3 (DG-547)", async () => {
  const after = async (count) => {
    await clearDesignResolutionCache();
    const w = world();
    const deck = w.publish("story-template", await design("1.0.0"));
    let drawn;
    for (let n = 0; n < count; n++) {
      const version = `1.${n}.0`;
      drawn = w.publish(
        "theme",
        themeAt(version, "#123456"),
        drawn?.documentId,
      );
      w.release(version, [
        ["theme", "corporate", version, drawn],
        ["story-template", "house", "1.0.0", deck],
      ]);
    }
    const asked = {};
    for (const packageVersion of [null, "1.0.0"]) {
      const decided = [];
      const found = await services(w, new Set(), decided).contract({
        actor: ACTOR,
        template: "house",
        packageVersion,
      });
      assert.equal(
        found.theme.theme.version,
        packageVersion ?? `1.${count - 1}.0`,
      );
      assert.deepEqual(found.theme.problems, []);
      asked[packageVersion ?? "newest"] = decided.length;
    }
    return asked;
  };
  const few = await after(3);
  const many = await after(30);
  assert.deepEqual(many, few);
});

test("theme: false answers the contract alone and reads no design records", async () => {
  await clearDesignResolutionCache();
  const w = world();
  w.publish("theme", themeAt("1.0.0", "#009845"));
  w.publish("story-template", await design("1.0.0"));
  const found = await services(w).contract({
    actor: ACTOR,
    template: "house",
    theme: false,
  });
  assert.equal(Object.hasOwn(found, "theme"), false);
  assert.deepEqual(w.calls, []);
});
