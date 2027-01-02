/**
 * DG-610: the Public brand check of a folder publication (docs/managed-platform-contract.md,
 * "Brand mode and Public"). The preview leaves each refused story, document and diagram out with
 * the rule as its blocker and `brandRefusal`; the approval and each batch check again over the
 * settings as they are then. Real services over a transaction double (brand-public-fixtures.mjs).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  TENANT,
  answers,
  brandWorld,
  bytes,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

const SOURCE = idOf("alice-projects"),
  PUBLIC = idOf("public-team"),
  PACKAGE = randomUUID(),
  OTHER = randomUUID();
const DOC = "---\ntitle: A\n---\n# A\n",
  OFF = "---\ntitle: A\nbrand: off\n---\n# A\n",
  OFF_COLOURED =
    "brand: off\nnodes:\n  - id: a\n    fill: '#ff0000'\n    titleFill: '#00f'\n",
  OWN = "---\ntitle: A\ndesign: ws/other\n---\n# A\n";
/** Team package: every folder follows it, and it lies outside the Design area. */
const followed = {
  systems: { [PUBLIC]: PACKAGE },
  packages: { [PACKAGE]: { folderId: idOf("team"), title: "Team look" } },
};

/** A folder of alice's Personal area holding `texts` (name to `{ kind, text, uses, outside }`). */
function previewWorld(texts, options = {}) {
  const docs = Object.entries(texts).map(([title, t]) => ({
    id: randomUUID(),
    headRevisionId: randomUUID(),
    title,
    kind: t.kind ?? "doc",
    ownerId: "alice",
    visibility: "shared",
    deletedAt: null,
    lineage: null,
    publishedAs: null,
    copied: false,
    headValid: true,
    headErrors: 0,
    folderId: SOURCE,
    ...t,
  }));
  const byTitle = Object.fromEntries(docs.map((d) => [d.title, d])),
    byId = new Map(docs.map((d) => [d.id, d])),
    byRevision = new Map(docs.map((d) => [d.headRevisionId, d]));
  const reads = [];
  const run = brandWorld({
    who: "alice",
    ...options,
    members: {
      folderPublications: {
        area: async () => ({
          parentId: idOf("alice-personal"),
          slot: null,
          personalOwnerId: "alice",
        }),
        openFor: async () => null,
        latestApproved: async () => null,
        subtree: async () => ({
          folders: [{ id: SOURCE, parentId: null, name: "Set", depth: 0 }],
          documents: docs.filter((d) => !d.outside),
        }),
        hiddenBoundary: async () => null,
        folderMap: async () => [],
        foldersPresent: async () => [],
        copiesOf: async () => [],
        openProposals: async () => new Set(),
        ownedCharts: async () => new Map(),
        holdingTables: async () => new Set(),
        removedCopies: async () => [],
        pinStatus: async (pins) =>
          pins.map(() => ({ deleted: false, visibility: "personal" })),
        sourceBytes: async (ids) => {
          reads.push(ids);
          return new Map(
            ids.map((x) => {
              const d = byRevision.get(x);
              return [
                x,
                { documentId: d.id, sourceBytes: bytes(d.text ?? DOC) },
              ];
            }),
          );
        },
      },
      dependencies: {
        listMany: async (ids) =>
          new Map(
            ids.map((x) => [
              x,
              (byRevision.get(x).uses ?? []).map((title) => ({
                documentId: byTitle[title].id,
                revisionId: byTitle[title].headRevisionId,
                reference: `ws/${byTitle[title].id}`,
                authority: { type: "direct" },
              })),
            ]),
          ),
      },
      catalogs: {
        manifests: async (ids) =>
          new Map(ids.map((x) => [x, { catalogSnapshots: [] }])),
      },
      documents: { get: async (x) => byId.get(x) },
      revisions: {
        get: async (x) => ({
          id: x,
          documentId: byRevision.get(x).id,
          diagnostics: [],
          valid: true,
          sourceBytes: bytes(byRevision.get(x).text ?? DOC),
        }),
      },
    },
  });
  const services = createFolderPublicationServices({
    ...run.config,
    loadEngine: async () => ({}),
  });
  return {
    ...run,
    byTitle,
    reads,
    preview: () =>
      services.preview({
        actor: run.actor,
        folderId: SOURCE,
        input: { destinationFolderId: PUBLIC },
        requestId: randomUUID(),
      }),
  };
}
const brandCodes = (preview) =>
  preview.blockers
    .filter((b) => b.brandRefusal)
    .map((b) => [b.title, b.code])
    .sort();
