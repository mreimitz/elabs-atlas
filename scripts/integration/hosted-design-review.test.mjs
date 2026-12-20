import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import YAML from "yaml";
import { resolvePublications } from "../../server/managed/design-resolution.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { packReservedThemeNames } from "../../server/managed/organization.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";

/**
 * DG-326: a design's draft, review and impact report, over the real routes and a real database.
 * Each test publishes through a proposal and an approval, so the as-approved records the live
 * view and the report rest on are the ones an approval writes.
 *
 * Erin administers. Theo is the named design owner of Themes, Dora of Document designs. Nick and
 * Rita are signed in and own nothing in the Design area. The fixture's Owner and Author keep the
 * Brand folder the followers live in.
 */
const fixture = (name) =>
  readFileSync(
    new URL(`../../tests/fixtures/design/${name}`, import.meta.url),
    "utf8",
  );
const FIXTURE_THEME = YAML.parse(fixture("corporate.theme.yaml"));
/**
 * DG-328: a theme save refuses a picture the tenant does not hold (`unknown-art`), and a stored
 * picture's hash is its own bytes', so the fixture's placeholder hashes can never be stored.
 * Each world stores one small picture per fixture piece (`designWorld`, through the theme
 * artwork store), and the theme text names their real hashes; the rest is the fixture's.
 */
const ARTWORK = Object.keys(FIXTURE_THEME.artwork).map((slug, at) => {
  const bytes = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#${String(at + 1).repeat(6)}"/></svg>`,
  );
  return {
    slug,
    bytes,
    image: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  };
});
const THEME = {
  ...FIXTURE_THEME,
  artwork: Object.fromEntries(
    ARTWORK.map(({ slug, image }) => [
      slug,
      { ...FIXTURE_THEME.artwork[slug], image },
    ]),
  ),
};
const WHITEPAPER = fixture("whitepaper.document-design.yaml");
const themeText = (version, accent, brand = {}) =>
  YAML.stringify({
    ...THEME,
    version,
    brand: { ...THEME.brand, accent, ...brand },
  });
// Without the fixture's pin: a design that follows its theme.
const whitepaperText = (version) =>
  WHITEPAPER.replace(/^theme-version: .*\n/m, "").replace(
    /^version: .*$/m,
    `version: ${version}`,
  );
const docText = (title, extra = "") =>
  `---\ntitle: ${title}\ndesign: whitepaper\n${extra}---\n\n# ${title}\n`;

async function designWorld(t) {
  const w = await templateWorld(t);
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const folders = createFolderServices({
    ...settings,
    directory: w.directory,
  });
  const reads = createManagedReadServices(settings);
  const erin = await w.employee("Erin", [w.adminGroup]),
    theo = await w.employee("Theo"),
    dora = await w.employee("Dora"),
    nick = await w.employee("Nick"),
    rita = await w.employee("Rita");
  // The pictures the theme text names (`ARTWORK`), stored for the tenant as an upload stores them.
  await w.store.transaction(async (tx) => {
    for (const { bytes } of ARTWORK)
      await tx.themeArtwork.put({
        tenantId,
        mediaType: "image/svg+xml",
        bytes,
        actorId: erin.actor.id,
        requestId: randomUUID(),
      });
  });
  const { children: sections } = await folders.ensureDesignArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  /** Makes `people` the named design owners of a section, beside the administrator. */
  const setOwners = async (slot, people) => {
    const folderId = sections[slot].id;
    const everyone = [erin, ...people];
    await folders.setGrants({
      actor: erin.actor,
      folderId,
      input: {
        accessMode: "inherited",
        owners: everyone.map(selection),
        grants: everyone.map((who) => ({
          principal: selection(who),
          role: "folder-owner",
        })),
      },
      ifMatch: (await reads.folder({ actor: erin.actor, folderId })).etag,
      requestId: randomUUID(),
    });
  };
  await setOwners("design-themes", [theo]);
  await setOwners("design-documents", [dora]);

  const published = (response) => {
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  const design = async (who, slot, kind, title, manifest) => {
    const place = {
      actor: who.actor,
      folderId: sections[slot].id,
      title,
      manifest,
      requestId: randomUUID(),
    };
    const doc = (
      kind === "story-template"
        ? await w.content.createTemplate(place)
        : await w.content.createDesign({ ...place, kind })
    ).value;
    published(await w.approve(who, await w.propose(who, doc.id)));
    return w.record(doc.id);
  };
  const theme = () =>
    design(
      theo,
      "design-themes",
      "theme",
      "Corporate",
      themeText("1.0.0", "#009845"),
    );
  const whitepaper = () =>
    design(
      dora,
      "design-documents",
      "document-design",
      "Whitepaper",
      whitepaperText("1.0.0"),
    );
  /** A document in the Brand folder, published through the Owner's approval. */
  const publishedDoc = async (title, extra = "") => {
    const doc = (
      await w.content.create({
        actor: w.author.actor,
        input: {
          folderId: w.brand.id,
          title,
          kind: "doc",
          yaml: docText(title, extra),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
    published(await w.approve(w.owner, await w.propose(w.author, doc.id)));
    return w.record(doc.id);
  };
  /** A document never published, written through the repository: it follows without a record. */
  const unpublished = (who, folder, title, text) =>
    w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folder.id,
        ownerId: who.actor.id,
        title,
        kind: "diagram",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: who.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: who.actor.id,
          action: "design-review.fixture",
          requestId: randomUUID(),
        },
      }),
    );
  /**
   * One follower of the theme of each kind: a story design and a story on it, the whitepaper and
   * a document on it, a diagram and an illustration, and a diagram of the Stranger's Hidden
   * folder that the report counts and never names.
   */
  const followers = async () => {
    const whitepaperDesign = await whitepaper();
    const template = await w.createTemplate(
      w.author,
      "House brand",
      w.manifest("1.0.0", (m) => {
        m.theme = "corporate";
      }),
    );
    published(await w.publish(template.id));
    const story = await w.presentation(
      w.author,
      w.brand.id,
      "Deck",
      w.deck("Deck"),
    );
    published(await w.approve(w.owner, await w.propose(w.author, story.id)));
    const note = await publishedDoc("Note");
    const diagram = await unpublished(
      w.author,
      w.brand,
      "Sketch",
      'diagram: "1"\ntheme: corporate\nnodes:\n  - id: a\nedges: []\n',
    );
    const illustration = await unpublished(
      w.author,
      w.brand,
      "Picture",
      'diagram: "2"\nkind: illustration\ntheme: corporate\n',
    );
    const secret = await unpublished(
      w.stranger,
      w.hidden,
      "Hidden sketch",
      'diagram: "1"\ntheme: corporate\nnodes:\n  - id: a\nedges: []\n',
    );
    return {
      whitepaper: whitepaperDesign,
      template: await w.record(template.id),
      story: await w.record(story.id),
      note,
      diagram,
      illustration,
      secret,
    };
  };
  const draftOf = async (who, sourcePublicationId, title) => {
    const response = await w.post(who, "/api/v1/design-drafts", {
      sourcePublicationId,
      ...(title ? { title } : {}),
    });
    assert.equal(response.status, 201, response.body);
    return validateManagedModel("DesignDraft", response.json);
  };
  /** A save as the editor makes it: a draft keeps the base its creation gave it. */
  const saveDraft = async (who, documentId, yaml) => {
    const d = await w.record(documentId);
    await w.content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Next version",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: d.version,
      }),
      requestId: randomUUID(),
    });
  };
  const submit = async (who, targetId, documentId) => {
    const [target, draft] = await Promise.all([
      w.record(targetId),
      w.record(documentId),
    ]);
    return w.review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: targetId,
        submittedDocumentId: documentId,
        submittedRevisionId: draft.headRevisionId,
        expectedPublicationId: target.publicationId,
        summary: "Next version",
      },
      requestId: randomUUID(),
    });
  };
  /** New draft from the design's latest version, saved with `yaml` and submitted. */
  const proposal = async (who, target, yaml) => {
    const draft = await draftOf(who, target.publicationId);
    await saveDraft(who, draft.documentId, yaml);
    return submit(who, target.id, draft.documentId);
  };
  const impact = (who, p) =>
    w.get(who, `/api/v1/proposals/${p.id}/design-impact`);
  const report = async (who, p) => {
    const response = await impact(who, p);
    assert.equal(response.status, 200, response.body);
    return validateManagedModel("DesignImpact", response.json);
  };
  /** The approve command, for someone the fixture's `approve` cannot read the proposal for. */
  const approveAs = async (who, p, reader) => {
    const current = await w.get(reader, `/api/v1/proposals/${p.id}`);
    assert.equal(current.status, 200, current.body);
    return call(w.port, `/api/v1/proposals/${p.id}/approve`, {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "If-Match": current.headers.etag,
        "Idempotency-Key": randomUUID(),
      }),
      body: JSON.stringify({
        expectedPublicationId: p.expectedPublicationId,
        submittedRevisionId: p.submittedRevisionId,
        comment: "Approved.",
      }),
    });
  };
  const view = async (publicationId, name) =>
    (
      await w.store.read((tx) =>
        resolvePublications(tx, {
          publicationIds: [publicationId],
          view: name,
          readable: async () => true,
          tenantId,
        }),
      )
    ).get(publicationId);
  const reviewable = async (who) => {
    const page = await w.get(who, "/api/v1/proposals?view=reviewable");
    assert.equal(page.status, 200, page.body);
    return page.json.items.map((item) => item.id);
  };
  const ofKind = async (who, kind) =>
    (await w.inbox(who)).filter((entry) => entry.template?.kind === kind);
  const writtenCounts = async () =>
    (
      await w.db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM folders) AS folders",
      )
    ).rows[0];
  return {
    w,
    erin,
    theo,
    dora,
    nick,
    rita,
    sections,
    setOwners,
    published,
    design,
    theme,
    whitepaper,
    publishedDoc,
    unpublished,
    followers,
    draftOf,
    saveDraft,
    submit,
    proposal,
    impact,
    report,
    approveAs,
    view,
    reviewable,
    ofKind,
    writtenCounts,
  };
}

