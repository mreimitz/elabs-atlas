import { createServiceContext, validateRequest } from "./service-context.mjs";
import {
  CatalogRefusal,
  createSourceSelection,
  exactSource,
  requireAuthoring,
} from "./source-selection.mjs";
import { validateManagedModel } from "./projections.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { StoreError } from "./store-errors.mjs";
import contract from "./managed-contract.mjs";
import { hashMetadata } from "./content-compatibility.mjs";
import { yamlBoundsDiagnostics } from "./safe-yaml.mjs";

/**
 * DG-117: the largest diagram (compiled nodes, zones included, plus flows) a layout report
 * accepts per kind. The architecture report runs ELK synchronously on the event loop; the
 * corpus tops out at 59 and dense cross-zone diagrams of 100 stay near 130 ms, 150 reach
 * about 500 ms. The marketecture lane grid is arithmetic only (well under 1 ms at 36).
 */
export const LAYOUT_REPORT_LIMITS = Object.freeze({
  architecture: 120,
  marketecture: 600,
});
export const LAYOUT_DIRECTIONS = Object.freeze(["LR", "TB"]);
/** DG-234: the technical lens's detail levels a layout report or sketch may be computed at. */
export const LAYOUT_DETAIL_LEVELS = Object.freeze([
  "faithful",
  "balanced",
  "simplified",
]);

/**
 * A layout report, sketch or guide the request cannot have: `reason` is `unsupported-kind` or
 * `too-large`, `message` is plain language for the person. It is an `invalid-input` store
 * error, so every existing error mapper answers 400 invalid-request, never a 500.
 */
export class LayoutReportError extends StoreError {
  constructor(reason, message) {
    super("invalid-input");
    this.reason = reason;
    this.message = message;
  }
}
const unsupportedKind = (kind, what = "Layout reports") =>
  new LayoutReportError(
    "unsupported-kind",
    `${what} cover architecture and marketecture diagrams; this is ${kind ? `a ${kind} diagram` : "not a diagram"}.`,
  );
/** What each layout result is called in a refusal. */
const LAYOUT_RESULTS = Object.freeze({
  report: { plural: "Layout reports", one: "a layout report" },
  sketch: { plural: "Layout sketches", one: "a layout sketch" },
});

