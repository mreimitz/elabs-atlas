/**
 * DG-610: moving what is published already into the Public tree asks the brand rules of Public
 * (docs/managed-platform-contract.md, "Moves into Public"), at the preview and again at the
 * commit, which decides. Real move services over a transaction double (brand-public-fixtures.mjs)
 * whose rows are the policy facts themselves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { requireMoveIntoPublic } from "../../server/managed/brand-public.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import {
  TENANT,
  Unfaked,
  answers,
  brandWorld,
  bytes,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

const TEAM = idOf("team"),
  PUBLIC = idOf("public-team"),
  PACKAGE = randomUUID(),
  PUBLIC_PACKAGE = randomUUID();
const ON = "---\ntitle: A\n---\n# A\n",
  OWN = "---\ntitle: A\ndesign: ws/other\n---\n# A\n",
  NAMES_TEAM = OWN.replace("ws/other", "teamlook"),
  NAMES_OFFICIAL = OWN.replace("ws/other", "official"),
  OFF_COLOURED =
    '---\ntitle: A\nbrand: off\n---\n<b style="color:#ff0000">A</b>\n';
const DELETED = new Date(NOW - 60000).toISOString();
const packages = {
  [PACKAGE]: { folderId: idOf("sibling"), title: "Team look" },
  [PUBLIC_PACKAGE]: { folderId: idOf("sibling"), title: "Public look" },
};

/**
 * Dana's folder tree `moved` (in the team tree) with a folder `inner` in it. `fill` adds
 * documents (`document({ text, folderId, published, ...row })`, published unless false).
 * `trashedFolder(parentId, { root })` adds a folder in the Trash (its own Trash entry, or in
 * entry `root`) and answers its id; a document's `deletedAt` puts it in the Trash.
 * `own` maps a folder to the package its own setting names; `nearest` follows the parents.
 * `copies` are the documents by name that show a fixed copy (DG-593): its kind, and whether the
 * table it was copied from is `gone` for good; `published` is its title in Public, and
 * `then` is set on its row once the move's own decision has passed.
 */
