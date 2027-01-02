import { compileInput } from "./schemas.mjs";
import { TOOL_GROUPS } from "./groups.mjs";

/**
 * The facade convention of the hosted MCP tools (DG-334; owner decision
 * 2026-11-08): every new capability is one tool whose `verb` argument picks
 * the operation, instead of one tool per operation. docs/managed-mcp.md,
 * "Facade convention", is the written rule; `facadeProblems` checks it, and
 * createMcpProtocol refuses to start with a facade that breaks it.
 *
 * A facade:
 *
 * - is named with one lower-case word (`find`, `guide`, `story`);
 * - takes a required `verb` (an enum of its verbs) plus the arguments of the
 *   chosen verb; each verb's required arguments are required for it, and
 *   another verb's arguments are refused;
 * - has one description generated from its parts: the summary, then per verb
 *   its hint (read-only, write or destructive), its summary, one example of
 *   its arguments and the error codes it can answer;
 * - declares an `outputSchema`; the result's `structuredContent` (and the
 *   same JSON as text) is `{verb, ...}` of the chosen verb's output schema;
 * - carries tool annotations that hold for every verb: `readOnlyHint` only
 *   when every verb reads, `destructiveHint` when any verb is destructive,
 *   `idempotentHint` when every verb reads or is an idempotent write.
 *   The per-verb hint is in the description and in docs/managed-mcp.md.
 *
 * DG-343: a write verb that only records state or creates what is missing
 * takes no generic retry key (retry-keys.mjs): `idempotent: true` when a
 * repeat with the same arguments changes nothing more ("write, idempotent"),
 * `retry: false` when a repeat is harmless but still counts ("write, no
 * retry key"). DG-504: `retry: "service"` takes the key and passes it to the
 * verb's service (retry-keys.mjs).
 */

/** Error codes a tool can answer (docs/managed-mcp.md, Errors). */
export const TOOL_ERROR_CODES = Object.freeze([
  "invalid-request",
  "request-too-large",
  // DG-592: spreadsheet, a file that is neither Excel nor CSV.
  "unsupported-media-type",
  "not-found",
  "forbidden",
  "precondition-failed",
  "conflict",
  // DG-335: another person's draft lock (lock and every save) and a
  // suggestion whose text the draft no longer holds (thread accept).
  "locked",
  "suggestion-stale",
  // DG-229: a comment on a story part inside a linked section.
  "comment-on-source",
  // DG-335 media and people: the Media refusals (routes/domain.mjs
  // writeError) and a directory search that needs the person's sign-in.
  "media-in-use",
  "media-name-taken",
  "media-full",
  "media-move-invalid",
  "directory-sign-in-required",
  "validation-failed",
  "invalid-cursor",
  // DG-343: the codes the write mapper answers that the list missed: a
  // save without its etag, a suggestion that clashes, the Design defaults
  // and the document blocks (routes/domain.mjs writeError, routes/blocks.mjs).
  // `capacity-exceeded` was not here before DG-584: the endpoint's limiter
  // answers it as HTTP 429 before any tool runs (a tool answers read-budget
  // instead); only a table's own limit (table write) answers it in a tool.
  "precondition-required",
  "merge-conflict",
  "design-not-published",
  "design-default-in-use",
  "block-title-taken",
  "blocks-full",
  "block-in-use",
  // DG-332: a tool's read budget, image_create's download limits and a
  // stored or concurrent limit that is no read budget.
  "read-budget",
  "image-download-limited",
  "limit-reached",
  "timed-out",
  "session-read-only",
  "authentication-required",
  "service-unavailable",
  // DG-227: the story facade's verb render answers a render job's refusal as
  // its route does (routes/story-exports.mjs storyExportError).
  "render-unavailable",
  "render-timeout",
  "render-failed",
  "render-scope-too-large",
  "too-many-pages",
  "render-no-pages",
  "render-too-large",
  "unknown-route",
  // DG-333: file_import's convert refusals (routes/file-imports.mjs).
  "convert-unavailable",
  "convert-failed",
  "convert-unsupported",
  "convert-encrypted",
  "convert-too-large",
  "convert-timeout",
  "convert-no-content",
  // DG-494: admin_home_featured, an ID that is not the current publication
  // of a document in Public (routes/home-featured.mjs homeFeaturedError).
  "featured-not-public",
  // DG-584: the table facade (routes/table-rows.mjs tableRowsError) and
  // document_copy of a table's rows from an older publication.
  "cell-changed",
  "unknown-column",
  "rows-not-at-publication",
  // DG-591: document_copy and workbook verb save-template with the rows of a
  // table whose downloads are switched off for this person.
  "rows-copy-not-allowed",
  // DG-591: table and workbook verb download-plan, as the download routes
  // answer them (routes/table-downloads.mjs downloadRefusal).
  "download-not-allowed",
  "view-uses-internal",
  // DG-588: table verb write naming another row of a private table in Public.
  "needs-confirmation",
  // DG-615 (slice S5): table verb erase while the operator has not switched
  // erasure on (ATLAS_TABLE_ERASURE).
  "erasure-off",
  // DG-583: a sort, filter, sum or group by a formula column reading a table
  // the person cannot open, or one with no SQL form on a table too large.
  "hidden-source",
  "too-large-to-sort",
  // DG-615 (milestone 3): table verb erase-my-answers naming a row that is
  // not the person's own answer in a table they may open.
  "not-own-answer",
  // Table verb write, op undelete: a named row live, deleted more than 90
  // days ago, or never in the table (rows names each with its reason).
  "not-deleted",
  // DG-589: table verb changes asked from a change no longer kept
  // (routes/table-live.mjs tableLiveError).
  "changes-expired",
]);