test("a theme minor lists every follower, and its approval moves the live view only", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const theme = await d.theme();
  const f = await d.followers();
  await w.grant(w.brand, theo, "reader");

  const p = await d.proposal(theo, theme, themeText("1.1.0", "#123456"));
  const body = await d.report(theo, p);
  assert.equal(body.proposalId, p.id);
  assert.equal(body.kind, "theme");
  assert.equal(body.name, "corporate");
  assert.equal(body.currentVersion, "1.0.0");
  assert.equal(body.proposedVersion, "1.1.0");
  assert.equal(body.step, "minor");

  // Every kind counted, the Hidden diagram too.
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(body.followers).map(([group, value]) => [
        group,
        [value.count, value.stays, value.pinned, value.complete],
      ]),
    ),
    {
      designs: [2, 0, 0, true],
      stories: [1, 0, 0, true],
      documents: [1, 0, 0, true],
      diagrams: [2, 0, 0, true],
      illustrations: [1, 0, 0, true],
    },
  );
  // Samples are what this reader may read: published work of a folder Theo reads. Drafts in a
  // folder where Theo is a reader are counted and not shown.
  const sample = (group) =>
    body.followers[group].samples.map((s) => s.documentId).sort();
  assert.deepEqual(sample("designs"), [f.template.id, f.whitepaper.id].sort());
  assert.deepEqual(sample("stories"), [f.story.id]);
  assert.deepEqual(sample("documents"), [f.note.id]);
  assert.deepEqual(sample("diagrams"), []);
  assert.deepEqual(sample("illustrations"), []);
  for (const group of ["designs", "stories", "documents"])
    for (const s of body.followers[group].samples) {
      assert.equal(s.outcome, "follows");
      assert.equal(s.current.version, "1.0.0");
      assert.equal(s.proposed.version, "1.1.0");
      // A look per version and scheme, the two versions told apart by the changed accent.
      assert.notEqual(s.current.look, s.proposed.look);
      for (const id of [s.current.look, s.proposed.look]) {
        const look = body.looks.find((entry) => entry.id === id);
        assert.ok(look, id);
        assert.ok(look.light.style);
        assert.ok(look.dark.style);
      }
    }
  assert.deepEqual(body.staysOnOldMajor, {
    total: 0,
    complete: true,
    items: [],
  });
  const raw = JSON.stringify(body);
  assert.ok(!raw.includes("Hidden sketch"), "no unreadable title");
  assert.ok(!raw.includes(f.secret.id), "no unreadable id");

  // DG-552: the theme as it would look, and the published designs that take it on their own, each
  // on work that follows it. The fixture's diagrams are drafts of someone else, so none of them
  // is offered, and nothing names the Hidden one.
  const previewed = await w.get(
    theo,
    `/api/v1/proposals/${p.id}/design-preview`,
  );
  assert.equal(previewed.status, 200, previewed.body);
  const preview = validateManagedModel("DesignPreview", previewed.json);
  assert.equal(preview.package, null);
  assert.deepEqual(
    preview.designs.map((one) => [
      one.kind,
      one.documentId,
      one.change,
      one.samples.map((s) => [s.documentId, s.follows]),
    ]),
    [
      ["theme", theme.id, "changed", []],
      ["story-template", f.template.id, "unchanged", [[f.story.id, true]]],
      ["document-design", f.whitepaper.id, "unchanged", [[f.note.id, true]]],
    ],
  );
  for (const one of preview.designs) {
    const drawn = preview.themes.find((entry) => entry.id === one.theme);
    assert.equal(
      drawn.theme.effective.light.roles["brand.accent"],
      "#123456",
      one.kind,
    );
  }
  assert.ok(!previewed.body.includes(f.secret.id), "no unreadable id");
  assertError(
    await w.get(d.nick, `/api/v1/proposals/${p.id}/design-preview`),
    404,
    "not-found",
  );

  // Theo approves his own proposal, which the report tells him first.
  assert.deepEqual(body.viewer, {
    author: true,
    reviewer: true,
    mayApprove: true,
  });
  const before = {
    story: await d.view(f.story.publicationId, "as-approved"),
    note: await d.view(f.note.publicationId, "as-approved"),
  };
  const approved = d.published(await w.approve(theo, p));
  assert.equal(approved.designMigrationReport, undefined, "only a major");
  // Decided: whoever may read the proposal is told so; to anyone else it is still not there.
  for (const [who, status, code] of [
    [theo, 409, "conflict"],
    [d.nick, 404, "not-found"],
  ])
    assertError(
      await w.get(who, `/api/v1/proposals/${p.id}/design-preview`),
      status,
      code,
    );

  for (const key of ["story", "note"]) {
    const publicationId = f[key].publicationId;
    const live = await d.view(publicationId, "live");
    assert.equal(live.theme.version, "1.1.0", key);
    assert.equal(live.effective.light.roles["brand.accent"], "#123456", key);
    assert.deepEqual(live.problems, [], key);
    const asApproved = await d.view(publicationId, "as-approved");
    assert.equal(asApproved.theme.version, "1.0.0", key);
    assert.equal(
      asApproved.effective.light.roles["brand.accent"],
      "#009845",
      key,
    );
    assert.equal(
      asApproved.theme.publicationId,
      before[key].theme.publicationId,
      key,
    );
  }
  // A theme's minor announces nothing.
  assert.deepEqual(await d.ofKind(w.author, "theme"), []);
  assert.deepEqual(await d.ofKind(d.dora, "theme"), []);
});

test("the section's owner drafts only there, the administrator everywhere, and the area says so", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, dora, rita, sections } = d;
  const theme = await d.theme();
  const whitepaper = await d.whitepaper();
  const storyDesign = await d.design(
    erin,
    "design-stories",
    "story-template",
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );

  // The client is told exactly what the server below enforces.
  const changes = async (who) => {
    const area = await w.get(who, "/api/v1/design-area");
    assert.equal(area.status, 200, area.body);
    return area.json.viewer.sections
      .filter((section) => section.changes)
      .map((section) => section.folderId)
      .sort();
  };
  assert.deepEqual(await changes(theo), [sections["design-themes"].id]);
  assert.deepEqual(await changes(dora), [sections["design-documents"].id]);
  assert.deepEqual(await changes(rita), []);
  assert.deepEqual(
    await changes(erin),
    [
      sections["design-themes"].id,
      sections["design-stories"].id,
      sections["design-documents"].id,
    ].sort(),
  );

  // A published document outside the Design area, which the Owner reads: no design, so no draft.
  const note = await d.publishedDoc("Note");

  const before = await d.writtenCounts();
  const refused = async (who, target) => {
    const response = await w.post(who, "/api/v1/design-drafts", {
      sourcePublicationId: target.publicationId,
    });
    assertError(response, 404, "not-found");
  };
  await refused(theo, whitepaper);
  await refused(theo, storyDesign);
  await refused(dora, theme);
  await refused(rita, theme);
  await refused(rita, whitepaper);
  await refused(w.owner, note);
  // Nothing written, not even the Personal root a draft would land in.
  assert.deepEqual(await d.writtenCounts(), before);

  const own = await d.draftOf(theo, theme.publicationId);
  assert.equal(own.kind, "theme");
  assert.equal(own.authorId, theo.actor.id);
  assert.equal(own.basePublicationId, theme.publicationId);
  assert.equal(own.sourceVersion, "1.0.0");
  assert.equal(own.currentVersion, "1.0.0");
  const stored = await w.db.query(
    "SELECT title,visibility,owner_id FROM documents WHERE id=$1",
    [own.documentId],
  );
  assert.deepEqual(stored.rows, [
    {
      title: "Corporate (draft)",
      visibility: "private",
      owner_id: theo.actor.id,
    },
  ]);
  assert.equal(
    (await d.draftOf(theo, theme.publicationId, "Next look")).kind,
    "theme",
  );
  assert.equal(
    (await d.draftOf(dora, whitepaper.publicationId)).kind,
    "document-design",
  );
  for (const [target, kind] of [
    [theme, "theme"],
    [whitepaper, "document-design"],
    [storyDesign, "story-template"],
  ])
    assert.equal((await d.draftOf(erin, target.publicationId)).kind, kind);
  assert.equal((await d.writtenCounts()).documents, before.documents + 6);
  // A draft stays with its author until it is submitted.
  assertError(
    await w.get(rita, `/api/v1/documents/${own.documentId}`),
    404,
    "not-found",
  );
});

