import { brandAnswer, brandCase } from "../http.mjs";
import { domainError, withRule } from "../routes/domain.mjs";
import { publicError } from "../routes/transport.mjs";
import { limitReasonOf } from "../store-errors.mjs";

/**
 * Tool results and tool errors of the hosted MCP endpoint (DG-82).
 *
 * A failing tool answers a normal `tools/call` result with `isError: true`
 * whose text is the compact JSON `{error, code, requestId[, hint][, ...]}`.
 * `code` and `error` are exactly what the equivalent HTTP route answers: the
 * tool passes the service failure through that route's own error mapper
 * (`domainError`, `writeError`, `createFolderError`, `deleteFolderError`,
 * `previewError` or `adminError`) and then `publicError`. Unknown failures become
 * `service-unavailable` without detail. A tool may add advice the person
 * could read anyway (`issues`, `diagnostics`, a specific `hint`); it never
 * changes `code` or `error`. DG-332: the one exception is the read budget,
 * which the HTTP route answers as 429 `capacity-exceeded` and a tool as
 * `read-budget` (see READ_BUDGET), so `capacity-exceeded` stays the
 * endpoint limiter's alone; image_create's download limits answer
 * `image-download-limited` (image-tools.mjs, a tool without an HTTP twin).
 */

/**
 * DG-343: the advice of a named refusal rule (store-errors.mjs
 * REFUSAL_RULES). A tool error carrying `rule` names it in its `hint` too, so
 * a client reading only the text learns which rule the call met; the rule
 * names are code constants, never user data.
 */
export const RULE_HINTS = Object.freeze({
  "public-projects-only":
    "Refused by rule public-projects-only: the top of Public/Projects takes only a project. Put this document inside a project's folder (workspace_tree lists them), or create a project there with project_create.",
  "revision-already-proposed":
    "Refused by rule revision-already-proposed: this revision is already in a pending proposal (proposal_list status submitted). Wait for its decision, or save a new revision and propose that one.",
  "title-too-long":
    "Refused by rule title-too-long: the title this would publish under (the document's, or for a change to a Public document, that document's) is longer than Atlas allows (512 characters or 2048 bytes). Rename that document with diagram_rename to at most 512 characters (or ask its owner to), then propose again.",
  "whiteboard-combine":
    "Refused by rule whiteboard-combine: a whiteboard proposal made from an older publication is not reconciled here. Its author combines it with the published board in Atlas (the proposal's Combine with the published board, which proposes the combination again); an assistant cannot.",
  "design-package-member":
    "Refused by rule design-package-member: this design belongs to a theme package and is published with it. Propose the package's draft instead: design draft with the packageId answers it, and it carries your draft of this design.",
  "folder-design-system-public":
    "Refused by rule folder-design-system-public: this workspace does not allow folder design systems in Public (an administrator's brand setting). A design system cannot be started in a Public folder, a Public folder cannot name one from outside the Design area, and neither an asset drawn with a folder's design system nor a folder that names one can go to Public, by proposal, publication or move. Start the system in a Personal or team folder, remove the folder's design system, or change the asset: brandRefusal (when present) names it, its design system and the colour values in its text (colourValues). When brandRefusal.redraw is true, proposal_submit with redraw: true publishes a copy redrawn with the official design and leaves the asset as it is; ask the person first. Else name a design of the official system in its front matter, replace each colour value with a colour role of the design, and propose again. Or leave it out of Public and share it with people instead, which this rule never refuses.",
  "off-brand-public":
    "Refused by rule off-brand-public: an asset is off brand (brand: off in its front matter) and this workspace does not allow off-brand assets in Public (an administrator's brand setting), by proposal, publication or move. brandRefusal (when present) names the asset and the colour values in its text (colourValues). When brandRefusal.redraw is true, proposal_submit with redraw: true publishes a copy redrawn with the official design and leaves the asset as it is; ask the person first. Else remove brand: off from its front matter, replace each colour value with a colour role of the design, and propose again; for a move, what is published counts, so publish the corrected asset first. Or leave it out of Public and share it with people instead, which this rule never refuses.",
  "brand-colours-left":
    'Refused by rule brand-colours-left: the text you sent puts an off-brand diagram or story back on brand while custom colours are left in it, so nothing was saved. brandColours.values lists them (more: true says there are others). Replace each one with a colour of the design, then save again without brand: off; or keep brand: off. In a diagram they stand in fill and titleFill: write a fill name. In a story they stand in a style, color, bgcolor, fill, stroke or *-color attribute of the text or of the waiting screen: take it out and use a class of the design (story verb contract, sections ["classes"]); or in a top-level value of the front matter, where a number such as #1234 counts too: reword it.',
  "brand-line-invalid":
    "Refused by rule brand-line-invalid: the brand line says neither on nor off, so nothing was saved; error names what stands there. Write brand: off or brand: on, in lower case at the top level (a story or document: in the front matter), or remove the line.",
  "public-move-refused":
    "Refused by rule public-move-refused: something in what you move may not go to Public (this workspace's brand settings, or a brand line that cannot be read), and you may not read it, so Atlas does not say what it is. This item was not moved. Move the parts you know one by one, or ask an administrator.",
  "public-move-trashed":
    "Refused by rule public-move-trashed: the folder you move holds something in the Trash that may not go to Public (this workspace's brand settings, or a brand line that cannot be read), and it would move along. The folder was not moved. brandRefusal.documentId (when present) names the item. Restore that item, then move it somewhere else, or correct it and publish it again (what is published counts, not a saved draft); for a folder in the Trash whose design system setting is the reason, restore it and remove or change that setting. Then try the move again.",
  "folder-design-system-in-place":
    "Refused by rule folder-design-system-in-place: this design system lives in a folder and has no private draft. Its owner and editors change the package and its designs where they lie (their documentIds) and publish it with design verb publish and the packageId.",
  "import-unconfirmed":
    "Refused by rule import-unconfirmed: this design system still has imported values marked check this (design read without part lists them as checks). A person confirms them in Atlas on the design system's page; an assistant cannot. Then propose or publish it.",
  "import-checks-confirm-only":
    "Refused by rule import-checks-confirm-only: the checks list of a theme package changes only when a person confirms a mark in Atlas. Write the package text with its checks list as it was; every other change is taken.",
  "import-format-unavailable":
    "Refused by rule import-format-unavailable: this server cannot read that kind of file yet. Import a DESIGN.md text (format design-md) or a design tokens JSON text (format tokens-json) instead.",
});

