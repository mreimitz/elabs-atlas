// DG-589: another server process for managed-table-live.test.mjs (`otherProcess`): its own store
// connection and table hub against the same database. What a socket would have received goes to the
// parent over the IPC channel. It ends when the parent asks, or when the parent goes away.
import { randomUUID } from "node:crypto";
import { createGroupAdministratorEvidence } from "../../../server/managed/facts.mjs";
import { createPostgresStore } from "../../../server/managed/postgres.mjs";
import { createTableHistoryServices } from "../../../server/managed/table-history.mjs";
import { createTableLiveServices } from "../../../server/managed/table-live-services.mjs";
import { createTableLiveHub } from "../../../server/managed/table-live.mjs";
import { tenantId } from "../../tests/helpers/identity-harness.mjs";

let store;
let services;
let hub;
const streams = new Map();

/** A response the hub writes to; every write goes to the parent. */
function response(stream) {
  const listeners = new Map();
  const listen = (name, run) => void listeners.set(name, run);
  return {
    destroyed: false,
    writableEnded: false,
    writableLength: 0,
    writeHead() {},
    write(text) {
      process.send({ stream, text });
      return true;
    },
    end() {
      this.writableEnded = true;
      process.send({ stream, ended: true });
    },
    on: listen,
    once: listen,
    destroy() {
      this.destroyed = true;
      listeners.get("close")?.();
    },
  };
}

const ops = {
  start({ connectionString, limits }) {
    store = createPostgresStore({ connectionString, ssl: false });
    const config = {
      store,
      tenantId,
      clock: Date.now,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: randomUUID(),
      }),
    };
    services = createTableLiveServices({
      ...config,
      live: createTableHistoryServices(config).live,
    });
    hub = createTableLiveHub({ live: services, limits });
  },
  async open({ stream, actor, documentId }) {
    const res = response(stream);
    streams.set(stream, res);
    await hub.open({
      res,
      actor,
      documentId,
      reauthenticate: async () => actor,
    });
  },
  drop: ({ stream }) => streams.get(stream)?.destroy(),
  about: (args) => services.about(args),
  async end() {
    hub?.close();
    await store?.close();
  },
};

process.on("message", async ({ id, op, args }) => {
  try {
    process.send({ id, value: await ops[op](args) });
  } catch (error) {
    process.send({ id, error: { message: error.message, code: error.code } });
  }
  if (op === "end") process.disconnect();
});
