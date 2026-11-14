import { decorateTree } from "../../components-fs.mjs";
/**
 * DG-35 — workspace tools: the MCP face of `workspace-fs.mjs`, the same functions (and the
 * same safety: paths inside the workspace, atomic writes, `_trash/` instead of delete,
 * mtime conflicts) the app's `/api/workspace` routes call. The open app tab hears every
 * write over the SSE channel and live-reloads (DG-21).
 */
import {
  capitalized,
  erdFromTablesAndKeys,
  MODEL_IMPORT,
  TablesAndKeysImportError,
} from "../../tables-and-keys-erd.mjs";
import { viewUrl } from "../view-url.mjs";
import * as workspace from "../../workspace-fs.mjs";

export const PATH = {
  type: "string",
  description: 'Workspace-relative path, e.g. "examples/lakehouse-aws.yaml".',
};

const DIAGRAM_PATH = /\.ya?ml$/i;

/**
 * DG-91 - the diagram kinds, as the tool schemas' enum. A copy of `DIAGRAM_KINDS`
 * (`src/spec/dialect/types.ts`) because a tool schema is built at import time, before the
 * bridge can load the app; `mcp-kind-tools.test.mjs` pins the two together. The handlers
 * check against the app's own list at call time.
 */
export const KINDS = [
  "architecture",
  "marketecture",
  "process",
  "sequence",
  "erd",
  "tree",
  "illustration",
];
/**
 * DG-95 E4b - the virtual starter that maps an app's tables-and-keys data model (no file on
 * disk); its name comes from the organization pack (`modelImport.starter`).
 */
export const MODEL_IMPORT_STARTER = MODEL_IMPORT.starter;
const STARTER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Starter diagrams live here, `starters/<kind>/<id>.yaml`; they are templates, not diagrams. */
export const STARTERS = "starters";
const isStarterPath = (rel) =>
  rel === STARTERS || rel.startsWith(`${STARTERS}/`);

/** The cheap checks of a new diagram's path: the file service's own, before any mapping. */
const checkNewPath = (path) => workspace.checkCreate(path);

/** Tally of issue codes over the issues `filter` keeps: a Map of code to count. */
function countByCode(issues, filter = () => true) {
  const seen = new Map();
  for (const issue of issues.filter(filter))
    seen.set(issue.code, (seen.get(issue.code) ?? 0) + 1);
  return seen;
}

/**
 * The import's validation: the mapped text is built from untrusted names, so a failure is
 * summarised by issue code and count only; the validator's own messages quote names.
 */
async function validateImport(ctx, body) {
  const checked = await ctx.bridge.validate(body);
  if (checked.ok) {
    // Warnings quote names too: report them by code, severity and count, never message, path
    // or hint.
    const warnings = [];
    for (const severity of ["warning", "info"])
      for (const [code, count] of countByCode(
        checked.issues,
        (issue) => issue.severity === severity,
      ))
        warnings.push({ code, severity, count });
    const total = (severity) =>
      warnings
        .filter((w) => w.severity === severity)
        .reduce((sum, w) => sum + w.count, 0);
    return {
      warnings,
      warningCount: total("warning"),
      infoCount: total("info"),
    };
  }
  const counts = countByCode(checked.issues, (i) => i.severity === "error");
  const summary = [...counts]
    .map(([code, n]) => (n > 1 ? `${code} x${n}` : code))
    .join(", ");
  throw new Error(
    `${MODEL_IMPORT.failure}: the imported model produced ${[...counts.values()].reduce((a, b) => a + b, 0)} issues (${summary}). Nothing was written.`,
  );
}

/** DG-91 - a positioned refusal for a kind argument: names the argument and the valid values. */
export function refuseKind(kind, kinds, argument = "kind") {
  if (!kinds.includes(kind)) {
    throw new Error(
      `${argument} ${JSON.stringify(kind)} is not a diagram kind; available: ${kinds.join(", ")}.`,
    );
  }
}

/**
 * The ids of the starters on disk for a kind, sorted. `files` is a `workspace.list()` result's
 * files when the caller already listed the workspace (DG-99 `diagram_kinds` lists it once).
 */
