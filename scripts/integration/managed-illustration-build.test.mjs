import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  createApiKeyAuthentication,
  createApiKeyServices,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { sessionAdapter } from "../../server/managed/composition.mjs";
import { createIllustrationBuildServices } from "../../server/managed/illustration-build-services.mjs";
import { buildIllustration } from "../../src/illustration/authoring/index.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

test(
  "real hosted session adapter discards a held build after API-key revocation without any revision",
  { timeout: 60000 },
  async (t) => {
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    const name = `atlas_illustration_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(connectionString);
    url.pathname = `/${name}`;
    let pgStore, db, service;
    t.after(async () => {
      service?.dispose();
      await db?.end();
      await pgStore?.close();
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.end();
    });
    await migrateManaged({ connectionString: url.href, ssl: false });
    pgStore = createPostgresStore({ connectionString: url.href, ssl: false });
    db = new pg.Client({ connectionString: url.href });
    await db.connect();
    const state = { commits: 0 };
    const store = {
      state,
      read: (fn) => pgStore.read(fn),
      transaction: async (fn, options) => {
        const result = await pgStore.transaction(fn, options);
        state.commits++;
        return result;
      },
      ready: () => pgStore.ready(),
    };
    const h = identityHarness({
      store,
      input: {
        evidenceMaxAgeMs: 300000,
        idleSessionMs: 3600000,
        absoluteSessionMs: 3600000,
      },
    });
    const login = await h.login();
    const browserActor = await h.identity.authenticate({
      sessionToken: login.cookies[0].value,
    });
    const pepper = Buffer.alloc(32, 11),
      credentialRevocations = registerApiKeyRevocation(
        createCredentialRevocations(),
      );
    const keys = createApiKeyServices({
      store,
      tenantId,
      pepper,
      credentialRevocations,
    });
    const created = await keys.create({
      actor: browserActor,
      input: { name: "Held illustration", validity: "7d" },
      requestId: randomUUID(),
    });
    const authentication = createApiKeyAuthentication({
      store,
      config: h.config,
      principals: h.identity.principals,
      pepper,
      credentialRevocations,
    });
    const actor = await authentication.authenticateApiKey(created.secret, {
      requestId: randomUUID(),
    });
    const sessions = sessionAdapter(
      createManagedReadServices({ store, tenantId }),
    );
    let worker, started;
    const ready = new Promise((resolve) => {
      started = resolve;
    });
    service = createIllustrationBuildServices({
      authorize: ({ actor }) => sessions.read(actor),
      workerFactory: () => {
        worker = new Worker(
          new URL(
            'data:text/javascript,import {parentPort} from "node:worker_threads";parentPort.once("message",result=>parentPort.postMessage({result}));',
          ),
        );
        started();
        return worker;
      },
    });
    const input = {
      schemaVersion: "atlas-illustration-build/1",
      toolkitVersion: "1.0.0",
      themeProfile: "atlas-legacy/1",
      title: "Processor",
      source: "hosted-builder",
      parts: [{ id: "cpu", recipe: "processor", version: 1, at: [0, 0, 0] }],
    };
    const revisionCount = async () =>
      Number((await db.query("SELECT count(*) AS n FROM revisions")).rows[0].n);
    const before = await revisionCount();
    const pending = service.preview({ actor, input });
    const refused = assert.rejects(
      pending,
      (error) => error.code === "authentication-required",
    );
    await ready;
    await keys.revoke({
      actor: browserActor,
      keyId: created.key.id,
      requestId: randomUUID(),
    });
    worker.postMessage(buildIllustration(input));
    await refused;
    assert.equal(worker.threadId, -1);
    assert.equal(await revisionCount(), before);
    await assert.rejects(
      authentication.authenticateApiKey(created.secret, {
        requestId: randomUUID(),
      }),
      (error) => error.code === "authentication-required",
    );
  },
);
