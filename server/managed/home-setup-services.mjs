import { createServiceContext } from "./service-context.mjs";
import { capacity, homeActor } from "./home-access.mjs";

/**
 * DG-491 step 2: Home's "Get set up" facts (draft contract "Setup facts",
 * RS-39; written into docs/managed-platform-contract.md by the item).
 *
 * - `setup({ actor, apiKey })` (GET /api/v1/me/setup) answers
 *   `{ signedIn, hasKey, ownsAsset, follows, hidden }` for the caller, read
 *   in one read-only transaction and never written:
 *   - `signedIn`: always true (the caller is signed in to ask);
 *   - `hasKey`: the caller holds a personal API key that is not revoked;
 *   - `ownsAsset`: the caller owns at least one document outside the Trash;
 *   - `follows`: the caller follows a project (a stored follow, not the
 *     implicit one of a member) or watches a document or product, either
 *     outside the Trash;
 *   - `hidden`: the caller hid the list (public.home_setup_hidden).
 *   Each fact is one EXISTS probe on an index of the caller's own rows
 *   (api_keys_subject_live, documents_owner_scan, project_follows_subject,
 *   asset_watches_subject, the hidden table's key); none names a document,
 *   so no access check is needed and none is revealed. The MCP read passes
 *   `apiKey: true` (a personal API key acting as its own person).
 * - `hide({ actor })` (POST /api/v1/me/setup/hide) records that the caller
 *   hid the list; a second call changes nothing. Browser session only;
 *   refused during directory-outage grace by `authenticate` in a write
 *   transaction (503 `session-read-only`). No audit row: a personal display
 *   choice, as the Home mark.
 */
export function createHomeSetup(config) {
  const c = config.context ?? createServiceContext(config);

  return Object.freeze({
    /** GET /api/v1/me/setup: the five facts; never writes. */
    setup({ actor, apiKey = false }) {
      homeActor(actor, apiKey);
      return c.store
        .read(async (tx) => {
          await c.authenticate(tx, actor);
          const { rows } = await tx.query(
            `SELECT
               EXISTS (SELECT 1 FROM public.api_keys k
                        WHERE k.subject_id = $1 AND k.tenant_id = $2
                          AND k.revoked_at IS NULL) AS has_key,
               EXISTS (SELECT 1 FROM public.documents d
                        WHERE d.owner_id = $1
                          AND d.deleted_at IS NULL) AS owns_asset,
               (EXISTS (SELECT 1 FROM public.project_follows f
                          JOIN public.documents d
                            ON d.id = f.project_document_id
                           AND d.deleted_at IS NULL
                         WHERE f.subject_id = $1)
                OR EXISTS (SELECT 1 FROM public.asset_watches w
                             JOIN public.documents d
                               ON d.id = w.document_id
                              AND d.deleted_at IS NULL
                            WHERE w.subject_id = $1
                              AND w.state = 'watch')) AS follows,
               EXISTS (SELECT 1 FROM public.home_setup_hidden h
                        WHERE h.subject_id = $1) AS hidden`,
            [actor.id, c.settings.tenantId],
          );
          const [r] = rows;
          return {
            signedIn: true,
            hasKey: r.has_key === true,
            ownsAsset: r.owns_asset === true,
            follows: r.follows === true,
            hidden: r.hidden === true,
          };
        })
        .catch(capacity);
    },

    /** POST /api/v1/me/setup/hide: the caller's list stays hidden. */
    hide({ actor }) {
      homeActor(actor, false);
      return c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.query(
          `INSERT INTO public.home_setup_hidden (subject_id, hidden_at)
           VALUES ($1, clock_timestamp())
           ON CONFLICT (subject_id) DO NOTHING`,
          [actor.id],
        );
        return null;
      });
    },
  });
}
