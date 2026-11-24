import { createHash } from "node:crypto";
import { conflict, domainError, paginate } from "../routes/domain.mjs";
import { catalogError } from "../routes/catalog.mjs";
import { flattenTools } from "./document-flatten-tool.mjs";
import { CursorError } from "../cursors.mjs";
import { StoreError } from "../store-errors.mjs";
import { safeYaml, yamlWriteProblem } from "../safe-yaml.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../document-references.mjs";
import { documentImageReferences } from "../document-assets.mjs";
import { REFERENCE_MESSAGES } from "../document-pins.mjs";
import { assetKind } from "../asset-kinds.mjs";
import { parsePresentation } from "../story-source.mjs";
import { compileStory } from "../story-envelope.mjs";
import {
  DOCUMENT_KIND,
  IMAGE_KIND,
  PROJECT_KIND,
  PRODUCT_KIND,
  storyAsset,
} from "./documents.mjs";
import { documentWriteTools } from "./document-write-tools.mjs";
import {
  DocumentReadOnlyError,
  IMAGE_ASSET,
  PROJECT_FILE,
  PRODUCT_FILE,
  ToolArgumentError,
} from "./errors.mjs";
import { uuid } from "./schemas.mjs";
import { facade } from "./facades.mjs";
import { catalogSearch, VENDOR } from "./authoring-tools.mjs";
import { DIAGRAM_KINDS } from "../../catalog-core.mjs";

/**
 * DG-144: the hosted MCP tools for Markdown documents (kind `doc`). Like
 * every hosted tool they act as the API key's person through the route
 * adapters the HTTP routes call (`reads`, `proposals`, `references`,
 * `catalog`), with the actor, and map failures with the routes' own error
 * mappers; nothing here reads a repository, evaluates policy or filters for
 * permission. Markdown, YAML and catalog text are data: only titles, labels
 * and ids leave these tools, bounded and with control characters replaced.
 *
 * `documentTools(context)` returns the tool definitions; createManagedTools
 * (tools.mjs) spreads them only when it holds the `references` adapter. Each
 * step of DG-144 adds its tools as one entry of TOOL_GROUPS.
 */

/** find search page size: default and maximum. */
export const SEARCH_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 50;
/** The most parts one document lists (`truncated` beyond). */
export const PARTS_LIMIT = 500;
/** The longest title or label returned, in code points (the editor's picker). */
export const LABEL_MAX = 120;
/** DG-331: the longest folder path a find item carries, in code points. */
export const PATH_MAX = 512;
/** A search query as GET /api/v1/search takes it (routes/proposals.mjs). */
const QUERY_MAX = 256;
const QUERY_MAX_WORDS = 16;
const CATALOG_REF = /^catalog(?:\/[a-z0-9][a-z0-9-]*){2,9}$/;
const STEP_ID = /^st-[a-z0-9]{3,8}$/;
const REVISION_HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const WANTS = Object.freeze([
  "any",
  "diagram",
  "story",
  "element",
  "include",
  "section",
  "catalog",
  "image",
  // DG-261: a project file's ::project card (RS-23 contract §10).
  "project",
  // DG-256 (RS-22 contract §7): product files; DG-258: with their
  // ::product card (RS-22 contract §10).
  "product",
]);

/**
 * The document kinds a directive for `want` may name: the editor's picker
 * (src/managed/authoring/items.ts, documentKindsFor), with `section` (an
 * include of one heading) taking documents like `include`, DG-145's
 * `image` taking Image assets (kind `image`) and DG-261's `project` taking
 * project files (kind `project`) and DG-256's `product` product files
 * (kind `product`, named by DG-258's ::product), all of which `any` includes.
 */
export function documentKindsFor(want) {
  switch (want) {
    case "diagram":
    case "story":
    case "element":
      return ["diagram", "component"];
    case "include":
    case "section":
      return [DOCUMENT_KIND];
    case "catalog":
      return [];
    case "image":
      return [IMAGE_KIND];
    case "project":
      return [PROJECT_KIND];
    case "product":
      return [PRODUCT_KIND];
    default:
      return [
        "diagram",
        "component",
        DOCUMENT_KIND,
        IMAGE_KIND,
        PROJECT_KIND,
        PRODUCT_KIND,
      ];
  }
}

/** Text safe to return as a title or label: control characters become spaces, bounded (items.ts plainLabel). */
export function plainLabel(text, fallback = "Untitled", max = LABEL_MAX) {
  if (typeof text !== "string") return fallback;
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback;
  const points = [...clean];
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : clean;
}

/** A directive line in DG-137's grammar; every value is quoted. */
function directiveLine(name, attributes) {
  const body = Object.entries(attributes)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  return `::${name}{${body}}`;
}

/**
 * Whether `line` is exactly one directive that the document grammar reads
 * without a diagnostic, so a client can insert it as returned. A value the
 * grammar refuses (an element id it cannot name, a quote) gets no directive.
 */
export function directiveFits(line) {
  const parsed = parseDocumentBody(`${line}\n`);
  return parsed.diagnostics.length === 0 && parsed.directives.length === 1;
}

const wsDirective = (name, documentId, extra = {}) => {
  const line = directiveLine(name, { ref: `ws/${documentId}`, ...extra });
  return directiveFits(line) ? line : undefined;
};

/**
 * DG-145: the Markdown image that shows Image asset `documentId`, labelled
 * `label` (a plainLabel: one line) with every backslash and square bracket
 * escaped, so the label cannot close the brackets early, and every backtick
 * written as an apostrophe, so it cannot open a code span that hides the
 * image from the renderer and the reference scan alike.
 */
