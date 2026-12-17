// DG-327 round 3: the client side of "New theme". The id a name gives, the one POST the client
// sends (`newTheme` alone, no source version), the draft it parses back (no lineage, no base, no
// version), and what the dialog says for each refusal: the taken id named as the id, the
// server's sentence for a shipped theme's id, a plain refusal for lost permission, the shared
// message for anything else.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { themeIdFromName, THEME_ID_MAX } = await server.ssrLoadModule(
  "/src/design/new-theme-id.ts",
);
const { NEW_THEME_LABELS } = await server.ssrLoadModule(
  "/src/design/new-theme-dialog.tsx",
);
const { designNameRefusal } = await server.ssrLoadModule(
  "/src/design/design-start-fields.tsx",
);
const newThemeRefusal = (caught, id) =>
  designNameRefusal(caught, id, {
    noun: "theme",
    refused: NEW_THEME_LABELS.refused,
  });
const newThemeError = (caught, id) => newThemeRefusal(caught, id).text;
const takenText = (id) =>
  `Another theme already uses the id ${id}. Choose another name.`;
const { createManagedClient, ManagedApiError, managedErrorMessage } =
  await server.ssrLoadModule("/src/managed/client.ts");

const DRAFTS = "POST /api/v1/design-drafts";

test("a theme's id comes from its name and always fits the theme schema's rule", () => {
  for (const [name, id] of [
    ["Acme", "acme"],
    ["Acme Brand 2026", "acme-brand-2026"],
    ["  Acme -- brand!  ", "acme-brand"],
    ["Café Ölz", "cafe-olz"],
    ["2026 Acme", "acme"],
    ["Acme: brand", "acme-brand"],
    ["2026", ""],
    ["", ""],
    ["!!!", ""],
    ["日本", ""],
  ])
    assert.equal(themeIdFromName(name), id, JSON.stringify(name));
  const long = themeIdFromName(`${"a".repeat(63)} b`);
  assert.equal(long, "a".repeat(63), "a cut never ends on a dash");
  assert.ok(themeIdFromName("x".repeat(200)).length === THEME_ID_MAX);
});

test("createDesignDraft sends newTheme alone and parses a draft with no lineage, base or version", async () => {
  const draft = {
    id: uuid(301),
    documentId: uuid(301),
    authorId: uuid(302),
    lineage: null,
    kind: "theme",
    basePublicationId: null,
    sourceVersion: null,
    currentVersion: null,
    packageDraftId: null,
  };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [DRAFTS]: () => respond(201, draft),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(
    await client.createDesignDraft({
      newTheme: { name: "acme", label: "Acme: brand" },
    }),
    draft,
  );
  const post = calls.find((call) => call.key === DRAFTS);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.deepEqual(JSON.parse(post.body), {
    newTheme: { name: "acme", label: "Acme: brand" },
  });
});

test("createDesignDraft from a version still sends the source alone", async () => {
  const source = uuid(303);
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [DRAFTS]: () =>
      respond(201, {
        id: uuid(304),
        documentId: uuid(304),
        authorId: uuid(302),
        lineage: {
          sourceDocumentId: uuid(305),
          sourcePublicationId: source,
          sourceRevisionId: uuid(306),
        },
        kind: "theme",
        basePublicationId: source,
        sourceVersion: "1.0.0",
        currentVersion: "1.0.0",
        packageDraftId: null,
      }),
  });
  const client = createManagedClient(fetcher);
  const made = await client.createDesignDraft({ sourcePublicationId: source });
  assert.equal(made.basePublicationId, source);
  assert.deepEqual(JSON.parse(calls.find((call) => call.key === DRAFTS).body), {
    sourcePublicationId: source,
  });
});

