/**
 * DG-228 D5 seam: the typed client calls and strict guards for the planned template version
 * routes (schema/managed-api.v1.json, `target-only` until DG-228 D3 mounts them) and the story
 * create (DG-227). Every fixture is first checked against the contract, so the guards and the
 * contract cannot drift apart; then the guards accept it and refuse what the contract refuses
 * (and the few things the server never sends: an empty slide group, more diagnostics than the
 * total, a duplicate story, a template entry about its own template). The client is driven
 * through a scripted fetch: path, method, CSRF and body exactly; an answer that is not the
 * shape is `invalid-response`; a bad identifier or story list is refused before any request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const guards = await load("src/managed/guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");

const STORY = uuid(7001);
const OTHER_STORY = uuid(7002);
const TEMPLATE = uuid(7003);
const PUBLICATION = uuid(7004);
const PROPOSAL = uuid(7005);
const REVISION = uuid(7006);
const AT = "2026-11-07T09:30:00.000Z";

const diagnostic = (n) => ({
  severity: "error",
  message: `Layout ${n} was removed.`,
  stage: "template",
});
const check = (overrides = {}) => ({
  valid: false,
  diagnosticTotal: 3,
  slides: [
    { slide: "intro", diagnostics: [diagnostic(1), diagnostic(2)] },
    { slide: null, diagnostics: [diagnostic(3)] },
  ],
  ...overrides,
});
const versionRef = (version, n) => ({
  version,
  publicationId: uuid(7100 + n),
  publicationNumber: n,
  publishedAt: AT,
});
const contractBody = {
  template: { name: "house" },
  canvas: { width: 1920, height: 1080 },
  tokens: {},
  scale: {},
  surfaces: {},
  layouts: {},
  primitives: {},
  classes: [],
  icons: {},
  kinds: [],
};

const FIXTURES = {
  StoryContract: () => ({
    template: "house",
    version: "2.0.0",
    publicationId: PUBLICATION,
    documentId: TEMPLATE,
    contract: contractBody,
  }),
  ProposalStoryContract: () => ({
    template: "house",
    version: "2.1.0-rc.1",
    proposalId: PROPOSAL,
    documentId: TEMPLATE,
    revisionId: REVISION,
    contract: contractBody,
  }),
  TemplateProposalReview: () => ({
    proposalId: PROPOSAL,
    template: "house",
    currentVersion: "1.4.2",
    proposedVersion: "2.0.0",
    step: "major",
    chosen: true,
    stories: [
      {
        documentId: STORY,
        revisionId: REVISION,
        title: "Quarterly review",
        pinned: false,
        current: check({ valid: true, diagnosticTotal: 0, slides: [] }),
        proposed: check(),
      },
    ],
  }),
  TemplateReviewStories: () => ({
    proposalId: PROPOSAL,
    documentIds: [STORY, OTHER_STORY],
  }),
  StoryTemplatePanel: () => ({
    documentId: STORY,
    template: "house",
    templateDocument: { documentId: TEMPLATE, title: "House brand" },
    mode: "pinned",
    resolved: versionRef("1.4.2", 3),
    latest: versionRef("1.6.0", 5),
    step: "minor",
    changes: [
      {
        version: "1.6.0",
        publicationId: uuid(7105),
        publishedAt: AT,
        step: "minor",
        summary: "Adds a quote layout.",
      },
      {
        version: "1.5.0",
        publicationId: uuid(7104),
        publishedAt: AT,
        step: "minor",
        summary: "",
      },
    ],
    migration: null,
  }),
  TemplateMigrationDetail: () => ({
    documentId: STORY,
    revisionId: REVISION,
    publicationId: PUBLICATION,
    template: "house",
    version: "2.0.0",
    previousVersion: "1.6.0",
    createdAt: AT,
    ...check({ diagnosticTotal: 250 }),
  }),
};
const PARSERS = {
  StoryContract: "parsePublishedTemplateContract",
  ProposalStoryContract: "parseProposalStoryContract",
  TemplateProposalReview: "parseTemplateProposalReview",
  TemplateReviewStories: "parseTemplateReviewStories",
  StoryTemplatePanel: "parseStoryTemplatePanel",
  TemplateMigrationDetail: "parseTemplateMigrationDetail",
};

const published = () => ({
  id: uuid(7200),
  event: "template-published",
  createdAt: AT,
  read: false,
  document: { documentId: STORY, title: "Quarterly review" },
  template: {
    kind: "story-template",
    documentId: TEMPLATE,
    title: "House brand",
    name: "house",
    version: "1.6.0",
    step: "minor",
    publicationId: PUBLICATION,
    publicationNumber: 5,
  },
});
const migrated = () => ({
  ...published(),
  id: uuid(7201),
  event: "template-migration",
  template: { ...published().template, version: "2.0.0", step: "major" },
  migration: { valid: false, diagnosticTotal: 250, slides: 4 },
});

/** The contract accepts `body` as `name`, with its errors in the message. */
function valid(name, body) {
  const validate = managedValidator(name);
  assert.ok(
    validate(body),
    `${name}: ${JSON.stringify(validate.errors, null, 1)}`,
  );
}
const refusedBoth = (name, parser, body, message) => {
  assert.equal(managedValidator(name)(body), false, `contract: ${message}`);
  assert.throws(() => guards[parser](body), `guard: ${message}`);
};

