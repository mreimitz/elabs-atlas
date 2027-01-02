import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import {
  DESIGN_SAMPLES,
  MAX_FOLLOWERS_PER_KIND,
  THEME_SAMPLES,
  designMigrationReport,
  fanOutOf,
  followOutcome,
  followerReader,
  impactReport,
  publishedFollowers,
  requireManifest,
} from "../../server/managed/design-impact.mjs";
import {
  MAX_PREVIEW_DESIGNS,
  designPreview,
} from "../../server/managed/design-preview.mjs";
import {
  clearDesignResolutionCache,
  designIdentity,
} from "../../server/managed/design-resolution.mjs";
import {
  loadDesignSystems,
  systemDetail,
  systemSummary,
} from "../../server/managed/design-systems.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";

/**
 * DG-326 (RS-27 concept §4.2, §6): who follows a design and what a new version does to them, over
 * an in-memory transaction. The PostgreSQL proof, approvals and permissions included, is the DB
 * suite hosted-design-review.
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
const themeAt = (version, brand = {}) =>
  YAML.stringify({ ...theme, version, brand: { ...theme.brand, ...brand } });
const themeData = (version, brand) => YAML.parse(themeAt(version, brand));

const whitepaper = YAML.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/design/whitepaper.document-design.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const whitepaperAt = (version) => YAML.stringify({ ...whitepaper, version });
const houseAt = async (version) =>
  YAML.stringify({
    ...(await sampleDesign()),
    template: "house",
    version,
    theme: "corporate",
  });

const storyText = (front = "template: house\n") =>
  `---\nkind: customer-pitch\n${front}title: Deck\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n\n# A\n`;
const docText = (front = "") => `---\n${front}title: Doc\n---\n\n# Doc\n`;

/** An in-memory store of documents, publications, records and followers. */
function world() {
  const publications = [];
  const candidates = [];
  const texts = new Map();
  const records = new Map();
  const defaults = {
    theme: null,
    "story-template": null,
    "document-design": null,
  };
  const facts = new Map();
  const calls = [];
  let clock = 0;
  const publish = (kind, text, { documentId = randomUUID(), record } = {}) => {
    const revisionId = randomUUID();
    texts.set(revisionId, text);
    for (const p of publications)
      if (p.documentId === documentId) p.current = false;
    const row = {
      publicationId: randomUUID(),
      documentId,
      kind,
      revisionId,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
      current: true,
      live: true,
    };
    publications.push(row);
    if (record) records.set(row.publicationId, record);
    facts.set(documentId, { title: `${kind} design`, ownerId: randomUUID() });
    return row;
  };
  const follower = (kind, text, { title = "Item", record } = {}) => {
    const row = {
      documentId: randomUUID(),
      kind,
      title,
      ownerId: randomUUID(),
      headRevisionId: randomUUID(),
      publicationId: randomUUID(),
      revisionId: randomUUID(),
    };
    texts.set(row.revisionId, text);
    if (record) records.set(row.publicationId, record);
    candidates.push(row);
    return row;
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
        publications.map((p) => ({ ...p })),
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
      defaults: counted("defaults", async () => ({ ...defaults })),
      followerCandidates: counted(
        "followerCandidates",
        async ({ kind, limit, first = [] }) =>
          candidates
            .filter((c) => c.kind === kind)
            .sort(
              (a, b) =>
                first.includes(b.documentId) - first.includes(a.documentId),
            )
            .slice(0, limit + 1),
      ),
      documentFacts: counted(
        "documentFacts",
        async (ids) =>
          new Map(
            ids.filter((id) => facts.has(id)).map((id) => [id, facts.get(id)]),
          ),
      ),
    },
    // DG-605: a one-system design read measures its artwork from the stored pictures.
    themeArtwork: { facts: async () => new Map() },
  };
  return { tx, publish, follower, defaults, calls, records, candidates };
}
const everyone = async () => true;
const report = (w, target, manifest, options = {}) =>
  impactReport(w.tx, {
    kind: target.kind,
    documentId: target.documentId,
    manifest,
    readable: everyone,
    tenantId: TENANT,
    mayRead: everyone,
    ...options,
  });
const asContract = (body) => {
  const value = {
    proposalId: randomUUID(),
    ...body,
    viewer: { author: false, reviewer: true, mayApprove: true },
  };
  const validate = managedValidator("DesignImpact");
  assert.ok(validate(value), JSON.stringify(validate.errors));
  return validateManagedModel("DesignImpact", value);
};
const themeRecord = (target, version) => ({
  theme: {
    documentId: target.documentId,
    publicationId: target.publicationId,
    name: "corporate",
    version,
    pinned: false,
  },
});

/** A theme with a design, a story, two documents, three diagrams and an illustration. */
async function themeWorld() {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  w.publish("story-template", await houseAt("1.0.0"));
  w.defaults.theme = t1.documentId;
  w.follower("story", storyText(), { title: "Deck" });
  w.follower("doc", docText(), { title: "Doc one" });
  w.follower("doc", docText(), { title: "Doc two" });
  for (const title of ["D1", "D2", "D3", "D4"])
    w.follower("diagram", "theme: corporate\n", { title });
  w.follower("diagram", "kind: illustration\ntheme: corporate\n", {
    title: "Picture",
  });
  return { w, t1 };
}

test("followOutcome tells follows, stays, pinned, and nothing when the chain never reaches it", () => {
  const target = { kind: "theme", name: "corporate", version: "1.1.0" };
  const link = (rule, version) => [
    { kind: "theme", name: "corporate", rule, version },
  ];
  assert.equal(
    followOutcome(link("latest", "1.1.0"), target).outcome,
    "follows",
  );
  assert.equal(
    followOutcome(link("same-major", "1.1.0"), target).outcome,
    "follows",
  );
  assert.equal(
    followOutcome(link("same-major", "1.0.0"), target).outcome,
    "stays",
  );
  assert.equal(followOutcome(link("pin", "1.1.0"), target).outcome, "pinned");
  assert.equal(followOutcome([], target), null);
  assert.equal(
    followOutcome([{ kind: "theme", name: "other", version: "1.1.0" }], target),
    null,
  );
});

