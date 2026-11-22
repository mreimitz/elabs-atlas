import { fileURLToPath } from "node:url";
import { RENDER_UNAVAILABLE_REASONS } from "./render-reasons.mjs";
import { STORE_STAGES } from "./store-errors.mjs";

/**
 * Content-free description of why a request failed, for the `request-failed`
 * log entry (DG-61). Public responses name at most the failing part (`outageKind`
 * in routes/transport.mjs); this names the internal
 * cause without carrying any of its content.
 *
 * `errorChain(error)` walks at most five `.cause` links. Each link keeps only
 * these optional fields, each validated, never copied blindly:
 * - `name`: the error name (an identifier of at most 64 characters);
 * - `code`: a lowercase Atlas code (`transaction-retry-required`), a
 *   PostgreSQL SQLSTATE (`55P03`) or a Node system code (`ECONNREFUSED`,
 *   `ERR_STREAM_PREMATURE_CLOSE`); anything else is dropped;
 * - `stage`: the store transaction stage that failed (`STORE_STAGES` in
 *   store-errors.mjs);
 * - `site`: the policy check that failed closed (`policy.mjs:221 folderPrincipals`);
 * - `frame`: the first stack frame in this repository, as `path:line`;
 * - `oauth`: an OAuth 2.0 / OpenID Connect error code from a provider answer
 *   (`invalid_client`), only from the fixed list `OAUTH_ERRORS`;
 * - `status`: the provider's HTTP status (an integer 100-599), with `oauth`;
 * - `entra`: Microsoft Entra's numeric AADSTS codes (`error_codes`, at most
 *   five integers), which name the reason without any of its text;
 * - `budget`: a read-budget refusal's counts (`withBudget` in
 *   store-errors.mjs), only the keys of `BUDGET_KEYS`, each a non-negative
 *   safe integer.
 * - `reason`: why a render feature was unavailable (DG-419), only from
 *   `RENDER_UNAVAILABLE_REASONS` (render-reasons.mjs).
 * Messages, SQL, values, headers, tokens, content, names and identifiers are
 * never read into a link. Reading a hostile object never throws.
 */

export const MAX_CHAIN_LINKS = 5;
const NAME = /^[A-Za-z][A-Za-z0-9_$.-]{0,63}$/;
const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SQLSTATE = /^[0-9A-Z]{5}$/;
const SYSTEM = /^E[A-Z0-9_]{2,63}$/;
const FUNCTION = /^[A-Za-z_$<][\w$.<>]{0,63}$/;
const SITE_FRAME = String.raw`[a-z0-9-]{1,64}\.mjs:\d{1,6} [A-Za-z_$<][\w$.<>]{0,63}`;
const SITE = new RegExp(`^${SITE_FRAME}(?: < ${SITE_FRAME})?$`);
const OAUTH_ERRORS = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
  "access_denied",
  "interaction_required",
  "login_required",
  "consent_required",
  "temporarily_unavailable",
  "server_error",
];
const BUDGET_KEYS = [
  "limit",
  "charged",
  "folders",
  "personalFolders",
  "largestFolder",
  "documents",
  "revisions",
  "publications",
  "walkFolders",
  "walkMembers",
  "walkLimit",
  // DG-332: the folder members the transaction's loads charged in all.
  "transactionCharged",
];
const RELATIVE = /^[A-Za-z0-9_-][A-Za-z0-9_./-]{0,199}$/;
// V8 frame: "    at fn (file:///.../x.mjs:12:3)" or "    at file:///.../x.mjs:12:3".
const FRAME = /^\s+at (?:(?:async )?(.*?) \()?(.+?):(\d+):\d+\)?$/;
const root = fileURLToPath(new URL("../../", import.meta.url));

const read = (object, key) => {
  try {
    return object?.[key];
  } catch {
    return undefined;
  }
};

