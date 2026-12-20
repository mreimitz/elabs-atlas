// DG-547 (RS-41 build plan 2026-12-06 §3 and §4, lead decisions of 2026-12-07): what proposing a
// theme package draft would publish (server/managed/package-plan.mjs), its impact report
// (design-impact.mjs `packageImpactReport`) and what content then resolves, over an in-memory
// transaction. The PostgreSQL proof of submit and approval is the DB suite managed-design-packages.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import {
  followerCounts,
  impactReport,
  packageImpactReport,
} from "../../server/managed/design-impact.mjs";
import { createDesignImpactServices } from "../../server/managed/design-impact-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  clearDesignResolutionCache,
  effectivePair,
  loadDesignEntries,
  resolvePublications,
  subjectData,
} from "../../server/managed/design-resolution.mjs";
import {
  packageMembers,
  packageText,
  parsePackage,
} from "../../server/managed/design-packages.mjs";
import {
  memberDraftTexts,
  packageBump,
  packageDocuments,
  packagePlan,
  proposalSnapshot,
  requirePlan,
  withPackageMembers,
} from "../../server/managed/package-plan.mjs";
import { newPackageTexts } from "../../server/managed/design-start.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";

const TENANT = randomUUID();
const everyone = async () => true;
const fixture = (file) =>
  YAML.parse(
    readFileSync(
      new URL(`../../tests/fixtures/design/${file}`, import.meta.url),
      "utf8",
    ),
  );
const theme = fixture("corporate.theme.yaml");
const { "theme-version": _pin, ...whitepaper } = fixture(
  "whitepaper.document-design.yaml",
);
const sample = await sampleDesign();

const themeAt = (version, extra = {}) =>
  YAML.stringify({ ...theme, version, ...extra });
const paperAt = (version, extra = {}) =>
  YAML.stringify({ ...whitepaper, version, ...extra });
const deckAt = (version, change = (design) => design, name = "house") =>
  YAML.stringify(
    change({
      ...structuredClone(sample),
      template: name,
      version,
      theme: "corporate",
    }),
  );
const described = (text) => (design) => ({ ...design, description: text });
const withoutAppendix = (design) => {
  const { appendix: _appendix, ...layouts } = design.layouts;
  return { ...design, layouts };
};
const brand = (accent) => ({ brand: { ...theme.brand, accent } });
const storyText = (front = "template: house\n") =>
  `---\nkind: customer-pitch\n${front}title: Deck\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n\n# A\n`;
const docText = `---\ndesign: whitepaper\ntitle: Doc\n---\n\n# Doc\n`;

const NAME = {
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
};

/** Documents, publications, records, packages and one package draft, as the queries answer them. */
function world() {
  clearDesignResolutionCache();
  const publications = [];
  const releases = [];
  const texts = new Map();
  /** Document titles by id; null for a document that is gone, unset for "Design". */
  const titles = new Map();
  const records = new Map();
  const memberships = new Map();
  const candidates = [];
  const drafts = [];
  const snapshots = new Map();
  let clock = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString();
  const save = (text) => {
    const revisionId = randomUUID();
    texts.set(revisionId, text);
    return revisionId;
  };
  const publish = (kind, text, { documentId = randomUUID(), record } = {}) => {
    for (const p of publications)
      if (p.documentId === documentId) p.current = false;
    const row = {
      publicationId: randomUUID(),
      documentId,
      kind,
      revisionId: save(text),
      createdAt: now(),
      current: true,
      live: true,
    };
    publications.push(row);
    if (record) records.set(row.publicationId, record);
    return row;
  };
  const data = (row) => YAML.parse(texts.get(row.revisionId));
  const members = new Map();
  const release = (text, documentId = randomUUID()) => {
    const { manifest, diagnostics } = parsePackage(text);
    assert.deepEqual(diagnostics, []);
    const own = releases.filter((r) => r.documentId === documentId);
    for (const r of own) r.current = false;
    const row = {
      publicationId: randomUUID(),
      documentId,
      number: own.length + 1,
      revisionId: save(text),
      createdAt: now(),
      current: true,
      members: packageMembers(manifest).map((m) => {
        const pub = publications.find((p) => {
          if (p.kind !== m.kind) return false;
          const value = data(p);
          return value[NAME[p.kind]] === m.name && value.version === m.version;
        });
        assert.ok(pub, `${m.name} ${m.version} is published`);
        memberships.set(pub.documentId, {
          packageDocumentId: documentId,
          kind: m.kind,
          name: m.name,
        });
        return {
          kind: m.kind,
          name: m.name,
          version: m.version,
          memberDocumentId: pub.documentId,
          memberPublicationId: pub.publicationId,
          changed: true,
        };
      }),
    };
    releases.push(row);
    members.set(documentId, row.members);
    return row;
  };
  const tx = {
    designRecords: {
      designPublications: async () => publications.map((p) => ({ ...p })),
      publications: async (ids) =>
        [...publications, ...candidates.map((c) => ({ ...c, live: true }))]
          .filter((p) => ids.includes(p.publicationId))
          .map((p) => ({ ...p })),
      revisionTexts: async (ids) =>
        new Map(ids.map((id) => [id, texts.get(id)])),
      approvedRecords: async (ids) =>
        new Map(
          ids
            .filter((id) => records.has(id))
            .map((id) => [id, records.get(id)]),
        ),
      defaults: async () => ({
        theme: null,
        "story-template": null,
        "document-design": null,
      }),
      packagePublications: async () =>
        releases.map((r) => ({ ...r, text: null })),
      packageMemberships: async (ids) =>
        new Map([...memberships].filter(([id]) => ids.includes(id))),
      packageDraftMembers: async () => drafts.map((d) => ({ ...d })),
      proposalMembers: async (id) => snapshots.get(id) ?? [],
      followerCandidates: async ({ kind, limit }) =>
        candidates.filter((c) => c.kind === kind).slice(0, limit + 1),
      documentFacts: async (ids) =>
        new Map(
          ids
            .filter((id) => titles.get(id) !== null)
            .map((id) => [
              id,
              { title: titles.get(id) ?? "Design", ownerId: null },
            ]),
        ),
    },
  };
  return {
    tx,
    texts,
    titles,
    drafts,
    snapshots,
    memberships,
    save,
    publish,
    release,
    content(kind, text, { title = "Item", record } = {}) {
      const row = {
        documentId: randomUUID(),
        kind,
        title,
        ownerId: randomUUID(),
        headRevisionId: randomUUID(),
        publicationId: randomUUID(),
        revisionId: save(text),
      };
      if (record) records.set(row.publicationId, record);
      candidates.push(row);
      return row;
    },
    /** The document of `pub` goes to the Trash: the queries list its publications no more. */
    remove(pub) {
      const kept = publications.filter((p) => p.documentId !== pub.documentId);
      publications.splice(0, publications.length, ...kept);
    },
    /** A member draft of the package draft, based on `pub`. */
    draft(pub, text, { live = true } = {}) {
      const row = {
        memberDocumentId: pub.documentId,
        memberDraftId: randomUUID(),
        kind: pub.kind,
        headRevisionId: save(text),
        basePublicationId: pub.publicationId,
        live,
      };
      drafts.push(row);
      return row;
    },
    /** DG-548: the member draft of a design of `kind` that does not exist yet. */
    fresh(kind, text) {
      const id = randomUUID();
      const row = {
        memberDocumentId: id,
        memberDraftId: id,
        kind,
        headRevisionId: save(text),
        basePublicationId: null,
        live: true,
      };
      drafts.push(row);
      return row;
    },
    async plan(pack, text, readable = everyone) {
      return packagePlan(tx, {
        packageDocumentId: pack.documentId,
        newPackage: pack.newPackage === true,
        text,
        drafts: await memberDraftTexts(tx, randomUUID()),
        readable,
        tenantId: TENANT,
      });
    },
    async resolve(row, view = "live") {
      const found = await resolvePublications(tx, {
        publicationIds: [row.publicationId],
        view,
        readable: everyone,
        tenantId: TENANT,
      });
      return found.get(row.publicationId);
    },
  };
}

