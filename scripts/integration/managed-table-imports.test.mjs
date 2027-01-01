/**
 * DG-592 slice D1: an Excel or CSV file sent in parts and the plan worked out from it, on a
 * PostgreSQL of its own (migration 182).
 *
 * The first case goes over HTTP with the real worker thread and two people. The others run the
 * services as a role with exactly the production grants (infra/azure/sql/20-runtime-grants.sql)
 * and a worker the test holds: two parts at the same time, one import per person under two
 * starts at once, a stop while the worker runs, a lost process, the clean-up in small steps, files
 * nobody finds any more that refuse nobody, a folder erased and a person removed while an import is
 * open, and what the two roles may not do.
 *
 * "Reverts" above each case names what must be taken back for it to fail.
 *
 * Written 2027-01-01, not yet run.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-imports
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import pg from "pg";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IMPORT_PART_BYTES as PART } from "../../server/managed/table-import-limits.mjs";
import {
  createTableImportServices,
  removeExpiredImports,
} from "../../server/managed/table-import-services.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { FIXTURE } from "../tests/helpers/budget-2027-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

const SIZE = 2 * PART + 100;
const PLAN = { version: 1, tables: { count: 0, items: [] } };
const bytesOf = (number, size = SIZE) =>
  Buffer.alloc(Math.min(PART, size - (number - 1) * PART), number);
const code = (expected) => (error) => error.code === expected;
const upload = (status, expected) => (error) =>
  error.upload?.status === status && error.upload.code === expected;

/** A worker the test ends; `stopped` once the services stopped it. */
function held() {
  const workers = [];
  return {
    workers,
    startWorker(options) {
      let end;
      const done = new Promise((resolve) => (end = resolve));
      const worker = { options, end, stopped: false };
      workers.push(worker);
      return {
        done,
        stop() {
          worker.stopped = true;
          end({ stopped: true });
        },
      };
    },
  };
}
async function until(what, limit = 10_000) {
  const end = Date.now() + limit;
  while (!(await what())) {
    assert.ok(Date.now() < end, `not reached: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("DG-592 imports: a file in parts, its plan, its end", async (t) => {
  let config;
  const w = await templateWorld(t, {
    seams: {
      createTableImportServices(given) {
        config = given;
        return createTableImportServices(given);
      },
    },
  });
  const { author, stranger, owner, brand, db } = w;
  const count = async (table, id) =>
    (
      await db.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${table === "table_imports" ? "id" : "import_id"}=$1`,
        [id],
      )
    ).rows[0].n;
  const row = async (id) =>
    (await db.query("SELECT * FROM table_imports WHERE id=$1", [id])).rows[0];
  const none = async (id) => {
    assert.equal(await count("table_imports", id), 0);
    assert.equal(await count("table_import_parts", id), 0);
  };
  /** Over HTTP nobody can wait for the clean-up beside the requests. */
  const gone = (id) =>
    until(async () => (await count("table_imports", id)) === 0);
  /** Moves an import's times back, past the guard that refuses it. */
  const age = async (id, minutes) => {
    await db.query("BEGIN");
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query(
      "UPDATE table_imports SET created_at=created_at-make_interval(mins=>$2), expires_at=expires_at-make_interval(mins=>$2), lease_until=lease_until-make_interval(mins=>$2) WHERE id=$1",
      [id, minutes],
    );
    await db.query("COMMIT");
  };

  // Reverts: migration 182; the repository's reads by `created_by`; the worker's file list.
  await t.test(
    "over HTTP, with the real worker: the budget workbook; nobody else finds it",
    async () => {
      const bytes = await readFile(FIXTURE);
      const base = `/api/v1/folders/${brand.id}/table-imports`;
      const send = (who, method, path, body, extra = {}) =>
        call(w.port, `${base}${path}`, {
          method,
          headers: w.headers(who, {
            ...(body === undefined
              ? {}
              : {
                  "Content-Type": Buffer.isBuffer(body)
                    ? "application/octet-stream"
                    : "application/json",
                  "Content-Length": String(Buffer.byteLength(body)),
                }),
            ...extra,
          }),
          body,
        });
      const key = { "Idempotency-Key": randomUUID() };
      const named = JSON.stringify({
        fileName: "Budget.xlsx",
        bytes: bytes.length,
      });
      const documents = async () =>
        (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
      const before = await documents();
      const made = await send(author, "POST", "", named, key);
      assert.equal(made.status, 201, made.body);
      const again = await send(author, "POST", "", named, key);
      assert.equal(again.status, 200, again.body);
      assert.equal(again.json.importId, made.json.importId);
      const at = `/${made.json.importId}`;
      for (let number = 1; number <= made.json.parts; number += 1) {
        const part = bytes.subarray((number - 1) * PART, number * PART);
        const path = `${at}/parts/${number}`;
        for (const sent of [part, part]) {
          const answer = await send(author, "PUT", path, Buffer.from(sent));
          assert.equal(answer.status, 200, answer.body);
        }
        const other = Buffer.from(part);
        other[0] ^= 1;
        assert.equal((await send(author, "PUT", path, other)).status, 409);
      }
      // The Owner of the folder finds nothing of it either.
      for (const who of [owner, stranger])
        for (const [method, path] of [
          ["GET", at],
          ["DELETE", at],
          ["POST", `${at}/finish`],
        ])
          assert.equal((await send(who, method, path)).status, 404);
      assert.equal((await send(stranger, "POST", "", named, key)).status, 404);
      const begun = await send(author, "POST", `${at}/finish`);
      assert.equal(begun.status, 202, begun.body);
      let read;
      await until(async () => {
        read = (await send(author, "GET", at)).json;
        return read.state !== "planning";
      }, 60_000);
      assert.equal(read.state, "ready", JSON.stringify(read.error));
      assert.equal(read.plan.sheets.count, 6);
      assert.equal(read.plan.tables.count, 4);
      assert.equal(read.plan.suggestions.count, 1);
      // The parts stay for the step that makes the tables, and nothing was made.
      assert.equal(
        await count("table_import_parts", made.json.importId),
        made.json.parts,
      );
      assert.equal(await documents(), before);
      assert.equal((await send(author, "DELETE", at)).status, 204);
      assert.equal((await send(author, "GET", at)).status, 404);
      // Its key is free at once, whether or not its parts are deleted yet.
      const next = await send(author, "POST", "", named, key);
      assert.equal(next.status, 201, next.body);
      assert.notEqual(next.json.importId, made.json.importId);
      assert.equal(
        (await send(author, "DELETE", `/${next.json.importId}`)).status,
        204,
      );
      for (const { json } of [made, next]) {
        await gone(json.importId);
        await none(json.importId);
      }
      // No record of it names the file.
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE details::text LIKE '%Budget.xlsx%'",
          )
        ).rows[0].n,
        0,
      );
    },
  );

  // The rest as the role a deployment runs under.
  const role = `atlas_rt_${randomBytes(8).toString("hex")}`;
  const backup = `atlas_bk_${randomBytes(8).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  const url = (user) => {
    const next = new URL(process.env.ATLAS_DB_TEST_URL);
    next.pathname = `/${db.database}`;
    next.username = user;
    next.password = password;
    return next.href;
  };
  const sql = (name) =>
    readFile(new URL(`../../infra/azure/sql/${name}`, import.meta.url), "utf8");
  for (const name of [role, backup])
    await db.query(
      `CREATE ROLE ${name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`,
    );
  const clients = [];
  const as = async (user) => {
    const client = new pg.Client({ connectionString: url(user) });
    client.on("error", () => {});
    await client.connect();
    clients.push(client);
    return client;
  };
  let store;
  try {
    await db.query(
      `BEGIN; ${(await sql("20-runtime-grants.sql")).replaceAll("atlas_runtime", role)}; COMMIT;`,
    );
    await db.query(
      (await sql("30-backup-role.sql")).replaceAll("atlas_backup", backup),
    );
    store = createPostgresStore({ connectionString: url(role), ssl: false });
    /** One server process. */
    const server = (more = {}) => {
      const { workers, startWorker } = held();
      return {
        workers,
        ...createTableImportServices({
          ...config,
          store,
          startWorker,
          times: { tickMs: 50, renewMs: 50 },
          ...more,
        }),
      };
    };
    const begin = (one, who = author, more = {}) =>
      one.start({
        actor: who.actor,
        folderId: brand.id,
        fileName: "Plans.xlsx",
        bytes: SIZE,
        idempotencyKey: randomUUID(),
        ...more,
      });
    const at = (made, who = author) => ({
      actor: who.actor,
      folderId: made.folderId,
      importId: made.importId,
    });
    const sent = async (one, who = author) => {
      const made = await begin(one, who);
      for (const number of [1, 2, 3])
        await one.part({ ...at(made, who), number, bytes: bytesOf(number) });
      return made;
    };
    const planning = async (one, who = author) => {
      const made = await sent(one, who);
      assert.equal((await one.finish(at(made, who))).state, "planning");
      return made;
    };

    // Reverts: `FOR UPDATE` in the repository's `lock` (the same part twice fails on its key).
    await t.test("two parts at the same time both count", async () => {
      const one = server();
      const made = await begin(one);
      await Promise.all(
        [1, 2, 3].map((number) =>
          one.part({ ...at(made), number, bytes: bytesOf(number) }),
        ),
      );
      assert.equal(Number((await row(made.importId)).received_bytes), SIZE);
      await one.stop(at(made));
      // The same part twice at once is stored once and counted once.
      const twice = await begin(one);
      await Promise.all(
        [1, 1].map((number) =>
          one.part({ ...at(twice), number, bytes: bytesOf(number) }),
        ),
      );
      assert.equal(Number((await row(twice.importId)).received_bytes), PART);
      assert.equal(await count("table_import_parts", twice.importId), 1);
      await one.stop(at(twice));
      await one.idle();
      await none(twice.importId);
    });

    // Reverts: `lockStarts` in start (both starts count nobody).
    await t.test(
      "two starts at once: one import per person; each person has their own",
      async () => {
        const one = server();
        const both = await Promise.allSettled([begin(one), begin(one)]);
        const made = both.filter((x) => x.status === "fulfilled");
        const refused = both.filter((x) => x.status === "rejected");
        assert.equal(made.length, 1);
        assert.ok(upload(429, "capacity-exceeded")(refused[0].reason));
        assert.equal(
          refused[0].reason.upload.details.import.importId,
          made[0].value.importId,
        );
        const others = await begin(one, owner);
        await assert.rejects(
          one.read({ ...at(others), actor: author.actor }),
          code("not-found"),
        );
        await one.stop(at(others, owner));
        await one.stop(at(made[0].value));
        await one.idle();
      },
    );

    // Reverts: `lockStarts` in finish (both count no file being worked out).
    await t.test("two finishes at once: one file is worked out", async () => {
      const one = server();
      const mine = await sent(one);
      const theirs = await sent(one, owner);
      const ends = await Promise.allSettled([
        one.finish(at(mine)),
        one.finish(at(theirs, owner)),
      ]);
      assert.equal(ends.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal(one.workers.length, 1);
      await one.stop(at(mine));
      await one.stop(at(theirs, owner));
      await one.idle();
      assert.equal(one.workers[0].stopped, true);
    });

    // Reverts: `if (!alive) worker.stop()` in the tick; `expires_at` back in `countPlanning`; the
    // lease in `removeGone`; `release`.
    await t.test(
      "a stop in another process ends the worker, and nothing is written after it",
      async () => {
        const [first, second] = [server(), server()];
        const made = await planning(first);
        const [{ options }] = first.workers;
        assert.deepEqual(await options.readPart(3), bytesOf(3));
        await second.stop(at(made));
        await assert.rejects(first.read(at(made)), code("not-found"));
        await assert.rejects(options.readPart(3), code("not-found"));
        await until(() => first.workers[0].stopped);
        await first.idle();
        await second.idle();
        await none(made.importId);
        // Until the thread has ended, its file counts as worked out and its row stays.
        const slow = server({ times: { tickMs: 3_600_000 } });
        const held = await planning(slow);
        await second.stop(at(held));
        await second.idle();
        const planned = () =>
          store.read((tx) =>
            tx.tableImports.countPlanning({ now: new Date().toISOString() }),
          );
        assert.equal(await planned(), 1);
        assert.equal(await count("table_imports", held.importId), 1);
        slow.workers[0].end({ stopped: true });
        await slow.idle();
        assert.equal(await planned(), 0);
        await none(held.importId);
      },
    );

    // Reverts: the plan's column grant; the CHECK on `ready`; the sweep after a failure.
    await t.test(
      "a plan is kept with its file, a failure without it; both are final",
      async () => {
        const one = server();
        const good = await planning(one);
        one.workers[0].end({ view: PLAN });
        await one.idle();
        assert.deepEqual((await one.read(at(good))).plan, PLAN);
        assert.equal(await count("table_import_parts", good.importId), 3);
        const bad = await planning(one, owner);
        one.workers[1].end({
          error: { code: "file-unreadable", message: "x" },
        });
        await one.idle();
        assert.equal((await one.read(at(bad, owner))).state, "failed");
        assert.equal(await count("table_import_parts", bad.importId), 0);
        for (const made of [good, bad])
          await assert.rejects(
            db.query(
              "UPDATE table_imports SET state='planning', plan=NULL, error=NULL, finished_at=NULL, stage='reading', lease_until=now() WHERE id=$1",
              [made.importId],
            ),
            code("23514"),
          );
        await one.stop(at(good));
        await one.stop(at(bad, owner));
        await one.idle();
      },
    );

    // Reverts: the `lost` branch of `read`; `state='planning'` in the repository's `finish`; its
    // `lease_until`, and that of `progress` (an ended lease would be renewed).
    await t.test(
      "a lost process: the import reads as interrupted once its lease is over",
      async () => {
        const lost = server({ times: { tickMs: 3_600_000 } });
        const made = await planning(lost);
        assert.equal((await server().read(at(made))).state, "planning");
        // Once it is over nobody renews it or writes an outcome, also before anybody reads.
        const after = new Date(Date.now() + 61_000).toISOString();
        const late = await store.transaction(async (tx) => [
          await tx.tableImports.progress({
            id: made.importId,
            stage: "reading",
            rowsRead: 1,
            rowsCompared: 0,
            now: after,
            leaseUntil: new Date(Date.now() + 121_000).toISOString(),
          }),
          await tx.tableImports.finish({
            id: made.importId,
            plan: PLAN,
            finishedAt: after,
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          }),
        ]);
        assert.deepEqual(late, [false, false]);
        const later = server({ clock: () => Date.now() + 61_000 });
        for (const answer of await Promise.all([
          later.read(at(made)),
          later.read(at(made)),
        ])) {
          assert.equal(answer.state, "failed");
          assert.equal(answer.error.code, "interrupted");
        }
        await later.idle();
        assert.equal(await count("table_import_parts", made.importId), 0);
        // The old process, were it still there, writes nothing over it.
        lost.workers[0].end({ view: PLAN });
        await lost.idle();
        assert.equal((await row(made.importId)).state, "failed");
        await later.stop(at(made));
        await later.idle();
      },
    );

    // Reverts: `expires_at` in the repository's reads; `removeGone`; its LIMIT on the parts.
    await t.test(
      "an expired import is not found and the clean-up deletes it with its file",
      async () => {
        const one = server();
        const old = await sent(one);
        await age(old.importId, 31);
        await assert.rejects(one.read(at(old)), code("not-found"));
        // What one step deleted stays deleted, and the next goes on from there.
        assert.deepEqual(
          await removeExpiredImports({ store, parts: 2, steps: 1 }),
          { removed: 0, failed: 0, left: true },
        );
        assert.equal(await count("table_imports", old.importId), 1);
        assert.equal(await count("table_import_parts", old.importId), 1);
        assert.deepEqual(await removeExpiredImports({ store, parts: 2 }), {
          removed: 1,
          failed: 0,
          left: false,
        });
        await none(old.importId);
        const fresh = await sent(one);
        assert.deepEqual(await removeExpiredImports({ store }), {
          removed: 0,
          failed: 0,
          left: false,
        });
        assert.equal(await count("table_import_parts", fresh.importId), 3);
        await one.stop(at(fresh));
        await one.idle();
      },
    );

    // Reverts: the UPDATE at the end of `removeGone` (the part then revives half a file).
    await t.test(
      "a part that waits behind a clean-up step finds the import gone",
      async () => {
        const one = server();
        const made = await sent(one);
        const expired = new Date(Date.parse(made.expiresAt) + 3_600_000);
        let found;
        let letGo;
        const holding = new Promise((resolve) => (found = resolve));
        const end = new Promise((resolve) => (letGo = resolve));
        const step = store.transaction(async (tx) => {
          const gone = await tx.tableImports.removeGone({
            now: expired.toISOString(),
            parts: 2,
          });
          found(gone);
          await end;
        });
        assert.deepEqual(await holding, { parts: 2, removed: false });
        // By this request's own time the import has not expired.
        const waiting = one.part({ ...at(made), number: 1, bytes: bytesOf(1) });
        const answer = assert.rejects(waiting, code("not-found"));
        try {
          await until(
            async () =>
              (
                await db.query(
                  "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM table_imports%FOR UPDATE%'",
                )
              ).rowCount > 0,
          );
        } finally {
          letGo();
        }
        await step;
        await answer;
        for (const run of [one.read, one.finish, one.stop])
          await assert.rejects(run(at(made)), code("not-found"));
        assert.equal(await count("table_import_parts", made.importId), 1);
        assert.equal((await removeExpiredImports({ store })).removed, 1);
        await none(made.importId);
      },
    );

    // Reverts: `except` in `removeGone` and in the clean-up's loop.
    await t.test(
      "an import that cannot be deleted does not keep the others",
      async () => {
        const one = server();
        const [stuck, other] = [await sent(one), await sent(one, owner)];
        await age(stuck.importId, 60);
        await age(other.importId, 31);
        await db.query(
          `CREATE FUNCTION public.refuse_one() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            IF OLD.import_id='${stuck.importId}' THEN RAISE EXCEPTION 'no'; END IF;
            RETURN OLD; END $$`,
        );
        await db.query(
          "CREATE TRIGGER refuse_one BEFORE DELETE ON table_import_parts FOR EACH ROW EXECUTE FUNCTION public.refuse_one()",
        );
        try {
          assert.deepEqual(await removeExpiredImports({ store }), {
            removed: 1,
            failed: 1,
            left: false,
          });
          await none(other.importId);
          assert.equal(await count("table_import_parts", stuck.importId), 3);
        } finally {
          await db.query("DROP FUNCTION public.refuse_one() CASCADE");
        }
        assert.equal((await removeExpiredImports({ store })).removed, 1);
      },
    );

    // Reverts: `expires_at>$2` in the first sum of `usage`; the sweep after a start.
    await t.test(
      "six expired imports, the large one last: their person starts the next one",
      async () => {
        const wide = server({ importLimits: { runningPerPerson: 9 } });
        const old = [];
        for (const bytes of [1, 1, 1, 1, 1, SIZE]) {
          const made = await begin(wide, author, { bytes });
          if (bytes === SIZE)
            for (const number of [1, 2, 3])
              await wide.part({ ...at(made), number, bytes: bytesOf(number) });
          old.push(made.importId);
        }
        // The first is the oldest, so the clean-up comes to the large one last, after the few
        // steps it takes before a start.
        for (const [index, id] of old.entries()) await age(id, 60 - index);
        const one = server({
          importLimits: {
            storedBytesPerPerson: SIZE + 10,
            storedBytes: SIZE + 10,
          },
        });
        const next = await begin(one);
        assert.equal(next.state, "uploading");
        await one.idle();
        for (const id of old) await none(id);
        await one.stop(at(next));
        await one.idle();
      },
    );

    // Reverts: the second sum of `usage`, and its `created_by<>$1`.
    await t.test(
      "files still to be deleted count for everybody else, not for their own person",
      async () => {
        const one = server();
        const made = await sent(one);
        await age(made.importId, 31);
        const usage = (who) =>
          store.transaction((tx) =>
            tx.tableImports.usage({
              createdBy: who.actor.id,
              now: new Date().toISOString(),
            }),
          );
        assert.deepEqual(await usage(author), {
          unfinished: 0,
          newest: null,
          bytes: 0,
          allBytes: 0,
          stored: SIZE,
        });
        assert.equal((await usage(owner)).allBytes, SIZE);
        await removeExpiredImports({ store });
        assert.equal((await usage(owner)).allBytes, 0);
      },
    );

    // Reverts: no foreign key on `folder_id`; the folder's entry in trash-purge.mjs.
    await t.test(
      "an open import holds back neither a folder's erasure nor a person's removal",
      async () => {
        const one = server();
        const folder = await w.restricted("Short lived", author, []);
        const made = await begin(one, author, { folderId: folder.id });
        const { version } = (
          await db.query("SELECT version FROM folders WHERE id=$1", [folder.id])
        ).rows[0];
        await createFolderServices({
          store: w.store,
          tenantId,
          directory: w.directory,
          clock: Date.now,
        }).deleteFolder({
          actor: author.actor,
          folderId: folder.id,
          ifMatch: aggregateEtag({
            tenantId,
            kind: "folder",
            id: folder.id,
            version,
          }),
          requestId: randomUUID(),
        });
        await assert.rejects(one.read(at(made)), code("not-found"));
        const operator = await w.employee("Operator");
        await db.query("BEGIN");
        await db.query("SET LOCAL session_replication_role = replica");
        await db.query(
          "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
          [operator.actor.id],
        );
        await db.query(
          "UPDATE folders SET deleted_at='2024-01-01T00:00:00Z' WHERE deleted_root_id=$1",
          [folder.id],
        );
        await db.query("COMMIT");
        const purge = {
          client: db,
          actorId: operator.actor.id,
          purgeAfterDays: 30,
          now: "2024-03-01 00:00:00+00",
        };
        const due = await runTrashPurge(purge);
        const applied = await runTrashPurge({
          ...purge,
          apply: true,
          expectPlan: due.planDigest,
        });
        assert.equal(applied.counts.purged, 1);
        assert.equal(
          (await db.query("SELECT 1 FROM folders WHERE id=$1", [folder.id]))
            .rowCount,
          0,
        );
        // Stopping asks for no folder: the person can still end it.
        await one.stop(at(made));
        await one.idle();

        const leaver = await w.employee("Leaver");
        await w.grant(brand, leaver, "contributor");
        const left = await planning(one, leaver);
        // As the directory's answer does it: the sessions end with it.
        await w.store.transaction(
          (tx) => tx.sessions.revokeSubject({ subjectId: leaver.actor.id }),
          { policyMutation: true },
        );
        await assert.rejects(
          one.read(at(left, leaver)),
          code("authentication-required"),
        );
        await until(() => one.workers[0].stopped);
        await age(left.importId, 31);
        assert.equal((await removeExpiredImports({ store })).removed, 1);
        await none(left.importId);
      },
    );

    // Reverts: the grants of the two tables, the triggers of migration 182.
    await t.test(
      "what the runtime and the backup role may not do",
      async () => {
        const one = server();
        const made = await sent(one);
        const runtime = await as(role);
        for (const statement of [
          "TRUNCATE table_imports CASCADE",
          "UPDATE table_imports SET file_name='other.xlsx'",
          "UPDATE table_imports SET created_at=now()",
          "UPDATE table_imports SET created_by=gen_random_uuid()",
          "UPDATE table_import_parts SET number=9",
        ])
          await assert.rejects(
            runtime.query(statement),
            code("42501"),
            statement,
          );
        await assert.rejects(
          runtime.query(
            "UPDATE table_imports SET received_bytes=0 WHERE id=$1",
            [made.importId],
          ),
          code("23514"),
        );
        // A stopped import stays stopped, and its key is never given to it again.
        for (const change of [
          "expires_at=now()+interval '1 hour'",
          "idempotency_key=gen_random_uuid()",
        ]) {
          await runtime.query("BEGIN");
          await runtime.query(
            "UPDATE table_imports SET expires_at=created_at, idempotency_key=NULL WHERE id=$1",
            [made.importId],
          );
          await assert.rejects(
            runtime.query(`UPDATE table_imports SET ${change} WHERE id=$1`, [
              made.importId,
            ]),
            code("23514"),
            change,
          );
          await runtime.query("ROLLBACK");
        }
        const reader = await as(backup);
        for (const table of ["table_imports", "table_import_parts"])
          await assert.rejects(
            reader.query(`SELECT 1 FROM ${table}`),
            code("42501"),
            table,
          );
        await one.stop(at(made));
        await one.idle();
      },
    );
  } finally {
    for (const client of clients) await client.end().catch(() => {});
    await store?.close();
    for (const name of [role, backup]) {
      await db.query(`DROP OWNED BY ${name}`);
      await db.query(`DROP ROLE ${name}`);
    }
  }
});