test("a draft from an earlier version is reviewed against the current one and must pass it", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const theme = await d.theme();
  const first = theme.publicationId;
  d.published(
    await w.approve(
      theo,
      await d.proposal(theo, theme, themeText("1.1.0", "#111111")),
    ),
  );
  const current = await w.record(theme.id);
  assert.notEqual(current.publicationId, first);

  const draft = await d.draftOf(theo, first);
  assert.equal(draft.sourceVersion, "1.0.0");
  assert.equal(draft.currentVersion, "1.1.0");
  assert.equal(draft.basePublicationId, current.publicationId);
  assert.equal(draft.lineage.sourcePublicationId, first);

  // DG-552: its preview says so before it is submitted, and draws the design of no package alone.
  const previewOf = async (documentId) => {
    const read = await w.get(
      theo,
      `/api/v1/design-drafts/${documentId}/preview`,
    );
    assert.equal(read.status, 200, read.body);
    return validateManagedModel("DesignDraftPreview", read.json);
  };
  const early = await previewOf(draft.documentId);
  assert.equal(early.package, null);
  assert.deepEqual(
    [
      early.advice.ok,
      early.advice.currentVersion,
      early.advice.proposedVersion,
    ],
    [false, "1.1.0", "1.0.0"],
  );
  assert.ok(early.advice.problems.length > 0);
  assert.equal(early.designs[0].documentId, theme.id);

  // Left on the earlier version, it is refused at the approval and nothing is published.
  const behind = await d.submit(theo, theme.id, draft.documentId);
  assert.equal(behind.expectedPublicationId, current.publicationId);
  assertError(await w.approve(theo, behind), 422, "validation-failed");
  assert.equal((await w.record(theme.id)).publicationId, current.publicationId);

  // Above the current version, it publishes the text of the draft, whichever it started from.
  const next = await d.draftOf(theo, first);
  await d.saveDraft(theo, next.documentId, themeText("1.2.0", "#222222"));
  const { advice } = await previewOf(next.documentId);
  assert.deepEqual(
    [advice.ok, advice.currentVersion, advice.proposedVersion],
    [true, "1.1.0", "1.2.0"],
    advice.problems.join(" "),
  );
  const approved = d.published(
    await w.approve(theo, await d.submit(theo, theme.id, next.documentId)),
  );
  assert.equal(approved.number, 3);
  const { rows } = await w.db.query(
    "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM publications p JOIN revisions r ON r.id=p.revision_id WHERE p.id=$1",
    [(await w.record(theme.id)).publicationId],
  );
  assert.equal(rows[0].text, themeText("1.2.0", "#222222"));
});

test("a design is proposed and approved twelve times in a row, each from a draft of its latest version", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const theme = await d.theme();
  // Each draft copies the version before it, so every round makes the copy history one level
  // deeper. A request reads that history several times, and the depth limit holds for each read:
  // summed over the request's reads it refused the proposal after a few rounds (429).
  for (let round = 1; round <= 12; round++) {
    const current = await w.record(theme.id);
    const draft = await d.draftOf(theo, current.publicationId);
    await d.saveDraft(
      theo,
      draft.documentId,
      themeText(`1.${round}.0`, `#0080${(16 + round).toString(16)}`),
    );
    const submitted = await w.post(theo, "/api/v1/proposals", {
      targetDocumentId: theme.id,
      submittedDocumentId: draft.documentId,
      submittedRevisionId: (await w.record(draft.documentId)).headRevisionId,
      expectedPublicationId: current.publicationId,
      summary: "Next version",
    });
    assert.equal(
      submitted.status,
      201,
      `round ${round}, submit: ${submitted.body}`,
    );
    const approved = await w.approve(theo, submitted.json);
    assert.equal(
      approved.status,
      201,
      `round ${round}, approve: ${approved.body}`,
    );
    assert.equal(approved.json.number, round + 1);
  }
});

test("DG-328: a draft of a shipped design starts without the build's header, and keeps its author's own comment", async (t) => {
  const d = await designWorld(t);
  const { w, theo, dora } = d;
  // The first lines `starterDesignContent` (scripts/build-managed.mjs) writes, as literals so a
  // revert of the fix fails this test's assertions, not the whole file's import.
  const themeHeader =
    "# Generated by the managed build from src/themes/corporate/corporate-theme.mjs (DG-323); edit that file, not this one.\n";
  const documentHeader =
    "# Generated by the managed build from src/themes/corporate/document-designs.mjs (DG-323); edit that file, not this one.\n";
  const own = "# Our house theme: keep the accent.\n";
  // Without artwork or logos: keeps the drafted text short; the other tests cover pictures.
  const plainTheme = (version, extra = {}) =>
    YAML.stringify({
      ...THEME,
      artwork: undefined,
      logos: undefined,
      version,
      ...extra,
    });
  const sourceText = async (publicationId) =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM publications p JOIN revisions r ON r.id=p.revision_id WHERE p.id=$1",
        [publicationId],
      )
    ).rows[0].text;
  const headText = async (documentId) =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text,r.content_hash,r.valid FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0];

  // Published as the starter seed stores them: the build's header first.
  const shippedTheme = themeHeader + own + plainTheme("1.0.0");
  const theme = await d.design(
    theo,
    "design-themes",
    "theme",
    "Corporate",
    shippedTheme,
  );
  const shippedDocument = documentHeader + whitepaperText("1.0.0");
  const whitepaper = await d.design(
    dora,
    "design-documents",
    "document-design",
    "Whitepaper",
    shippedDocument,
  );
  assert.equal(await sourceText(theme.publicationId), shippedTheme);

  const themeDraft = await d.draftOf(theo, theme.publicationId);
  const themeHead = await headText(themeDraft.documentId);
  assert.equal(themeHead.text, own + plainTheme("1.0.0"));
  assert.equal(themeHead.valid, true);
  const documentDraft = await d.draftOf(dora, whitepaper.publicationId);
  assert.equal(
    (await headText(documentDraft.documentId)).text,
    whitepaperText("1.0.0"),
  );
  assert.equal(documentDraft.sourceVersion, "1.0.0");

  // The published versions keep their text: revisions are never rewritten.
  assert.equal(await sourceText(theme.publicationId), shippedTheme);
  assert.equal(await sourceText(whitepaper.publicationId), shippedDocument);

  // A design that never carried the header is copied exactly, its own leading comment and all.
  const ownTheme = await d.design(
    theo,
    "design-themes",
    "theme",
    "Own",
    own + plainTheme("1.0.0", { theme: "house", label: "House" }),
  );
  const ownDraft = await d.draftOf(theo, ownTheme.publicationId);
  const ownHead = await headText(ownDraft.documentId);
  const ownSource = (
    await w.db.query(
      "SELECT r.content_hash FROM publications p JOIN revisions r ON r.id=p.revision_id WHERE p.id=$1",
      [ownTheme.publicationId],
    )
  ).rows[0];
  assert.ok(ownHead.text.startsWith(own));
  assert.deepEqual(ownHead.content_hash, ownSource.content_hash);

  // The draft is the author's to change and propose like any other.
  await d.saveDraft(theo, themeDraft.documentId, own + plainTheme("1.1.0"));
  d.published(
    await w.approve(
      theo,
      await d.submit(theo, theme.id, themeDraft.documentId),
    ),
  );
  assert.equal(
    await sourceText((await w.record(theme.id)).publicationId),
    own + plainTheme("1.1.0"),
  );
});

test("a non-owner's proposal is reviewed by the section's owners, and never by a reader", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, dora, nick, rita } = d;
  const theme = await d.theme();

  // Nick makes an ordinary copy; a new draft is not his to make.
  assertError(
    await w.post(nick, "/api/v1/design-drafts", {
      sourcePublicationId: theme.publicationId,
    }),
    404,
    "not-found",
  );
  const copy = await w.post(nick, "/api/v1/copies", {
    sourcePublicationId: theme.publicationId,
  });
  assert.equal(copy.status, 201, copy.body);
  await d.saveDraft(nick, copy.json.documentId, themeText("1.1.0", "#123456"));
  const p = await d.submit(nick, theme.id, copy.json.documentId);

  assert.deepEqual((await d.report(nick, p)).viewer, {
    author: true,
    reviewer: false,
    mayApprove: false,
  });
  assert.deepEqual((await d.report(theo, p)).viewer, {
    author: false,
    reviewer: true,
    mayApprove: true,
  });
  assert.deepEqual((await d.report(erin, p)).viewer, {
    author: false,
    reviewer: true,
    mayApprove: true,
  });

  // Whoever may not read the proposal may not read its report either.
  assertError(await d.impact(rita, p), 404, "not-found");
  assertError(await d.impact(dora, p), 404, "not-found");

  assert.ok((await d.reviewable(theo)).includes(p.id));
  assert.ok((await d.reviewable(erin)).includes(p.id));
  assert.ok(!(await d.reviewable(nick)).includes(p.id));
  assert.ok(!(await d.reviewable(rita)).includes(p.id));
  assert.ok(!(await d.reviewable(dora)).includes(p.id));

  // Nobody else approves: not its author, a reader, or another section's owner.
  const untouched = (await w.record(theme.id)).publicationId;
  for (const who of [nick, rita, dora])
    assertError(await d.approveAs(who, p, theo), 404, "not-found");
  assert.equal((await w.record(theme.id)).publicationId, untouched);

  // Theo owns the document of record, which alone makes no reviewer of him once he is no longer
  // a named owner of the section.
  await d.setOwners("design-themes", []);
  assertError(await d.impact(theo, p), 404, "not-found");
  assert.ok(!(await d.reviewable(theo)).includes(p.id));
  assertError(await d.approveAs(theo, p, erin), 404, "not-found");
  assert.equal((await w.record(theme.id)).publicationId, untouched);

  // The administrator still reviews it.
  const approved = d.published(await w.approve(erin, p));
  assert.equal(approved.documentId, theme.id);
  assert.notEqual((await w.record(theme.id)).publicationId, untouched);
});