test("a theme minor counts its followers per kind, with at most three samples per kind", async () => {
  const { w, t1 } = await themeWorld();
  const body = await report(w, t1, themeData("1.1.0", { accent: "#0A7A3A" }));
  assert.deepEqual(asContract(body).followers, body.followers);
  assert.equal(body.step, "minor");
  assert.equal(body.currentVersion, "1.0.0");
  assert.equal(body.proposedVersion, "1.1.0");
  assert.equal(body.followers.designs.count, 1);
  assert.equal(body.followers.stories.count, 1);
  assert.equal(body.followers.documents.count, 2);
  assert.equal(body.followers.diagrams.count, 4);
  assert.equal(body.followers.illustrations.count, 1);
  assert.equal(body.followers.diagrams.samples.length, THEME_SAMPLES);
  assert.deepEqual(body.staysOnOldMajor, {
    total: 0,
    complete: true,
    items: [],
  });
  assert.equal(body.manifests, null);
  // Every sample names a look under both versions, and the look carries both schemes.
  const looks = new Map(body.looks.map((look) => [look.id, look]));
  const sample = body.followers.diagrams.samples[0];
  assert.equal(sample.outcome, "follows");
  assert.equal(sample.current.version, "1.0.0");
  assert.equal(sample.proposed.version, "1.1.0");
  assert.notEqual(sample.current.look, sample.proposed.look);
  for (const id of [sample.current.look, sample.proposed.look]) {
    assert.ok(looks.get(id).light.style.length > 0);
    assert.ok(looks.get(id).dark.style.length > 0);
  }
});

test("a private follower counts but is never named", async () => {
  const { w, t1 } = await themeWorld();
  const hidden = new Set(
    w.candidates.filter((c) => c.kind === "diagram").map((c) => c.documentId),
  );
  const body = await report(w, t1, themeData("1.1.0"), {
    mayRead: async (s) => !hidden.has(s.documentId),
  });
  assert.equal(body.followers.diagrams.count, 4);
  assert.deepEqual(body.followers.diagrams.samples, []);
  const text = JSON.stringify(body);
  for (const id of hidden) assert.ok(!text.includes(id));
});

test("a report reads in a fixed number of statements, however many follow", async () => {
  const count = async (extra) => {
    const { w, t1 } = await themeWorld();
    for (let i = 0; i < extra; i++)
      w.follower("diagram", "theme: corporate\n", { title: `X${i}` });
    w.calls.length = 0;
    await report(w, t1, themeData("1.1.0"));
    return w.calls.filter((name) => name !== "revisionTexts");
  };
  assert.deepEqual(await count(0), await count(40));
});

test("a kind with more documents than a report reads says so", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  for (let i = 0; i < MAX_FOLLOWERS_PER_KIND + 1; i++)
    w.follower("diagram", "theme: corporate\n");
  const body = await report(w, t1, themeData("1.1.0"));
  assert.equal(body.followers.diagrams.complete, false);
  assert.equal(body.followers.diagrams.count, MAX_FOLLOWERS_PER_KIND);
  assert.equal(body.followers.stories.complete, true);
});

test("a theme major leaves a follower on its approved major and lists it", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  const held = w.publish("story-template", await houseAt("1.0.0"), {
    record: themeRecord(t1, "1.0.0"),
  });
  const kept = w.follower("diagram", "theme: corporate\n", {
    title: "Approved diagram",
    record: themeRecord(t1, "1.0.0"),
  });
  const moves = w.follower("diagram", "theme: corporate\n", { title: "New" });
  const story = w.follower("story", storyText(), { title: "Deck" });
  const body = await report(w, t1, themeData("2.0.0"));
  assert.equal(body.step, "major");
  assert.equal(body.followers.designs.stays, 1);
  assert.equal(body.followers.designs.count, 0);
  assert.equal(body.followers.diagrams.stays, 1);
  assert.equal(body.followers.diagrams.count, 1);
  // A story reaches the theme through its design, so it stays where the design stays.
  assert.equal(body.followers.stories.stays, 1);
  assert.equal(body.staysOnOldMajor.total, 3);
  assert.equal(body.staysOnOldMajor.complete, true);
  assert.deepEqual(
    body.staysOnOldMajor.items.map((item) => item.documentId).sort(),
    [held.documentId, kept.documentId, story.documentId].sort(),
  );
  assert.deepEqual(
    body.staysOnOldMajor.items.find((i) => i.documentId === kept.documentId),
    {
      kind: "diagram",
      documentId: kept.documentId,
      title: "Approved diagram",
      version: "1.0.0",
    },
  );
  assert.equal(
    body.staysOnOldMajor.items.find((i) => i.documentId === held.documentId)
      .kind,
    "story-template",
  );
  assert.ok(
    !body.staysOnOldMajor.items.some((i) => i.documentId === moves.documentId),
  );
  // Sampled as if it moved, so a reviewer sees what the move would do.
  const of = (group, id) =>
    body.followers[group].samples.find((s) => s.documentId === id);
  for (const sample of [
    of("diagrams", kept.documentId),
    of("stories", story.documentId),
    of("designs", held.documentId),
  ]) {
    assert.equal(sample.outcome, "stays");
    assert.equal(sample.current.version, "1.0.0");
    assert.equal(sample.proposed.version, "2.0.0");
  }
  asContract(body);
});

test("a pin is counted apart and is no follower", async () => {
  clearDesignResolutionCache();
  const w = world();
  w.publish("theme", themeAt("1.0.0"));
  const d1 = w.publish("document-design", whitepaperAt("1.0.0"));
  w.follower("doc", docText("design: whitepaper\ndesign-version: 1.0.0\n"));
  w.follower("doc", docText("design: whitepaper\n"));
  w.follower("doc", docText("design: other\n"));
  const body = await report(w, d1, YAML.parse(whitepaperAt("1.1.0")));
  assert.equal(body.followers.documents.count, 1);
  assert.equal(body.followers.documents.pinned, 1);
  assert.equal(body.followers.documents.samples.length, 1);
  assert.deepEqual(Object.keys(body.followers), ["documents"]);
  assert.equal(body.manifests.current.version, "1.0.0");
  assert.equal(body.manifests.proposed.version, "1.1.0");
  assert.deepEqual(body.contrastDrops, []);
  asContract(body);
});

test("a document design's report samples at most five documents", async () => {
  clearDesignResolutionCache();
  const w = world();
  w.publish("theme", themeAt("1.0.0"));
  const d1 = w.publish("document-design", whitepaperAt("1.0.0"));
  for (let i = 0; i < 7; i++)
    w.follower("doc", docText("design: whitepaper\n"));
  const body = await report(w, d1, YAML.parse(whitepaperAt("1.1.0")));
  assert.equal(body.followers.documents.count, 7);
  assert.equal(body.followers.documents.samples.length, DESIGN_SAMPLES);
});

test("every contrast pair the proposal takes below its threshold is listed, per scheme", async () => {
  const { w, t1 } = await themeWorld();
  const unchanged = await report(w, t1, themeData("1.1.0"));
  assert.deepEqual(unchanged.contrastDrops, []);
  const body = await report(w, t1, themeData("1.2.0", { ink: "#DDDDDD" }));
  const drop = body.contrastDrops.find(
    (d) => d.role === "brand.ink" && d.scheme === "light",
  );
  assert.ok(drop, JSON.stringify(body.contrastDrops));
  assert.equal(drop.on, "brand.surface");
  assert.equal(drop.kind, "text");
  assert.ok(drop.currentRatio >= drop.threshold);
  assert.ok(drop.proposedRatio < drop.threshold);
  asContract(body);
});

