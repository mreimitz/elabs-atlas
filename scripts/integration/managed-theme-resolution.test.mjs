import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import YAML from "yaml";
import { NAME, templateWorld } from "./template-versions-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import {
  clearDesignResolutionCache,
  resolvePublications,
} from "../../server/managed/design-resolution.mjs";
import { backfillDesignPackages } from "../../server/managed/design-package-backfill.mjs";

/**
 * DG-321 D2 (RS-27 concept §3.5) on PostgreSQL through the real managed server:
 *
 * - Approving a story records the theme it resolved for the approver
 *   (content_theme_publications, schema 81) next to its template; a later theme minor reaches
 *   the live view while the as-approved view keeps the recorded theme and its values.
 * - Resolving 500 story publications takes a fixed number of queries, whatever the count
 *   (one statement per record kind per batch), and fewer when the facts are cached.
 * - GET /api/v1/story-contract (what the MCP tool story verb contract calls) serves the template's
 *   effective theme, live, and no value of a theme the reader may not read: not of a single
 *   version either, when readable and unreadable versions of one name follow each other, when
 *   access is withdrawn or when a theme is deleted.
 * - After 32 releases each of a theme, a story design and a document design, an ordinary reader
 *   still gets the contract, and a new story and a new document can still be approved.
 * - A story that switches to another template follows that template's latest: the template
 *   version its previous publication recorded applies only to the template it was recorded for.
 *
 * The theme is written through the repositories (its proposal into Design › Themes is a later
 * item); the story design and the story are approved over HTTP.
 */
const THEME = YAML.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/design/corporate.theme.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const themeText = (version, accent) =>
  YAML.stringify({ ...THEME, version, brand: { ...THEME.brand, accent } });
const everyone = async () => true;

/**
 * Writes a publication of the head revision of `submittedId` (the document itself, or a private
 * draft copied from it) as an approval leaves it.
 */
async function publishStored(tx, actor, documentId, submittedId = documentId) {
  const audit = () => ({
    actorId: actor.id,
    action: "theme-resolution.fixture",
    requestId: randomUUID(),
  });
  const doc = await tx.documents.get(documentId);
  const { headRevisionId } = await tx.documents.get(submittedId);
  const number =
    Number(
      (
        await tx.query(
          "SELECT coalesce(max(number),0) AS n FROM publications WHERE document_id=$1",
          [documentId],
        )
      ).rows[0].n,
    ) + 1;
  const proposal = await tx.proposals.insert({
    tenantId,
    targetDocumentId: documentId,
    submittedDocumentId: submittedId,
    submittedRevisionId: headRevisionId,
    expectedPublicationId: doc.publicationId ?? null,
    authorId: actor.id,
    submittedTitle: doc.title,
    submittedKind: doc.kind,
    submissionSummary: "Fixture",
    audit: audit(),
  });
  await tx.query(
    "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
    [proposal.id, actor.id],
  );
  await tx.audit.append({
    ...audit(),
    resourceId: proposal.id,
    resourceVersion: "2",
  });
  const publication = await tx.publications.insert({
    tenantId,
    documentId,
    number,
    revisionDocumentId: submittedId,
    revisionId: headRevisionId,
    proposalId: proposal.id,
    authorId: actor.id,
    approverId: actor.id,
    rendererVersion: CONTENT_RENDERER,
    audit: audit(),
  });
  await tx.query(
    "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
    [documentId, publication.id],
  );
  await tx.audit.append({
    ...audit(),
    resourceId: documentId,
    resourceVersion: (await tx.documents.get(documentId)).version,
  });
  return publication;
}
/**
 * `publishStored` in its own transaction. A refusal names the store stage and the database's
 * reason (a StoreError keeps them off its enumerable fields), so a fixture failure is readable.
 */
const publishing = (store, actor, documentId) =>
  store
    .transaction((tx) => publishStored(tx, actor, documentId))
    .catch((error) => {
      throw new Error(
        `fixture publication of ${documentId} refused: ${error.code ?? error.name} at ${error.stage ?? "unknown stage"}: ${error.cause?.message ?? error.message}`,
        { cause: error },
      );
    });