function moveWorld(fill, { own = {}, copies = {}, ...options } = {}) {
  let facts;
  const moved = randomUUID(),
    inner = randomUUID(),
    docs = {},
    statements = [];
  const settings =
    typeof own === "function" ? own({ moved, inner }) : { ...own };
  const previews = new Map();
  const w = brandWorld({
    packages,
    ...options,
    edit(f) {
      facts = f;
      f.folders[moved] = { ...f.folders[TEAM], id: moved, parentId: TEAM };
      f.folders[inner] = { ...f.folders[TEAM], id: inner, parentId: moved };
      for (const id of [moved, inner])
        Object.assign(f.folders[id], { ownerIds: ["dana"], name: "Set" });
      // An owner of record holds the folder-owner grant of the folder itself.
      for (const id of [moved, inner])
        f.grants[id] = f.grants[TEAM].filter((g) => g.role === "folder-owner");
      Object.assign(f.personalAreas, { [moved]: null, [inner]: null });
      const like = {
        document: Object.values(f.documents).find((d) => d.kind === "diagram"),
        revision: f.revisions[idOf("k1")],
        publication: Object.values(f.publications)[0],
      };
      const publish = (doc, text) => {
        const revisionId = randomUUID(),
          proposalId = randomUUID(),
          publicationId = randomUUID();
        f.revisions[revisionId] = {
          ...like.revision,
          id: revisionId,
          documentId: doc.id,
          actorId: "dana",
          dependencies: [],
          sourceBytes: bytes(text),
        };
        f.history[doc.id].push(revisionId);
        doc.headRevisionId = revisionId;
        return { revisionId, proposalId, publicationId };
      };
      f.history ??= {};
      f.publicationHistory ??= {};
      Object.assign(f.complete, {
        history: true,
        subtrees: true,
        publicationHistory: true,
        ownedCharts: true,
        trashedTables: true,
      });
      const document = (name, { text = ON, published = true, ...row } = {}) => {
        const id = randomUUID(),
          doc = {
            ...like.document,
            id,
            // Only a story's body colours count.
            kind: /style="color/.test(text) ? "story" : "doc",
            title: name,
            folderId: moved,
            ownerId: "dana",
            authorId: "dana",
            publicationId: null,
            publishedAs: null,
            parentDocumentId: null,
            lineage: null,
            ...row,
          };
        f.documents[id] = docs[name] = doc;
        f.history[id] = [];
        f.publicationHistory[id] = [];
        f.assetGrants[id] = [];
        f.ownedCharts = { ...f.ownedCharts, [id]: [] };
        f.trashedTables = { ...f.trashedTables, [id]: [] };
        const at = publish(doc, text);
        if (!published) return doc;
        doc.publicationId = at.publicationId;
        f.proposals[at.proposalId] = {
          ...Object.values(f.proposals)[0],
          id: at.proposalId,
          targetDocumentId: id,
          targetFolderId: null,
          submittedDocumentId: id,
          submittedRevisionId: at.revisionId,
          status: "approved",
          authorId: "dana",
        };
        f.publications[at.publicationId] = {
          ...like.publication,
          id: at.publicationId,
          proposalId: at.proposalId,
          documentId: id,
          revisionDocumentId: id,
          revisionId: at.revisionId,
          authorId: "dana",
        };
        f.publicationHistory[id] = [at.publicationId];
        return doc;
      };
      const trashedFolder = (parentId, { root } = {}) => {
        const id = randomUUID();
        f.folders[id] = {
          ...f.folders[inner],
          id,
          parentId,
          name: "Gone",
          deletedAt: DELETED,
          deletedBy: "dana",
          deletedRootId: root ?? id,
        };
        f.grants[id] = f.grants[inner];
        f.personalAreas[id] = null;
        return id;
      };
      fill({ facts: f, document, moved, inner, trashedFolder, settings });
      const below = [moved, inner];
      f.subtrees = {
        [moved]: {
          complete: true,
          folderIds: below,
          // As the loader names them (DG-673): a private one in the Trash not at all.
          documentIds: Object.values(docs)
            .filter((d) => below.includes(d.folderId) && d.deletedAt == null)
            .map((d) => d.id),
          trashedIds: Object.values(docs)
            .filter(
              (d) =>
                below.includes(d.folderId) &&
                d.deletedAt != null &&
                d.visibility === "shared",
            )
            .map((d) => d.id),
          // What lies in a folder in the Trash is read by the brand rules themselves.
          trashedFolderIds: [],
          trashedFolderDocumentIds: [],
        },
      };
      options.edit?.(f);
    },
    members: {
      sessions: {
        getValid: async ({ id }) => ({
          id,
          subjectId: w.actor.id,
          absoluteExpiresAt: new Date(NOW + 60000).toISOString(),
          idleExpiresAt: new Date(NOW + 60000).toISOString(),
        }),
      },
      // Read for the administrator's evidence alone.
      subjects: {
        get: async (id) => ({
          id,
          tenantId: TENANT,
          objectId: idOf("entra-erin"),
          suspendedAt: null,
          atlasAdministrator: true,
        }),
      },
      folders: {
        get: async (id) => ({ ...facts.folders[id] }),
        move: async ({ id, parentId }) => ({
          ...facts.folders[id],
          parentId,
        }),
      },
      documents: {
        get: async (id) => ({ ...facts.documents[id] }),
        lockMany: async (ids) => ids.map((id) => ({ ...facts.documents[id] })),
        move: async ({ id, folderId }) => ({
          ...facts.documents[id],
          folderId,
        }),
        ownedIds: async () => [],
        ownedChartIds: async () => [],
      },
      // No profile files here (projects, products).
      projects: undefined,
      products: undefined,
      movePreviews: {
        deleteExpired: async () => {},
        admit: async () => true,
        insert: async (row) => previews.set(row.id, row),
        get: async ({ id }) => previews.get(id) ?? null,
        consume: async ({ id }) => previews.delete(id),
      },
      folderPublications: {
        sourceBytes: async (ids) => {
          statements.push(["texts", ids.length]);
          return new Map(
            ids
              .filter(() => !options.missing)
              .map((id) => [
                id,
                {
                  documentId: facts.revisions[id].documentId,
                  sourceBytes: facts.revisions[id].sourceBytes,
                },
              ]),
          );
        },
      },
      folderDesignSystems: {
        nearest: async (ids) => {
          statements.push(["nearest", ids.length]);
          const out = new Map();
          for (const id of ids)
            for (let at = id; at; at = facts.folders[at]?.parentId)
              if (settings[at]) {
                out.set(id, { folderId: at, packageId: settings[at] });
                break;
              }
          return out;
        },
        ownPackages: async (ids) =>
          new Map(
            ids.filter((id) => settings[id]).map((id) => [id, settings[id]]),
          ),
      },
      query: async (sql, [ids, folderIds, kinds]) => {
        if (sql.startsWith("WITH RECURSIVE trashed")) {
          statements.push(["trashed", ids.length]);
          const [, most, count] = [ids, folderIds, kinds],
            rows = [];
          const below = (parents, depth) => {
            if (depth > most + 1) return;
            const found = Object.values(facts.folders).filter(
              (x) => parents.includes(x.parentId) && x.deletedAt != null,
            );
            for (const x of found)
              rows.push({ id: x.id, deleted_root_id: x.deletedRootId, depth });
            if (found.length)
              below(
                found.map((x) => x.id),
                depth + 1,
              );
          };
          below(ids, 1);
          return { rows: rows.slice(0, count) };
        }
        if (sql.startsWith("SELECT folder_id,title FROM documents")) {
          const p = packages[ids];
          return { rows: p ? [{ folder_id: p.folderId, title: p.title }] : [] };
        }
        if (sql.startsWith("SELECT d.id,p.revision_id")) {
          statements.push(["publications", ids.length]);
          const living = ids
              .map((id) => facts.documents[id])
              .filter((d) => d.deletedAt == null),
            gone = Object.values(facts.documents).filter(
              (d) =>
                d.deletedAt != null &&
                folderIds?.includes(d.folderId) &&
                kinds.includes(d.kind),
            );
          return {
            rows: [...living, ...gone]
              .filter((d) => d.publicationId !== null)
              .map((d) => ({
                id: d.id,
                revision_id: facts.publications[d.publicationId].revisionId,
                kind: d.kind,
                folder_id: d.folderId,
                trashed: d.deletedAt != null,
              })),
          };
        }
        // DG-593: what moves and shows a fixed copy, in the Trash or not.
        if (sql.startsWith("WITH RECURSIVE places AS")) {
          const [kind, id] = [ids, folderIds],
            places = new Set(kind === "folder" ? [id] : []);
          for (let size = -1; size !== places.size;) {
            size = places.size;
            for (const x of Object.values(facts.folders))
              if (places.has(x.parentId)) places.add(x.id);
          }
          for (const [name, { then }] of Object.entries(copies))
            Object.assign(docs[name], then);
          const going = Object.keys(copies)
            .map((name) => docs[name])
            .filter((d) => places.has(d.folderId) || d.id === id);
          statements.push(["copies", going.length]);
          return { rows: going.map((d) => ({ id: d.id })) };
        }
        if (sql.startsWith("SELECT DISTINCT ON (s.shown_in)")) {
          const [proposalId, charts] = [folderIds, kinds];
          assert.deepEqual([proposalId, charts], [null, true]);
          return {
            rows: Object.entries(copies)
              .filter(([name, { gone }]) => gone && ids.includes(docs[name].id))
              .map(([name, { kind, published = name }]) => ({
                id: docs[name].id,
                title: name,
                published_title: published,
                submitted_title: null,
                kind,
                in_trash: docs[name].deletedAt != null,
              })),
          };
        }
        // The lockout's walk (move-lockout.mjs): nothing uses what moves.
        if (sql.includes("reference_edges")) return { rows: [] };
        throw new Unfaked(sql);
      },
    },
  });
  const moves = createMoveServices(w.config);
  const etag = (kind, id) =>
    aggregateEtag({
      tenantId: TENANT,
      kind,
      id,
      version: (kind === "folder" ? facts.folders : facts.documents)[id]
        .version,
    });
  const target = (r) => ({
    actor: w.actor,
    kind: r.kind,
    resourceId: r.id,
    requestId: randomUUID(),
  });
  return {
    ...w,
    docs,
    facts,
    moved,
    inner,
    settings,
    statements,
    folder: { kind: "folder", id: moved },
    /** The check alone, past the move's own rights decision. */
    asked: (resource) =>
      outcome(async () => {
        const c = createServiceContext(w.config),
          state = await c.authenticate(w.tx, w.actor),
          at = { destinationFolderId: PUBLIC };
        const loaded = await c.load(
          w.tx,
          w.actor,
          state,
          "resource.move",
          resource,
          { movePhase: "commit", ...at },
        );
        await requireMoveIntoPublic(w.tx, c, w.actor, state, {
          facts: loaded,
          resource,
          ...at,
        });
      }),
    document: (name) => ({ kind: "document", id: docs[name].id }),
    preview: (r, destinationFolderId = PUBLIC) =>
      outcome(() => moves.preview({ ...target(r), destinationFolderId })),
    commit: (r, preview, destinationFolderId = PUBLIC) =>
      outcome(() =>
        moves.commit({
          ...target(r),
          ifMatch: etag(r.kind, r.id),
          input: {
            previewId: preview?.id ?? randomUUID(),
            destinationFolderId,
            expectedDestinationEtag: etag("folder", destinationFolderId),
            acknowledgeExposure: true,
            acknowledgeLockout: true,
          },
        }),
      ),
  };
}
const WRITES = [
  "movePreviews.insert",
  "movePreviews.consume",
  "folders.move",
  "documents.move",
  "audit.append",
];
/** What went wrong, for a failed assertion: a policy failure keeps its place in `cause`. */
const told = (error) =>
  `${error?.stack ?? "went"} ${error?.cause?.stack ?? JSON.stringify(error?.cause ?? null)}`;