/** Invalid tool arguments; `issues` are bounded, value-free messages. */
export class ToolArgumentError extends Error {
  constructor(issues = []) {
    super("Invalid request.");
    this.name = "ToolArgumentError";
    this.issues = issues;
  }
}

/**
 * DG-144 (owner decision 2026-10-16, extending D32): an AI client reads,
 * creates, writes and validates a Markdown document (kind `doc`) with the
 * document tools, and renames, moves, trashes, restores and proposes it for
 * publication with the tools that do so for diagrams. Every other tool that
 * would change, compose, compile, render, link or publish one refuses it and
 * names the tool to use instead. A document's proposal or publication is
 * reviewed, approved, rejected, sent back or withdrawn only by a person in
 * Atlas, never through MCP.
 */

/** `instead` for the proposal decisions: a person decides in Atlas. */
export const PERSON_DECIDES = "person";
/** The refusal of every proposal decision on a document. */
export const PUBLICATION_DECISION_REFUSAL =
  "A person approves, rejects or withdraws a document's publication in Atlas.";
/** The refusal's `hint` for a proposal decision. */
export const PUBLICATION_DECISION_HINT =
  "Only a person reviews, approves, rejects, requests changes on or withdraws a document's proposal, in Atlas. proposal_get and proposal_list show its status.";
/** The refusal's `hint` for every other refused tool: what a client can do. */
export const DOCUMENT_HINT =
  'A document (kind "doc") is Markdown, not a diagram. document_read reads it, document_read_flattened reads it with its parts as text, document_validate checks a text, document_write and template_fields change it and document_create makes one; diagram_rename, diagram_move, diagram_trash, deleted_restore, history_restore and proposal_submit take it too.';
/**
 * DG-145: `instead` for an Image asset (kind `image`). No tool reads or
 * writes its descriptor as a diagram or Markdown: a person changes it in
 * Atlas.
 */
