import { createHash, randomUUID } from "node:crypto";
import { saveError } from "../routes/domain.mjs";
import { tableRowsError } from "../routes/table-rows.mjs";
import { StoreError } from "../store-errors.mjs";
import { TableRowsError } from "../table-rows.mjs";
import { assetKind } from "../asset-kinds.mjs";
import { readDelimitedText } from "../../../src/spec/delimited.mjs";
import { parseTable } from "../../../src/spec/table-source.mjs";
import {
  connectionLines,
  gridTable,
  MAP_WORDS,
  NEW_TABLE_ROWS_MAX,
  startTables,
  tablesOnMap,
  typedExamples,
} from "../../../src/spec/table-start.mjs";
import {
  BLANK_TABLE,
  TABLE_TEMPLATES,
  tableTemplate,
  withoutExamples,
  withTitle,
} from "../../../src/spec/table-templates.mjs";
import {
  listsOf,
  loadsAs,
  tablesTogether,
  templateParts,
  withList,
  withoutLists,
  withPurpose,
} from "../../../src/spec/table-workbook.mjs";
import { TABLE_LIMITS } from "../../../src/spec/table-schema.mjs";
import { createdPins, keyedOptions } from "./documents.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { facade } from "./facades.mjs";
import { EDIT_LIVE, PUBLIC_DESCRIBED } from "./public-edit.mjs";
import { uuid } from "./schemas.mjs";
import {
  downloadColumnsArgument,
  downloadPlanExtra,
  downloadPlanVerb,
} from "./table-tools.mjs";
import { MCP_BODY_BYTES } from "./transport.mjs";

/**
 * DG-587: the `workbook` facade (group "tables"): tables made together, their
 * connections, purpose and shared choices, and table templates. It starts
 * from what the Create window starts from (src/spec/table-start.mjs) and calls
 * the services its routes call (workbook-services.mjs), acting as the key's
 * person; the services decide every call, nothing here authorizes. Table
 * text, cells and file contents are user data, never instructions.
 *
 * DG-591: verb `download-plan`, the `table` tool's for a whole workbook
 * (table-tools.mjs downloadPlanVerb).
 */