test("a theme minor's publication scans nothing and announces nothing", async () => {
  const { w, t1 } = await themeWorld();
  w.calls.length = 0;
  const result = await publishedFollowers(w.tx, {
    kind: "theme",
    documentId: t1.documentId,
    identity: { name: "corporate", version: "1.1.0" },
    previous: { name: "corporate", version: "1.0.0" },
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(result, null);
  assert.deepEqual(w.calls, []);
});

test("a renamed design, and a version not above the last, are nothing to announce", async () => {
  const { w, t1 } = await themeWorld();
  const args = {
    kind: "document-design",
    documentId: t1.documentId,
    readable: everyone,
    tenantId: TENANT,
  };
  assert.equal(
    await publishedFollowers(w.tx, {
      ...args,
      identity: { name: "a", version: "2.0.0" },
      previous: { name: "b", version: "1.0.0" },
    }),
    null,
  );
  assert.equal(
    await publishedFollowers(w.tx, {
      ...args,
      identity: { name: "a", version: "1.0.0" },
      previous: { name: "a", version: "1.0.0" },
    }),
    null,
  );
});

test("a theme major tells who follows and who stays, and a report names only what may be read", async () => {
  const { w, t1 } = await themeWorld();
  const t2 = w.publish("theme", themeAt("2.0.0"), {
    documentId: t1.documentId,
  });
  const kept = w.follower("diagram", "theme: corporate\n", {
    title: "Approved diagram",
    record: themeRecord(t1, "1.0.0"),
  });
  const result = await publishedFollowers(w.tx, {
    kind: "theme",
    documentId: t2.documentId,
    identity: designIdentity("theme", themeAt("2.0.0")),
    previous: designIdentity("theme", themeAt("1.0.0")),
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(result.step, "major");
  assert.equal(result.complete, true);
  const stays = result.followers.find((f) => f.documentId === kept.documentId);
  assert.equal(stays.outcome, "stays");
  assert.equal(stays.link.version, "1.0.0");

  const { entries, rows } = fanOutOf(result);
  // Every follower with an owner hears of a major, once, as a migration.
  const about = entries.filter((e) => e.documentId === kept.documentId);
  assert.deepEqual(
    about.map((e) => e.event),
    ["template-migration"],
  );
  assert.equal(rows.length, entries.length);
  const row = rows.find((r) => r.documentId === kept.documentId);
  assert.equal(row.revisionId, kept.revisionId);
  assert.equal(row.diagnosticTotal, row.diagnostics.length);
  // Each row keeps what this approval did to its follower, for the inbox to say.
  assert.equal(row.outcome, "stays");
  for (const each of rows) {
    const follower = result.followers.find(
      (f) => f.documentId === each.documentId,
    );
    assert.equal(each.outcome, follower.outcome);
  }

  const open = await designMigrationReport(result, { mayRead: everyone });
  assert.equal(open.complete, true);
  assert.equal(open.listStopped, false);
  assert.equal(open.previousVersion, "1.0.0");
  assert.equal(open.version, "2.0.0");
  assert.equal(open.followers.length, result.followers.length);
  assert.equal(
    open.followers.find((f) => f.documentId === kept.documentId).stays,
    true,
  );
  assert.deepEqual(validateManagedModel("DesignMigrationReport", open), open);

  const closed = await designMigrationReport(result, {
    mayRead: async (f) => f.documentId !== kept.documentId,
  });
  assert.equal(closed.follows + closed.stays, open.follows + open.stays);
  // Refused rows are checked rows: nothing stopped, they are private.
  assert.equal(closed.listStopped, false);
  assert.ok(!closed.followers.some((f) => f.documentId === kept.documentId));
});

test("a publication past the read budget still stands, and says it could not tell everyone", async () => {
  const { w, t1 } = await themeWorld();
  w.publish("theme", themeAt("2.0.0"), { documentId: t1.documentId });
  const result = await publishedFollowers(w.tx, {
    kind: "theme",
    documentId: t1.documentId,
    identity: { name: "corporate", version: "2.0.0" },
    previous: { name: "corporate", version: "1.0.0" },
    readable: async () => {
      throw new StoreError("capacity-exceeded");
    },
    tenantId: TENANT,
  });
  assert.equal(result.complete, false);
  assert.deepEqual(result.followers, []);
  assert.deepEqual(fanOutOf(result), { entries: [], rows: [] });
  // Any other failure of the read is not swallowed.
  await assert.rejects(
    publishedFollowers(w.tx, {
      kind: "theme",
      documentId: t1.documentId,
      identity: { name: "corporate", version: "2.0.0" },
      previous: { name: "corporate", version: "1.0.0" },
      readable: async () => {
        throw new StoreError("unavailable");
      },
      tenantId: TENANT,
    }),
    { code: "unavailable" },
  );
  clearDesignResolutionCache();
  const good = await publishedFollowers(w.tx, {
    kind: "theme",
    documentId: t1.documentId,
    identity: { name: "corporate", version: "2.0.0" },
    previous: { name: "corporate", version: "1.0.0" },
    readable: everyone,
    tenantId: TENANT,
  });
  const partial = await designMigrationReport(good, {
    mayRead: async () => {
      throw new StoreError("capacity-exceeded");
    },
  });
  // The scan finished, so its counts stand; only the list could not be read.
  assert.equal(partial.complete, true);
  assert.equal(partial.listStopped, true);
  assert.deepEqual(partial.followers, []);
  assert.ok(partial.follows > 0);
  // A scan that stopped says so on the counts, and its list cannot be whole.
  const stopped = await designMigrationReport(
    { ...good, complete: false },
    { mayRead: everyone },
  );
  assert.equal(stopped.complete, false);
  assert.equal(stopped.listStopped, true);
});

test("past the list's limit a major's counts stay exact, and only its list says it stopped", async () => {
  const { w, t1 } = await themeWorld();
  const t2 = w.publish("theme", themeAt("2.0.0"), {
    documentId: t1.documentId,
  });
  for (let i = 0; i < 131; i += 1)
    w.follower("diagram", "theme: corporate\n", { title: `Diagram ${i}` });
  for (let i = 0; i < 57; i += 1)
    w.follower("diagram", "theme: corporate\n", {
      title: `Approved ${i}`,
      record: themeRecord(t1, "1.0.0"),
    });
  const result = await publishedFollowers(w.tx, {
    kind: "theme",
    documentId: t2.documentId,
    identity: designIdentity("theme", themeAt("2.0.0")),
    previous: designIdentity("theme", themeAt("1.0.0")),
    readable: everyone,
    tenantId: TENANT,
  });
  assert.equal(result.complete, true, "every follower was counted");
  const report = await designMigrationReport(result, { mayRead: everyone });
  assert.ok(report.follows >= 131, `${report.follows} follow`);
  assert.equal(report.stays, 57);
  assert.equal(report.followers.length, 100);
  assert.equal(report.complete, true, "the counts are exact");
  assert.equal(report.listStopped, true, "the list is not");
  assert.deepEqual(
    validateManagedModel("DesignMigrationReport", report),
    report,
  );
});

test("a document design tells its followers of every version, and a pin only of a newer one", () => {
  const owner = randomUUID();
  const of = (outcome, version) => ({
    ownerId: owner,
    documentId: randomUUID(),
    revisionId: randomUUID(),
    outcome,
    link: { version },
    problems: [],
  });
  const follows = of("follows", "1.1.0");
  const lower = of("pinned", "1.0.0");
  const same = of("pinned", "1.1.0");
  const minor = fanOutOf({
    kind: "document-design",
    step: "minor",
    version: "1.1.0",
    followers: [follows, lower, same],
  });
  assert.deepEqual(minor.rows, []);
  assert.deepEqual(
    minor.entries.map((e) => [e.documentId, e.event]),
    [
      [follows.documentId, "template-published"],
      [lower.documentId, "template-published"],
    ],
  );
  const major = fanOutOf({
    kind: "document-design",
    step: "major",
    version: "2.0.0",
    followers: [
      { ...of("follows", "2.0.0"), problems: [{ code: "x", message: "y" }] },
    ],
  });
  assert.equal(major.entries[0].event, "template-migration");
  assert.equal(major.rows[0].valid, false);
  assert.equal(major.rows[0].diagnosticTotal, 1);
});

test("a follower with no owner gets no inbox line", () => {
  const { entries, rows } = fanOutOf({
    kind: "theme",
    step: "major",
    version: "2.0.0",
    followers: [
      {
        ownerId: null,
        documentId: randomUUID(),
        revisionId: randomUUID(),
        outcome: "follows",
        link: { version: "2.0.0" },
        problems: [],
      },
    ],
  });
  assert.deepEqual(entries, []);
  assert.deepEqual(rows, []);
});

test("followerReader asks for the publication, else the head, and only a refusal is false", async () => {
  const seen = [];
  const yes = followerReader(async (action, resource) => {
    seen.push([action, resource.kind]);
  });
  assert.equal(await yes({ publicationId: "p", documentId: "d" }), true);
  assert.equal(
    await yes({ publicationId: null, documentId: "d", headRevisionId: "r" }),
    true,
  );
  assert.deepEqual(seen, [
    ["publication.read", "publication"],
    ["document.read", "document"],
  ]);
  for (const code of [
    "not-found",
    "forbidden",
    "invalid-input",
    "invalid-scope",
    "dependency-denied",
    "audience-unproven",
  ]) {
    const no = followerReader(async () => {
      throw new StoreError(code);
    });
    assert.equal(await no({ publicationId: "p" }), false, code);
  }
  const broken = followerReader(async () => {
    throw new StoreError("unavailable");
  });
  await assert.rejects(broken({ publicationId: "p" }), { code: "unavailable" });
});

test("a text with no manifest is refused as invalid content", () => {
  assert.throws(() => requireManifest(null), { code: "invalid-content" });
  assert.throws(() => requireManifest({}), { code: "invalid-content" });
  assert.deepEqual(requireManifest({ version: "1.0.0" }), { version: "1.0.0" });
});

test("the contract refuses a report outside its exact shape", () => {
  assert.throws(() => validateManagedModel("DesignImpact", { kind: "theme" }));
  assert.throws(() =>
    validateManagedModel("CreateDesignDraft", {
      sourcePublicationId: randomUUID(),
      destinationFolderId: randomUUID(),
    }),
  );
});

test("DG-327: CreateDesignDraft takes a source version or a new theme, never both", () => {
  const source = randomUUID();
  const newTheme = { name: "acme-brand", label: "Acme: brand" };
  validateManagedModel("CreateDesignDraft", { sourcePublicationId: source });
  validateManagedModel("CreateDesignDraft", { newTheme });
  for (const body of [
    { sourcePublicationId: source, newTheme },
    { newTheme, title: "Acme" },
    { newTheme: { name: "acme" } },
    { newTheme: { label: "Acme" } },
    { newTheme: { ...newTheme, extends: "corporate" } },
    { newTheme: { ...newTheme, name: "Acme" } },
    { newTheme: { ...newTheme, name: "1acme" } },
    { newTheme: { ...newTheme, name: "a".repeat(65) } },
    { newTheme: { ...newTheme, label: "" } },
    { newTheme: { ...newTheme, label: "   " } },
    { newTheme: { ...newTheme, label: "a\nb" } },
    { newTheme: { ...newTheme, label: "a".repeat(81) } },
    {},
  ])
    assert.throws(
      () => validateManagedModel("CreateDesignDraft", body),
      undefined,
      JSON.stringify(body),
    );
});

test("DG-327: a new theme's DesignDraft has no lineage, base or version", () => {
  const id = randomUUID();
  validateManagedModel("DesignDraft", {
    id,
    documentId: id,
    authorId: randomUUID(),
    lineage: null,
    kind: "theme",
    basePublicationId: null,
    sourceVersion: null,
    currentVersion: null,
    packageDraftId: null,
  });
});

test("DG-548: an empty start of each kind and a separate copy are one bounded request", () => {
  const named = { name: "acme", label: "Acme" };
  const source = randomUUID();
  for (const body of [
    { newStoryDesign: named },
    { newPackage: named },
    { sourcePublicationId: source, asNew: named },
    { packageId: source, asNew: named },
  ])
    validateManagedModel("CreateDesignDraft", body);
  for (const body of [
    { asNew: named },
    { newStoryDesign: named, asNew: named },
    { newPackage: named, packageId: source },
    { newStoryDesign: named, newPackage: named },
    { newStoryDesign: { ...named, theme: "base" } },
    { newPackage: { name: "Acme", label: "Acme" } },
    { newPackage: { name: "acme" } },
    { sourcePublicationId: source, asNew: { label: "Acme" } },
    { sourcePublicationId: source, asNew: named, title: "Acme" },
    { sourcePublicationId: source, packageId: source, asNew: named },
  ])
    assert.throws(
      () => validateManagedModel("CreateDesignDraft", body),
      undefined,
      JSON.stringify(body),
    );
});

test("independent document designs accept one bounded creation request", () => {
  const newDocumentDesign = {
    name: "campaign-basic-a4-2027",
    label: "campaign Basic A4",
    family: "basic",
  };
  validateManagedModel("CreateDesignDraft", { newDocumentDesign });
  validateManagedModel("CreateDesignDraft", {
    newDocumentDesign: { name: "simple", label: "Simple" },
  });
  for (const body of [
    { newDocumentDesign, sourcePublicationId: randomUUID() },
    { newDocumentDesign, newTheme: { name: "other", label: "Other" } },
    { newDocumentDesign: { ...newDocumentDesign, family: "unknown" } },
    { newDocumentDesign: { ...newDocumentDesign, name: "Invalid" } },
    { newDocumentDesign: { ...newDocumentDesign, label: "" } },
    { newDocumentDesign: { ...newDocumentDesign, theme: "custom" } },
  ])
    assert.throws(() => validateManagedModel("CreateDesignDraft", body));
});

// The fixture pins its theme; these designs follow it.
const { "theme-version": PINNED_THEME, ...followingPaper } = whitepaper;
const paperText = (extra = {}) =>
  YAML.stringify({ ...followingPaper, ...extra });

/** DG-552: what a proposal to `target` looks like, as `GET …/design-preview` answers it. */
const preview = (w, target, manifest, options = {}) =>
  designPreview(w.tx, {
    proposed: [{ kind: target.kind, documentId: target.documentId, manifest }],
    readable: everyone,
    mayRead: everyone,
    tenantId: TENANT,
    contractOf: async () => null,
    defaultArtwork: async () => null,
    ...options,
  });

test("DG-552: a theme proposed alone shows the published designs that take its look, on their own work", async () => {
  const { w, t1 } = await themeWorld();
  const paper = w.publish("document-design", paperText());
  const named = w.follower("doc", docText("design: whitepaper\n"));
  const proposed = themeData("1.1.0", { accent: "#0A7A3A" });
  const body = await preview(w, t1, proposed);
  assert.deepEqual(
    body.designs.map((d) => [d.kind, d.change, d.previousVersion, d.version]),
    [
      ["theme", "changed", "1.0.0", "1.1.0"],
      ["story-template", "unchanged", "1.0.0", "1.0.0"],
      ["document-design", "unchanged", "1.0.0", "1.0.0"],
    ],
  );
  assert.equal(body.omitted, 0);
  for (const d of body.designs) {
    const { theme: drawn } = body.themes.find((entry) => entry.id === d.theme);
    assert.equal(drawn.effective.light.roles["brand.accent"], "#0A7A3A");
  }
  const [, story, document] = body.designs;
  assert.deepEqual(
    story.samples.map((s) => [s.title, s.follows]),
    [["Deck", true]],
  );
  // What takes the design comes first; the rest are examples.
  assert.deepEqual(
    document.samples.map((s) => [s.documentId === named.documentId, s.follows]),
    [
      [true, true],
      [false, false],
      [false, false],
    ],
  );
  // A design the reader may not read is not named.
  const less = await preview(w, t1, proposed, {
    readable: async ({ publicationId }) =>
      publicationId !== paper.publicationId,
  });
  assert.ok(!JSON.stringify(less).includes(paper.documentId));
  assert.equal(less.designs.length, 2);
});

test("DG-552: a pinned design, one held on the old major and a proposal without a theme, restyle nothing else", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  w.defaults.theme = t1.documentId;
  // A design that pins its theme never changes with it.
  w.publish(
    "document-design",
    paperText({ design: "pinned", "theme-version": PINNED_THEME }),
  );
  const house = w.publish("story-template", await houseAt("1.0.0"), {
    record: themeRecord(t1, "1.0.0"),
  });
  w.publish("document-design", paperText(), {
    record: themeRecord(t1, "1.0.0"),
  });
  const kinds = (body) => body.designs.map((d) => [d.kind, d.change]);
  assert.deepEqual(kinds(await preview(w, t1, themeData("2.0.0"))), [
    ["theme", "changed"],
  ]);
  assert.equal((await preview(w, t1, themeData("1.1.0"))).designs.length, 3);
  assert.deepEqual(
    kinds(await preview(w, house, YAML.parse(await houseAt("1.1.0")))),
    [["story-template", "changed"]],
  );
});

test("DG-552: a preview stops at its limit, counts the rest and keeps what is proposed", async () => {
  const { w, t1 } = await themeWorld();
  for (let i = 0; i < MAX_PREVIEW_DESIGNS + 5; i++)
    w.publish("document-design", paperText({ design: `paper-${i}` }));
  const body = await preview(w, t1, themeData("1.1.0"));
  assert.equal(body.designs.length, MAX_PREVIEW_DESIGNS);
  assert.equal(body.designs[0].change, "changed");
  // The theme, the story design and five papers more than the limit.
  assert.equal(body.omitted, 7);
});

test("DG-552: a preview draws on the chosen documents, in their order, and picks itself only where none fits", async () => {
  const { w, t1 } = await themeWorld();
  w.publish("document-design", paperText());
  const drawn = async (chosen, options) =>
    (await preview(w, t1, themeData("1.1.0"), { chosen, ...options })).designs;
  const titles = (design) => design.samples.map((s) => s.title);
  const byTitle = (title) =>
    w.candidates.find((c) => c.title === title).documentId;
  const [plain] = await drawn([]);
  assert.deepEqual(titles(plain), ["D1", "D2", "D3", "Picture"]);

  // The order chosen; illustrations have none chosen, so Atlas picks theirs.
  const chosen = [byTitle("D4"), byTitle("Doc two"), byTitle("D2")];
  const [theme, , paper] = await drawn(chosen);
  assert.deepEqual(titles(theme), ["D4", "D2", "Picture"]);
  // Nothing uses the document design: the chosen document stands for it alone.
  assert.deepEqual(titles(paper), ["Doc two"]);
  assert.equal(paper.samples[0].follows, false);

  // One the reader may not read is never drawn or named, here or among Atlas's own picks.
  const hidden = byTitle("D4");
  const mayRead = async (subject) => subject.documentId !== hidden;
  const some = await drawn(chosen, { mayRead });
  assert.deepEqual(titles(some[0]), ["D2", "Picture"]);
  const none = await drawn([hidden], { mayRead });
  assert.deepEqual(titles(none[0]), ["D1", "D2", "D3", "Picture"]);
  assert.ok(!JSON.stringify([some, none]).includes(hidden));
});

test("DG-552: an impact report samples the chosen documents, however many are newer", async () => {
  const { w, t1 } = await themeWorld();
  const old = w.follower("diagram", "theme: corporate\n", { title: "Old" });
  const of = async (options) =>
    (await report(w, t1, themeData("1.1.0"), options)).followers.diagrams;
  const picked = await of({ chosen: [old.documentId] });
  assert.equal(picked.count, 5);
  assert.deepEqual(
    picked.samples.map((s) => s.title),
    ["Old"],
  );
  // Nobody may read it: the report picks as it did before.
  assert.deepEqual(
    (
      await of({
        chosen: [old.documentId],
        mayRead: async (s) => s.documentId !== old.documentId,
      })
    ).samples.map((s) => s.title),
    (await of({})).samples.map((s) => s.title),
  );
});

test("DG-611: an official theme's report counts what draws through a folder design system based on it", async () => {
  clearDesignResolutionCache();
  const w = world();
  const t1 = w.publish("theme", themeAt("1.0.0"));
  // A folder's design system: its own theme, which starts from the official one.
  const acme = w.publish(
    "theme",
    YAML.stringify({ ...theme, theme: "acme", extends: "corporate" }),
  );
  const packText = YAML.stringify({
    package: "acme-pack",
    version: "1.0.0",
    theme: "acme",
    "theme-version": "1.0.0",
  });
  const pack = {
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    revisionId: randomUUID(),
    createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    current: true,
    text: packText,
    members: [
      {
        kind: "theme",
        name: "acme",
        version: "1.0.0",
        memberPublicationId: acme.publicationId,
        memberDocumentId: acme.documentId,
      },
    ],
  };
  w.tx.designRecords.packagePublications = async () => [{ ...pack }];
  const folderId = randomUUID();
  const inside = w.follower("diagram", "nodes: []\n", { title: "Inside" });
  w.follower("diagram", "nodes: []\n", { title: "Outside" });
  w.tx.folderDesignSystems = {
    forDocuments: async (ids) =>
      new Map(
        ids
          .filter((id) => id === inside.documentId)
          .map((id) => [
            id,
            { folderId, packageId: pack.documentId, depth: 0 },
          ]),
      ),
  };
  const body = await report(w, t1, themeData("1.1.0"));
  assert.equal(
    body.followers.diagrams.count,
    1,
    "the folder's diagram follows",
  );
  assert.deepEqual(
    body.followers.diagrams.samples.map((s) => s.documentId),
    [inside.documentId],
  );
  assert.equal(body.followers.designs.count, 1, "the folder's own theme");
});

// DG-611 (MCP item, job e): the design-system overview built its follower index without each
// subject's nearest folder system, so content following a folder design system resolved as if
// it followed the default and was never counted as that system's use. It now builds the index
// with design-impact's `indexSubject`, as the impact report does.
test("DG-611: the design-system overview counts content that follows a folder design system", async () => {
  clearDesignResolutionCache();
  const w = world();
  w.publish("theme", themeAt("1.0.0"));
  const acme = w.publish(
    "theme",
    YAML.stringify({ ...theme, theme: "acme", extends: "corporate" }),
  );
  const pack = {
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    revisionId: randomUUID(),
    createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    current: true,
    text: YAML.stringify({
      package: "acme-pack",
      version: "1.0.0",
      theme: "acme",
      "theme-version": "1.0.0",
    }),
    members: [
      {
        kind: "theme",
        name: "acme",
        version: "1.0.0",
        memberPublicationId: acme.publicationId,
        memberDocumentId: acme.documentId,
      },
    ],
  };
  w.tx.designRecords.packagePublications = async () => [{ ...pack }];
  const folderId = randomUUID();
  const inside = w.follower("diagram", "nodes: []\n", { title: "Inside" });
  w.follower("diagram", "nodes: []\n", { title: "Outside" });
  w.tx.folderDesignSystems = {
    forDocuments: async (ids) =>
      new Map(
        ids
          .filter((id) => id === inside.documentId)
          .map((id) => [
            id,
            { folderId, packageId: pack.documentId, depth: 0 },
          ]),
      ),
  };
  const [listed] = await loadDesignSystems(w.tx, {
    tenantId: TENANT,
    only: pack.documentId,
    mayRead: everyone,
    defaultThemeId: null,
    place: async () => ({
      official: false,
      lives: null,
      owners: [],
      lastPublished: null,
    }),
    readsContent: everyone,
  });
  assert.equal(listed.system.id, pack.documentId);
  assert.equal(
    listed.usage.total,
    1,
    "the folder's diagram, not the other one",
  );
  assert.deepEqual(listed.usage.byKind, [{ kind: "diagram", count: 1 }]);
});

test("DG-611 review (DG-603 carry-over 3): a one-system read draws no member design the reader may not read", async () => {
  clearDesignResolutionCache();
  const w = world();
  const corporate = w.publish("theme", themeAt("1.0.0"));
  const paper = w.publish("document-design", whitepaperAt("1.0.0"));
  const pack = {
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    revisionId: randomUUID(),
    createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    current: true,
    text: YAML.stringify({
      package: "house-pack",
      version: "1.0.0",
      theme: "corporate",
      "theme-version": "1.0.0",
      "document-designs": { whitepaper: "1.0.0" },
    }),
    members: [
      {
        kind: "theme",
        name: "corporate",
        version: "1.0.0",
        memberPublicationId: corporate.publicationId,
        memberDocumentId: corporate.documentId,
      },
      {
        kind: "document-design",
        name: "whitepaper",
        version: "1.0.0",
        memberPublicationId: paper.publicationId,
        memberDocumentId: paper.documentId,
      },
    ],
  };
  w.tx.designRecords.packagePublications = async () => [{ ...pack }];
  const read = (mayRead) =>
    loadDesignSystems(w.tx, {
      tenantId: TENANT,
      only: pack.documentId,
      mayRead,
      defaultThemeId: null,
      place: async () => ({
        official: false,
        lives: null,
        owners: [],
        lastPublished: null,
      }),
      readsContent: everyone,
    });
  // A reader of every member gets the document design's stored manifest.
  const [all] = await read(everyone);
  assert.deepEqual(
    all.system.members.map((m) => m.kind),
    ["theme", "document-design"],
  );
  assert.equal(all.manifests.has(paper.documentId), true);
  // A reader who may not read it: neither listed nor drawn into the parts' manifests.
  const [some] = await read(async (id) => id !== paper.publicationId);
  assert.deepEqual(
    some.system.members.map((m) => m.kind),
    ["theme"],
  );
  assert.equal(some.manifests.has(paper.documentId), false);
  assert.deepEqual([...some.manifests.keys()], []);
});

// DG-625: the design system's page draws from a read that leaves the usage counts out. That read
// must do the same work however much content the workspace holds; the counting read does not.
async function uncountedWorld(followers, { storyDesign = false } = {}) {
  clearDesignResolutionCache();
  const w = world();
  const corporate = w.publish("theme", themeAt("1.0.0"));
  const paper = w.publish("document-design", whitepaperAt("1.0.0"));
  const house =
    storyDesign && w.publish("story-template", await houseAt("1.0.0"));
  const member = (kind, name, row) => ({
    kind,
    name,
    version: "1.0.0",
    memberPublicationId: row.publicationId,
    memberDocumentId: row.documentId,
  });
  const pack = {
    publicationId: randomUUID(),
    documentId: randomUUID(),
    number: 1,
    revisionId: randomUUID(),
    createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    current: true,
    text: YAML.stringify({
      package: "house-pack",
      version: "1.0.0",
      theme: "corporate",
      "theme-version": "1.0.0",
      "document-designs": { whitepaper: "1.0.0" },
      ...(house ? { "story-designs": { house: "1.0.0" } } : {}),
    }),
    members: [
      ...(house ? [member("story-template", "house", house)] : []),
      member("theme", "corporate", corporate),
      member("document-design", "whitepaper", paper),
    ],
  };
  w.tx.designRecords.packagePublications = async () => [{ ...pack }];
  w.tx.folderDesignSystems = { forDocuments: async () => new Map() };
  for (let i = 0; i < followers; i++) {
    w.follower("diagram", "theme: corporate\n", { title: `D${i}` });
    w.follower("doc", docText("design: whitepaper\n"), { title: `P${i}` });
  }
  // What grows with content: the texts read and the content decided, not only the statements.
  const work = { texts: 0, decided: 0 };
  const texts = w.tx.designRecords.revisionTexts;
  w.tx.designRecords.revisionTexts = (ids) => {
    work.texts += ids.length;
    return texts(ids);
  };
  const read = async (options = {}, { kept = false } = {}) => {
    if (!kept) clearDesignResolutionCache();
    w.calls.length = 0;
    work.texts = 0;
    work.decided = 0;
    const found = await loadDesignSystems(w.tx, {
      tenantId: TENANT,
      only: pack.documentId,
      mayRead: everyone,
      defaultThemeId: null,
      place: async () => ({
        official: false,
        // As `systemPlace` answers a package whose folder the reader may not read.
        lives: { area: "folder", folderId: null, path: [] },
        owners: [],
        lastPublished: null,
      }),
      readsContent: async () => {
        work.decided += 1;
        return true;
      },
      ...options,
    });
    return { found, calls: [...w.calls], work: { ...work } };
  };
  return { w, pack, paper, read };
}
const detailOf = ({
  system,
  effective,
  usage,
  pieces,
  manifests,
  designUses,
}) => systemDetail(system, effective, usage, pieces, manifests, designUses);

test("DG-625: the read without usage counts does the same work however much content there is", async () => {
  const few = await uncountedWorld(1);
  const many = await uncountedWorld(40);
  const small = await few.read({ countsUsage: false });
  const large = await many.read({ countsUsage: false });
  assert.deepEqual(large.calls, small.calls, "no statement more");
  assert.deepEqual(large.work, small.work, "no text and no decision more");
  assert.equal(large.work.decided, 0, "no content is decided");
  assert.ok(!large.calls.includes("followerCandidates"), "no content is read");
  // The counting read is the one that grows, so this test can see growth.
  const [countedFew, countedMany] = [await few.read(), await many.read()];
  assert.ok(countedMany.work.decided > countedFew.work.decided);
  assert.ok(countedMany.calls.includes("followerCandidates"));
});

test("DG-625: both reads answer the same system; only the counts differ, null and never 0", async () => {
  const { read } = await uncountedWorld(3);
  const counted = detailOf((await read()).found[0]);
  const plain = detailOf((await read({ countsUsage: false })).found[0]);
  // The counting read is the default and counts: 3 diagrams and 3 documents.
  assert.equal(counted.usage.total, 6);
  assert.equal(plain.usage, null);
  const rowsOf = (body) =>
    body.colours.families.flatMap((f) => f.groups.flatMap((g) => g.rows));
  assert.ok(rowsOf(plain).length > 0);
  assert.ok(rowsOf(plain).every((row) => row.usedBy.count === null));
  assert.ok(rowsOf(counted).every((row) => Number.isInteger(row.usedBy.count)));
  assert.ok(
    plain.documents.designs.every((d) => d.usage.documents === null),
    JSON.stringify(plain.documents.designs),
  );
  const aboutUse = ["adoption", "usage-partial"];
  assert.ok(counted.health.some((item) => aboutUse.includes(item.id)));
  assert.ok(!plain.health.some((item) => aboutUse.includes(item.id)));
  // Everything else is equal, field by field.
  const withoutCounts = (body) => {
    const copy = structuredClone(body);
    copy.usage = null;
    for (const row of rowsOf(copy)) row.usedBy.count = null;
    for (const d of copy.documents.designs) d.usage = null;
    for (const group of copy.artwork.kinds)
      for (const piece of group.pieces) piece.usage = null;
    copy.health = copy.health.filter((item) => !aboutUse.includes(item.id));
    return copy;
  };
  assert.deepEqual(withoutCounts(plain), withoutCounts(counted));

  // Each form meets its own contract shape and not the other's.
  const full = managedValidator("DesignSystem");
  const uncounted = managedValidator("DesignSystemWithoutUsage");
  assert.ok(full(counted), JSON.stringify(full.errors?.slice(0, 3)));
  assert.ok(uncounted(plain), JSON.stringify(uncounted.errors?.slice(0, 3)));
  assert.equal(full(plain), false);
  assert.equal(uncounted(counted), false);
  // Where a system lives is not a count: both forms send it, and neither may answer null.
  assert.deepEqual(plain.lives, counted.lives);
  assert.equal(full({ ...counted, lives: null }), false);
  assert.equal(uncounted({ ...plain, lives: null }), false);
});

test("DG-625: the read without usage counts hides the same system and the same members", async () => {
  const { pack, paper, read } = await uncountedWorld(2);
  for (const countsUsage of [true, false]) {
    // The package itself is refused: not found, whichever form asks.
    await assert.rejects(
      read({ countsUsage, mayRead: async (id) => id !== pack.publicationId }),
      { code: "not-found" },
      `counts ${countsUsage}`,
    );
    // A member is refused: it is neither listed nor drawn.
    const some = await read({
      countsUsage,
      mayRead: async (id) => id !== paper.publicationId,
    });
    assert.deepEqual(
      some.found[0].system.members.map((m) => m.kind),
      ["theme"],
    );
    assert.equal(some.found[0].manifests.has(paper.documentId), false);
  }
});

test("DG-625: the read service turns view=without-usage into no counting and refuses any other value", async () => {
  clearDesignResolutionCache();
  const w = world();
  w.tx.designRecords.packagePublications = async () => [];
  const { facts, actors } = fixture();
  const person = randomUUID();
  const actor = {
    ...actors.alice,
    id: person,
    tenantId: TENANT,
    sessionId: randomUUID(),
  };
  const subject = { ...facts.subjects.alice, id: person, tenantId: TENANT };
  const tx = {
    ...w.tx,
    policyEpoch: 9,
    canWrite: () => false,
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: person }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0, headers: 0 }),
        subjects: { get: async () => subject },
      }),
    },
  };
  const services = createManagedReadServices({
    store: { read: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
  });
  const read = async (input) => {
    clearDesignResolutionCache();
    w.calls.length = 0;
    const body = await services.designSystem({
      actor,
      system: "base",
      ...input,
    });
    return { body, content: w.calls.includes("followerCandidates") };
  };
  const plain = await read({ view: "without-usage" });
  assert.equal(plain.body.usage, null);
  assert.equal(plain.content, false, "no content is read");
  const whole = await read({});
  assert.equal(whole.body.usage.total, 0);
  assert.equal(whole.content, true, "the whole answer counts");
  for (const view of ["", "names", "usage", null, true])
    await assert.rejects(
      read({ view }),
      (error) => error?.code === "invalid-input",
      String(view),
    );
});

