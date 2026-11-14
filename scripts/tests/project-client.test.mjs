/**
 * DG-260: the Projects routes in the browser's data layer — the strict readers of `ProjectCard`,
 * `ProjectResolved` and the create answer (RS-23 contract §4, RS-22 §6 assets), and the client's
 * `listProjects`, `getProject` and `createProject` requests, driven through a scripted fetch: no
 * network, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  CSRF,
  documentBody,
  folder,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const project = await load("src/managed/project/project-guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");

/** Each runner import has its own class, so the refusal is matched by name. */
const REFUSED = { name: "ManagedResponseError" };

const OWNER = { id: uuid(), displayName: "Ada Lovelace" };

function card(overrides = {}) {
  return {
    folderId: uuid(),
    documentId: uuid(),
    name: "Atlas",
    slug: "atlas",
    type: "software",
    stage: "building",
    summary: "Architecture diagrams from YAML.",
    iconDocumentId: null,
    coverDocumentId: null,
    owner: OWNER,
    contributorCount: 2,
    followerCount: 5,
    tags: ["presales"],
    products: [
      {
        documentId: uuid(),
        name: "Acme Sense",
        iconDocumentId: null,
        catalog: null,
      },
    ],
    lastRelease: { version: "1.2.0", date: "2026-10-20" },
    lastActivityAt: "2026-10-26T10:00:00Z",
    draft: false,
    publicationId: uuid(),
    etag: '"doc-1"',
    permissions: { setStage: true },
    following: true,
    ...overrides,
  };
}

function asset(overrides = {}) {
  return {
    documentId: uuid(),
    kind: "doc",
    title: "About Atlas",
    status: "published",
    publicationId: uuid(),
    headRevisionId: null,
    ...overrides,
  };
}

function picture(overrides = {}) {
  return {
    ...asset({ kind: "image", title: "Screenshot" }),
    caption: null,
    alt: "The editor",
    credit: null,
    ...overrides,
  };
}

function resolved(overrides = {}) {
  const document = documentBody({ kind: "project", title: "Atlas" });
  return {
    document,
    etag: '"doc-1"',
    revisionId: document.headRevisionId,
    publicationId: null,
    project: {
      name: "Atlas",
      slug: "atlas",
      type: "software",
      stage: "building",
      summary: "Architecture diagrams from YAML.",
      archivedReason: null,
      image: picture(),
      about: asset(),
      releases: null,
      gallery: [picture(), picture({ status: "restricted", title: null })],
      owner: OWNER,
      contributors: [{ ...OWNER, id: uuid(), since: "2026-10-01" }],
      products: [],
      related: [asset({ kind: "diagram", title: "Hosted platform" })],
      links: [
        { label: "GitHub", url: "https://github.com/x/y", kind: "github" },
        { label: "Site", url: "https://x.example", kind: "site" },
      ],
      tags: ["presales"],
      attributes: { team: "Presales", regions: ["emea", "apac"] },
    },
    applications: { open: [] },
    following: false,
    followerCount: 3,
    diagnostics: [
      { severity: "warning", message: "Unknown key", code: "unknown-prop" },
    ],
    ...overrides,
  };
}

test("a project card reads exactly the contract's keys", () => {
  const body = card();
  // The fixture is a card the server may send: the contract schema accepts it.
  validateManagedModel("ProjectCard", body);
  assert.deepEqual(project.parseProjectCard(body), body);
  // A reader of the publication alone gets no ETag and cannot move the stage.
  const reader = card({ etag: null, permissions: { setStage: false } });
  validateManagedModel("ProjectCard", reader);
  assert.deepEqual(project.parseProjectCard(reader), reader);
  const draft = card({
    draft: true,
    publicationId: null,
    lastRelease: null,
    summary: null,
  });
  assert.deepEqual(project.parseProjectCard(draft), draft);
  // DG-319: any spelling a folder tag may have.
  const spelled = card({ tags: ["Not A Tag", "Q3", "Team <b>"] });
  validateManagedModel("ProjectCard", spelled);
  assert.deepEqual(project.parseProjectCard(spelled), spelled);
  for (const bad of [
    card({ extra: 1 }),
    card({ stage: "done" }),
    card({ type: "robot" }),
    card({ slug: "Atlas" }),
    // DG-319: a tag is free text of 1 to 40 characters.
    card({ tags: ["x".repeat(41)] }),
    card({ tags: [""] }),
    card({ owner: { id: uuid() } }),
    card({ permissions: {} }),
    card({ etag: "no-quotes" }),
    card({ following: "yes" }),
    ...["followerCount", "following"].map((key) => {
      const c = card();
      delete c[key];
      return c;
    }),
  ])
    assert.throws(() => project.parseProjectCard(bad), REFUSED);
  const page = project.parseProjectPage({ items: [body], nextCursor: "c1" });
  assert.equal(page.items.length, 1);
  assert.equal(page.nextCursor, "c1");
});