const wrote = (w) => WRITES.filter((name) => w.calls.includes(name));
function assertRefused(w, { error }, rule, brandRefusal) {
  assert.ok(
    error instanceof StoreError,
    `${told(error)}\n${w.calls.join(", ")}`,
  );
  assert.equal(error.code, "invalid-input", told(error));
  assert.equal(error.rule, rule);
  assert.deepEqual(error.brandRefusal, brandRefusal);
}
/** The move is allowed: its preview is kept and its commit reaches the move itself. */
async function assertMoves(w, r, destination = PUBLIC) {
  const { value, error } = await w.preview(r, destination);
  assert.ok(value, `${told(error)}\n${w.calls.join(", ")}`);
  const done = await w.commit(r, value, destination);
  assert.equal(done.error?.rule, undefined);
  assert.ok(
    w.calls.includes(`${r.kind}s.move`),
    `${told(done.error)}\n${w.calls.join(", ")}`,
  );
}
const offBrand = (doc) => ({
  documentId: doc.id,
  designSystem: null,
  setting: "offBrandPublic",
  redraw: false,
  colourValues: ["#ff0000"],
});
const drawnWith = (doc, id, name) => ({
  documentId: doc.id,
  designSystem: null,
  setting: "folderSystemsPublic",
  redraw: true,
  colourValues: [],
  ...(id ? { designSystem: { id, name } } : {}),
});

test("a published off-brand document is refused at the preview and at the commit, and nothing is written", async () => {
  const w = moveWorld(({ document }) =>
    document("Off", { text: OFF_COLOURED }),
  );
  const r = w.document("Off");
  assertRefused(
    w,
    await w.preview(r),
    "off-brand-public",
    offBrand(w.docs.Off),
  );
  // Whatever preview the commit names: the rule answers before it is looked at.
  assertRefused(w, await w.commit(r), "off-brand-public", offBrand(w.docs.Off));
  assert.deepEqual(wrote(w), []);
});

test("a folder holding one refused asset, in a folder below it, does not move; its texts are read together", async () => {
  const w = moveWorld(({ document, inner }) => {
    document("On");
    document("Draft", { text: OFF_COLOURED, published: false });
    document("Board", { text: OFF_COLOURED, kind: "whiteboard" });
    document("Off", { text: OFF_COLOURED, folderId: inner });
  });
  for (const run of [w.preview, w.commit])
    assertRefused(
      w,
      await run(w.folder),
      "off-brand-public",
      offBrand(w.docs.Off),
    );
  assert.deepEqual(wrote(w), []);
  // One statement for the publications and one for the texts, each time. A whiteboard has no
  // brand mode and is not asked for.
  assert.deepEqual(
    w.statements.filter(([name]) => name === "publications"),
    [
      ["publications", 3],
      ["publications", 3],
    ],
  );
  assert.deepEqual(
    w.statements.filter(([name]) => name === "texts"),
    [
      ["texts", 2],
      ["texts", 2],
    ],
  );
});

test("on-brand content, a draft that was never published, and an allowed setting move as before", async () => {
  for (const [text, row, options] of [
    [ON, {}, {}],
    [OFF_COLOURED, { published: false }, {}],
    [OFF_COLOURED, {}, { settings: { offBrandPublic: true } }],
  ]) {
    const w = moveWorld(
      ({ document }) => document("A", { text, ...row }),
      options,
    );
    await assertMoves(w, w.folder);
    const alone = moveWorld(
      ({ document }) => document("A", { text, ...row }),
      options,
    );
    await assertMoves(alone, alone.document("A"));
  }
});