const manifest = (extra = {}) => ({
  package: "corporate",
  label: "Corporate",
  version: "1.0.0",
  theme: "corporate",
  "theme-version": "1.4.0",
  "story-designs": { house: "2.1.0" },
  "document-designs": { whitepaper: "1.2.0" },
  ...extra,
});
const at = (version, extra) => packageText(manifest({ version, ...extra }));
const recorded = (pack, version) => ({
  documentId: pack.documentId,
  publicationId: pack.publicationId,
  name: "corporate",
  version,
  pinned: false,
});

/** A migrated package 1.0.0: theme 1.4.0, story design house 2.1.0, document design 1.2.0. */
function migrated() {
  const w = world();
  const themePub = w.publish("theme", themeAt("1.4.0"));
  const deck = w.publish("story-template", deckAt("2.1.0"));
  const paper = w.publish("document-design", paperAt("1.2.0"));
  const pack = w.release(at("1.0.0"));
  return { w, themePub, deck, paper, pack };
}
const brief = (plan) =>
  plan.members.map((m) => [m.change, m.name, m.previousVersion, m.version]);

/** Publishes what `plan` would: each changed member, then the package. */
function publishPlan(w, pack, plan) {
  for (const m of plan.members)
    if (m.change === "changed")
      w.publish(m.kind, m.text, { documentId: m.memberDocumentId });
  return w.release(plan.text, pack.documentId);
}

test("a patched member above the package's number steps by itself, and content follows the package", async () => {
  const { w, deck, pack } = migrated();
  const story = w.content("story", storyText(), {
    record: { package: recorded(pack, "1.0.0") },
  });
  const draft = w.draft(deck, deckAt("2.1.0", described("Clearer words.")));
  const plan = await w.plan(pack, at("1.0.1"));
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(brief(plan), [["changed", "house", "2.1.0", "2.1.1"]]);
  const [member] = plan.members;
  assert.equal(member.stepped, true);
  assert.equal(member.draftId, draft.memberDraftId);
  assert.equal(YAML.parse(member.text).version, "2.1.1");
  assert.equal(plan.manifest.version, "1.0.1");
  assert.deepEqual(plan.manifest["story-designs"], { house: "2.1.1" });
  assert.equal(plan.manifest["theme-version"], "1.4.0");
  assert.equal(requirePlan(plan), plan);

  const before = await w.resolve(story);
  assert.equal(before.design.version, "2.1.0");
  publishPlan(w, pack, plan);
  const after = await w.resolve(story);
  assert.equal(after.package.version, "1.0.1");
  assert.equal(after.design.version, "2.1.1");
  assert.equal((await w.resolve(story, "as-approved")).design.version, "2.1.0");
});

test("a removed layout needs a package major; the member steps by a major of its own", async () => {
  const { w, deck, pack } = migrated();
  w.draft(deck, deckAt("2.1.0", withoutAppendix));
  for (const version of ["1.0.1", "1.1.0"]) {
    const plan = await w.plan(pack, at(version));
    assert.deepEqual(brief(plan), [["changed", "house", "2.1.0", "3.0.0"]]);
    assert.equal(plan.suggested, "2.0.0");
    assert.match(
      plan.problems[0],
      new RegExp(
        `^Version ${version} of the theme package .* needs a major release\\. Set the package version to 2\\.0\\.0\\. .*appendix`,
      ),
    );
    assert.throws(
      () => requirePlan(plan),
      (error) =>
        error.code === "template-version-refused" &&
        error.reasons[0] === plan.problems[0],
    );
    // The answer names the package's number and asks for no member version.
    const bump = packageBump(plan);
    assert.equal(bump.ok, false);
    assert.equal(bump.required, "major");
    assert.equal(bump.suggestedVersion, "2.0.0");
    assert.doesNotMatch(bump.problems.join(" "), /Set the (story|document)/);
  }
  const plan = await w.plan(pack, at("2.0.0"));
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.manifest["story-designs"], { house: "3.0.0" });
});

