import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import {
  checkDesignApproval,
  clearDesignResolutionCache,
  effectivePair,
  presentResolution,
  recordApprovalDesigns,
  resolvePublications,
} from "../../server/managed/design-resolution.mjs";
import {
  approvedTemplateVersion,
  checkTemplateApproval,
  presentationFront,
  recordStoryTemplate,
  resolveTemplate,
} from "../../server/managed/story-templates.mjs";
import { SHIPPED_BASE } from "../../src/spec/theme-resolution.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

/**
 * DG-321 D2: theme resolution from the store (server/managed/design-resolution.mjs) over an
 * in-memory transaction that counts every repository read. The DB suite
 * hosted-theme-resolution proves the same against PostgreSQL through approvals.
 */
const TENANT = randomUUID();
const theme = YAML.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/design/corporate.theme.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const themeAt = (version, accent = theme.brand.accent) =>
  YAML.stringify({ ...theme, version, brand: { ...theme.brand, accent } });
const design = async (version, change = {}) =>
  YAML.stringify({
    ...(await sampleDesign()),
    template: "house",
    version,
    theme: "corporate",
    ...change,
  });
const story = (front = "template: house\n") =>
  `---\nkind: customer-pitch\n${front}title: Deck\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n# Deck\n`;

/** An in-memory store: documents with publications, records and defaults; counts reads. */
function world() {
  const publications = [];
  const texts = new Map();
  const records = new Map();
  const defaults = [];
  const calls = [];
  let clock = 0;
  const publish = (kind, text, { documentId = randomUUID(), record } = {}) => {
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
    if (record) records.set(row.publicationId, record);
    return row;
  };
  const counted =
    (name, fn) =>
    async (...args) => {
      calls.push(name);
      return fn(...args);
    };
  const written = { theme: [], design: [], template: [] };
  // As PostgreSQL: a record written in an approval is read back by later reads.
  const keep = (link, row, documentId, publicationId) =>
    records.set(row.publicationId, {
      ...records.get(row.publicationId),
      [link]: {
        documentId,
        publicationId,
        name: row.name,
        version: row.version,
        pinned: row.pinned === true,
      },
    });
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
      revisionTexts: counted(
        "revisionTexts",
        async (ids) => new Map(ids.map((id) => [id, texts.get(id)])),
      ),
      approvedRecords: counted(
        "approvedRecords",
        async (ids) =>
          new Map(
            ids
              .filter((id) => records.has(id))
              .map((id) => [id, records.get(id)]),
          ),
      ),
      defaults: counted("defaults", async () => {
        const out = {
          theme: null,
          "story-template": null,
          "document-design": null,
        };
        for (const row of defaults) out[row.kind] = row.documentId;
        return out;
      }),
      lockName: async () => {},
      recordTheme: async (row) => {
        written.theme.push(row);
        keep("theme", row, row.themeDocumentId, row.themePublicationId);
      },
      recordDocumentDesign: async (row) => {
        written.design.push(row);
        keep("design", row, row.designDocumentId, row.designPublicationId);
      },
    },
    presentationTemplates: {
      lockName: async () => {},
      previousPublication: async (documentId, number) =>
        publications.find(
          (p) => p.documentId === documentId && p.number === number - 1,
        ) ?? null,
      publications: async () =>
        publications.filter((p) => p.kind === "story-template"),
      revisionText: async (id) =>
        texts.has(id) ? { text: texts.get(id) } : null,
      document: async (documentId) => ({
        publicationId:
          publications.find((p) => p.documentId === documentId && p.current)
            ?.publicationId ?? null,
      }),
      storyTemplate: async (publicationId) =>
        records.get(publicationId)?.template ?? null,
      recordStoryTemplate: async (row) => {
        written.template.push(row);
        keep(
          "template",
          row,
          row.templateDocumentId,
          row.templatePublicationId,
        );
      },
    },
  };
  return { tx, publish, records, defaults, calls, written };
}
const everyone = async () => true;