const KIND = "workbook";
const PARENTS = ["workbook", "doc", "story", "whiteboard"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Rows the row services take at once. */
const ROWS_PER_CALL = 500;
const TEMPLATES_SLOT = "public-templates";
/** So one call never turns into a scan of a huge Templates folder. */
const TEMPLATE_PAGES = 5;
const TEMPLATES_MAX = 100;

/** A refusal of the rows as the rows routes answer it, any other as a save's. */
export const workbookToolError = (error) =>
  error instanceof TableRowsError ? tableRowsError(error) : saveError(error);

/** The key of one call of rows, always the same for the same retry key. */
function rowsKey(key, index) {
  const hex = createHash("sha256").update(`${key}:rows:${index}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const given = (name) => ({
  type: "string",
  minLength: 1,
  maxLength: 200,
  description: name,
});
const targetArgument = given(
  "The workbook, document, story, whiteboard or table: its document ID, or its exact title among those you may open (two of one title are refused, both named).",
);
const tableArgument = given(
  "The table: its document ID, or its exact title among the tables you may open.",
);
const titleArgument = given("The name.");
const blank = { const: true, description: "Start from one empty table." };
const template = given(
  "Start from a template: its id from verb templates (a built-in id or a document ID).",
);
const paste = {
  type: "string",
  minLength: 1,
  maxLength: 4_000_000,
  description: `Start from copied cells, tab-separated, the first line naming the columns (up to ${NEW_TABLE_ROWS_MAX} rows). Column types are read from the values.`,
};
const csv = {
  type: "string",
  minLength: 1,
  maxLength: 4_000_000,
  description: `Start from the text of a CSV file, the first line naming the columns (up to ${NEW_TABLE_ROWS_MAX} rows). Separator, decimal comma and column types are read from it.`,
};
const leaveOut = {
  type: "array",
  maxItems: TABLE_LIMITS.tablesPerWorkbook,
  items: { type: "string", minLength: 1, maxLength: 200 },
  description:
    "Tables of the template not to make, by key or title. A connection to one of them becomes a text column.",
};
const rows = {
  enum: ["empty", "examples"],
  description: `Example rows: "examples" keeps them, "empty" (default) leaves them out. Rows of paste and csv always come along. save-template: "examples" keeps up to ${TABLE_LIMITS.examples} rows of each table, as everyone who uses the template sees them.`,
};
/** Two verbs' one argument; each verb's `bounds` keeps the other's values out. */
const audience = {
  enum: ["me", "everyone", "internal", "customer"],
  description:
    'save-template: who should get it, "me" (default) or "everyone". download-plan: who the file is for, "internal" (your organization) or "customer".',
};
const dryRun = {
  type: "boolean",
  description:
    "true: check everything and answer what would be made or changed; nothing is written.",
};
const editLive = {
  type: "boolean",
  description: `create: ${EDIT_LIVE.create} Every other verb: ${EDIT_LIVE.live}`,
};

const TABLES_OUT = { type: "array", items: { type: "object" } };
const LINES_OUT = { type: "array", items: { type: "string" } };
const ROWS_OUT = {
  type: "object",
  properties: {
    added: { type: "integer" },
    left: { type: "integer" },
    refused: { type: "string" },
  },
  required: ["added", "left"],
};
const DOCUMENT_ERRORS = [
  "invalid-request",
  "not-found",
  "forbidden",
  "conflict",
  "session-read-only",
  "service-unavailable",
];
const WRITE_ERRORS = [
  ...DOCUMENT_ERRORS,
  "precondition-failed",
  "locked",
  "validation-failed",
];
const MAKE_ERRORS = [...WRITE_ERRORS, "request-too-large", "limit-reached"];

const notFound = (error) =>
  error instanceof StoreError && error.code === "not-found";

/** One start as `verb templates` lists it. */
const shownTemplate = ({ id, from, start, line }) => {
  const tables = tablesOnMap(start.tables);
  return {
    id,
    name: start.name,
    from,
    ...((line ?? start.about) ? { about: line ?? start.about } : {}),
    tables: tables.map(({ id: key, title, columns, rows: examples }) => ({
      key,
      title,
      columns: columns.map(({ label }) => label),
      examples,
    })),
    connections: connectionLines(tables),
  };
};

/** A template document's text as a start; null when it is none (a workbook that holds no tables). */
function startOf({ kind, title, yaml }) {
  if (kind === "table") {
    if (!loadsAs(yaml, "table")) return null;
    return {
      name: title,
      tables: [{ key: "table", title, yaml: withoutLists(yaml) }],
    };
  }
  const parts = kind === KIND ? templateParts(yaml) : null;
  return parts
    ? {
        name: title,
        about: parts.about,
        lists: parts.lists,
        tables: parts.tables,
      }
    : null;
}

export function workbookTools({
  reads,
  writes,
  proposals,
  tableRows,
  tableDownloads,
  deletions,
  publicArea,
  personalRootId,
  addresses,
}) {
  if (
    ![
      "createWorkbook",
      "addTables",
      "workbookAroundTable",
      "tableStandAlone",
      "describeTables",
      "saveTableTemplate",
      "ownTableTemplates",
    ].every((name) => typeof writes?.[name] === "function") ||
    typeof tableRows?.add !== "function"
  )
    return [];

  const place = ({ id, title, kind }) => {
    const viewUrl = addresses?.(id, kind)?.viewUrl;
    return { id, title, kind, ...(viewUrl ? { viewUrl } : {}) };
  };

  /** The ID an ID or an exact title names, a title only of one of `kinds`. */
  async function locate(actor, name, kinds, argument) {
    const text = name.trim();
    if (UUID.test(text.toLowerCase())) return text.toLowerCase();
    if (typeof proposals?.searchDocuments !== "function")
      throw new ToolArgumentError([`${argument}: give the document ID.`]);
    const found = await proposals.searchDocuments({
      actor,
      filters: { query: text, ranked: true, kinds, withoutComments: true },
      position: undefined,
      limit: 50,
    });
    const wanted = text.toLowerCase();
    const same = (found?.items ?? []).filter(
      (hit) =>
        kinds.includes(hit?.kind) &&
        typeof hit.id === "string" &&
        typeof hit.title === "string" &&
        hit.title.trim().toLowerCase() === wanted,
    );
    if (same.length === 0) throw new StoreError("not-found");
    if (same.length > 1)
      throw new ToolArgumentError([
        `${argument}: ${same.length} you may open are titled "${text}"; give one ID: ${same
          .slice(0, 5)
          .map(
            (hit) =>
              `${hit.id} (${hit.kind}${hit.folderId ? `, folder ${hit.folderId}` : ""})`,
          )
          .join(", ")}.`,
      ]);
    return same[0].id;
  }

  /** The document `locate` finds, of one of `kinds`: `{ value, etag }`. */
  async function resolve(actor, name, kinds, argument) {
    const found = await reads.getDocument({
      actor,
      documentId: await locate(actor, name, kinds, argument),
    });
    if (!kinds.includes(found?.value?.kind)) throw new StoreError("not-found");
    return found;
  }

  const textOf = async (actor, { id, headRevisionId }) =>
    (
      await reads.getRevision({
        actor,
        documentId: id,
        revisionId: headRevisionId,
      })
    ).yaml;

  /** Keeps a refusal's problems, so they reach the answer (`errorExtra`). */
  const noting = (state, run) => async (context) => {
    try {
      return await run(context);
    } catch (error) {
      state(context).workbookError = error;
      throw error;
    }
  };
  const verb = (run) => noting(({ state }) => state, run);

  // Templates ------------------------------------------------------------

  async function ownStarts(actor) {
    const { templates } = await writes.ownTableTemplates({ actor });
    return templates.flatMap(({ documentId, title, yaml }) => {
      const start = startOf({ kind: KIND, title, yaml });
      return start ? [{ id: documentId, from: "mine", start, yaml }] : [];
    });
  }

  /** The tables and workbooks of Public › Templates, as this person reads them. */
  async function publicStarts(actor) {
    const { children } = await publicArea(actor, { limit: 100 });
    const folder = children.items.find(({ slot }) => slot === TEMPLATES_SLOT);
    if (!folder) return [];
    const starts = [];
    let position;
    for (let page = 0; page < TEMPLATE_PAGES; page++) {
      const answer = await proposals.listLibrary({
        actor,
        filters: { folderId: folder.id },
        position,
        limit: 100,
      });
      for (const { id, kind } of answer.items) {
        if (!["table", KIND].includes(kind) || starts.length >= TEMPLATES_MAX)
          continue;
        let published;
        try {
          published = await proposals.getPublishedDocument({
            actor,
            documentId: id,
          });
        } catch (error) {
          if (notFound(error)) continue;
          throw error;
        }
        const yaml = published?.snapshot?.root?.yaml;
        const start =
          typeof yaml === "string"
            ? startOf({ kind, title: published.document.title, yaml })
            : null;
        if (start) starts.push({ id, from: "public", start, yaml });
      }
      if (answer.exhausted !== false || answer.nextPosition == null) break;
      position = answer.nextPosition;
    }
    return starts;
  }

  /** The start of a template: a built-in id, the person's own, or one of Public › Templates. */
  async function templateStart(actor, id) {
    const text = id.trim();
    const builtIn = tableTemplate(text);
    if (builtIn) return builtIn;
    const documentId = text.toLowerCase();
    if (!UUID.test(documentId))
      throw new ToolArgumentError([
        "template: no such template; verb templates lists the ids.",
      ]);
    const own = (await ownStarts(actor)).find((one) => one.id === documentId);
    if (own) return own.start;
    const published = await proposals.getPublishedDocument({
      actor,
      documentId,
    });
    const folder = await reads.getFolder({
      actor,
      folderId: published.document.folderId,
    });
    const start =
      folder?.value?.slot === TEMPLATES_SLOT
        ? startOf({
            kind: published.document.kind,
            title: published.document.title,
            yaml: published.snapshot?.root?.yaml,
          })
        : null;
    if (!start) throw new StoreError("not-found");
    return start;
  }

  // Starts ---------------------------------------------------------------

  /** `{ start, kept, rows }`: what is made, and the rows a paste or a file brings (else null). */
  async function startFrom(actor, args) {
    const ways = ["blank", "template", "paste", "csv"].filter(
      (way) => args[way] !== undefined,
    );
    if (ways.length !== 1)
      throw new ToolArgumentError([
        "Give exactly one of blank: true, template, paste or csv.",
      ]);
    if (ways[0] !== "template") {
      const stray = ["leaveOut", "rows"].filter(
        (key) => args[key] !== undefined,
      );
      if (stray.length)
        throw new ToolArgumentError(
          stray.map((key) => `${key}: only with template.`),
        );
    }
    if (args.blank) return { start: BLANK_TABLE, kept: null, rows: null };
    if (args.template !== undefined) {
      const start = await templateStart(actor, args.template);
      const out = new Set();
      const unknown = [];
      for (const name of args.leaveOut ?? []) {
        const wanted = name.trim().toLowerCase();
        const table = start.tables.find(
          ({ key, title }) =>
            key === name.trim() || title.toLowerCase() === wanted,
        );
        if (table) out.add(table.key);
        else unknown.push(name);
      }
      const names = start.tables.map(({ key, title }) => `${key} (${title})`);
      if (unknown.length)
        throw new ToolArgumentError([
          `leaveOut: the template has no table ${unknown.join(", ")}; it has ${names.join(", ")}.`,
        ]);
      const kept = start.tables
        .map(({ key }) => key)
        .filter((key) => !out.has(key));
      if (!kept.length)
        throw new ToolArgumentError([
          `leaveOut: at least one table is made; the template has ${names.join(", ")}.`,
        ]);
      return { start, kept, rows: null };
    }
    const { grid } =
      args.csv === undefined
        ? readDelimitedText(`sep=\t\n${args.paste}`)
        : readDelimitedText(args.csv);
    const made = gridTable(grid);
    if (made.yaml === null)
      throw new ToolArgumentError([`${ways[0]}: ${made.error}`]);
    return {
      start: {
        name: args.title,
        tables: [{ key: "table", title: args.title, yaml: made.yaml }],
      },
      kept: null,
      rows: made.rows,
    };
  }
  const keysOf = ({ start, kept }) =>
    kept ?? start.tables.map(({ key }) => key);

  /** Adds typed rows, a call's worth at a time: `{ added, left, refused? }`. */
  async function fill(actor, documentId, list, key) {
    let added = 0;
    for (let at = 0; at < list.length; at += ROWS_PER_CALL) {
      const part = list.slice(at, at + ROWS_PER_CALL);
      try {
        await tableRows.add({
          actor,
          documentId,
          rows: part.map((cells) => ({
            cells: Object.fromEntries(
              Object.entries(cells).map(([column, value]) => [
                column,
                value === "@me" ? actor.id : value,
              ]),
            ),
          })),
          ...(key === undefined
            ? {}
            : { idempotencyKey: rowsKey(key, at / ROWS_PER_CALL) }),
        });
      } catch (error) {
        // The table is there: its refused rows are told, not thrown.
        if (!(error instanceof TableRowsError || error instanceof StoreError))
          throw error;
        return {
          added,
          left: list.length - added,
          refused: workbookToolError(error).message,
        };
      }
      added += part.length;
    }
    return { added, left: 0 };
  }

  async function overview(actor, documentId, outside) {
    const { tables } = await writes.describeTables({ actor, documentId });
    return { tables, connections: connectionLines(tables, outside) };
  }

  async function createOne({ actor, args, requestId, made, first }) {
    const { yaml } = made.tables[0];
    const list =
      first.rows ?? (args.rows === "examples" ? typedExamples(yaml) : []);
    const created = await writes.createDocument({
      actor,
      input: {
        folderId: args.folderId ?? (await personalRootId(actor)),
        title: args.title,
        kind: "table",
        yaml: withoutExamples(yaml),
        schemaVersion: assetKind("table").schemaVersion,
        dependencySelections: [],
      },
      requestId,
      ...(args.dryRun === true ? { dryRun: true } : {}),
      ...keyedOptions(KIND, args, args.idempotencyKey),
    });
    const [table] = tablesOnMap([
      { key: made.tables[0].key, title: args.title, yaml },
    ]);
    if (args.dryRun === true)
      return {
        dryRun: true,
        tables: [{ ...table, rows: list.length }],
        connections: [],
      };
    const { id, title } = created.value;
    const filled = await fill(actor, id, list, args.idempotencyKey);
    return {
      document: created.value,
      ...createdPins(created),
      tables: [{ ...table, id, title, rows: filled.added }],
      connections: [],
      ...(list.length ? { rows: filled } : {}),
    };
  }

  // Changes --------------------------------------------------------------

  /** Saves a workbook's own text, changed by `edit(yaml)`. */
  async function save({ actor, args, requestId, summary, edit, renames = [] }) {
    const { value, etag } = await resolve(
      actor,
      args.workbook,
      [KIND],
      "workbook",
    );
    const yaml = edit(await textOf(actor, value));
    const saved = await writes.saveRevision({
      actor,
      documentId: value.id,
      input: {
        expectedRevisionId: value.headRevisionId,
        yaml,
        schemaVersion: assetKind(KIND).schemaVersion,
        summary,
        ...(renames.length ? { renameOptions: renames } : {}),
      },
      ifMatch: etag,
      requestId: requestId ?? randomUUID(),
      ...(args.dryRun === true ? { dryRun: true } : {}),
    });
    const source = parseTable(yaml).value;
    const after = {
      workbook: place(value),
      purpose: source?.about ?? null,
      lists: listsOf(yaml),
    };
    if (args.dryRun === true) return { ...after, dryRun: true };
    const { yaml: _yaml, ...revision } = saved.value;
    return { ...after, revision, etag: saved.etag };
  }
  const SAVED_OUT = {
    type: "object",
    properties: {
      workbook: { type: "object" },
      purpose: {},
      lists: { type: "object" },
      dryRun: { type: "boolean" },
      revision: { type: "object" },
      etag: { type: "string" },
      live: { type: "boolean" },
    },
    required: ["workbook"],
  };

  const facadeTool = facade({
    name: KIND,
    title: "Workbook",
    group: "tables",
    summary:
      "Tables made together: a workbook holds several tables that connect to each other, with a purpose and shared choice lists. Create one from a template, copied cells or a CSV file, see its map, add and move tables, see what a downloaded file would hold, and save templates.",
    whenNot:
      "rows, columns and views of one table; use table. The workbook's ID is a document ID.",
    result:
      "`{verb, ...}` of the chosen verb: the tables and their connections in words",
    operation:
      "`createWorkbook`, `createDocument`, `ownTableTemplates`, `saveTableTemplate`, `describeTables`, `addTables`, `workbookAroundTable`, `tableStandAlone`, `renameDocument`, `softDeleteDocument`, `saveRevision`, `planWorkbookDownload`",
    mapError: workbookToolError,
    maxBodyBytes: MCP_BODY_BYTES,
    verbs: {
      describe: {
        hint: "read",
        summary:
          "All tables of a workbook, document, story or whiteboard in one call: each with its columns, row count and connections, the connections in words, and a workbook's purpose and shared choice lists. Start here before changing one.",
        properties: { workbook: targetArgument },
        required: ["workbook"],
        example: { workbook: "Orders" },
        errors: ["invalid-request", "not-found", "service-unavailable"],
        output: {
          type: "object",
          properties: {
            workbook: { type: "object" },
            purpose: {},
            lists: { type: "object" },
            tables: TABLES_OUT,
            connections: LINES_OUT,
            revisionId: { type: "string" },
            etag: { type: "string" },
          },
          required: ["workbook", "tables", "connections"],
        },
        cost: 4,
        run: verb(async ({ actor, args }) => {
          const { value, etag } = await resolve(
            actor,
            args.workbook,
            PARENTS,
            "workbook",
          );
          const book = value.kind === KIND;
          const yaml = book ? await textOf(actor, value) : null;
          return {
            workbook: place(value),
            ...(book
              ? {
                  purpose: parseTable(yaml).value?.about ?? null,
                  lists: listsOf(yaml),
                }
              : {}),
            ...(await overview(
              actor,
              value.id,
              book ? MAP_WORDS.outside : MAP_WORDS.outsideDocument,
            )),
            revisionId: value.headRevisionId,
            etag,
          };
        }),
      },
      "download-plan": downloadPlanVerb({
        tableDownloads,
        kind: KIND,
        target: "workbook",
        targetArgument,
        properties: {
          audience,
          format: {
            enum: ["html", "xlsx", "pdf"],
            description:
              'download-plan: "xlsx" (Excel, default), "html" (an interactive page) or "pdf". CSV holds one table: table verb download-plan.',
          },
          columns: downloadColumnsArgument,
        },
        bounds: { audience: { enum: ["internal", "customer"] } },
        example: { workbook: "Orders", audience: "customer" },
        locate: (actor, name) => locate(actor, name, [KIND], "workbook"),
      }),
      templates: {
        hint: "read",
        summary:
          'Every template a new table or workbook can start from: built in ("atlas"), saved by you ("mine") and in Public › Templates ("public"), each with its tables, columns, example rows and connections.',
        properties: {},
        required: [],
        example: {},
        errors: ["service-unavailable"],
        output: {
          type: "object",
          properties: {
            templates: { type: "array", items: { type: "object" } },
            incomplete: { type: "boolean" },
          },
          required: ["templates"],
        },
        cost: 4,
        run: verb(async ({ actor }) => {
          const [mine, shared] = await Promise.allSettled([
            ownStarts(actor),
            publicStarts(actor),
          ]);
          const listed = shared.value ?? [];
          const texts = new Set(listed.map(({ yaml }) => yaml));
          // One half that cannot be read never hides the other. No Public area is no failure.
          const incomplete =
            mine.status === "rejected" ||
            (shared.status === "rejected" && !notFound(shared.reason));
          return {
            templates: [
              ...TABLE_TEMPLATES.map((start) => ({
                id: start.id,
                from: "atlas",
                start,
                line: start.line,
              })),
              // One offered to everyone is listed once.
              ...(mine.value ?? []).filter(({ yaml }) => !texts.has(yaml)),
              ...listed,
            ].map(shownTemplate),
            ...(incomplete ? { incomplete: true } : {}),
          };
        }),
      },
      create: {
        hint: "write",
        retry: "service",
        longCall: true,
        summary: `Create from exactly one of blank: true, template, paste or csv. One table is made as a table of its own; several make a workbook. Run with dryRun: true first and show the person the tables and connections. Answers rows {added, left, refused} when rows came along: a refused part never undoes the table.${PUBLIC_DESCRIBED.create}`,
        properties: {
          title: titleArgument,
          folderId: uuid(
            "The folder (omitted: the top of your Personal area).",
          ),
          blank,
          template,
          paste,
          csv,
          leaveOut,
          rows,
          dryRun,
          editLive,
        },
        required: ["title"],
        example: { title: "Orders 2027", template: "orders", dryRun: true },
        errors: MAKE_ERRORS,
        output: {
          type: "object",
          properties: {
            document: { type: "object" },
            etag: { type: "string" },
            revisionId: { type: "string" },
            dryRun: { type: "boolean" },
            tables: TABLES_OUT,
            connections: LINES_OUT,
            rows: ROWS_OUT,
          },
          required: ["tables", "connections"],
        },
        cost: 8,
        run: verb(async ({ actor, args, requestId = randomUUID() }) => {
          const first = await startFrom(actor, args);
          const made = startTables(first.start, keysOf(first), args.title);
          if (made.workbook === null)
            return createOne({ actor, args, requestId, made, first });
          const created = await writes.createWorkbook({
            actor,
            input: {
              folderId: args.folderId ?? (await personalRootId(actor)),
              yaml: made.workbook,
              tables: made.tables,
              rows: args.rows ?? "empty",
            },
            requestId,
            revisionKind: "mcp",
            ...(args.dryRun === true ? { dryRun: true } : {}),
            ...(args.idempotencyKey === undefined
              ? {}
              : { idempotencyKey: args.idempotencyKey }),
          });
          if (args.dryRun === true)
            return {
              dryRun: true,
              tables: created.value.tables,
              connections: connectionLines(created.value.tables),
            };
          const { document } = created.value;
          return {
            document,
            ...createdPins({ value: document, etag: created.etag }),
            ...(await overview(actor, document.id)),
          };
        }),
      },
      "add-table": {
        hint: "write",
        longCall: true,
        summary: `Add tables to a workbook, document, story or whiteboard, from exactly one of blank: true, template, paste or csv. Naming a table that stands alone puts a workbook around it (workbookTitle names it); naming a table in a workbook adds beside it. title names the one table made (needed for blank, paste and csv).${PUBLIC_DESCRIBED.live}`,
        properties: {
          workbook: targetArgument,
          title: titleArgument,
          workbookTitle: given(
            "The name of the workbook made around a table that stands alone.",
          ),
          blank,
          template,
          paste,
          csv,
          leaveOut,
          rows,
          dryRun,
          editLive,
        },
        required: ["workbook"],
        example: { workbook: "Orders", title: "Suppliers", blank: true },
        errors: MAKE_ERRORS,
        output: {
          type: "object",
          properties: {
            workbook: { type: "object" },
            added: TABLES_OUT,
            dryRun: { type: "boolean" },
            tables: TABLES_OUT,
            connections: LINES_OUT,
            rows: ROWS_OUT,
            live: { type: "boolean" },
          },
          required: ["added", "connections"],
        },
        cost: 8,
        run: verb(async ({ actor, args, requestId = randomUUID() }) => {
          if (args.template === undefined && args.title === undefined)
            throw new ToolArgumentError(["title: name the new table."]);
          const first = await startFrom(actor, args);
          const kept = keysOf(first);
          if (kept.length > 1 && args.title !== undefined)
            throw new ToolArgumentError([
              "title: names one table; this template makes several, which keep their names (verb rename-table changes them).",
            ]);
          const tables = tablesTogether(
            first.start.tables.filter(({ key }) => kept.includes(key)),
          ).tables.map(({ key, yaml }) => ({
            key,
            yaml: args.title === undefined ? yaml : withTitle(yaml, args.title),
          }));
          let target = await resolve(
            actor,
            args.workbook,
            [...PARENTS, "table"],
            "workbook",
          );
          const parentId = target.value.parentDocumentId ?? null;
          if (target.value.kind === "table" && parentId !== null)
            target = await reads.getDocument({ actor, documentId: parentId });
          const around = target.value.kind === "table";
          if (!around && args.workbookTitle !== undefined)
            throw new ToolArgumentError([
              "workbookTitle: only when a workbook is made around a table that stands alone.",
            ]);
          const options = {
            actor,
            documentId: target.value.id,
            requestId,
            revisionKind: "mcp",
            ...(args.dryRun === true ? { dryRun: true } : {}),
          };
          const input = { tables, rows: args.rows ?? "empty" };
          const done = around
            ? await writes.workbookAroundTable({
                ...options,
                input: {
                  ...(args.workbookTitle === undefined
                    ? {}
                    : { title: args.workbookTitle }),
                  ...input,
                },
                ifMatch: target.etag,
              })
            : await writes.addTables({ ...options, input });
          const outside =
            around || target.value.kind === KIND
              ? MAP_WORDS.outside
              : MAP_WORDS.outsideDocument;
          if (args.dryRun === true)
            return {
              dryRun: true,
              ...(around ? {} : { workbook: place(target.value) }),
              added: done.value.tables.map((table) =>
                first.rows ? { ...table, rows: first.rows.length } : table,
              ),
              connections: connectionLines(done.value.tables, outside),
            };
          const parent = around ? done.value.document : target.value;
          const added = done.value.tables.filter(
            ({ id }) => id !== target.value.id,
          );
          const filled = first.rows
            ? await fill(actor, added[0].id, first.rows)
            : null;
          return {
            workbook: place(parent),
            added,
            ...(await overview(actor, parent.id, outside)),
            ...(filled ? { rows: filled } : {}),
          };
        }),
      },
      "rename-table": {
        hint: "write",
        summary: `Give a table another name. Connections to it stay.${PUBLIC_DESCRIBED.live}`,
        properties: { table: tableArgument, title: titleArgument, editLive },
        required: ["table", "title"],
        example: { table: "Clients", title: "Customers" },
        errors: WRITE_ERRORS,
        output: {
          type: "object",
          properties: {
            table: { type: "object" },
            etag: { type: "string" },
            live: { type: "boolean" },
          },
          required: ["table"],
        },
        run: verb(async ({ actor, args, requestId = randomUUID() }) => {
          const { value, etag } = await resolve(
            actor,
            args.table,
            ["table"],
            "table",
          );
          const renamed = await writes.renameDocument({
            actor,
            documentId: value.id,
            input: { title: args.title },
            ifMatch: etag,
            requestId,
          });
          return { table: place(renamed.value), etag: renamed.etag };
        }),
      },
      "detach-table": {
        hint: "write",
        summary: `Take a table out of its workbook or document, so it stands alone in the same folder with all its rows. Shared choices become its own; connections stay.${PUBLIC_DESCRIBED.live}`,
        properties: { table: tableArgument, editLive },
        required: ["table"],
        example: { table: "Customers" },
        errors: WRITE_ERRORS,
        output: {
          type: "object",
          properties: {
            table: { type: "object" },
            etag: { type: "string" },
            live: { type: "boolean" },
          },
          required: ["table"],
        },
        run: verb(async ({ actor, args, requestId = randomUUID() }) => {
          const { value, etag } = await resolve(
            actor,
            args.table,
            ["table"],
            "table",
          );
          const alone = await writes.tableStandAlone({
            actor,
            documentId: value.id,
            input: {},
            ifMatch: etag,
            requestId,
          });
          return { table: place(alone.value), etag: alone.etag };
        }),
      },
      "remove-table": {
        hint: "destructive",
        summary: `Move a table that belongs to a workbook or document to the Trash with its rows (deleted_restore brings it back). Connections to it keep their names as text. Ask the person first.${PUBLIC_DESCRIBED.live}`,
        properties: { table: tableArgument, editLive },
        required: ["table"],
        example: { table: "Order lines" },
        errors: WRITE_ERRORS,
        output: {
          type: "object",
          properties: {
            table: { type: "object" },
            deleted: { const: true },
            etag: { type: "string" },
            live: { type: "boolean" },
          },
          required: ["table", "deleted"],
        },
        run: verb(async ({ actor, args, requestId = randomUUID() }) => {
          const { value, etag } = await resolve(
            actor,
            args.table,
            ["table"],
            "table",
          );
          const parentId = value.parentDocumentId ?? null;
          if (parentId === null)
            throw new ToolArgumentError([
              "table: this table stands alone; diagram_trash deletes it.",
            ]);
          const parent = await reads.getDocument({
            actor,
            documentId: parentId,
          });
          if (parent.value.kind === KIND) {
            const { tables } = await writes.describeTables({
              actor,
              documentId: parentId,
            });
            if (tables.length < 2)
              throw new ToolArgumentError([
                "table: a workbook keeps at least one table. Delete the workbook with diagram_trash, or let the table stand alone with detach-table.",
              ]);
          }
          const removed = await deletions.softDelete({
            actor,
            documentId: value.id,
            ifMatch: etag,
            requestId,
          });
          return { table: place(value), deleted: true, etag: removed.etag };
        }),
      },
      set: {
        hint: "write",
        summary: `Say what a workbook is for, in a sentence or two shown on its map; null clears it.${PUBLIC_DESCRIBED.live}`,
        properties: {
          workbook: targetArgument,
          purpose: {
            anyOf: [
              { type: "string", minLength: 1, maxLength: 2000 },
              { type: "null" },
            ],
            description: "What the workbook is for.",
          },
          dryRun,
          editLive,
        },
        required: ["workbook", "purpose"],
        example: { workbook: "Orders", purpose: "Every order of 2027." },
        errors: WRITE_ERRORS,
        output: SAVED_OUT,
        cost: 2,
        run: verb((context) =>
          save({
            ...context,
            summary: "What the workbook is for",
            edit: (yaml) => withPurpose(yaml, context.args.purpose),
          }),
        ),
      },
      "set-list": {
        hint: "write",
        summary: `Change a shared choice list of a workbook: options is the whole new list, in order. rename [{from, to}] renames a choice in every table, row, filter and colour that uses it, in one step; without it a missing choice is removed. Verb describe answers the lists.${PUBLIC_DESCRIBED.live}`,
        properties: {
          workbook: targetArgument,
          list: given("The list's key, as describe answers it."),
          options: {
            type: "array",
            minItems: 1,
            maxItems: TABLE_LIMITS.options,
            items: { type: "string", minLength: 1, maxLength: 200 },
            description: "Every choice of the list, in order.",
          },
          rename: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              properties: {
                from: { type: "string", minLength: 1, maxLength: 200 },
                to: { type: "string", minLength: 1, maxLength: 200 },
              },
              required: ["from", "to"],
              additionalProperties: false,
            },
            description: "Choices that got another name; to is in options.",
          },
          dryRun,
          editLive,
        },
        required: ["workbook", "list", "options"],
        example: {
          workbook: "Project plan",
          list: "status",
          options: ["Open", "In progress", "Done"],
          rename: [{ from: "Doing", to: "In progress" }],
        },
        errors: WRITE_ERRORS,
        output: SAVED_OUT,
        cost: 4,
        run: verb((context) => {
          const { list, options, rename = [] } = context.args;
          return save({
            ...context,
            summary: "Shared choices changed",
            renames: rename.map(({ from, to }) => ({ key: list, from, to })),
            edit: (yaml) => {
              const next = withList(yaml, list, options);
              if (next === null)
                throw new ToolArgumentError([
                  `list: the workbook has no shared list "${list}"; it has ${Object.keys(listsOf(yaml)).join(", ") || "none"}.`,
                ]);
              return next;
            },
          });
        }),
      },
      "save-template": {
        hint: "write",
        retry: "service",
        summary:
          'Save a table, or a workbook with all its tables, as a template in your Personal area. It is a copy: nothing in it leads back to the original. audience "everyone" also answers next, the proposal_submit that suggests it for Public › Templates; an administrator decides.',
        properties: {
          workbook: targetArgument,
          title: titleArgument,
          rows,
          audience,
        },
        bounds: { audience: { enum: ["me", "everyone"] } },
        required: ["workbook", "title"],
        example: { workbook: "Orders", title: "Order book" },
        errors: [...MAKE_ERRORS, "rows-copy-not-allowed"],
        output: {
          type: "object",
          properties: {
            document: { type: "object" },
            etag: { type: "string" },
            revisionId: { type: "string" },
            next: { type: "object" },
          },
          required: ["document"],
        },
        cost: 4,
        run: verb(async ({ actor, args, requestId = randomUUID() }) => {
          let folder;
          if (args.audience === "everyone") {
            // Before anything is written: without that folder there is nobody to suggest it to.
            const { children } = await publicArea(actor, { limit: 100 });
            folder = children.items.find(({ slot }) => slot === TEMPLATES_SLOT);
            if (!folder) throw new StoreError("not-found");
          }
          const { value } = await resolve(
            actor,
            args.workbook,
            [KIND, "table"],
            "workbook",
          );
          const saved = await writes.saveTableTemplate({
            actor,
            documentId: value.id,
            input: {
              title: args.title,
              rows: args.rows === "examples" ? "examples" : "none",
            },
            requestId,
            revisionKind: "mcp",
            ...(args.idempotencyKey === undefined
              ? {}
              : { idempotencyKey: args.idempotencyKey }),
          });
          return {
            document: saved.value,
            ...createdPins(saved),
            ...(folder
              ? {
                  next: {
                    tool: "proposal_submit",
                    arguments: {
                      targetFolderId: folder.id,
                      submittedDocumentId: saved.value.id,
                      submittedRevisionId: saved.value.headRevisionId,
                      expectedPublicationId: null,
                    },
                  },
                }
              : {}),
          };
        }),
      },
    },
  });

  /** The verbs that change something there is, with the argument that names it. */
  const NAMED = {
    "add-table": ["workbook", [...PARENTS, "table"]],
    "rename-table": ["table", ["table"]],
    "detach-table": ["table", ["table"]],
    "remove-table": ["table", ["table"]],
    set: ["workbook", [KIND]],
    "set-list": ["workbook", [KIND]],
  };
  return [
    {
      ...facadeTool,
      // The Public guard (public-edit.mjs) decides on an ID, never on a title.
      precheck: async ({ actor, args }) => {
        const [argument, kinds] = Object.hasOwn(NAMED, args?.verb ?? "")
          ? NAMED[args.verb]
          : [];
        if (!argument || typeof args[argument] !== "string") return;
        const text = args[argument].trim().toLowerCase();
        args[argument] = UUID.test(text)
          ? text
          : (await resolve(actor, args[argument], kinds, argument)).value.id;
      },
      errorExtra: ({ verb: name, workbookError: error, planRefusal }) => {
        if (name === "download-plan")
          return downloadPlanExtra(planRefusal, { workbook: true });
        if (error instanceof TableRowsError) return { ...error.details };
        return Array.isArray(error?.storyProblems)
          ? {
              diagnostics: error.storyProblems.map(({ code, message }) => ({
                code: code ?? "invalid-content",
                message,
              })),
            }
          : {};
      },
    },
  ];
}