test("a member version its author set is kept when it may follow the published one", async () => {
  const { w, deck, pack } = migrated();
  const text = deckAt("2.4.0", described("Clearer words."));
  w.draft(deck, text);
  const plan = await w.plan(pack, at("1.1.0"));
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(brief(plan), [["changed", "house", "2.1.0", "2.4.0"]]);
  assert.equal(plan.members[0].stepped, false);
  assert.equal(plan.members[0].text, text);
});

test("a step keeps the draft's comments and formatting", async () => {
  const { w, paper, pack } = migrated();
  const text = `# Our paper\n${paperAt("1.2.0", { label: "Paper" }).replace(
    "version: 1.2.0",
    "version:   1.2.0   # the number",
  )}`;
  w.draft(paper, text);
  const plan = await w.plan(pack, at("1.0.1"));
  assert.deepEqual(plan.problems, []);
  assert.equal(
    plan.members[0].text,
    text.replace("version:   1.2.0", "version:   1.2.1"),
  );
});

test("a version-only change and a draft in the Trash are no change", async () => {
  const { w, deck, paper, pack } = migrated();
  w.draft(deck, deckAt("2.2.0"));
  w.draft(paper, paperAt("1.2.0", { label: "Gone" }), { live: false });
  const plan = await w.plan(pack, at("1.0.1"));
  assert.deepEqual(plan.members, []);
  assert.deepEqual(plan.problems, [
    "Nothing in this theme package differs from version 1.0.0. Change a design, its label or its description first.",
  ]);
  // Beside a real change, the version-only one is dropped.
  w.draft(w.publish("theme", themeAt("1.4.0")), themeAt("1.4.0"));
  const label = await w.plan(pack, at("1.0.1", { label: "Corporate look" }));
  assert.deepEqual(label.problems, []);
  assert.deepEqual(label.members, []);
  assert.deepEqual(label.manifest["story-designs"], { house: "2.1.0" });
});

test("a version that does not follow the current one is refused with the version to set", async () => {
  const { w, deck, pack } = migrated();
  w.draft(deck, deckAt("2.1.0", described("Clearer words.")));
  const plan = await w.plan(pack, at("1.0.0"));
  assert.match(
    plan.problems[0],
    /must be greater than 1\.0\.0\. Set the package version to 1\.0\.1\.$/,
  );
});

test("a member draft whose design moved on is stale: a conflict, never overwritten", async () => {
  const { w, deck, pack } = migrated();
  w.draft(deck, deckAt("2.1.0", described("Clearer words.")));
  w.publish("story-template", deckAt("2.2.0", described("Someone else's.")), {
    documentId: deck.documentId,
  });
  const plan = await w.plan(pack, at("1.1.0"));
  assert.deepEqual(plan.stale, [{ kind: "story-template", name: "house" }]);
  assert.throws(() => requirePlan(plan), { code: "conflict" });
  const bump = packageBump(plan);
  assert.equal(bump.ok, false);
  assert.match(bump.problems[0], /story design house has a newer published/);
});

test("an added design joins with a minor, a removed one leaves with a major", async () => {
  const { w, pack } = migrated();
  w.publish(
    "story-template",
    deckAt("1.0.0", (d) => d, "second"),
  );
  const named = { "story-designs": { house: "2.1.0", second: "0.0.1" } };
  const added = await w.plan(pack, at("1.1.0", named));
  assert.deepEqual(added.problems, []);
  assert.deepEqual(brief(added), [["added", "second", null, "1.0.0"]]);
  // The server writes the member's line, whatever the person wrote there.
  assert.equal(added.manifest["story-designs"].second, "1.0.0");
  assert.equal(added.suggested, "1.1.0");

  const without = { "document-designs": {} };
  const tooSmall = await w.plan(pack, at("1.1.0", without));
  assert.match(tooSmall.problems[0], /whitepaper was removed/);
  const removed = await w.plan(pack, at("2.0.0", without));
  assert.deepEqual(removed.problems, []);
  assert.deepEqual(brief(removed), [["removed", "whitepaper", "1.2.0", null]]);
});