test("a theme major leaves following designs on the old major and lists them", async (t) => {
  const d = await designWorld(t);
  const { w, theo, dora } = d;
  const theme = await d.theme();
  const f = await d.followers();
  await w.grant(w.brand, theo, "reader");

  const p = await d.proposal(theo, theme, themeText("2.0.0", "#654321"));
  const body = await d.report(theo, p);
  assert.equal(body.step, "major");
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(body.followers).map(([group, value]) => [
        group,
        [value.count, value.stays],
      ]),
    ),
    {
      designs: [0, 2],
      stories: [0, 1],
      documents: [0, 1],
      // Nothing was approved of them, so they have no old version to stay on.
      diagrams: [2, 0],
      illustrations: [1, 0],
    },
  );
  // The samples show what the move would do, though these stay.
  const storySample = body.followers.stories.samples[0];
  assert.equal(storySample.outcome, "stays");
  assert.equal(storySample.current.version, "1.0.0");
  assert.equal(storySample.proposed.version, "2.0.0");
  assert.notEqual(storySample.current.look, storySample.proposed.look);

  const listed = [
    [f.template.id, "story-template", "House brand"],
    [f.whitepaper.id, "document-design", "Whitepaper"],
    [f.story.id, "story", "Deck"],
    [f.note.id, "doc", "Note"],
  ];
  const sorted = (rows) => rows.map((row) => JSON.stringify(row)).sort();
  assert.equal(body.staysOnOldMajor.total, 4);
  assert.equal(body.staysOnOldMajor.complete, true);
  assert.deepEqual(
    sorted(
      body.staysOnOldMajor.items.map((item) => {
        assert.equal(item.version, "1.0.0");
        return [item.documentId, item.kind, item.title];
      }),
    ),
    sorted(listed),
  );
  // Designs first.
  assert.deepEqual(
    body.staysOnOldMajor.items
      .slice(0, 2)
      .map((item) => item.kind)
      .sort(),
    ["document-design", "story-template"],
  );

  const approved = d.published(await w.approve(theo, p));
  const migration = validateManagedModel(
    "DesignMigrationReport",
    approved.designMigrationReport,
  );
  assert.equal(migration.kind, "theme");
  assert.equal(migration.name, "corporate");
  assert.equal(migration.version, "2.0.0");
  assert.equal(migration.previousVersion, "1.0.0");
  assert.equal(migration.complete, true);
  assert.deepEqual(
    [migration.follows, migration.stays, migration.pinned],
    [3, 4, 0],
  );
  assert.deepEqual(
    sorted(
      migration.followers
        .filter((follower) => follower.stays)
        .map((follower) => [
          follower.documentId,
          follower.kind,
          follower.title,
        ]),
    ),
    sorted(listed),
  );

  // Live, the designs and what goes through them stay on the old major until approved again.
  for (const key of ["template", "whitepaper", "story", "note"]) {
    const live = await d.view(f[key].publicationId, "live");
    assert.equal(live.theme.version, "1.0.0", key);
    const link = live.chain.find((entry) => entry.layer === "theme");
    assert.equal(link.rule, "same-major", key);
    assert.equal(link.heldBack, "2.0.0", key);
    assert.doesNotMatch(JSON.stringify(live.effective), /#654321/i, key);
  }

  // Each owner hears of the major once per document they own, naming the kind.
  const told = await d.ofKind(w.author, "theme");
  const inbox = told.map((entry) => {
    assert.equal(entry.event, "template-migration");
    assert.equal(entry.template.version, "2.0.0");
    assert.equal(entry.template.step, "major");
    assert.equal(entry.migration.slides, 0);
    return entry.document.documentId;
  });
  // And hears what happened to it: the words in the inbox come from this, per document.
  const outcomeOf = (entries, doc) =>
    entries.find((entry) => entry.document.documentId === doc.id)?.migration
      .outcome;
  for (const key of ["template", "story", "note"])
    assert.equal(outcomeOf(told, f[key]), "stays", key);
  for (const key of ["diagram", "illustration"])
    assert.equal(outcomeOf(told, f[key]), "follows", key);
  assert.deepEqual(
    inbox.sort(),
    [
      f.template.id,
      f.story.id,
      f.note.id,
      f.diagram.id,
      f.illustration.id,
    ].sort(),
  );
  assert.deepEqual(
    (await d.ofKind(dora, "theme")).map((entry) => entry.document.documentId),
    [f.whitepaper.id],
  );
  assert.equal(outcomeOf(await d.ofKind(dora, "theme"), f.whitepaper), "stays");
  assert.deepEqual(
    (await d.ofKind(w.stranger, "theme")).map(
      (entry) => entry.document.documentId,
    ),
    [f.secret.id],
  );
  assert.equal(
    outcomeOf(await d.ofKind(w.stranger, "theme"), f.secret),
    "follows",
  );
});

