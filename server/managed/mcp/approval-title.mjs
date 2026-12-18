import { ToolArgumentError } from "./errors.mjs";

/**
 * DG-383 (RS-34 decision D4, contract 4.5.0): a person approves an MCP call
 * on one document from what the client shows of its arguments, and a bare
 * documentId says nothing to them. So every tool that acts on one document
 * (a top-level `documentId`, or a facade verb that takes one) accepts an
 * optional `title`: the document's title, shown to the person who approves
 * the call. The label cannot lie: when it is sent, the server compares it
 * with the document's current title (case and surrounding space ignored)
 * before the tool reads or writes anything, and a different one is refused
 * with invalid-request. An equal title changes nothing: the tool runs with
 * exactly the arguments it would get without it.
 *
 * The title is looked up as the key's person, through the same reads the
 * tools make: the document's head (`reads.getDocument`, an author), else
 * the Trash (`deletions.getDeleted`, for deleted_get and deleted_restore),
 * else its current publication (`proposals.getPublishedDocument`, a
 * reader); the first that shows the document gives the title compared. The
 * Trash comes before the publication so that a trashed document that is
 * still published is compared with its own title, not the published one;
 * the Trash read answers not-found to anyone who may not see the trashed
 * document, so a publication-only reader falls through to the publication.
 * A document none of them shows (unknown, or not readable by this person)
 * is not compared at all: the tool runs as without title and answers what
 * it answers then, so a title is no oracle for a document's existence or
 * its title. Any other lookup failure fails the call before the tool runs.
 *
 * A tool or verb whose own `title` already means something else (a new
 * name, the title of a copy, a new story or image, a block's label) keeps
 * that meaning and gets no label (APPROVAL_TITLE_EXCEPTIONS).
 */

/** What `title` means where it labels a call (its schema description). */
export const APPROVAL_TITLE_DESCRIPTION =
  "The document's title, shown to the person approving this call. If sent, it must match the current title (case and outer spaces ignored), else invalid-request and nothing is read or changed.";

const TITLE_SCHEMA = Object.freeze({
  type: "string",
  minLength: 1,
  maxLength: 512,
  pattern: "^[^\\u0000\\uD800-\\uDFFF]*$",
});

/**
 * The tools whose `title` keeps its own meaning, with what it means; for a
 * facade, by verb (its other documentId verbs take the label).
 */
export const APPROVAL_TITLE_EXCEPTIONS = Object.freeze({
  diagram_rename: "the new name",
  document_copy: "the copy's title",
  document_block_put: "the block's title",
  "story from-document": "the new story's title",
  "media promote": "the new Image asset's title",
  "whiteboard copy": "the copy's title",
});

/**
 * The tools with a top-level documentId that take no label at all, with
 * why: the check cannot see their document through the three reads, so a
 * label there would be shown to the approver unchecked.
 */
export const APPROVAL_TITLE_UNCHECKED = Object.freeze({
  folder_publication_item:
    "an item of a folder publication: the check cannot see its document",
});

const unreadable = (error) =>
  ["StoreError", "ManagedReadError", "TransportError"].includes(error?.name) &&
  ["not-found", "forbidden"].includes(error.code);

const same = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a facade verb's branch takes `key` (its schema does not refuse it). */
const verbTakes = (tool, branch, key) =>
  Object.hasOwn(tool.inputSchema.properties ?? {}, key) &&
  branch.then?.properties?.[key] !== false;

const verbOfBranch = (branch) => branch.if?.properties?.verb?.const;

/**
 * The approval-title shape of one tool: null when it takes no label, else
 * `{facade: false}` or `{facade: true, verbs: Set}` (the verbs that take it).
 */