export const IMAGE_ASSET = "image-asset";
/** The refusal of a diagram or Markdown tool on an Image asset. */
export const IMAGE_REFUSAL =
  "This is an Image asset, not a diagram or a Markdown document: change it in Atlas.";
/** The refusal's `hint` for an Image asset. */
export const IMAGE_HINT =
  'An Image asset (kind "image") is a picture with its title, alt text, caption and credit. find (verb search) with kind "image" gives the Markdown image that shows it in a document.';
/**
 * DG-221, renamed by DG-287: `instead` for a story (kind `story`). No diagram or
 * Markdown tool reads or writes its slides: the story facade's verbs read
 * and write (DG-227) do.
 */
export const STORY_ASSET = "story";
/** The refusal of a diagram or Markdown tool on a story. */
export const STORY_REFUSAL =
  'This is a story (kind "story"), not a diagram or a Markdown document: read it with story (verb read) and change it with story (verb write).';
/** The refusal's `hint` for a story. */
export const STORY_HINT =
  'A story (kind "story") is Markdown slides and scenes on a brand template; story (verb read) reads it and story (verb write) changes it, never diagram_read, diagram_write, document_read or document_write.';
/**
 * DG-221: `instead` for a brand template (kind `story-template`). No
 * diagram or Markdown tool reads or writes its manifest: a person changes it
 * in Atlas.
 */
export const STORY_TEMPLATE_ASSET = "story-template";
/** The refusal of a diagram or Markdown tool on a brand template. */
export const STORY_TEMPLATE_REFUSAL =
  'This is a story template (kind "story-template"), not a diagram or a Markdown document: change it in Atlas.';
/** The refusal's `hint` for a brand template. */
export const STORY_TEMPLATE_HINT =
  'A story template (kind "story-template") is the brand template stories render with; a person changes it in Atlas.';
/**
 * DG-260 (RS-23 contract §9): `instead` for a project file (kind
 * `project`). No diagram or Markdown tool reads or writes it: project_get
 * reads it and the project_* tools change it.
 */
export const PROJECT_FILE = "project-file";
/** The refusal of a diagram or Markdown tool on a project file. */
export const PROJECT_REFUSAL =
  "This is a project file, not a diagram or a Markdown document: use project_get and the project_* tools.";
/** The refusal's `hint` for a project file. */
export const PROJECT_HINT =
  'A project file (kind "project") is the YAML profile of a project folder: its name, slug, type, stage, owner, links, tags and references. project_get reads it resolved, project_set changes its keys and project_list lists projects.';
/**
 * DG-256 (RS-22 contract §11): `instead` for a product file (kind
 * `product`). No diagram or Markdown tool reads or writes it: product_get
 * reads it and the product_* tools change it.
 */
export const PRODUCT_FILE = "product-file";
/** The refusal of a diagram or Markdown tool on a product file. */
export const PRODUCT_REFUSAL =
  "This is a product file, not a diagram or a Markdown document: use product_get and the product_* tools.";
/** The refusal's `hint` for a product file. */
export const PRODUCT_HINT =
  'A product file (kind "product") is the YAML profile of a product folder in Public › Products: its name, slug, summary, catalog entry, default assets, sub-products and people. product_get reads it resolved, product_list lists the product tree and product_create makes a new one.';
/**
 * DG-533: `instead` for a whiteboard (kind `whiteboard`). No diagram or
 * Markdown tool reads or writes it; the `whiteboard` tool (group
 * `whiteboards`) does.
 */
export const WHITEBOARD_FILE = "whiteboard-file";
/** The refusal of a diagram or Markdown tool on a whiteboard. */
export const WHITEBOARD_REFUSAL =
  "This is a whiteboard, not a diagram or a Markdown document: the diagram and Markdown tools do not read or change it. Use the whiteboard tool (verbs read, validate and write).";
/** The refusal's `hint` for a whiteboard. */
export const WHITEBOARD_HINT =
  'A whiteboard (kind "whiteboard") is a board of sticky notes, shapes, frames and placed diagrams. The whiteboard tool reads it (an overview, then its objects in pages) and changes it; it is in the whiteboards group: add it with tools_enable if your tool list does not show it.';
/**
 * DG-554: `instead` for a chart (kind `chart`). No diagram or Markdown tool
 * reads or writes it; the `chart` tool (group `charts`) does.
 */
