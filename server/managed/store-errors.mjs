/** Where `createPostgresStore`'s `run` was when it failed (postgres.mjs). */
export const STORE_STAGES = Object.freeze([
  "connect",
  "begin",
  "policy-lock",
  "callback",
  "rollback",
  "policy-epoch",
  "outbox",
  "commit",
]);

/**
 * `options.cause` (the standard Error option, non-enumerable) keeps the
 * underlying failure for the `request-failed` log (DG-61); it never reaches a
 * response.
 *
 * DG-332: `options.reason` (one of LIMIT_REASONS) marks a
 * `capacity-exceeded` that is no read budget: a stored or concurrent limit
 * that narrowing the call does not cure (`withLimitReason`). The HTTP routes
 * ignore it; an MCP tool answers it as `limit-reached` with advice for that
 * limit (mcp/errors.mjs).
 */
export const LIMIT_REASONS = Object.freeze([
  // The person's live move previews (move-services.mjs); they expire.
  "move-previews",
  // A comment thread holds as many entries as it may (comment-services.mjs).
  "thread-full",
  // The person's comment pictures not yet used in a comment on a document.
  "unused-pictures",
  // Too many of the person's reads or directory searches at once.
  "busy",
  // The story renderer answered 429 (render-service-client.mjs).
  "renderer-busy",
  // Every illustration build worker is taken (illustration-build-services).
  "builder-busy",
  // The person's file imports running at once (file-import-jobs.mjs, DG-388).
  "file-imports-running",
]);
// Symbol-keyed and non-enumerable: only `withLimitReason` sets it, so a
// property an error class names `reason` for its own purposes never reads as
// a limit, and errors compare unchanged.
const LIMIT_REASON = Symbol("atlas.limitReason");
/** Marks `error` with a LIMIT_REASONS `reason`; anything else stays as is. */
export function withLimitReason(error, reason) {
  if (
    LIMIT_REASONS.includes(reason) &&
    error !== null &&
    typeof error === "object" &&
    Object.isExtensible(error) &&
    !Object.hasOwn(error, LIMIT_REASON)
  )
    Object.defineProperty(error, LIMIT_REASON, { value: reason });
  return error;
}
/**
 * DG-610: on a refusal's `brandRefusal`, how the brand line is broken (`"invalid"` or
 * `"unreadable"`): it chooses the sentence of the answer (http.mjs `brandAnswer`) and is no field
 * of any. A symbol, so a copy of the details keeps it and no JSON ever holds it.
 */
export const BRAND_BROKEN = Symbol("atlas.brandBroken");
// DG-585: a table save's choice rename refused at its rows. Symbol-keyed and non-enumerable,
// as LIMIT_REASON: only the save's rename step sets it, so the save route answers that
// `forbidden` as 403 while any other `forbidden` on a save stays the outage it was.
const CHOICE_RENAME_REFUSAL = Symbol("atlas.choiceRenameRefusal");
/** Marks a `forbidden` StoreError thrown by a save's choice rename; anything else stays as is. */
export function asChoiceRenameRefusal(error) {
  if (
    error?.name === "StoreError" &&
    error.code === "forbidden" &&
    Object.isExtensible(error) &&
    !Object.hasOwn(error, CHOICE_RENAME_REFUSAL)
  )
    Object.defineProperty(error, CHOICE_RENAME_REFUSAL, { value: true });
  return error;
}
/** Whether `asChoiceRenameRefusal` marked `error`. */
export const isChoiceRenameRefusal = (error) =>
  error !== null &&
  typeof error === "object" &&
  Object.hasOwn(error, CHOICE_RENAME_REFUSAL);

/** The LIMIT_REASONS reason `withLimitReason` set on `error` itself, if any. */
export const limitReasonOf = (error) =>
  error !== null &&
  typeof error === "object" &&
  Object.hasOwn(error, LIMIT_REASON)
    ? error[LIMIT_REASON]
    : undefined;
export class StoreError extends Error {
  constructor(code, options) {
    super(code, options);
    this.name = "StoreError";
    this.code = code;
    withLimitReason(this, options?.reason);
  }
}
/**
 * Records the store transaction stage that failed (non-enumerable, so errors
 * compare unchanged). The innermost stage wins; a frozen error stays as is.
 */
function atStage(error, stage) {
  if (
    STORE_STAGES.includes(stage) &&
    Object.isExtensible(error) &&
    !Object.hasOwn(error, "stage")
  )
    Object.defineProperty(error, "stage", { value: stage });
  return error;
}
/**
 * Production 2026-11-07: adds content-free counts (`detail`, integers only)
 * to a read-budget refusal as its non-enumerable `budget`, merged with any
 * the error already carries; `errorChain` logs them. A frozen error stays
 * as is.
 */
export function withBudget(error, detail) {
  if (
    error === null ||
    typeof error !== "object" ||
    !Object.isExtensible(error)
  )
    return error;
  const budget = {
    ...(Object.hasOwn(error, "budget") ? error.budget : {}),
    ...detail,
  };
  Object.defineProperty(error, "budget", { value: budget, configurable: true });
  return error;
}
export function storeError(error, stage) {
  if (error instanceof StoreError) return atStage(error, stage);
  let code = "store-unavailable";
  if (error?.code === "23505") code = "conflict";
  else if (
    ["23503", "23514", "23502", "22P02", "22021", "22003", "42601"].includes(
      error?.code,
    )
  )
    code = "invalid-input";
  else if (["40001", "40P01", "55P03", "57014"].includes(error?.code))
    code = "transaction-retry-required";
  const mapped = new StoreError(code, { cause: error });
  // The frame that matters is the caller's, not this mapper's.
  Error.captureStackTrace?.(mapped, storeError);
  return atStage(mapped, stage);
}