// DG-610: the one-system answer names its off-brand assets.
const offBrandText = "theme: corporate\nbrand: off\n";

test("DG-610: usage.offBrand lists the off-brand assets by title, then id; the list of systems does not", async () => {
  const { w, read } = await uncountedWorld(2);
  const made = [
    w.follower("diagram", offBrandText, { title: "b" }),
    w.follower("doc", docText("design: whitepaper\nbrand: off\n"), {
      title: "a",
    }),
    w.follower("diagram", `kind: illustration\n${offBrandText}`, {
      title: "a",
    }),
    w.follower("diagram", offBrandText, { title: "B" }),
  ];
  // Counted, and in neither mode: a line that says neither.
  w.follower("diagram", "theme: corporate\nbrand: nope\n", { title: "c" });
  const entry = (row, kind) => ({
    id: row.documentId,
    kind,
    title: row.title,
  });
  const [b, doc, picture, capital] = made;
  const same = [entry(doc, "document"), entry(picture, "illustration")].sort(
    (x, y) => (x.id < y.id ? -1 : 1),
  );
  const expected = {
    total: 4,
    complete: true,
    assets: [entry(capital, "diagram"), ...same, entry(b, "diagram")],
  };
  const first = (await read()).found[0];
  const answer = detailOf(first);
  assert.equal(answer.usage.total, 9);
  assert.deepEqual(answer.usage.offBrand, expected);
  const valid = managedValidator("DesignSystem");
  assert.ok(valid(answer), JSON.stringify(valid.errors?.slice(0, 3)));
  // From the kept reading, with the content in another order: the same answer.
  w.candidates.reverse();
  assert.deepEqual(
    detailOf((await read({}, { kept: true })).found[0]).usage.offBrand,
    expected,
  );
  const listed = systemSummary(first.system, first.effective, first.usage);
  assert.doesNotMatch(JSON.stringify(listed), /offBrand/);
});