const going = (preview) => preview.items.map((i) => i.title).sort();

test("preview: an off-brand asset is left out with its rule and refusal, the rest goes", async () => {
  const w = previewWorld({
    Plain: {},
    Off: { text: OFF },
    Coloured: { kind: "diagram", text: OFF_COLOURED },
    Picture: { kind: "diagram", text: "brand: off\nnodes: []\n" },
    Board: { kind: "whiteboard", text: "brand: off\n" },
  });
  const preview = await w.preview();
  assert.deepEqual(brandCodes(preview), [
    ["Coloured", "off-brand-public"],
    ["Off", "off-brand-public"],
    ["Picture", "off-brand-public"],
  ]);
  // A whiteboard has no brand mode.
  assert.deepEqual(going(preview), ["Board", "Plain"]);
  const of = (title) =>
    preview.blockers.find((b) => b.title === title).brandRefusal;
  assert.deepEqual(of("Off"), {
    documentId: w.byTitle.Off.id,
    designSystem: null,
    setting: "offBrandPublic",
    redraw: true,
    colourValues: [],
  });
  assert.deepEqual(of("Coloured").colourValues, ["#ff0000", "#00f"]);
  assert.equal(of("Coloured").redraw, false);
});

test("preview: with offBrandPublic on, an off-brand asset goes", async () => {
  const w = previewWorld(
    { Off: { text: OFF } },
    { settings: { offBrandPublic: true } },
  );
  const preview = await w.preview();
  assert.deepEqual(brandCodes(preview), []);
  assert.deepEqual(going(preview), ["Off"]);
});

test("preview: an asset drawn with a folder's design system is left out unless the setting allows it; its own design goes", async () => {
  const texts = { Follows: { text: DOC }, Own: { text: OWN } };
  const refused = await previewWorld(texts, followed).preview();
  assert.deepEqual(brandCodes(refused), [
    ["Follows", "folder-design-system-public"],
  ]);
  assert.deepEqual(going(refused), ["Own"]);
  assert.equal(
    refused.blockers.find((b) => b.brandRefusal).brandRefusal.setting,
    "folderSystemsPublic",
  );
  const allowed = await previewWorld(texts, {
    ...followed,
    settings: { folderSystemsPublic: true },
  }).preview();
  assert.deepEqual(brandCodes(allowed), []);
  assert.deepEqual(going(allowed), ["Follows", "Own"]);
});

test("preview: assets that name a folder system's design are left out, each with the rule; the designs are read once", async () => {
  const names = (design) => ({ text: OWN.replace("ws/other", design) });
  const world = (settings) =>
    previewWorld(
      {
        Team: names("team"),
        "Team too": names("team"),
        Sibling: names("sibling"),
        Official: names("official"),
        Unknown: names("nothing"),
      },
      {
        settings,
        packages: {
          [PACKAGE]: { folderId: idOf("team"), title: "Team look" },
          [OTHER]: { folderId: idOf("sibling"), title: "Sibling look" },
        },
        designs: [
          { kind: "document-design", name: "team", packageId: PACKAGE },
          { kind: "document-design", name: "sibling", packageId: OTHER },
          { kind: "document-design", name: "official" },
        ],
      },
    );
  const w = world({}),
    refused = await w.preview();
  assert.deepEqual(brandCodes(refused), [
    ["Sibling", "folder-design-system-public"],
    ["Team too", "folder-design-system-public"],
    ["Team", "folder-design-system-public"],
  ]);
  assert.deepEqual(going(refused), ["Official", "Unknown"]);
  for (const read of ["designPublications", "packageMemberships"])
    assert.equal(
      w.calls.filter((name) => name === `designRecords.${read}`).length,
      1,
      read,
    );
  const allowed = await world({ folderSystemsPublic: true }).preview();
  assert.deepEqual(brandCodes(allowed), []);
});

test("preview: a design system is named only to a person who may read it", async () => {
  // Alice reads the team's published documents, not their drafts: the package's head is one.
  const team = idOf("shared");
  const named = async (folder) => {
    const preview = await previewWorld(
      { Follows: {} },
      {
        systems: { [PUBLIC]: team },
        packages: { [team]: { folderId: idOf(folder), title: "Team look" } },
        edit(facts) {
          facts.documents[team].folderId = idOf(folder);
        },
      },
    ).preview();
    return preview.blockers.find((b) => b.brandRefusal).brandRefusal
      .designSystem;
  };
  assert.deepEqual(await named("team"), { id: team, name: "Team look" });
  assert.equal(await named("restricted"), null);
});