test("on a major, what was approved stays and what never was takes it, whatever its kind", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const theme = await d.theme();
  await w.grant(w.brand, theo, "reader");
  const sketch =
    'diagram: "1"\ntheme: corporate\nnodes:\n  - id: a\nedges: []\n';
  const approvedDiagram = (
    await w.content.create({
      actor: w.author.actor,
      input: {
        folderId: w.brand.id,
        title: "Approved sketch",
        kind: "diagram",
        yaml: sketch,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  d.published(
    await w.approve(w.owner, await w.propose(w.author, approvedDiagram.id)),
  );
  const approved = await w.record(approvedDiagram.id);
  const free = await d.unpublished(w.author, w.brand, "Free sketch", sketch);

  const p = await d.proposal(theo, theme, themeText("2.0.0", "#654321"));
  const body = await d.report(theo, p);
  assert.deepEqual(
    [body.followers.diagrams.count, body.followers.diagrams.stays],
    [1, 1],
  );
  d.published(await w.approve(theo, p));

  // The approved diagram draws what it was approved on, and is held back from the major.
  const live = await d.view(approved.publicationId, "live");
  assert.equal(live.theme.version, "1.0.0");
  const link = live.chain.find((entry) => entry.layer === "theme");
  assert.equal(link.rule, "same-major");
  assert.equal(link.heldBack, "2.0.0");

  const told = await d.ofKind(w.author, "theme");
  const outcome = (id) =>
    told.find((entry) => entry.document.documentId === id)?.migration.outcome;
  assert.equal(outcome(approved.id), "stays");
  assert.equal(outcome(free.id), "follows");
});

test("a document design's report shows five documents under both versions, and tells its followers", async (t) => {
  const d = await designWorld(t);
  const { w, dora } = d;
  await d.theme();
  const whitepaper = await d.whitepaper();
  const docs = [];
  for (let i = 0; i < 6; i++) docs.push(await d.publishedDoc(`Note ${i}`));
  const pinned = await d.publishedDoc("Pinned", "design-version: 1.0.0\n");
  await w.grant(w.brand, dora, "reader");

  const p = await d.proposal(dora, whitepaper, whitepaperText("1.1.0"));
  const body = await d.report(dora, p);
  assert.equal(body.kind, "document-design");
  assert.equal(body.name, "whitepaper");
  assert.equal(body.step, "minor");
  assert.deepEqual(Object.keys(body.followers), ["documents"]);
  const group = body.followers.documents;
  assert.deepEqual(
    [group.count, group.stays, group.pinned, group.complete],
    [6, 0, 1, true],
  );
  assert.equal(group.samples.length, 5);
  for (const sample of group.samples) {
    assert.ok(docs.some((doc) => doc.id === sample.documentId));
    assert.equal(sample.kind, "doc");
    assert.equal(sample.outcome, "follows");
    assert.equal(sample.current.version, "1.0.0");
    assert.equal(sample.proposed.version, "1.1.0");
    assert.ok(sample.publicationId);
    assert.ok(sample.revisionId);
  }
  assert.equal(body.manifests.current.version, "1.0.0");
  assert.equal(body.manifests.proposed.version, "1.1.0");
  assert.deepEqual(body.contrastDrops, []);

  d.published(await w.approve(dora, p));
  const minor = await d.ofKind(w.author, "document-design");
  assert.equal(minor.length, 7);
  for (const entry of minor) {
    assert.equal(entry.event, "template-published");
    assert.equal(entry.template.version, "1.1.0");
    assert.equal(entry.template.step, "minor");
  }
  assert.ok(
    minor.some((entry) => entry.document.documentId === pinned.id),
    "a pin on a lower version hears of it",
  );

  // A major: they stay, are listed, and each hears what stays.
  const current = await w.record(whitepaper.id);
  const majorProposal = await d.proposal(
    dora,
    current,
    whitepaperText("2.0.0"),
  );
  const major = await d.report(dora, majorProposal);
  assert.equal(major.step, "major");
  assert.equal(major.followers.documents.stays, 6);
  assert.equal(major.staysOnOldMajor.total, 6);
  const approved = d.published(await w.approve(dora, majorProposal));
  const migration = approved.designMigrationReport;
  assert.deepEqual(
    [migration.kind, migration.follows, migration.stays, migration.pinned],
    ["document-design", 0, 6, 1],
  );
  const after = await d.ofKind(w.author, "document-design");
  const moved = after.filter((entry) => entry.event === "template-migration");
  assert.equal(moved.length, 6);
  for (const entry of moved) assert.equal(entry.template.version, "2.0.0");
  const live = await d.view(docs[0].publicationId, "live");
  assert.equal(live.design.version, "1.1.0");
});

test("a theme proposal lists every contrast pair it takes below its threshold", async (t) => {
  const d = await designWorld(t);
  const { theo } = d;
  const theme = await d.theme();
  const clean = await d.proposal(theo, theme, themeText("1.1.0", "#009845"));
  assert.deepEqual((await d.report(theo, clean)).contrastDrops, []);

  const p = await d.proposal(
    theo,
    theme,
    themeText("1.2.0", "#009845", { ink: "#DDDDDD" }),
  );
  const { contrastDrops } = await d.report(theo, p);
  const drop = contrastDrops.find(
    (entry) => entry.role === "brand.ink" && entry.scheme === "light",
  );
  assert.ok(drop, JSON.stringify(contrastDrops));
  assert.equal(drop.on, "brand.surface");
  assert.ok(drop.currentRatio >= drop.threshold);
  assert.ok(drop.proposedRatio < drop.threshold);
});

/** DG-327: New theme's request: a new theme's name and label in place of a version. */
const newTheme = (w, who, name, label = "Acme") =>
  w.post(who, "/api/v1/design-drafts", { newTheme: { name, label } });
/** The proposal of a Personal document into Design › Themes, as a new document. */
const intoThemes = async (d, who, documentId) => {
  const draft = await d.w.record(documentId);
  return d.w.review.submit({
    actor: who.actor,
    input: {
      targetFolderId: d.sections["design-themes"].id,
      submittedDocumentId: documentId,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: null,
      summary: "A new theme",
    },
    requestId: randomUUID(),
  });
};
const headText = async (w, documentId) =>
  (
    await w.db.query(
      "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [documentId],
    )
  ).rows[0].text;

test("New theme starts an unlinked draft with a free name, for whoever may change Themes only", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, dora, rita } = d;
  const theme = await d.theme();

  const before = await d.writtenCounts();
  // No permission: the same 404 as a draft of a design one may not change, and nothing written.
  for (const who of [dora, rita])
    assertError(await newTheme(w, who, "acme"), 404, "not-found");
  // Never both a version and a new theme; a name that is no theme id.
  assertError(
    await w.post(theo, "/api/v1/design-drafts", {
      sourcePublicationId: theme.publicationId,
      newTheme: { name: "acme", label: "Acme" },
    }),
    400,
    "invalid-request",
  );
  for (const name of ["Acme", "1acme", "acme brand", ""])
    assertError(await newTheme(w, theo, name), 400, "invalid-request");
  assertError(await newTheme(w, theo, "acme", "   "), 400, "invalid-request");
  // A name a published theme uses, or a reserved one.
  const corporate = await newTheme(w, theo, "corporate");
  assertError(corporate, 409, "conflict");
  assert.equal(
    corporate.json.error,
    "Another theme already uses the name corporate. Choose another name.",
  );
  // `base` and every name the active organization pack reserves.
  for (const name of ["base", ...packReservedThemeNames])
    assertError(await newTheme(w, theo, name), 409, "conflict");
  assert.deepEqual(await d.writtenCounts(), before);

  const response = await newTheme(w, theo, "acme", "Acme: brand");
  assert.equal(response.status, 201, response.body);
  const draft = validateManagedModel("DesignDraft", response.json);
  assert.deepEqual(
    { ...draft, id: null, documentId: null },
    {
      id: null,
      documentId: null,
      authorId: theo.actor.id,
      lineage: null,
      kind: "theme",
      basePublicationId: null,
      sourceVersion: null,
      currentVersion: null,
      packageDraftId: null,
    },
  );
  assert.equal(draft.id, draft.documentId);
  const { rows } = await w.db.query(
    "SELECT d.title,d.visibility,d.owner_id,o.source_document_id,d.publication_id,f.personal_owner_id FROM documents d JOIN folders f ON f.id=d.folder_id LEFT JOIN copy_origins o ON o.document_id=d.id WHERE d.id=$1",
    [draft.documentId],
  );
  assert.deepEqual(rows, [
    {
      title: "Acme: brand",
      visibility: "shared",
      owner_id: theo.actor.id,
      source_document_id: null,
      publication_id: null,
      // Theo's Personal root.
      personal_owner_id: theo.actor.id,
    },
  ]);
  assert.equal(
    await headText(w, draft.documentId),
    'theme: acme\nversion: 1.0.0\nextends: base\nlabel: "Acme: brand"\n',
  );
  // It stays with its author until it is proposed.
  assertError(
    await w.get(rita, `/api/v1/documents/${draft.documentId}`),
    404,
    "not-found",
  );
  // A drafted name is taken too, for the administrator as well.
  assertError(await newTheme(w, erin, "acme"), 409, "conflict");
  assert.equal((await newTheme(w, erin, "acme-two")).status, 201);
});

test("a new theme's proposal goes into Themes, and its approval publishes a new theme at 1.0.0", async (t) => {
  const d = await designWorld(t);
  const { w, theo, rita } = d;
  const theme = await d.theme();
  const corporate = await w.record(theme.id);

  const created = await newTheme(w, theo, "acme", "Acme");
  assert.equal(created.status, 201, created.body);
  const draftId = created.json.documentId;
  await d.saveDraft(
    theo,
    draftId,
    'theme: acme\nversion: 1.0.0\nextends: base\nlabel: Acme\nbrand:\n  accent: "#123456"\n',
  );
  // In place it is never proposed: a theme is published in Design › Themes alone, so the draft
  // would otherwise publish a theme in its author's Personal area with nobody's review.
  await assert.rejects(d.submit(theo, draftId, draftId), {
    code: "invalid-input",
  });
  const p = await intoThemes(d, theo, draftId);
  assert.equal(p.targetFolderId, d.sections["design-themes"].id);
  // A reader of the area reviews nothing.
  assertError(await d.approveAs(rita, p, theo), 404, "not-found");
  // DG-552: a design nobody published yet has a preview as well.
  const previewed = await w.get(
    theo,
    `/api/v1/proposals/${p.id}/design-preview`,
  );
  assert.equal(previewed.status, 200, previewed.body);
  const { designs, themes } = validateManagedModel(
    "DesignPreview",
    previewed.json,
  );
  assert.deepEqual(
    designs.map((one) => [one.name, one.change, one.previousVersion]),
    [["acme", "added", null]],
  );
  assert.equal(
    themes[0].theme.effective.light.roles["brand.accent"],
    "#123456",
  );

  const approved = d.published(await w.approve(theo, p));
  assert.equal(approved.number, 1);
  assert.notEqual(approved.documentId, theme.id);
  const { rows } = await w.db.query(
    "SELECT d.folder_id,d.kind,d.title,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
    [approved.documentId],
  );
  assert.deepEqual(rows, [
    {
      folder_id: d.sections["design-themes"].id,
      kind: "theme",
      title: "Acme",
      text: 'theme: acme\nversion: 1.0.0\nextends: base\nlabel: Acme\nbrand:\n  accent: "#123456"\n',
    },
  ]);
  // Every other theme is as it was: Corporate keeps its publication and its text.
  const after = await w.record(theme.id);
  assert.equal(after.publicationId, corporate.publicationId);
  assert.equal(after.headRevisionId, corporate.headRevisionId);
  // The published name is taken now.
  assertError(await newTheme(w, theo, "acme"), 409, "conflict");
});

test("an approval never renames a published theme", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const theme = await d.theme();
  const before = await w.record(theme.id);
  // A major, so only the name tells it apart from an approvable change.
  const p = await d.proposal(
    theo,
    theme,
    YAML.stringify({ ...THEME, theme: "renamed", version: "2.0.0" }),
  );
  const refused = await w.approve(theo, p);
  assertError(refused, 422, "validation-failed");
  assert.match(refused.json.error, /a new version cannot rename it/);
  assert.equal((await w.record(theme.id)).publicationId, before.publicationId);
  const { rows } = await w.db.query(
    "SELECT count(*)::int AS n FROM publications p JOIN revisions r ON r.id=p.revision_id WHERE convert_from(r.source_bytes,'UTF8') LIKE '%theme: renamed%'",
  );
  assert.equal(rows[0].n, 0);
});

/**
 * DG-420: the administrator's MCP design tools over the composed adapters (the route's own
 * wiring: every revision an MCP tool writes is stored with kind "mcp"), so the policy, the
 * design draft, the save, its audit and the approval are the real ones.
 */
function designMcp(d) {
  const deps = d.w.dependencies;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: {
        ...deps.writes,
        saveRevision: (args) =>
          deps.writes.saveRevision({ ...args, revisionKind: "mcp" }),
      },
      copies: deps.copies,
      proposals: deps.proposals,
      admin: deps.admin,
    }),
  });
  return async (who, name, args, requestId = randomUUID()) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: 1024,
        requestId,
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      isError: response.result.isError === true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
}

