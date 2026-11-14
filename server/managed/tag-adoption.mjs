import { profileOf } from "./project-release.mjs";
import { profileTags } from "./tag-text.mjs";

/**
 * DG-319: a project's tags are its folder's tags (one tag concept). Before
 * this release they lived only in the project file's YAML `tags`; at start the
 * entry points copy them onto the project folders once, in bounded batches,
 * and then mark the adoption done (`tag_adoption_state`, migration 077). The
 * YAML is left as it is: nothing is lost, and a card shows the YAML tags of a
 * folder without tags until the adoption has finished.
 *
 * A folder that already has tags keeps them; the YAML tags whose key is new
 * are appended up to the limit. Only one instance adopts at a time (an
 * advisory lock per batch); another start resumes from the beginning, which
 * repeats nothing because a key already on the folder is skipped.
 *
 * Never throws: a failure logs a code and a later start resumes. Returns
 * `{ folders, tags, done, skipped? }`.
 */
export const ADOPTION_LOCK = 742913046;
export async function adoptProjectTags(
  store,
  { batch = 100, maxBatches = Infinity, logger = () => {} } = {},
) {
  if (!Number.isInteger(batch) || batch < 1 || batch > 500)
    throw new TypeError("Invalid batch size.");
  let folders = 0,
    added = 0,
    batches = 0,
    after = null;
  try {
    const ready = await store.read(async (tx) =>
      tx.tags ? !(await tx.tags.adoptionDone()) : null,
    );
    if (ready === null)
      return { folders, tags: added, done: false, skipped: "schema" };
    if (ready === false) return { folders, tags: added, done: true };
    for (;;) {
      if (batches++ >= maxBatches) {
        logger({
          event: "project-tags-adoption",
          folders,
          tags: added,
          done: false,
        });
        return { folders, tags: added, done: false, skipped: "budget" };
      }
      const step = await store.transaction(async (tx) => {
        tx.write();
        const locked = (
          await tx.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [
            ADOPTION_LOCK,
          ])
        ).rows[0].locked;
        if (!locked) return null;
        if (await tx.tags.adoptionDone()) return { rows: [], done: true };
        const rows = await tx.tags.adoptionCandidates({ after, limit: batch });
        let n = 0,
          f = 0;
        for (const row of rows) {
          const tags = profileTags(profileOf(row.text));
          if (!tags.length) continue;
          await tx.tags.lock("folder", row.folderId);
          const count = await tx.tags.addFolderTags(row.folderId, tags);
          if (count) {
            n += count;
            f += 1;
          }
        }
        if (rows.length < batch) await tx.tags.markAdopted();
        return { rows, n, f, done: rows.length < batch };
      });
      if (step === null) {
        logger({ event: "project-tags-adoption", skipped: "busy" });
        return { folders, tags: added, done: false, skipped: "busy" };
      }
      folders += step.f ?? 0;
      added += step.n ?? 0;
      if (step.done) {
        logger({
          event: "project-tags-adoption",
          folders,
          tags: added,
          done: true,
        });
        return { folders, tags: added, done: true };
      }
      after = step.rows.at(-1).folderId;
    }
  } catch (error) {
    logger({
      event: "project-tags-adoption-failed",
      code: typeof error?.code === "string" ? error.code : "adoption-failed",
    });
    return { folders, tags: added, done: false, failed: true };
  }
}