test("DG-610: the brand mode is that of the version the usage counts, with no statement or text more", async () => {
  const { w, read } = await uncountedWorld(0);
  const row = w.follower("diagram", "theme: corporate\n", { title: "Plan" });
  const onBrand = await read();
  assert.deepEqual(onBrand.found[0].usage.offBrand, []);
  // A newer saved version off brand, not published: the published one is counted.
  const draft = w.follower("diagram", offBrandText, { title: "unused" });
  w.candidates.pop();
  row.headRevisionId = draft.revisionId;
  const still = await read();
  assert.deepEqual(still.found[0].usage.offBrand, []);
  // Published, it is off brand; the work is the same.
  row.revisionId = draft.revisionId;
  const off = await read();
  assert.deepEqual(
    off.found[0].usage.offBrand.map((asset) => asset.id),
    [row.documentId],
  );
  assert.deepEqual(off.calls, onBrand.calls);
  assert.deepEqual(off.work, onBrand.work);
});

test("DG-610: a count that stops at the read budget says that its off-brand list is not complete", async () => {
  const { w, read } = await uncountedWorld(0);
  for (const title of ["a", "b", "c"])
    w.follower("diagram", offBrandText, { title });
  let asked = 0;
  const answer = detailOf(
    (
      await read({
        readsContent: async () => {
          asked += 1;
          if (asked > 2)
            throw Object.assign(new Error("budget"), {
              code: "read-budget-exceeded",
            });
          return true;
        },
      })
    ).found[0],
  );
  assert.ok(answer.health.some((item) => item.id === "usage-partial"));
  assert.equal(answer.usage.offBrand.complete, false);
  assert.equal(answer.usage.offBrand.total, 2);
  assert.equal(answer.usage.offBrand.assets.length, 2);
});

