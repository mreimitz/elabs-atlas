import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import {
  MCP_ENVIRONMENT,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createNoMail, mailPort } from "../../server/managed/mail.mjs";
import { createFeedbackServices } from "../../server/managed/feedback-services.mjs";
import { createAnnouncementServices } from "../../server/managed/announcement-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  API_KEY_CREDENTIAL,
  generateApiKeySecret,
  parseApiKeyPepper,
  parseApiKeySecret,
} from "../../server/managed/api-keys.mjs";
import {
  API_KEY_SECRET,
  bearerSecret,
} from "../../server/managed/mcp/transport.mjs";
import { classifyMessage } from "../../server/managed/mcp/protocol.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

const cursorKeys = `k1:${"A".repeat(43)}`;

// A store that is never reached: composition only builds services.
const fakeStore = () => ({
  ready: async () => true,
  read: async () => {
    throw new Error("not used");
  },
  transaction: async () => {
    throw new Error("not used");
  },
  close: async () => {},
});

/** Records every factory call and returns stub services tagged by factory. */
function recordingSeams(overrides = {}) {
  const built = {};
  const calls = [];
  const factory = (name, methods) => (config) => {
    calls.push({ name, config });
    const service = Object.fromEntries(
      methods.map((method) => [
        method,
        async (input) => ({ service: name, method, input }),
      ]),
    );
    built[name] = service;
    return service;
  };
  return {
    built,
    calls,
    seams: {
      store: fakeStore(),
      createReadServices: factory("read", [
        "session",
        "scan",
        "folder",
        "authoringDocument",
        "revisionSnapshot",
        "revisionAuthors",
        "personal",
        "shared",
        "public",
        "review",
        "publication",
        "publishedDocument",
        "publicationSnapshot",
        "search",
      ]),
      createHistoryServices: factory("history", [
        "scan",
        "revision",
        "compare",
      ]),
      createContentServices: factory("content", [
        "create",
        "save",
        "restoreRevision",
        "copy",
      ]),
      createFolderServices: factory("folder", [
        "create",
        "setGrants",
        "inspectGrants",
        "sendShareEmail",
        "ensurePersonalRoot",
        "ensurePersonalArea",
        "ensurePublicArea",
        "listOrphanedFolders",
        "reassignOrphanOwner",
      ]),
      createDesignDefaultServices: factory("designDefault", ["setDefault"]),
      // DG-399 D7a: the single sign-on settings after setup.
      createSignInSettingsServices: factory("signInSettings", [
        "read",
        "beginTest",
        "completeTest",
        "save",
      ]),
      createAdminServices: factory("admin", [
        "gate",
        "listUsers",
        "getUser",
        "suspend",
        "unsuspend",
        "signOut",
        "setAdministrator",
      ]),
      createReviewServices: factory("review", [
        "submit",
        "decide",
        "approve",
        "proposal",
        "reconcilePlan",
      ]),
      createMoveServices: factory("move", ["preview", "commit"]),
      createDeletionServices: factory("deletion", [
        "deleteDocument",
        "deletedDocument",
        "scanDeleted",
        "restoreDeleted",
        "deletedFolder",
        "scanDeletedFolders",
        "restoreDeletedFolder",
      ]),
      ...overrides,
    },
  };
}

test("DG-597: only the auditExportSettleMs seam shortens the audit export's settle time", () => {
  const settleOf = (extra) => {
    const { calls, seams } = recordingSeams(extra);
    composeManagedServices({
      services: { identity: configInput, cursorKeys },
      seams,
    });
    return calls.find((call) => call.name === "admin").config;
  };
  // Without the seam (start.mjs passes none) the services keep their default.
  assert.equal("auditExportSettleMs" in settleOf({}), false);
  assert.equal(
    settleOf({ auditExportSettleMs: 3000 }).auditExportSettleMs,
    3000,
  );
});