test("every fixture is the contract's shape and the guards return it unchanged", () => {
  for (const [name, make] of Object.entries(FIXTURES)) {
    valid(name, make());
    assert.deepEqual(guards[PARSERS[name]](make()), make(), name);
  }
  for (const entry of [published(), migrated()]) {
    valid("TemplateInboxEntry", entry);
    assert.deepEqual(guards.parseTemplateInboxEntry(entry), entry);
  }
  // A first publication: nothing to compare with.
  const first = {
    ...FIXTURES.TemplateProposalReview(),
    currentVersion: null,
    step: null,
    chosen: false,
    stories: [
      { ...FIXTURES.TemplateProposalReview().stories[0], current: null },
    ],
  };
  valid("TemplateProposalReview", first);
  assert.deepEqual(guards.parseTemplateProposalReview(first), first);
  const following = {
    ...FIXTURES.StoryTemplatePanel(),
    mode: "latest",
    resolved: versionRef("1.6.0", 5),
    step: null,
    changes: [],
    migration: { publicationId: PUBLICATION, valid: true, diagnosticTotal: 0 },
  };
  valid("StoryTemplatePanel", following);
  assert.deepEqual(guards.parseStoryTemplatePanel(following), following);
});

test("the guards refuse what the contract refuses", () => {
  const review = FIXTURES.TemplateProposalReview;
  const panel = FIXTURES.StoryTemplatePanel;
  const detail = FIXTURES.TemplateMigrationDetail;
  const cases = [
    [
      "StoryContract",
      { ...FIXTURES.StoryContract(), version: "2.0" },
      "a version that is not semver",
    ],
    [
      "StoryContract",
      { ...FIXTURES.StoryContract(), contract: [] },
      "a contract that is a list",
    ],
    [
      "ProposalStoryContract",
      { ...FIXTURES.ProposalStoryContract(), template: "House" },
      "a template name with a capital",
    ],
    [
      "ProposalStoryContract",
      { ...FIXTURES.ProposalStoryContract(), publicationId: PUBLICATION },
      "an unknown key",
    ],
    [
      "TemplateProposalReview",
      {
        ...review(),
        stories: Array.from({ length: 6 }, (_, i) => ({
          ...review().stories[0],
          documentId: uuid(7300 + i),
        })),
      },
      "six stories",
    ],
    [
      "TemplateProposalReview",
      { ...review(), step: "breaking" },
      "an unknown step",
    ],
    [
      "TemplateProposalReview",
      {
        ...review(),
        stories: [
          {
            ...review().stories[0],
            proposed: check({ diagnosticTotal: -1 }),
          },
        ],
      },
      "a negative total",
    ],
    [
      "TemplateReviewStories",
      { proposalId: PROPOSAL, documentIds: [] },
      "no story",
    ],
    [
      "TemplateReviewStories",
      { proposalId: PROPOSAL, documentIds: [STORY, STORY] },
      "the same story twice",
    ],
    ["StoryTemplatePanel", { ...panel(), mode: "frozen" }, "an unknown mode"],
    [
      "StoryTemplatePanel",
      {
        ...panel(),
        changes: Array.from({ length: 21 }, () => panel().changes[0]),
      },
      "21 changes",
    ],
    [
      "StoryTemplatePanel",
      { ...panel(), latest: { ...panel().latest, publicationNumber: 0 } },
      "publication number 0",
    ],
    [
      "TemplateMigrationDetail",
      {
        ...detail(),
        slides: Array.from({ length: 101 }, (_, i) => ({
          slide: `s${i}`,
          diagnostics: [diagnostic(i)],
        })),
      },
      "101 slide groups",
    ],
    [
      "TemplateMigrationDetail",
      {
        ...detail(),
        slides: [{ slide: "", diagnostics: [diagnostic(1)] }],
      },
      "an empty slide id",
    ],
    [
      "TemplateMigrationDetail",
      { ...detail(), slides: [{ slide: "a", diagnostics: [] }] },
      "an empty slide group",
    ],
  ];
  for (const [name, body, message] of cases)
    refusedBoth(name, PARSERS[name], body, message);

  // Inbox entries: the event decides the members.
  const inbox = [
    [{ ...published(), event: "part-republished" }, "another event"],
    [
      { ...published(), migration: migrated().migration },
      "published + migration",
    ],
    [
      (() => {
        const entry = migrated();
        delete entry.migration;
        return entry;
      })(),
      "migration without its summary",
    ],
    [
      { ...published(), template: { ...published().template, step: "huge" } },
      "an unknown step",
    ],
    [
      { ...migrated(), migration: { ...migrated().migration, slides: 101 } },
      "101 slides",
    ],
  ];
  for (const [entry, message] of inbox)
    refusedBoth(
      "TemplateInboxEntry",
      "parseTemplateInboxEntry",
      entry,
      message,
    );
});

