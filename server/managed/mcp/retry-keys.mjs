/**
 * DG-343 (D4c): the generic retry key of every hosted MCP write tool and
 * facade write verb that has no retry handling of its own.
 *
 * `withRetryKey` (applied by createManagedTools to every definition) adds the
 * optional `idempotencyKey` argument to such a tool, or to a facade's write
 * verbs (a read verb refuses it), answers it beside the result in a facade's
 * output schema, and marks the tool `retry: "generic"` (with `retryVerbs` for
 * a facade). protocol.mjs runs such a call keyed (`keyedWrite`): the key's
 * first answer is kept as its pins (mcp-retry-binding.mjs) and a repeat with
 * the same key and arguments answers them again with `replayed: true`. A tool
 * with its own key (diagram_create, document_write, proposal_submit, ...)
 * keeps it; a definition with `retry: false` (tools_enable) takes none, and
 * neither does a facade verb that only records state or creates what is
 * missing (`idempotent: true` or `retry: false`, facades.mjs): its repeat is
 * harmless, and a kept row per call would only grow the store.
 *
 * DG-504 milestone 3: a tool (or facade verb) marked `retry: "service"`
 * takes the same `idempotencyKey` argument but passes it to the service its
 * HTTP route uses (a folder, a comment thread or reply, a story), so the
 * key's answer is kept in the service's own transaction and a key sent over
 * HTTP replays over MCP. Such a tool is marked `retry: "service"` (a facade
 * keeps `retry: "generic"` and lists the verbs in `serviceVerbs`). A key
 * these tools kept generically before milestone 3 still replays: protocol.mjs
 * looks it up first (`serviceKeyedWrite`).
 */
import { idempotencyKeyProperty } from "./schemas.mjs";

/** The one generic argument schema (a facade needs one object per argument). */
export const GENERIC_KEY_PROPERTY = Object.freeze(idempotencyKeyProperty());

const KEY_ANSWER = Object.freeze({
  type: "string",
  description: "The idempotencyKey this write ran under.",
});

/** A facade verb's answer when it repeats an earlier call's key. */
const replayAnswer = (verb) => ({
  type: "object",
  description:
    "A repeat of an earlier call with the same idempotencyKey and arguments: that call's ids, etags, versions and flags only (read the item again for the rest).",
  properties: {
    verb: { const: verb },
    replayed: { const: true },
    idempotencyKey: KEY_ANSWER,
  },
  required: ["verb", "replayed", "idempotencyKey"],
});

const verbOfBranch = (branch) => branch?.if?.properties?.verb?.const;

/**
 * DG-333's reference with the generic key named: a tool whose `arguments`
 * text replaces the plain argument list must name every argument
 * (tool-reference.mjs descriptionProblems), so the key is appended to it.
 */
const referenceWithKey = (reference) =>
  reference?.arguments === undefined
    ? reference
    : { ...reference, arguments: `${reference.arguments}, \`idempotencyKey\`` };