export const CHART_FILE = "chart-file";
/** The refusal of a diagram or Markdown tool on a chart. */
export const CHART_REFUSAL =
  "This is a chart, not a diagram or a Markdown document: the diagram and Markdown tools do not read or change it. Use the chart tool (verbs read, validate and write).";
/** The refusal's `hint` for a chart. */
export const CHART_HINT =
  'A chart (kind "chart") is one drawn chart with its data table, headline and marks. The chart tool reads it and changes it; it is in the charts group: add it with tools_enable if your tool list does not show it.';
/**
 * DG-590: `instead` for a form (kind `form`), a page of questions whose answers
 * are rows of a table. No tool reads or changes it yet, and the refusal names
 * neither its table nor a question.
 */
export const FORM_FILE = "form-file";
/** The refusal of every tool on a form. */
export const FORM_REFUSAL =
  "This is a form, not a diagram or a Markdown document: no tool creates, reads or changes a form yet.";
/** The refusal's `hint` for a form. */
export const FORM_HINT =
  'A form (kind "form") is a page of questions people answer in Atlas. No tool works on it yet.';
/** A tool name: lower-case words joined by underscores. */
const TOOL_NAME = /^[a-z]+(?:_[a-z]+)+$/;

/**
 * The one issue of a refusal: which tool to use for a document instead
 * (`instead`, a tool name), for PERSON_DECIDES that a person decides, for
 * IMAGE_ASSET that an Image asset is changed in Atlas, for STORY_ASSET
 * that story (verb write) changes a story, or for
 * STORY_TEMPLATE_ASSET that a story template is changed in Atlas, or
 * for PROJECT_FILE that the project_* tools change a project file (DG-256:
 * PRODUCT_FILE, the product_* tools a product file). A missing
 * or malformed name still refuses, naming the document tools.
 */
export function documentRefusal(instead) {
  if (instead === PERSON_DECIDES) return PUBLICATION_DECISION_REFUSAL;
  if (instead === IMAGE_ASSET) return IMAGE_REFUSAL;
  if (instead === STORY_ASSET) return STORY_REFUSAL;
  if (instead === STORY_TEMPLATE_ASSET) return STORY_TEMPLATE_REFUSAL;
  if (instead === PROJECT_FILE) return PROJECT_REFUSAL;
  if (instead === PRODUCT_FILE) return PRODUCT_REFUSAL;
  if (instead === WHITEBOARD_FILE) return WHITEBOARD_REFUSAL;
  if (instead === CHART_FILE) return CHART_REFUSAL;
  if (instead === FORM_FILE) return FORM_REFUSAL;
  return typeof instead === "string" && TOOL_NAME.test(instead)
    ? `Use ${instead} for a document (kind "doc").`
    : 'Use the document tools (document_read, document_write) for a document (kind "doc").';
}

/**
 * A tool asked to do for a document (kind `doc`) what only another tool or
 * a person does. Raised before any write and before any content engine
 * call. It is an argument refusal, so it keeps the route shape of every
 * other one: 400 `invalid-request`, documentRefusal(instead) as its one
 * issue and the matching hint.
 */
export class DocumentReadOnlyError extends ToolArgumentError {
  constructor(instead) {
    super([documentRefusal(instead)]);
    this.name = "DocumentReadOnlyError";
    this.instead = instead;
    this.hint =
      instead === PERSON_DECIDES
        ? PUBLICATION_DECISION_HINT
        : instead === IMAGE_ASSET
          ? IMAGE_HINT
          : instead === STORY_ASSET
            ? STORY_HINT
            : instead === STORY_TEMPLATE_ASSET
              ? STORY_TEMPLATE_HINT
              : instead === PROJECT_FILE
                ? PROJECT_HINT
                : instead === PRODUCT_FILE
                  ? PRODUCT_HINT
                  : instead === WHITEBOARD_FILE
                    ? WHITEBOARD_HINT
                    : instead === CHART_FILE
                      ? CHART_HINT
                      : instead === FORM_FILE
                        ? FORM_HINT
                        : DOCUMENT_HINT;
  }
}

/**
 * Owner decision 2026-12-05 (DG-546): a folder publication that would create
 * or update a story design is published by a person in Atlas. An argument
 * refusal like a design proposal's approval, raised with nothing written.
 */