test("an edited draft of a design the package does not include refuses the submit, until it is deleted", async () => {
  const refusal = [
    "The draft of the story design house has changes, but the theme package does not include it. Add it to the package, or delete that draft.",
  ];
  const { w, themePub, deck, pack } = migrated();
  const without = { "story-designs": {} };
  w.draft(themePub, themeAt("1.4.0", brand("#008045")));
  const draft = w.draft(deck, deckAt("2.1.0", described("Clearer words.")));

  // Taken out of the package text after its draft was edited.
  const removed = await w.plan(pack, at("2.0.0", without));
  assert.deepEqual(removed.problems, refusal);
  assert.throws(
    () => requirePlan(removed),
    (error) =>
      error.code === "template-version-refused" &&
      error.reasons[0] === refusal[0],
  );
  assert.deepEqual(packageBump(removed).problems, refusal);
  // Named again, the same draft is an ordinary change.
  const kept = await w.plan(pack, at("1.1.0"));
  assert.deepEqual(kept.problems, []);
  assert.deepEqual(
    kept.members.map((m) => m.name),
    ["corporate", "house"],
  );
  // In the Trash it is no draft of the package any more.
  draft.live = false;
  const deleted = await w.plan(pack, at("2.0.0", without));
  assert.deepEqual(deleted.problems, []);
  assert.deepEqual(
    deleted.members.map((m) => [m.change, m.name]),
    [
      ["changed", "corporate"],
      ["removed", "house"],
    ],
  );

  // A new draft of a design that an earlier version of the package removed.
  publishPlan(w, pack, deleted);
  w.drafts.length = 0;
  const later = w.draft(deck, deckAt("2.1.0", described("Clearer words.")));
  const label = at("2.0.1", { ...without, label: "Corporate look" });
  assert.deepEqual((await w.plan(pack, label)).problems, refusal);
  // An approval plans from the proposal's snapshot: a draft opened since is not in it.
  const fromSnapshot = await packagePlan(w.tx, {
    packageDocumentId: pack.documentId,
    text: label,
    drafts: (await proposalSnapshot(w.tx, randomUUID())).drafts,
    readable: everyone,
    tenantId: TENANT,
  });
  assert.deepEqual(fromSnapshot.problems, []);
  later.live = false;
  assert.deepEqual((await w.plan(pack, label)).problems, []);
});

test("an unedited draft of a design the package does not include is no problem", async () => {
  const { w, deck, paper, pack } = migrated();
  w.draft(deck, deckAt("2.1.0"));
  w.draft(paper, paperAt("1.3.0"));
  const none = at("2.0.0", { "story-designs": {}, "document-designs": {} });
  assert.deepEqual((await w.plan(pack, none)).problems, []);
  // Also when the design was published again since: the draft's own start counts.
  w.publish("story-template", deckAt("2.2.0", described("Someone else's.")), {
    documentId: deck.documentId,
  });
  assert.deepEqual((await w.plan(pack, none)).problems, []);
});

test("an unpublished design, another package's design and a rename are refused in words", async () => {
  const { w, pack } = migrated();
  const second = w.publish(
    "story-template",
    deckAt("1.0.0", (d) => d, "second"),
  );
  w.memberships.set(second.documentId, { packageDocumentId: randomUUID() });
  const plan = await w.plan(
    pack,
    at("1.1.0", {
      package: "renamed",
      "story-designs": { house: "2.1.0", second: "1.0.0", third: "1.0.0" },
    }),
  );
  assert.deepEqual(plan.problems, [
    "The story design second belongs to another theme package. A design is in one package only.",
    "The story design third is not published. Publish it first, or remove it from the package.",
    "A theme package keeps its name.",
  ]);
  const broken = await w.plan(pack, "package: corporate\nversion: one\n");
  assert.equal(broken.manifest, null);
  assert.equal(packageBump(broken).ok, false);
  assert.match(broken.problems.at(-1), /is not valid/);
});

test("a package that has no current version is not found", async () => {
  const { w } = migrated();
  await assert.rejects(w.plan({ documentId: randomUUID() }, at("1.0.1")), {
    code: "not-found",
  });
});

test("the documents a submit locks are all its plan can name, and nothing gone", async () => {
  const { w, themePub, deck, paper, pack } = migrated();
  const second = w.publish(
    "story-template",
    deckAt("1.0.0", (d) => d, "second"),
  );
  const outside = w.publish(
    "story-template",
    deckAt("1.0.0", (d) => d, "outside"),
  );
  const locked = async (text) =>
    (
      await packageDocuments(w.tx, {
        packageDocumentId: pack.documentId,
        packageDraftId: randomUUID(),
        text,
        tenantId: TENANT,
      })
    ).sort();
  const same = async (text, ids) =>
    assert.deepEqual(await locked(text), [...ids].sort());
  const draft = w.draft(themePub, themeAt("1.4.0", brand("#008045")));
  w.draft(paper, paperAt("1.2.0"), { live: false });
  const always = [draft.memberDraftId, themePub.documentId, deck.documentId];

  // A changed theme, an added story design and a removed document design.
  const text = at("2.0.0", {
    "story-designs": { house: "2.1.0", second: "1.0.0" },
    "document-designs": {},
  });
  await same(text, [...always, second.documentId, paper.documentId]);
  const plan = await w.plan(pack, text);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(
    plan.members.map((m) => [m.change, m.memberDocumentId]),
    [
      ["changed", themePub.documentId],
      ["added", second.documentId],
      ["removed", paper.documentId],
    ],
  );

  // A text that is no package names nothing: the drafts and the current members only.
  await same("package: [", [...always, paper.documentId]);

  // The draft of a design the package does not include; a removed design whose document is gone.
  const stray = w.draft(
    outside,
    deckAt("1.0.0", (d) => d, "outside"),
  );
  w.remove(paper);
  await same(at("2.0.0", { "document-designs": {} }), [
    ...always,
    stray.memberDraftId,
    outside.documentId,
  ]);
});

test("a renamed member draft and an invalid one are refused, naming the design", async () => {
  const { w, deck, paper, pack } = migrated();
  w.draft(
    deck,
    deckAt("2.1.0", (d) => d, "other"),
  );
  w.draft(paper, "design: whitepaper\nversion: [\n");
  const plan = await w.plan(pack, at("1.0.1"));
  assert.deepEqual(
    plan.problems.filter((p) => p.startsWith("The draft")),
    [
      "The draft of the story design house changes its name. A new version keeps the name.",
      "The draft of the document design whitepaper is not valid. Fix its diagnostics and save it.",
    ],
  );
});

test("a changed theme gives the unchanged designs no version of their own", async () => {
  const { w, themePub, pack } = migrated();
  w.draft(themePub, themeAt("1.4.0", brand("#008A3F")));
  const patch = await w.plan(pack, at("1.1.0"));
  assert.deepEqual(patch.problems, []);
  assert.equal(patch.members.length, 1);
  assert.equal(patch.members[0].kind, "theme");
  assert.deepEqual(patch.manifest["story-designs"], { house: "2.1.0" });
});