test("composition builds history and deletion adapters over the shared service instances", async () => {
  const { built, calls, seams } = recordingSeams();
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams,
  });
  const { dependencies } = composed;
  assert.ok(Object.isFrozen(dependencies.history));
  assert.ok(Object.isFrozen(dependencies.deletions));
  // Each policy-checked service is built exactly once.
  assert.deepEqual(calls.map((call) => call.name).sort(), [
    "admin",
    "content",
    "deletion",
    "designDefault",
    "folder",
    "history",
    "move",
    "read",
    "review",
    // DG-399 D7a: the single sign-on settings after setup.
    "signInSettings",
  ]);
  // History services receive the same content instance the write adapter uses.
  const historyConfig = calls.find((call) => call.name === "history").config;
  assert.equal(historyConfig.contentServices, built.content);
  const deletionConfig = calls.find((call) => call.name === "deletion").config;
  assert.deepEqual(Object.keys(deletionConfig).sort(), [
    "administratorEvidence",
    "clock",
    "onCatalogChange",
    // DG-150: the logger of the part change drain after a trash.
    "partNotices",
    "roleMaps",
    "store",
    "tenantId",
  ]);
  assert.equal(deletionConfig.tenantId, configInput.tenantId);
  // DG-337: one role-map cache per process, the same instance for every
  // service built over the composition's store, the read services included.
  const readConfig = calls.find((call) => call.name === "read").config;
  assert.equal(typeof deletionConfig.roleMaps?.roleMap, "function");
  for (const call of calls)
    if (call.config?.roleMaps !== undefined)
      assert.equal(call.config.roleMaps, deletionConfig.roleMaps, call.name);
  assert.equal(readConfig.roleMaps, deletionConfig.roleMaps);

  // Routes see only adapter methods: no store, repository or directory.
  assert.deepEqual(Object.keys(dependencies.history).sort(), [
    "compareRevisions",
    "restoreRevision",
    "revisionSnapshot",
  ]);
  assert.deepEqual(Object.keys(dependencies.deletions).sort(), [
    "getDeleted",
    "getDeletedFolder",
    "listDeleted",
    "listDeletedFolders",
    "pagination",
    "restoreDeleted",
    "restoreDeletedFolder",
    "softDelete",
    "tenantId",
  ]);
  assert.equal(
    dependencies.deletions.pagination,
    dependencies.reads.pagination,
  );
  assert.equal(dependencies.deletions.tenantId, configInput.tenantId);

  const actor = { id: "actor" };
  assert.equal(
    (await dependencies.history.compareRevisions({ actor })).service,
    "history",
  );
  assert.equal(
    (await dependencies.history.revisionSnapshot({ actor })).service,
    "read",
  );
  assert.equal(
    (await dependencies.history.restoreRevision({ actor })).service,
    "content",
  );
  assert.equal(
    (await dependencies.writes.saveRevision({ actor })).service,
    "content",
  );
  assert.equal(
    (await dependencies.deletions.softDelete({ actor })).service,
    "deletion",
  );
  // GitHub #16: the folder Trash runs on the same deletion services.
  assert.equal(
    (await dependencies.deletions.restoreDeletedFolder({ actor })).service,
    "deletion",
  );
  // DG-109: private copies are composed over the write adapter's content
  // services; the route sees only the frozen adapter method.
  assert.ok(Object.isFrozen(dependencies.copies));
  assert.deepEqual(Object.keys(dependencies.copies), ["createCopy"]);
  const copied = await dependencies.copies.createCopy({
    actor,
    input: { sourcePublicationId: "p", destinationFolderId: "f" },
    requestId: "r",
  });
  assert.equal(copied.service, "content");
  assert.equal(copied.method, "copy");
  assert.equal(copied.input.destinationFolderId, "f");
  await composed.close();
});

test("without a copy-capable content service the composition fails closed", () => {
  const { seams } = recordingSeams({
    createContentServices: () => ({
      create: async () => ({}),
      save: async () => ({}),
      restoreRevision: async () => ({}),
    }),
  });
  assert.throws(
    () =>
      composeManagedServices({
        services: { identity: configInput, cursorKeys },
        seams,
      }),
    /Copy adapter requires content services/,
  );
});

test("composition builds personal, proposal and move adapters over the same instances", async () => {
  const { built, calls, seams } = recordingSeams();
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams,
  });
  const { dependencies } = composed;
  for (const name of ["personal", "proposals", "moves"])
    assert.ok(Object.isFrozen(dependencies[name]), name);
  // Review and move services get exactly the shared service configuration;
  // review also gets the DG-210 notifier and (DG-259) the shipped icon reader
  // its product icon projection compares against, move (DG-256) the write adapter's
  // content services for a sub-product move's `children` saves. DG-315: review
  // also gets the content services, whose prepared save an approval that
  // merges a stale proposal writes the merged text with.
  for (const [name, extra] of [
    // DG-586: an approval into a table moves its rows' links as a save does.
    [
      "review",
      [
        "applyTableDefinition",
        "contentServices",
        "notifier",
        "partNotices",
        "shippedIcon",
        // DG-588: a request about a table fixes and publishes its rows.
        "tablePublishing",
      ],
    ],
    ["move", ["content"]],
  ]) {
    const config = calls.find((call) => call.name === name).config;
    assert.deepEqual(
      Object.keys(config).sort(),
      [
        "administratorEvidence",
        "clock",
        "onCatalogChange",
        "roleMaps",
        "store",
        "tenantId",
        ...extra,
      ].sort(),
    );
    assert.equal(config.tenantId, configInput.tenantId);
  }
  assert.equal(
    calls.find((call) => call.name === "move").config.content,
    built.content,
  );
  // Routes see only adapter methods and the read adapter's cursors.
  assert.deepEqual(Object.keys(dependencies.personal).sort(), [
    "catalogArea",
    "designArea",
    // DG-603: one design system and the list of them, read through the personal adapter.
    "designSystem",
    // DG-607: one design system's DESIGN.md export, read the same way.
    "designSystemExport",
    "designSystems",
    "listShared",
    "pagination",
    "personal",
    "public",
    "tenantId",
  ]);
  assert.deepEqual(Object.keys(dependencies.moves).sort(), [
    "commitMove",
    "previewMove",
  ]);
  for (const name of ["personal", "proposals"]) {
    assert.equal(dependencies[name].pagination, dependencies.reads.pagination);
    assert.equal(dependencies[name].tenantId, configInput.tenantId);
    for (const forbidden of ["store", "directory", "repositories"])
      assert.equal(dependencies[name][forbidden], undefined);
  }

  const actor = { id: "actor" };
  // The first Personal page provisions through the write adapter's folder
  // services, then reads through the shared read services.
  const personal = await dependencies.personal.personal({
    actor,
    position: null,
    limit: 10,
  });
  assert.equal(personal.service, "read");
  assert.equal(personal.method, "personal");
  assert.equal(
    (await dependencies.personal.listShared({ actor })).method,
    "shared",
  );
  assert.equal(
    (await dependencies.writes.createFolder({ actor })).service,
    "folder",
  );
  assert.equal(
    (await dependencies.writes.sendShareEmail({ actor })).method,
    "sendShareEmail",
  );
  assert.equal(
    (await dependencies.proposals.getProposal({ actor })).service,
    "review",
  );
  assert.equal(
    (await dependencies.proposals.getPublication({ actor })).service,
    "read",
  );
  assert.equal(
    (await dependencies.moves.commitMove({ actor, input: {} })).service,
    "move",
  );
  // One instance each: the same folder services provision Personal roots
  // and create folders; the proposal reads use the session's read services.
  assert.equal(calls.filter((call) => call.name === "folder").length, 1);
  assert.equal(calls.filter((call) => call.name === "read").length, 1);
  assert.ok(built.folder.ensurePersonalRoot);
  await composed.close();
});