export class FolderDesignError extends ToolArgumentError {
  constructor({ approving = false } = {}) {
    super([
      approving
        ? "This folder publication contains a story design: a person approves it in Atlas."
        : "This folder contains a story design: a person publishes it in Atlas, or publish the folder without it (leaveOut: true).",
    ]);
    this.name = "FolderDesignError";
    this.hint = approving
      ? 'Nothing was published. Only a person publishes a new or changed story design: ask them to approve this request in Atlas. folder_publication_get lists its items (kind "story-template").'
      : "Nothing was published. Only a person publishes a new or changed story design: ask them to publish the folder in Atlas, or, when they agree, call folder_publish again with leaveOut: true, which leaves out the designs and every document the preview's blockers name. folder_publish_preview names the designs in needsPerson.";
  }
}

/**
 * A request larger than the tool's own limit (the equivalent HTTP route's
 * body limit plus the JSON-RPC envelope), refused before validation.
 */
export class ToolSizeError extends Error {
  constructor(limitBytes) {
    super("Request body is too large.");
    this.name = "ToolSizeError";
    this.limitBytes = limitBytes;
  }
}

/**
 * A tool call that did not answer within the call budget (protocol.mjs
 * MCP_CALL_BUDGET_MS). Its work keeps running, so a change may still be
 * saved: the hint says so for a writing tool.
 */
export class ToolTimeoutError extends Error {
  constructor(write) {
    super("The call did not finish in time.");
    this.name = "ToolTimeoutError";
    this.hint = write
      ? "It may still be saved. Read the item again before retrying, so the change is not made twice."
      : "Nothing was returned. Narrow the request (for example folderId, query or a smaller limit), or retry in a minute.";
  }
}

/**
 * Short recovery advice for a model; never resource or policy detail.
 * DG-333: guide verb errors serves the same table.
 */
