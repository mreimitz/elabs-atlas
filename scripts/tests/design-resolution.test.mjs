import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import {
  checkDesignApproval,
  clearDesignResolutionCache,
  effectivePair,
  followerIndex,
  impactIndexes,
  loadDesignEntries,
  presentResolution,
  recordApprovalDesigns,
  resolvePublications,
  resolveSubject,
  subjectData,
} from "../../server/managed/design-resolution.mjs";
import {
  approvedTemplateVersion,
  checkTemplateApproval,
  presentationFront,
  recordStoryTemplate,
  resolveTemplate,
} from "../../server/managed/story-templates.mjs";
import { newPackageTexts } from "../../server/managed/design-start.mjs";
import { SHIPPED_BASE } from "../../src/spec/theme-resolution.mjs";
import { decidedFirst } from "./helpers/design-worlds.mjs";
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

const recordOf = (row, name, version) => ({
  documentId: row.documentId,
  publicationId: row.publicationId,
  name,
  version,
});

/** A theme and a story design that uses it, each released `releases` times (1.0.0, 1.1.0, ...). */
async function releasedWorld(releases) {
  clearDesignResolutionCache();
  const w = world();
  const themes = [];
  const designs = [];
  for (let n = 0; n < releases; n++) {
    const version = `1.${n}.0`;
    themes.push(
      w.publish("theme", themeAt(version), {
        documentId: themes[0]?.documentId,
      }),
    );
    designs.push(
      w.publish("story-template", await design(version), {
        documentId: designs[0]?.documentId,
        record: { theme: recordOf(themes[n], "corporate", version) },
      }),
    );
  }
  w.defaults.push(
    { kind: "theme", documentId: themes[0].documentId },
    { kind: "story-template", documentId: designs[0].documentId },
  );
  const reader = w.publish("story", story(), {
    record: {
      template: recordOf(designs[0], "house", "1.0.0"),
      theme: recordOf(themes[0], "corporate", "1.0.0"),
    },
  });
  return { w, themes, designs, reader };
}

test("the number of releases adds no permission decisions for a reader or an approval", async () => {
  const { w, themes, designs, reader } = await releasedWorld(30);
  const counted = (refused = new Set()) => {
    const asked = [];
    return {
      asked,
      readable: async ({ publicationId }) => {
        asked.push(publicationId);
        return !refused.has(publicationId);
      },
    };
  };
  const read = async (publicationId, readable) =>
    (
      await resolvePublications(w.tx, {
        publicationIds: [publicationId],
        readable,
        tenantId: TENANT,
      })
    ).get(publicationId);
  const newest = [themes[29].publicationId, designs[29].publicationId];

  const story30 = counted();
  const shown = await read(reader.publicationId, story30.readable);
  assert.equal(shown.design.version, "1.29.0");
  assert.equal(shown.theme.version, "1.29.0");
  assert.deepEqual(story30.asked.sort(), [...newest].sort());

  const design30 = counted();
  await read(designs[29].publicationId, design30.readable);
  assert.deepEqual(design30.asked.sort(), [...newest].sort());

  const approval = counted();
  await recordApprovalDesigns(w.tx, {
    kind: "story",
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    text: story(),
    readable: approval.readable,
    tenantId: TENANT,
  });
  assert.equal(w.written.theme.at(-1).version, "1.29.0");
  assert.deepEqual(approval.asked.sort(), [...newest].sort());

  const release = counted();
  await effectivePair(w.tx, {
    kind: "theme",
    documentId: themes[0].documentId,
    manifest: YAML.parse(themeAt("1.30.0")),
    readable: release.readable,
    tenantId: TENANT,
  });
  assert.deepEqual(release.asked.sort(), [...newest].sort());

  const impact = counted();
  const subject = {
    kind: "story",
    data: { template: "house" },
    records: w.records.get(reader.publicationId),
    publicationId: reader.publicationId,
  };
  const indexes = await impactIndexes(
    w.tx,
    await loadDesignEntries(w.tx, TENANT),
    {
      proposed: [
        {
          kind: "theme",
          documentId: themes[0].documentId,
          manifest: YAML.parse(themeAt("1.30.0")),
        },
      ],
      readable: impact.readable,
      subjects: [subject],
    },
  );
  assert.equal(
    (await resolveSubject(subject, indexes.current)).theme.version,
    "1.29.0",
  );
  assert.equal(
    (await resolveSubject(subject, indexes.proposed)).theme.version,
    "1.30.0",
  );
  assert.deepEqual([...new Set(impact.asked)].sort(), [...newest].sort());

  // A version the reader may not read is asked, refused and never used; the next one is.
  const without = counted(
    new Set([themes[29].publicationId, themes[28].publicationId]),
  );
  const older = await read(reader.publicationId, without.readable);
  assert.equal(older.theme.version, "1.27.0");
  assert.equal(older.theme.publicationId, themes[27].publicationId);
  assert.deepEqual(
    without.asked.sort(),
    [...newest, themes[28].publicationId, themes[27].publicationId].sort(),
  );

  // A reader who may read no version of the theme is asked for each one, once, as before: every
  // refusal leaves the next version as a candidate.
  const none = counted(new Set(themes.map((row) => row.publicationId)));
  const bare = await read(reader.publicationId, none.readable);
  assert.equal(bare.theme.name, "base");
  assert.equal(none.asked.length, themes.length + 1);
});