test("revision reads add the author display from the read services", async () => {
  const author = { id: "a", displayName: "Ada" };
  const requests = [];
  const together = [];
  const { seams } = recordingSeams({
    createHistoryServices: () => ({
      scan: async () => ({
        items: [{ id: "r1" }, { id: "r2" }],
        exhausted: true,
        nextPosition: null,
        policyVersion: "4",
      }),
      revision: async () => {
        throw new Error("one revision is read with its author");
      },
      // DG-337: one transaction for the revision and its author.
      revisionWithAuthor: async (input) => {
        together.push(input);
        return { id: input.revisionId, author: { ...author, id: "own" } };
      },
      compare: async () => ({}),
    }),
    createReadServices: () => ({
      ...Object.fromEntries(
        [
          "session",
          "scan",
          "folder",
          "authoringDocument",
          "revisionSnapshot",
          "personal",
          "shared",
          "public",
          "review",
          "publication",
          "publishedDocument",
          "publicationSnapshot",
          "search",
        ].map((name) => [name, async () => ({})]),
      ),
      revisionAuthors: async (input) => {
        requests.push(input);
        return input.revisionIds.map((id) => ({ ...author, id }));
      },
    }),
  });
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams,
  });
  const actor = { id: "actor" };
  const page = await composed.dependencies.reads.listRevisions({
    actor,
    documentId: "d",
    position: null,
    limit: 2,
  });
  assert.deepEqual(page, {
    items: [
      { id: "r1", author: { id: "r1", displayName: "Ada" } },
      { id: "r2", author: { id: "r2", displayName: "Ada" } },
    ],
    exhausted: true,
    nextPosition: null,
    policyVersion: "4",
  });
  assert.deepEqual(
    await composed.dependencies.reads.getRevision({
      actor,
      documentId: "d",
      revisionId: "r9",
    }),
    { id: "r9", author: { id: "own", displayName: "Ada" } },
  );
  // The page names its authors through the read services; the single
  // revision read brings its own, in one call with exactly its arguments.
  assert.deepEqual(requests, [
    { actor, documentId: "d", revisionIds: ["r1", "r2"] },
  ]);
  assert.deepEqual(together, [{ actor, documentId: "d", revisionId: "r9" }]);
  await composed.close();
});

test("the composed reads offer component_list's kind-selected candidate query", async () => {
  // DG-332: component_list reads its candidates through `reads.listByKind`;
  // without it on the composed adapter every hosted call failed with
  // service-unavailable (a TypeError), while the unit fakes had it.
  const asked = [];
  const answer = {
    items: [],
    exhausted: true,
    nextPosition: null,
    policyVersion: "1",
  };
  const { seams } = recordingSeams({
    createReadServices: () => ({
      ...Object.fromEntries(
        [
          "session",
          "scan",
          "folder",
          "authoringDocument",
          "revisionSnapshot",
          "revisionAuthors",
          "personal",
          "shared",
          "public",
          "review",
          "publication",
          "publishedDocument",
          "publicationSnapshot",
          "search",
        ].map((name) => [name, async () => ({})]),
      ),
      listByKind: async (input) => {
        asked.push(input);
        return answer;
      },
    }),
  });
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams,
  });
  const actor = { id: "actor" };
  const input = { actor, kinds: ["component"], position: null, limit: 100 };
  assert.equal(
    await composed.dependencies.reads.listByKind({ ...input, extra: 1 }),
    answer,
  );
  assert.deepEqual(asked, [input]);
  await composed.close();
});

test("DG-403 B2: the one composed mail port reaches the invitation, sharing, fix notice and announcement services", async () => {
  const port = mailPort({ adapter: "none", system: createNoMail() });
  const asked = [];
  const received = {};
  const recording = (name, real) => (config) => {
    received[name] = config.mail;
    return real(config);
  };
  const { calls, seams } = recordingSeams({
    createMail: (options) => {
      asked.push(options.identityKind);
      return port;
    },
    createFeedbackServices: recording("feedback", createFeedbackServices),
    createAnnouncementServices: recording(
      "announcement",
      createAnnouncementServices,
    ),
  });
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams,
  });
  const config = (name) => calls.find((call) => call.name === name).config;
  assert.deepEqual(asked, ["entra"]);
  // Invitation email (admin), folder and asset sharing email (folder), fix
  // notices (feedback) and announcements: the same port instance.
  assert.equal(config("admin").mail, port, "admin");
  assert.equal(config("folder").mail, port, "folder");
  assert.equal(received.feedback, port, "feedback");
  assert.equal(received.announcement, port, "announcement");
  await composed.close();
});