export const ERROR_HINTS = Object.freeze({
  "not-found":
    "It does not exist or this person cannot access it. Do not guess another ID; list or search again.",
  // DG-494: admin_home_featured (routes/home-featured.mjs).
  "featured-not-public":
    "Only the current publication of a document in Public can be featured on Home. Read the document again for its current publication, or publish it to Public first.",
  "precondition-failed":
    "The etag is stale. Read the resource again and retry with the new values.",
  "precondition-required":
    "Pass the etag returned by the latest read of this resource.",
  conflict:
    "It conflicts with the current state (a concurrent change, a stale expected revision, a stale proposal base, an unacknowledged wider access or a refused rule). Read again before retrying.",
  locked:
    "Another person is editing this document in Atlas (named in the error). Do not retry the write now; ask the person to hand it over or wait until their lock expires (2 minutes after their editor closes), then read again. lock with verb get names the holder; request-takeover asks them.",
  "suggestion-stale":
    "The draft no longer holds the text this suggestion changes. Read the document and the thread again; reject the suggestion or tell the person.",
  // DG-229: comment_create and comment_reattach on a story.
  "comment-on-source":
    "That part of the story sits inside a section it links from another story (source names it). Comment on the source story instead, with the part's own id there; do not retry here.",
  // DG-335 media: the Media refusals of routes/domain.mjs writeError.
  "media-in-use":
    "The document's text (its draft or a publication) still shows this picture. Remove the image from the text first, or keep the picture.",
  "media-name-taken":
    "Another folder in that place has this name (ignoring case). Choose another name.",
  "media-full":
    "This document's Media holds as many pictures or folders, or as deep folders, as it may (media list's limits). Delete some or put it higher up.",
  "media-move-invalid":
    "A folder cannot move into itself, one of its own folders or past the deepest level. Choose another parentId.",
  // DG-343: the write refusals TOOL_ERROR_CODES gained.
  "merge-conflict":
    "The suggestion's changes clash with the current version. The person who suggested it updates it to the current version and suggests it again; do not retry.",
  "design-not-published":
    "No design of that kind is published in the Design area under this name. Publish it there first, then make it the default.",
  "design-default-in-use":
    "This design is a default. Make another design the default first, then move it.",
  "block-title-taken":
    "Another block of this document already has this title. Choose another title.",
  "blocks-full":
    "This document holds as many blocks as it may. Delete blocks it no longer needs, then try again.",
  "block-in-use":
    "The document's saved text uses this block. Remove it from the text and save, then delete it.",
  "validation-failed":
    "The YAML is not valid for this document. Fix the YAML (see diagnostics when present) and retry.",
  "request-too-large":
    "The request exceeds this tool's size limit. Send less, for example fewer items, or split the change.",
  "invalid-cursor": "Start the listing again without a cursor.",
  "invalid-request": "Check the arguments against the tool's input schema.",
  "session-read-only":
    "Atlas cannot verify this person's access right now. Reads still work; retry the change later.",
  "service-unavailable": "A temporary failure. Retry later.",
  // DG-332: only the endpoint's limiter answers it, as HTTP 429 with
  // Retry-After before any tool runs; a tool result never carries it.
  "capacity-exceeded":
    "A request limit was reached. Wait the Retry-After seconds, then retry.",
  "read-budget":
    "This call would read more than one call may. Retrying the same call fails the same way: narrow it (a folderId, a query, a smaller limit or one documentId).",
  "image-download-limited":
    "Atlas is limiting picture downloads. Wait retryAfterSeconds, or send the picture as data instead of url.",
  "limit-reached":
    "A limit on this person's or this item's stored state was reached. Narrowing the call does not help; see what frees the limit before retrying.",
  "authentication-required":
    "The API key is no longer valid. The person must create a new key in Atlas.",
  forbidden: "This person is not permitted to do this.",
  // DG-584: the table facade's refusals (routes/table-rows.mjs).
  "cell-changed":
    "A row changed since your read; nothing was saved. The answer's rows hold each row's current version, values and authors: ask your person whether to keep theirs or yours (never overwrite silently), then send set again with that version.",
  // DG-588: a write in a table moved to Public that names another private row.
  "needs-confirmation":
    "This would show rows of a private table to everyone in Public; nothing was saved. Name the rows and columns in shows to your person, and only after their yes send the same call with confirm: true.",
  "unknown-column":
    "The table has no column of that key (key). Read describe for the column keys.",
  // DG-589: table changes asked from a change no longer kept.
  "changes-expired":
    "These changes are no longer kept. Read the table again, then go on from that read's changeSeq.",
  // DG-583: formula columns (routes/table-rows.mjs tableRowsError).
  "hidden-source":
    "This formula column reads a table this person cannot open. Leave it out of the sort, filter, sum or group.",
  "too-large-to-sort":
    "Atlas can't sort this table by this formula column at its size. Use another column; waiting does not help.",
  "rows-not-at-publication":
    "That publication's columns are no longer the table's: copy with rows empty, or copy the current publication.",
  // DG-591: a table's rows taken into a copy or a template while its owner
  // does not allow downloads.
  "rows-copy-not-allowed":
    "The owner does not allow this table's rows to be taken out; nothing was made. Ask your person whether to go on without the rows (document_copy rows empty, workbook save-template rows empty), or to ask the owner to allow downloads. Do not copy the rows another way.",
  // DG-591: a download plan the owner's switch or a customer file forbids.
  "download-not-allowed":
    "The owner does not let people download this. Ask your person whether to ask the owner to allow it (an owner sets it in the item's sharing settings in Atlas, or with asset_access_set downloadAllowed). Do not take the rows out another way.",
  "view-uses-internal":
    "The view filters by a column that must not reach a customer (key, table, column). Plan another view of the table (view, from describe), or an internal file. In a workbook each table's first view counts.",
  // DG-615 (slice S5): table erase while switched off.
  "erasure-off":
    "Erasing rows is switched off on this server; nothing was erased. Retrying does not help until the operator switches it on: delete the rows instead, or ask the operator.",
  // DG-615 (milestone 3): table erase-my-answers naming a row that is not
  // the person's own answer in a table they may open.
  "not-own-answer":
    "One named row is not your own answer in a table you may open; nothing was erased. Read my-answers again and name only rows it lists.",
  // Table write op undelete naming a row that cannot come back.
  "not-deleted":
    "One or more named rows cannot come back (rows names each, reason live, expired or unknown); nothing was saved. Leave those out and undelete the rest, or add them anew.",
  "directory-sign-in-required":
    "Looking people up needs this person's Microsoft sign-in. They must sign in to Atlas in a browser once more; then retry.",
});