test("a result is the one over every readable version, in generated worlds", async () => {
  // mulberry32: the same worlds in every run.
  let seed = 20261207;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(random() * n);
  const pick = (list) => list[below(list.length)];
  const chance = (p) => random() < p;
  const VERSIONS = ["1.0.0", "1.1.0", "1.2.0", "2.0.0", "2.1.0", "3.0.0"];
  const seen = {
    heldBack: 0,
    problems: 0,
    refused: 0,
    pin: 0,
    parent: 0,
    indexed: 0,
    document: 0,
    documentDefault: 0,
  };
  const sample = await sampleDesign();
  for (let round = 0; round < 24; round++) {
    clearDesignResolutionCache();
    const w = world();
    const rows = { theme: [], "story-template": [], "document-design": [] };
    const release = (kind, name, documentId, text, version, record) => {
      const row = w.publish(kind, text, { documentId, record });
      rows[kind].push({ ...row, name, version });
    };
    const recordFor = (kind, names) => {
      const name = pick(names);
      const of = rows[kind].filter((row) => row.name === name);
      const row = of.length && chance(0.7) ? pick(of) : null;
      return row ? recordOf(row, row.name, row.version) : undefined;
    };
    // Themes: "root" extends base, "corporate" extends root or base, "deep" extends corporate.
    for (const [name, parents] of [
      ["root", [null]],
      ["corporate", ["root", "root", null, "missing"]],
      ["deep", ["corporate"]],
    ]) {
      const documents = [randomUUID(), randomUUID()];
      for (const version of VERSIONS.filter(() => chance(0.7))) {
        const parent = pick(parents);
        release(
          "theme",
          name,
          chance(0.85) ? documents[0] : documents[1],
          YAML.stringify({
            ...theme,
            theme: name,
            version,
            extends: parent ?? "base",
            brand: {
              ...theme.brand,
              accent: `#${below(0xffffff).toString(16).padStart(6, "0")}`,
            },
          }),
          version,
          parent ? { theme: recordFor("theme", [parent]) } : undefined,
        );
      }
    }
    for (const name of ["house", "other"]) {
      const documentId = randomUUID();
      for (const version of VERSIONS.filter(() => chance(0.7))) {
        const link = pick(["corporate", "deep", "root", "missing", null]);
        const { theme: _theme, ...rest } = sample;
        release(
          "story-template",
          name,
          documentId,
          YAML.stringify({
            ...rest,
            template: name,
            version,
            ...(link ? { theme: link } : {}),
            ...(link && chance(0.2) ? { "theme-version": pick(VERSIONS) } : {}),
          }),
          version,
          { theme: recordFor("theme", [link ?? "root"]) },
        );
      }
    }
    for (const name of ["paper", "letter"]) {
      const documentId = randomUUID();
      for (const version of VERSIONS.filter(() => chance(0.7))) {
        // A document design always names its theme.
        const link = pick(["corporate", "deep", "root", "missing", "base"]);
        release(
          "document-design",
          name,
          documentId,
          YAML.stringify({
            design: name,
            version,
            family: "whitepaper",
            label: name,
            overrides: {
              document: {
                band: `#${below(0xffffff).toString(16).padStart(6, "0")}`,
              },
            },
            theme: link,
            ...(chance(0.2) ? { "theme-version": pick(VERSIONS) } : {}),
          }),
          version,
          { theme: recordFor("theme", [link]) },
        );
      }
    }
    const KINDS = Object.keys(rows);
    for (const kind of KINDS)
      if (rows[kind].length && chance(0.7))
        w.defaults.push({ kind, documentId: pick(rows[kind]).documentId });
    const subjects = [];
    for (let i = 0; i < 4; i++) {
      const name = pick(["house", "other", null]);
      subjects.push(
        w.publish(
          "story",
          story(
            name
              ? `template: ${name}\n${chance(0.2) ? `template-version: ${pick(VERSIONS)}\n` : ""}`
              : "",
          ),
          {
            record: {
              template: recordFor("story-template", [name ?? "house"]),
              theme: recordFor("theme", ["corporate", "deep", "root"]),
            },
          },
        ),
      );
      const paper = pick(["paper", "letter", null]);
      subjects.push(
        w.publish(
          "doc",
          `---\ntitle: Note\n${paper ? `design: ${paper}\n` : ""}${paper && chance(0.2) ? `design-version: ${pick(VERSIONS)}\n` : ""}---\n\n# Note\n`,
          {
            record: {
              design: recordFor("document-design", [paper ?? "paper"]),
              theme: recordFor("theme", ["corporate", "deep", "root"]),
            },
          },
        ),
      );
      const link = pick(["corporate", "deep", "root", null]);
      subjects.push(
        w.publish("diagram", `${link ? `theme: ${link}\n` : ""}nodes: []\n`, {
          record: { theme: recordFor("theme", [link ?? "root"]) },
        }),
      );
    }
    for (const kind of KINDS)
      if (rows[kind].length) subjects.push(pick(rows[kind]), pick(rows[kind]));
    const share = pick([0, 0.2, 0.6, 1]);
    const refused = new Set(
      Object.values(rows)
        .flat()
        .filter(() => chance(share))
        .map((row) => row.publicationId),
    );
    const readable = async ({ publicationId }) => !refused.has(publicationId);
    const designs = await loadDesignEntries(w.tx, TENANT);
    for (const view of ["live", "as-approved"]) {
      const asOne = await resolvePublications(w.tx, {
        publicationIds: subjects.map((s) => s.publicationId),
        view,
        readable,
        tenantId: TENANT,
      });
      const texts = await w.tx.designRecords.revisionTexts(
        subjects.map((s) => s.revisionId),
      );
      for (const s of subjects) {
        const subject = {
          kind: s.kind,
          data: subjectData(s.kind, texts.get(s.revisionId)),
          records: w.records.get(s.publicationId) ?? null,
          publicationId: s.publicationId,
        };
        assert.ok(subject.data, `a valid ${s.kind}`);
        // Every version of every name the subject reaches, decided first.
        const all = await resolveSubject(
          subject,
          decidedFirst(designs, [subject], refused),
          { view },
        );
        const alone = (
          await resolvePublications(w.tx, {
            publicationIds: [s.publicationId],
            view,
            readable,
            tenantId: TENANT,
          })
        ).get(s.publicationId);
        assert.deepEqual(alone, all, `round ${round}, ${s.kind}, ${view}`);
        assert.deepEqual(asOne.get(s.publicationId), all);
        for (const { publicationId } of refused)
          assert.ok(
            publicationId === s.publicationId ||
              !JSON.stringify(alone.chain).includes(publicationId),
            "no refused version in a result",
          );
        for (const link of all.chain) {
          if (link.rule !== "own") assert.ok(!refused.has(link.publicationId));
          if (link.heldBack) seen.heldBack += 1;
          if (link.rule === "pin") seen.pin += 1;
          if (link.layer === "parent") seen.parent += 1;
          if (
            s.kind === "doc" &&
            link.kind === "document-design" &&
            link.publicationId
          )
            seen[subject.data.design ? "document" : "documentDefault"] += 1;
        }
        if (all.problems.length) seen.problems += 1;
      }
    }
    if (refused.size) seen.refused += 1;
    // What an impact report resolves its followers with gives the same answers.
    const manifests = await w.tx.designRecords.revisionTexts(
      subjects.map((s) => s.revisionId),
    );
    const followers = subjects.map((s) => ({
      kind: s.kind,
      data: subjectData(s.kind, manifests.get(s.revisionId)),
      records: w.records.get(s.publicationId) ?? null,
      publicationId: s.publicationId,
    }));
    const index = await followerIndex(w.tx, designs, {
      readable,
      subjects: followers,
    });
    for (const subject of followers) {
      assert.deepEqual(
        await resolveSubject(subject, index),
        await resolveSubject(
          subject,
          decidedFirst(designs, [subject], refused),
        ),
      );
      seen.indexed += 1;
    }
  }
  for (const [what, count] of Object.entries(seen))
    assert.ok(count >= 10, `the worlds cover ${what} (${count})`);
});