test("DG-547: createDesignDraft opens a theme package's draft by the package's id alone", async () => {
  const packageId = uuid(310);
  const draft = {
    id: uuid(311),
    documentId: uuid(311),
    authorId: uuid(302),
    lineage: {
      sourceDocumentId: packageId,
      sourcePublicationId: uuid(312),
      sourceRevisionId: uuid(313),
    },
    kind: "design-package",
    basePublicationId: uuid(312),
    sourceVersion: "1.0.0",
    currentVersion: "1.0.0",
    packageDraftId: null,
  };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [DRAFTS]: () => respond(201, draft),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.createDesignDraft({ packageId }), draft);
  assert.deepEqual(JSON.parse(calls.find((call) => call.key === DRAFTS).body), {
    packageId,
  });
});

test("DG-548: an empty start and a separate copy send their own fields alone", async () => {
  const named = { name: "acme", label: "Acme" };
  const source = uuid(320);
  const draft = (kind) => ({
    id: uuid(321),
    documentId: uuid(321),
    authorId: uuid(302),
    lineage: null,
    kind,
    basePublicationId: null,
    sourceVersion: null,
    currentVersion: null,
    packageDraftId: null,
  });
  for (const [kind, input] of [
    ["story-template", { newStoryDesign: named }],
    ["design-package", { newPackage: named }],
    ["document-design", { newDocumentDesign: { ...named, family: "basic" } }],
    ["story-template", { sourcePublicationId: source, asNew: named }],
    ["design-package", { packageId: source, asNew: named }],
    ["story-template", { newStoryDesign: named, packageDraftId: source }],
    ["document-design", { newDocumentDesign: named, packageDraftId: source }],
  ]) {
    const { fetcher, calls } = scriptedFetch({
      "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
      [DRAFTS]: () => respond(201, draft(kind)),
    });
    assert.deepEqual(
      await createManagedClient(fetcher).createDesignDraft(input),
      draft(kind),
    );
    assert.deepEqual(
      JSON.parse(calls.find((call) => call.key === DRAFTS).body),
      input,
    );
  }
});

test("DG-548: a taken name is named as the id for every kind, a refusal by the server's own words", () => {
  for (const noun of ["story design", "document design", "theme package"])
    assert.deepEqual(
      designNameRefusal(
        new ManagedApiError(
          409,
          "conflict",
          `Another ${noun} already uses the name acme. Choose another name.`,
          "req-1",
        ),
        "acme",
        { noun, refused: "refused" },
      ),
      {
        text: `Another ${noun} already uses the id acme. Choose another name.`,
        takenId: "acme",
      },
    );
});

test("DG-547: getDesignDraftPackage reads the package of a draft and refuses an unknown field", async () => {
  const draftId = uuid(311);
  const bump = {
    packageId: uuid(310),
    packageDraftId: draftId,
    packageDraftRevisionId: uuid(314),
    expectedPublicationId: uuid(312),
    ok: false,
    name: "acme",
    currentVersion: "1.0.0",
    proposedVersion: "1.0.1",
    required: "minor",
    suggestedVersion: "1.1.0",
    problems: ["Set the package version to 1.1.0."],
    members: [
      {
        documentId: uuid(315),
        draftId: uuid(316),
        kind: "theme",
        name: "acme",
        change: "changed",
        currentVersion: "1.0.0",
        proposedVersion: "1.1.0",
        reasons: ["A value was added."],
      },
      {
        documentId: uuid(317),
        draftId: null,
        kind: "story-template",
        name: "deck",
        change: "removed",
        currentVersion: "1.0.0",
        proposedVersion: null,
        reasons: [],
      },
    ],
  };
  const path = `GET /api/v1/design-drafts/${draftId}/package`;
  const read = (body) =>
    createManagedClient(
      scriptedFetch({ [path]: () => respond(200, body) }).fetcher,
    ).getDesignDraftPackage(draftId);
  const full = { documentId: draftId, packageId: uuid(310), bump };
  assert.deepEqual(await read(full), full);
  const none = { documentId: draftId, packageId: null, bump: null };
  assert.deepEqual(await read(none), none);
  // DG-548: a new package has no published one, no version yet, and adds each of its designs.
  const started = {
    documentId: draftId,
    packageId: null,
    bump: {
      ...bump,
      packageId: null,
      expectedPublicationId: null,
      currentVersion: null,
      name: null,
      members: [
        {
          ...bump.members[0],
          change: "added",
          currentVersion: null,
          proposedVersion: "1.0.0",
        },
      ],
    },
  };
  assert.deepEqual(await read(started), started);
  await assert.rejects(read({ ...full, bump: { ...bump, extra: 1 } }));
  await assert.rejects(
    read({ ...full, bump: { ...bump, suggestedVersion: "next" } }),
  );
});