/**
 * DG-332: a tool runs only after the endpoint's limiter admitted its request
 * (429 `capacity-exceeded` with Retry-After, routes/mcp.mjs), so a
 * `capacity-exceeded` a tool's service answers is never the limiter: it is
 * the call's read budget (a folder chain with too many owners and shares
 * for the members budget, content past its byte or count cap, a listing
 * past its cap). A tool answers it as `read-budget`, which retrying never
 * cures. The HTTP routes still answer 429 `capacity-exceeded` for it.
 *
 * The limits that are no read budget carry a `reason` (store-errors.mjs
 * LIMIT_REASONS) and answer `limit-reached` with LIMIT_HINTS' advice, since
 * narrowing never cures them and some clear on their own.
 */
const READ_BUDGET = Object.freeze({
  status: 429,
  code: "read-budget",
  message: "The call would read more than one call may.",
});

const LIMIT_REACHED = Object.freeze({
  status: 429,
  code: "limit-reached",
  message: "A limit was reached.",
});

/** The advice for each `limit-reached` reason (store-errors.mjs LIMIT_REASONS). */
const LIMIT_HINTS = Object.freeze({
  "move-previews":
    "This person has as many open move previews as one person may. Each expires a few minutes after it was made: wait, then preview again. Narrowing the call does not help.",
  "thread-full":
    "This comment thread holds as many entries as one thread may. Start a new thread instead; retrying the same call fails the same way.",
  "unused-pictures":
    "This person has as many uploaded comment pictures on this document as may wait unused. Post a comment that uses one of them first; retrying the same upload fails the same way.",
  busy: "Too many of this person's reads or searches are running at once. Wait a few seconds, then retry the same call.",
  "renderer-busy":
    "The renderer is busy: wait a few seconds, then call story with verb render again.",
  "builder-busy":
    "The illustration builder is busy: wait a few seconds, then call the same tool again.",
  "file-imports-running":
    "This person has as many file imports running as one person may. Call file_import_status until one of them has finished, then start the import again. Narrowing the call does not help.",
  // DG-609 D5: the convert service refused a PDF as busy (its 429 capacity-exceeded, which the
  // HTTP import route answers with Retry-After); not this call's read budget.
  "convert-busy":
    "The convert service is busy. Wait about 30 seconds, then call the same tool again; nothing was written.",
});