test("administration shares one administrator group seam and one credential revocation registry", async () => {
  const groupSeam = createGroupAdministratorEvidence({
    tenantId: configInput.tenantId,
    groupObjectId: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
  });
  const { built, calls, seams } = recordingSeams({
    administratorEvidence: groupSeam,
  });
  // DG-399 D7a: the start's setup environment and the keys a stored
  // setting filled reach the single sign-on settings services as given.
  const setup = Object.freeze({
    environment: {},
    publicOrigin: configInput.origin,
  });
  const storedSetupKeys = Object.freeze(["ATLAS_AUTH_SSO_ISSUER"]);
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys, setup, storedSetupKeys },
    seams,
  });
  const config = (name) => calls.find((call) => call.name === name).config;
  // Read (Session v2 role), folder (bootstrap, orphans, recovery),
  // administration and design default (DG-325) services decide
  // "administrator" with the same seam.
  for (const name of [
    "read",
    "folder",
    "admin",
    "designDefault",
    "signInSettings",
  ])
    assert.equal(config(name).administratorEvidence, groupSeam, name);
  assert.equal(calls.filter((c) => c.name === "signInSettings").length, 1);
  assert.equal(config("signInSettings").storedSetupKeys, storedSetupKeys);
  assert.equal(config("signInSettings").setup, setup);
  assert.deepEqual(Object.keys(config("admin")).sort(), [
    "administratorEvidence",
    // DG-398: an email invitation has a link only under `invitation`.
    "admissionPolicy",
    "clock",
    "credentialRevocations",
    "directory",
    // DG-399 B2: whether an email invitation is usable under single sign-on.
    "googleSignIn",
    // DG-397: the composed identity's kind, recorded for an invitee.
    "identityProvider",
    // DG-309: the invitation email limit is shared with the feedback fix
    // notice email.
    "invitationEmailLimit",
    "invitationOrigin",
    // DG-403: the mail port (contract E1) the invitation email goes through.
    "mail",
    "onCatalogChange",
    // DG-509: whether email and password are everyone's; off without single
    // sign-on, an email invitation carries no link.
    "passwordSignIn",
    "principalSearchLimiter",
    "roleMaps",
    "store",
    "tenantId",
  ]);
  // The invitation email names the configured public origin, never a
  // request header (owner decision 2026-10-11).
  assert.equal(config("admin").invitationOrigin, configInput.origin);
  // So does the sharing email (DG-133).
  assert.equal(config("folder").shareEmailOrigin, configInput.origin);
  // The one registry is the composition's, never a route dependency, and
  // carries the personal API key hook.
  const registry = composed.credentialRevocations;
  assert.equal(config("admin").credentialRevocations, registry);
  assert.equal(typeof registry.register, "function");
  assert.deepEqual(registry.kinds(), ["api-key"]);
  for (const [name, adapter] of Object.entries(composed.dependencies))
    for (const value of Object.values(adapter)) {
      assert.notEqual(value, registry, name);
      assert.notEqual(value, groupSeam, name);
    }
  const { admin, reads, sessions } = composed.dependencies;
  assert.ok(Object.isFrozen(admin));
  assert.deepEqual(Object.keys(admin).sort(), [
    "addStarterContent",
    // DG-615: an administrator erases one person's form answers and sees their counts.
    "eraseUserAnswers",
    "gate",
    // DG-399 D7a: the single sign-on settings after setup.
    "getSignInSettings",
    "getUser",
    "listOrphanedFolders",
    "listUsers",
    "pagination",
    "putSignInSettings",
    "recoverOwnership",
    "setAdministrator",
    // DG-325: decided with the administrator seam above.
    "setDesignDefault",
    "signOut",
    "startSignInSettingsTest",
    "starterContent",
    "suspend",
    "tenantId",
    "unsuspend",
    "userAnswers",
  ]);
  assert.equal(admin.pagination, reads.pagination);
  assert.equal(admin.tenantId, configInput.tenantId);
  const actor = { id: "actor" };
  // DG-399 D7a: the test sign-in's callback reaches the services the
  // administration adapter wraps.
  assert.equal(composed.dependencies.signInSettings, built.signInSettings);
  assert.deepEqual(await admin.getSignInSettings({ actor }), {
    service: "signInSettings",
    method: "read",
    input: { actor },
  });
  assert.equal((await admin.listUsers({ actor })).service, "admin");
  assert.equal((await admin.suspend({ actor })).method, "suspend");
  // Orphans and recovery use the same folder service instance as the writes.
  assert.equal(calls.filter((call) => call.name === "folder").length, 1);
  assert.equal((await admin.listOrphanedFolders({ actor })).service, "folder");
  assert.equal(
    (await admin.recoverOwnership({ actor })).method,
    "reassignOrphanOwner",
  );
  // The read service decides the Session v2 role; composition passes no role.
  assert.deepEqual((await sessions.read(actor)).input, { actor });
  await composed.close();

  // Without an injected seam the default one is still shared and names nobody.
  const plain = recordingSeams();
  const defaults = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: plain.seams,
  });
  const seamOf = (name) =>
    plain.calls.find((call) => call.name === name).config.administratorEvidence;
  assert.equal(seamOf("read"), seamOf("folder"));
  assert.equal(seamOf("folder"), seamOf("admin"));
  assert.equal(seamOf("admin"), seamOf("designDefault"));
  assert.equal(seamOf("admin").configured, false);
  assert.equal(seamOf("admin").groupObjectId, null);
  await defaults.close();
});

const pepper = Buffer.alloc(32, 5).toString("base64url");