test("a draft answer with a malformed base is refused, not shown", async () => {
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [DRAFTS]: () =>
      respond(201, {
        id: uuid(307),
        documentId: uuid(307),
        authorId: uuid(302),
        lineage: null,
        kind: "theme",
        basePublicationId: "not-a-uuid",
        sourceVersion: null,
        currentVersion: null,
        packageDraftId: null,
      }),
  });
  await assert.rejects(
    createManagedClient(fetcher).createDesignDraft({
      newTheme: { name: "acme", label: "Acme" },
    }),
  );
});

test("the New theme dialog names each refusal plainly", async () => {
  const taken =
    "Another theme already uses the name acme. Choose another name.";
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [DRAFTS]: () => respond(409, errorBody("conflict", taken)),
  });
  const refusal = await createManagedClient(fetcher)
    .createDesignDraft({ newTheme: { name: "acme", label: "Acme" } })
    .catch((error) => error);
  assert.ok(refusal instanceof ManagedApiError);
  // Critic round 2: the server's sentence calls the id a name; the dialog names it the id, and
  // sets it apart (`takenId`) so it shows in code type.
  assert.equal(
    newThemeError(refusal, "acme"),
    "Another theme already uses the id acme. Choose another name.",
  );
  assert.deepEqual(newThemeRefusal(refusal, "acme"), {
    text: takenText("acme"),
    takenId: "acme",
  });
  // An id only a shipped theme may have keeps the server's sentence: it says why.
  const reserved =
    "base is the shipped theme's name; a stored theme needs another name.";
  assert.deepEqual(
    newThemeRefusal(
      new ManagedApiError(409, "conflict", reserved, "req-3"),
      "base",
    ),
    { text: reserved, takenId: null },
  );
  // A 409 without the server's sentence (no request id: a proxy answered) still names the id.
  assert.equal(
    newThemeError(new ManagedApiError(409, "conflict", ""), "acme"),
    takenText("acme"),
  );
  for (const status of [403, 404])
    assert.equal(
      newThemeError(
        new ManagedApiError(status, "not-found", "Not found.", "req-1"),
        "acme",
      ),
      NEW_THEME_LABELS.refused,
    );
  const offline = new TypeError("Failed to fetch");
  assert.equal(newThemeError(offline, "acme"), managedErrorMessage(offline));
  const outage = new ManagedApiError(
    503,
    "service-unavailable",
    "The database did not answer.",
    "req-2",
  );
  assert.equal(newThemeError(outage, "acme"), managedErrorMessage(outage));
});

test("createDesignDraft sends an independent Basic document design and preserves null lineage", async () => {
  const draft = {
    id: uuid(401),
    documentId: uuid(401),
    authorId: uuid(302),
    lineage: null,
    kind: "document-design",
    basePublicationId: null,
    sourceVersion: null,
    currentVersion: null,
    packageDraftId: null,
  };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [DRAFTS]: () => respond(201, draft),
  });
  const input = {
    newDocumentDesign: {
      name: "campaign-basic-a4-2027",
      label: "campaign Basic A4",
      family: "basic",
    },
  };
  assert.deepEqual(
    await createManagedClient(fetcher).createDesignDraft(input),
    draft,
  );
  assert.deepEqual(
    JSON.parse(calls.find((call) => call.key === DRAFTS).body),
    input,
  );
});