test("a resolved project reads assets, people, links and attributes", () => {
  const body = resolved();
  validateManagedModel("ProjectResolved", body);
  const value = project.parseProjectResolved(body);
  assert.equal(value.etag, '"doc-1"');
  // A reader of the publication alone gets the published listing's item and no ETag
  // (contract §4); the page still names the owner from it.
  const publicationId = uuid();
  const reader = resolved({
    etag: null,
    publicationId,
    document: {
      id: body.document.id,
      folderId: body.document.folderId,
      title: "Atlas",
      kind: "project",
      owner: OWNER,
      publicationId,
      publicationNumber: 1,
      publishedAt: "2026-10-26T12:00:00.000Z",
      displayMetadataStatus: "recorded",
    },
  });
  validateManagedModel("ProjectResolved", reader);
  const read = project.parseProjectResolved(reader);
  assert.equal(read.etag, null);
  assert.equal(read.document.owner.displayName, OWNER.displayName);
  assert.equal(value.document.kind, "project");
  assert.equal(value.project.image.alt, "The editor");
  assert.equal(value.project.gallery[1].status, "restricted");
  assert.equal(value.project.gallery[1].title, null);
  assert.equal(value.project.releases, null);
  assert.equal(value.project.contributors[0].since, "2026-10-01");
  assert.deepEqual(value.project.links[1], {
    label: "Site",
    url: "https://x.example",
    kind: "site",
  });
  assert.deepEqual(value.project.attributes, [
    ["team", "Presales"],
    ["regions", ["emea", "apac"]],
  ]);
  assert.equal(value.diagnostics[0].code, "unknown-prop");
  // Optional keys absent read as empty.
  const lean = resolved();
  for (const key of [
    "summary",
    "image",
    "about",
    "releases",
    "gallery",
    "contributors",
    "links",
    "tags",
    "attributes",
    "related",
    "products",
  ])
    delete lean.project[key];
  const leanValue = project.parseProjectResolved(lean);
  assert.equal(leanValue.project.image, null);
  assert.deepEqual(leanValue.project.gallery, []);
  assert.deepEqual(leanValue.project.attributes, []);
});

test("a project's product names its icon document's version; one before contract 1.6.0 names none (DG-338)", () => {
  const iconDocumentId = uuid();
  const icon = asset({
    documentId: iconDocumentId,
    kind: "image",
    status: "draft",
    publicationId: null,
    headRevisionId: uuid(),
  });
  const chip = (more) => ({
    documentId: uuid(),
    name: "Acme Sense",
    iconDocumentId,
    catalog: null,
    ...more,
  });
  const body = resolved();
  body.project.products = [chip({ icon }), chip({ icon: null }), chip()];
  validateManagedModel("ProjectResolved", body);
  const products = project.parseProjectResolved(body).project.products;
  assert.deepEqual(products[0].icon, icon);
  assert.equal(products[1].icon, null);
  assert.equal(products[2].icon, undefined, "an older server names none");
  // Not an asset: refused.
  const bad = resolved();
  bad.project.products = [chip({ icon: { documentId: "x" } })];
  assert.throws(() => project.parseProjectResolved(bad), REFUSED);
});

test("a resolved project refuses a deviating body", () => {
  const cases = [
    (b) => (b.extra = true),
    (b) => (b.project.extra = true),
    (b) => (b.project.links[0].url = "http://plain.example"),
    (b) => (b.project.contributors[0].since = "yesterday"),
    (b) => (b.project.gallery[0].status = "hidden"),
    (b) => (b.project.attributes = { nested: { a: 1 } }),
    (b) => delete b.applications,
    (b) => (b.etag = "no-quotes"),
  ];
  for (const change of cases) {
    const body = resolved();
    change(body);
    assert.throws(() => project.parseProjectResolved(body), REFUSED);
  }
});