test("DG-420: the administrator reads and changes a theme over MCP through a draft and a review, and nobody else sees it", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, rita } = d;
  const mcp = designMcp(d);
  const theme = await d.theme();
  const before = await w.record(theme.id);

  const read = await mcp(erin, "theme_read", { documentId: theme.id });
  assert.equal(read.isError, false, JSON.stringify(read.value));
  assert.equal(read.value.kind, "theme");
  assert.equal(read.value.name, "corporate");
  assert.equal(read.value.version, "1.0.0");
  assert.equal(read.value.text, themeText("1.0.0", "#009845"));
  assert.equal(read.value.revisionId, before.headRevisionId);
  assert.equal(read.value.publicationId, before.publicationId);
  assert.equal(read.value.draft, false);
  // A theme is not a story template.
  const otherKind = await mcp(erin, "story_template_read", {
    documentId: theme.id,
  });
  assert.equal(otherKind.isError, true);
  assert.equal(otherKind.value.code, "not-found");

  // Theo owns Themes and Rita reads the area: neither is an administrator, and both get what an
  // unknown id gets, for the read and the write alike.
  const strip = ({ requestId: _requestId, ...rest }) => rest;
  const unknown = await mcp(erin, "theme_read", { documentId: randomUUID() });
  assert.equal(unknown.value.code, "not-found");
  for (const who of [theo, rita]) {
    for (const [name, args] of [
      ["theme_read", { documentId: theme.id }],
      [
        "theme_write",
        {
          documentId: theme.id,
          expectedRevision: before.headRevisionId,
          text: themeText("1.1.0", "#123456"),
        },
      ],
    ]) {
      const refused = await mcp(who, name, args);
      assert.equal(refused.isError, true, name);
      assert.deepEqual(strip(refused.value), strip(unknown.value), name);
    }
  }

  const counts = await d.writtenCounts();
  const revisions = async () =>
    (await w.db.query("SELECT count(*)::int AS n FROM revisions")).rows[0].n;
  const revisionCount = await revisions();
  // A stale expectedRevision: conflict, nothing written.
  const stale = await mcp(erin, "theme_write", {
    documentId: theme.id,
    expectedRevision: randomUUID(),
    text: themeText("1.1.0", "#123456"),
  });
  assert.equal(stale.isError, true);
  assert.equal(stale.value.code, "conflict");
  // A text the theme save refuses: its diagnostics, nothing written.
  const invalid = await mcp(erin, "theme_write", {
    documentId: theme.id,
    expectedRevision: before.headRevisionId,
    text: "theme: corporate\nversion: 1.1.0\nbrand: 7\n",
  });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.value.code, "validation-failed");
  assert.equal(invalid.value.valid, false);
  assert.ok(invalid.value.diagnosticCount > 0, JSON.stringify(invalid.value));
  assert.deepEqual(await d.writtenCounts(), counts);
  assert.equal(await revisions(), revisionCount);

  // The change: a private draft of the theme in Erin's Personal area, the theme unchanged.
  const requestId = randomUUID();
  const next = themeText("1.1.0", "#123456");
  const written = await mcp(
    erin,
    "theme_write",
    {
      documentId: theme.id,
      expectedRevision: before.headRevisionId,
      text: next,
      summary: "Accent",
    },
    requestId,
  );
  assert.equal(written.isError, false, JSON.stringify(written.value));
  assert.equal(written.value.draft.created, true);
  assert.equal(written.value.draft.basePublicationId, before.publicationId);
  assert.equal(written.value.draft.sourceVersion, "1.0.0");
  assert.equal(written.value.name, "corporate");
  assert.equal(written.value.version, "1.1.0");
  const draftId = written.value.draft.documentId;
  assert.notEqual(draftId, theme.id);
  const { rows: stored } = await w.db.query(
    "SELECT d.kind,d.visibility,d.owner_id,r.revision_kind,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
    [draftId],
  );
  assert.deepEqual(stored, [
    {
      kind: "theme",
      visibility: "private",
      owner_id: erin.actor.id,
      revision_kind: "mcp",
      text: next,
    },
  ]);
  assert.equal(stored.length, 1);
  const after = await w.record(theme.id);
  assert.equal(after.headRevisionId, before.headRevisionId);
  assert.equal(after.publicationId, before.publicationId);
  // Audited as the editor's draft and save are: the draft's creation and the revision's save,
  // both Erin's, under the one audit request id the protocol gives the write (never the
  // transport's request id), which the draft's own rows carry.
  const { rows: audit } = await w.db.query(
    "SELECT action,actor_id FROM audit WHERE request_id IN (SELECT request_id FROM audit WHERE resource_id=$1) ORDER BY created_at",
    [draftId],
  );
  assert.ok(audit.length >= 2, JSON.stringify(audit));
  for (const action of ["copy.create", "document.write"])
    assert.ok(
      audit.some((row) => row.action === action),
      JSON.stringify(audit),
    );
  assert.ok(audit.every((row) => row.actor_id === erin.actor.id));

  // Her own draft: read as a draft, written in place.
  const draftRead = await mcp(erin, "theme_read", { documentId: draftId });
  assert.equal(draftRead.value.draft, true);
  assert.equal(draftRead.value.version, "1.1.0");
  const again = await mcp(erin, "theme_write", {
    documentId: draftId,
    expectedRevision: draftRead.value.revisionId,
    text: themeText("1.1.0", "#234567"),
  });
  assert.equal(again.isError, false, JSON.stringify(again.value));
  assert.equal(again.value.draft.created, false);
  assert.equal(again.value.draft.documentId, draftId);

  // Proposed and approved as any design draft is: the theme moves to 1.1.0.
  const p = await d.submit(erin, theme.id, draftId);
  d.published(await w.approve(erin, p));
  const approved = await mcp(erin, "theme_read", { documentId: theme.id });
  assert.equal(approved.value.version, "1.1.0");
  assert.notEqual(approved.value.publicationId, before.publicationId);
});

test("DG-420: the administrator changes a story template over MCP through a draft", async (t) => {
  const d = await designWorld(t);
  const { w, erin } = d;
  const mcp = designMcp(d);
  await d.theme();
  const storyDesign = await d.design(
    erin,
    "design-stories",
    "story-template",
    "House brand",
    w.manifest("1.0.0", (m) => {
      m.theme = "corporate";
    }),
  );
  const read = await mcp(erin, "story_template_read", {
    documentId: storyDesign.id,
  });
  assert.equal(read.isError, false, JSON.stringify(read.value));
  assert.equal(read.value.version, "1.0.0");
  assert.equal(read.value.publicationId, storyDesign.publicationId);
  const next = w.manifest("1.1.0", (m) => {
    m.theme = "corporate";
  });
  const written = await mcp(erin, "story_template_write", {
    documentId: storyDesign.id,
    expectedRevision: read.value.revisionId,
    text: next,
  });
  assert.equal(written.isError, false, JSON.stringify(written.value));
  assert.equal(written.value.draft.created, true);
  assert.equal(written.value.version, "1.1.0");
  const { rows } = await w.db.query(
    "SELECT d.kind,d.visibility,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
    [written.value.draft.documentId],
  );
  assert.deepEqual(rows, [
    { kind: "story-template", visibility: "private", text: next },
  ]);
  assert.equal(
    (await w.record(storyDesign.id)).headRevisionId,
    storyDesign.headRevisionId,
  );
});

test("New document design is independent, permission guarded, unique and never changes defaults", async (t) => {
  const d = await designWorld(t);
  const { w, erin, theo, dora, rita } = d;
  const create = (who, name, family = "basic") =>
    w.post(who, "/api/v1/design-drafts", {
      newDocumentDesign: { name, label: "Basic: A4", family },
    });
  const before = await d.writtenCounts();
  for (const who of [theo, rita])
    assertError(await create(who, "basic-a4"), 404, "not-found");
  for (const name of ["plain", "whitepaper"])
    assertError(await create(dora, name), 409, "conflict");
  assert.deepEqual(await d.writtenCounts(), before);
  const defaults = await w.db.query("SELECT * FROM design_defaults");
  const response = await create(dora, "basic-a4");
  assert.equal(response.status, 201, response.body);
  const draft = response.json;
  assert.equal(draft.kind, "document-design");
  for (const key of [
    "lineage",
    "basePublicationId",
    "sourceVersion",
    "currentVersion",
  ])
    assert.equal(draft[key], null);
  assert.deepEqual(YAML.parse(await headText(w, draft.documentId)), {
    design: "basic-a4",
    version: "1.0.0",
    theme: "base",
    family: "basic",
    label: "Basic: A4",
  });
  const { rows } = await w.db.query(
    "SELECT d.publication_id,f.personal_owner_id,o.source_document_id FROM documents d JOIN folders f ON f.id=d.folder_id LEFT JOIN copy_origins o ON o.document_id=d.id WHERE d.id=$1",
    [draft.documentId],
  );
  assert.deepEqual(rows, [
    {
      publication_id: null,
      personal_owner_id: dora.actor.id,
      source_document_id: null,
    },
  ]);
  assertError(
    await w.get(rita, `/api/v1/documents/${draft.documentId}`),
    404,
    "not-found",
  );
  assertError(await create(erin, "basic-a4"), 409, "conflict");
  assert.equal((await create(erin, "basic-a4-admin", "plain")).status, 201);
  assert.deepEqual(
    (await w.db.query("SELECT * FROM design_defaults")).rows,
    defaults.rows,
  );
});

test("an independent Basic document design can be proposed and published without replacing another design", async (t) => {
  const d = await designWorld(t);
  const { w, dora, rita } = d;
  await d.theme();
  const existing = await d.whitepaper();
  const defaults = (await w.db.query("SELECT * FROM design_defaults")).rows;
  const created = await w.post(dora, "/api/v1/design-drafts", {
    newDocumentDesign: {
      name: "independent-basic",
      label: "Independent Basic",
      family: "basic",
    },
  });
  assert.equal(created.status, 201, created.body);
  const draftId = created.json.documentId;
  const draft = await w.record(draftId);
  await assert.rejects(d.submit(dora, draftId, draftId), {
    code: "invalid-input",
  });
  const proposal = await w.review.submit({
    actor: dora.actor,
    input: {
      targetFolderId: d.sections["design-documents"].id,
      submittedDocumentId: draftId,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: null,
      summary: "Publish an independent Basic design",
    },
    requestId: randomUUID(),
  });
  assert.equal(proposal.targetFolderId, d.sections["design-documents"].id);
  assertError(await d.approveAs(rita, proposal, dora), 404, "not-found");
  const publication = d.published(await w.approve(dora, proposal));
  assert.equal(publication.number, 1);
  assert.notEqual(publication.documentId, existing.id);
  const published = await w.record(publication.documentId);
  assert.equal(published.folderId, d.sections["design-documents"].id);
  assert.equal(published.kind, "document-design");
  assert.deepEqual(YAML.parse(await headText(w, publication.documentId)), {
    design: "independent-basic",
    version: "1.0.0",
    theme: "base",
    family: "basic",
    label: "Independent Basic",
  });
  assert.equal(
    (await w.record(existing.id)).publicationId,
    existing.publicationId,
  );
  assert.equal(
    (await w.record(existing.id)).headRevisionId,
    existing.headRevisionId,
  );
  assert.deepEqual(
    (await w.db.query("SELECT * FROM design_defaults")).rows,
    defaults,
  );
});

test("independent document design names remain unique for quoted, flow and escaped YAML", async (t) => {
  const d = await designWorld(t);
  const { w, dora } = d;
  const create = (name) =>
    w.post(dora, "/api/v1/design-drafts", {
      newDocumentDesign: { name, label: "Campaign Basic", family: "basic" },
    });
  for (const [name, declaration] of [
    ["campaign-quoted", '"design": campaign-quoted'],
    [
      "campaign-flow",
      "{design: campaign-flow, version: 1.0.0, theme: base, family: basic}",
    ],
    ["campaign-escaped", String.raw`design: "campaign-\x65scaped"`],
  ]) {
    const created = await create(name);
    assert.equal(created.status, 201, created.body);
    const source = declaration.startsWith("{")
      ? declaration
      : `${declaration}\nversion: 1.0.0\ntheme: base\nfamily: basic\n`;
    await d.saveDraft(dora, created.json.documentId, source);
    assert.equal(
      YAML.parse(await headText(w, created.json.documentId)).design,
      name,
    );
    const before = await d.writtenCounts();
    assertError(await create(name), 409, "conflict");
    assert.deepEqual(await d.writtenCounts(), before);
  }
});