function facadeWithRetryKey(entry) {
  const input = entry.inputSchema;
  const own = Object.hasOwn(input.properties, "idempotencyKey");
  const writes = Object.entries(entry.facade.verbs)
    .filter(
      ([, spec]) =>
        spec.hint !== "read" &&
        spec.idempotent !== true &&
        spec.retry !== false,
    )
    .map(([verb]) => verb);
  const serviceVerbs = writes.filter(
    (verb) => entry.facade.verbs[verb].retry === "service",
  );
  // A verb whose own arguments include idempotencyKey keeps its own handling.
  const ownVerbs = own
    ? input.allOf
        .filter(
          (branch) =>
            branch.then?.properties?.idempotencyKey !== false &&
            writes.includes(verbOfBranch(branch)),
        )
        .map(verbOfBranch)
    : [];
  const retryVerbs = writes.filter((verb) => !ownVerbs.includes(verb));
  if (!retryVerbs.length) return entry;
  // The top level describes the generic key; a verb with its own key keeps
  // its own description in its branch (media promote).
  const ownKey = own ? input.properties.idempotencyKey : undefined;
  const allOf = input.allOf.map((branch) => {
    const verb = verbOfBranch(branch);
    const properties = { ...branch.then.properties };
    if (retryVerbs.includes(verb)) delete properties.idempotencyKey;
    else if (ownVerbs.includes(verb)) properties.idempotencyKey = ownKey;
    else properties.idempotencyKey = false;
    return { ...branch, then: { ...branch.then, properties } };
  });
  const oneOf = entry.outputSchema.oneOf.map((branch) => {
    const verb = branch.properties?.verb?.const;
    if (!retryVerbs.includes(verb)) return branch;
    return {
      type: "object",
      properties: { verb: { const: verb } },
      required: ["verb"],
      anyOf: [
        {
          ...branch,
          properties: { ...branch.properties, idempotencyKey: KEY_ANSWER },
        },
        replayAnswer(verb),
      ],
    };
  });
  return {
    ...entry,
    inputSchema: {
      ...input,
      properties: { ...input.properties, idempotencyKey: GENERIC_KEY_PROPERTY },
      allOf,
    },
    outputSchema: { ...entry.outputSchema, oneOf },
    ...(own ? {} : { reference: referenceWithKey(entry.reference) }),
    retry: "generic",
    retryVerbs: Object.freeze(retryVerbs),
    serviceVerbs: Object.freeze(serviceVerbs),
  };
}

/** `entry` with the generic retry key where it writes and has none (see the module comment). */
export function withRetryKey(entry) {
  if (entry.retry === false || entry.write === false) return entry;
  if (entry.facade) return facadeWithRetryKey(entry);
  if (Object.hasOwn(entry.inputSchema?.properties ?? {}, "idempotencyKey"))
    return entry;
  return {
    ...entry,
    inputSchema: {
      ...entry.inputSchema,
      properties: {
        ...entry.inputSchema.properties,
        idempotencyKey: GENERIC_KEY_PROPERTY,
      },
    },
    reference: referenceWithKey(entry.reference),
    retry: entry.retry === "service" ? "service" : "generic",
  };
}

/** Whether `args` of `tool` pass their key to the service (DG-504 milestone 3). */
export function serviceRetryFor(tool, args) {
  if (tool.retry === "service") return true;
  return (
    tool.retry === "generic" &&
    tool.facade !== undefined &&
    (tool.serviceVerbs ?? []).includes(args.verb)
  );
}

/** Whether `args` of `tool` run keyed by protocol.mjs (a write, no dry run). */
export function genericRetryFor(tool, args) {
  if (tool.retry !== "generic") return false;
  if (serviceRetryFor(tool, args)) return false;
  if (tool.facade) return tool.retryVerbs.includes(args.verb);
  return true;
}

const DOCUMENT_ARGUMENTS = ["documentId", "assetId"];
const UUID_TEXT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FOLDER_ARGUMENTS = [
  "folderId",
  "parentId",
  "parentFolderId",
  "destinationFolderId",
];

/**
 * The documents and folders a replay reads again as the person: those the
 * first answer names (`documentId`, `document.id`, `table.id`, `folderId`,
 * `folder.id`)
 * and the ones its arguments name; none when the call removes its target (a
 * destructive tool or verb), whose replay is checked by the gate alone.
 */
export function replaySubjects(tool, args, answer) {
  const destructive = tool.facade
    ? tool.facade.verbs[args.verb]?.hint === "destructive"
    : tool.annotations?.destructiveHint === true;
  const documents = new Set(),
    folders = new Set();
  const add = (set, value) => {
    if (typeof value === "string") set.add(value);
  };
  if (destructive) return { documents: [], folders: [] };
  for (const name of DOCUMENT_ARGUMENTS) add(documents, args[name]);
  for (const name of FOLDER_ARGUMENTS) add(folders, args[name]);
  add(documents, answer.documentId);
  add(documents, answer.document?.id);
  // DG-584: the table facade names its document `table` (an ID or a title)
  // and answers it as `table.id`.
  add(documents, answer.table?.id);
  if (typeof args.table === "string" && UUID_TEXT.test(args.table))
    add(documents, args.table);
  add(folders, answer.folderId);
  add(folders, answer.folder?.id);
  return { documents: [...documents], folders: [...folders] };
}