/** The per-verb hints and the words the description uses for them. */
export const VERB_HINTS = Object.freeze({
  read: "read-only",
  write: "write",
  destructive: "destructive",
});

const ANNOTATION_HINTS = {
  read: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  write: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  destructive: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
};

/** The heaviest weight a verb may carry (protocol.mjs MAX_TOOL_COST). */
export const MAX_VERB_COST = 16;

const FACADE_NAME = /^[a-z]{2,32}$/;
const VERB_NAME = /^[a-z][a-z-]{1,31}$/;

/** A verb's hint word, with DG-343's retry note for a keyless write. */
const hintWords = (spec) =>
  spec.idempotent === true
    ? `${VERB_HINTS[spec.hint]}, idempotent`
    : spec.retry === false
      ? `${VERB_HINTS[spec.hint]}, no retry key`
      : VERB_HINTS[spec.hint];

/** Whether a verb's repeat changes nothing more (a read or an idempotent write). */
const idempotentVerb = (spec) =>
  spec.hint === "read" || spec.idempotent === true;

/** One verb's line of the generated description. */
const verbLine = (verb, spec) =>
  `- ${verb} (${hintWords(spec)}): ${spec.summary} Example: ${JSON.stringify({
    verb,
    ...spec.example,
  })}. Errors: ${spec.errors.join(", ")}.`;

/**
 * Builds a facade tool definition (the shape createManagedTools' `tool`
 * returns, plus `outputSchema`, `facade`, `writeFor`, `costFor` and
 * `mapErrorFor`). `verbs`: `{[verb]: {summary, hint, properties, required,
 * example, errors, output, run, cost?, mapError?, longCall?}}`, where `output` is the
 * object schema of the verb's result without `verb`, and `run({actor, args,
 * requestId, state})` gets the arguments without `verb`. DG-333: `whenNot`
 * (one sentence: when another tool fits, by name) joins the summary line;
 * `result`, `operation` and an optional `arguments` text are the reference
 * docs/managed-mcp.md shows (tool-reference.mjs). DG-465: a verb with `longCall: true` gets
 * the protocol's longer call budget (`longCallFor`, protocol.mjs MCP_LONG_CALL_BUDGET_MS).
 * DG-488: `bounds` (`{[argument]: schema}`, the verb's own arguments only) narrows a
 * shared argument for that verb alone in its `allOf` branch (the inbox's `since` takes
 * `limit` up to 20 where `list` takes up to 100), since one argument has one schema.
 */