const stored = (tx, actor, folderId, kind, title, text, origin = null) =>
  tx.documents.createWithRevision({
    folderId,
    ownerId: actor.id,
    title,
    kind,
    visibility: origin ? "private" : "shared",
    origin,
    revision: {
      ...(origin
        ? { reviewBasePublicationId: origin.sourcePublicationId }
        : {}),
      sourceBytes: Buffer.from(text),
      actorId: actor.id,
      valid: true,
      schemaVersion: "1",
      rendererVersion: CONTENT_RENDERER,
    },
    audit: {
      actorId: actor.id,
      action: "theme-resolution.fixture",
      requestId: randomUUID(),
    },
  });

test("an approved story keeps its theme as approved while its live view follows a minor", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand, store, db } = w;
  const theme = await store.transaction((tx) =>
    stored(
      tx,
      owner.actor,
      brand.id,
      "theme",
      "Corporate",
      themeText("1.0.0", "#009845"),
    ),
  );
  const t1 = await publishing(store, owner.actor, theme.id);

  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  const approvedTemplate = await w.publish(template.id);
  assert.equal(approvedTemplate.status, 201, approvedTemplate.body);
  const story = await w.presentation(author, brand.id, "Deck", w.deck("Deck"));
  const approvedStory = await w.approve(
    owner,
    await w.propose(author, story.id),
  );
  assert.equal(approvedStory.status, 201, approvedStory.body);
  const storyPublication = (await w.record(story.id)).publicationId;
  const templatePublication = (await w.record(template.id)).publicationId;

  // The approval recorded the theme it resolved, for the story and for its design.
  const recorded = (
    await db.query(
      "SELECT publication_id,theme_publication_id,theme_name,theme_version,pinned FROM content_theme_publications WHERE publication_id = ANY($1::uuid[]) ORDER BY publication_id",
      [[storyPublication, templatePublication]],
    )
  ).rows;
  assert.deepEqual(
    recorded
      .map((r) => [
        r.publication_id,
        r.theme_publication_id,
        r.theme_name,
        r.theme_version,
        r.pinned,
      ])
      .sort(),
    [
      [storyPublication, t1.id, "corporate", "1.0.0", false],
      [templatePublication, t1.id, "corporate", "1.0.0", false],
    ].sort(),
  );

  // A theme minor with another accent, saved as a real save of a published document is: reviewed
  // against the publication it edits (content.save's `reviewBasePublicationId`, which the editor
  // and the template fixture's `save` send). Without it the revision's base stays the first
  // revision's (none) and the proposal for t2 is refused ('proposal revision base mismatch').
  const saveTheme = (base, version, accent) =>
    store.transaction(async (tx) => {
      const doc = await tx.documents.get(theme.id);
      assert.equal(doc.publicationId, base.id);
      await tx.documents.append({
        documentId: theme.id,
        expectedHeadRevisionId: doc.headRevisionId,
        expectedVersion: doc.version,
        revision: {
          sourceBytes: Buffer.from(themeText(version, accent)),
          reviewBasePublicationId: doc.publicationId,
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "theme-resolution.fixture",
          requestId: randomUUID(),
        },
      });
    });
  await saveTheme(t1, "1.1.0", "#123456");
  const t2 = await publishing(store, owner.actor, theme.id);
  const view = async (v) =>
    (
      await store.read((tx) =>
        resolvePublications(tx, {
          publicationIds: [storyPublication],
          view: v,
          readable: everyone,
          tenantId,
        }),
      )
    ).get(storyPublication);
  const approved = await view("as-approved");
  const live = await view("live");
  assert.equal(approved.theme.publicationId, t1.id);
  assert.equal(approved.theme.version, "1.0.0");
  assert.equal(approved.effective.light.roles["brand.accent"], "#009845");
  assert.equal(live.theme.publicationId, t2.id);
  assert.equal(live.theme.version, "1.1.0");
  assert.equal(live.effective.light.roles["brand.accent"], "#123456");
  assert.equal(approved.design.name, live.design.name);
  assert.deepEqual(approved.problems, []);
  assert.deepEqual(live.problems, []);

  // The story contract serves the template's effective theme, live: the minor's values.
  const served = await w.get(author, `/api/v1/story-contract?template=${NAME}`);
  assert.equal(served.status, 200, served.body);
  assert.equal(served.json.publicationId, templatePublication);
  assert.equal(served.json.theme.theme.publicationId, t2.id);
  assert.equal(served.json.theme.theme.version, "1.1.0");
  assert.equal(
    served.json.theme.effective.light.roles["brand.accent"],
    "#123456",
  );
  assert.deepEqual(served.json.theme.problems, []);

  // A theme major, in the same process with every cache warm (the template's and the story's
  // facts were read during their own approvals): both stay on 1.x until approved again.
  await saveTheme(t2, "2.0.0", "#654321");
  await publishing(store, owner.actor, theme.id);
  const held = await view("live");
  assert.equal(held.theme.publicationId, t2.id);
  const heldLink = held.chain.find((l) => l.layer === "theme");
  assert.equal(heldLink.rule, "same-major");
  assert.equal(heldLink.heldBack, "2.0.0");
  const servedHeld = await w.get(
    author,
    `/api/v1/story-contract?template=${NAME}`,
  );
  assert.equal(servedHeld.status, 200, servedHeld.body);
  assert.equal(servedHeld.json.theme.theme.publicationId, t2.id);
  assert.equal(servedHeld.json.theme.theme.version, "1.1.0");
  assert.doesNotMatch(servedHeld.body, /#654321/i);

  // The record is sealed: no later write changes what was approved.
  await assert.rejects(
    db.query(
      "UPDATE content_theme_publications SET theme_version='1.1.0' WHERE publication_id=$1",
      [storyPublication],
    ),
  );
});