test("a theme that joins a later package major and moves a held design to its new major needs a package major", async () => {
  const w = world();
  const oldTheme = w.publish("theme", themeAt("1.4.0"));
  const deck = w.publish("story-template", deckAt("2.1.0"), {
    record: {
      theme: {
        documentId: oldTheme.documentId,
        publicationId: oldTheme.publicationId,
        name: "corporate",
        version: "1.4.0",
        pinned: false,
      },
    },
  });
  // House, approved with theme 1.4.0, is held back from 2.0.0 while the package has no theme.
  w.publish("theme", themeAt("2.0.0", brand("#008A3F")), {
    documentId: oldTheme.documentId,
  });
  const none = {
    theme: undefined,
    "theme-version": undefined,
    "document-designs": {},
  };
  const first = w.release(at("1.0.0", none));
  const pack = w.release(
    at("2.0.0", { ...none, label: "Second" }),
    first.documentId,
  );
  const added = { label: "Second", "document-designs": {} };

  const tooSmall = await w.plan(pack, at("2.1.0", added));
  assert.deepEqual(brief(tooSmall), [["added", "corporate", null, "2.0.0"]]);
  assert.equal(tooSmall.check.required, "major");
  assert.equal(packageBump(tooSmall).required, "major");
  assert.equal(packageBump(tooSmall).suggestedVersion, "3.0.0");
  assert.equal(tooSmall.problems.length, 1);
  assert.match(
    tooSmall.problems[0],
    /needs a major release\. Set the package version to 3\.0\.0\. The story design house moves from version 1\.4\.0 of the theme corporate to 2\.0\.0\.$/,
  );
  // A changed design is moved as an unchanged one is; the suggested number passes.
  w.draft(deck, deckAt("2.1.0", described("Clearer words.")));
  const both = await w.plan(pack, at("2.1.0", added));
  assert.equal(both.suggested, "3.0.0");
  assert.match(both.problems[0], /story design house moves from/);
  const plan = await w.plan(pack, at(tooSmall.suggested, added));
  assert.deepEqual(plan.problems, []);
});

test("a package major brings its theme major to an unchanged design; approved content is held back", async () => {
  const { w, themePub, deck, pack } = migrated();
  const held = w.content("story", storyText(), {
    record: { package: recorded(pack, "1.0.0") },
  });
  const legacy = w.content("story", storyText(), {
    record: {
      template: {
        documentId: deck.documentId,
        publicationId: deck.publicationId,
        name: "house",
        version: "2.1.0",
        pinned: false,
      },
      theme: {
        documentId: themePub.documentId,
        publicationId: themePub.publicationId,
        name: "corporate",
        version: "1.4.0",
        pinned: false,
      },
    },
  });
  const fresh = w.content("story", storyText());
  w.draft(themePub, themeAt("2.0.0", brand("#008A3F")));
  const plan = await w.plan(pack, at("2.0.0"));
  assert.deepEqual(plan.problems, []);
  // DG-326: a member is named by its document's title, as the Design area names it.
  w.titles.set(plan.members[0].memberDocumentId, "House look");

  const report = await packageImpactReport(w.tx, {
    documentId: pack.documentId,
    manifest: plan.manifest,
    current: plan.current.manifest,
    proposed: plan.members.map((m) => ({
      kind: m.kind,
      documentId: m.memberDocumentId,
      manifest: m.manifest,
    })),
    check: plan.check,
    readable: everyone,
    tenantId: TENANT,
    mayRead: everyone,
  });
  const body = {
    proposalId: randomUUID(),
    ...report,
    viewer: { author: false, reviewer: true, mayApprove: true },
  };
  const validate = managedValidator("DesignImpact");
  assert.ok(validate(body), JSON.stringify(validate.errors));
  validateManagedModel("DesignImpact", body);
  const stories = report.followers.stories;
  assert.equal(stories.count, 1);
  assert.equal(stories.stays, 2);
  assert.deepEqual(
    report.staysOnOldMajor.items.map((s) => s.documentId).sort(),
    [held.documentId, legacy.documentId].sort(),
  );
  assert.equal(report.package.required, plan.check.required);
  assert.deepEqual(
    report.members.map((m) => [m.kind, m.name, m.title, m.proposedVersion]),
    [["theme", "corporate", "House look", "2.0.0"]],
  );

  const themeOf = async (row, view) =>
    (await w.resolve(row, view)).chain.find((l) => l.kind === "theme").version;
  const approved = await w.resolve(held, "as-approved");
  publishPlan(w, pack, plan);
  assert.equal(await themeOf(fresh), "2.0.0");
  assert.equal(await themeOf(held), "1.4.0");
  assert.equal(await themeOf(legacy), "1.4.0");
  assert.equal((await w.resolve(held)).package.heldBack, "2.0.0");
  assert.equal((await w.resolve(legacy)).package.heldBack, "2.0.0");
  assert.deepEqual(await w.resolve(held, "as-approved"), approved);
});

test("impact of one changed document design lists its documents only", async () => {
  const { w, paper, pack } = migrated();
  w.content("story", storyText());
  const doc = w.content("doc", docText, { title: "Report" });
  w.draft(paper, paperAt("1.2.0", { label: "Paper" }));
  const plan = await w.plan(pack, at("1.0.1"));
  const report = await packageImpactReport(w.tx, {
    documentId: pack.documentId,
    manifest: plan.manifest,
    current: plan.current.manifest,
    proposed: plan.members.map((m) => ({
      kind: m.kind,
      documentId: m.memberDocumentId,
      manifest: m.manifest,
    })),
    check: plan.check,
    readable: everyone,
    tenantId: TENANT,
    mayRead: everyone,
  });
  assert.equal(report.followers.documents.count, 1);
  assert.equal(
    report.followers.documents.samples[0].documentId,
    doc.documentId,
  );
  assert.equal(report.followers.stories?.count ?? 0, 0);
  assert.equal(report.staysOnOldMajor.total, 0);
});