function labelled(tool) {
  const properties = tool.inputSchema?.properties ?? {};
  if (!Object.hasOwn(properties, "documentId")) return null;
  if (Object.hasOwn(APPROVAL_TITLE_UNCHECKED, tool.name)) return null;
  if (!tool.facade) return Object.hasOwn(properties, "title") ? null : {};
  const verbs = new Set(
    (tool.inputSchema.allOf ?? [])
      .filter(
        (branch) =>
          verbTakes(tool, branch, "documentId") &&
          !(
            Object.hasOwn(properties, "title") &&
            verbTakes(tool, branch, "title")
          ),
      )
      .map(verbOfBranch),
  );
  return verbs.size ? { verbs } : null;
}

/** The facade's input schema with `title` offered to `verbs` as the label. */
function facadeSchema(tool, verbs) {
  const schema = tool.inputSchema;
  const own = schema.properties.title;
  const named = [...verbs].join(", ");
  const title = own
    ? {
        ...own,
        description: `${own.description} Verbs ${named}: ${APPROVAL_TITLE_DESCRIPTION}`,
      }
    : { ...TITLE_SCHEMA, description: APPROVAL_TITLE_DESCRIPTION };
  return {
    ...schema,
    properties: { ...schema.properties, title },
    allOf: schema.allOf.map((branch) => {
      const verb = verbOfBranch(branch);
      const properties = { ...branch.then.properties };
      if (verbs.has(verb)) delete properties.title;
      else if (!own) properties.title = false;
      return { ...branch, then: { ...branch.then, properties } };
    }),
  };
}

export function approvalTitles({ reads, proposals, deletions }) {
  const lookups = [
    typeof reads?.getDocument === "function"
      ? async (actor, documentId) =>
          (await reads.getDocument({ actor, documentId }))?.value?.title
      : null,
    // Only not-found and forbidden fall through (unreadable): any other
    // failure of this Trash read, a read-budget refusal among them, is not
    // caught, so a labelled call on a very deep folder chain can fail where
    // the same call without title succeeds.
    typeof deletions?.getDeleted === "function"
      ? async (actor, documentId) =>
          (await deletions.getDeleted({ actor, documentId }))?.value?.title
      : null,
    typeof proposals?.getPublishedDocument === "function"
      ? async (actor, documentId) =>
          (await proposals.getPublishedDocument({ actor, documentId }))
            ?.document?.title
      : null,
  ].filter(Boolean);

  /**
   * True: the document's title as this person reads it equals `title`;
   * false: it differs; undefined: they cannot read the document. The first
   * read that shows the document decides.
   */
  async function matches(actor, documentId, title) {
    for (const lookup of lookups) {
      let found;
      try {
        found = await lookup(actor, documentId);
      } catch (error) {
        if (unreadable(error)) continue;
        throw error;
      }
      if (typeof found === "string") return same(found, title);
    }
    return undefined;
  }

  /** One tool with its `title` label checked before it runs. */
  function guard(tool) {
    const shape = labelled(tool);
    if (!shape) return tool;
    const { run } = tool;
    return {
      ...tool,
      inputSchema: shape.verbs
        ? facadeSchema(tool, shape.verbs)
        : {
            ...tool.inputSchema,
            properties: {
              ...tool.inputSchema.properties,
              title: {
                ...TITLE_SCHEMA,
                description: APPROVAL_TITLE_DESCRIPTION,
              },
            },
          },
      run: async (context) => {
        const args = context.args ?? {};
        if (
          args.title === undefined ||
          (shape.verbs && !shape.verbs.has(args.verb))
        )
          return run(context);
        const { title, ...rest } = args;
        if (typeof rest.documentId !== "string")
          throw new ToolArgumentError([
            'arguments: "title" needs "documentId"',
          ]);
        const found = await matches(context.actor, rest.documentId, title);
        if (found === false)
          throw new ToolArgumentError([
            "arguments: \"title\" is not this document's title: the call was refused and nothing was read or changed. Read the document's title (or drop title) and call again.",
          ]);
        return run({ ...context, args: rest });
      },
    };
  }

  return { guard };
}