test("listProjects, getProject and createProject send the contract's requests", async () => {
  const parent = folder();
  const created = {
    folder: folder({
      parentId: parent.id,
      profile: {
        kind: "project",
        documentId: uuid(),
        name: "Atlas",
        slug: "atlas",
        iconDocumentId: null,
        stage: "planning",
        type: "software",
      },
    }),
    document: documentBody({ kind: "project", title: "Atlas" }),
  };
  const one = resolved();
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/projects?scope=mine&limit=50": () =>
      respond(200, { items: [card()], nextCursor: null }),
    [`GET /api/v1/projects/${one.document.id}`]: () =>
      respond(200, one, { ETag: '"doc-1"' }),
    "POST /api/v1/projects": () => respond(201, created),
  });
  const client = createManagedClient(fetcher);
  const listed = await client.listProjects({ scope: "mine", limit: 50 });
  assert.equal(listed.items[0].name, "Atlas");
  const got = await client.getProject(one.document.id);
  assert.equal(got.project.name, "Atlas");
  const made = await client.createProject({
    parentFolderId: parent.id,
    name: "Atlas",
    slug: "atlas",
    type: "software",
    summary: "",
  });
  assert.equal(made.folder.profile.kind, "project");
  const post = calls.find((c) => c.key === "POST /api/v1/projects");
  assert.deepEqual(JSON.parse(post.body), {
    parentFolderId: parent.id,
    name: "Atlas",
    slug: "atlas",
    type: "software",
  });
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  // A non-canonical id is never sent.
  await assert.rejects(client.getProject("not-an-id"));
});

test("listProjects sends every board filter (DG-261)", async () => {
  const product = uuid();
  const owner = uuid();
  const url =
    `GET /api/v1/projects?scope=contributing&q=atlas&type=mcp-server&tag=presales` +
    `&product=${product}&owner=${owner}&archived=true&stage=testing&limit=100`;
  const { fetcher, calls } = scriptedFetch({
    [url]: () => respond(200, { items: [card()], nextCursor: null }),
  });
  const client = createManagedClient(fetcher);
  const listed = await client.listProjects({
    scope: "contributing",
    q: "atlas",
    type: "mcp-server",
    tag: "presales",
    product,
    owner,
    archived: true,
    stage: "testing",
    limit: 100,
  });
  assert.equal(listed.items.length, 1);
  assert.equal(calls.length, 1);
  // A non-canonical product or owner id is never sent.
  await assert.rejects(client.listProjects({ product: "nope" }));
  await assert.rejects(client.listProjects({ owner: "nope" }));
  assert.equal(calls.length, 1);
});

test("setProjectStage puts {stage, reason?} under If-Match and reads the new ETag (DG-261)", async () => {
  const one = resolved();
  const moved = resolved({
    document: one.document,
    project: { ...one.project, stage: "archived", archivedReason: "Done" },
  });
  const at = `PUT /api/v1/projects/${one.document.id}/stage`;
  let answer = () => respond(200, moved, { ETag: '"doc-2"' });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [at]: () => answer(),
  });
  const client = createManagedClient(fetcher);
  const result = await client.setProjectStage(one.document.id, '"doc-1"', {
    stage: "archived",
    reason: "  Done  ",
  });
  assert.equal(result.project.stage, "archived");
  assert.equal(result.etag, '"doc-2"');
  const put = calls.filter((c) => c.key === at);
  assert.deepEqual(JSON.parse(put[0].body), {
    stage: "archived",
    reason: "Done",
  });
  assert.equal(put[0].headers.get("If-Match"), '"doc-1"');
  assert.equal(put[0].headers.get("X-CSRF-Token"), CSRF);

  // A reason goes only with Archived; a blank one is not sent.
  await client.setProjectStage(one.document.id, '"doc-2"', {
    stage: "testing",
    reason: "ignored",
  });
  await client.setProjectStage(one.document.id, '"doc-2"', {
    stage: "archived",
    reason: "   ",
  });
  const bodies = calls
    .filter((c) => c.key === at)
    .map((c) => JSON.parse(c.body));
  assert.deepEqual(bodies.slice(1), [
    { stage: "testing" },
    { stage: "archived" },
  ]);

  // Refusals reach the caller with their status: 412 stale, 403 not a member.
  answer = () => respond(412, { error: "Stale.", code: "precondition-failed" });
  await assert.rejects(
    client.setProjectStage(one.document.id, '"old"', { stage: "testing" }),
    (error) => error.name === "ManagedApiError" && error.status === 412,
  );
  answer = () => respond(403, { error: "No.", code: "forbidden" });
  await assert.rejects(
    client.setProjectStage(one.document.id, '"doc-2"', { stage: "testing" }),
    (error) => error.name === "ManagedApiError" && error.status === 403,
  );
  // A body that is not a resolved project is refused, not trusted.
  answer = () => respond(200, { ok: true }, { ETag: '"doc-3"' });
  await assert.rejects(
    client.setProjectStage(one.document.id, '"doc-2"', { stage: "testing" }),
    { name: "ManagedApiError", message: /unexpected response/ },
  );
  await assert.rejects(
    client.setProjectStage("not-an-id", '"doc-2"', { stage: "testing" }),
  );
});