test("DG-571: a Basic design's print roles written over MCP validate and are stored as written", async (t) => {
  const d = await designWorld(t);
  const { w, dora } = d;
  const mcp = designMcp(d);
  const created = await w.post(dora, "/api/v1/design-drafts", {
    newDocumentDesign: {
      name: "print-roles",
      label: "Print roles",
      family: "basic",
    },
  });
  assert.equal(created.status, 201, created.body);
  const documentId = created.json.documentId;
  const roles = [
    "design: print-roles",
    "version: 1.0.0",
    "theme: base",
    "family: basic",
    "label: Print roles",
    "# A neutral line, not any organization's text.",
    'cover-line: "Draft for review"',
    "layout:",
    "  descriptor-weight: semibold",
    "  descriptor-colour: accent",
    "  contents-row-weight: medium",
    "  contents-row-colour: muted",
    "  light-aside: border",
    "  light-aside-stroke: rule",
    "  cover-title-top: 180",
    "  cover-title-width: 320",
    "",
  ].join("\n");
  const write = async (yaml) => {
    const read = await mcp(dora, "diagram_read", { documentId });
    assert.equal(read.isError, false, JSON.stringify(read.value));
    return mcp(dora, "diagram_write", {
      documentId,
      etag: read.value.etag,
      expectedRevisionId: read.value.revision.id,
      yaml,
      schemaVersion: "1",
    });
  };
  const written = await write(roles);
  assert.equal(written.isError, false, JSON.stringify(written.value));
  assert.equal(await headText(w, documentId), roles);
  const head = (await w.record(documentId)).headRevisionId;
  for (const invalid of [
    roles.replace("descriptor-colour: accent", "descriptor-colour: red"),
    roles.replace("light-aside: border", "light-aside: dashed"),
    roles.replace("cover-title-width: 320", "cover-title-width: 900"),
    roles.replace('"Draft for review"', '"two\\nlines"'),
  ]) {
    const refused = await write(invalid);
    assert.equal(refused.isError, true, invalid);
    assert.equal(
      refused.value.code,
      "validation-failed",
      JSON.stringify(refused.value),
    );
    assert.equal((await w.record(documentId)).headRevisionId, head);
    assert.equal(await headText(w, documentId), roles);
  }
});

/**
 * DG-570: what Theo sees of his design drafts, over HTTP and over MCP, and the Trash commands.
 * `drafts` are the design drafts the answers are checked for.
 */
function draftLists(d) {
  const { w } = d;
  const deps = w.dependencies;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      deletions: deps.deletions,
      proposals: deps.proposals,
      // The document tools (`find` among them), as composition passes them.
      references: deps.references,
    }),
  });
  const mcp = async (who, name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: 1024,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      isError: response.result.isError === true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const ids = (items) => items.map((item) => item.id);
  /** The person's private documents over HTTP, in their Personal root or all. */
  const listed = async (who, folderId) => {
    const page = await w.get(
      who,
      `/api/v1/documents?view=mine&limit=100${folderId ? `&folderId=${folderId}` : ""}`,
    );
    assert.equal(page.status, 200, page.body);
    return ids(page.json.items);
  };
  const searched = async (who, query) => {
    const page = await w.get(
      who,
      `/api/v1/search?query=${encodeURIComponent(query)}&kinds=theme&limit=50`,
    );
    assert.equal(page.status, 200, page.body);
    return ids(page.json.items);
  };
  const found = async (who, query) => {
    const answer = await mcp(who, "find", {
      verb: "search",
      kind: "theme",
      query,
    });
    assert.equal(answer.isError, false, JSON.stringify(answer.value));
    return ids(answer.value.items);
  };
  const folderListed = async (who, folderId) => {
    const answer = await mcp(who, "document_list", {
      view: "mine",
      folderId,
      limit: 100,
    });
    assert.equal(answer.isError, false, JSON.stringify(answer.value));
    return ids(answer.value.items);
  };
  const etag = (record) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id: record.id,
      version: record.version,
    });
  const trash = async (who, documentId) =>
    call(w.port, `/api/v1/documents/${documentId}`, {
      method: "DELETE",
      headers: w.headers(who, {
        "If-Match": etag(await w.record(documentId)),
      }),
    });
  /** Trashes `documentId` and restores it, both answered as success. */
  const trashAndRestore = async (who, documentId) => {
    const removed = await trash(who, documentId);
    assert.equal(removed.status, 204, removed.body);
    const restored = await call(
      w.port,
      `/api/v1/documents/${documentId}/restore-deleted`,
      {
        method: "POST",
        headers: w.headers(who, {
          "Content-Type": "application/json",
          "If-Match": removed.headers.etag,
        }),
        body: "{}",
      },
    );
    assert.equal(restored.status, 200, restored.body);
  };
  const decide = async (who, proposalId, decision) => {
    const current = await w.get(who, `/api/v1/proposals/${proposalId}`);
    assert.equal(current.status, 200, current.body);
    const answer = await call(
      w.port,
      `/api/v1/proposals/${proposalId}/decision`,
      {
        method: "POST",
        headers: w.headers(who, {
          "Content-Type": "application/json",
          "If-Match": current.headers.etag,
        }),
        body: JSON.stringify({ decision, comment: "Decided." }),
      },
    );
    assert.equal(answer.status, 200, answer.body);
    return answer.json;
  };
  return {
    mcp,
    listed,
    searched,
    found,
    folderListed,
    etag,
    trash,
    trashAndRestore,
    decide,
  };
}

test("DG-570 H1: an approved design draft leaves its author's list and search, still opens, and comes back when edited", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const l = draftLists(d);
  const theme = await d.theme();
  const drafts = [];
  const inLists = async (root) => {
    const [mine, inRoot, viaMcp, search, find] = await Promise.all([
      l.listed(theo),
      l.listed(theo, root),
      l.folderListed(theo, root),
      l.searched(theo, "Corporate"),
      l.found(theo, "Corporate"),
    ]);
    // H4: MCP answers what HTTP answers.
    assert.deepEqual(viaMcp, inRoot);
    const of = (list) => drafts.filter((id) => list.includes(id));
    assert.deepEqual(of(find), of(search));
    assert.ok(search.includes(theme.id) && find.includes(theme.id));
    return { mine: of(mine), root: of(inRoot), search: of(search) };
  };
  for (let round = 1; round <= 3; round++) {
    const current = await w.record(theme.id);
    const draft = await d.draftOf(theo, current.publicationId);
    drafts.push(draft.documentId);
    await d.saveDraft(
      theo,
      draft.documentId,
      themeText(`1.${round}.0`, `#00808${round}`),
    );
    const root = (await w.record(draft.documentId)).folderId;
    const submitted = await d.submit(theo, theme.id, draft.documentId);
    // Proposed and not yet approved, the draft is listed and found.
    const open = await inLists(root);
    assert.deepEqual(open.mine, [draft.documentId], `round ${round}`);
    assert.deepEqual(open.root, [draft.documentId], `round ${round}`);
    assert.deepEqual(open.search, [draft.documentId], `round ${round}`);
    const approved = await w.approve(theo, submitted);
    assert.equal(approved.status, 201, approved.body);
    const after = await inLists(root);
    assert.deepEqual(
      after,
      { mine: [], root: [], search: [] },
      `round ${round}`,
    );
  }
  // Each proposal still reads its draft, and the draft opens by id.
  for (const documentId of drafts) {
    const opened = await w.get(theo, `/api/v1/documents/${documentId}`);
    assert.equal(opened.status, 200, opened.body);
  }
  const proposals = (
    await w.db.query(
      "SELECT id,submitted_document_id,submitted_revision_id FROM proposals WHERE submitted_document_id=ANY($1::uuid[]) AND status='approved' ORDER BY created_at",
      [drafts],
    )
  ).rows;
  assert.deepEqual(
    proposals.map((p) => p.submitted_document_id),
    drafts,
  );
  for (const p of proposals) {
    const read = await w.get(theo, `/api/v1/proposals/${p.id}`);
    assert.equal(read.status, 200, read.body);
    assert.equal(read.json.status, "approved");
    assert.equal(read.json.submittedRevisionId, p.submitted_revision_id);
    const submitted = await w.get(
      theo,
      `/api/v1/documents/${p.submitted_document_id}/revisions/${p.submitted_revision_id}`,
    );
    assert.equal(submitted.status, 200, submitted.body);
  }
  // An approved draft edited again is a draft again.
  const last = drafts[2];
  await d.saveDraft(theo, last, themeText("1.4.0", "#008090"));
  const root = (await w.record(last)).folderId;
  const edited = await inLists(root);
  assert.deepEqual(edited, { mine: [last], root: [last], search: [last] });
});

test("DG-570 H1: a draft whose design went to the Trash leaves its author's lists, and the lists still answer", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const l = draftLists(d);
  const theme = await d.theme();
  const draft = await d.draftOf(theo, theme.publicationId);
  await d.saveDraft(theo, draft.documentId, themeText("1.1.0", "#008071"));
  const root = (await w.record(draft.documentId)).folderId;
  const approved = await w.approve(
    theo,
    await d.submit(theo, theme.id, draft.documentId),
  );
  assert.equal(approved.status, 201, approved.body);
  // Edited again, the draft is no longer archived: it is listed.
  await d.saveDraft(theo, draft.documentId, themeText("1.2.0", "#008072"));
  assert.ok((await l.listed(theo)).includes(draft.documentId));
  // A published version came from the draft, so it stays when its design goes to the Trash.
  const removed = await l.trash(theo, theme.id);
  assert.equal(removed.status, 204, removed.body);
  const kept = await w.get(theo, `/api/v1/documents/${draft.documentId}`);
  assert.equal(kept.status, 404, kept.body);
  // Every list the Personal tree, Recent, search and MCP read still answers, without the draft
  // (Recent is the browser's own selection from the `view=mine` list).
  const byKind = await w.dependencies.reads.listByKind({
    actor: theo.actor,
    kinds: ["theme"],
    position: null,
    limit: 100,
  });
  for (const list of [
    await l.listed(theo),
    await l.listed(theo, root),
    await l.folderListed(theo, root),
    await l.searched(theo, "Corporate"),
    await l.found(theo, "Corporate"),
    byKind.items.map((item) => item.id),
  ])
    assert.equal(list.includes(draft.documentId), false);
});