test("500 stories resolve in a fixed number of reads, the design readability once each", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  w.publish("story-template", await design("1.0.0"), {
    record: {
      theme: {
        publicationId: t1.publicationId,
        name: "corporate",
        version: "1.0.0",
      },
    },
  });
  const stories = [];
  for (let i = 0; i < 500; i++) stories.push(w.publish("story", story()));
  let decisions = 0;
  const readable = async () => (decisions++, true);
  const ids = stories.map((s) => s.publicationId);
  const resolved = await resolvePublications(w.tx, {
    publicationIds: ids,
    readable,
    tenantId: TENANT,
  });
  assert.equal(resolved.size, 500);
  for (const r of resolved.values()) {
    assert.equal(r.theme.name, "corporate");
    assert.equal(r.design.name, "house");
    assert.deepEqual(r.problems, []);
  }
  // Subjects: publications, texts, records; designs: publications, texts, records; defaults.
  assert.deepEqual(w.calls, [
    "publications",
    "revisionTexts",
    "approvedRecords",
    "designPublications",
    "revisionTexts",
    "approvedRecords",
    "defaults",
  ]);
  assert.equal(decisions, 2, "one decision per design publication");
  // Warm: the immutable publication facts are cached by publication id.
  w.calls.length = 0;
  await resolvePublications(w.tx, {
    publicationIds: ids,
    readable: everyone,
    tenantId: TENANT,
  });
  assert.deepEqual(w.calls, ["publications", "designPublications", "defaults"]);
  await assert.rejects(
    resolvePublications(w.tx, {
      publicationIds: [...ids, randomUUID()],
      readable: everyone,
      tenantId: TENANT,
    }),
    { code: "invalid-input" },
  );
});

test("the as-approved view keeps the recorded theme while the live view follows a minor", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0", "#009845"));
  const tdoc = t1.documentId;
  const d1 = w.publish("story-template", await design("1.0.0"), {
    record: {
      theme: {
        publicationId: t1.publicationId,
        name: "corporate",
        version: "1.0.0",
      },
    },
  });
  const s1 = w.publish("story", story(), {
    record: {
      template: {
        publicationId: d1.publicationId,
        name: "house",
        version: "1.0.0",
      },
      theme: {
        publicationId: t1.publicationId,
        name: "corporate",
        version: "1.0.0",
      },
    },
  });
  w.publish("theme", themeAt("1.1.0", "#123456"), { documentId: tdoc });
  w.publish("theme", themeAt("2.0.0", "#654321"), { documentId: tdoc });
  const view = async (v) =>
    (
      await resolvePublications(w.tx, {
        publicationIds: [s1.publicationId],
        view: v,
        readable: everyone,
        tenantId: TENANT,
      })
    ).get(s1.publicationId);
  const live = await view("live");
  const approved = await view("as-approved");
  assert.equal(live.theme.version, "1.1.0", "a minor reaches the follower");
  assert.equal(live.effective.light.roles["brand.accent"], "#123456");
  const held = live.chain.find((l) => l.layer === "theme");
  assert.equal(held.heldBack, "2.0.0", "the major is held back");
  assert.equal(approved.theme.version, "1.0.0");
  assert.equal(approved.effective.light.roles["brand.accent"], "#009845");
  const shown = presentResolution(live);
  assert.equal("manifest" in shown.design, false);
  assert.equal(shown.root.attributes["data-atlas-theme"], "corporate");
});

test("a theme the reader may not read gives no value and falls back to base", async () => {
  clearDesignResolutionCache();
  const w = world();
  const secret = w.publish("theme", themeAt("1.0.0", "#ABCDEF"));
  const d = w.publish("diagram", "theme: corporate\nnodes: []\n");
  const resolved = (
    await resolvePublications(w.tx, {
      publicationIds: [d.publicationId],
      readable: async ({ publicationId }) =>
        publicationId !== secret.publicationId,
      tenantId: TENANT,
    })
  ).get(d.publicationId);
  assert.equal(resolved.theme.name, "base");
  assert.deepEqual(
    resolved.problems.map((p) => p.code),
    ["theme-not-found"],
  );
  assert.doesNotMatch(JSON.stringify(presentResolution(resolved)), /#ABCDEF/i);
  assert.equal(
    resolved.effective.light.roles["brand.accent"],
    (
      await resolvePublications(w.tx, {
        publicationIds: [d.publicationId],
        readable: async () => false,
        tenantId: TENANT,
      })
    ).get(d.publicationId).effective.light.roles["brand.accent"],
  );
  assert.equal(resolved.effective.base, SHIPPED_BASE.version);
});

test("tenant defaults: a story without a design and a diagram without a theme", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t = w.publish("theme", themeAt("1.0.0"));
  const d = w.publish("story-template", await design("1.0.0"));
  w.defaults.push(
    { kind: "theme", documentId: t.documentId },
    { kind: "story-template", documentId: d.documentId },
  );
  const bare = w.publish("story", story(""));
  const diagram = w.publish("diagram", "nodes: []\n");
  const resolved = await resolvePublications(w.tx, {
    publicationIds: [bare.publicationId, diagram.publicationId],
    readable: everyone,
    tenantId: TENANT,
  });
  const s = resolved.get(bare.publicationId);
  assert.equal(s.design.name, "house");
  assert.deepEqual(s.defaults, ["story-template"]);
  const g = resolved.get(diagram.publicationId);
  assert.equal(g.theme.name, "corporate");
  assert.deepEqual(g.defaults, ["theme"]);
  // A default the reader may not read is no default.
  const hidden = await resolvePublications(w.tx, {
    publicationIds: [diagram.publicationId],
    readable: async ({ publicationId }) => publicationId !== t.publicationId,
    tenantId: TENANT,
  });
  assert.equal(hidden.get(diagram.publicationId).theme.name, "base");
  assert.deepEqual(hidden.get(diagram.publicationId).defaults, []);
});