test("a subject resolves the same alone and after another that uses a tied version", async () => {
  clearDesignResolutionCache();
  const w = world();
  w.publish("theme", themeAt("1.0.0"));
  // Equal in value, spelled differently: which one is followed depends on the order of the list.
  const first = w.publish("story-template", await design("1.0.0-1"));
  const second = w.publish("story-template", await design("1.0.0-01"), {
    documentId: first.documentId,
  });
  const pinned = (version) =>
    w.publish(
      "story",
      story(`template: house\ntemplate-version: ${version}\n`),
    );
  const pins = [pinned("1.0.0-1"), pinned("1.0.0-01")];
  const follower = w.publish("story", story());
  const read = async (...rows) =>
    (
      await resolvePublications(w.tx, {
        publicationIds: rows.map((row) => row.publicationId),
        view: "live",
        readable: async () => true,
        tenantId: TENANT,
      })
    ).get(follower.publicationId).design.publicationId;
  const alone = await read(follower);
  assert.ok([first.publicationId, second.publicationId].includes(alone));
  for (const order of [pins, [...pins].reverse(), [pins[0]], [pins[1]]])
    assert.equal(await read(...order, follower), alone);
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

/**
 * DG-611: `world()` plus one design system `house-pack` (theme `corporate`, story design
 * `house`) whose current release a folder names; `folderOf` maps document IDs to that folder.
 */
async function folderWorld() {
  const w = world();
  const t = w.publish("theme", themeAt("1.0.0", "#123456"));
  const d = w.publish("story-template", await design("1.0.0"));
  const revisionId = randomUUID();
  const texts = new Map([
    [
      revisionId,
      YAML.stringify({
        package: "house-pack",
        version: "1.0.0",
        theme: "corporate",
        "theme-version": "1.0.0",
      }),
    ],
  ]);
  const pack = {
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    revisionId,
    createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    current: true,
    text: texts.get(revisionId),
    members: [
      ["theme", "corporate", t],
      ["story-template", "house", d],
    ].map(([kind, name, row]) => ({
      kind,
      name,
      version: "1.0.0",
      memberPublicationId: row.publicationId,
      memberDocumentId: row.documentId,
    })),
  };
  const folderId = randomUUID();
  const inFolder = new Set();
  w.tx.designRecords.packagePublications = async () => [{ ...pack }];
  w.tx.folderDesignSystems = {
    forDocuments: async (ids) =>
      new Map(
        ids
          .filter((id) => inFolder.has(id))
          .map((id) => [
            id,
            { folderId, packageId: pack.documentId, depth: 0 },
          ]),
      ),
  };
  return { ...w, t, d, pack, folderId, inFolder };
}

test("DG-611: content that names no design follows its nearest folder's design system", async () => {
  clearDesignResolutionCache();
  const w = await folderWorld();
  const bare = w.publish("diagram", "nodes: []\n");
  const follow = w.publish("diagram", "theme: follow\nnodes: []\n");
  const outside = w.publish("diagram", "nodes: []\n");
  const deck = w.publish("story", story(""));
  for (const row of [bare, follow, deck]) w.inFolder.add(row.documentId);
  const resolved = await resolvePublications(w.tx, {
    publicationIds: [
      bare.publicationId,
      follow.publicationId,
      outside.publicationId,
      deck.publicationId,
    ],
    readable: everyone,
    tenantId: TENANT,
  });
  for (const row of [bare, follow]) {
    const r = resolved.get(row.publicationId);
    assert.equal(r.theme.name, "corporate");
    assert.deepEqual(r.defaults, []);
    assert.deepEqual(r.source, {
      step: "folder",
      folderId: w.folderId,
      packageId: w.pack.documentId,
    });
    assert.equal(r.effective.light.roles["brand.accent"], "#123456");
  }
  const o = resolved.get(outside.publicationId);
  assert.equal(o.theme.name, "base");
  assert.equal(o.source.step, "default");
  const s = resolved.get(deck.publicationId);
  assert.equal(s.design.name, "house");
  assert.equal(s.source.step, "folder");
  assert.equal(presentResolution(s).source.step, "folder");
});

test("DG-611: an own choice wins over the folder, and a folder's system reads through the asset", async () => {
  clearDesignResolutionCache();
  const w = await folderWorld();
  const own = w.publish("diagram", "theme: base\nnodes: []\n");
  const bare = w.publish("diagram", "nodes: []\n");
  w.inFolder.add(own.documentId);
  w.inFolder.add(bare.documentId);
  // The reader may not read the theme, the design or the package on their own.
  const hidden = new Set([w.t.publicationId, w.pack.publicationId]);
  const resolved = await resolvePublications(w.tx, {
    publicationIds: [own.publicationId, bare.publicationId],
    readable: async ({ publicationId }) => !hidden.has(publicationId),
    tenantId: TENANT,
  });
  assert.equal(resolved.get(own.publicationId).theme.name, "base");
  assert.equal(resolved.get(own.publicationId).source.step, "own");
  const b = resolved.get(bare.publicationId);
  assert.equal(b.theme.name, "corporate");
  assert.equal(b.effective.light.roles["brand.accent"], "#123456");
  // Alone, without the folder, the same reader reads nothing of it.
  w.inFolder.clear();
  clearDesignResolutionCache();
  const alone = await resolvePublications(w.tx, {
    publicationIds: [bare.publicationId],
    readable: async ({ publicationId }) => !hidden.has(publicationId),
    tenantId: TENANT,
  });
  assert.equal(alone.get(bare.publicationId).theme.name, "base");
});

test("DG-611: as approved, following content keeps the design its approval recorded", async () => {
  clearDesignResolutionCache();
  const w = await folderWorld();
  const bare = w.publish("diagram", "nodes: []\n");
  w.inFolder.add(bare.documentId);
  const resolution = await resolveSubject(
    {
      kind: "diagram",
      data: { nodes: [] },
      records: {
        theme: {
          documentId: w.t.documentId,
          publicationId: w.t.publicationId,
          name: "corporate",
          version: "1.0.0",
          pinned: false,
        },
      },
      publicationId: bare.publicationId,
      folder: null,
    },
    await (
      await import("../../server/managed/design-resolution.mjs")
    ).loadVisitedIndex(w.tx, {
      readable: everyone,
      tenantId: TENANT,
      subjects: [{ kind: "diagram", data: { nodes: [] }, folder: null }],
    }),
    { view: "as-approved" },
  );
  assert.equal(resolution.theme.name, "corporate");
  assert.equal(resolution.source.step, "as-approved");
});

test("DG-611: a folder's grant reaches only the assets that follow that folder, never another asset in the batch", async () => {
  clearDesignResolutionCache();
  const w = await folderWorld();
  // `chooser` lies outside the folder and names the hidden theme itself; `bare` follows the
  // folder. The reader may not read the theme, the design or the package on their own.
  const chooser = w.publish("diagram", "theme: corporate\nnodes: []\n");
  const bare = w.publish("diagram", "nodes: []\n");
  w.inFolder.add(bare.documentId);
  const hidden = new Set([w.t.publicationId, w.pack.publicationId]);
  const readable = async ({ publicationId }) => !hidden.has(publicationId);
  for (const order of [
    [chooser, bare],
    [bare, chooser],
  ]) {
    clearDesignResolutionCache();
    const resolved = await resolvePublications(w.tx, {
      publicationIds: order.map((row) => row.publicationId),
      readable,
      tenantId: TENANT,
    });
    const b = resolved.get(bare.publicationId);
    assert.equal(b.theme.name, "corporate", "the follower reads through it");
    assert.equal(b.source.step, "folder");
    const c = resolved.get(chooser.publicationId);
    assert.notEqual(
      c.theme?.name,
      "corporate",
      "another asset's own choice gains nothing from the follower's folder",
    );
    assert.notEqual(c.effective.light.roles["brand.accent"], "#123456");
  }
});

test("DG-611: a folder design system resolves through the nearest folder once it has a publication", async () => {
  clearDesignResolutionCache();
  const w = await folderWorld();
  const bare = w.publish("diagram", "nodes: []\n");
  w.inFolder.add(bare.documentId);
  const resolve = async () =>
    (
      await resolvePublications(w.tx, {
        publicationIds: [bare.publicationId],
        readable: everyone,
        tenantId: TENANT,
      })
    ).get(bare.publicationId);
  // Started in the folder, not yet published: its folder follows the workspace default.
  const published = w.tx.designRecords.packagePublications;
  w.tx.designRecords.packagePublications = async () => [];
  const before = await resolve();
  assert.equal(before.theme.name, "base");
  assert.equal(before.source.step, "default");
  // Its owner publishes it without review: the folder's content draws on it at once.
  w.tx.designRecords.packagePublications = published;
  clearDesignResolutionCache();
  const after = await resolve();
  assert.equal(after.theme.name, "corporate");
  assert.deepEqual(after.source, {
    step: "folder",
    folderId: w.folderId,
    packageId: w.pack.documentId,
  });
});

test("DG-611: a folder design system based on an official one follows the official system's later versions", async () => {
  clearDesignResolutionCache();
  const w = world();
  // The official design system's theme, `corporate`, at its first version.
  const official = w.publish("theme", themeAt("1.0.0", "#123456"));
  // "Start from" it in a folder: the new system's theme is the draft the service starts
  // (`newPackageTexts` with `extendsTheme`, content-services `officialTheme`), unchanged.
  const { members } = newPackageTexts({
    name: "house-pack",
    label: "House",
    extendsTheme: "corporate",
  });
  const houseText = members.find((m) => m.kind === "theme").text;
  assert.equal(YAML.parse(houseText).extends, "corporate");
  const house = w.publish("theme", houseText);
  // Its owner publishes it in place: the approval records the official theme it extends.
  const recorded = await recordApprovalDesigns(w.tx, {
    kind: "theme",
    publicationId: house.publicationId,
    documentId: house.documentId,
    number: house.number,
    text: houseText,
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(recorded.theme?.name, "corporate");
  assert.equal(recorded.theme?.version, "1.0.0");
  assert.equal(recorded.theme?.themePublicationId, official.publicationId);
  const revisionId = randomUUID();
  const pack = {
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    revisionId,
    createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    current: true,
    text: YAML.stringify({
      package: "house-pack",
      version: "1.0.0",
      theme: "house-pack",
      "theme-version": "1.0.0",
    }),
    members: [
      {
        kind: "theme",
        name: "house-pack",
        version: "1.0.0",
        memberPublicationId: house.publicationId,
        memberDocumentId: house.documentId,
      },
    ],
  };
  const folderId = randomUUID();
  const diagram = w.publish("diagram", "nodes: []\n");
  w.tx.designRecords.packagePublications = async () => [{ ...pack }];
  w.tx.folderDesignSystems = {
    forDocuments: async (ids) =>
      new Map(
        ids
          .filter((id) => id === diagram.documentId)
          .map((id) => [
            id,
            { folderId, packageId: pack.documentId, depth: 0 },
          ]),
      ),
  };
  const resolve = async () => {
    clearDesignResolutionCache();
    return (
      await resolvePublications(w.tx, {
        publicationIds: [diagram.publicationId],
        readable: everyone,
        tenantId: TENANT,
      })
    ).get(diagram.publicationId);
  };
  const drawn = (r) =>
    r.chain.map((l) => [l.layer, l.name, l.version, l.heldBack]);
  const first = await resolve();
  assert.equal(first.source.step, "folder");
  assert.deepEqual(drawn(first), [
    ["theme", "house-pack", "1.0.0", null],
    ["parent", "corporate", "1.0.0", null],
    ["base", "base", SHIPPED_BASE.version, null],
  ]);
  assert.equal(first.effective.light.roles["brand.accent"], "#123456");
  // The official system publishes a minor and then a new major. The folder system, unchanged
  // and not published again, follows the minor at once; the major waits for its next approval.
  w.publish("theme", themeAt("1.1.0", "#654321"), {
    documentId: official.documentId,
  });
  w.publish("theme", themeAt("2.0.0", "#0A0A0A"), {
    documentId: official.documentId,
  });
  const later = await resolve();
  assert.equal(later.source.step, "folder");
  assert.deepEqual(drawn(later), [
    ["theme", "house-pack", "1.0.0", null],
    ["parent", "corporate", "1.1.0", "2.0.0"],
    ["base", "base", SHIPPED_BASE.version, null],
  ]);
  assert.equal(later.effective.light.roles["brand.accent"], "#654321");
});

test("DG-611: approving content that follows a folder writes the records an own choice writes, and as approved it keeps them when the folder changes", async () => {
  clearDesignResolutionCache();
  const w = await folderWorld();
  const approve = (row, text) =>
    recordApprovalDesigns(w.tx, {
      kind: "diagram",
      publicationId: row.publicationId,
      documentId: row.documentId,
      number: row.number,
      text,
      readable: everyone,
      tenantId: TENANT,
    });
  const ownText = "theme: corporate\nnodes: []\n";
  const own = w.publish("diagram", ownText);
  const follows = w.publish("diagram", "nodes: []\n");
  w.inFolder.add(follows.documentId);
  const ownRecords = await approve(own, ownText);
  const followRecords = await approve(follows, "nodes: []\n");
  // The same record, of the same theme version, as if the content had named it itself.
  const shape = (out, row) => ({
    ...out,
    theme: out.theme && {
      ...out.theme,
      publicationId: out.theme.publicationId === row.publicationId,
      documentId: out.theme.documentId === row.documentId,
    },
  });
  assert.deepEqual(shape(followRecords, follows), shape(ownRecords, own));
  assert.deepEqual(
    [
      followRecords.theme?.name,
      followRecords.theme?.version,
      followRecords.theme?.themePublicationId,
      followRecords.theme?.pinned,
    ],
    ["corporate", "1.0.0", w.t.publicationId, false],
  );
  assert.deepEqual(
    w.written.theme.map((row) => row.publicationId),
    [own.publicationId, follows.publicationId],
  );
  // Then the folder's setting is cleared and the theme publishes a minor.
  w.inFolder.clear();
  w.publish("theme", themeAt("1.1.0", "#654321"), {
    documentId: w.t.documentId,
  });
  const read = async (view) => {
    clearDesignResolutionCache();
    return (
      await resolvePublications(w.tx, {
        publicationIds: [follows.publicationId],
        view,
        readable: everyone,
        tenantId: TENANT,
      })
    ).get(follows.publicationId);
  };
  const approved = await read("as-approved");
  assert.equal(approved.source.step, "as-approved");
  assert.deepEqual(
    [approved.theme.name, approved.theme.version, approved.chain[0].rule],
    ["corporate", "1.0.0", "as-approved"],
  );
  assert.equal(approved.effective.light.roles["brand.accent"], "#123456");
  // Live, the content follows what its folder supplies now: nothing, so the workspace default.
  const live = await read("live");
  assert.equal(live.source.step, "default");
  assert.equal(live.theme.name, "base");
});
