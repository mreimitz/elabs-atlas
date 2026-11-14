/**
 * DG-261: `::project{ref show=card|name}` in a document (RS-23 contract §8), rendered without a
 * browser. The card an embed draws is built from the project page's own reads
 * (`project-embed-model.ts`): the last release with the server's rule, the fields as the
 * server's list card sets them, and a card the contract accepts. The model keeps `show`; the
 * embed writes the name as a link to the project's page for `show=name`, and until the card is
 * read it is exactly the placeholder, labelled "Project". A card without an owner (the schema
 * allows `owner: null`) reads, filters and draws.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { firstRelease as serverFirstRelease } from "../../server/managed/project-services.mjs";
import { documentBody, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const M = await load("scripts/tests/helpers/document-cards-entry.ts");
const embedModel = await load("src/managed/project/project-embed-model.ts");
const guards = await load("src/managed/project/project-guards.ts");
const board = await load("src/managed/project/project-board-model.ts");
const { ProjectCardView } = await load("src/managed/project/project-card.tsx");

const OWNER = { id: uuid(801), displayName: "Ada Lovelace" };
const asset = (n, overrides = {}) => ({
  documentId: uuid(n),
  kind: "image",
  title: "Picture",
  status: "published",
  publicationId: uuid(n + 100),
  caption: null,
  alt: "",
  credit: null,
  ...overrides,
});

function resolved(overrides = {}, project = {}) {
  const document = documentBody({
    kind: "project",
    title: "Atlas",
    updatedAt: "2026-10-25T10:00:00.000Z",
  });
  return {
    document,
    etag: '"doc-1"',
    revisionId: document.headRevisionId,
    publicationId: uuid(850),
    project: {
      name: "Atlas",
      slug: "atlas",
      type: "software",
      stage: "building",
      summary: "Architecture diagrams from YAML.",
      archivedReason: null,
      image: asset(810),
      about: null,
      releases: {
        documentId: uuid(820),
        kind: "doc",
        title: "Releases",
        status: "published",
        publicationId: uuid(821),
      },
      gallery: [asset(830), asset(831)],
      owner: OWNER,
      contributors: [
        { id: uuid(802), displayName: "Grace Hopper", since: "2026-10-01" },
        { id: uuid(803), displayName: "Alan Turing", since: "2026-10-02" },
      ],
      products: [
        {
          documentId: uuid(840),
          name: "Acme Cloud",
          iconDocumentId: null,
          catalog: null,
        },
      ],
      related: [],
      links: [],
      tags: ["platform"],
      attributes: {},
      ...project,
    },
    applications: { open: [] },
    following: false,
    followerCount: 3,
    diagnostics: [],
    ...overrides,
  };
}

test("the last release follows the server's rule exactly", () => {
  const cases = [
    null,
    undefined,
    42,
    "",
    "# Releases\n\n## v1.2.0 — 2026-10-20\n\nNotes.\n\n## v1.1.0 — 2026-09-01\n",
    "---\ntitle: Releases\n---\n## 0.9.2 - 2026-10-24\n",
    "---\r\ntitle: x\r\n---\r\n## v2 – 2026-01-02\r\n",
    "## Unreleased\n\n## v1.0.0 — 2026-10-01\n",
    "Intro\n### v1 — 2026-10-01\n## not a release\n",
    "##\tv3.0.0-beta.1 — 2026-12-31   \n",
    "---\nno end\n## v1 — 2026-10-01\n",
  ];
  for (const markdown of cases)
    assert.deepEqual(
      embedModel.firstRelease(markdown),
      serverFirstRelease(markdown),
      JSON.stringify(markdown),
    );
  assert.deepEqual(embedModel.firstRelease("## v1.2.0 — 2026-10-20\n"), {
    version: "v1.2.0",
    date: "2026-10-20",
  });
});

test("the embed's card is the list card's fields, read-only, and a card the contract accepts", () => {
  const value = guards.parseProjectResolved(resolved());
  assert.equal(embedModel.releasesPublication(value), uuid(821));
  const release = { version: "v1.2.0", date: "2026-10-20" };
  const card = embedModel.embedProjectCard(value, {
    draft: false,
    lastRelease: release,
  });
  validateManagedModel("ProjectCard", card);
  assert.deepEqual(guards.parseProjectCard(card), card);
  assert.equal(card.documentId, value.document.id);
  assert.equal(card.folderId, value.document.folderId);
  assert.equal(card.iconDocumentId, uuid(810));
  assert.equal(card.coverDocumentId, uuid(830));
  assert.equal(card.contributorCount, 2);
  assert.equal(card.followerCount, 3);
  assert.deepEqual(card.owner, OWNER);
  assert.deepEqual(card.lastRelease, release);
  assert.equal(card.lastActivityAt, "2026-10-25T10:00:00.000Z");
  assert.deepEqual(card.permissions, { setStage: false });
  assert.equal(card.following, null);
  assert.equal(card.draft, false);
  // A draft, no releases, no pictures and no owner.
  const bare = guards.parseProjectResolved(
    resolved(
      {},
      {
        image: null,
        releases: null,
        gallery: [],
        owner: null,
        contributors: [],
      },
    ),
  );
  assert.equal(embedModel.releasesPublication(bare), null);
  const plain = embedModel.embedProjectCard(bare, { draft: true });
  validateManagedModel("ProjectCard", plain);
  assert.equal(plain.iconDocumentId, null);
  assert.equal(plain.coverDocumentId, null);
  assert.equal(plain.owner, null);
  assert.equal(plain.followerCount, 0);
  assert.equal(plain.lastRelease, null);
  assert.equal(plain.draft, true);
});

test("a card without an owner reads, is left out of the owner filter, and draws without people", () => {
  const card = embedModel.embedProjectCard(
    guards.parseProjectResolved(resolved()),
    { draft: false },
  );
  const ownerless = { ...card, owner: null, contributorCount: 0 };
  validateManagedModel("ProjectCard", ownerless);
  assert.deepEqual(guards.parseProjectCard(ownerless), ownerless);
  const choices = board.collectChoices([ownerless, card]);
  assert.deepEqual(
    choices.owners.map((o) => o.value),
    [OWNER.id],
  );
  const html = renderToStaticMarkup(
    h(ProjectCardView, { card: ownerless, now: new Date("2026-10-26") }),
  );
  assert.match(html, /data-slot="project-card"/);
  assert.ok(!html.includes(OWNER.displayName));
});

const P = uuid(860);
const REV = uuid(861);
const references = (body, kind = "project") => {
  const parsed = M.parseDocumentBody(body, M.documentBodyStart(body));
  const embeds = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    embeds.push({
      directive: index,
      name: directive.name,
      reference: directive.attributes.ref,
      status: "published",
      target: {
        documentId: P,
        kind,
        title: "Atlas <b>",
        revisionId: REV,
        publicationId: uuid(862),
      },
    });
  });
  return {
    view: "live",
    documentId: uuid(1),
    revisionId: uuid(2),
    publicationId: null,
    changedSinceApproval: 0,
    embeds,
  };
};

test("the model keeps show and the project kind; another show is dropped", () => {
  const body = [
    `::project{ref="ws/${P}"}`,
    "",
    `::project{ref="ws/${P}" show=name}`,
    "",
    `::project{ref="ws/${P}" show=card}`,
    "",
    `::project{ref="ws/${P}" show=banner}`,
  ].join("\n");
  const list = M.documentEmbeds(body, references(body));
  assert.deepEqual(
    list.map((e) => [e.directive, e.state, e.target.kind, e.attributes.show]),
    [
      ["project", "published", "project", undefined],
      ["project", "published", "project", "name"],
      ["project", "published", "project", "card"],
      ["project", "published", "project", undefined],
    ],
  );
  assert.equal(list[0].part.documentId, P);
});

test("show=name is the project's name linking to its page; a card waits as the Project placeholder", () => {
  assert.equal(M.DOCUMENT_EMBED_LABELS.names.project, "Project");
  assert.equal(M.DOCUMENT_EMBED_LABELS.kinds.project, "Project");
  const body = [
    `::project{ref="ws/${P}" show=name}`,
    "",
    `::project{ref="ws/${P}"}`,
  ].join("\n");
  const [name, card] = M.documentEmbeds(body, references(body));
  const link = renderToStaticMarkup(h(M.DocumentEmbed, { entry: name }));
  assert.match(link, /data-card="project-name"/);
  assert.ok(link.includes(`href="#m/doc/${P}"`), link);
  // The title is text, never markup.
  assert.ok(link.includes("Atlas &lt;b&gt;"), link);
  assert.ok(!link.includes("<b>"));
  const waiting = renderToStaticMarkup(h(M.DocumentEmbed, { entry: card }));
  assert.equal(
    waiting,
    renderToStaticMarkup(h(M.EmbedPlaceholder, { entry: card })),
  );
  assert.match(waiting, /Project/);
  assert.ok(!waiting.includes('data-card="project"'));
});