/** The stack frames of `error`, without its header (which holds the message). */
function frames(error) {
  const stack = read(error, "stack");
  if (typeof stack !== "string") return [];
  // The header is "Name: message"; skip all of its lines, so a message that
  // looks like a frame is never read as one.
  const message = read(error, "message");
  const header = typeof message === "string" ? message.split("\n").length : 1;
  const out = [];
  for (const line of stack.split("\n").slice(header)) {
    const match = FRAME.exec(line);
    if (!match) continue;
    let path = match[2];
    try {
      if (path.startsWith("file://")) path = fileURLToPath(path);
    } catch {
      continue;
    }
    out.push({
      fn: match[1]?.split(" ")[0] || "<anonymous>",
      path,
      line: match[3],
    });
  }
  return out;
}

/** Repository-relative path of an absolute one, or null (outside, or a dependency). */
function repositoryPath(path) {
  if (!path.startsWith(root)) return null;
  const relative = path.slice(root.length);
  return RELATIVE.test(relative) &&
    !relative.split("/").includes("..") &&
    !relative.split("/").includes("node_modules")
    ? relative
    : null;
}

/**
 * The failing check in `file` (a repository module's base name): its first
 * two frames there outside the `skip` helpers, as
 * `policy.mjs:155 collection < policy.mjs:221 folderPrincipals`. Formats the
 * stack, so call it only on a rare outcome.
 */
export function stackSite(error, file, skip = []) {
  const found = frames(error)
    .filter(
      (f) =>
        repositoryPath(f.path)?.endsWith(`/${file}`) &&
        !skip.includes(f.fn) &&
        FUNCTION.test(f.fn),
    )
    .slice(0, 2)
    .map((f) => `${file}:${f.line} ${f.fn}`)
    .join(" < ");
  return SITE.test(found) ? found : undefined;
}

function describe(error) {
  const link = {};
  const name = read(error, "name");
  if (typeof name === "string" && NAME.test(name)) link.name = name;
  const code = read(error, "code");
  if (
    typeof code === "string" &&
    (CODE.test(code) || SQLSTATE.test(code) || SYSTEM.test(code))
  )
    link.code = code;
  const stage = read(error, "stage");
  if (STORE_STAGES.includes(stage)) link.stage = stage;
  const oauth = read(error, "error");
  if (OAUTH_ERRORS.includes(oauth)) {
    link.oauth = oauth;
    const status = read(error, "status");
    if (Number.isInteger(status) && status >= 100 && status <= 599)
      link.status = status;
  }
  const entra = read(error, "error_codes");
  if (
    Array.isArray(entra) &&
    entra.length > 0 &&
    entra.length <= 5 &&
    entra.every((n) => Number.isInteger(n) && n >= 0 && n < 1e8)
  )
    link.entra = [...entra];
  const budget = read(error, "budget");
  if (budget !== null && typeof budget === "object") {
    const counts = {};
    for (const key of BUDGET_KEYS) {
      const n = read(budget, key);
      if (Number.isSafeInteger(n) && n >= 0) counts[key] = n;
    }
    if (Object.keys(counts).length) link.budget = counts;
  }
  const reason = read(error, "reason");
  if (RENDER_UNAVAILABLE_REASONS.includes(reason)) link.reason = reason;
  const site = read(error, "site");
  if (typeof site === "string" && site.length <= 160 && SITE.test(site))
    link.site = site;
  for (const f of frames(error)) {
    const path = repositoryPath(f.path);
    if (path) {
      link.frame = `${path}:${f.line}`;
      break;
    }
  }
  return link;
}

/** The bounded, sanitized cause chain of `error`; `[]` for nothing usable. */
export function errorChain(error) {
  const chain = [];
  const seen = new Set();
  let current = error;
  try {
    while (
      chain.length < MAX_CHAIN_LINKS &&
      current !== null &&
      (typeof current === "object" || typeof current === "function") &&
      !seen.has(current)
    ) {
      seen.add(current);
      chain.push(describe(current));
      current = read(current, "cause");
    }
  } catch {
    // A hostile object ends the chain; what was read so far is still safe.
  }
  return chain;
}
