import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { createServiceContext, validateRequest } from "./service-context.mjs";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
  loadAdministrationFacts,
  requireUuid,
} from "./facts.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { validateManagedModel } from "./projections.mjs";
import { BRAND_SETTINGS_AUDIT, DEFAULT_BRAND_SETTINGS } from "./brand-mode.mjs";

/**
 * DG-610 (slice A): the workspace's brand settings (docs/managed-platform-contract.md, "Brand
 * mode and Public"). `public.brand_settings` (migration 170) holds one row per tenant; none
 * reads as both off (`DEFAULT_BRAND_SETTINGS`).
 *
 * - `settings({ actor })` (GET /api/v1/admin/brand-settings) → `{ value, etag }`:
 *   `BrandSettings` (`offBrandPublic`, `folderSystemsPublic`, `updatedAt`, `updatedBy`).
 *   Administrators only (`admin.brand-settings.manage`); anyone else `not-found`, as every
 *   administration read. A read: no audit.
 * - `mcpSettings({ actor })`: the same value for the hosted MCP `design` facade's
 *   `brand-settings` verb, which a personal API key reaches acting as its person. The MCP
 *   adapter authenticates the key; this checks the same administrator evidence, so a person
 *   who is no administrator gets `not-found` there too.
 * - `save({ actor, ifMatch, input, requestId })` (PUT, If-Match) `BrandSettingsRequest`
 *   (both booleans, nothing else) → `{ value, etag }`. No If-Match: `precondition-required`;
 *   a malformed one `invalid-input`; a stale one `precondition-failed`. One transaction checks
 *   the administrator, compares the ETag, saves by version and appends one audit row
 *   (`admin.brand-settings.update`, on the tenant, details: both values before and after).
 *   Saving the stored values again still writes a version and an audit row: an
 *   administrator's explicit confirmation is a fact worth keeping.
 * - `current(tx)`: the effective settings inside another service's transaction (the Public
 *   check at submission and approval). No authorization: the caller has decided already.
 */
export const BRAND_SETTINGS_ACTION = "admin.brand-settings.manage";

/** Strong ETag of the tenant's brand settings (`version` "0": none saved). */
export function brandSettingsEtag({ tenantId, version }) {
  requireUuid(tenantId);
  if (typeof version !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(version))
    throw new StoreError("invalid-input");
  return `"${createHash("sha256")
    .update(JSON.stringify(["atlas.brand-settings.etag.v1", tenantId, version]))
    .digest("base64url")}"`;
}

/** The effective settings of a stored row (null: none saved, or no table yet). */
export function effectiveBrandSettings(row) {
  return Object.freeze({
    offBrandPublic: row?.offBrandPublic === true,
    folderSystemsPublic: row?.folderSystemsPublic === true,
  });
}

/** The effective brand settings of `tenantId` inside `tx` (no authorization). */
export async function brandSettingsIn(tx, tenantId) {
  if (typeof tx?.brandSettings?.get !== "function")
    return DEFAULT_BRAND_SETTINGS;
  return effectiveBrandSettings(await tx.brandSettings.get({ tenantId }));
}

export function createBrandSettings(config) {
  const {
    administratorEvidence = createGroupAdministratorEvidence({
      tenantId: config.tenantId,
    }),
    ...serviceConfig
  } = config;
  const c = createServiceContext({ ...serviceConfig, administratorEvidence }),
    tenantId = c.settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: administratorEvidence,
    });

  /** Current administrator evidence for `admin.brand-settings.manage`, else not-found. */
  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action: BRAND_SETTINGS_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: BRAND_SETTINGS_ACTION,
      facts,
      now: state.now,
    });
    // As the administration services map their denials.
    if (!decision.allowed)
      throw new StoreError(
        decision.code === "authentication-required"
          ? "authentication-required"
          : decision.code === "policy-unavailable"
            ? "unavailable"
            : "not-found",
      );
    return state;
  }

  function view(row) {
    const effective = effectiveBrandSettings(row);
    return {
      value: validateManagedModel("BrandSettings", {
        offBrandPublic: effective.offBrandPublic,
        folderSystemsPublic: effective.folderSystemsPublic,
        updatedAt: row?.updatedAt ?? null,
        updatedBy: row?.updatedBy
          ? { id: row.updatedBy, displayName: row.updatedByName ?? "" }
          : null,
      }),
      etag: brandSettingsEtag({ tenantId, version: row?.version ?? "0" }),
    };
  }

  async function read(actor) {
    return c.store.read(async (tx) => {
      await administrator(tx, actor);
      return view(await tx.brandSettings.get({ tenantId }));
    });
  }

  return Object.freeze({
    /** GET /api/v1/admin/brand-settings → `{ value, etag }`. */
    settings: ({ actor }) => read(actor),
    /** The MCP `design` facade's `brand-settings` verb → `BrandSettings`. */
    mcpSettings: async ({ actor }) => (await read(actor)).value,
    /** PUT /api/v1/admin/brand-settings (If-Match) → `{ value, etag }`. */
    async save({ actor, ifMatch, input, requestId }) {
      if (ifMatch === undefined || ifMatch === null)
        throw new StoreError("precondition-required");
      if (typeof ifMatch !== "string" || !/^"[A-Za-z0-9_-]{43}"$/.test(ifMatch))
        throw new StoreError("invalid-input");
      validateRequest("BrandSettingsRequest", input);
      return c.store.transaction(async (tx) => {
        await administrator(tx, actor);
        const current = await tx.brandSettings.get({ tenantId });
        const version = current?.version ?? "0";
        if (ifMatch !== brandSettingsEtag({ tenantId, version }))
          throw new StoreError("precondition-failed");
        const before = effectiveBrandSettings(current);
        const ok = await tx.brandSettings.save({
          tenantId,
          expectedVersion: version,
          offBrandPublic: input.offBrandPublic,
          folderSystemsPublic: input.folderSystemsPublic,
          updatedBy: actor.id,
        });
        if (!ok) throw new StoreError("precondition-failed");
        await tx.audit.append({
          actorId: actor.id,
          action: BRAND_SETTINGS_AUDIT,
          resourceId: tenantId,
          resourceVersion: String(BigInt(version) + 1n),
          requestId,
          details: {
            before: { ...before },
            after: {
              offBrandPublic: input.offBrandPublic,
              folderSystemsPublic: input.folderSystemsPublic,
            },
          },
        });
        return view(await tx.brandSettings.get({ tenantId }));
      });
    },
    /** The effective settings inside another service's transaction. */
    current: (tx) => brandSettingsIn(tx, tenantId),
  });
}
