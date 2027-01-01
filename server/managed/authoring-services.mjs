/**
 * DG-112 — the hosted authoring helpers behind MCP `spec_compile` and `compose_*`: what the
 * removed local mode's spec bridge did (DG-113), over the private content engine and the tenant catalog instead of
 * the Vite module graph and `catalog/*.yaml`.
 *
 * - The catalog is read through the hosted catalog services' `readAll({ actor })`, which
 *   authenticates and rechecks the actor in its own read transaction (any signed-in person,
 *   the browser catalog rule). Nothing here reads a document, decides access or writes: the
 *   compose tools read and save through the document services, which authorize.
 * - Icon names are the engine's shipped names plus the tenant's uploaded images, the set
 *   the catalog services validate with (`ICON_NAMES` plus the uploaded images).
 * - Diagram references (`ref: ws/...`) resolve only through `components`, the pinned
 *   snapshots of a document the caller already read under its own authorization
 *   (`{reference, yaml}` each; MCP `spec_compile` with `documentId`). A text-only compile has
 *   no pins: the engine answers every reference as a missing file.
 */
import { COMPOSE_EDITS, ComposeError } from "../compose-edits.mjs";
import { requireColoursGone } from "./brand-mode.mjs";
import { StoreError } from "./store-errors.mjs";
import { YAML_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";

export { ComposeError };

/** A starter argument the engine refuses; the message names the argument and valid values. */
export class StarterRefusal extends Error {}

const STARTER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** An edit the engine refuses as invalid; `issues` are the new errors in local's shape. */
export class ComposeInvalid extends StoreError {
  constructor(issues) {
    super("invalid-content");
    this.issues = issues;
  }
}

/**
 * DG-443: the bound a diagram or component text is past (`YAML_WRITE_LIMITS`, the bounds its
 * save holds it to since DG-64), checked before the engine parses it; null within them. A head
 * revision or a pinned component stored before DG-64 may be past one; it is never parsed.
 */
const boundProblem = (text) => yamlWriteProblem(text, YAML_WRITE_LIMITS);

/** The one error a text past a bound compiles to, in local's issue shape. */
const boundIssue = (message) => ({
  severity: "error",
  code: "content-unreadable",
  path: "",
  message,
});

const errorKey = (issue) =>
  `${issue.code}\u0000${issue.path ?? ""}\u0000${issue.message}`;

/**
 * `createAuthoringServices({ loadEngine, catalog })`: `loadEngine` yields the private content
 * engine (`compileText`, the write-back, `refHints`, `ICON_NAMES`); `catalog` is the hosted
 * catalog services (`readAll`).
 */
export function createAuthoringServices({ loadEngine, catalog } = {}) {
  if (
    typeof loadEngine !== "function" ||
    typeof catalog?.readAll !== "function"
  )
    throw new Error("Authoring needs the content engine and the catalog.");
  let enginePromise;
  const engineOf = () =>
    (enginePromise ??= Promise.resolve()
      .then(loadEngine)
      .catch((error) => {
        enginePromise = undefined;
        throw error;
      }));

  /** The engine, the tenant catalog's entries and the icon names, as `actor` reads them. */
  async function sources(actor) {
    const [engine, merged] = await Promise.all([
      engineOf(),
      catalog.readAll({ actor }),
    ]);
    const iconNames = new Set([
      ...[...engine.ICON_NAMES].filter((name) => !name.startsWith("custom/")),
      ...Object.keys(merged.images ?? {}),
    ]);
    return { engine, entries: merged.entries, iconNames };
  }

  return Object.freeze({
    /**
     * Local `spec_schema` (removed by DG-113): the v1 dialect schema, or with `kind`
     * the v2 schema of that kind (its `oneOf` branch, the keys the kind rejects left out).
     * Pure over the engine: no actor, no catalog. `kind` is checked by the tool.
     */
    async schema({ kind } = {}) {
      const engine = await engineOf();
      if (kind === undefined) return engine.buildArchSchema();
      const { oneOf, $defs, $schema, description } = engine.buildArchSchemaV2();
      const branch = oneOf.find((b) => b.properties?.kind?.const === kind);
      return {
        $schema,
        ...branch,
        title: `brand-ui architecture diagram (dialect v2, kind: ${kind})`,
        description,
        $defs,
      };
    },

    /**
     * Local `diagram_kinds` (removed by DG-113): every kind with its label, whether
     * it is drawn, its best-for line and the starters this release bundles (the files the
     * hosted New diagram lists; the engine carries them, no filesystem is read).
     */
    async kinds() {
      const engine = await engineOf();
      return {
        kinds: engine.DIAGRAM_KINDS.map((kind) => ({
          kind,
          label: engine.KIND_LABELS[kind],
          drawn: engine.IMPLEMENTED_KINDS.includes(kind),
          bestFor: engine.KIND_BEST_FOR[kind],
          starters: engine.STARTER_FILES.filter(
            (file) => file.kind === kind,
          ).map(({ id, text }) => {
            const meta = engine.starterMeta(text);
            return {
              id,
              label: meta.label || id,
              ...(meta.summary && { summary: meta.summary }),
            };
          }),
        })),
      };
    },

    /**
     * Local `diagram_create`'s starter (removed by DG-113): the
     * YAML of the bundled release starter `id` of diagram kind `kind`, built by the engine's
     * `starterBody`, the transform the removed local tool wrote (byte for byte). Refusals are
     * `StarterRefusal` with local's wording. No filesystem is read.
     */
    async starter({ kind, id }) {
      const engine = await engineOf();
      if (!engine.DIAGRAM_KINDS.includes(kind))
        throw new StarterRefusal(
          `starterKind ${JSON.stringify(kind)} is not a diagram kind; available: ${engine.DIAGRAM_KINDS.join(", ")}.`,
        );
      const available = engine.STARTER_FILES.filter(
        (file) => file.kind === kind,
      ).map((file) => file.id);
      const list = available.length > 0 ? available.join(", ") : "none yet";
      if (typeof id !== "string" || !STARTER_ID.test(id))
        throw new StarterRefusal(
          `starter ${JSON.stringify(id)} is not a starter id (lowercase letters, digits and hyphens); available: ${list}.`,
        );
      const file = engine.STARTER_FILES.find(
        (f) => f.kind === kind && f.id === id,
      );
      if (!file)
        throw new StarterRefusal(
          `starter ${JSON.stringify(id)} is not a starter for kind ${JSON.stringify(kind)}; available: ${list}.`,
        );
      const yaml = engine.starterBody(file.text, kind);
      const declared = /^diagram[ \t]*:[ \t]*["']?(\d+)["']?/m.exec(yaml);
      return { yaml, schemaVersion: declared?.[1] ?? "1" };
    },

    /**
     * Local `spec_compile`: `{ ok, issues, diagram }` for `text`. `components` (optional): the
     * pinned diagram snapshots `ws/` references resolve to, keyed as the engine keys files.
     */
    async compile({ actor, text, components }) {
      const { engine, entries, iconNames } = await sources(actor);
      // DG-443: a text past a bound compiles to that one error, unparsed (not a diagram).
      const own = boundProblem(text);
      if (own !== null)
        return { ok: false, issues: [boundIssue(own.message)], diagram: null };
      if (!Array.isArray(components))
        return engine.compileText(text, iconNames, entries);
      const files = new Map();
      const unreadable = [];
      for (const { reference, yaml } of components) {
        const path = engine.refFileOf(reference);
        if (!path || typeof yaml !== "string") continue;
        // DG-443: a pinned component past a bound is not handed to the engine (a reference to
        // it reads as missing) and is reported as one error naming it and the bound.
        const found = boundProblem(yaml);
        if (found === null) files.set(path, { text: yaml, mtime: 0 });
        else
          unreadable.push(
            boundIssue(
              `The pinned component ${reference} cannot be read. ${found.message}`,
            ),
          );
      }
      const compiled = await engine.compileText(
        text,
        iconNames,
        entries,
        async (path) => files.get(path) ?? null,
      );
      return unreadable.length === 0
        ? compiled
        : {
            ...compiled,
            ok: false,
            issues: [...compiled.issues, ...unreadable],
          };
    },

    /**
     * Local `compose_*`'s read → edit → validate on `text` (removed by DG-113):
     * the same edit (`COMPOSE_EDITS`) through the engine's write-back, so every untouched
     * line stays byte-identical. Refusals: `ComposeError` (the target, the kind or the edit),
     * `ComposeInvalid` when the edit adds an error. Errors the text already had before the
     * edit (an unresolved diagram reference, say) do not block it; the document services
     * keep their own validation of the save. Returns `{ text, warnings, hints }`.
     */
    async compose({ actor, text, name, args }) {
      const plan = COMPOSE_EDITS[name]?.(args, {
        insideRef: (id, ref) =>
          `${id} is inside ${ref}; edit that diagram instead.`,
      });
      if (!plan) throw new ComposeError("Unknown compose edit.");
      const { engine, entries, iconNames } = await sources(actor);
      // DG-443: a head past a bound is refused unparsed, as a head that does not parse is.
      const own = boundProblem(text);
      if (own !== null)
        throw new ComposeError(
          `The diagram cannot be read. ${own.message} Fix it with diagram_write.`,
        );
      const before = await engine.compileText(text, iconNames, entries);
      if (!before.diagram) {
        const newer = before.issues.find(
          (i) => i.code === "unsupported-version",
        );
        throw new ComposeError(
          newer
            ? `The diagram is written in a newer dialect than this Atlas reads (${newer.message}) Leave it alone: do not change its version or rewrite it.`
            : "The diagram does not parse; fix it with diagram_write.",
        );
      }
      const kind = engine.diagramKind(before.diagram);
      if (kind !== "architecture" && !plan.anyKind)
        throw new ComposeError(
          `The diagram is a ${kind} diagram; compose_* edits architecture zones, nodes and flows only ` +
            '(compose_set with target "" sets top-level keys of any kind). Nothing was written. ' +
            "Read it with diagram_read and change it with diagram_write.",
        );
      const next = plan.edit(text, before.diagram, engine);
      if (next === null)
        throw new ComposeError(
          "This edit cannot be made exactly in the diagram's text; use diagram_write.",
        );
      // DG-443: an edit that takes the text past a bound adds that error; the edited text is
      // not parsed (neither here nor by the hint check below).
      const edited = boundProblem(next);
      if (edited !== null)
        throw new ComposeInvalid([boundIssue(edited.message)]);
      const after = await engine.compileText(next, iconNames, entries);
      const known = new Map();
      for (const issue of before.issues)
        if (issue.severity === "error")
          known.set(errorKey(issue), (known.get(errorKey(issue)) ?? 0) + 1);
      const added = [];
      for (const issue of after.issues) {
        if (issue.severity !== "error") continue;
        const left = known.get(errorKey(issue)) ?? 0;
        if (left > 0) known.set(errorKey(issue), left - 1);
        else added.push(issue);
      }
      if (added.length > 0) {
        // DG-610: an edit that puts a diagram back on brand with custom colours left is refused
        // as its save would be, with the list: the caller read the text they stand in.
        requireColoursGone("diagram", text, next);
        throw new ComposeInvalid(added);
      }
      const hints =
        plan.hintIds && plan.hintIds.length > 0 && after.diagram
          ? engine.refHints(
              engine.checkText(next, iconNames, {
                catalog: engine.catalogLookupOf(entries),
              }).ast ?? after.diagram,
              engine.catalogLookupOf(entries),
              new Set(plan.hintIds),
            )
          : [];
      return {
        text: next,
        warnings: after.issues.filter((i) => i.severity !== "error"),
        hints,
      };
    },
  });
}