test("a package release freezes the theme a design draws: its next check compares with that", async () => {
  const { w, deck, themePub, pack } = migrated();
  w.draft(themePub, themeAt("1.4.0", brand("#008A3F")));
  publishPlan(w, pack, await w.plan(pack, at("1.1.0")));
  const designs = await loadDesignEntries(w.tx, TENANT);
  const pair = await effectivePair(w.tx, {
    kind: "story-template",
    documentId: deck.documentId,
    manifest: YAML.parse(deckAt("2.1.1")),
    readable: everyone,
    tenantId: TENANT,
    designs,
  });
  // Nothing but the number differs, so the design needs no more than a patch.
  assert.deepEqual(pair.previous.effective, pair.next.effective);
  assert.equal(pair.previousVersion, "2.1.0");
});

test("a package proposal names its changed, added and removed designs, open or decided", async () => {
  const { w, themePub, deck, paper, pack } = migrated();
  const changedId = w.save(deckAt("2.1.1", described("Clearer words.")));
  const second = w.publish(
    "story-template",
    deckAt("1.0.0", (d) => d, "second"),
  );
  // DG-326: a member is named by its document's title, as the Design area names it.
  w.titles.set(deck.documentId, "House look");
  w.titles.set(paper.documentId, "Whitepaper");
  // A document that is gone has no title: the screen words its name.
  w.titles.set(second.documentId, null);
  const proposalId = randomUUID();
  const asIs = (pub) => ({
    memberDocumentId: pub.documentId,
    kind: pub.kind,
    submittedDocumentId: pub.documentId,
    submittedRevisionId: pub.revisionId,
    expectedPublicationId: pub.publicationId,
  });
  w.snapshots.set(proposalId, [
    asIs(paper),
    asIs(second),
    { ...asIs(deck), submittedRevisionId: changedId },
  ]);
  const submittedRevisionId = w.save(
    at("2.0.0", {
      "story-designs": { house: "2.1.1", second: "1.0.0" },
      "document-designs": {},
    }),
  );
  const read = () =>
    withPackageMembers(w.tx, {
      id: proposalId,
      kind: "design-package",
      targetDocumentId: pack.documentId,
      submittedRevisionId,
    });
  const open = (await read()).packageMembers;
  assert.deepEqual(
    open.map((m) => [
      m.change,
      m.name,
      m.title,
      m.currentVersion,
      m.proposedVersion,
    ]),
    [
      ["changed", "house", "House look", "2.1.0", "2.1.1"],
      ["added", "second", null, null, "1.0.0"],
      ["removed", "whitepaper", "Whitepaper", "1.2.0", null],
    ],
  );
  const validate = managedValidator("PackageProposalMember");
  for (const member of open)
    assert.ok(validate(member), JSON.stringify(validate.errors));
  w.publish("story-template", w.texts.get(changedId), {
    documentId: deck.documentId,
  });
  assert.deepEqual((await read()).packageMembers, open);
  const other = { kind: "theme", targetDocumentId: themePub.documentId };
  assert.equal(await withPackageMembers(w.tx, other), other);
  assert.equal("packageMembers" in other, false);
});

/** DG-548: an empty theme package `name` as its author starts it, every design a new draft. */
function emptyPackage(w, name = "harbour") {
  const start = newPackageTexts({ name, label: "Harbour" });
  return {
    start,
    pack: { documentId: randomUUID(), newPackage: true },
    rows: start.members.map((m) => w.fresh(m.kind, m.text)),
  };
}

test("a new package: every design is added at its first version, and any first release passes", async () => {
  const { w } = migrated();
  const { start, pack, rows } = emptyPackage(w);
  const plan = await w.plan(pack, start.text);
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.current, null);
  assert.deepEqual(brief(plan), [
    ["added", "harbour", null, "1.0.0"],
    ["added", "harbour", null, "1.0.0"],
    ["added", "harbour", null, "1.0.0"],
  ]);
  assert.deepEqual(
    plan.members.map((m) => [m.kind, m.draftId, m.publicationId, m.text]),
    rows.map((row, at) => [
      row.kind,
      row.memberDraftId,
      null,
      start.members[at].text,
    ]),
  );
  assert.equal(plan.text, start.text);
  const bump = {
    packageId: null,
    packageDraftId: pack.documentId,
    packageDraftRevisionId: randomUUID(),
    expectedPublicationId: null,
    ...packageBump(plan),
  };
  assert.equal(bump.ok, true);
  assert.equal(bump.name, "harbour");
  assert.equal(bump.currentVersion, null);
  validateManagedModel("DesignPackageBump", bump);

  // The version a member's draft declares is its first; the package line follows it.
  w.texts.set(
    rows[0].headRevisionId,
    start.members[0].text.replace("version: 1.0.0", "version: 1.3.0"),
  );
  const later = await w.plan(pack, start.text);
  assert.deepEqual(later.problems, []);
  assert.equal(later.manifest["theme-version"], "1.3.0");
  // The current packages are untouched by it.
  await assert.rejects(
    w.plan({ documentId: pack.documentId }, start.text),
    (error) => error.code === "not-found",
  );
});