test("the story contract serves no value of a theme the reader may not read", async (t) => {
  const w = await templateWorld(t);
  const { author, stranger, hidden, store } = w;
  // The theme lives in the Stranger's Hidden folder; the Author reads the Brand folder only.
  const secret = await store.transaction((tx) =>
    stored(
      tx,
      stranger.actor,
      hidden.id,
      "theme",
      "Corporate",
      themeText("1.0.0", "#ABCDEF"),
    ),
  );
  const published = await publishing(store, stranger.actor, secret.id);
  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  const approvedTemplate = await w.publish(template.id);
  assert.equal(approvedTemplate.status, 201, approvedTemplate.body);
  const contract = async () => {
    const served = await w.get(
      author,
      `/api/v1/story-contract?template=${NAME}`,
    );
    assert.equal(served.status, 200, served.body);
    return served;
  };
  const unread = await contract();
  assert.equal(unread.json.theme.theme.name, "base");
  assert.equal(unread.json.theme.theme.publicationId, null);
  assert.deepEqual(
    unread.json.theme.problems.map((p) => [p.code, p.name]),
    [["theme-not-found", "corporate"]],
  );
  assert.doesNotMatch(unread.body, /#ABCDEF/i);
  assert.ok(!unread.body.includes(published.id), "no unreadable id");

  // Once the Author may read the Hidden folder, the same request serves the theme's values.
  await w.grant(hidden, author, "reader");
  const read = await contract();
  assert.equal(read.json.theme.theme.publicationId, published.id);
  assert.equal(
    read.json.theme.effective.light.roles["brand.accent"],
    "#ABCDEF",
  );
});

test("versions a reader may not read give nothing, between readable ones, withdrawn or deleted", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand, hidden, store, db } = w;
  // Two documents carry the theme name: the Author and the Owner read the Brand folder's, only
  // the Stranger the Hidden folder's.
  const places = {
    brand: { who: owner, folder: brand },
    hidden: { who: stranger, folder: hidden },
  };
  const released = [];
  const release = async (place, version, accent) => {
    const { who, folder } = places[place];
    const text = themeText(version, accent);
    if (!places[place].id)
      places[place].id = (
        await store.transaction((tx) =>
          stored(tx, who.actor, folder.id, "theme", "Corporate", text),
        )
      ).id;
    else
      await store.transaction(async (tx) => {
        const doc = await tx.documents.get(places[place].id);
        await tx.documents.append({
          documentId: doc.id,
          expectedHeadRevisionId: doc.headRevisionId,
          expectedVersion: doc.version,
          revision: {
            sourceBytes: Buffer.from(text),
            actorId: who.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
            reviewBasePublicationId: doc.publicationId,
          },
          audit: {
            actorId: who.actor.id,
            action: "theme-resolution.fixture",
            requestId: randomUUID(),
          },
        });
      });
    const { id } = await publishing(store, who.actor, places[place].id);
    released.push({ place, version, accent, id });
    return id;
  };
  /** The Author's contract uses `version`, and holds nothing of any version in `unread`. */
  const serves = async (version, unread) => {
    const served = await w.get(
      author,
      `/api/v1/story-contract?template=${NAME}`,
    );
    assert.equal(served.status, 200, served.body);
    const { theme } = served.json;
    const expected = released.find((r) => r.version === version);
    assert.equal(theme.theme.publicationId, expected?.id ?? null);
    assert.equal(theme.theme.name, expected ? "corporate" : "base");
    if (expected) {
      assert.equal(theme.theme.version, version);
      assert.equal(
        theme.effective.light.roles["brand.accent"],
        expected.accent,
      );
    }
    assert.deepEqual(
      theme.problems.map((p) => [p.code, p.name]),
      expected ? [] : [["theme-not-found", "corporate"]],
    );
    for (const r of released.filter(unread)) {
      assert.ok(!served.body.includes(r.id), `no id of ${r.version}`);
      assert.ok(
        !served.body.toUpperCase().includes(r.accent),
        `no value of ${r.version}`,
      );
      assert.ok(
        !JSON.stringify(theme).includes(`"${r.version}"`),
        `no mention of ${r.version}`,
      );
    }
    return theme;
  };
  const ofHidden = (r) => r.place === "hidden";
  const ofBrand = (r) => r.place === "brand";
  const policy = (sql, values) =>
    db
      .query(sql, values)
      .then(() => db.query("UPDATE policy_state SET epoch=epoch+1"));

  await release("brand", "1.1.0", "#A10001");
  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  const approvedTemplate = await w.publish(template.id);
  assert.equal(approvedTemplate.status, 201, approvedTemplate.body);

  // An unreadable version after the readable one, then a readable one after that, and so on.
  await release("hidden", "1.2.0", "#B20002");
  await serves("1.1.0", ofHidden);
  await release("brand", "1.3.0", "#A30003");
  await serves("1.3.0", ofHidden);
  await release("hidden", "1.4.0", "#B40004");
  await release("hidden", "2.2.0", "#B50005");
  const unread = await serves("1.3.0", ofHidden);
  // A later major the reader may not read is not reported as held back either.
  assert.ok(unread.chain.every((link) => !link.heldBack));

  // An approval records what its approver may read.
  const story = await w.presentation(author, brand.id, "Deck", w.deck("Deck"));
  const approved = await w.approve(owner, await w.propose(author, story.id));
  assert.equal(approved.status, 201, approved.body);
  assert.deepEqual(
    (
      await db.query(
        "SELECT theme_publication_id,theme_version FROM content_theme_publications WHERE publication_id=$1",
        [(await w.record(story.id)).publicationId],
      )
    ).rows,
    [
      {
        theme_publication_id: released.find((r) => r.version === "1.3.0").id,
        theme_version: "1.3.0",
      },
    ],
  );

  // Granted, the Hidden versions count; withdrawn, they are gone again.
  await w.grant(hidden, author, "reader");
  const granted = await serves("1.4.0", () => false);
  assert.ok(granted.chain.some((link) => link.heldBack));
  await policy(
    "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
    [hidden.id, author.actor.objectId],
  );
  await serves("1.3.0", ofHidden);

  // A deleted theme's versions are gone for everyone; the other document's follow the same rule.
  await w.grant(hidden, author, "reader");
  const trash = (place) =>
    store.transaction(async (tx) => {
      const { who, id } = places[place];
      await tx.query(
        "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1",
        [id],
      );
      await tx.audit.append({
        actorId: who.actor.id,
        action: "theme-resolution.fixture",
        requestId: randomUUID(),
        resourceId: id,
        resourceVersion: (await tx.documents.get(id)).version,
      });
    });
  await trash("hidden");
  await serves("1.3.0", ofHidden);
  await trash("brand");
  await serves(null, (r) => ofHidden(r) || ofBrand(r));
});