test("an approval records the document design and the theme it resolved, a theme its parent", async () => {
  clearDesignResolutionCache();
  const w = world();
  const parent = w.publish("theme", themeAt("1.0.0"));
  const child = YAML.stringify({
    theme: "event",
    version: "1.0.0",
    extends: "corporate",
  });
  const docDesign = YAML.stringify(
    YAML.parse(
      readFileSync(
        new URL(
          "../../tests/fixtures/design/whitepaper.document-design.yaml",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );
  const dd = w.publish("document-design", docDesign);
  const docText = "---\ntitle: Paper\ndesign: whitepaper\n---\n\n# Paper\n";
  const doc = w.publish("doc", docText);
  const rows = await recordApprovalDesigns(w.tx, {
    kind: "doc",
    publicationId: doc.publicationId,
    documentId: doc.documentId,
    number: 1,
    text: docText,
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(rows.design.designPublicationId, dd.publicationId);
  assert.equal(rows.design.pinned, false);
  assert.equal(rows.theme.themePublicationId, parent.publicationId);
  assert.equal(rows.theme.pinned, true, "the design pins theme-version 1.0.0");
  assert.equal(w.written.design.length, 1);
  assert.equal(w.written.theme.length, 1);

  const own = w.publish("theme", child);
  const themeRows = await recordApprovalDesigns(w.tx, {
    kind: "theme",
    publicationId: own.publicationId,
    documentId: own.documentId,
    number: 1,
    text: child,
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(themeRows.theme.themePublicationId, parent.publicationId);
  assert.equal(themeRows.theme.name, "corporate");
  // Base and an unreadable theme record nothing.
  const plain = w.publish("diagram", "theme: base\n");
  assert.deepEqual(
    await recordApprovalDesigns(w.tx, {
      kind: "diagram",
      publicationId: plain.publicationId,
      documentId: plain.documentId,
      number: 1,
      text: "theme: base\n",
      readable: everyone,
      tenantId: TENANT,
    }),
    { design: null, theme: null },
  );
  assert.equal(w.written.theme.length, 2);
});

/** Approves `text` of `kind` as publication `pub` the way review-services does: row first. */
const approveAs = (w, kind, pub, text, readable = everyone) =>
  recordApprovalDesigns(w.tx, {
    kind,
    publicationId: pub.publicationId,
    documentId: pub.documentId,
    number: pub.number,
    text,
    readable,
    tenantId: TENANT,
  });
const liveOf = async (w, pub) =>
  (
    await resolvePublications(w.tx, {
      publicationIds: [pub.publicationId],
      readable: everyone,
      tenantId: TENANT,
    })
  ).get(pub.publicationId);

test("a design approved in this process keeps its theme's major without a cache clear", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  // The approval inserts the publication, then records what it resolves: the read of every
  // design publication in between must not keep the new one cached without its record.
  const text = await design("1.0.0");
  const pub = w.publish("story-template", text);
  const rows = await approveAs(w, "story-template", pub, text);
  assert.equal(rows.theme.version, "1.0.0");
  w.publish("theme", themeAt("2.0.0"), { documentId: t1.documentId });
  const live = await liveOf(w, pub);
  assert.equal(live.theme.version, "1.0.0", "the new major is held back");
  const link = live.chain.find((l) => l.layer === "theme");
  assert.equal(link.rule, "same-major");
  assert.equal(link.heldBack, "2.0.0");
});

test("a story on the default story design records its version and keeps that major", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t = w.publish("theme", themeAt("1.0.0"));
  const d1 = w.publish("story-template", await design("1.0.0"), {
    record: {
      theme: {
        publicationId: t.publicationId,
        name: "corporate",
        version: "1.0.0",
      },
    },
  });
  w.defaults.push({ kind: "story-template", documentId: d1.documentId });
  const text = story("");
  const pub = w.publish("story", text);
  const rows = await approveAs(w, "story", pub, text);
  assert.equal(rows.template?.templatePublicationId, d1.publicationId);
  assert.equal(rows.template.version, "1.0.0");
  assert.equal(rows.template.pinned, false);
  assert.equal(w.written.template.length, 1);
  w.publish("story-template", await design("2.0.0"), {
    documentId: d1.documentId,
  });
  const live = await liveOf(w, pub);
  assert.deepEqual(live.defaults, ["story-template"]);
  assert.equal(live.design.version, "1.0.0", "the new major is held back");
  const link = live.chain.find((l) => l.layer === "design");
  assert.equal(link.rule, "same-major");
  // A story naming its template is recorded by recordStoryTemplate, never twice here.
  const named = story();
  const other = w.publish("story", named);
  assert.equal((await approveAs(w, "story", other, named)).template, undefined);
  assert.equal(w.written.template.length, 1);
});

test("an approval decides readability only for the subject's chain", async () => {
  clearDesignResolutionCache();
  const w = world();
  w.publish("theme", themeAt("1.0.0"));
  for (let i = 0; i < 20; i++)
    w.publish(
      "theme",
      YAML.stringify({ ...theme, theme: `other-${i}`, version: "1.0.0" }),
    );
  const text = "theme: corporate\nnodes: []\n";
  const pub = w.publish("diagram", text);
  const asked = [];
  const rows = await approveAs(w, "diagram", pub, text, async (p) => {
    asked.push(p.publicationId);
    return true;
  });
  assert.equal(rows.theme.name, "corporate");
  assert.equal(asked.length, 1, "only the theme the diagram names");
});

test("a theme approval is judged on effective manifests and keeps one name per document", async () => {
  clearDesignResolutionCache();
  const w = world();
  const first = w.publish("theme", themeAt("1.0.0"));
  const refusal = async (documentId, text) => {
    try {
      await checkDesignApproval(w.tx, {
        kind: "theme",
        documentId,
        text,
        readable: everyone,
        tenantId: TENANT,
      });
    } catch (error) {
      assert.equal(error.code, "template-version-refused");
      return error.reasons;
    }
    return null;
  };
  // A changed value is a patch.
  assert.equal(
    await refusal(first.documentId, themeAt("1.0.1", "#123456")),
    null,
  );
  // Removing an override that changes a value suggests a minor; only a major constrains the
  // step (as for story templates), so a patch number is accepted.
  const { brand: _brand, ...noBrand } = theme;
  assert.equal(
    await refusal(
      first.documentId,
      YAML.stringify({ ...noBrand, version: "1.0.1" }),
    ),
    null,
  );
  // A version that does not move forward is refused in plain words.
  const [sentence] = await refusal(
    first.documentId,
    themeAt("1.0.0", "#123456"),
  );
  assert.match(sentence, /1\.0\.0/);
  assert.doesNotMatch(sentence, /\/effective|brand\.accent/);
  // Another document may not publish the name; a document may not rename its theme.
  assert.match(
    (await refusal(randomUUID(), themeAt("3.0.0")))[0],
    /Another theme document already publishes this name/,
  );
  assert.match(
    (
      await refusal(
        first.documentId,
        YAML.stringify({ ...theme, theme: "other", version: "2.0.0" }),
      )
    )[0],
    /cannot rename it/,
  );
  assert.match(
    (await refusal(first.documentId, "theme: [")).at(0),
    /not valid/,
  );
});

test("a story follows its template's approved major (same-major rule)", async () => {
  const w = world();
  const doc = randomUUID();
  const pubs = {};
  for (const version of ["1.0.0", "1.1.0", "2.0.0"])
    pubs[version] = w.publish("story-template", await design(version), {
      documentId: doc,
    });
  const house = (version) => ({ name: "house", version });
  const pick = async (options, readable = everyone) =>
    (await resolveTemplate(w.tx, { name: "house", readable, ...options }))
      ?.version ?? null;
  assert.equal(await pick({}), "2.0.0", "never approved: the highest");
  assert.equal(await pick({ approved: house("1.0.0") }), "1.1.0", "same major");
  assert.equal(await pick({ approved: house("2.0.0") }), "2.0.0");
  assert.equal(
    await pick({ version: "1.0.0", approved: house("2.0.0") }),
    "1.0.0",
  );
  assert.equal(
    await pick(
      { approved: house("1.0.0") },
      async ({ publicationId }) =>
        publicationId !== pubs["1.1.0"].publicationId,
    ),
    "1.0.0",
    "an unreadable version is skipped, never another major",
  );
  assert.equal(
    await pick({ approved: house("3.0.0") }),
    null,
    "no publication of the approved major",
  );
});

test("a story design approval is judged on effective manifests when the approver resolves them", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t = w.publish("theme", themeAt("1.0.0"));
  const first = w.publish("story-template", await design("1.0.0"), {
    record: {
      theme: {
        publicationId: t.publicationId,
        name: "corporate",
        version: "1.0.0",
      },
    },
  });
  const pairs = [];
  const effective = async (manifest) => {
    const pair = await effectivePair(w.tx, {
      kind: "story-template",
      documentId: first.documentId,
      manifest,
      readable: everyone,
      tenantId: TENANT,
    });
    pairs.push(pair);
    return pair;
  };
  const approve = async (text) =>
    checkTemplateApproval(w.tx, {
      documentId: first.documentId,
      text,
      effective,
    }).then(
      () => null,
      (error) => {
        if (!error.reasons) throw error;
        return error.reasons;
      },
    );
  const base = YAML.parse(await design("1.0.0"));
  // A changed token value is a patch.
  const recoloured = {
    ...base,
    version: "1.0.1",
    tokens: { ...base.tokens, accent: "#123456" },
  };
  assert.equal(await approve(YAML.stringify(recoloured)), null);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].previousVersion, "1.0.0");
  assert.equal(pairs[0].previous.tokens.accent, base.tokens.accent);
  assert.equal(pairs[0].next.tokens.accent, "#123456");
  // A raised contrast minimum narrows: refused as a patch on the effective manifests too.
  const stricter = {
    ...base,
    version: "1.0.1",
    contrast: { ...base.contrast, minimum: base.contrast.minimum + 1 },
  };
  const refused = await approve(YAML.stringify(stricter));
  assert.equal(pairs.length, 2);
  assert.match(refused[0], /major/);
});

const themeNamed = (name, version, accent) =>
  YAML.stringify({
    ...theme,
    theme: name,
    version,
    brand: { ...theme.brand, accent },
  });

test("a story that switches to another template follows that template's latest", async () => {
  clearDesignResolutionCache();
  const w = world();
  const house = randomUUID();
  const h1 = w.publish("story-template", await design("1.0.0"), {
    documentId: house,
  });
  w.publish("story-template", await design("2.0.0"), { documentId: house });
  w.publish("story-template", await design("2.0.0", { template: "brand" }));
  // Last approved on house 1.0.0; its head now names brand (published only as 2.0.0).
  const s1 = w.publish("story", story(), {
    record: {
      template: {
        publicationId: h1.publicationId,
        name: "house",
        version: "1.0.0",
      },
    },
  });
  const approved = await approvedTemplateVersion(w.tx, s1.documentId);
  assert.deepEqual(approved, { name: "house", version: "1.0.0" });
  const head = story("template: brand\n");
  const found = await resolveTemplate(w.tx, {
    ...presentationFront(head),
    approved,
    readable: everyone,
  });
  assert.equal(found?.name, "brand");
  assert.equal(found?.version, "2.0.0", "brand's own line: its latest");
  // While it names house the recorded major still holds.
  const held = await resolveTemplate(w.tx, {
    ...presentationFront(story()),
    approved,
    readable: everyone,
  });
  assert.equal(held.version, "1.0.0");
  // The next approval records brand, from the previous publication's record.
  const row = await recordStoryTemplate(w.tx, {
    publicationId: randomUUID(),
    documentId: s1.documentId,
    text: head,
    readable: everyone,
    approved,
  });
  assert.equal(row?.name, "brand");
  assert.equal(row.version, "2.0.0");
});

test("a design that switches to another theme follows that theme's latest", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0", "#009845"));
  const event = randomUUID();
  w.publish("theme", themeNamed("event", "1.0.0", "#111111"), {
    documentId: event,
  });
  const e2 = w.publish("theme", themeNamed("event", "2.0.0", "#222222"), {
    documentId: event,
  });
  const record = {
    theme: {
      publicationId: t1.publicationId,
      name: "corporate",
      version: "1.0.0",
    },
  };
  const d1 = w.publish("story-template", await design("1.0.0"), { record });
  // The next version of the design names theme event: corporate's 1.0.0 is no line of event.
  const next = await design("1.1.0", { theme: "event" });
  const pair = await effectivePair(w.tx, {
    kind: "story-template",
    documentId: d1.documentId,
    manifest: YAML.parse(next),
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(pair.previous.effective.light.roles["brand.accent"], "#009845");
  assert.equal(pair.next.effective.light.roles["brand.accent"], "#222222");
  const d2 = w.publish("story-template", next, { documentId: d1.documentId });
  const rows = await approveAs(w, "story-template", d2, next);
  assert.equal(rows.theme?.themePublicationId, e2.publicationId);
  assert.equal(rows.theme.version, "2.0.0");
  // A theme that changes the theme it extends follows the new parent's latest too.
  const child = (parent) =>
    YAML.stringify({ theme: "campaign", version: "1.0.0", extends: parent });
  const c1 = w.publish("theme", child("corporate"), { record });
  const c2 = w.publish("theme", child("event"), {
    documentId: c1.documentId,
  });
  const parentRows = await approveAs(w, "theme", c2, child("event"));
  assert.equal(parentRows.theme?.name, "event");
  assert.equal(parentRows.theme.version, "2.0.0");
});

test("a story on the default story design follows a new tenant default's latest", async () => {
  clearDesignResolutionCache();
  const w = world();
  const d1 = w.publish("story-template", await design("1.0.0"));
  w.defaults.push({ kind: "story-template", documentId: d1.documentId });
  const text = story("");
  const pub = w.publish("story", text);
  const rows = await approveAs(w, "story", pub, text);
  assert.equal(rows.template?.name, "house");
  assert.equal(rows.template.version, "1.0.0");
  // The tenant chooses another default story design, published as 1.1.0 and 2.0.0.
  const brand = randomUUID();
  for (const version of ["1.1.0", "2.0.0"])
    w.publish("story-template", await design(version, { template: "brand" }), {
      documentId: brand,
    });
  w.defaults.push({ kind: "story-template", documentId: brand });
  const live = await liveOf(w, pub);
  assert.deepEqual(live.defaults, ["story-template"]);
  assert.equal(live.design.name, "brand");
  assert.equal(live.design.version, "2.0.0", "the new default's latest");
  assert.equal(live.chain.find((l) => l.layer === "design").rule, "latest");
  // Back on house, the recorded major holds again.
  w.defaults.push({ kind: "story-template", documentId: d1.documentId });
  w.publish("story-template", await design("2.0.0"), {
    documentId: d1.documentId,
  });
  assert.equal((await liveOf(w, pub)).design.version, "1.0.0");
});

test("a design approval's comparison decides readability only for the chains it compares", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t = w.publish("theme", themeAt("1.0.0"));
  for (let i = 0; i < 20; i++)
    w.publish(
      "theme",
      YAML.stringify({ ...theme, theme: `other-${i}`, version: "1.0.0" }),
    );
  const d1 = w.publish("story-template", await design("1.0.0"), {
    record: {
      theme: {
        publicationId: t.publicationId,
        name: "corporate",
        version: "1.0.0",
      },
    },
  });
  const asked = [];
  const pair = await effectivePair(w.tx, {
    kind: "story-template",
    documentId: d1.documentId,
    manifest: YAML.parse(await design("1.0.1")),
    readable: async (p) => {
      asked.push(p.publicationId);
      return true;
    },
    tenantId: TENANT,
  });
  assert.equal(pair.previousVersion, "1.0.0");
  assert.deepEqual(asked, [t.publicationId], "only the theme both name");
});
