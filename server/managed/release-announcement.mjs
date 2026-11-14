/**
 * DG-339 (owner decision 2026-11-12): a new release tells every signed-in
 * page once, with a payload-free `release.available` change notice (no
 * resource; the "signed-in" rule of event-services.mjs).
 *
 * A server start of a named release (ATLAS_RELEASE_VERSION) calls this once,
 * in the background (start.mjs, through composition.mjs). One transaction
 * inserts the version into `release_announcements` (migration 091) and
 * writes the event only when that insert added the row, so every version is
 * announced exactly once: a restart of the same version and a second replica
 * starting it at the same time (it waits on the primary key, then adds
 * nothing) write no event. A version announced before is never announced
 * again, so a rollback to an earlier release is not announced.
 */
export async function announceRelease({ store, version }) {
  if (
    typeof store?.transaction !== "function" ||
    typeof version !== "string" ||
    !/^[a-zA-Z0-9._+-]{1,128}$/.test(version)
  )
    throw new TypeError("Invalid release announcement.");
  const announced = await store.transaction((tx) =>
    tx.outbox.announceRelease({ version }),
  );
  if (typeof announced !== "boolean")
    throw new TypeError("Invalid release announcement result.");
  return { announced };
}
