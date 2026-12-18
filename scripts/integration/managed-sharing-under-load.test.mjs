// DG-582: a sharing change gets its turn while other people keep saving. Every hosted transaction
// holds the single policy row FOR SHARE and a sharing change needs it FOR UPDATE; PostgreSQL lets
// new shared holders join while the change waits, so under a steady stream of saves the change
// never got its turn (2026-12-17, RS-45 study 2: at 20 saves a second 2 of 6 sharing changes were
// refused, at 30 all of them, although DG-152 asks three times).
//
// The load harness (helpers/sharing-load.mjs) drives the real store and the composed hosted
// services: saves through `writes.saveRevision`, sharing changes through `writes.setFolderGrants`,
// every statement delayed by a 2.2 ms round trip as in production, with the store's production
// pool and timeouts. Each case makes 20 sharing changes one after another while the saves run; it
// stops at the first change that is refused or slower than two seconds, since the case has failed
// by then. A paced case must also have offered its stream at the rate named (nearly no save
// skipped for want of a free document), or it proves nothing about that rate.
//
// The same tool measures by hand: node scripts/integration/helpers/measure-sharing-load.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SHARING_LIMIT_MS,
  createLoadDatabase,
  measureSaveAlone,
  measureSharingUnderLoad,
  openLoadCluster,
} from "./helpers/sharing-load.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

/**
 * DG-582 milestone 5: the round trips of one save (a two-node diagram in a restricted folder,
 * through the write adapter, without the identity transaction) measured on 2026-12-18 before any
 * fix. A fix may not raise it unless the owner accepts the added cost; that acceptance is recorded
 * in the item, and only then does this number change.
 */
const SAVE_ROUND_TRIPS_BEFORE = 41;
const CHANGES = 20;

function explain(r) {
  return JSON.stringify(
    {
      config: r.config,
      sharing: { ...r.sharing, times: undefined },
      saves: r.saves,
    },
    null,
    1,
  );
}
function assertTurns(r) {
  assert.deepEqual(
    r.sharing.refusals,
    [],
    `sharing changes refused under load:\n${explain(r)}`,
  );
  assert.equal(
    r.sharing.succeeded,
    CHANGES,
    `${r.sharing.succeeded} of ${CHANGES} sharing changes succeeded:\n${explain(r)}`,
  );
  assert.ok(
    r.sharing.slowestMs <= SHARING_LIMIT_MS,
    `the slowest sharing change took ${r.sharing.slowestMs} ms:\n${explain(r)}`,
  );
  assert.deepEqual(r.saves.refusals, {}, `saves refused:\n${explain(r)}`);
}
function assertRate(r) {
  assert.ok(
    r.saves.skipped <= r.saves.offered * 0.05,
    `the stream of ${r.config.rate} saves a second was not reached (${r.saves.skipped} of ${r.saves.offered} found no free document); the machine, not the change, is too slow for this case:\n${explain(r)}`,
  );
}

test("DG-582: sharing changes get their turn under load", async (t) => {
  const database = await createLoadDatabase(url);
  let cluster;
  try {
    cluster = await openLoadCluster({ url: database.url, processes: 2 });
    await t.test(
      "a save takes no more round trips than before the fix",
      async () => {
        const alone = await measureSaveAlone({ cluster, count: 5 });
        assert.equal(alone.done, 5, JSON.stringify(alone));
        assert.ok(
          alone.roundTrips.max <= SAVE_ROUND_TRIPS_BEFORE,
          `a save took ${alone.roundTrips.max} round trips, before the fix ${SAVE_ROUND_TRIPS_BEFORE}: ${JSON.stringify(alone)}`,
        );
      },
    );
    const cases = [
      { name: "30 saves a second, one process", rate: 30, processes: 1 },
      // Owner decision 2026-12-18: 60 saves a second counts with two server processes. One
      // process saturates its save pool near 40 a second, so it is held to the most it sustains;
      // the two-second limit and 20 of 20 stay.
      { name: "40 saves a second, one process", rate: 40, processes: 1 },
      {
        name: "20 people typing without pause, one process",
        typists: 20,
        processes: 1,
      },
      {
        name: "60 saves a second, two server processes",
        rate: 60,
        processes: 2,
      },
      {
        name: "20 people typing without pause, two server processes",
        typists: 20,
        processes: 2,
      },
    ];
    for (const c of cases)
      await t.test(
        `${CHANGES} of ${CHANGES} sharing changes succeed within ${SHARING_LIMIT_MS} ms: ${c.name}`,
        async (st) => {
          const r = await measureSharingUnderLoad({
            cluster,
            rate: c.rate ?? 0,
            typists: c.typists ?? 0,
            processes: c.processes,
            changes: CHANGES,
            stopOnFailure: true,
          });
          st.diagnostic(
            `${c.name}: sharing ${r.sharing.succeeded}/${r.sharing.made}, median ${r.sharing.medianMs} ms, slowest ${r.sharing.slowestMs} ms; saves ${r.saves.done} (${r.saves.perSecond}/s), round trips per save ${r.saves.roundTrips.median}`,
          );
          if (c.rate) assertRate(r);
          assertTurns(r);
        },
      );
  } finally {
    await cluster?.close();
    await database.drop();
  }
});