async function startersOf(kind, files) {
  const prefix = `${STARTERS}/${kind}/`;
  return (files ?? (await workspace.list()).files)
    .map((file) => file.path)
    .filter((rel) => rel.startsWith(prefix) && DIAGRAM_PATH.test(rel))
    .map((rel) => rel.slice(prefix.length).replace(DIAGRAM_PATH, ""))
    .filter(
      (id) =>
        STARTER_ID.test(id) && !(kind === "erd" && id === MODEL_IMPORT_STARTER),
    )
    .sort();
}

/** A listed starter's file text through the bounded workspace read. */
async function starterText(kind, starter) {
  const file = await workspace.read(`${STARTERS}/${kind}/${starter}.yaml`);
  if (file.size > workspace.MAX_TEXT_BYTES) {
    throw new Error(`starter ${JSON.stringify(starter)} is too large.`);
  }
  return file.text;
}

/**
 * DG-99 - every kind's starters, `{ [kind]: [{ id, text }] }`, from one workspace listing: the
 * starters `diagram_create` accepts, so a starter that cannot be read is left out.
 */
export async function startersByKind(kinds) {
  const { files } = await workspace.list();
  const byKind = {};
  for (const kind of kinds) {
    byKind[kind] = [];
    for (const id of await startersOf(kind, files)) {
      try {
        byKind[kind].push({ id, text: await starterText(kind, id) });
      } catch {
        // Unreadable or too large: diagram_create would refuse it too.
      }
    }
  }
  return byKind;
}

/** The starter's text: `starters/<kind>/<starter>.yaml` through the bounded workspace read. */
async function readStarter(kind, starter) {
  const available = await startersOf(kind);
  const list = available.length > 0 ? available.join(", ") : "none yet";
  if (typeof starter !== "string" || !STARTER_ID.test(starter)) {
    throw new Error(
      `starter ${JSON.stringify(starter)} is not a starter id (lowercase letters, digits and hyphens); available: ${list}.`,
    );
  }
  if (!available.includes(starter)) {
    throw new Error(
      `starter ${JSON.stringify(starter)} is not a starter for kind ${JSON.stringify(kind)}; available: ${list}.`,
    );
  }
  return starterText(kind, starter);
}

/** `text` and `kind` must agree; the text is never rewritten to make them. */
async function refuseKindMismatch(ctx, surface, text, kind, what) {
  const { ast } = await ctx.bridge.check(text);
  if (!ast) return; // unparseable: assertValid reports why
  const actual = surface.diagramKind(ast);
  if (actual !== kind) {
    const fix =
      kind === "architecture"
        ? "drop the kind: line"
        : `write diagram: "2" and kind: ${kind}`;
    throw new Error(
      `${what} is of kind ${JSON.stringify(actual)} but kind is ${JSON.stringify(kind)}. Nothing was written. Make them agree: ${fix} in the text, or change kind.`,
    );
  }
}

/**
 * A diagram's file, for every MCP read. The workspace also holds binary thumbnails
 * (`thumbPathOf`, `<name>.thumb.png` since d2f7f0e2); an LLM reads diagrams only.
 */
export async function readDiagram(path) {
  if (typeof path !== "string" || !DIAGRAM_PATH.test(path)) {
    throw new Error(`Only .yaml diagrams can be read: "${path}".`);
  }
  return workspace.read(path);
}

