import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { createContentCompatibility } from "./content-compatibility.mjs";
import {
  defaultTemplateName,
  publicationReader,
  resolveTemplate,
} from "./story-templates.mjs";
import {
  loadVisitedIndex,
  presentResolution,
  resolvePublications,
  resolveSubject,
} from "./design-resolution.mjs";
import { createTemplateReviewServices } from "./template-review-services.mjs";
import { defaultThemeArtwork } from "./design-change-services.mjs";
import { createDesignImpactServices } from "./design-impact-services.mjs";
import { withStoredTypefaces } from "./theme-font-services.mjs";

/**
 * DG-222-D: the compiler contract of a published brand template, by template name and optional
 * version, as `GET /api/v1/story-contract` serves it and DG-227's `story` (verb contract)
 * will call it.
 *
 * - Resolution: the publications of live `story-template` documents whose manifest names
 *   `template`; with `version`, exactly that version, else the highest. Only publications the
 *   caller may read (`publication.read`) are candidates, exactly as a story's save
 *   resolves its template (source-selection), so a template the caller cannot read and one that
 *   does not exist are the same `not-found`.
 * - Result: `{ template, version, publicationId, documentId, contract, theme }`, `contract`
 *   derived from the manifest by `contractFromManifest` with the content engine's icon
 *   inventory (content-compatibility `presentationContract`).
 * - DG-321 D2 (RS-27 concept §3.5): `theme` is the template publication's effective theme
 *   (`EffectiveTheme`, design-resolution.mjs `presentResolution`), resolved live (the
 *   same-major rule from the publication's as-approved record) over the design publications
 *   the caller may read (`publication.read`, story-templates.mjs `publicationReader`): a theme
 *   or parent the caller cannot read contributes no value and is reported as a problem, so no
 *   value of an unreadable layer reaches the answer. Null when the publication resolves no
 *   theme. `theme: false` skips it (the MCP tools that only feed the compiler its contract).
 *
 * - DG-329: `tenantDefault` (no `template`) resolves the tenant's default story design, as a save
 *   of a story that names none does (source-selection), for the MCP check of such a text; no
 *   default is `not-found`. The HTTP route never passes it.
 *
 * Reads only: no audit, no events, no ETag.
 *
 * DG-228 D3: the template version services of template-review-services.mjs (`publicationContract`,
 * `proposalContract`, `proposalReview`, `setReviewStories`, `storyPanel`, `migrationDetail`) are
 * spread onto the same object, over the same context and content engine.
 */
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const VERSION =
  /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function createPresentationContractServices(config) {
  const c = config.context ?? createServiceContext(config);
  let content;
  const compatibility = () =>
    (content ??= config.contentCompatibility ?? createContentCompatibility());

  return Object.freeze({
    /** The contract of template `template` (at `version` when given). */
    contract({
      actor,
      template,
      version = null,
      packageVersion = null,
      theme = true,
      tenantDefault = false,
    }) {
      if (
        tenantDefault
          ? template !== undefined
          : typeof template !== "string" || !NAME.test(template)
      )
        throw new StoreError("invalid-input");
      for (const pin of [version, packageVersion])
        if (
          pin !== null &&
          (typeof pin !== "string" || pin.length > 64 || !VERSION.test(pin))
        )
          throw new StoreError("invalid-input");
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const name = tenantDefault
            ? await defaultTemplateName(tx, c.settings.tenantId)
            : template;
          if (!name) throw new StoreError("not-found");
          // One reader for the template and its theme, so each version is decided at most once.
          const readable = publicationReader(c, tx, actor, state);
          const found = await resolveTemplate(tx, {
            name,
            version,
            packageVersion,
            readable,
          });
          if (!found) throw new StoreError("not-found");
          const contract = await compatibility().presentationContract(
            found.manifest,
          );
          if (!contract) throw new StoreError("unavailable");
          let effective = null;
          if (theme && packageVersion !== null) {
            // DG-547: a story pinning its theme package version draws with that version's
            // theme (a pin freezes the whole package), so the theme is resolved as such a
            // story's, not as the template publication's own.
            const data = { template: name, "package-version": packageVersion };
            const loaded = await loadVisitedIndex(tx, {
              readable,
              tenantId: c.settings.tenantId,
              subjects: [{ kind: "story", data }],
            });
            const resolved = await resolveSubject(
              { kind: "story", data },
              loaded,
              { view: "live" },
            );
            effective = resolved ? presentResolution(resolved) : null;
          } else if (theme) {
            const resolved = (
              await resolvePublications(tx, {
                publicationIds: [found.publicationId],
                view: "live",
                readable,
                tenantId: c.settings.tenantId,
              })
            ).get(found.publicationId);
            // DG-569: the slugs the template's theme chain does not set take the tenant
            // default theme's pieces, so the story's pictures and its PDF's grant follow
            // the same order as the screen (own theme chain, default theme, release).
            effective = resolved
              ? presentResolution(resolved, {
                  artworkFallback: await defaultThemeArtwork(
                    tx,
                    c.settings.tenantId,
                  ),
                })
              : null;
          }
          // DG-549 part 2: only the font files the tenant holds whole reach the story (and its
          // PDF's grant); a family without one draws in the base font.
          if (effective)
            effective = await withStoredTypefaces(tx, {
              tenantId: c.settings.tenantId,
              presented: effective,
            });
          return {
            template: found.name,
            version: found.version,
            publicationId: found.publicationId,
            documentId: found.documentId,
            contract,
            ...(theme ? { theme: effective } : {}),
          };
        })
        .catch((e) => {
          if (e?.code === "read-budget-exceeded")
            throw new StoreError("capacity-exceeded");
          throw e;
        });
    },
    ...createTemplateReviewServices({ c, compatibility }),
    ...createDesignImpactServices({ c, compatibility }),
  });
}