test("a large move gets the same answer with both settings allowed as with them off", async () => {
  // Allowed, the texts are read all the same: a malformed line never goes to Public.
  for (const settings of [
    {},
    { offBrandPublic: true, folderSystemsPublic: true },
  ]) {
    const w = moveWorld(
      ({ document, trashedFolder, moved, facts }) => {
        facts.limits.maxClosureNodes = 1000;
        for (let n = 0; n < 120; n++) document(`A${n}`);
        for (let n = 0; n < 30; n++) {
          const folderId = trashedFolder(moved);
          document(`T${n}`, {
            folderId,
            deletedAt: DELETED,
            deletedBy: "dana",
            deletedRootId: folderId,
          });
        }
      },
      { settings },
    );
    await assertMoves(w, w.folder);
  }
});

test("a setting switched off after the preview refuses the commit", async () => {
  const w = moveWorld(
    ({ document }) => document("Off", { text: OFF_COLOURED }),
    {
      settings: { offBrandPublic: true },
    },
  );
  const { value } = await w.preview(w.folder);
  assert.ok(value);
  w.brand.offBrandPublic = false;
  assertRefused(
    w,
    await w.commit(w.folder, value),
    "off-brand-public",
    offBrand(w.docs.Off),
  );
  assert.ok(!w.calls.includes("folders.move"));
});

test("a publication written after the preview refuses the commit", async () => {
  const w = moveWorld(({ document }) => document("A"));
  const r = w.document("A"),
    { value } = await w.preview(r);
  assert.ok(value);
  const publication = w.facts.publications[w.docs.A.publicationId];
  w.facts.revisions[publication.revisionId].sourceBytes = bytes(OFF_COLOURED);
  w.docs.A.kind = "story";
  assertRefused(
    w,
    await w.commit(r, value),
    "off-brand-public",
    offBrand(w.docs.A),
  );
  assert.ok(!w.calls.includes("documents.move"));
});

test("a move within Public, out of it, or elsewhere asks nothing", async () => {
  const off = ({ document }) => document("Off", { text: OFF_COLOURED });
  const other = randomUUID();
  const within = moveWorld(off, {
    edit: (f) => {
      f.folders[other] = { ...f.folders[PUBLIC], id: other };
      f.grants[other] = f.grants[PUBLIC];
      f.personalAreas[other] = null;
      Object.values(f.documents).at(-1).folderId = PUBLIC;
    },
  });
  await assertMoves(within, within.document("Off"), other);
  const out = moveWorld(off, {
    edit: (f) => {
      Object.values(f.documents).at(-1).folderId = PUBLIC;
    },
  });
  await assertMoves(out, out.document("Off"), idOf("sibling"));
  const elsewhere = moveWorld(off);
  await assertMoves(elsewhere, elsewhere.folder, idOf("sibling"));
  for (const w of [within, out, elsewhere]) {
    assert.deepEqual(w.statements, []);
    assert.ok(!w.calls.includes("brandSettings.get"));
  }
});

test("a person without the right to move gets today's answer, never the rule; an administrator is not exempt", async () => {
  const off = ({ document }) => document("Off", { text: OFF_COLOURED });
  for (const who of ["bob", "alice"]) {
    const w = moveWorld(off, { who });
    for (const run of [w.preview, w.commit]) {
      const { error } = await run(w.folder);
      assert.equal(error?.code, "not-found", error?.stack);
      assert.equal(error.rule, undefined);
    }
    assert.deepEqual(w.statements, []);
  }
  // An administrator owns every Public folder; here she owns the moved one as well.
  const erin = idOf("erin");
  const w = moveWorld(off, {
    who: erin,
    edit(f) {
      for (const id of [TEAM, PUBLIC]) {
        f.folders[id].ownerIds = [erin];
        f.grants[id] = [
          {
            principal: {
              tenantId: TENANT,
              type: "user",
              objectId: idOf("entra-erin"),
            },
            role: "folder-owner",
          },
        ];
      }
    },
  });
  assertRefused(
    w,
    await w.preview(w.folder),
    "off-brand-public",
    offBrand(w.docs.Off),
  );
});

test("the design system followed after the move decides: the nearest inside what moves, else the destination's", async () => {
  // Followed today, from above the moved folder: left behind by the move.
  const left = moveWorld(({ document }) => document("A"), {
    own: { [TEAM]: PACKAGE },
  });
  await assertMoves(left, left.folder);
  // The destination's own, set while it was allowed.
  const arrives = moveWorld(
    ({ document }) => {
      document("Own", { text: OWN });
      document("A");
    },
    { own: { [TEAM]: PACKAGE, [PUBLIC]: PUBLIC_PACKAGE } },
  );
  assertRefused(
    arrives,
    await arrives.preview(arrives.folder),
    "folder-design-system-public",
    drawnWith(arrives.docs.A),
  );
  const alone = moveWorld(({ document }) => document("A"), {
    own: { [PUBLIC]: PUBLIC_PACKAGE },
  });
  assertRefused(
    alone,
    await alone.preview(alone.document("A")),
    "folder-design-system-public",
    drawnWith(alone.docs.A),
  );
  // One inside the moved folder wins over the destination's official one.
  const inside = moveWorld(
    ({ document, inner }) => document("A", { folderId: inner }),
    { own: ({ moved }) => ({ [moved]: PACKAGE }) },
  );
  assertRefused(
    inside,
    await inside.preview(inside.folder),
    "folder-design-system-public",
    drawnWith(inside.docs.A),
  );
});