test("personal API keys and hosted MCP share the composition's one credential registry", async () => {
  const keyCalls = [];
  const authCalls = [];
  const { calls, seams } = recordingSeams({
    createApiKeyServices: (config) => {
      keyCalls.push(config);
      return {
        list: async (input) => ({ service: "keys", method: "list", input }),
        create: async (input) => ({ service: "keys", method: "create", input }),
        revoke: async (input) => ({ service: "keys", method: "revoke", input }),
      };
    },
    createApiKeyAuthentication: (config) => {
      authCalls.push(config);
      return { authenticateApiKey: async () => ({}) };
    },
  });
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys,
      apiKeyPepper: pepper,
      mcpEnabled: true,
    },
    seams,
  });
  const registry = composed.credentialRevocations;
  assert.deepEqual(registry.kinds(), [API_KEY_CREDENTIAL]);
  assert.equal(composed.status.apiKeys, "configured");
  // Administration, the key services and key authentication: one registry.
  const admin = calls.find((call) => call.name === "admin").config;
  assert.equal(admin.credentialRevocations, registry);
  assert.equal(keyCalls.length, 1);
  assert.deepEqual(Object.keys(keyCalls[0]).sort(), [
    "administratorEvidence",
    "clock",
    "credentialRevocations",
    "onCatalogChange",
    "pepper",
    "roleMaps",
    "store",
    "tenantId",
  ]);
  assert.equal(keyCalls[0].credentialRevocations, registry);
  assert.equal(keyCalls[0].store, seams.store);
  assert.equal(keyCalls[0].tenantId, configInput.tenantId);
  assert.deepEqual(keyCalls[0].pepper, parseApiKeyPepper(pepper));
  assert.equal(authCalls.length, 1);
  assert.equal(authCalls[0].credentialRevocations, registry);
  assert.deepEqual(authCalls[0].pepper, parseApiKeyPepper(pepper));
  assert.equal(authCalls[0].config.tenantId, configInput.tenantId);
  assert.equal(typeof authCalls[0].principals.inspect, "function");
  // Routes see the frozen key adapter and the MCP adapter only.
  const { apiKeys, mcp } = composed.dependencies;
  assert.ok(Object.isFrozen(apiKeys));
  assert.deepEqual(Object.keys(apiKeys).sort(), ["create", "list", "revoke"]);
  const actor = { id: "actor" };
  assert.equal((await apiKeys.revoke({ actor, keyId: "k" })).method, "revoke");
  assert.ok(Object.isFrozen(mcp));
  assert.deepEqual(Object.keys(mcp).sort(), [
    "actorShaped",
    "authenticate",
    "limiter",
    "originAllowed",
    "protocol",
    // DG-334: the tool groups saved on the request's API key.
    "storedGroups",
  ]);
  // Every adapter tool, administration and validation included.
  const tools = mcp.protocol.toolNames();
  for (const name of [
    "workspace_tree",
    "spec_validate",
    "admin_users_list",
    "catalog_read",
  ])
    assert.ok(tools.includes(name), name);
  // DG-557: a document from a template, charts included, is made over /mcp too.
  assert.ok(tools.includes("document_create"), "document_create");
  // The tools name web addresses on the configured public origin.
  const listed = await mcp.protocol.request(
    classifyMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    { requestId: "req-1", logger: () => {}, era: "legacy" },
  );
  assert.match(
    listed.result.tools.find((entry) => entry.name === "session_get")
      .description,
    /appBaseUrl/,
  );
  for (const [name, adapter] of Object.entries(composed.dependencies))
    for (const value of Object.values(adapter)) {
      assert.notEqual(value, registry, name);
      assert.notEqual(value, keyCalls[0].pepper, name);
    }
  // The status names the pepper's state, never its value.
  assert.equal(JSON.stringify(composed.status).includes(pepper), false);
  await composed.close();

  // Without a valid pepper: no key services, the MCP endpoint still
  // composed (its key authentication refuses every key), the hook still
  // registered, readiness unaffected.
  for (const [apiKeyPepper, status] of [
    [undefined, "unconfigured"],
    ["not-a-pepper", "invalid"],
  ]) {
    const plain = recordingSeams();
    const without = composeManagedServices({
      services: {
        identity: configInput,
        cursorKeys,
        apiKeyPepper,
        mcpEnabled: true,
      },
      seams: plain.seams,
    });
    assert.equal(without.status.apiKeys, status);
    assert.equal(without.dependencies.apiKeys, undefined);
    assert.equal(typeof without.dependencies.mcp?.authenticate, "function");
    assert.deepEqual(without.credentialRevocations.kinds(), ["api-key"]);
    await assert.rejects(
      without.dependencies.mcp.authenticate(
        generateApiKeySecret(randomUUID()),
        {
          requestId: "r1",
        },
      ),
      { code: "identity-unavailable" },
    );
    for (const name of ["store", "policy", "identity"])
      assert.equal(typeof without.dependencies[name].health, "function");
    await without.close();
  }
});

