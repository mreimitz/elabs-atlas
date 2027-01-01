import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
  loadAdministrationFacts,
} from "./facts.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { subjectData } from "./design-resolution.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import { StoreError } from "./store-errors.mjs";

/** DG-325: the administration action that sets a design default. */
export const DESIGN_DEFAULT_ACTION = "admin.design-defaults.manage";
/** The audit action of a changed default (details: kind, documentId, name). */
export const DESIGN_DEFAULT_AUDIT_ACTION = "admin.design-defaults.set";
/** The front-matter key that names a design of each kind. */
const NAME_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});
const NAME = /^[a-z][a-z0-9-]{0,63}$/;

function request(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "kind" && key !== "name") ||
    !DESIGN_RECORD_KINDS.includes(input.kind) ||
    typeof input.name !== "string" ||
    !NAME.test(input.name)
  )
    throw new StoreError("invalid-input");
  return { kind: input.kind, name: input.name };
}

/**
 * DG-325 (RS-27 concept §2.4): an administrator makes a published design the tenant's default
 * of its kind, the theme, story design or document design that content naming none resolves
 * to. `design_defaults` is append-only (migration 081): a change appends a row and the newest
 * row of a kind whose design is live and lies in the Design area is the default (DG-682; the release
 * story design counts before its move there too, repositories/design-records.mjs). The
 * name must be a design of that kind with a current publication inside the Design area, at any
 * depth (`design-not-published` otherwise). Anyone without current administrator evidence gets
 * `not-found`. Naming the current default changes nothing and writes no audit.
 */
export function createDesignDefaultServices(config) {
  const {
    administratorEvidence = createGroupAdministratorEvidence({
      tenantId: config.tenantId,
    }),
    ...serviceConfig
  } = config;
  const c = createServiceContext({ ...serviceConfig, administratorEvidence }),
    { store, settings } = c,
    tenantId = settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: administratorEvidence,
    });

  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action: DESIGN_DEFAULT_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: DESIGN_DEFAULT_ACTION,
      facts,
      now: state.now,
    });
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

  return Object.freeze({
    /** `{ kind, name }` → the tenant's defaults after the change (`DesignDefaults`). */
    async setDefault({ actor, input, requestId }) {
      const { kind, name } = request(input);
      const audit = commandAudit(actor, DESIGN_DEFAULT_AUDIT_ACTION, requestId);
      return store.transaction(async (tx) => {
        await administrator(tx, actor);
        if (!tx.designRecords) throw new StoreError("unavailable");
        const chosen = (await tx.designRecords.publishedDesignTexts(kind)).find(
          ({ text }) => subjectData(kind, text)?.[NAME_KEY[kind]] === name,
        );
        if (!chosen) throw new StoreError("design-not-published");
        const current = await tx.designRecords.defaults(tenantId);
        if (current[kind] === chosen.documentId) return current;
        await tx.designRecords.insertDefault({
          tenantId,
          kind,
          documentId: chosen.documentId,
          actorId: actor.id,
          requestId,
        });
        // DG-339: the tenant's design state changed to this document.
        tx.outbox.enqueue({
          type: "design.changed",
          resourceId: chosen.documentId,
          requestId,
        });
        await tx.audit.append({
          ...audit,
          resourceId: chosen.documentId,
          details: { kind, name },
        });
        return { ...current, [kind]: chosen.documentId };
      });
    },
  });
}