test("a published text that names a folder system's design is refused with the move, by itself and in a folder; the designs are read once", async () => {
  const world = (fill, settings) =>
    moveWorld(fill, {
      settings,
      designs: [
        { kind: "document-design", name: "teamlook", packageId: PACKAGE },
        { kind: "document-design", name: "official" },
      ],
    });
  const one = ({ document }) => document("Own", { text: NAMES_TEAM });
  for (const [fill, resource] of [
    [one, (w) => w.document("Own")],
    [
      ({ document, inner, facts }) => {
        facts.limits.maxClosureNodes = 1000;
        // More than one batch of texts (brand-public.mjs `MOVE_TEXTS`).
        for (let n = 0; n < 60; n++)
          document(`A${n}`, { text: NAMES_OFFICIAL });
        document("Own", { text: NAMES_TEAM, folderId: inner });
      },
      (w) => w.folder,
    ],
  ]) {
    const w = world(fill);
    for (const run of [w.preview, w.commit]) {
      const before = w.calls.length;
      assertRefused(
        w,
        await run(resource(w)),
        "folder-design-system-public",
        drawnWith(w.docs.Own),
      );
      for (const read of ["designPublications", "packageMemberships"])
        assert.equal(
          w.calls
            .slice(before)
            .filter((name) => name === `designRecords.${read}`).length,
          1,
          read,
        );
    }
    assert.deepEqual(wrote(w), []);
  }
  const allowed = world(one, { folderSystemsPublic: true });
  await assertMoves(allowed, allowed.folder);
  const switched = world(one, { folderSystemsPublic: true }),
    { value } = await switched.preview(switched.folder);
  assert.ok(value);
  switched.brand.folderSystemsPublic = false;
  assertRefused(
    switched,
    await switched.commit(switched.folder, value),
    "folder-design-system-public",
    drawnWith(switched.docs.Own),
  );
});

test("a folder below the moved one that names a design system is refused, published content or not; the setting allows it", async () => {
  const own = ({ inner }) => ({ [inner]: PACKAGE });
  const w = moveWorld(({ document }) => document("A", { published: false }), {
    own,
  });
  for (const run of [w.preview, w.commit])
    assertRefused(
      w,
      await run(w.folder),
      "folder-design-system-public",
      undefined,
    );
  assert.deepEqual(wrote(w), []);
  const allowed = moveWorld(({ document }) => document("A"), {
    own,
    settings: { folderSystemsPublic: true },
  });
  await assertMoves(allowed, allowed.folder);
});

test("a refusal names an asset the mover may read; for one they may not it says only that something prevents the move", async () => {
  // Carol's private text, in a folder Dana owns. Today the move's own rights decision keeps
  // this from happening (what is published is shared, and the mover manages every folder that
  // moves), so the check is asked alone: it must not depend on that.
  const secret = {
    text: OFF_COLOURED,
    title: "Secret",
    ownerId: "carol",
    authorId: "carol",
    visibility: "private",
  };
  const hidden = moveWorld(({ document }) => {
    document("Secret", secret);
    document("On");
  });
  {
    const done = await hidden.asked(hidden.folder);
    assertRefused(hidden, done, "public-move-refused", undefined);
    // Over HTTP and MCP: the rule and a sentence, nothing of the document.
    for (const body of answers(done.error)) {
      assert.equal(body.code, "invalid-request");
      assert.equal(body.rule, "public-move-refused");
      assert.match(body.error, /it was not moved/);
      const text = JSON.stringify(body);
      for (const secret of [
        hidden.docs.Secret.id,
        "Secret",
        "ff0000",
        "off-brand",
        "design-system",
      ])
        assert.ok(!text.includes(secret), text);
    }
  }
  assert.deepEqual(wrote(hidden), []);
  // Both: the readable one is named, whichever comes first.
  for (const order of [
    ["Secret", "Off"],
    ["Off", "Secret"],
  ]) {
    const both = moveWorld(({ document }) => {
      for (const name of order)
        document(name, name === "Secret" ? secret : { text: OFF_COLOURED });
    });
    assertRefused(
      both,
      await both.asked(both.folder),
      "off-brand-public",
      offBrand(both.docs.Off),
    );
  }
});

const GONE = { kind: "copy", gone: true };
/** The move was refused for the copy `message` speaks of, and nothing was written. */
function assertGone(w, { error }, message) {
  assert.equal(error?.code, "invalid-content", told(error));
  assert.deepEqual(error.storyProblems, [
    { code: "source-removed", message, sceneId: null, line: null },
  ]);
  assert.deepEqual(wrote(w), []);
}
const NO_PUBLIC =
  "the table it was copied from has been deleted for good. It can't go to Public again, because single rows could no longer be removed from it there.";

// Reverts: without `requireOriginals` in the preview, or in the commit, that one goes through.
test("a fixed copy whose table was deleted for good does not move into Public, alone or in a folder, in the Trash or not (DG-593)", async () => {
  const living = `Suppliers is a fixed copy, and ${NO_PUBLIC} Take Suppliers out of what you move, or replace it with a new table, then move it again.`;
  const fill = ({ document, inner }) => {
    document("On");
    document("Suppliers", { folderId: inner });
  };
  const copies = { On: { kind: "source" }, Suppliers: GONE };
  for (const pick of [(w) => w.document("Suppliers"), (w) => w.folder]) {
    const w = moveWorld(fill, { copies });
    for (const run of [w.preview, w.commit])
      assertGone(w, await run(pick(w)), living);
  }
  // In the Trash there it moves along as well.
  const trashed = moveWorld(
    ({ document }) => document("Suppliers", { deletedAt: DELETED }),
    { copies: { Suppliers: GONE } },
  );
  for (const run of [trashed.preview, trashed.commit])
    assertGone(
      trashed,
      await run(trashed.folder),
      `Suppliers is a fixed copy, and ${NO_PUBLIC} Suppliers is in the Trash of what you move. Restore it and take it out, then move the rest again.`,
    );
  // So does one in a folder in the Trash. It is refused, but not named.
  const below = moveWorld(
    ({ document, moved, trashedFolder }) =>
      document("Suppliers", {
        folderId: trashedFolder(moved),
        deletedAt: DELETED,
      }),
    { copies: { Suppliers: GONE } },
  );
  for (const run of [below.preview, below.commit])
    assertRefused(
      below,
      await run(below.folder),
      "public-move-refused",
      undefined,
    );
  // While the tables are there, all of it moves; so does the gone one to a place outside Public.
  const fine = moveWorld(fill, {
    copies: { On: { kind: "source" }, Suppliers: { kind: "copy" } },
  });
  await assertMoves(fine, fine.folder);
  const elsewhere = moveWorld(fill, { copies });
  await assertMoves(elsewhere, elsewhere.folder, idOf("sibling"));
  assert.deepEqual(elsewhere.statements, []);
});