// DG-397 fix round 1: over HTTP through createManagedServer, an allowlisted
// path under /api/identity/better-auth/ reaches the adapter (and so the
// engine), any other path there answers 404 without reaching the engine,
// and the mount sits before managedRoute: an unauthenticated POST without a
// CSRF token is answered by the engine, not refused as a managed route.
// DG-399 B2: with single sign-on an email invitation is usable only through
// a Google sign-in, so administration learns whether Google is configured
// (both keys set) from composition; without it an invitation is refused.
test("administration is told googleSignIn true with Google keys and false without", async (t) => {
  const { betterAuthInput, fakeBetterAuthEngine } =
    await import("./helpers/better-auth-fake.mjs");
  for (const [google, expected] of [
    [{ clientId: "atlas-test.apps.example", clientSecret: "g-secret" }, true],
    [undefined, false],
  ]) {
    const { calls, seams } = recordingSeams();
    const composed = composeManagedServices({
      services: {
        identity: betterAuthInput(google ? { google } : {}),
        identityProvider: "better-auth",
        cursorKeys,
      },
      seams: { ...seams, identityEngine: fakeBetterAuthEngine() },
    });
    t.after(() => composed.close());
    const admin = calls.find((call) => call.name === "admin").config;
    assert.equal(
      admin.googleSignIn,
      expected,
      google ? "Google keys set" : "no Google keys",
    );
  }
});