test("designs released 32 times leave their readers and ordinary approvals working", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand, store } = w;
  const RELEASES = 32;
  // The designs live in the Design area, whose administrator releases them.
  const erin = await w.employee("Erin", [w.adminGroup]);
  const { children: sections } = await createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    directory: w.directory,
  }).ensureDesignArea({ actor: erin.actor, requestId: randomUUID() });
  // Without pictures: a save refuses a picture the tenant does not hold.
  const { artwork: _artwork, logos: _logos, ...plainTheme } = THEME;
  const designs = [
    [
      "theme",
      "design-themes",
      "Corporate",
      (version) => YAML.stringify({ ...plainTheme, version }),
    ],
    [
      "story-template",
      "design-stories",
      "House brand",
      (version) =>
        w.manifest(version, (m) => {
          m.theme = "corporate";
          m.description = `Release ${version}`;
        }),
    ],
    [
      "document-design",
      "design-documents",
      "Whitepaper",
      (version) =>
        YAML.stringify({
          design: "whitepaper",
          version,
          theme: "corporate",
          family: "whitepaper",
          label: `Whitepaper ${version}`,
        }),
    ],
  ];
  // Every release is proposed from a private draft copied from the one before it, as the Design
  // area does, so the newest version's copy history is as long as its number of releases. All
  // but the last are written directly, for speed.
  const released = {};
  for (const [kind, slot, title, text] of designs)
    await store.transaction(async (tx) => {
      const folderId = sections[slot].id;
      const design = await stored(
        tx,
        erin.actor,
        folderId,
        kind,
        title,
        text("1.0.0"),
      );
      let publication = await publishStored(tx, erin.actor, design.id);
      for (let n = 1; n < RELEASES - 1; n++) {
        const draft = await stored(
          tx,
          erin.actor,
          folderId,
          kind,
          `${title} (draft)`,
          text(`1.${n}.0`),
          {
            sourceDocumentId: design.id,
            sourcePublicationId: publication.id,
            sourceRevisionId: publication.revisionId,
          },
        );
        publication = await publishStored(tx, erin.actor, design.id, draft.id);
      }
      released[kind] = { id: design.id, publicationId: publication.id };
    });

  // The last release of each is a real one: draft, save, proposal and approval.
  for (const [kind, , , text] of designs) {
    const { id, publicationId } = released[kind];
    const draft = await w.post(erin, "/api/v1/design-drafts", {
      sourcePublicationId: publicationId,
    });
    assert.equal(draft.status, 201, `${kind} draft: ${draft.body}`);
    const { documentId } = draft.json;
    const before = await w.record(documentId);
    await w.content.save({
      actor: erin.actor,
      documentId,
      input: {
        expectedRevisionId: before.headRevisionId,
        yaml: text(`1.${RELEASES - 1}.0`),
        schemaVersion: "1",
        summary: "Next version",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: before.version,
      }),
      requestId: randomUUID(),
    });
    const proposal = await w.review.submit({
      actor: erin.actor,
      input: {
        targetDocumentId: id,
        submittedDocumentId: documentId,
        submittedRevisionId: (await w.record(documentId)).headRevisionId,
        expectedPublicationId: publicationId,
        summary: "Next version",
      },
      requestId: randomUUID(),
    });
    const approved = await w.approve(erin, proposal);
    assert.equal(approved.status, 201, `${kind} approval: ${approved.body}`);
    released[kind].publicationId = (await w.record(id)).publicationId;
    assert.notEqual(released[kind].publicationId, publicationId);
  }

  const served = await w.get(author, `/api/v1/story-contract?template=${NAME}`);
  assert.equal(served.status, 200, served.body);
  assert.equal(
    served.json.publicationId,
    released["story-template"].publicationId,
  );
  assert.equal(
    served.json.theme.theme.publicationId,
    released.theme.publicationId,
  );

  const story = await w.presentation(author, brand.id, "Deck", w.deck("Deck"));
  const note = (
    await w.content.create({
      actor: author.actor,
      input: {
        folderId: brand.id,
        title: "Note",
        kind: "doc",
        yaml: "---\ntitle: Note\ndesign: whitepaper\n---\n\n# Note\n",
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  for (const { id } of [story, note]) {
    const approved = await w.approve(owner, await w.propose(author, id));
    assert.equal(approved.status, 201, approved.body);
    const { publicationId } = await w.record(id);
    const recorded = await w.db.query(
      "SELECT theme_publication_id FROM content_theme_publications WHERE publication_id=$1",
      [publicationId],
    );
    assert.deepEqual(recorded.rows, [
      { theme_publication_id: released.theme.publicationId },
    ]);
    const read = await w.get(author, `/api/v1/publications/${publicationId}`);
    assert.equal(read.status, 200, read.body);
  }
});

test("resolving 500 stories takes a fixed number of queries", async (t) => {
  const w = await templateWorld(t);
  const { owner, brand, store } = w;
  const theme = await store.transaction((tx) =>
    stored(
      tx,
      owner.actor,
      brand.id,
      "theme",
      "Corporate",
      themeText("1.0.0", "#009845"),
    ),
  );
  await publishing(store, owner.actor, theme.id);
  const template = await w.createTemplate(
    w.author,
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  assert.equal((await w.publish(template.id)).status, 201);
  const publications = await store.transaction(async (tx) => {
    const out = [];
    for (let i = 0; i < 500; i++) {
      const doc = await stored(
        tx,
        owner.actor,
        brand.id,
        "story",
        `Deck ${i}`,
        w.deck(`Deck ${i}`),
      );
      out.push((await publishStored(tx, owner.actor, doc.id)).id);
    }
    return out;
  });

  const counted = async (publicationIds) => {
    let queries = 0;
    let decisions = 0;
    const resolved = await store.read((tx) => {
      const query = tx.query.bind(tx);
      tx.query = async (sql, values) => {
        queries++;
        return query(sql, values);
      };
      return resolvePublications(tx, {
        publicationIds,
        readable: async () => (decisions++, true),
        tenantId,
      });
    });
    return { resolved, queries, decisions };
  };
  clearDesignResolutionCache();
  const one = await counted(publications.slice(0, 1));
  clearDesignResolutionCache();
  const all = await counted(publications);
  assert.equal(all.resolved.size, 500);
  for (const r of all.resolved.values()) {
    assert.equal(r.theme.name, "corporate");
    assert.equal(r.theme.version, "1.0.0");
    assert.deepEqual(r.problems, []);
  }
  // Subjects (publications, texts, records), designs (publications, texts, records), defaults
  // and, DG-547, the theme package publications (one statement, none of them per story);
  // DG-611: the stories' folders and their nearest folder design systems (two statements,
  // folder-design-systems.mjs `forDocuments`), again none of them per story.
  assert.equal(all.queries, 10, "a fixed number of statements for 500 stories");
  assert.equal(all.queries, one.queries, "the same as for one story");
  assert.equal(all.decisions, 2, "one read decision per design publication");
  // Warm: the publication facts are cached by publication id.
  const warm = await counted(publications);
  // DG-547: subjects, designs, defaults and the package publications are read again;
  // DG-611: so are the two folder statements.
  assert.equal(warm.queries, 6);
});

test("a story that switches to another template follows that template's latest", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand, db } = w;
  const house = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0"),
  );
  assert.equal((await w.publish(house.id)).status, 201);
  const story = await w.presentation(author, brand.id, "Deck", w.deck("Deck"));
  const first = await w.approve(owner, await w.propose(author, story.id));
  assert.equal(first.status, 201, first.body);
  const recordedOf = async (publicationId) =>
    (
      await db.query(
        "SELECT template_publication_id,template_name,template_version FROM story_publication_templates WHERE publication_id=$1",
        [publicationId],
      )
    ).rows[0] ?? null;
  const firstRecord = await recordedOf(
    (await w.record(story.id)).publicationId,
  );
  assert.equal(firstRecord?.template_name, NAME);
  assert.equal(firstRecord.template_version, "1.0.0");

  // Another template, published only as 2.0.0; the story's head now names it. The 1.0.0 the
  // story recorded for house-brand is no line of it: the story follows its latest.
  const other = await w.createTemplate(
    author,
    "Second brand",
    w.manifest("2.0.0", (m) => {
      m.template = "second-brand";
    }),
  );
  assert.equal((await w.publish(other.id)).status, 201);
  const otherPublication = (await w.record(other.id)).publicationId;
  await w.save(
    author,
    story.id,
    w.deck("Deck").replace(`template: ${NAME}`, "template: second-brand"),
  );
  const second = await w.approve(owner, await w.propose(author, story.id));
  assert.equal(second.status, 201, second.body);
  const secondRecord = await recordedOf(
    (await w.record(story.id)).publicationId,
  );
  assert.equal(secondRecord?.template_publication_id, otherPublication);
  assert.equal(secondRecord.template_name, "second-brand");
  assert.equal(secondRecord.template_version, "2.0.0");
});