// Reverts: without `seenByMover` the title of somebody's private copy is told.
test("a fixed copy the mover does not see is not named; one they see is, whichever comes first (DG-593)", async () => {
  const secret = {
    ownerId: "carol",
    authorId: "carol",
    visibility: "private",
    deletedAt: DELETED,
  };
  const fill =
    (...names) =>
    ({ document }) => {
      for (const name of names) document(name, name === "Secret" ? secret : {});
    };
  const w = moveWorld(fill("Secret"), { copies: { Secret: GONE } });
  for (const run of [w.preview, w.commit]) {
    const done = await run(w.folder);
    assertRefused(w, done, "public-move-refused", undefined);
    for (const body of answers(done.error)) {
      assert.equal(body.rule, "public-move-refused");
      const text = JSON.stringify(body);
      assert.doesNotMatch(text, /Secret|copy|trash|deleted/i);
      assert.ok(!text.includes(w.docs.Secret.id), text);
    }
  }
  assert.deepEqual(wrote(w), []);
  const both = moveWorld(fill("Secret", "Suppliers"), {
    copies: { Secret: GONE, Suppliers: GONE },
  });
  for (const run of [both.preview, both.commit]) {
    const { error } = await run(both.folder);
    assert.match(
      error?.storyProblems?.[0]?.message ?? told(error),
      /^Suppliers is a fixed copy/,
    );
  }
});

// Reverts: with `one.titles.now` for `one.titles[seen]` in `requireOriginals` the new title is told.
test("who may only read the publication of a fixed copy reads its title there, not a later one (DG-593)", async () => {
  // Today the move's own decision lets nobody get here who may not read what moves. The check must
  // not depend on that, so after that decision the table has a draft that cannot be read.
  const fill = ({ document }) => document("Renamed since");
  const copy = { ...GONE, published: "Suppliers" };
  const then = { headRevisionId: randomUUID() };
  const theirs = moveWorld(fill, {
    copies: { "Renamed since": { ...copy, then } },
  });
  const { headRevisionId } = theirs.docs["Renamed since"];
  for (const run of [theirs.preview, theirs.commit]) {
    Object.assign(theirs.docs["Renamed since"], { headRevisionId });
    const { error } = await run(theirs.folder);
    const said = error?.storyProblems?.[0]?.message ?? told(error);
    assert.match(said, /^Suppliers is a fixed copy, .* Take Suppliers out/);
    assert.doesNotMatch(said, /Renamed/);
  }
  // Who may read the table itself is told the title it has now.
  const own = moveWorld(fill, { copies: { "Renamed since": copy } });
  const { error } = await own.preview(own.folder);
  assert.match(
    error?.storyProblems?.[0]?.message ?? told(error),
    /^Renamed since is a fixed copy/,
  );
});

test("a publication whose text is missing is never moved into Public unchecked", async () => {
  const w = moveWorld(({ document }) => document("A"), { missing: true });
  const { error } = await w.preview(w.folder);
  assert.equal(error?.code, "unavailable", error?.stack);
  assert.deepEqual(wrote(w), []);
});

/** The refusal of `doc` in the Trash: which one and which setting, nothing of its text. */
const inTrash = (doc, setting = "offBrandPublic") => ({
  documentId: doc.id,
  designSystem: null,
  setting,
  redraw: false,
  colourValues: [],
});
const trashedOff = { text: OFF_COLOURED, deletedAt: DELETED };

test("a published off-brand document in a folder in the Trash refuses the move, at any depth", async () => {
  for (const deep of [false, true]) {
    const w = moveWorld(({ document, inner, trashedFolder }) => {
      document("On");
      const gone = trashedFolder(inner),
        at = deep ? trashedFolder(gone, { root: gone }) : gone;
      document("Off", { ...trashedOff, folderId: at });
    });
    for (const run of [w.preview, w.commit])
      assertRefused(
        w,
        await run(w.folder),
        "public-move-trashed",
        inTrash(w.docs.Off),
      );
    assert.deepEqual(wrote(w), []);
    // One statement for the folders in the Trash and one for every publication, each time.
    for (const name of ["trashed", "publications"])
      assert.equal(w.statements.filter(([n]) => n === name).length, 2, name);
  }
});

test("over HTTP and MCP the refusal says the reason is in the Trash", async () => {
  const w = moveWorld(({ document, moved, trashedFolder }) => {
    document("Off", { ...trashedOff, folderId: trashedFolder(moved) });
  });
  const [http, mcp] = answers((await w.preview(w.folder)).error);
  for (const body of [http, mcp]) {
    assert.equal(body.code, "invalid-request");
    assert.equal(body.rule, "public-move-trashed");
    assert.equal(
      body.error,
      "Something in the Trash of what you move may not go to Public, so it was not moved.",
    );
    assert.deepEqual(body.brandRefusal, inTrash(w.docs.Off));
  }
  assert.match(mcp.hint, /Restore that item/);
  // The advice works: restored and moved out of the folder, it no longer holds the move back.
  const doc = w.facts.documents[w.docs.Off.id];
  Object.assign(w.facts.folders[doc.folderId], {
    deletedAt: null,
    deletedBy: null,
    deletedRootId: null,
    parentId: TEAM,
  });
  doc.deletedAt = null;
  await assertMoves(w, w.folder);
});

test("what is on brand, unpublished or without a brand mode in the Trash does not stop a move; the setting allows the rest", async () => {
  for (const [row, options] of [
    [{ ...trashedOff, text: ON }, {}],
    [{ ...trashedOff, published: false }, {}],
    [{ ...trashedOff, kind: "whiteboard" }, {}],
    [trashedOff, { settings: { offBrandPublic: true } }],
  ]) {
    const w = moveWorld(({ document, moved, trashedFolder }) => {
      document("A", { ...row, folderId: trashedFolder(moved) });
    }, options);
    await assertMoves(w, w.folder);
  }
});