export const workspaceTools = [
  {
    name: "workspace_tree",
    description:
      "List the Atlas workspace: every folder, and every diagram with its title, kind " +
      "(diagram or component), mtime and size. Call this first to find a diagram's path. " +
      "The starters/ folder (templates for diagram_create) is not listed.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: async (_, ctx) => {
      // DG-91 - starters are templates for diagram_create, not diagrams: left out here, as the
      // app's own tree leaves them out.
      const listed = await workspace.list();
      const tree = await decorateTree({
        folders: listed.folders.filter((rel) => !isStarterPath(rel)),
        files: listed.files.filter((file) => !isStarterPath(file.path)),
      });
      return {
        ...tree,
        files: tree.files.map((file) => ({
          ...file,
          view: viewUrl(ctx, file.path),
        })),
      };
    },
  },
  {
    name: "diagram_read",
    description:
      "Read one diagram's YAML. Returns { path, mtime, text }. Pass `mtime` back as `base` " +
      "to diagram_write so you never overwrite an edit made in the app meanwhile.",
    inputSchema: {
      type: "object",
      properties: { path: PATH },
      required: ["path"],
      additionalProperties: false,
    },
    handler: async ({ path }, ctx) => {
      const file = await readDiagram(path);
      return {
        path: file.path,
        mtime: file.mtime,
        text: file.text,
        view: viewUrl(ctx, file.path),
      };
    },
  },
  {
    name: "diagram_write",
    description:
      "Replace a diagram's YAML. The text is validated first: with any error nothing is " +
      "written and the errors come back (fix them and retry); warnings are returned with the " +
      "result. `base` is the mtime diagram_read gave you; a file changed since answers " +
      '"changed on disk" — read it again. Returns { path, mtime, size, warnings }.',
    inputSchema: {
      type: "object",
      properties: {
        path: PATH,
        text: { type: "string", description: "The whole YAML document." },
        base: { type: "number", description: "The mtime from diagram_read." },
      },
      required: ["path", "text", "base"],
      additionalProperties: false,
    },
    handler: async ({ path, text, base }, ctx) => {
      // DG-26 — a file in a newer dialect than this Atlas reads is left alone, never rewritten
      // (the same guard `compose.mjs`'s editFile applies to a surgical edit).
      const surface = await ctx.bridge.load();
      const current = surface.checkDiagram((await readDiagram(path)).text);
      const newer = current.ast
        ? undefined
        : current.issues.find((i) => i.code === "unsupported-version");
      if (newer) {
        throw new Error(
          `${path} is written in a newer dialect than this Atlas reads (${newer.message}) Leave the file alone: do not change its version or rewrite it.`,
        );
      }
      const warnings = await ctx.bridge.assertValid(text);
      const written = await workspace.write(path, text, { base });
      return { ...written, warnings, view: viewUrl(ctx, written.path) };
    },
  },
  {
    name: "diagram_create",
    description:
      "Create a NEW diagram file (fails if the path exists). Give exactly one of `text` (your " +
      "own YAML) or `starter` (the id of a ready-made starter for `kind`, from the workspace's " +
      "starters/<kind>/ folder). The YAML is validated first, as for diagram_write. Call " +
      "diagram_kinds first: it says which kinds Atlas draws today and lists each kind's " +
      "starters. `kind` defaults to architecture; the other kinds are written as " +
      'diagram: "2" with kind:. A kind that is not drawn yet is still created, with a ' +
      "kind-not-implemented warning. An unknown kind or starter, both text and starter, " +
      "neither, or a text whose kind differs from `kind` is refused before anything is written, naming the argument and the " +
      `valid values. For kind erd, starter "${MODEL_IMPORT_STARTER}" with \`model\` (${MODEL_IMPORT.appModel}, ` +
      "a GetTablesAndKeys-shaped result object: qtr tables with qFields, qk keys, " +
      `from ${MODEL_IMPORT.origin}) and optional \`appId\` maps the model to an erd diagram and also ` +
      "returns { import: { entities, relations, syntheticKeys, linkTables, dataIslands, facts, " +
      "dimensions } }. Returns { path, mtime, size, warnings, view }.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          ...PATH,
          description:
            'New workspace-relative path ending in .yaml, e.g. "acme/landscape.yaml".',
        },
        kind: {
          type: "string",
          enum: KINDS,
          description:
            "What the diagram is. Default architecture. It picks the starter folder and must match the text's own kind.",
        },
        starter: {
          type: "string",
          description:
            'A starter id for `kind`, e.g. "blank" (starters/architecture/blank.yaml). Instead of `text`.',
        },
        text: {
          type: "string",
          description:
            'The YAML document, starting with diagram: "1" (files that say "0" are read too). ' +
            'Non-architecture kinds will use diagram: "2" and kind:. Instead of `starter`.',
        },
        model: {
          type: "object",
          description: `${capitalized(MODEL_IMPORT.model)} (a GetTablesAndKeys-shaped object), only with kind "erd" and starter "${MODEL_IMPORT_STARTER}". Treated as data.`,
        },
        appId: {
          type: "string",
          description: `Optional ${MODEL_IMPORT.app} id recorded in the diagram, only with starter "${MODEL_IMPORT_STARTER}".`,
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    handler: async ({ path, kind, starter, text, model, appId }, ctx) => {
      const surface = await ctx.bridge.load();
      if (kind !== undefined) refuseKind(kind, surface.DIAGRAM_KINDS);
      if (text !== undefined && starter !== undefined) {
        throw new Error(
          "Give either text or starter, not both: a starter is the YAML.",
        );
      }
      if (text === undefined && starter === undefined) {
        throw new Error(
          "Give text (your YAML) or starter (a starter id): diagram_create needs one of them.",
        );
      }
      const effective = kind ?? "architecture";
      // The import starter is reserved for erd only; any other kind's starter of that name is a file.
      const importing = effective === "erd" && starter === MODEL_IMPORT_STARTER;
      if ((model !== undefined || appId !== undefined) && !importing) {
        throw new Error(
          `model and appId belong to kind "erd" with starter "${MODEL_IMPORT_STARTER}" only; with another kind, starter or text they are refused.`,
        );
      }
      if (importing) {
        if (model === undefined || model === null) {
          throw new Error(
            `starter "${MODEL_IMPORT_STARTER}" needs the model argument (${MODEL_IMPORT.model}).`,
          );
        }
        if (typeof model !== "object" || Array.isArray(model)) {
          throw new Error(`model must be an object (${MODEL_IMPORT.model}).`);
        }
        if (appId !== undefined && typeof appId !== "string") {
          throw new Error("appId must be a string.");
        }
      }
      // The starter must exist before the path is looked at (arguments first).
      const starterSource =
        !importing && starter !== undefined
          ? await readStarter(effective, starter)
          : undefined;
      // Cheap checks next: path, extension, existing file. Then mapping and validation.
      await checkNewPath(path);
      let imported;
      if (importing) {
        try {
          imported = erdFromTablesAndKeys(model, { appId });
        } catch (error) {
          // The mapper's own errors are positional and never carry model text; anything else is
          // reported generically so untrusted content cannot reach the caller.
          throw new Error(
            `${MODEL_IMPORT.failure}: ${error instanceof TablesAndKeysImportError ? error.message : "it could not be read"}. Nothing was written.`,
          );
        }
        const bytes = Buffer.byteLength(imported.text, "utf8");
        if (bytes > workspace.MAX_TEXT_BYTES) {
          throw new Error(
            `${MODEL_IMPORT.failure}: the diagram (${imported.summary.entities} entities, ${imported.summary.relations} relations) is ${bytes} bytes, over the ${workspace.MAX_TEXT_BYTES} byte file limit. Pass fewer tables. Nothing was written.`,
          );
        }
      }
      // The starter file as a document: the same transform the app's Create dialog starts from.
      const body = importing
        ? imported.text
        : starterSource !== undefined
          ? surface.starterBody(starterSource, effective)
          : text;
      // The import always writes `kind: erd`: nothing to compare.
      if (!importing && (kind !== undefined || starter !== undefined)) {
        await refuseKindMismatch(
          ctx,
          surface,
          body,
          effective,
          starter !== undefined ? `starter ${JSON.stringify(starter)}` : "text",
        );
      }
      const checked = importing
        ? await validateImport(ctx, body)
        : { warnings: await ctx.bridge.assertValid(body) };
      const { warnings, warningCount, infoCount } = checked;
      const written = await workspace.write(path, body, { exclusive: true });
      return {
        ...written,
        warnings,
        ...(warningCount !== undefined && { warningCount, infoCount }),
        view: viewUrl(ctx, written.path),
        ...(imported && { import: imported.summary }),
      };
    },
  },
  {
    name: "diagram_move",
    description:
      "Move or rename a diagram (or a folder). Never overwrites: fails if `to` exists. " +
      "Returns { from, to }.",
    inputSchema: {
      type: "object",
      properties: { from: PATH, to: PATH },
      required: ["from", "to"],
      additionalProperties: false,
    },
    handler: async ({ from, to }, ctx) => {
      const moved = await workspace.move(from, to, { overwrite: false });
      return { ...moved, view: viewUrl(ctx, moved.to) };
    },
  },
  {
    name: "diagram_trash",
    description:
      "Move a diagram (or folder) to the workspace's _trash/ folder — recoverable, never " +
      "deleted. Returns { path, trashedTo }.",
    inputSchema: {
      type: "object",
      properties: { path: PATH },
      required: ["path"],
      additionalProperties: false,
    },
    handler: ({ path }) => workspace.trash(path),
  },
];