export function facade({
  name,
  title,
  summary,
  group,
  verbs,
  mapError,
  maxBodyBytes,
  whenNot,
  result,
  operation,
  arguments: argumentsText,
}) {
  const names = Object.keys(verbs);
  const properties = {
    verb: { enum: names, description: `The operation: ${names.join(", ")}.` },
  };
  const owner = new Map();
  for (const [verb, spec] of Object.entries(verbs))
    for (const [key, schema] of Object.entries(spec.properties ?? {})) {
      if (key === "verb" || (owner.has(key) && properties[key] !== schema))
        throw new Error(`Facade ${name}: argument ${key} is defined twice.`);
      properties[key] = schema;
      owner.set(key, [...(owner.get(key) ?? []), verb]);
    }
  for (const [verb, spec] of Object.entries(verbs))
    for (const key of Object.keys(spec.bounds ?? {}))
      if (!Object.hasOwn(spec.properties ?? {}, key))
        throw new Error(
          `Facade ${name}: verb ${verb} bounds ${key}, not its argument.`,
        );
  const inputSchema = {
    type: "object",
    properties,
    required: ["verb"],
    additionalProperties: false,
    allOf: names.map((verb) => {
      const own = verbs[verb].properties ?? {};
      const foreign = [...owner.keys()].filter((key) => !(key in own));
      return {
        if: { properties: { verb: { const: verb } }, required: ["verb"] },
        // Another verb's argument is refused (a `false` property schema);
        // the verb's own required arguments are required.
        // `type` keeps a shared branch, factored into $defs by
        // withDefinitions, valid under strict types (DG-335).
        then: {
          type: "object",
          properties: Object.fromEntries([
            ...(verbs[verb].required ?? []).map((key) => [key, true]),
            ...Object.entries(verbs[verb].bounds ?? {}),
            ...foreign.map((key) => [key, false]),
          ]),
          required: verbs[verb].required ?? [],
        },
      };
    }),
  };
  const outputSchema = {
    type: "object",
    properties: { verb: { enum: names } },
    required: ["verb"],
    oneOf: names.map((verb) => {
      const output = verbs[verb].output;
      return {
        ...output,
        properties: { verb: { const: verb }, ...output.properties },
        required: ["verb", ...(output.required ?? [])],
      };
    }),
  };
  const hints = names.map((verb) => verbs[verb].hint);
  const annotations = {
    title,
    ...ANNOTATION_HINTS.write,
    readOnlyHint: hints.every((hint) => hint === "read"),
    destructiveHint: hints.includes("destructive"),
    idempotentHint: names.every((verb) => idempotentVerb(verbs[verb])),
  };
  const costs = names.map((verb) => verbs[verb].cost ?? 1);
  const verbOf = (args) =>
    args !== null && typeof args === "object" && Object.hasOwn(verbs, args.verb)
      ? args.verb
      : undefined;
  return {
    name,
    title,
    description: [
      // DG-333: when not to use the tool, as every plain tool says it.
      `${summary} Pass verb to choose the operation.${whenNot ? ` Not for: ${whenNot}` : ""}`,
      ...names.map((verb) => verbLine(verb, verbs[verb])),
    ].join("\n"),
    inputSchema,
    outputSchema,
    annotations,
    group,
    // DG-333: the tool's reference (tool-reference.mjs); its examples and
    // errors are the verbs'.
    reference: {
      whenNot,
      result,
      operation,
      ...(argumentsText ? { arguments: argumentsText } : {}),
    },
    write: hints.some((hint) => hint !== "read"),
    writeFor: (args) => verbs[verbOf(args)]?.hint !== "read",
    cost: Math.max(...costs),
    // A known verb weighs its own cost (1 by default); arguments without
    // one weigh the heaviest verb.
    costFor: (args) =>
      verbOf(args) ? (verbs[verbOf(args)].cost ?? 1) : Math.max(...costs),
    // DG-465: only a verb that declares it gets the longer call budget.
    longCallFor: (args) => verbs[verbOf(args)]?.longCall === true,
    mapError,
    mapErrorFor: (state) => verbs[state?.verb]?.mapError ?? mapError,
    maxBodyBytes,
    facade: Object.freeze({
      verbs: Object.fromEntries(
        names.map((verb) => [
          verb,
          Object.freeze({
            hint: verbs[verb].hint,
            ...(verbs[verb].idempotent === true ? { idempotent: true } : {}),
            ...(verbs[verb].retry === false ? { retry: false } : {}),
            ...(verbs[verb].retry === "service" ? { retry: "service" } : {}),
            summary: verbs[verb].summary,
            example: verbs[verb].example,
            errors: [...verbs[verb].errors],
            output: verbs[verb].output,
            cost: verbs[verb].cost ?? 1,
            ...(verbs[verb].longCall !== undefined
              ? { longCall: verbs[verb].longCall }
              : {}),
          }),
        ]),
      ),
    }),
    async run({ args, state, ...context }) {
      const { verb, ...rest } = args;
      state.verb = verb;
      const value = await verbs[verb].run({ ...context, state, args: rest });
      return { verb, ...value };
    },
  };
}

/**
 * Every way the tool `definition` (as createMcpProtocol receives it) breaks
 * the facade convention; empty for a conforming facade. Only tools that
 * carry `facade` are facades.
 */