export function imageMarkdown(documentId, label) {
  const text = label.replace(/`/g, "'").replace(/[\\[\]]/g, "\\$&");
  return `![${text}](ws/${documentId})`;
}

/** The directive a search or list item inserts for `want` (none for an element: it needs a node). */
function itemDirective(kind, documentId, want, title) {
  if (kind === IMAGE_KIND) return imageMarkdown(documentId, title);
  // DG-261: a project file is shown by its card (`show` defaults to card).
  if (kind === PROJECT_KIND) return wsDirective("project", documentId);
  // DG-258: a product file is shown by its card (`show` defaults to card).
  if (kind === PRODUCT_KIND) return wsDirective("product", documentId);
  if (kind === DOCUMENT_KIND) return wsDirective("include", documentId);
  if (want === "element") return undefined;
  if (want === "story") return wsDirective("story", documentId);
  return wsDirective("diagram", documentId);
}

/** The search query as the HTTP route accepts it: trimmed, 1-256 code points, at most 16 words. */
function searchQuery(value) {
  const text = value.trim();
  if (
    [...value].length > QUERY_MAX ||
    !text ||
    text.split(/\s+/).length > QUERY_MAX_WORDS
  )
    throw new ToolArgumentError([
      `query: 1 to ${QUERY_MAX} characters and at most ${QUERY_MAX_WORDS} words.`,
    ]);
  return text;
}

/** A catalog entry the picker offers for `query` (items.ts catalogCandidates). */
function catalogMatches(entry, needle) {
  if (entry?.vendor === "lucide" || typeof entry?.name !== "string")
    return false;
  if (!CATALOG_REF.test(`catalog/${entry.name}`)) return false;
  if (!needle) return true;
  return [
    entry.label,
    entry.name,
    ...(Array.isArray(entry.aliases) ? entry.aliases : []),
    ...(Array.isArray(entry.tags) ? entry.tags : []),
  ].some(
    (text) => typeof text === "string" && text.toLowerCase().includes(needle),
  );
}

/**
 * DG-331: the rank of one find search hit, best first. 0 the whole
 * query is the title (a document) or the name, its last segment or the
 * label (a catalog entry); 1 the title alone holds every word, or the
 * catalog entry's name, label or an alias holds the query; 2 a named part
 * explains the words (a heading or heading id of a Markdown document, a
 * box's title, subtitle, id, reference or icon), or only a catalog tag
 * holds the query; 3 body text (a paragraph, a description) was needed.
 * A page is sorted by rank, stably: within a rank documents keep their
 * search order (by id) ahead of catalog entries (by name).
 */
export const RANK = Object.freeze({ exact: 0, name: 1, heading: 2, body: 3 });
const folded = (text) =>
  String(text)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
export function documentRank(hit, query) {
  if (typeof hit?.title === "string" && folded(hit.title) === folded(query))
    return RANK.exact;
  if (hit?.titleMatch === true) return RANK.name;
  const fields = Array.isArray(hit?.matches)
    ? hit.matches.map((m) => m?.field)
    : [];
  if (fields.length === 0 || fields.includes("description")) return RANK.body;
  return RANK.heading;
}
export function catalogRank(entry, needle) {
  const lower = (text) => (typeof text === "string" ? text.toLowerCase() : "");
  const name = lower(entry?.name);
  const label = lower(entry?.label);
  if (
    needle === name ||
    needle === name.slice(name.lastIndexOf("/") + 1) ||
    needle === label
  )
    return RANK.exact;
  const aliases = Array.isArray(entry?.aliases) ? entry.aliases : [];
  if ([name, label, ...aliases.map(lower)].some((t) => t.includes(needle)))
    return RANK.name;
  return RANK.heading;
}

function catalogItem(entry) {
  const reference = `catalog/${entry.name}`;
  const line = directiveLine("catalog", { ref: reference });
  return {
    source: "catalog",
    id: plainLabel(entry.name, ""),
    kind: "catalog",
    title: plainLabel(entry.label, plainLabel(entry.name)),
    reference,
    ...(directiveFits(line) ? { directive: line } : {}),
  };
}

/**
 * The composite find search cursor: `<phase>.<binding>.<payload>`.
 * `binding` ties it to the request's `want` and `query`; `payload` is the
 * route's own sealed cursor (empty: that phase's first page) or, for the
 * catalog, `<revision>-<offset>` as catalog_read pages it.
 */
const PHASES = Object.freeze(["search", "mine", "library", "catalog"]);
/** DG-331: a stream of the ranked query cursor that has ended. */
const DONE = "-";
/** DG-331: how many more times an empty document page is followed at once. */
export const FOLLOW_EMPTY = 3;
/**
 * DG-331: how many title hits the cursor carries into the whole search,
 * which leaves them out in its candidate query (read-models
 * EXCLUDE_IDS_MAX); past it, the whole search leaves them out after their
 * match, as before.
 */
export const TITLE_HITS_CARRIED = 20;
/** The carried title hits once there were more than TITLE_HITS_CARRIED. */
const CARRIED_OVERFLOW = "*";
const bindingOf = (want, query, folderId) =>
  createHash("sha256")
    .update(`${want}\u0000${query ?? ""}\u0000${folderId ?? ""}`)
    .digest("hex")
    .slice(0, 16);
const encodeCursor = (phase, binding, payload = "") =>
  `${phase}.${binding}.${payload}`;
function decodeCursor(cursor, binding, phases) {
  const first = cursor.indexOf("."),
    second = cursor.indexOf(".", first + 1);
  if (first < 0 || second < 0) throw new CursorError();
  const phase = cursor.slice(0, first);
  if (
    !PHASES.includes(phase) ||
    !phases.includes(phase) ||
    cursor.slice(first + 1, second) !== binding
  )
    throw new CursorError();
  return { phase, payload: cursor.slice(second + 1) };
}

/** A failed catalog read keeps the catalog routes' mapping; everything else the read routes'. */
function searchError(error) {
  if (
    error?.name === "CatalogError" ||
    (error?.name === "StoreError" && error.code === "forbidden")
  )
    return catalogError(error);
  return domainError(error);
}

/** Whether a read refused because the person cannot see the item (`not-found`). */
const notFound = (error) =>
  (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
  error.code === "not-found";

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The parts of a parsed diagram: its story steps and its elements (any
 * mapping below the top level, outside `story`, whose `id` is a string, as
 * document-pins.mjs elementIdsOf reads them), in document order.
 */
function diagramParts(value, documentId, want, push) {
  if (want === "any" || want === "story") {
    const steps = isRecord(value.story) ? value.story.steps : undefined;
    if (Array.isArray(steps))
      for (const [index, step] of steps.entries()) {
        if (!isRecord(step)) continue;
        const title = plainLabel(step.title, `Step ${index + 1}`);
        if (typeof step.id !== "string") {
          push({ type: "step", title, note: REFERENCE_MESSAGES.stepIdless });
          continue;
        }
        const directive = STEP_ID.test(step.id)
          ? wsDirective("story", documentId, { step: step.id })
          : undefined;
        push({
          type: "step",
          id: plainLabel(step.id, ""),
          title,
          ...(directive
            ? { directive }
            : {
                note: "This step's id cannot be referenced: a story step id is st- and 3 to 8 lower-case letters or digits.",
              }),
        });
      }
  }
  if (want === "any" || want === "element") {
    const seen = new Set();
    const walk = (item) => {
      if (Array.isArray(item)) {
        for (const child of item) if (!walk(child)) return false;
        return true;
      }
      if (!isRecord(item)) return true;
      if (typeof item.id === "string" && !seen.has(item.id)) {
        seen.add(item.id);
        // A reference names an element by its own id; a dot would read as
        // a qualified path into an embedded component (nodeProblem).
        const directive = item.id.includes(".")
          ? undefined
          : wsDirective("element", documentId, { node: item.id });
        if (directive) {
          const label = item.title ?? item.label ?? item.name;
          if (
            !push({
              type: "element",
              id: item.id,
              title: plainLabel(label, plainLabel(item.id)),
              directive,
            })
          )
            return false;
        }
      }
      for (const child of Object.values(item)) if (!walk(child)) return false;
      return true;
    };
    for (const [key, child] of Object.entries(value))
      if (key !== "story" && !walk(child)) break;
  }
}

/** The parts of a Markdown document: headings with ids, then the images `imagesText` links. */
function markdownParts(text, imagesText, documentId, want, push) {
  if (want === "any" || want === "include" || want === "section") {
    const { headings } = parseDocumentBody(text, documentBodyStart(text));
    let unnamed = 0;
    for (const heading of headings) {
      if (heading.id === null) {
        unnamed++;
        continue;
      }
      const directive = wsDirective("include", documentId, {
        section: heading.id,
      });
      if (
        directive &&
        !push({
          type: "section",
          id: heading.id,
          title: plainLabel(heading.text),
          level: heading.level,
          directive,
        })
      )
        return 0;
    }
    if (want === "section" || want === "include") return unnamed;
    if (typeof imagesText === "string") {
      const ids = new Set();
      for (const { id } of documentImageReferences(imagesText)) {
        if (ids.has(id) || !UUID.test(id)) continue;
        ids.add(id);
        if (
          !push({
            type: "image",
            id,
            directive: `![image](asset:${id})`,
            note: "An attached image can be inserted only into this same document; replace image with a short description.",
          })
        )
          return unnamed;
      }
    }
    return unnamed;
  }
  return 0;
}

export function documentTools(context) {
  return TOOL_GROUPS.flatMap((group) => group(context));
}

/** DG-144 step 1: document_read; DG-331: find. */
function readTools({
  tool,
  reads,
  proposals,
  references,
  catalog,
  addresses,
  readBodyBytes,
}) {
  /**
   * The text a reference to `documentId` pins for this person (DG-137: the
   * current publication they may read, else the head they may author), read
   * through published_read's and diagram_read's adapters; and for a Markdown
   * document the head's text, whose images belong to it. An unknown and an
   * unreadable document fail both reads alike with `not-found`.
   */
  async function referencedText(actor, documentId) {
    let published;
    try {
      published = await proposals.getPublishedDocument({ actor, documentId });
    } catch (error) {
      if (!notFound(error)) throw error;
    }
    const text = published?.snapshot?.root?.yaml;
    let head;
    if (typeof text !== "string" || published?.document?.kind === DOCUMENT_KIND)
      try {
        const { value } = await reads.getDocument({ actor, documentId });
        const revision = await reads.getRevision({
          actor,
          documentId,
          revisionId: value.headRevisionId,
        });
        head = { document: value, revision };
      } catch (error) {
        // Without a readable publication, the head's answer is the tool's.
        if (typeof text !== "string" || !notFound(error)) throw error;
      }
    if (typeof text === "string")
      return {
        source: "publication",
        documentId,
        kind: published.document.kind,
        title: published.document.title,
        revisionId: published.publication?.revisionId ?? null,
        publicationId: published.publication?.id ?? null,
        text,
        headText: head?.revision?.yaml,
      };
    return {
      source: "head",
      documentId,
      kind: head.document.kind,
      title: head.document.title,
      revisionId: head.revision.id,
      publicationId: head.document.publicationId ?? null,
      text: head.revision.yaml,
      headText: head.revision.yaml,
    };
  }

  /**
   * DG-287 (acceptance 9): a story's parts are its asset kind's `fragments`, the slides,
   * scenes, sections (owned sections and shared section instances) and routes of its story
   * structure (story-envelope.mjs), each `{ type, id, title }` with its envelope or slide id
   * and the one note that no Markdown directive embeds them. A part without an id yet (the
   * save gives it one) is counted in a note instead.
   */
  function storyParts(kind, text, want, push, notes) {
    if (want !== "any") {
      notes.push(
        'This is a story: its parts (slides, scenes, sections and routes) are listed with kind "any".',
      );
      return;
    }
    let story = null;
    try {
      story = compileStory(text, parsePresentation(text).slides).story;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    if (!story) {
      notes.push(
        "The story's parts could not be listed: its front matter or story envelope does not read.",
      );
      return;
    }
    const lists = {
      slide: story.scenes.filter((scene) => scene.type === "slide"),
      scene: story.scenes.filter((scene) => scene.type !== "slide"),
      section: story.sections,
      route: story.routes,
    };
    let idless = 0;
    for (const type of assetKind(kind).fragments)
      for (const item of lists[type] ?? []) {
        if (typeof item.id !== "string" || !item.id) {
          idless++;
          continue;
        }
        if (!push({ type, id: item.id, title: plainLabel(item.title) })) break;
      }
    if (idless)
      notes.push(
        `${idless} part(s) have no id yet; the next save of the story gives each one.`,
      );
    notes.push(
      "A story's parts are named by their ids; no Markdown directive embeds them yet.",
    );
  }

  // DG-145: an Image asset is refused as one (change it in Atlas); DG-221:
  // so are a story and a story template.
  const wrongKind = (kind) =>
    kind === IMAGE_KIND
      ? new DocumentReadOnlyError(IMAGE_ASSET)
      : kind === PROJECT_KIND
        ? new DocumentReadOnlyError(PROJECT_FILE)
        : kind === PRODUCT_KIND
          ? new DocumentReadOnlyError(PRODUCT_FILE)
          : storyAsset(kind)
            ? new DocumentReadOnlyError(storyAsset(kind))
            : new ToolArgumentError([
                `documentId: this is a ${kind === "component" ? "component" : "diagram"}, not a Markdown document; read it with diagram_read (or published_read).`,
              ]);

  /**
   * document_read of a document whose head the person may not read: its
   * current publication, when they may read that; else `refusal`, the
   * head's own not-found.
   */
  async function publishedDocument(actor, documentId, view, refusal) {
    let published;
    try {
      published = await proposals.getPublishedDocument({ actor, documentId });
    } catch (error) {
      throw notFound(error) ? refusal : error;
    }
    const { document, publication, snapshot } = published;
    // An Image asset read only as its publication stays refused (DG-145):
    // its etag goes only to a person who may read its head (imageHead).
    if (document.kind !== DOCUMENT_KIND) throw wrongKind(document.kind);
    // The publication route names the revision's own pins "approved".
    const resolved = await references.publicationReferences({
      actor,
      publicationId: publication.id,
      view: view === "pinned" ? "approved" : "live",
    });
    return {
      source: "publication",
      document,
      publication,
      revision: { id: publication.revisionId },
      publicationId: publication.id,
      markdown: snapshot.root.yaml,
      references: resolved,
      ...addresses(documentId, document.kind),
    };
  }

  /**
   * DG-145: document_read of an Image asset whose head the person may read
   * (`value` and `etag` from that read): the document, its etag and its
   * publication, so diagram_rename, diagram_trash and history_restore can be
   * called on it. Nothing of its text: no descriptor, revision or references
   * (an Image asset pins nothing, so `view` changes nothing and is ignored).
   * A `revisionId` is refused with the Image asset refusal before that
   * revision is read, so the answer says nothing about the revision.
   */
  function imageHead(args, value, etag) {
    if (args.revisionId !== undefined) throw wrongKind(value.kind);
    // The page in the Atlas web app; an Image asset has no drawing to open.
    const { viewUrl } = addresses(value.id, value.kind);
    return {
      source: "head",
      document: value,
      etag,
      publicationId: value.publicationId ?? null,
      ...(viewUrl === undefined ? {} : { viewUrl }),
    };
  }

  async function partsOf(actor, args, want) {
    const read = await referencedText(actor, args.documentId);
    const parts = [];
    let truncated = false;
    const needle = args.query?.toLowerCase();
    const push = (part) => {
      if (
        needle &&
        ![part.title, part.id].some(
          (value) =>
            typeof value === "string" && value.toLowerCase().includes(needle),
        )
      )
        return true;
      if (parts.length >= PARTS_LIMIT) {
        truncated = true;
        return false;
      }
      parts.push(part);
      return true;
    };
    const notes = [];
    const { documentId, kind } = read;
    const title = plainLabel(read.title);
    if (kind === DOCUMENT_KIND) {
      if (want === "any" || want === "include") {
        const directive = wsDirective("include", documentId);
        if (directive) push({ type: "document", title, directive });
      }
      const unnamed = markdownParts(
        read.text,
        read.headText ?? read.text,
        documentId,
        want,
        push,
      );
      if (unnamed > 0)
        notes.push(
          `${unnamed} heading(s) have no {#id} yet and cannot be included as a section.`,
        );
      if (!["any", "include", "section"].includes(want))
        notes.push(
          'This is a Markdown document: its parts are sections (kind "section") and attached images.',
        );
    } else if (kind === "diagram" || kind === "component") {
      if (want === "any" || want === "diagram") {
        const directive = wsDirective("diagram", documentId);
        if (directive) push({ type: "diagram", title, directive });
      }
      // DG-443: a diagram's YAML holds its write bounds (YAML_WRITE_LIMITS) before any
      // parser reads it; one stored before them may be past one, and the note names it.
      const bound = yamlWriteProblem(read.text);
      let value;
      if (bound === null)
        try {
          const parsed = safeYaml(read.text);
          if (parsed.ok && isRecord(parsed.value)) value = parsed.value;
        } catch (error) {
          if (error?.name !== "StoreError") throw error;
        }
      if (value === undefined)
        notes.push(
          `The diagram's steps and elements could not be listed: its YAML does not read as plain data within the server's bounds.${
            bound === null ? "" : ` ${bound.message}`
          }`,
        );
      else {
        if (
          (want === "any" || want === "story") &&
          isRecord(value.story) &&
          Array.isArray(value.story.steps)
        ) {
          const directive = wsDirective("story", documentId);
          if (directive) push({ type: "story", title, directive });
        }
        diagramParts(value, documentId, want, push);
      }
      if (["include", "section", "catalog"].includes(want))
        notes.push(
          'A diagram has no sections; kind "diagram", "story" or "element" lists its parts.',
        );
    } else if (kind === IMAGE_KIND)
      notes.push(
        'An Image asset has no parts: kind "image" lists it with its Markdown image.',
      );
    else if (kind === PROJECT_KIND) {
      // DG-261: a project file is one part, its own card.
      if (want === "any" || want === "project") {
        const directive = wsDirective("project", documentId);
        if (directive) push({ type: "project", title, directive });
      } else
        notes.push(
          'A project file has no other parts: kind "project" lists it with its ::project directive.',
        );
    } else if (kind === PRODUCT_KIND) {
      // DG-258: a product file is one part, its own card.
      if (want === "any" || want === "product") {
        const directive = wsDirective("product", documentId);
        if (directive) push({ type: "product", title, directive });
      } else
        notes.push(
          'A product file has no other parts: kind "product" lists it with its ::product directive.',
        );
    } else if (assetKind(kind)?.format === "story" && assetKind(kind).fragments)
      storyParts(kind, read.text, want, push, notes);
    else notes.push("This kind of item has no parts a document can reference.");
    return {
      document: {
        id: documentId,
        kind,
        title,
        revisionId: read.revisionId,
        publicationId: read.publicationId,
        source: read.source,
      },
      parts,
      truncated,
      ...(notes.length ? { notes } : {}),
    };
  }

  /** One page of a sealed listing (search, mine, library) as the route pages it. */
  const sealedPage = (actor, purpose, filters, cursor, limit, list) =>
    paginate({
      actor,
      reads: purpose === "documents.list" ? reads : proposals,
      purpose,
      filters,
      query: { cursor, limit },
      list,
    });

  /**
   * DG-331: a find search page for a query. Two streams feed every page:
   * the documents (the app's full-text search, the kinds `want` takes and
   * the `folderId` tree selected in its candidate query) and the matching
   * catalog entries (in memory, by name; none with a folder). While both
   * run, the catalog takes up to half of a page (at most as many as
   * match), the documents the rest, so page one holds catalog entries
   * whenever any match and `limit` is at least 2; room the documents leave
   * is filled from the catalog. The page is sorted by rank (`documentRank`,
   * `catalogRank`).
   *
   * The document stream has two phases, as the web app's search (DG-284,
   * Q7): first the title pass (`titleOnly`: every document whose title
   * holds every word), then the whole search without those
   * (`withoutTitleHits`, left out in the search itself, so its pages are
   * not spent on them), so a title hit always comes before every body hit
   * and no document comes twice. Neither searches comments
   * (`withoutComments`): find returns no comment threads. When the title
   * pass ends on a page that holds title hits, the page ends there and its
   * cursor continues into the whole search (which would otherwise load
   * those documents again in the same call only to leave them out); when
   * it ends on a page without any, the whole search fills that page in
   * the same call. A document page that
   * comes back empty while more may follow (its scan stopped at a read
   * budget) is followed at once, at most FOLLOW_EMPTY more times per page,
   * so a page is empty with a cursor only after that many empty scans.
   * `indexed` is false when a document search on this page ran without the
   * search index (the full-scan fallback).
   *
   * The cursor is `search.<binding>.<limit>~<documents>~<catalog>~<hits>`:
   * `<documents>` the phase (`t` title, `f` whole) and the search route's
   * sealed cursor (empty: that phase's first page), or `-` (done),
   * `<catalog>` `<revision>-<offset>` as catalog_read pages it or `-`, and
   * `<hits>` the title hits returned so far (comma-separated IDs, at most
   * TITLE_HITS_CARRIED, `*` past it, empty for none): the whole search
   * leaves them out in its candidate query (`excludeIds`), so it does not
   * load them again only to drop them. Leaving out by the IDs returned (not
   * by a title predicate) never drops a document the title pass did not
   * return, such as one whose readable published title differs from its
   * head title.
   */
  async function rankedPage(
    actor,
    args,
    want,
    query,
    kinds,
    withCatalog,
    folderId,
  ) {
    const binding = bindingOf(want, query, folderId);
    let limit = args.limit ?? SEARCH_LIMIT;
    let docState = kinds.length ? "t" : DONE;
    let catState = withCatalog ? "" : DONE;
    // The title hits returned so far; null past TITLE_HITS_CARRIED.
    let carried = [];
    if (args.cursor) {
      const { payload } = decodeCursor(args.cursor, binding, ["search"]);
      const parts = payload.split("~");
      if (
        parts.length !== 4 ||
        !/^[1-9][0-9]?$/.test(parts[0]) ||
        Number(parts[0]) > SEARCH_MAX_LIMIT ||
        !(parts[1] === DONE || /^[tf]/.test(parts[1])) ||
        (parts[1] !== DONE && !kinds.length) ||
        !(
          parts[2] === DONE ||
          (withCatalog && /^[a-f0-9]{64}-\d{1,8}$/.test(parts[2]))
        ) ||
        (parts[1] === DONE && parts[2] === DONE)
      )
        throw new CursorError();
      if (parts[1] === DONE && parts[3] !== "") throw new CursorError();
      if (parts[3] === CARRIED_OVERFLOW) carried = null;
      else if (parts[3]) {
        carried = parts[3].split(",");
        if (
          carried.length > TITLE_HITS_CARRIED ||
          new Set(carried).size !== carried.length ||
          carried.some((id) => !UUID.test(id))
        )
          throw new CursorError();
      }
      // A continuation keeps the page size its cursor was issued with.
      if (args.limit !== undefined && args.limit !== Number(parts[0]))
        throw new CursorError();
      limit = Number(parts[0]);
      [, docState, catState] = parts;
    }
    // The catalog entries this page may take from, by name.
    let matches = [];
    let revision;
    if (catState !== DONE) {
      let offset = 0;
      if (catState) {
        const dash = catState.indexOf("-");
        offset = Number(catState.slice(dash + 1));
        if (!REVISION_HASH.test(catState.slice(0, dash)))
          throw new CursorError();
      }
      // DG-129: the person's own catalog view, as catalog_read reads it.
      const result = await catalog.readAll({ actor, scope: "mine" });
      const entries = [...(result?.entries ?? [])].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      revision = createHash("sha256")
        .update(JSON.stringify(entries))
        .digest("hex");
      if (catState && catState.slice(0, catState.indexOf("-")) !== revision)
        throw conflict();
      const needle = query.toLowerCase();
      for (let at = offset; at < entries.length; at++)
        if (catalogMatches(entries[at], needle))
          matches.push({
            at,
            entry: entries[at],
            rank: catalogRank(entries[at], needle),
          });
    }
    const ranked = [];
    const seen = new Set();
    let indexed;
    if (docState !== DONE) {
      if (typeof proposals.searchDocuments !== "function")
        throw new StoreError("unavailable");
      // The documents' share of a page.
      const share = Math.max(
        1,
        limit - Math.min(matches.length, Math.floor(limit / 2)),
      );
      let phase = docState[0];
      let cursor = docState.slice(1) || undefined;
      for (let follows = 0; ;) {
        const titlePass = phase === "t";
        const filters = {
          query,
          kinds,
          ...(titlePass
            ? { titleOnly: true }
            : {
                withoutTitleHits: true,
                ...(carried?.length ? { excludeIds: [...carried] } : {}),
              }),
          ...(folderId ? { withinFolderId: folderId } : {}),
          folderPaths: true,
          withoutComments: true,
        };
        const paths = {};
        const page = await sealedPage(
          actor,
          "documents.search",
          filters,
          cursor,
          // A continuation keeps its sealed size; a phase's first page
          // takes the documents' room on this page.
          cursor ? undefined : Math.max(1, share - ranked.length),
          async ({ position, limit: n }) => {
            const found = await proposals.searchDocuments({
              actor,
              filters,
              position,
              limit: n,
            });
            if (found?.indexed === false) indexed = false;
            else if (found?.indexed === true && indexed === undefined)
              indexed = true;
            if (found?.folderPaths && typeof found.folderPaths === "object")
              Object.assign(paths, found.folderPaths);
            return found;
          },
        );
        for (const hit of page.items ?? []) {
          // The title pass keeps the title hits; the whole search leaves
          // them out (in the search itself), as the title pass returned them.
          if ((hit?.titleMatch === true) !== titlePass) continue;
          const item = documentItem(hit, want, kinds, seen, paths);
          if (!item) continue;
          ranked.push({ item, rank: documentRank(hit, query) });
          if (titlePass && carried)
            carried =
              carried.length < TITLE_HITS_CARRIED
                ? [...carried, item.id]
                : null;
        }
        cursor = page.nextCursor ?? undefined;
        if (!cursor && titlePass) {
          // The title pass is done. A page that holds title hits ends here,
          // its cursor continuing into the whole search: that search would
          // load those same documents again only to leave them out. A page
          // without any starts the whole search in the same call.
          phase = "f";
          if (ranked.length > 0) break;
          continue;
        }
        if (!cursor) {
          phase = DONE;
          break;
        }
        if (ranked.length > 0 || matches.length > 0 || follows >= FOLLOW_EMPTY)
          break;
        follows++;
      }
      docState = phase === DONE ? DONE : `${phase}${cursor ?? ""}`;
    }
    if (catState !== DONE) {
      const room = Math.max(0, limit - ranked.length);
      const taken = matches.slice(0, room);
      for (const { entry, rank } of taken)
        ranked.push({ item: catalogItem(entry), rank });
      const rest = matches.slice(taken.length);
      catState = rest.length ? `${revision}-${rest[0].at}` : DONE;
    }
    // Stable: equal ranks keep documents (title pass first, then by id)
    // before catalog entries (by name).
    ranked.sort((a, b) => a.rank - b.rank);
    const nextCursor =
      docState === DONE && catState === DONE
        ? null
        : encodeCursor(
            "search",
            binding,
            `${limit}~${docState}~${catState}~${
              docState === DONE
                ? ""
                : carried === null
                  ? CARRIED_OVERFLOW
                  : carried.join(",")
            }`,
          );
    return {
      items: ranked.map(({ item }) => item),
      nextCursor,
      ...(indexed === false ? { indexed: false } : {}),
    };
  }

  /**
   * A listed or found document as a find item, once per id: its id, kind,
   * title, folder (`folderId` and, from a search, its display path) and
   * the reference and directive that insert it.
   */
  function documentItem(hit, want, kinds, seen, paths = {}) {
    const { id, title, kind } = hit ?? {};
    if (typeof id !== "string" || !UUID.test(id) || seen.has(id)) return null;
    if (!kinds.includes(kind)) return null;
    seen.add(id);
    const label = plainLabel(title);
    const directive = itemDirective(kind, id, want, label);
    const folderId =
      typeof hit.folderId === "string" && UUID.test(hit.folderId)
        ? hit.folderId
        : null;
    const folderPath =
      folderId !== null && typeof paths[folderId] === "string"
        ? plainLabel(paths[folderId], "", PATH_MAX)
        : undefined;
    return {
      source: "ws",
      id,
      kind,
      title: label,
      folderId,
      ...(folderPath ? { folderPath } : {}),
      reference: `ws/${id}`,
      ...(directive ? { directive } : {}),
    };
  }

  async function searchPage(actor, args, want) {
    const query =
      args.query === undefined ? undefined : searchQuery(args.query);
    const folderId = args.folder;
    // Catalog entries are not in folders: a folder takes documents only.
    if (folderId !== undefined && (want === "catalog" || query === undefined))
      throw new ToolArgumentError([
        want === "catalog"
          ? "folder: catalog entries are not in folders; leave folder out with kind catalog."
          : "folder: give a query too; document_list lists one folder's documents.",
      ]);
    const kinds = documentKindsFor(want);
    const withCatalog =
      (want === "any" || want === "catalog") &&
      folderId === undefined &&
      catalog;
    if (folderId !== undefined)
      // An unknown folder or one the person may not read: not-found, as
      // folder_get answers it.
      await reads.getFolder({ actor, folderId });
    if (query !== undefined)
      return rankedPage(
        actor,
        args,
        want,
        query,
        kinds,
        Boolean(withCatalog),
        folderId,
      );
    // Without a query: the person's documents, the library, the catalog.
    const phases = [
      ...(kinds.length ? ["mine", "library"] : []),
      ...(withCatalog ? ["catalog"] : []),
    ];
    const binding = bindingOf(want, query);
    const limit = args.limit ?? SEARCH_LIMIT;
    let { phase, payload } = args.cursor
      ? decodeCursor(args.cursor, binding, phases)
      : { phase: phases[0], payload: "" };
    const items = [];
    const seen = new Set();
    const add = (listed) => {
      const item = documentItem(listed, want, kinds, seen);
      if (item) items.push(item);
    };
    let nextCursor = null;
    if (phase !== undefined && phase !== "catalog") {
      // A continuation keeps the page size its cursor was issued with.
      let cursor = payload || undefined;
      let size = cursor ? args.limit : limit;
      // DG-331: a page the read budget left empty is followed at once.
      for (let round = 0; ; round++) {
        let page;
        if (phase === "mine") {
          const filters = { view: "mine", folderId: null };
          page = await sealedPage(
            actor,
            "documents.list",
            filters,
            cursor,
            size,
            ({ position, limit: n }) =>
              reads.listDocuments({ actor, ...filters, position, limit: n }),
          );
        } else {
          const filters = {};
          page = await sealedPage(
            actor,
            "library.list",
            filters,
            cursor,
            size,
            ({ position, limit: n }) =>
              proposals.listLibrary({ actor, filters, position, limit: n }),
          );
        }
        for (const item of page.items ?? []) add(item);
        if (items.length === 0 && page.nextCursor && round < FOLLOW_EMPTY) {
          cursor = page.nextCursor;
          size = undefined;
          continue;
        }
        const following = phases[phases.indexOf(phase) + 1];
        if (page.nextCursor)
          nextCursor = encodeCursor(phase, binding, page.nextCursor);
        else if (following === "catalog" && items.length < limit) {
          phase = "catalog";
          payload = "";
        } else if (following) nextCursor = encodeCursor(following, binding);
        break;
      }
      if (phase !== "catalog") return { items, nextCursor };
    }
    if (phase === "catalog") {
      let revision,
        offset = 0;
      if (payload) {
        const dash = payload.indexOf("-");
        revision = payload.slice(0, dash);
        offset = Number(payload.slice(dash + 1));
        if (
          dash < 0 ||
          !REVISION_HASH.test(revision) ||
          !/^\d{1,8}$/.test(payload.slice(dash + 1))
        )
          throw new CursorError();
      }
      // DG-129: the person's own catalog view, as catalog_read reads it.
      const result = await catalog.readAll({ actor, scope: "mine" });
      const entries = [...(result?.entries ?? [])].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      const current = createHash("sha256")
        .update(JSON.stringify(entries))
        .digest("hex");
      if (revision !== undefined && revision !== current) throw conflict();
      const needle = query?.toLowerCase();
      const room = Math.max(1, limit - items.length);
      let at = offset;
      let taken = 0;
      for (; at < entries.length && taken < room; at++)
        if (catalogMatches(entries[at], needle)) {
          items.push(catalogItem(entries[at]));
          taken++;
        }
      // Past the last match the next page would be empty: stop there.
      let more = false;
      for (let next = at; next < entries.length; next++)
        if (catalogMatches(entries[next], needle)) {
          more = true;
          break;
        }
      nextCursor = more
        ? encodeCursor("catalog", binding, `${current}-${at}`)
        : null;
    }
    return { items, nextCursor };
  }

  return [
    tool({
      name: "document_read",
      whenNot: "a diagram; use diagram_read.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result:
        "`{source, document, etag?, revision, publicationId, markdown, references, publication?, viewUrl?}`; an Image asset `{source, document, etag, publicationId, viewUrl?}`",
      operation:
        "`getDocument`, `getRevision`, `revisionReferences`; a person who may read only the current publication: `getPublishedDocument`, `publicationReferences`",
      example: { documentId: "00000000-0000-4000-8000-000000000016" },
      title: "Read document",
      description: `Read a Markdown document (kind "doc"). Returns markdown (the exact stored text, front matter included), the document (title, folder, kind, visibility, headRevisionId, publicationId), publicationId (its current publication, or null), revision (the metadata of the revision read: id), source and references: every ws/ embed directive of that revision resolved for you, each with its directive index, name, the reference as written and a status (published, draft, withdrawn, restricted, cycle, too-deep, over-budget); only published, draft and withdrawn parts carry a target (documentId, kind, title, revisionId, publicationId), and a restricted part says nothing about the item. view "live" (default) shows each part's current publication (or, for a part you may author, its head); "pinned" shows exactly the revision's own pins. source "head": you may read the document itself; the result also carries its etag, and revisionId reads that historical revision instead of the head. source "publication": you may read only its current publication (as published_read does), which the result reads instead (with publication; no etag; its references view is "live" or "approved", the pins sealed at approval, for pinned).${
        addresses("", DOCUMENT_KIND).viewUrl !== undefined
          ? " It also returns viewUrl, the document in the Atlas web app."
          : ""
      } A diagram or component is refused (read it with diagram_read or published_read). An Image asset (kind "image") whose head you may read gives only source, document, etag, publicationId and viewUrl (with the web address), no text (revisionId is refused), for diagram_rename, diagram_trash and history_restore; read only as a publication, it is refused. A project file (kind "project") answers the same way; project_get reads it.`,
      properties: {
        documentId: uuid("Document ID of a Markdown document."),
        revisionId: uuid("A historical revision to read instead of the head."),
        view: {
          type: "string",
          enum: ["live", "pinned"],
          description:
            'How parts resolve: "live" (default) or "pinned" (the revision\'s own pins).',
        },
      },
      required: ["documentId"],
      cost: 3,
      run: async ({ actor, args }) => {
        const { documentId } = args;
        const view = args.view ?? "live";
        let head;
        try {
          head = await reads.getDocument({ actor, documentId });
        } catch (error) {
          // A person who may read only the current publication (a reader
          // role) reads that, as published_read and the publication's
          // reference route do. Anything else keeps the head's answer, so
          // an unknown and an unreadable document stay one not-found.
          if (args.revisionId !== undefined || !notFound(error)) throw error;
          return publishedDocument(actor, documentId, view, error);
        }
        const { value, etag } = head;
        // DG-260: a project file answers as an Image asset does; DG-256
        // (RS-22 contract §11): so does a product file.
        if (
          value.kind === IMAGE_KIND ||
          value.kind === PROJECT_KIND ||
          value.kind === PRODUCT_KIND
        )
          return imageHead(args, value, etag);
        if (value.kind !== DOCUMENT_KIND) throw wrongKind(value.kind);
        const revisionId = args.revisionId ?? value.headRevisionId;
        const { yaml: markdown, ...revision } = await reads.getRevision({
          actor,
          documentId,
          revisionId,
        });
        const resolved = await references.revisionReferences({
          actor,
          documentId,
          revisionId,
          view,
        });
        return {
          source: "head",
          document: value,
          etag,
          revision,
          publicationId: value.publicationId ?? null,
          markdown,
          references: resolved,
          ...addresses(documentId, value.kind),
        };
      },
    }),
    findFacade({
      catalog,
      maxBodyBytes: readBodyBytes,
      search: (actor, args) => searchPage(actor, args, args.kind ?? "any"),
      parts: (actor, args) => {
        const query =
          args.query === undefined ? undefined : searchQuery(args.query);
        return partsOf(actor, { ...args, query }, args.kind ?? "any");
      },
    }),
  ];
}