test("a new package or design under a name in use is refused, and so is one left out", async () => {
  const { w } = migrated();
  const taken = emptyPackage(w, "corporate");
  const plan = await w.plan(taken.pack, taken.start.text);
  assert.deepEqual(plan.members, []);
  assert.deepEqual(plan.problems, [
    "A theme named corporate already exists. Give the new one another name, in its draft and in the package.",
    "A theme package named corporate already exists. Give the new one another name.",
  ]);
  assert.throws(() => requirePlan(plan), {
    code: "template-version-refused",
  });

  const other = migrated().w;
  const { start, pack } = emptyPackage(other);
  other.fresh("document-design", start.members[2].text);
  other.fresh(
    "story-template",
    start.members[1].text.replace("template: harbour", "template: pier"),
  );
  other.fresh("theme", "theme: [");
  assert.deepEqual((await other.plan(pack, start.text)).problems, [
    "Two new drafts are both the document design harbour. Rename one, or delete it.",
    "The new story design pier is not in the theme package. Add it to the package, or delete that draft.",
    "The draft of a new theme is not valid. Fix its diagnostics and save it.",
  ]);
});

test("a design that is new joins a published package with a minor", async () => {
  const { w, pack } = migrated();
  const second = w.fresh(
    "story-template",
    deckAt("1.0.0", (d) => d, "second"),
  );
  const named = { "story-designs": { house: "2.1.0", second: "0.0.1" } };
  const plan = await w.plan(pack, at("1.1.0", named));
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(brief(plan), [["added", "second", null, "1.0.0"]]);
  assert.equal(plan.members[0].draftId, second.memberDraftId);
  assert.equal(plan.manifest["story-designs"].second, "1.0.0");
  assert.equal((await w.plan(pack, at("1.0.1", named))).suggested, "1.1.0");
});

test("a proposal of a new package names its designs, and its snapshot plans the same", async () => {
  const { w } = migrated();
  const { start, pack, rows } = emptyPackage(w);
  const proposalId = randomUUID();
  w.snapshots.set(
    proposalId,
    rows.map((row) => ({
      memberDocumentId: row.memberDocumentId,
      kind: row.kind,
      submittedDocumentId: row.memberDraftId,
      submittedRevisionId: row.headRevisionId,
      expectedPublicationId: null,
    })),
  );
  const dto = await withPackageMembers(w.tx, {
    id: proposalId,
    kind: "design-package",
    targetDocumentId: null,
    submittedRevisionId: w.save(start.text),
  });
  const validate = managedValidator("PackageProposalMember");
  for (const member of dto.packageMembers)
    assert.ok(validate(member), JSON.stringify(validate.errors));
  assert.deepEqual(
    dto.packageMembers.map((m) => [
      m.change,
      m.kind,
      m.name,
      m.currentVersion,
      m.proposedVersion,
      m.expectedPublicationId,
    ]),
    start.members.map((m) => ["added", m.kind, "harbour", null, "1.0.0", null]),
  );
  const snapshot = await proposalSnapshot(w.tx, proposalId);
  assert.ok(snapshot.rows.every(snapshot.isChanged));
  const plan = await packagePlan(w.tx, {
    packageDocumentId: pack.documentId,
    newPackage: true,
    text: start.text,
    drafts: snapshot.drafts,
    readable: everyone,
    tenantId: TENANT,
  });
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.members.length, 3);
});

/** The services over world `w`: `documents` by id, `writes` the ids the person may save. */
function servicesOver(w, pack, { documents, writes }) {
  const draftId = documents.find((d) => d.kind === "design-package")?.id;
  w.tx.designRecords.packageDraftOf = async (id) =>
    w.drafts.some((d) => d.memberDraftId === id) ? draftId : null;
  const byId = Object.fromEntries(documents.map((d) => [d.id, d]));
  return createDesignImpactServices({
    c: {
      store: { read: (fn) => fn(w.tx) },
      settings: { tenantId: TENANT },
      authenticate: async () => ({ now: 0 }),
      load: async (_tx, _actor, _state, action, resource) => {
        if (action === "document.write" && !writes.has(resource.id))
          throw new StoreError("not-found");
        return { documents: byId };
      },
      decide: () => {},
    },
  });
}

test("the package of a draft: the saved texts, from the package draft and from a member's", async () => {
  const { w, deck, themePub, pack } = migrated();
  const member = w.draft(deck, deckAt("2.1.0", withoutAppendix));
  const draft = {
    id: randomUUID(),
    kind: "design-package",
    headRevisionId: w.save(at("1.0.1")),
    lineage: { sourceDocumentId: pack.documentId },
    deletedAt: null,
  };
  const deckDraft = {
    id: member.memberDraftId,
    kind: "story-template",
    lineage: { sourceDocumentId: deck.documentId },
  };
  // Begun before its theme joined the package: in no package draft.
  const older = {
    id: randomUUID(),
    kind: "theme",
    lineage: { sourceDocumentId: themePub.documentId },
  };
  const free = { id: randomUUID(), kind: "theme", lineage: null };
  const documents = [draft, deckDraft, older, free];
  const writes = new Set(documents.map((d) => d.id));
  const services = servicesOver(w, pack, { documents, writes });
  const actor = { id: randomUUID() };
  const read = (documentId) => services.draftPackage({ actor, documentId });

  const answer = await read(draft.id);
  validateManagedModel("DesignDraftPackage", answer);
  assert.equal(answer.packageId, pack.documentId);
  assert.equal(answer.bump.packageDraftId, draft.id);
  assert.equal(answer.bump.packageDraftRevisionId, draft.headRevisionId);
  assert.equal(answer.bump.ok, false);
  assert.equal(answer.bump.proposedVersion, "1.0.1");
  assert.equal(answer.bump.suggestedVersion, "2.0.0");
  assert.deepEqual(
    answer.bump.members.map((m) => [m.change, m.name, m.draftId]),
    [["changed", "house", deckDraft.id]],
  );
  assert.deepEqual(await read(deckDraft.id), {
    ...answer,
    documentId: deckDraft.id,
  });
  // The MCP dry run answers the same plan for the same text.
  assert.deepEqual(
    await services.packageBump({
      actor,
      documentId: draft.id,
      text: at("1.0.1"),
    }),
    answer.bump,
  );

  assert.deepEqual(await read(older.id), {
    documentId: older.id,
    packageId: pack.documentId,
    bump: null,
  });
  assert.deepEqual(await read(free.id), {
    documentId: free.id,
    packageId: null,
    bump: null,
  });

  // Whoever may not save the draft learns nothing; a member draft whose package draft is in the
  // Trash still names its package.
  writes.delete(draft.id);
  await assert.rejects(read(draft.id), { code: "not-found" });
  assert.deepEqual(await read(deckDraft.id), {
    documentId: deckDraft.id,
    packageId: pack.documentId,
    bump: null,
  });
  writes.delete(deckDraft.id);
  await assert.rejects(read(deckDraft.id), { code: "not-found" });
});