/** The `reason` of `error` or one of its causes (at most five), if any. */
function limitReason(error) {
  let link = error;
  for (let depth = 0; depth < 5 && link && typeof link === "object"; depth++) {
    try {
      if (link.name === "ConvertError" && link.code === "capacity-exceeded")
        return "convert-busy";
      const reason = limitReasonOf(link);
      if (reason !== undefined && Object.hasOwn(LIMIT_HINTS, reason))
        return reason;
      link = link.cause;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The advice of a read-budget refusal whose cause is a folder chain's
 * members (facts.mjs and the ancestry walk mark one with `budget` counts).
 * It names the cause, never the counts, folders or people: an item's reader
 * may not see who else its folders are shared with.
 */
export const READ_BUDGET_FOLDER_HINT =
  "The folders above the items this call reads (their folder chain) are shared with more people and groups than one call may read. Retrying the same call fails the same way: read fewer items per call (a folderId, a query, a smaller limit or one documentId). If one item alone still fails, tell the person that the sharing on its folder chain is too wide for MCP.";

/** Whether `error` or one of its causes (at most five) is a folder-member refusal. */
function folderChainRefusal(error) {
  let link = error;
  for (let depth = 0; depth < 5 && link && typeof link === "object"; depth++) {
    try {
      if (Object.hasOwn(link, "budget")) return true;
      link = link.cause;
    } catch {
      return false;
    }
  }
  return false;
}

const text = (value) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});

/** Successful tool result: compact JSON text. */
export const toolResult = (value) => text(value);

/**
 * The public `{status, code, message}` a tool failure answers with: what the
 * equivalent HTTP route would answer. `status` lets the caller log a 5xx.
 */
export function toolFailure(error, mapError = domainError) {
  if (error instanceof ToolArgumentError)
    return {
      status: 400,
      code: "invalid-request",
      message: "Invalid request.",
    };
  if (error instanceof ToolTimeoutError)
    return {
      status: 504,
      code: "timed-out",
      message: "The call did not finish in time.",
    };
  if (error instanceof ToolSizeError)
    return {
      status: 413,
      code: "request-too-large",
      message: "Request body is too large.",
    };
  let mapped;
  try {
    mapped = mapError(error);
  } catch {
    mapped = undefined;
  }
  // DG-343: a named refusal rule rides along, whatever the tool's mapper.
  const failure = publicError(withRule(mapped, error));
  // DG-584: a table's own limit (rows, columns, row and cell size) is stored
  // state: limit-reached, with its limit and max (errorExtra).
  if (failure.code !== "capacity-exceeded") return failure;
  if (error?.name === "TableRowsError") return { ...LIMIT_REACHED };
  return limitReason(error) ? { ...LIMIT_REACHED } : { ...READ_BUDGET };
}

/** DG-561: the advice beside a chart's publication refused for a blocking check. */
const CHART_CHECKS_HINT =
  "The chart draws something untrue about its numbers, so it cannot be published. Fix what each of checks says (chart write), then propose or publish again; the chart tool's validate answers the same checks.";

/**
 * Tool error result for `error`, mapped like the equivalent HTTP route.
 * `extra` adds tool-specific fields (for example the idempotency key an
 * approval used, so a retry can reuse it, or the diagnostics of rejected
 * YAML); its `hint` replaces the generic one. `error`, `code` and
 * `requestId` always stay the mapped values. `failure` is `toolFailure`'s
 * result when the caller already has it.
 */
export function toolError(
  error,
  {
    mapError = domainError,
    requestId,
    extra,
    failure = toolFailure(error, mapError),
  },
) {
  const body = { error: failure.message, code: failure.code, requestId };
  if (typeof failure.rule === "string") body.rule = failure.rule;
  if (error instanceof ToolArgumentError) body.issues = error.issues;
  else if (error instanceof ToolSizeError) body.limitBytes = error.limitBytes;
  // A document refusal's hint is the decision itself, and a timed-out call's
  // depends on whether it writes: no tool advice replaces either.
  // DG-561: a chart refused for a blocking check answers its checks as the chart tool's
  // `checks.results` lists them (id, message, route), with advice of its own.
  if (error?.name === "StoreError" && error.code === "chart-checks-refused") {
    body.checks = (Array.isArray(error.checks) ? error.checks : []).map(
      ({ id, message, route }) => ({
        id,
        severity: "blocking",
        message,
        route,
      }),
    );
    extra = { hint: CHART_CHECKS_HINT, ...(extra ?? {}) };
  }
  // DG-229: the source story a linked section's part is commented on in.
  if (error?.name === "StoreError" && error.code === "comment-on-source") {
    body.source = error.source ?? null;
    body.sectionId = error.sectionId ?? null;
  }
  const own =
    error instanceof DocumentReadOnlyError || error instanceof ToolTimeoutError;
  const hint =
    own || error instanceof FolderDesignError
      ? error.hint
      : body.code === "read-budget" && folderChainRefusal(error)
        ? READ_BUDGET_FOLDER_HINT
        : body.code === "limit-reached"
          ? (LIMIT_HINTS[limitReason(error)] ?? ERROR_HINTS[body.code])
          : (RULE_HINTS[body.rule] ?? ERROR_HINTS[body.code]);
  const merged = own
    ? { ...body, hint }
    : { ...body, ...(hint ? { hint } : {}), ...(extra ?? {}) };
  // Advice never replaces the mapped outcome.
  merged.error = body.error;
  merged.code = body.code;
  merged.requestId = body.requestId;
  // The rule is the service's; a tool's extra never replaces it, and its
  // advice is the rule's own.
  if (body.rule !== undefined) {
    merged.rule = body.rule;
    merged.hint =
      brandCase(body.rule, error?.brandRefusal)?.hint ?? RULE_HINTS[body.rule];
  }
  // DG-610: a brand rule's details, the service's own and only the listed fields.
  delete merged.brandRefusal;
  delete merged.brandColours;
  Object.assign(merged, brandAnswer(body.rule, error?.brandRefusal));
  return { ...text(merged), isError: true };
}