/** DG-331: find's items, as its output schema states them. */
const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] };
const FIND_ITEM = {
  type: "object",
  properties: {
    source: { enum: ["ws", "catalog"] },
    id: { type: "string" },
    kind: { type: "string" },
    title: { type: "string" },
    folderId: NULLABLE_STRING,
    folderPath: { type: "string" },
    reference: { type: "string" },
    directive: { type: "string" },
  },
  required: ["source", "id", "kind", "title", "reference"],
};
const FIND_PART = {
  type: "object",
  properties: {
    type: { type: "string" },
    id: { type: "string" },
    title: { type: "string" },
    level: { type: "integer" },
    directive: { type: "string" },
    note: { type: "string" },
  },
  required: ["type"],
};
const FIND_QUERY = {
  type: "string",
  minLength: 1,
  maxLength: QUERY_MAX,
  pattern: "\\S",
  description: `Words to find (at most ${QUERY_MAX_WORDS}): search matches titles, headings, element names and body text; parts keeps the parts whose title or id contains it; catalog matches a product name, alias or tag.`,
};
const FIND_KIND = {
  type: "string",
  enum: WANTS,
  description:
    'What to find, by the directive you want to write; default "any". diagram, story, element: diagrams and components; include, section: Markdown documents; image: Image assets; project, product: their files; catalog: catalog entries only.',
};
const FIND_LIMIT = {
  type: "integer",
  minimum: 1,
  maximum: SEARCH_MAX_LIMIT,
  description: `Items per page (search) or results (catalog), default ${SEARCH_LIMIT}, at most ${SEARCH_MAX_LIMIT}.`,
};
const SAMPLE_ID = "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f";