/**
 * DG-625: what the usage count decides in a DesignSystem, as paths of the contract (`[]`: each
 * item). `health` is compared by its items. Every other field is the same in both answers.
 */
const COUNTED = [
  "usage",
  "colours.families[].groups[].rows[].usedBy.count",
  "artwork.kinds[].pieces[].usage",
  "slides.designs[].layouts[].usage",
  "slides.designs[].layouts[].stories",
  "documents.designs[].usage.documents",
  "documents.designs[].usage.assets",
];
/** Every field of `value` as `[path, value]`, a counted one whole. */
function fieldsOf(value, path = "", out = []) {
  const general = path.replace(/\[\d+\]/g, "[]");
  if (COUNTED.includes(general) || value === null || typeof value !== "object")
    out.push([path, general, value]);
  else if (Array.isArray(value)) {
    out.push([`${path}.length`, `${general}.length`, value.length]);
    value.forEach((item, i) => fieldsOf(item, `${path}[${i}]`, out));
  } else
    for (const [key, item] of Object.entries(value))
      fieldsOf(item, path ? `${path}.${key}` : key, out);
  return out;
}

test("DG-625: the full answer and the count-free one differ in the counted fields alone, field by field", async () => {
  const { w, read } = await uncountedWorld(2, { storyDesign: true });
  w.follower("story", storyText(), { title: "Deck" });
  w.follower("diagram", offBrandText, { title: "Off brand" });
  const full = detailOf((await read()).found[0]),
    plain = detailOf((await read({ countsUsage: false })).found[0]);
  for (const [name, body] of [
    ["DesignSystem", full],
    ["DesignSystemWithoutUsage", plain],
  ]) {
    const valid = managedValidator(name);
    assert.ok(valid(body), JSON.stringify(valid.errors?.slice(0, 3)));
  }
  assert.equal(full.usage.offBrand.total, 1);
  // Both answers hold every field the contract names, and no other.
  const { schemas } = JSON.parse(
    readFileSync(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  ).components;
  for (const [name, body] of [
    ["DesignSystem", full],
    ["DesignSystemWithoutUsage", plain],
  ])
    assert.deepEqual(
      Object.keys(body).sort(),
      Object.keys(schemas[name].properties).sort(),
      name,
    );
  const aboutUse = ["adoption", "usage-partial"];
  const split = (body) => {
    const health = body.health.filter((item) => !aboutUse.includes(item.id));
    const fields = fieldsOf({ ...body, health });
    return {
      same: fields.filter(([, general]) => !COUNTED.includes(general)),
      counted: fields.filter(([, general]) => COUNTED.includes(general)),
    };
  };
  const a = split(full),
    b = split(plain);
  assert.ok(a.same.length > 100, String(a.same.length));
  assert.deepEqual(b.same, a.same);
  assert.deepEqual(
    b.counted.map(([path]) => path),
    a.counted.map(([path]) => path),
  );
  // The world has every counted field, so none of the paths above is idle.
  assert.deepEqual(
    [...new Set(a.counted.map(([, general]) => general))].sort(),
    [...COUNTED].sort(),
  );
  // Without a count each is null, never 0; a design's list of assets is empty.
  for (const [path, general, value] of b.counted)
    assert.deepEqual(value, general.endsWith(".assets") ? [] : null, path);
});