// DG-608 (C7): what publishing a draft would move, counted before it is proposed. The counts are
// the proposal's report's (package report for a draft in a package draft), drawn from the same
// sample set; whoever may not save the draft gets not-found before anything is counted.
test("the impact of a draft: the counts its proposal's report would give, nothing for whoever may not save it", async () => {
  const { w, themePub, paper, pack } = migrated();
  w.tx.designSamples = { list: async () => [] };
  w.content("doc", docText, { title: "Report" });
  w.content("doc", docText, { title: "Second" });
  const member = w.draft(paper, paperAt("1.2.0", { label: "Paper" }));
  const draft = {
    id: randomUUID(),
    kind: "design-package",
    headRevisionId: w.save(at("1.0.1")),
    lineage: { sourceDocumentId: pack.documentId },
    deletedAt: null,
  };
  const paperDraft = {
    id: member.memberDraftId,
    kind: "document-design",
    lineage: { sourceDocumentId: paper.documentId },
  };
  // Begun before its theme joined the package, so in no package draft; its text is no theme.
  const broken = {
    id: randomUUID(),
    kind: "theme",
    headRevisionId: w.save("colour: 1\n"),
    lineage: { sourceDocumentId: themePub.documentId },
  };
  const free = { id: randomUUID(), kind: "theme", lineage: null };
  // 6a: the editor's usual case, a published theme's next version in no package draft.
  const loneText = themeAt("1.5.0", brand("#008A3F"));
  const lone = {
    id: randomUUID(),
    kind: "theme",
    headRevisionId: w.save(loneText),
    lineage: { sourceDocumentId: themePub.documentId },
  };
  const documents = [draft, paperDraft, broken, free, lone];
  const writes = new Set(documents.map((d) => d.id));
  const services = servicesOver(w, pack, { documents, writes });
  const actor = { id: randomUUID() };
  const read = (documentId) => services.draftImpact({ actor, documentId });

  const plan = await w.plan(pack, at("1.0.1"));
  const report = await packageImpactReport(w.tx, {
    documentId: pack.documentId,
    manifest: plan.manifest,
    current: plan.current.manifest,
    proposed: plan.members
      .filter((m) => m.change === "changed")
      .map((m) => ({
        kind: m.kind,
        documentId: m.memberDocumentId,
        manifest: m.manifest,
      })),
    check: plan.check,
    readable: everyone,
    tenantId: TENANT,
    mayRead: everyone,
  });
  const expected = followerCounts(report.followers);
  assert.equal(expected.follows, 2);

  const answer = await read(draft.id);
  validateManagedModel("DesignDraftImpact", answer);
  assert.deepEqual(answer, {
    documentId: draft.id,
    published: true,
    valid: true,
    ...expected,
  });
  // A design's draft in the package draft counts what the package's proposal would move.
  assert.deepEqual(await read(paperDraft.id), {
    ...answer,
    documentId: paperDraft.id,
  });
  // A design's draft outside every package draft counts what its own proposal would move.
  const alone = followerCounts(
    (
      await impactReport(w.tx, {
        kind: "theme",
        documentId: themePub.documentId,
        manifest: subjectData("theme", loneText),
        readable: everyone,
        tenantId: TENANT,
        mayRead: everyone,
      })
    ).followers,
  );
  // Everything here that draws the theme follows it through the package,
  // which holds theme 1.4.0; a proposal of the theme alone moves none of it,
  // so all four followers stay (DG-547: a package member is released with its
  // package).
  assert.deepEqual(alone, { follows: 0, stays: 4, pinned: 0, complete: true });
  const loneAnswer = await read(lone.id);
  validateManagedModel("DesignDraftImpact", loneAnswer);
  assert.deepEqual(loneAnswer, {
    documentId: lone.id,
    published: true,
    valid: true,
    ...alone,
  });
  assert.deepEqual(await read(broken.id), {
    documentId: broken.id,
    published: true,
    valid: false,
    follows: 0,
    stays: 0,
    pinned: 0,
    complete: true,
  });
  // A design nobody published yet moves nothing: the editor draws no line.
  assert.deepEqual(await read(free.id), {
    documentId: free.id,
    published: false,
    valid: true,
    follows: 0,
    stays: 0,
    pinned: 0,
    complete: true,
  });

  // Whoever may not save the draft learns nothing, and nothing is counted for them.
  let counted = 0;
  const candidates = w.tx.designRecords.followerCandidates;
  w.tx.designRecords.followerCandidates = async (query) => {
    counted++;
    return candidates(query);
  };
  writes.delete(draft.id);
  writes.delete(paperDraft.id);
  writes.delete(lone.id);
  await assert.rejects(read(draft.id), { code: "not-found" });
  await assert.rejects(read(paperDraft.id), { code: "not-found" });
  await assert.rejects(read(lone.id), { code: "not-found" });
  assert.equal(counted, 0);
});