test("DG-570 H2: a design draft never proposed, rejected or withdrawn goes to the Trash and comes back", async (t) => {
  const d = await designWorld(t);
  const { theo } = d;
  const l = draftLists(d);
  const theme = await d.theme();
  const never = await d.draftOf(theo, theme.publicationId);
  await l.trashAndRestore(theo, never.documentId);
  for (const [decision, round] of [
    ["reject", 1],
    ["withdraw", 2],
  ]) {
    const draft = await d.draftOf(theo, theme.publicationId);
    await d.saveDraft(
      theo,
      draft.documentId,
      themeText("1.1.0", `#00707${round}`),
    );
    const submitted = await d.submit(theo, theme.id, draft.documentId);
    const decided = await l.decide(theo, submitted.id, decision);
    assert.equal(
      decided.status,
      decision === "reject" ? "rejected" : "withdrawn",
    );
    await l.trashAndRestore(theo, draft.documentId);
  }
});

test("DG-570 H3: a design draft under an open proposal is refused the Trash, alone and in a folder, until it is withdrawn; changes requested let it go", async (t) => {
  const d = await designWorld(t);
  const { w, theo } = d;
  const l = draftLists(d);
  const theme = await d.theme();
  const draft = await d.draftOf(theo, theme.publicationId);
  await d.saveDraft(theo, draft.documentId, themeText("1.1.0", "#006060"));
  const submitted = await d.submit(theo, theme.id, draft.documentId);
  const SENTENCE =
    "This draft is proposed as a change to Corporate. Withdraw the proposal first, then move the draft to the Trash.";
  const refused = async (documentId) => {
    const before = await w.record(documentId);
    const answer = await l.trash(theo, documentId);
    assertError(answer, 409, "conflict");
    assert.equal(answer.json.error, SENTENCE);
    // Over MCP the trash tool is refused the same way.
    const viaMcp = await l.mcp(theo, "diagram_trash", {
      documentId,
      etag: l.etag(before),
    });
    assert.equal(viaMcp.isError, true);
    assert.ok(
      JSON.stringify(viaMcp.value).includes(SENTENCE),
      JSON.stringify(viaMcp.value),
    );
    assert.equal((await w.record(documentId)).version, before.version);
  };
  await refused(draft.documentId);
  // In a folder of his Personal area, the folder is refused and names the draft.
  const settings = {
    store: w.store,
    tenantId,
    directory: w.directory,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const folders = createFolderServices(settings);
  const moves = createMoveServices(settings);
  const reads = createManagedReadServices(settings);
  const root = (await w.record(draft.documentId)).folderId;
  const box = await folders.create({
    actor: theo.actor,
    input: { parentId: root, name: "Box", accessMode: "inherited", grants: [] },
    requestId: randomUUID(),
  });
  const preview = await moves.preview({
    actor: theo.actor,
    kind: "document",
    resourceId: draft.documentId,
    destinationFolderId: box.value.id,
    requestId: randomUUID(),
  });
  await moves.commit({
    actor: theo.actor,
    kind: "document",
    resourceId: draft.documentId,
    input: {
      previewId: preview.id,
      destinationFolderId: box.value.id,
      expectedDestinationEtag: preview.destinationEtag,
      acknowledgeExposure: preview.broadensAccess,
    },
    ifMatch: preview.sourceEtag,
    requestId: randomUUID(),
  });
  const trashBox = async () =>
    call(w.port, `/api/v1/folders/${box.value.id}`, {
      method: "DELETE",
      headers: w.headers(theo, {
        "If-Match": (
          await reads.folder({ actor: theo.actor, folderId: box.value.id })
        ).etag,
      }),
    });
  const blocked = await trashBox();
  assertError(blocked, 409, "conflict");
  const { title } = await w.record(draft.documentId);
  assert.ok(
    blocked.json.error.includes(
      `“${title}” is a design draft still proposed; withdraw its proposal first`,
    ),
    blocked.json.error,
  );
  assert.equal(
    (
      await w.db.query("SELECT deleted_at FROM folders WHERE id=$1", [
        box.value.id,
      ])
    ).rows[0].deleted_at,
    null,
  );
  // Withdrawn, the draft and its folder go.
  const withdrawn = await l.decide(theo, submitted.id, "withdraw");
  assert.equal(withdrawn.status, "withdrawn");
  const gone = await trashBox();
  assert.equal(gone.status, 204, gone.body);
  // Changes requested: the proposal can no longer be decided or withdrawn,
  // so it no longer holds its draft, which goes to the Trash.
  const second = await d.draftOf(theo, theme.publicationId);
  await d.saveDraft(theo, second.documentId, themeText("1.1.0", "#006070"));
  const again = await d.submit(theo, theme.id, second.documentId);
  await refused(second.documentId);
  const asked = await l.decide(theo, again.id, "request-changes");
  assert.equal(asked.status, "changes-requested");
  const released = await l.trash(theo, second.documentId);
  assert.equal(released.status, 204, released.body);
});

// DG-581 B4: a whitepaper whose page-three art moves, under the same zone name, to the closing
// band. The fixture's zones end the file, so the zone is appended under them.
const pageThreeText = (version, zone) =>
  `${whitepaperText(version).trimEnd()}\n  page-three-art:\n${zone}`;
const PAGE_THREE =
  "    content: { art: streak-light }\n    on: every\n    start-page: 3\n    end-page: 3\n    anchor: top-right\n";
const CLOSING =
  "    content: { art: streak-light }\n    on: closing\n    anchor: top-right\n";

test("DG-581 B4: moving a page-3 zone to the closing band is a patch; a follower takes it, a pin keeps page 3", async (t) => {
  const d = await designWorld(t);
  const { w, dora } = d;
  await d.theme();
  const whitepaper = await d.design(
    dora,
    "design-documents",
    "document-design",
    "Whitepaper",
    pageThreeText("1.0.0", PAGE_THREE),
  );
  const follower = await d.publishedDoc("Follower");
  const pinned = await d.publishedDoc("Pinned", "design-version: 1.0.0\n");
  const zoneOf = async (doc) => {
    const view = await d.view(doc.publicationId, "live");
    return {
      version: view.design.version,
      zone: view.design.manifest.zones["page-three-art"],
    };
  };
  const before = await zoneOf(follower);
  assert.equal(before.version, "1.0.0");
  assert.equal(before.zone.on, "every");
  assert.equal(before.zone["start-page"], 3);

  const p = await d.proposal(dora, whitepaper, pageThreeText("1.0.1", CLOSING));
  const report = await d.report(dora, p);
  assert.equal(report.step, "patch");
  assert.equal(report.manifests.proposed.zones["page-three-art"].on, "closing");
  d.published(await w.approve(dora, p));

  // The next document that follows the design resolves the new rule.
  const after = await zoneOf(follower);
  assert.equal(after.version, "1.0.1");
  assert.equal(after.zone.on, "closing");
  assert.equal(after.zone["start-page"], undefined);
  const next = await zoneOf(await d.publishedDoc("Next"));
  assert.equal(next.version, "1.0.1");
  assert.equal(next.zone.on, "closing");
  // A document pinned to 1.0.0 keeps its page-3 rule.
  const kept = await zoneOf(pinned);
  assert.equal(kept.version, "1.0.0");
  assert.equal(kept.zone.on, "every");
  assert.equal(kept.zone["start-page"], 3);
});

test("DG-608 C7: a draft's impact is what its proposal's report counts, before it is proposed", async (t) => {
  const d = await designWorld(t);
  const { w, dora, nick, rita } = d;
  await d.theme();
  const whitepaper = await d.whitepaper();
  for (let i = 0; i < 2; i++) await d.publishedDoc(`Note ${i}`);
  await d.publishedDoc("Pinned", "design-version: 1.0.0\n");
  const impactOf = (who, documentId) =>
    w.get(who, `/api/v1/design-drafts/${documentId}/impact`);

  const draft = await d.draftOf(dora, whitepaper.publicationId);
  await d.saveDraft(dora, draft.documentId, whitepaperText("1.1.0"));
  const before = await impactOf(dora, draft.documentId);
  assert.equal(before.status, 200, before.body);
  const counts = validateManagedModel("DesignDraftImpact", before.json);
  assert.deepEqual(counts, {
    documentId: draft.documentId,
    published: true,
    valid: true,
    follows: 2,
    stays: 0,
    pinned: 1,
    complete: true,
  });

  // K1: the proposal's report counts the same documents.
  const p = await d.submit(dora, whitepaper.id, draft.documentId);
  const group = (await d.report(dora, p)).followers.documents;
  assert.deepEqual(
    [group.count, group.stays, group.pinned, group.complete],
    [counts.follows, counts.stays, counts.pinned, counts.complete],
  );

  // Whoever may not save the draft learns nothing.
  for (const who of [nick, rita])
    assertError(await impactOf(who, draft.documentId), 404, "not-found");

  // A theme nobody published yet moves nothing: the editor draws no line.
  const started = await w.post(d.theo, "/api/v1/design-drafts", {
    newTheme: { name: "harbour", label: "Harbour" },
  });
  assert.equal(started.status, 201, started.body);
  const fresh = await impactOf(d.theo, started.json.documentId);
  assert.equal(fresh.status, 200, fresh.body);
  assert.deepEqual(fresh.json, {
    documentId: started.json.documentId,
    published: false,
    valid: true,
    follows: 0,
    stays: 0,
    pinned: 0,
    complete: true,
  });
});