test("the guards also refuse what the server never sends", () => {
  // More diagnostics than the total, and more than 100 in all groups.
  const detail = FIXTURES.TemplateMigrationDetail;
  assert.throws(() =>
    guards.parseTemplateMigrationDetail({ ...detail(), diagnosticTotal: 2 }),
  );
  assert.throws(() =>
    guards.parseTemplateMigrationDetail({
      ...detail(),
      diagnosticTotal: 500,
      slides: Array.from({ length: 51 }, (_, i) => ({
        slide: `s${i}`,
        diagnostics: [diagnostic(i), diagnostic(i + 1000)],
      })),
    }),
  );
  // A review whose current side does not match a first publication.
  const review = FIXTURES.TemplateProposalReview();
  assert.throws(() =>
    guards.parseTemplateProposalReview({ ...review, step: null }),
  );
  assert.throws(() =>
    guards.parseTemplateProposalReview({
      ...review,
      stories: [{ ...review.stories[0], current: null }],
    }),
  );
  assert.throws(() =>
    guards.parseTemplateProposalReview({
      ...review,
      stories: [review.stories[0], review.stories[0]],
    }),
  );
  // A template entry about its own template.
  const self = published();
  self.template.documentId = STORY;
  assert.throws(() => guards.parseTemplateInboxEntry(self));
  // DG-228 D4 joined the template events to the inbox; a person cannot switch them off.
  for (const event of guards.INBOX_TEMPLATE_EVENTS) {
    assert.ok(guards.INBOX_EVENTS.includes(event), event);
    assert.ok(!guards.NOTIFICATION_EVENTS.includes(event), event);
  }
});

const json =
  (body, status = 200) =>
  () =>
    respond(status, body);
const csrf = () => respond(200, { token: CSRF });