test("a trashed document follows the nearest design system as if it were restored where it lies", async () => {
  const follows = (own) =>
    moveWorld(
      ({ document, moved, trashedFolder, settings }) => {
        const gone = trashedFolder(moved);
        document("A", { deletedAt: DELETED, folderId: gone });
        if (own === undefined) settings[gone] = PACKAGE;
      },
      { own },
    );
  for (const w of [follows(), follows({ [PUBLIC]: PUBLIC_PACKAGE })])
    assertRefused(
      w,
      await w.preview(w.folder),
      "public-move-trashed",
      inTrash(w.docs.A, "folderSystemsPublic"),
    );
  // The one above the moved folder is left behind.
  const left = follows({ [TEAM]: PACKAGE });
  await assertMoves(left, left.folder);
});

test("a folder in the Trash that names a design system refuses the move without a document; the setting allows it", async () => {
  const world = (options) =>
    moveWorld(({ inner, trashedFolder, settings }) => {
      settings[trashedFolder(inner)] = PACKAGE;
    }, options);
  const w = world();
  for (const run of [w.preview, w.commit])
    assertRefused(w, await run(w.folder), "public-move-trashed", undefined);
  assert.deepEqual(wrote(w), []);
  const allowed = world({ settings: { folderSystemsPublic: true } });
  await assertMoves(allowed, allowed.folder);
});

/** Makes folder `id` Carol's own, closed to everyone else. */
function carols(f, id) {
  const grant = f.grants[id].find((g) => g.role === "folder-owner");
  Object.assign(f.folders[id], {
    ownerIds: ["carol"],
    accessMode: "restricted",
    name: "Hidden",
  });
  f.grants[id] = [
    {
      ...grant,
      principal: { ...grant.principal, objectId: f.subjects.carol.objectId },
    },
  ];
}

test("something in the Trash the mover does not see there says only that something prevents the move", async () => {
  const theirs = { ownerId: "carol", authorId: "carol" };
  for (const what of ["document", "folder", "private"]) {
    const w = moveWorld(
      ({ facts, document, moved, trashedFolder, settings }) => {
        document("On");
        const gone = trashedFolder(moved);
        if (what !== "private") carols(facts, gone);
        if (what === "folder") settings[gone] = PACKAGE;
        else
          document("Secret", {
            ...trashedOff,
            ...theirs,
            folderId: gone,
            ...(what === "private" ? { visibility: "private" } : {}),
          });
      },
    );
    for (const run of [w.preview, w.commit]) {
      const done = await run(w.folder);
      assertRefused(w, done, "public-move-refused", undefined);
      for (const body of answers(done.error)) {
        assert.equal(body.rule, "public-move-refused");
        const text = JSON.stringify(body);
        assert.doesNotMatch(
          text,
          /trash|delet|restor|secret|hidden|ff0000|off-brand|design-system/i,
        );
        for (const id of [w.docs.Secret?.id, ...Object.keys(w.settings)])
          if (id) assert.ok(!text.includes(id), text);
      }
    }
    assert.deepEqual(wrote(w), []);
  }
});

test("the order: a living document, a living folder's setting, the Trash the mover sees, then the neutral rule", async () => {
  const world = ({ living, setting, seen }) =>
    moveWorld(({ facts, document, moved, inner, trashedFolder, settings }) => {
      if (living) document("Off", { text: OFF_COLOURED });
      if (setting) settings[inner] = PACKAGE;
      const hidden = trashedFolder(moved);
      carols(facts, hidden);
      document("Secret", {
        ...trashedOff,
        ownerId: "carol",
        authorId: "carol",
        folderId: hidden,
      });
      if (seen)
        document("Gone", { ...trashedOff, folderId: trashedFolder(moved) });
    });
  for (const [what, rule, named] of [
    [
      { living: true, setting: true, seen: true },
      "off-brand-public",
      (w) => offBrand(w.docs.Off),
    ],
    [
      { setting: true, seen: true },
      "folder-design-system-public",
      () => undefined,
    ],
    [{ seen: true }, "public-move-trashed", (w) => inTrash(w.docs.Gone)],
    [{}, "public-move-refused", () => undefined],
  ]) {
    const w = world(what);
    assertRefused(w, await w.preview(w.folder), rule, named(w));
  }
});

test("a document in the Trash by itself, in a living folder, is checked too", async () => {
  // The check alone, and then the whole move (DG-673), which passes its own decision first.
  const w = moveWorld(({ document }) => document("Off", trashedOff));
  assertRefused(
    w,
    await w.asked(w.folder),
    "public-move-trashed",
    inTrash(w.docs.Off),
  );
  const theirs = moveWorld(({ document }) =>
    document("Secret", {
      ...trashedOff,
      visibility: "private",
      ownerId: "carol",
      authorId: "carol",
    }),
  );
  assertRefused(
    theirs,
    await theirs.asked(theirs.folder),
    "public-move-refused",
    undefined,
  );
  for (const answer of [await w.preview(w.folder), await w.commit(w.folder)])
    assertRefused(w, answer, "public-move-trashed", inTrash(w.docs.Off));
});

test("more folders in the Trash than a living tree may have is a read budget, never an unchecked move", async () => {
  const w = moveWorld(({ moved, trashedFolder }) => {
    for (let n = 0; n <= 1000; n++) trashedFolder(moved);
  });
  const { error } = await w.preview(w.folder);
  assert.equal(error?.code, "read-budget-exceeded", told(error));
  assert.deepEqual(wrote(w), []);
});