export function createContentQueryServices(config) {
  const c = createServiceContext(config),
    sources = createSourceSelection({ ...config, context: c });
  const loadLayoutEngine =
    config.loadLayoutEngine ??
    (() => import("../../.managed/content-engine.mjs"));
  let layoutEnginePromise;
  // Engine loading failure is unavailable infrastructure, never bad input.
  function layoutEngine() {
    if (!layoutEnginePromise)
      layoutEnginePromise = Promise.resolve()
        .then(loadLayoutEngine)
        .then((engine) => {
          if (
            typeof engine?.layoutReport !== "function" ||
            typeof engine.layoutSketch !== "function" ||
            typeof engine.layoutGuide !== "function" ||
            typeof engine.diagramKind !== "function" ||
            !Array.isArray(engine.LAYOUT_REPORT_KINDS)
          )
            throw new Error("The content engine has no layout report.");
          return engine;
        })
        .catch((cause) => {
          layoutEnginePromise = undefined;
          throw new StoreError("unavailable", { cause });
        });
    return layoutEnginePromise;
  }
  async function scope(tx, actor, state, s) {
    if (!s) return;
    validateRequest("ContentScope", s);
    if (s.type === "revision") {
      const f = await sources.load(tx, actor, state, "document.read", {
        kind: "document",
        id: s.documentId,
        revisionId: s.revisionId,
      });
      requireAuthoring(f, actor, state.now, s.documentId);
      return f;
    }
    await sources.load(
      tx,
      actor,
      state,
      s.type === "publication" ? "publication.read" : "proposal.read",
      {
        kind: s.type === "publication" ? "publication" : "proposal",
        id: s.publicationId ?? s.proposalId,
      },
    );
  }
  /**
   * `inherit`: evaluate the scoped revision with its own retained pins (exactly as a restore
   * captures them) instead of caller selections; `input.yaml` is that revision's text.
   */
  async function prepare(actor, input, kind, { inherit = false } = {}) {
    // DG-64: the write's YAML bounds hold before any reader parses the text. Past one, the
    // answer is the refusal a save would make, as a catalog refusal's is below (a refused MCP
    // save validates the same text here for its diagnostics), to a person whose session and
    // scope still hold: the text itself is never read past its bounds.
    const bounds = yamlBoundsDiagnostics(kind, input.yaml);
    if (bounds !== null) {
      await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await scope(tx, actor, state, input.scope);
      });
      return {
        valid: false,
        diagnostics: bounds,
        inspection: null,
        refused: true,
      };
    }
    const captured = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const scoped = await scope(tx, actor, state, input.scope);
      const inherited =
        inherit && scoped
          ? { f: scoped, r: scoped.revisions[input.scope.revisionId] }
          : undefined;
      if (inherit && inherited?.r?.yaml !== input.yaml)
        throw new StoreError("precondition-failed");
      const resource =
        input.scope?.type === "revision"
          ? {
              kind: "document",
              id: input.scope.documentId,
              revisionId: input.scope.revisionId,
            }
          : { kind: "session" };
      const f = await c.load(
        tx,
        actor,
        state,
        resource.kind === "session" ? "session.read" : "spec.evaluate",
        resource,
      );
      c.decide(f, actor, state.now, "spec.evaluate", resource, {
        callerTextOnly: true,
        byteLength: Buffer.byteLength(input.yaml, "utf8"),
        references: [],
      });
      return sources.capture(
        tx,
        inherited
          ? { actor, state, selections: undefined, inherited }
          : {
              actor,
              state,
              selections: input.dependencySelections,
              completion: { kind, yamlText: input.yaml },
              // DG-129: checking a stored document's text sees what saving it would.
              overlay:
                resource.kind === "document" &&
                (() =>
                  sources.ownArea(
                    tx,
                    actor,
                    state,
                    f.documents[resource.id].folderId,
                  )),
            },
      );
    });
    let prepared;
    try {
      prepared = await sources.inspect(captured, {
        kind,
        yamlText: input.yaml,
        schemaVersion: input.schemaVersion,
      });
    } catch (error) {
      // A save would refuse these catalog references: validation answers that refusal as its
      // result, with the same diagnostics, so whatever validates also saves.
      if (error instanceof CatalogRefusal)
        return {
          valid: false,
          diagnostics: error.diagnostics,
          inspection: null,
          refused: true,
        };
      throw error;
    }
    await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await scope(tx, actor, state, input.scope);
      await sources.recheck(tx, { actor, state, prepared });
    });
    return sources.get(prepared);
  }
  /**
   * The stored revision a documentId names (the head unless `revisionId`), under the same
   * authorization as a validation scoped to that revision: document.read plus authoring
   * access. Unknown, unreadable and foreign revisions are the same not-found.
   */
  async function storedRevision(actor, documentId, revisionId) {
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const f = await sources.load(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
        ...(revisionId === undefined ? {} : { revisionId }),
      });
      requireAuthoring(f, actor, state.now, documentId);
      const d = f.documents[documentId],
        r = f.revisions[revisionId ?? d.headRevisionId];
      if (!r || r.documentId !== documentId || typeof r.yaml !== "string")
        throw new StoreError("not-found");
      return {
        kind: d.kind,
        revisionId: r.id,
        yaml: r.yaml,
        schemaVersion: r.schemaVersion,
      };
    });
  }
  async function layoutInput(actor, input) {
    if (Object.hasOwn(input, "documentId")) {
      closedInput(input, ["documentId", "revisionId", "direction", "detail"]);
      requireUuid(input.documentId);
      if (input.revisionId !== undefined) requireUuid(input.revisionId);
      const stored = await storedRevision(
        actor,
        input.documentId,
        input.revisionId,
      );
      if (!["diagram", "component"].includes(stored.kind))
        throw unsupportedKind(null);
      const p = await prepare(
        actor,
        {
          scope: {
            type: "revision",
            documentId: input.documentId,
            revisionId: stored.revisionId,
          },
          yaml: stored.yaml,
          schemaVersion: stored.schemaVersion,
        },
        stored.kind,
        { inherit: true },
      );
      return { p, yaml: stored.yaml };
    }
    const { direction: _direction, detail: _detail, ...request } = input;
    validateRequest("ValidationRequest", request);
    const copy = structuredClone(request);
    exactSource(copy.yaml);
    return { p: await prepare(actor, copy, "diagram"), yaml: copy.yaml };
  }
  /**
   * The evaluated text rides on a result as a non-enumerable `yaml`: the MCP tool needs it
   * for diagnostic line and column of a stored revision, but serialising or spreading the
   * result never carries stored YAML into an answer.
   */
  const withSource = (result, yaml) =>
    Object.defineProperty(result, "yaml", { value: yaml, enumerable: false });
  /**
   * The path a layout report and a layout sketch share: the direction check, the stored or
   * new input, spec_validate's validation, the kind and the size cap (`lower` can only lower
   * it), then `run(engine, {spec, view}, {direction?})`. The result is `{valid, diagnostics,
   * [field]}`, with `[field]` null when the diagram is not valid.
   */
  async function laidOut(actor, request, field, lower, run) {
    if (
      (request.direction !== undefined &&
        !LAYOUT_DIRECTIONS.includes(request.direction)) ||
      (request.detail !== undefined &&
        !LAYOUT_DETAIL_LEVELS.includes(request.detail))
    )
      throw new StoreError("invalid-input");
    const { p, yaml } = await layoutInput(actor, request);
    const validation = validateManagedModel("Validation", {
      valid: p.valid,
      diagnostics: p.diagnostics,
    });
    const spec = p.inspection?.spec;
    if (!validation.valid || !spec)
      return withSource({ ...validation, [field]: null }, yaml);
    const engine = await layoutEngine();
    const kind = engine.diagramKind(spec);
    if (!engine.LAYOUT_REPORT_KINDS.includes(kind))
      throw unsupportedKind(kind, LAYOUT_RESULTS[field].plural);
    const size = (spec.nodes?.length ?? 0) + (spec.edges?.length ?? 0);
    // `limit` can only lower the kind's cap; checked before the engine lays anything out.
    const limit = Math.min(LAYOUT_REPORT_LIMITS[kind], lower ?? Infinity);
    if (!(size <= limit))
      throw new LayoutReportError(
        "too-large",
        `This diagram is too large for ${LAYOUT_RESULTS[field].one}: ${size} nodes, zones and flows, at most ${limit} for ${kind} diagrams.`,
      );
    let value;
    try {
      value = await run(
        engine,
        { spec, view: p.inspection.view ?? null },
        {
          ...(request.direction === undefined
            ? {}
            : { direction: request.direction }),
          ...(request.detail === undefined ? {} : { detail: request.detail }),
        },
      );
    } catch (cause) {
      // A compiled valid diagram the layout cannot place is an engine fault, not input.
      throw new StoreError("unavailable", { cause });
    }
    return withSource({ ...validation, [field]: value }, yaml);
  }
  return {
    /**
     * DG-117: the layout report of new YAML (a ValidationRequest: `yaml`, `schemaVersion`,
     * `dependencySelections`, optional `scope`) or of a stored diagram (`documentId`,
     * optional `revisionId`, evaluated with its own pins), with an optional `direction`
     * (`LR` or `TB`) for architecture. Two options only ever reduce the work, so they are
     * harmless whoever passes them (the diagram_write summary does): `limit`, a positive
     * integer that lowers (never raises) LAYOUT_REPORT_LIMITS for this call and is checked
     * right after inspection, before any layout runs; and `labelGrowth: false`, which skips
     * the engine's second layout for `metrics.labelRankGrowth`. Returns `{valid,
     * diagnostics, report}`: `valid` and `diagnostics` are exactly what spec_validate answers
     * for that text; `report` is the LayoutReport, or null when the diagram is not valid;
     * the evaluated text is the non-enumerable `yaml`. Errors: LayoutReportError
     * (`unsupported-kind`, `too-large`), the validation path's store errors (`not-found`,
     * `invalid-input`, `authentication-required`, `capacity-exceeded`), and `unavailable`
     * when the content engine cannot load.
     */
    async layoutReport(args) {
      closedInput(args, ["actor", "input"]);
      const { actor, input } = args;
      if (!input || typeof input !== "object" || Array.isArray(input))
        throw new StoreError("invalid-input");
      const { limit: lower, labelGrowth, ...request } = input;
      if (
        (lower !== undefined && !(Number.isSafeInteger(lower) && lower > 0)) ||
        (labelGrowth !== undefined && labelGrowth !== false)
      )
        throw new StoreError("invalid-input");
      return laidOut(
        actor,
        request,
        "report",
        lower,
        (engine, model, options) =>
          engine.layoutReport(model, {
            ...options,
            ...(labelGrowth === false ? { labelGrowth: false } : {}),
          }),
      );
    },
    /**
     * The layout sketch (`diagram_render`): the same input, access, validation, kinds and
     * size caps as `layoutReport` (no `limit` or `labelGrowth`), drawn by the engine's
     * `layoutSketch` as a plain SVG of the computed layout. Returns `{valid, diagnostics,
     * sketch}`, `sketch` null when the diagram is not valid; the evaluated text is the
     * non-enumerable `yaml`. Errors as `layoutReport`.
     */
    async layoutSketch(args) {
      closedInput(args, ["actor", "input"]);
      const { actor, input } = args;
      if (!input || typeof input !== "object" || Array.isArray(input))
        throw new StoreError("invalid-input");
      return laidOut(
        actor,
        input,
        "sketch",
        undefined,
        (engine, model, options) => engine.layoutSketch(model, options),
      );
    },
    /** DG-117: the layout keys and recipes of `architecture` or `marketecture`. */
    async layoutGuide(args) {
      closedInput(args, ["kind"]);
      const engine = await layoutEngine();
      if (!engine.LAYOUT_REPORT_KINDS.includes(args.kind))
        throw unsupportedKind(
          typeof args.kind === "string" && args.kind.length <= 64
            ? args.kind
            : null,
        );
      return engine.layoutGuide(args.kind);
    },
    async validate(args) {
      closedInput(args, ["actor", "input"]);
      validateRequest("ValidationRequest", args.input);
      const input = structuredClone(args.input);
      exactSource(input.yaml);
      const p = await prepare(args.actor, input, "diagram");
      return validateManagedModel("Validation", {
        valid: p.valid,
        diagnostics: p.diagnostics,
      });
    },
    async resolveCatalog(args) {
      closedInput(args, ["actor", "input"]);
      const { actor, input: request } = args;
      const input = structuredClone(
        validateRequest("CatalogResolveRequest", request),
      );
      if (
        input.selections.some((s) => s.kind !== "catalog") ||
        new Set(input.references).size !== input.references.length ||
        input.references.some(
          (r) => !input.selections.some((s) => s.reference === r),
        )
      )
        throw new StoreError("invalid-input");
      const p = await prepare(
        actor,
        {
          scope: input.scope,
          dependencySelections: input.selections,
          yaml: 'diagram: "1"\nnodes: [{id: root}]\n',
          schemaVersion: "1",
        },
        "diagram",
      );
      // Resolving selections that cannot resolve stays the invalid request it always was.
      if (p.refused) throw new StoreError("invalid-input");
      const safeEntry = (entry) =>
        Object.fromEntries(
          Object.keys(contract.components.schemas.SafeCatalogEntry.properties)
            .filter((k) => Object.hasOwn(entry, k))
            .map((k) => [k, structuredClone(entry[k])]),
        );
      const resolved = p.manifest.catalogSnapshots
        .filter((s) =>
          input.references.some(
            (r) => s.reference === r || s.requestedReferences.includes(r),
          ),
        )
        .map((s) => ({
          kind: "catalog",
          snapshot: {
            reference: s.reference,
            requestedReferences: s.requestedReferences,
            catalogEntry: safeEntry(s.catalogEntry),
            metadataHash: s.metadataHash.startsWith("sha256:")
              ? s.metadataHash
              : `sha256:${s.metadataHash}`,
            adapterVersion: s.adapterVersion,
            iconIndexHash: s.iconIndexHash.startsWith("sha256:")
              ? s.iconIndexHash
              : `sha256:${s.iconIndexHash}`,
          },
        }));
      return validateManagedModel("CatalogResolution", {
        resolved,
        diagnostics: p.diagnostics,
        manifestHash: `sha256:${hashMetadata(p.manifest)}`,
      });
    },
  };
}