export function facadeProblems(definition) {
  const problems = [];
  const name = definition?.name;
  const say = (text) => problems.push(`${name}: ${text}`);
  const verbs = definition?.facade?.verbs;
  if (!verbs || typeof verbs !== "object" || !Object.keys(verbs).length) {
    say("declares no verbs");
    return problems;
  }
  if (!FACADE_NAME.test(name ?? "")) say("name is not one lower-case word");
  if (!TOOL_GROUPS.includes(definition.group)) say("has no known group");
  const names = Object.keys(verbs);
  const schema = definition.inputSchema;
  const verb = schema?.properties?.verb;
  if (
    !verb ||
    !Array.isArray(verb.enum) ||
    JSON.stringify(verb.enum) !== JSON.stringify(names)
  )
    say("verb argument does not enumerate the verbs");
  if (!schema?.required?.includes("verb")) say("verb is not required");
  let validate;
  try {
    validate = compileInput(schema).validate;
  } catch {
    say("input schema does not compile");
  }
  const output = definition.outputSchema;
  let validateOutput;
  if (!output || output.type !== "object") say("declares no output schema");
  else
    try {
      validateOutput = compileInput(output).validate;
    } catch {
      say("output schema does not compile");
    }
  const description = definition.description ?? "";
  for (const [verbName, spec] of Object.entries(verbs)) {
    const at = `verb ${verbName}`;
    if (!VERB_NAME.test(verbName)) say(`${at}: bad verb name`);
    if (!Object.hasOwn(VERB_HINTS, spec.hint))
      say(`${at}: no read/write/destructive hint`);
    // DG-343: only a plain write may be keyless; idempotent implies it.
    // DG-504: retry "service" passes the key to the verb's service.
    if (spec.retry === "service") {
      if (spec.hint !== "write" || spec.idempotent !== undefined)
        say(`${at}: retry "service" on a verb that is not a plain write`);
    } else if (
      (spec.idempotent !== undefined || spec.retry !== undefined) &&
      (spec.hint !== "write" ||
        ![undefined, true].includes(spec.idempotent) ||
        ![undefined, false].includes(spec.retry) ||
        (spec.idempotent === true && spec.retry === false))
    )
      say(
        `${at}: idempotent or retry: false on a verb that is not a plain write`,
      );
    if (typeof spec.summary !== "string" || spec.summary.length < 10)
      say(`${at}: no summary`);
    if (
      !spec.example ||
      typeof spec.example !== "object" ||
      Array.isArray(spec.example)
    )
      say(`${at}: no example`);
    else if (validate && !validate({ verb: verbName, ...spec.example }))
      say(`${at}: example does not match the input schema`);
    if (
      !Array.isArray(spec.errors) ||
      !spec.errors.length ||
      spec.errors.some((code) => !TOOL_ERROR_CODES.includes(code))
    )
      say(`${at}: error list is empty or names an unknown code`);
    // DG-343: each code once.
    else if (new Set(spec.errors).size !== spec.errors.length)
      say(`${at}: error list names a code twice`);
    if (!spec.output || spec.output.type !== "object")
      say(`${at}: no output schema`);
    if (spec.longCall !== undefined && spec.longCall !== true)
      say(`${at}: longCall is not true`);
    if (
      !Number.isSafeInteger(spec.cost) ||
      spec.cost < 1 ||
      spec.cost > MAX_VERB_COST
    )
      say(`${at}: weight is not 1 to ${MAX_VERB_COST}`);
    if (
      Object.hasOwn(VERB_HINTS, spec.hint) &&
      spec.example &&
      Array.isArray(spec.errors) &&
      !description.includes(verbLine(verbName, spec))
    )
      say(`${at}: description lacks its hint, example or errors`);
  }
  if (validateOutput && validate) {
    // The output schema must distinguish the verbs it answers.
    for (const verbName of names)
      if (validateOutput({ verb: `${verbName}-unknown` }))
        say("output schema accepts an unknown verb");
  }
  const hints = Object.values(verbs).map((spec) => spec.hint);
  const annotations = definition.annotations ?? {};
  if (annotations.readOnlyHint !== hints.every((hint) => hint === "read"))
    say("readOnlyHint does not hold for every verb");
  if (annotations.destructiveHint !== hints.includes("destructive"))
    say("destructiveHint does not cover a destructive verb");
  if (annotations.idempotentHint !== Object.values(verbs).every(idempotentVerb))
    say("idempotentHint does not hold for every verb");
  return problems;
}