test("folders in the Trash nested deeper than a living tree may be do not stop the move, and are checked", async () => {
  /** `depth` folders in the Trash, each in the one before; `fill` gets the lowest. */
  const nested = (depth, fill = () => {}) =>
    moveWorld((world) => {
      let at = world.moved;
      for (let n = 0; n < depth; n++) at = world.trashedFolder(at);
      assert.ok(world.facts.limits.maxFolderDepth < depth);
      fill(world, at);
    });
  for (const depth of [30, 256]) {
    const w = nested(depth);
    await assertMoves(w, w.folder);
  }
  // What lies that deep is checked as ever; that the mover sees it cannot be decided there, so
  // the refusal names nothing.
  const off = nested(30, ({ document }, folderId) =>
    document("Off", { ...trashedOff, folderId }),
  );
  for (const run of [off.preview, off.commit])
    assertRefused(off, await run(off.folder), "public-move-refused", undefined);
  assert.deepEqual(wrote(off), []);
  // No statement walks without an end.
  const endless = nested(257);
  const { error } = await endless.preview(endless.folder);
  assert.equal(error?.code, "read-budget-exceeded", told(error));
  assert.deepEqual(wrote(endless), []);
});

test("a folder in the Trash by itself, inside a folder trashed later, is asked under its own Trash entry", async () => {
  for (const hidden of [false, true]) {
    const w = moveWorld(({ facts, document, inner, trashedFolder }) => {
      const later = trashedFolder(inner),
        own = trashedFolder(later);
      if (hidden) carols(facts, own);
      document("Off", {
        ...trashedOff,
        folderId: own,
        ...(hidden ? { ownerId: "carol", authorId: "carol" } : {}),
      });
    });
    for (const run of [w.preview, w.commit])
      assertRefused(
        w,
        await run(w.folder),
        hidden ? "public-move-refused" : "public-move-trashed",
        hidden ? undefined : inTrash(w.docs.Off),
      );
    assert.deepEqual(wrote(w), []);
  }
});

test("a document trashed by itself, in a folder trashed later, refuses the move", async () => {
  // Trashed an hour before its folder: no part of that folder's Trash entry.
  const w = moveWorld(({ document, inner, trashedFolder }) => {
    document("On", { deletedAt: DELETED, folderId: trashedFolder(inner) });
    document("Off", {
      ...trashedOff,
      deletedAt: new Date(NOW - 3600000).toISOString(),
      folderId: trashedFolder(inner),
    });
  });
  for (const run of [w.preview, w.commit])
    assertRefused(
      w,
      await run(w.folder),
      "public-move-trashed",
      inTrash(w.docs.Off),
    );
  assert.deepEqual(wrote(w), []);
});

test("after 50 refused items the mover does not see, none is asked for: the neutral rule", async () => {
  for (const [count, rule] of [
    [49, "public-move-trashed"],
    [51, "public-move-refused"],
  ]) {
    const w = moveWorld(({ facts, document, moved, trashedFolder }) => {
      const theirs = trashedFolder(moved);
      carols(facts, theirs);
      for (let n = 0; n < count; n++)
        document(`Secret ${n}`, {
          ...trashedOff,
          ownerId: "carol",
          authorId: "carol",
          folderId: theirs,
        });
      document("Off", { ...trashedOff, folderId: trashedFolder(moved) });
    });
    assertRefused(
      w,
      await w.preview(w.folder),
      rule,
      count < 50 ? inTrash(w.docs.Off) : undefined,
    );
    assert.deepEqual(wrote(w), []);
  }
});

/** Refuses every load of `action` on item `id` with `code`, a spent limit; answers how many. */
function overBudget(w, action, id, code) {
  const loader = w.config.factsLoader,
    load = loader.load;
  let met = 0;
  loader.load = async (tx, request) => {
    if (request.action === action && request.resource.id === id) {
      met++;
      throw new StoreError(code);
    }
    return load.call(loader, tx, request);
  };
  return () => met;
}

const SPENT = ["read-budget-exceeded", "capacity-exceeded"];

// One test for each question and limit, so that each of the two places fails by itself.
for (const code of SPENT)
  for (const [action, trashed] of [
    ["document.read", false],
    ["document.deleted.read", true],
    ["folder.delete", true],
  ])
    test(`${code} on asking ${action} for the mover keeps the refusal, with the neutral rule`, async () => {
      const w = moveWorld(({ document, moved, trashedFolder }) =>
        document(
          "Off",
          trashed
            ? { ...trashedOff, folderId: trashedFolder(moved) }
            : { text: OFF_COLOURED },
        ),
      );
      const met = overBudget(
        w,
        action,
        action === "folder.delete" ? w.docs.Off.folderId : w.docs.Off.id,
        code,
      );
      for (const run of [w.preview, w.commit])
        assertRefused(w, await run(w.folder), "public-move-refused", undefined);
      assert.equal(met(), 2);
      assert.deepEqual(wrote(w), []);
    });

test("a limit spent on the check itself is not an answer: it surfaces", async () => {
  // Whether the refusal may name the design system is part of the check, not of the question
  // whether the mover sees the document.
  for (const code of SPENT) {
    const w = moveWorld(({ document }) => document("A"), {
      own: ({ moved }) => ({ [moved]: PACKAGE }),
    });
    const met = overBudget(w, "document.read", PACKAGE, code);
    const { error } = await w.preview(w.folder);
    assert.equal(error?.code, code, told(error));
    assert.equal(error.rule, undefined);
    assert.equal(met(), 1);
    assert.deepEqual(wrote(w), []);
  }
});

test("the store double hands on errors as the real store does, and an unfaked member stays noticed", async () => {
  const { config } = brandWorld();
  for (const name of ["read", "transaction"]) {
    const failing = (fail) => outcome(() => config.store[name](fail));
    const defect = new TypeError("a defect"),
      { error } = await failing(() => {
        throw defect;
      });
    assert.ok(error instanceof StoreError, told(error));
    assert.equal(error.code, "store-unavailable");
    assert.equal(error.cause, defect);
    const refusal = new StoreError("not-found");
    const refused = await failing(async () => {
      throw refusal;
    });
    assert.equal(refused.error, refusal);
    const unfaked = await failing((tx) => tx.folders.notFaked());
    assert.ok(unfaked.error instanceof Unfaked, told(unfaked.error));
  }
});