test("preview: what uses a refused asset is left out too, also when the asset would only go along", async () => {
  const w = previewWorld({
    Off: { text: OFF },
    Uses: { uses: ["Off"] },
    Part: { text: OFF, outside: true, folderId: idOf("alice-personal") },
    "Uses part": { uses: ["Part"] },
    Free: {},
  });
  const preview = await w.preview();
  assert.deepEqual(brandCodes(preview), [
    ["Off", "off-brand-public"],
    ["Part", "off-brand-public"],
  ]);
  assert.deepEqual(
    preview.blockers
      .filter((b) => b.code === "uses-left-out")
      .map((b) => [b.title, b.uses])
      .sort(),
    [
      ["Uses part", "Part"],
      ["Uses", "Off"],
    ],
  );
  assert.deepEqual(going(preview), ["Free"]);
});

// ---- Approval and batches ----

/**
 * One submitted (or publishing) publication of alice's document `text`. `along`: the text of a
 * Personal part of hers the document uses, whose Public document an approval updates with it.
 */
function publicationWorld(
  text,
  { status = "submitted", settings, along, ...options } = {},
) {
  const part = along && {
    id: randomUUID(),
    headRevisionId: randomUUID(),
    publishedAs: randomUUID(),
    // A document's own colours do not count, a diagram's fills do.
    kind: "diagram",
  };
  const pubId = randomUUID(),
    sourceId = randomUUID(),
    version = "4";
  const pub = {
    id: pubId,
    tenantId: TENANT,
    status,
    version,
    requesterId: "alice",
    destinationFolderId: PUBLIC,
    publicFolderId: part ? PUBLIC : null,
    folders: part
      ? [
          {
            sourceFolderId: SOURCE,
            publicFolderId: PUBLIC,
            publicParentId: idOf("public-diagrams"),
            action: "existing",
            depth: 0,
          },
        ]
      : [],
    items: [
      {
        position: 0,
        sourceDocumentId: sourceId,
        sourceRevisionId: randomUUID(),
        sourceFolderId: SOURCE,
        publicDocumentId: randomUUID(),
        action: "create",
        kind: "doc",
        contentHash: `sha256:${"b".repeat(64)}`,
      },
    ],
    foldersDone: 0,
    publishedCount: 0,
  };
  const row = {
    id: sourceId,
    kind: "doc",
    deletedAt: null,
    ownerId: "alice",
    visibility: "shared",
    lineage: null,
    publishedAs: null,
  };
  const run = brandWorld({
    ...options,
    settings,
    members: {
      ...(part && {
        dependencies: {
          listMany: async (ids) =>
            new Map(
              ids.map((id) => [
                id,
                [
                  {
                    documentId: part.id,
                    revisionId: part.headRevisionId,
                    reference: `ws/${part.id}`,
                    authority: { type: "direct" },
                  },
                ],
              ]),
            ),
        },
        catalogs: {
          manifests: async (ids) =>
            new Map(ids.map((id) => [id, { catalogSnapshots: [] }])),
        },
        proposals: { lastReceived: async () => randomUUID() },
        revisions: {
          get: async (id) => ({ id, valid: true, actorId: "alice" }),
        },
      }),
      folderPublications: {
        area: async () => ({ personalOwnerId: "alice" }),
        hiddenBoundary: async () => null,
        get: async () => pub,
        copiesOf: async () => [],
        chartCopies: async () => [],
        foldersPresent: async () => [
          { id: PUBLIC, parentId: idOf("public-diagrams") },
        ],
        sourceBytes: async (ids) =>
          new Map(
            ids.map((x) => [
              x,
              x === part?.headRevisionId
                ? { documentId: part.id, sourceBytes: bytes(along) }
                : { documentId: sourceId, sourceBytes: bytes(text) },
            ]),
          ),
      },
      documents: {
        get: async (id) =>
          id === part?.id
            ? { ...row, ...part }
            : id === part?.publishedAs
              ? {
                  ...row,
                  kind: part.kind,
                  id,
                  folderId: PUBLIC,
                  publicationId: randomUUID(),
                }
              : row,
      },
    },
  });
  const services = createFolderPublicationServices({
    ...run.config,
    loadEngine: async () => ({}),
  });
  return {
    ...run,
    sourceId,
    part,
    approve: () =>
      services.approve({
        actor: run.actor,
        folderPublicationId: pubId,
        input: { comment: "Approved." },
        ifMatch: aggregateEtag({
          tenantId: TENANT,
          kind: "folder-publication",
          id: pubId,
          version,
        }),
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      }),
    continueBatches: () =>
      services.continue({
        actor: run.actor,
        folderPublicationId: pubId,
        input: {},
        requestId: randomUUID(),
      }),
  };
}
function assertRefused(error, sourceId) {
  assert.ok(error instanceof StoreError, error?.stack ?? String(error));
  assert.equal(error.code, "invalid-input", error.stack);
  assert.equal(error.rule, "off-brand-public");
  assert.deepEqual(error.brandRefusal, {
    documentId: sourceId,
    designSystem: null,
    setting: "offBrandPublic",
    redraw: true,
    colourValues: [],
  });
}