test("DG-547: a package-version pin freezes the whole package; following content records and follows its package", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand, store, db } = w;
  const admin = await w.employee("Admin", [w.adminGroup]);
  const theme = await store.transaction((tx) =>
    stored(
      tx,
      owner.actor,
      brand.id,
      "theme",
      "Corporate",
      themeText("1.0.0", "#009845"),
    ),
  );
  await publishing(store, owner.actor, theme.id);
  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  assert.equal((await w.publish(template.id)).status, 201);
  // The backfill makes the corporate package; its 1.0.0 holds the theme and the story design.
  const backfill = () =>
    backfillDesignPackages({
      store,
      tenantId,
      directory: w.directory,
      administratorEvidence: w.administratorEvidence,
      actor: admin.actor,
    });
  assert.equal((await backfill()).complete, true);
  const packagePinned = (title, version) =>
    w
      .deck(title)
      .replace(
        `template: ${NAME}\n`,
        `template: ${NAME}\npackage-version: ${version}\n`,
      );
  const approveStory = async (title, text) => {
    const story = await w.presentation(author, brand.id, title, text);
    const approved = await w.approve(owner, await w.propose(author, story.id));
    assert.equal(approved.status, 201, approved.body);
    return (await w.record(story.id)).publicationId;
  };
  const pinned = await approveStory("Pinned", packagePinned("Pinned", "1.0.0"));
  const following = await approveStory("Following", w.deck("Following"));
  const records = (
    await db.query(
      "SELECT publication_id,name,version,pinned FROM content_package_publications WHERE publication_id = ANY($1::uuid[])",
      [[pinned, following]],
    )
  ).rows;
  assert.deepEqual(
    Object.fromEntries(
      records.map((r) => [r.publication_id, [r.name, r.version, r.pinned]]),
    ),
    {
      [pinned]: ["corporate", "1.0.0", true],
      [following]: ["corporate", "1.0.0", false],
    },
  );

  // The story design's minor, published without the package as older code would: the next
  // backfill makes it the package's 1.1.0.
  await w.save(
    author,
    template.id,
    w.manifest("1.1.0", (m) => {
      m.theme = "corporate";
    }),
  );
  await publishing(store, author.actor, template.id);
  assert.equal((await backfill()).published, 1);
  const view = async (v, ids) => {
    clearDesignResolutionCache();
    return store.read((tx) =>
      resolvePublications(tx, {
        publicationIds: ids,
        view: v,
        readable: everyone,
        tenantId,
      }),
    );
  };
  const live = await view("live", [pinned, following]);
  const approved = await view("as-approved", [pinned, following]);
  assert.equal(live.get(pinned).design.version, "1.0.0");
  assert.equal(live.get(pinned).package?.version, "1.0.0");
  assert.equal(live.get(following).design.version, "1.1.0");
  assert.equal(live.get(following).package?.version, "1.1.0");
  assert.equal(approved.get(following).design.version, "1.0.0");
  assert.equal(approved.get(following).package?.version, "1.0.0");
  for (const r of [...live.values(), ...approved.values()])
    assert.deepEqual(r.problems, []);

  // A pin to a package version that does not exist names it.
  const missing = await store.transaction(async (tx) => {
    const doc = await stored(
      tx,
      owner.actor,
      brand.id,
      "story",
      "Missing",
      packagePinned("Missing", "9.9.9"),
    );
    return publishStored(tx, owner.actor, doc.id);
  });
  const lost = (await view("live", [missing.id])).get(missing.id);
  assert.ok(
    lost.problems.some((p) => p.code === "package-version-not-found"),
    JSON.stringify(lost.problems),
  );
});