test("better-auth routes over HTTP: allowlisted paths reach the adapter, others 404, mounted before managed routes", async (t) => {
  const { betterAuthInput, fakeBetterAuthEngine } =
    await import("./helpers/better-auth-fake.mjs");
  const engine = fakeBetterAuthEngine();
  const seen = [];
  const handle = engine.handle;
  engine.handle = async (request) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`);
    return handle(request);
  };
  const composed = composeManagedServices({
    services: {
      identity: betterAuthInput(),
      identityProvider: "better-auth",
      cursorKeys,
    },
    seams: { ...recordingSeams().seams, identityEngine: engine },
  });
  t.after(() => composed.close());
  const call = await serveComposed(t, composed.dependencies);
  const post = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: betterAuthInput().origin,
    },
    body: "{}",
  };
  const signIn = await call("/api/identity/better-auth/sign-in/email", post);
  assert.equal(signIn.status, 200);
  // DG-397 B2: a successful sign-in answers the fixed {}, never the engine's body.
  assert.deepEqual(signIn.json, {});
  assert.equal(signIn.headers["cache-control"], "no-store");
  assert.equal(
    (await call("/api/identity/better-auth/sign-out", post)).status,
    200,
  );
  assert.deepEqual(seen, [
    "POST /api/identity/better-auth/sign-in/email",
    "POST /api/identity/better-auth/sign-out",
  ]);
  for (const [path, options] of [
    ["/api/identity/better-auth/sign-up/email", post],
    ["/api/identity/better-auth/get-session", {}],
    ["/api/identity/better-auth/sign-in/email", {}],
  ]) {
    const answer = await call(path, options);
    // The adapter's own 404, not a managed route's.
    assert.equal(answer.status, 404, path);
    assert.deepEqual(answer.json, {
      error: "Resource was not found.",
      code: "not-found",
      requestId: answer.headers["x-request-id"],
    });
  }
  // A cross-site form post is refused by the adapter, before the engine.
  const crossSite = await call("/api/identity/better-auth/sign-in/email", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: "https://evil.example",
    },
    body: "email=a%40b.test&password=x",
  });
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.json.code, "csrf-invalid");
  assert.equal(seen.length, 2, "a refused request never reaches the engine");
});

// Review round 1 of DG-397 B2: with another identity kind the methods path
// is not an Atlas route. Nothing mounts it, so the foundation answers it as
// any unknown /api/ path without a session: 401 authentication-required
// (server/managed/app.mjs), which the sign-in page reads as "no personal
// sign-in methods" (src/managed/sign-in/sign-in-methods.ts).
test("an Entra composition answers the Better Auth methods path with the foundation's 401", async (t) => {
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: recordingSeams().seams,
  });
  t.after(() => composed.close());
  assert.equal(composed.dependencies.identityRoutes, undefined);
  const call = await serveComposed(t, composed.dependencies);
  const answer = await call("/api/identity/better-auth/methods", {
    headers: { accept: "application/json" },
  });
  assert.equal(answer.status, 401);
  assert.equal(answer.json.code, "authentication-required");
});

/** A served composition: readiness probes stubbed true, nothing else changed. */
async function serveComposed(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-switch-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const healthy = { health: async () => true };
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      ...dependencies,
      identity: healthy,
      policy: healthy,
      store: healthy,
    },
    logger: () => {},
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;
  return (path, { method = "GET", headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port, path, method, headers, agent: false },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString();
            resolve({
              status: res.statusCode,
              headers: res.headers,
              json: text ? JSON.parse(text) : undefined,
            });
          });
        },
      );
      req.on("error", reject);
      req.end(body);
    });
}

/** Key services and key authentication that record being built or used. */
function switchSeams() {
  const record = { keyServices: 0, keyAuthentication: 0, lookups: 0 };
  const plain = recordingSeams({
    createApiKeyServices: () => {
      record.keyServices++;
      return {
        list: async () => ({ items: [] }),
        create: async () => ({}),
        revoke: async () => {},
      };
    },
    createApiKeyAuthentication: () => {
      record.keyAuthentication++;
      return {
        authenticateApiKey: async () => {
          record.lookups++;
          throw new Error("no key lookup in this test");
        },
      };
    },
  });
  return { ...plain, record };
}

test("the hosted MCP operator switch is off unless exactly true; off, /mcp is 503 before any key lookup and keys are unaffected", async (t) => {
  // Configuration: only the exact text "true" turns the switch on.
  assert.equal(MCP_ENVIRONMENT, "ATLAS_MCP_ENABLED");
  for (const value of [
    undefined,
    "",
    "false",
    "0",
    "1",
    "yes",
    "on",
    "TRUE",
    "True",
    " true",
    "true ",
    "true\n",
  ])
    assert.equal(
      loadManagedConfig(value === undefined ? {} : { [MCP_ENVIRONMENT]: value })
        .services.mcpEnabled,
      false,
      JSON.stringify(value),
    );
  assert.equal(
    loadManagedConfig({ [MCP_ENVIRONMENT]: "true" }).services.mcpEnabled,
    true,
  );
  // Composition: only a boolean true composes the endpoint.
  for (const mcpEnabled of [undefined, false, "true", 1]) {
    const { seams, record } = switchSeams();
    const logs = [];
    const off = composeManagedServices({
      services: {
        identity: configInput,
        cursorKeys,
        apiKeyPepper: pepper,
        mcpEnabled,
      },
      seams,
      logger: (entry) => logs.push(entry),
    });
    assert.equal(off.dependencies.mcp, undefined, String(mcpEnabled));
    assert.equal(off.status.mcp, "disabled");
    assert.equal(
      logs.find((entry) => entry.event === "managed-services-composed").mcp,
      "disabled",
    );
    // No key authentication is even built; the key routes keep theirs.
    assert.equal(record.keyAuthentication, 0);
    assert.equal(record.keyServices, 1);
    assert.equal(off.status.apiKeys, "configured");
    assert.deepEqual(Object.keys(off.dependencies.apiKeys).sort(), [
      "create",
      "list",
      "revoke",
    ]);
    assert.deepEqual(off.credentialRevocations.kinds(), ["api-key"]);
    await off.close();
  }

  // Served with the switch off: readiness says so, and every POST /mcp is
  // 503 mcp-disabled whatever it carries, before Origin, bearer or body.
  const { seams, record } = switchSeams();
  const off = composeManagedServices({
    services: { identity: configInput, cursorKeys, apiKeyPepper: pepper },
    seams,
  });
  t.after(() => off.close());
  const offCall = await serveComposed(t, off.dependencies);
  const ready = await offCall("/health/ready");
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.json, {
    status: "ready",
    mode: "managed",
    mcp: "disabled",
  });
  const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}';
  for (const headers of [
    {},
    { Authorization: `Bearer ${generateApiKeySecret(randomUUID())}` },
    { Authorization: "Bearer not-a-key", Origin: "https://evil.example" },
    { Cookie: `__Host-atlas_session=${"A".repeat(43)}` },
  ]) {
    const refused = await offCall("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: ping,
    });
    assert.equal(refused.status, 503, JSON.stringify(headers));
    assert.equal(refused.json.jsonrpc, "2.0");
    assert.equal(refused.json.id, null);
    assert.equal(refused.json.error.data.code, "mcp-disabled");
    assert.equal(refused.headers["www-authenticate"], undefined);
  }
  assert.equal(record.lookups, 0, "no key was looked up");
  assert.equal((await offCall("/mcp")).status, 405);
  // The key routes are still mounted with their services (a session is
  // still required, as always).
  assert.equal((await offCall("/api/v1/me/api-keys")).status, 401);

  // Switched on: composed, readiness says so, and the bearer is required.
  const on = switchSeams();
  const enabled = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys,
      apiKeyPepper: pepper,
      mcpEnabled: true,
    },
    seams: on.seams,
  });
  t.after(() => enabled.close());
  assert.equal(enabled.status.mcp, "enabled");
  assert.equal(on.record.keyAuthentication, 1);
  const onCall = await serveComposed(t, enabled.dependencies);
  assert.equal((await onCall("/health/ready")).json.mcp, "enabled");
  const challenged = await onCall("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: ping,
  });
  assert.equal(challenged.status, 401);
  assert.equal(challenged.json.error.data.code, "authentication-required");
  assert.match(challenged.headers["www-authenticate"], /^Bearer /);
  assert.equal(on.record.lookups, 0, "no bearer, no lookup");
});

test("the composed server serves the MCP skills beside identity, stamped with its release (DG-333)", (t) => {
  for (const [releaseVersion, build] of [
    ["2026.11.24", "2026.11.24"],
    [null, "development"],
  ]) {
    const { seams } = recordingSeams();
    const composed = composeManagedServices({
      services: { identity: configInput, cursorKeys },
      seams,
      releaseVersion,
    });
    t.after(() => composed.close());
    assert.equal(composed.dependencies.skills.list().build, build);
  }
  const { seams } = recordingSeams();
  const bare = composeManagedServices({ services: {}, seams });
  t.after(() => bare.close());
  assert.equal(bare.dependencies.identity, undefined);
  assert.equal(bare.dependencies.skills, undefined);
});

test("the composed log reports whether the change stream is served", async (t) => {
  for (const [eventStreamEnabled, expected] of [
    [undefined, "disabled"],
    [false, "disabled"],
    ["true", "disabled"],
    [true, "enabled"],
  ]) {
    const { seams } = switchSeams();
    const logs = [];
    const composed = composeManagedServices({
      services: { identity: configInput, cursorKeys, eventStreamEnabled },
      seams,
      logger: (entry) => logs.push(entry),
    });
    t.after(() => composed.close());
    assert.equal(
      composed.dependencies.events === undefined ? "disabled" : "enabled",
      expected,
      String(eventStreamEnabled),
    );
    assert.equal(
      logs.find((entry) => entry.event === "managed-services-composed").events,
      expected,
      String(eventStreamEnabled),
    );
  }
});

test("the change stream lifetime setting reaches the stream hub", (t) => {
  for (const [eventStreamLifetimeMs, expected] of [
    [undefined, 30 * 60 * 1000],
    [600_000, 600_000],
  ]) {
    const { seams } = switchSeams();
    const composed = composeManagedServices({
      services: {
        identity: configInput,
        cursorKeys,
        eventStreamEnabled: true,
        ...(eventStreamLifetimeMs === undefined
          ? {}
          : { eventStreamLifetimeMs }),
      },
      seams,
    });
    t.after(() => composed.close());
    assert.equal(composed.dependencies.events.limits.lifetimeMs, expected);
    assert.equal(
      composed.dependencies.events.limits.heartbeatMs,
      10_000,
      "only the lifetime changes",
    );
  }
});

test("every issued API key secret passes the MCP bearer parser", () => {
  for (let i = 0; i < 2000; i++) {
    const keyId = randomUUID();
    const secret = generateApiKeySecret(keyId);
    assert.equal(secret.length, 70);
    assert.match(secret, API_KEY_SECRET);
    assert.equal(parseApiKeySecret(secret).keyId, keyId);
    for (const scheme of ["Bearer", "bearer", "BEARER"])
      assert.equal(
        bearerSecret({
          headersDistinct: { authorization: [`${scheme} ${secret}`] },
        }),
        secret,
      );
  }
});

test("without cursor keys neither history nor deletion routes get services", async () => {
  const { calls, seams } = recordingSeams();
  const composed = composeManagedServices({
    services: { identity: configInput, apiKeyPepper: pepper, mcpEnabled: true },
    seams,
  });
  assert.equal(composed.status.mcp, "disabled");
  for (const name of [
    "reads",
    "writes",
    "history",
    "deletions",
    "personal",
    "proposals",
    "moves",
    "admin",
    "apiKeys",
    "mcp",
  ])
    assert.equal(composed.dependencies[name], undefined, name);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["read"],
  );
  await composed.close();
});

test("an incomplete service seam fails composition instead of mounting a partial adapter", () => {
  const { seams } = recordingSeams({
    createReadServices: () => ({ session: async () => ({}) }),
  });
  assert.throws(
    () =>
      composeManagedServices({
        services: { identity: configInput, cursorKeys },
        seams,
      }),
    /Revision reads require the revision author projection/,
  );
  for (const [factory, message] of [
    // The reconcile services are built over the review services before the
    // proposal adapter, so an empty review seam fails there first.
    [
      "createReviewServices",
      /Invalid managed (proposal adapter|reconcile) configuration/,
    ],
    ["createMoveServices", /Move routes require move services/],
    ["createFolderServices", /Invalid managed personal area adapter/],
    [
      "createAdminServices",
      /Invalid managed administration adapter configuration/,
    ],
  ]) {
    const partial = recordingSeams({ [factory]: () => ({}) });
    assert.throws(
      () =>
        composeManagedServices({
          services: { identity: configInput, cursorKeys },
          seams: partial.seams,
        }),
      message,
      factory,
    );
  }
  const deletion = recordingSeams({ createDeletionServices: () => ({}) });
  assert.throws(
    () =>
      composeManagedServices({
        services: { identity: configInput, cursorKeys },
        seams: deletion.seams,
      }),
    /Invalid managed deletion adapter configuration/,
  );
});

test("composition wires the story readiness report over a resolution with check mode, and only then", () => {
  const store = {
    ready: async () => true,
    read: async () => {
      throw new Error("not used");
    },
    transaction: async () => {
      throw new Error("not used");
    },
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: { store },
  });
  // DG-295: GET /api/v1/stories/{documentId}/readiness sees only the adapter's check.
  assert.equal(typeof composed.dependencies.storyReadiness?.check, "function");
  assert.deepEqual(Object.keys(composed.dependencies.storyReadiness), [
    "check",
  ]);
  // A resolution seam without check mode leaves the route without a service (503).
  const without = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: {
      store,
      createStoryResolution: () => ({ manifest: async () => ({}) }),
    },
  });
  assert.equal(without.dependencies.storyReadiness, undefined);
});

// DG-397 (DG-396 carry-over 4): a person a grant or an invitation creates is
// recorded under the composed provider; the adapter's routes are mounted.
test("grants and invitations record the composed identity provider", async () => {
  const { betterAuthInput, fakeBetterAuthEngine } =
    await import("./helpers/better-auth-fake.mjs");
  const configOf = (calls, name) =>
    calls.find((call) => call.name === name).config;
  const entra = recordingSeams();
  const composedEntra = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: entra.seams,
  });
  assert.equal(configOf(entra.calls, "folder").identityProvider, "entra");
  assert.equal(configOf(entra.calls, "admin").identityProvider, "entra");
  assert.equal(composedEntra.dependencies.identityRoutes, undefined);
  const better = recordingSeams();
  const composed = composeManagedServices({
    services: {
      identity: betterAuthInput(),
      identityProvider: "better-auth",
      cursorKeys,
    },
    seams: { ...better.seams, identityEngine: fakeBetterAuthEngine() },
  });
  assert.equal(composed.status.identity, "configured");
  assert.equal(
    configOf(better.calls, "folder").identityProvider,
    "better-auth",
  );
  assert.equal(configOf(better.calls, "admin").identityProvider, "better-auth");
  assert.equal(
    composed.dependencies.identityRoutes.prefix,
    "/api/identity/better-auth/",
  );
  await composed.close();
  await composedEntra.close();
});