test("approval: an off-brand asset is refused before the approval's transaction", async () => {
  const w = publicationWorld(OFF);
  const { error } = await outcome(w.approve);
  assertRefused(error, w.sourceId);
  assert.ok(!w.calls.includes("idempotency.lockOnly"), w.calls.join(", "));
});

test("a later batch checks again: a setting switched off since refuses it before anything is written", async () => {
  const w = publicationWorld(OFF, {
    status: "publishing",
    settings: { offBrandPublic: true },
  });
  const pinReads = () =>
    w.calls.filter((x) => x === "dependencies.listMany").length;
  await outcome(w.continueBatches);
  assert.equal(pinReads(), 1, w.calls.join(", "));
  w.brand.offBrandPublic = false;
  const { error } = await outcome(w.continueBatches);
  assertRefused(error, w.sourceId);
  // Refused before the batch reads its references or publishes.
  assert.equal(pinReads(), 1, w.calls.join(", "));
});

test("approval and batch: an on-brand asset, or the setting on, goes on as before", async () => {
  for (const [text, settings] of [
    [DOC, {}],
    [OFF, { offBrandPublic: true }],
  ]) {
    const w = publicationWorld(text, { settings });
    const { error } = await outcome(w.approve);
    assert.equal(error?.brandRefusal, undefined);
    assert.ok(
      w.calls.includes("dependencies.listMany"),
      `${error?.stack}\n${w.calls.join(", ")}`,
    );
  }
});

test("a part updated along: its requester is told of the text, anyone else only the Public document and the rule", async () => {
  const world = (options) =>
    publicationWorld(DOC, {
      status: "publishing",
      along: OFF_COLOURED,
      ...options,
    });
  const refusal = {
    designSystem: null,
    setting: "offBrandPublic",
    redraw: false,
  };
  const theirs = world();
  const { error } = await outcome(theirs.continueBatches);
  assert.equal(error?.rule, "off-brand-public", error?.stack);
  assert.deepEqual(error.brandRefusal, {
    ...refusal,
    documentId: theirs.part.publishedAs,
    colourValues: [],
  });
  // What the approver is sent, through each interface's own error path.
  for (const body of answers(error)) {
    assert.equal(body.code, "invalid-request");
    assert.equal(body.rule, "off-brand-public");
    assert.match(body.error, /does not allow off-brand assets in Public/);
    const text = JSON.stringify(body);
    for (const secret of ["ff0000", "00f", theirs.part.id])
      assert.ok(!text.includes(secret), text);
  }
  // The same publication, for alice herself, who manages the Public folder too.
  const own = world({
    who: "alice",
    edit(facts) {
      const dana = facts.grants[PUBLIC].find((g) => g.role === "folder-owner");
      facts.folders[PUBLIC].ownerIds.push("alice");
      facts.grants[PUBLIC].push({
        ...dana,
        principal: {
          ...dana.principal,
          objectId: facts.subjects.alice.objectId,
        },
      });
    },
  });
  const mine = (await outcome(own.continueBatches)).error;
  assert.deepEqual(
    mine?.brandRefusal,
    {
      ...refusal,
      documentId: own.part.id,
      colourValues: ["#ff0000", "#00f"],
    },
    mine?.stack,
  );
});