/**
 * The store words whatever a callback threw as a failure of its own. Answers
 * the refusal behind it when that failure's direct `cause` is one of
 * `classes`, so the caller can answer it; every other error as it came.
 */
export function refusalBehind(error, classes) {
  return error instanceof StoreError &&
    classes.some((refusal) => error.cause instanceof refusal)
    ? error.cause
    : error;
}

/**
 * Whether `error` says this person may not do this, in any of the words the policy facts use. A
 * display hint or a sample turns it into false; anything else is a failure and propagates.
 */
const REFUSALS = Object.freeze([
  "not-found",
  "forbidden",
  "invalid-input",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
export function isRefusal(error) {
  return error instanceof StoreError && REFUSALS.includes(error.code);
}

/**
 * DG-343: the named refusal rules a `StoreError` may carry as `rule`, each
 * with the one HTTP status it rides on. The HTTP routes (`routes/domain.mjs`
 * `withRule`) and the hosted MCP tools (`mcp/errors.mjs`) answer `rule` only
 * for a listed rule on that status, so no other text reaches a response.
 * `public-projects-only`: the top of Public/Projects takes only a project
 * (asset-kinds.mjs `OWN_SLOT_RULES`; 400). `revision-already-proposed`: a
 * revision already in a pending proposal is refused a second one
 * (review-services.mjs `REVISION_PROPOSED_RULE`; 409). `title-too-long`
 * (DG-525): a document whose stored title is past 512 characters or 2048
 * bytes (a legacy title) is refused a proposal until it is renamed
 * (shown-title.mjs `TITLE_TOO_LONG_RULE`; 400). `design-package-member`
 * (DG-547): a theme, story design or document design of a theme package is
 * refused a proposal of its own; its package is proposed instead
 * (review-services.mjs `PACKAGE_MEMBER_RULE`; 409).
 */
export const REFUSAL_RULES = Object.freeze({
  "public-projects-only": 400,
  "revision-already-proposed": 409,
  "title-too-long": 400,
  "design-package-member": 409,
  // DG-567: reconciling a whiteboard proposal; it is combined in the browser instead.
  "whiteboard-combine": 400,
  // DG-611, DG-610: a design system started in a Public folder, or an asset drawn with a
  // folder's design system going to Public, while the workspace's brand settings refuse it.
  "folder-design-system-public": 400,
  // DG-610: an off-brand asset (`brand: off`) going to Public while the settings refuse it.
  "off-brand-public": 400,
  // DG-610: a save that goes back on brand while custom colours are left in the text.
  "brand-colours-left": 400,
  // DG-610: a `brand` line that says neither on nor off, where the text must be valid.
  "brand-line-invalid": 400,
  // DG-610: a move into Public of something, unreadable to the mover, that these rules refuse.
  "public-move-refused": 400,
  // DG-610: the same for something in the Trash of what moves, which the mover sees there.
  "public-move-trashed": 400,
  // DG-611: a private draft of a design system in a folder; it is changed in place instead.
  "folder-design-system-in-place": 400,
  // DG-609: a design system proposed or published while an imported value is unconfirmed.
  "import-unconfirmed": 409,
  // DG-609: a text save that adds or drops a "check this" mark; only the confirm request does.
  "import-checks-confirm-only": 400,
  // DG-609: an import of a format whose reader this server does not have yet.
  "import-format-unavailable": 422,
});

/**
 * DG-609: the plain message a listed rule answers with instead of its status's generic one (the
 * HTTP routes, `routes/domain.mjs` `withRule`). Code constants, never user data.
 */
export const REFUSAL_MESSAGES = Object.freeze({
  "folder-design-system-public":
    "This workspace does not allow a folder's own design system in Public.",
  "off-brand-public":
    "This workspace does not allow off-brand assets in Public.",
  "brand-colours-left":
    "This diagram or story still holds custom colours, so it cannot go back on brand. Replace them with colours of the design, or keep it off brand.",
  // Answered with the line's own message where there is one (http.mjs `brandAnswer`).
  "brand-line-invalid":
    'The brand line cannot be read. Write "brand: off" or "brand: on", or remove the line.',
  "public-move-refused":
    "Something in what you move may not go to Public, so it was not moved.",
  "public-move-trashed":
    "Something in the Trash of what you move may not go to Public, so it was not moved.",
  "import-unconfirmed":
    'This design system still has imported values marked "check this". Confirm them, then propose or publish it.',
  "import-checks-confirm-only":
    'The "check this" marks of an import change only when a person confirms them. Save the text with its checks list as it was.',
  "import-format-unavailable":
    "Atlas cannot read this kind of file yet. Start from a DESIGN.md file instead.",
});

/** `error`'s listed rule (REFUSAL_RULES) when it is answered with `status`, else undefined. */
export function refusalRule(error, status) {
  let rule;
  try {
    rule = error?.name === "StoreError" ? error.rule : undefined;
  } catch {
    return undefined;
  }
  return typeof rule === "string" &&
    Object.hasOwn(REFUSAL_RULES, rule) &&
    REFUSAL_RULES[rule] === status
    ? rule
    : undefined;
}