/**
 * DG-331: the `find` facade (docs/managed-mcp.md, Facade convention), the
 * one tool that finds what a person may read and what a document or a
 * diagram can reference. It replaces reference_search (verbs search and
 * parts) and catalog_search (verb catalog), removed with the contract's
 * major bump (owner decision 2026-11-11). Every verb reads and weighs 1.
 * `search` and `parts` run through the routes' read adapters (`search`,
 * `parts`: the closures of readTools), `catalog` through the catalog
 * services in the person's own view; nothing here authorizes.
 */
function findFacade({ catalog, maxBodyBytes, search, parts }) {
  return facade({
    name: "find",
    whenNot: "listing one folder; use document_list.",
    result:
      "`search`: `{verb, items, nextCursor, indexed?}`; `parts`: `{verb, document, parts, truncated, notes?}`; `catalog`: `{verb, results}`",
    operation:
      "`search`: `searchDocuments`, `listDocuments`, `listLibrary`, `getFolder`, the catalog's `readAll`; `parts`: `getPublishedDocument`, `getDocument`, `getRevision`; `catalog`: the local mode's catalog search, over `GET /api/catalog/all?scope=mine`",
    title: "Find documents, parts and catalog entries",
    group: "core",
    summary:
      "Find anything you may read (diagrams, Markdown documents, stories, Image assets, project and product files, catalog entries) by title, heading or body words, ranked best first, each with its folder, its reference and the ready directive to write. Start here to find a named diagram or document.",
    mapError: searchError,
    maxBodyBytes,
    verbs: {
      search: {
        hint: "read",
        summary: `Ranked results for query: the documents whose current text you may read and the catalog entries of your catalog view (name, label, aliases, tags), both on page one: first every document whose title holds every word (the title pass), then an exact title or name, a title, label or alias, a heading or other named part, body text. Items are {source ("ws" or "catalog"), id (a document id or a catalog name), kind, title, folderId and folderPath (a document's folder as you see it), reference (ws/<id> or catalog/<name>), directive (a line to put alone in a Markdown document; an element needs parts first; an Image asset's is its Markdown image)}. kind narrows the result in the search itself; folder (a folder id) keeps the documents in that folder or below it and leaves the catalog out. Follow nextCursor with the same query, kind and folder; indexed false: the search ran without its index (slower, same matches). Without query: your own documents, then the library, then the catalog. Titles are plain text, at most ${LABEL_MAX} characters.`,
        properties: {
          query: FIND_QUERY,
          kind: FIND_KIND,
          folder: uuid(
            "A folder id (workspace_tree, document_list or a find result's folderId): only documents in it or in a folder below it. Needs query.",
          ),
          limit: FIND_LIMIT,
          cursor: {
            type: "string",
            minLength: 1,
            maxLength: 4400,
            description:
              "nextCursor of the previous page, with the same query, kind and folder.",
          },
        },
        example: { query: "payments flow", kind: "diagram" },
        errors: [
          "invalid-request",
          "invalid-cursor",
          "not-found",
          "conflict",
          "read-budget",
          "limit-reached",
          "timed-out",
          "service-unavailable",
        ],
        output: {
          type: "object",
          properties: {
            items: { type: "array", items: FIND_ITEM },
            nextCursor: NULLABLE_STRING,
            indexed: { const: false },
          },
          required: ["items", "nextCursor"],
        },
        run: ({ actor, args }) => search(actor, args),
      },
      parts: {
        hint: "read",
        summary: `The parts of document documentId a reference names, in the version a reference pins (its current publication you may read, else its head): a diagram's or component's story steps and elements, a Markdown document's sections (headings with {#id}) and attached images, a project or product file's own card, a story's slides, scenes, sections and routes (kind any; ids only, no directive). Each part is {type, id, title, directive or note}. kind narrows the parts as in search; query keeps the parts whose title or id contains it. At most ${PARTS_LIMIT}, truncated true beyond.`,
        properties: {
          documentId: uuid("The document whose parts to list."),
          kind: FIND_KIND,
          query: FIND_QUERY,
        },
        required: ["documentId"],
        example: { documentId: SAMPLE_ID, kind: "section" },
        errors: [
          "invalid-request",
          "not-found",
          "read-budget",
          "limit-reached",
          "timed-out",
          "service-unavailable",
        ],
        output: {
          type: "object",
          properties: {
            document: {
              type: "object",
              properties: {
                id: { type: "string" },
                kind: { type: "string" },
                title: { type: "string" },
                revisionId: NULLABLE_STRING,
                publicationId: NULLABLE_STRING,
                source: { enum: ["head", "publication"] },
              },
              required: ["id", "kind", "title"],
            },
            parts: { type: "array", items: FIND_PART },
            truncated: { type: "boolean" },
            notes: { type: "array", items: { type: "string" } },
          },
          required: ["document", "parts", "truncated"],
        },
        run: ({ actor, args }) => parts(actor, args),
      },
      catalog: {
        hint: "read",
        summary:
          "Catalog entries for diagram YAML: icons and parts by product name, alias or tag (case-insensitive substring), from the catalog as you see it (the Public catalog, the catalog files shared with you, your own Personal catalog files on top). Use a result's name as a node's ref: catalog/<name> (title, icon, type, subtitle and badges come with it); a lucide/* result is a glyph: use it as icon: on a custom node. Without query, every entry (narrow it with vendor or usableIn). usableIn (a diagram kind) keeps the entries placeable in that kind plus those naming no kinds. vendor keeps one vendor. Design pieces (vendor \"design\": streaks, data lines, swooshes) are never nodes: place one in a document with its place directive; usableIn leaves them out. Results are {name, label, description?, kind?, tags?, icon, part?} or a design piece {name, label, description, family, anchor, size, bleed, tone, src, place}.",
        properties: {
          query: FIND_QUERY,
          vendor: VENDOR,
          usableIn: {
            type: "string",
            enum: DIAGRAM_KINDS,
            description:
              "A diagram kind. Keeps entries usable in that kind, plus entries that declare no usableIn (usable in every kind).",
          },
          limit: FIND_LIMIT,
        },
        example: { query: "lambda", usableIn: "architecture" },
        errors: [
          "invalid-request",
          "forbidden",
          "timed-out",
          "service-unavailable",
        ],
        output: {
          type: "object",
          properties: {
            results: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  label: { type: "string" },
                },
                required: ["name"],
              },
            },
            truncated: {
              type: "boolean",
              description:
                "More match than limit returned: narrow the query or raise limit.",
            },
          },
          required: ["results", "truncated"],
        },
        mapError: catalogError,
        run: ({ actor, args }) => {
          if (!catalog) throw new StoreError("unavailable");
          return catalogSearch({ catalog, actor, args });
        },
      },
    },
  });
}

/** Every DG-144 tool module, in tool-list order; each step adds one entry. */
const TOOL_GROUPS = Object.freeze([
  readTools,
  flattenTools,
  documentWriteTools,
]);