test("the client reads each planned route with the exact path and parses its answer", async () => {
  const MIGRATION = `/api/v1/stories/${STORY}/template-migrations/${PUBLICATION}`;
  const { fetcher, calls } = scriptedFetch({
    [`GET /api/v1/template-publications/${PUBLICATION}/contract`]: json(
      FIXTURES.StoryContract(),
    ),
    [`GET /api/v1/proposals/${PROPOSAL}/story-contract`]: json(
      FIXTURES.ProposalStoryContract(),
    ),
    [`GET /api/v1/proposals/${PROPOSAL}/template-review`]: json(
      FIXTURES.TemplateProposalReview(),
    ),
    [`GET /api/v1/stories/${STORY}/template`]: json(
      FIXTURES.StoryTemplatePanel(),
    ),
    [`GET ${MIGRATION}`]: json(FIXTURES.TemplateMigrationDetail()),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(
    await client.getTemplatePublicationContract(PUBLICATION),
    FIXTURES.StoryContract(),
  );
  assert.deepEqual(
    await client.getProposalStoryContract(PROPOSAL),
    FIXTURES.ProposalStoryContract(),
  );
  assert.deepEqual(
    await client.getTemplateProposalReview(PROPOSAL),
    FIXTURES.TemplateProposalReview(),
  );
  assert.deepEqual(
    await client.getStoryTemplatePanel(STORY),
    FIXTURES.StoryTemplatePanel(),
  );
  assert.deepEqual(
    await client.getTemplateMigrationDetail(STORY, PUBLICATION),
    FIXTURES.TemplateMigrationDetail(),
  );
  // Reads: no CSRF token, no If-Match, no body; never cached.
  assert.equal(calls.length, 5);
  for (const call of calls) {
    assert.equal(call.headers.get("X-CSRF-Token"), null, call.key);
    assert.equal(call.headers.get("If-Match"), null, call.key);
    assert.equal(call.body, null, call.key);
    assert.equal(call.init.cache, "no-store", call.key);
  }
});

test("an answer that is not the shape is invalid-response; a refusal keeps its code", async () => {
  const { fetcher } = scriptedFetch({
    [`GET /api/v1/stories/${STORY}/template`]: json({
      ...FIXTURES.StoryTemplatePanel(),
      mode: "frozen",
    }),
    [`GET /api/v1/proposals/${PROPOSAL}/template-review`]: () =>
      respond(404, { error: "Not found.", code: "not-found", requestId: "r" }),
  });
  const client = createManagedClient(fetcher);
  await assert.rejects(client.getStoryTemplatePanel(STORY), {
    code: "invalid-response",
  });
  await assert.rejects(client.getTemplateProposalReview(PROPOSAL), {
    status: 404,
    code: "not-found",
  });
});

test("a malformed identifier is refused before any request", async () => {
  const { fetcher, calls } = scriptedFetch({});
  const client = createManagedClient(fetcher);
  await assert.rejects(client.getStoryTemplatePanel("../admin"), {
    code: "invalid-request",
  });
  await assert.rejects(client.getTemplateMigrationDetail(STORY, "not-a-uuid"), {
    code: "invalid-request",
  });
  await assert.rejects(client.getTemplatePublicationContract(""), {
    code: "invalid-request",
  });
  assert.equal(calls.length, 0);
});

test("choosing review stories sends exactly the contract's body with CSRF", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    [`POST /api/v1/proposals/${PROPOSAL}/template-review-stories`]: json(
      FIXTURES.TemplateReviewStories(),
      201,
    ),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(
    await client.setTemplateReviewStories(PROPOSAL, [STORY, OTHER_STORY]),
    FIXTURES.TemplateReviewStories(),
  );
  const post = calls.at(-1);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("Content-Type"), "application/json");
  const body = JSON.parse(post.body);
  valid("TemplateReviewStoriesRequest", body);
  assert.deepEqual(body, { documentIds: [STORY, OTHER_STORY] });

  // None, six, a duplicate or a malformed id: refused before any request.
  const before = calls.length;
  for (const ids of [
    [],
    Array.from({ length: 6 }, (_, i) => uuid(7400 + i)),
    [STORY, STORY],
    ["story"],
  ])
    await assert.rejects(client.setTemplateReviewStories(PROPOSAL, ids), {
      status: 400,
      code: "invalid-request",
    });
  assert.equal(calls.length, before);
});

test("creating a story posts CreateStory to /api/v1/stories and returns the Document", async () => {
  const created = documentBody({ kind: "story", title: "Quarterly review" });
  valid("Document", created);
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": csrf,
    "POST /api/v1/stories": json(created, 201),
  });
  const client = createManagedClient(fetcher);
  const input = {
    folderId: uuid(7500),
    title: "Quarterly review",
    yaml: "story: 1\ntemplate: house\n",
  };
  assert.deepEqual(await client.createStory(input), created);
  const post = calls.at(-1);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  const body = JSON.parse(post.body);
  valid("CreateStory", body);
  assert.deepEqual(body, input);
  await assert.rejects(client.createStory({ ...input, folderId: "folder" }), {
    code: "invalid-request",
  });
  assert.equal(calls.length, 2);
});
