import { createHash, randomBytes } from "node:crypto";
import { IdentityError } from "./identity-errors.mjs";
import { SLOT_RETRY_SECONDS, createRateLimiter } from "./mcp/rate-limit.mjs";
import { API_KEY_CREDENTIAL } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import { IMPORT_PART_BYTES } from "./table-import-limits.mjs";

/**
 * DG-592 (migration 188): the link an AI session sends a file with. It starts an import, asks for
 * a link and sends the parts by plain HTTP, so the file never passes through the model. A link:
 * - is for a personal API key only. Its token is 256 random bits, shown once; the server keeps
 *   its SHA-256. No log line, error or metric has it;
 * - belongs to one import, which has one link at a time: a fresh one ends the one before, and
 *   the parts that arrived stay;
 * - takes parts of that import and does nothing else;
 * - is worth no more than the key and the person are when a part comes. Read anew before the body
 *   and again when the part is stored: the key (revoked, expired) with the groups its row has, the
 *   person, the right to create documents in the folder. The sign-in check behind it is the one
 *   the key had when the link was made, with its own end: the link never outlives it (often a few
 *   minutes, LINK_MS at most), and no part renews it;
 * - ends when the import is stopped, finished, expired or deleted.
 *
 * Every refused link is the same `not-found`, whatever the reason.
 *
 * A part that is there is never overwritten. So a wrong part, sent by somebody who found the link,
 * is found out when the author sends the right one: 409, with the advice to stop the import and
 * to start again. Whoever sends a file must therefore send each part they have no answer of their
 * own for, also one `missing` does not name.
 *
 * Locks: the policy row (shared), then the starts' lock (only to make a link), the import's row,
 * the link, the parts. A part, a fresh link, a stop and a finish all hold the import's row, so one
 * comes before the other; a part that waited asks for its link again once it holds the row.
 */

/** The longest a link works. */
export const LINK_MS = 15 * 60 * 1000;
export const IMPORT_TRANSFER_PATH = "/api/v1/table-import-transfers";
/**
 * Requests over links, in each server process (mcp/rate-limit.mjs). A file of 200 parts passes
 * in one go; after that, ten a second. Of one link and one person at most 4 at a time. Requests
 * without a working link share one budget of the same size.
 */
export const LINK_RATE = Object.freeze({
  capacity: 300,
  refillPerMinute: 600,
  personCapacity: 300,
  personRefillPerMinute: 600,
  maxInFlight: 4,
  maxInFlightPerPerson: 4,
  maxInFlightTotal: 32,
  maxAuthenticating: 4,
});
export const LINK_MESSAGES = Object.freeze({
  limited: "Too many requests over upload links. Try again shortly.",
  otherBytes:
    "Atlas already has this part with other content, and keeps it. If yours is the right one, somebody else sent a part over this link: stop the import and start it again.",
});

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const NUMBER = /^[1-9]\d{0,5}$/;
/** The parts of an API-key actor a link keeps. Its groups are read again at each use. */
const ACTOR_KEYS = Object.freeze([
  "id",
  "tenantId",
  "objectId",
  "displayName",
  "eligible",
  "complete",
  "eligibilityBasis",
  "verifiedAt",
  "expiresAt",
  "writableUntil",
  "credential",
  "sessionId",
  "sessionVersion",
]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
/** The budget of requests without a working link. */
const STRANGERS = sha256("table-import-transfers: no working link");
const invalidLink = () => new StoreError("not-found");

/** What a link's holder may not tell apart from a link that never was. */
const sameAsNoLink = (error) =>
  error instanceof IdentityError
    ? error.status !== 503 || error.code === "session-read-only"
    : ["forbidden", "authentication-required"].includes(error?.code);

/**
 * `c` is the service context of the import services; `own`, `expected`, `partsOf`, `storePart` and
 * `refusal` are theirs (table-import-services.mjs), so a part over a link and one from the browser
 * are decided and stored by the same code.
 */
export function createTableImportLinks({
  c,
  origin,
  limiter = createRateLimiter(LINK_RATE),
  own,
  expected,
  partsOf,
  storePart,
  refusal,
  notExpected,
}) {
  const { tenantId } = c.settings;
  const limited = ({ retryAfterSeconds }) =>
    refusal(429, "capacity-exceeded", LINK_MESSAGES.limited, {
      retryAfterSeconds,
    });

  /**
   * The function behind the MCP tool: `{ actor, folderId, importId }` to `{ method, url,
   * partBytes, parts, missing, expiresAt }`. `{number}` in `url` stands for a part's number, and
   * `missing` names the parts that have not arrived.
   */
  async function uploadLink({ actor, folderId, importId }) {
    // A browser session has the ordinary route.
    if (actor?.credential !== API_KEY_CREDENTIAL) throw invalidLink();
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256(token);
    const link = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // Decided before the lock every start waits for.
      await own(tx, { actor, folderId, importId }, state);
      await tx.tableImports.lockStarts();
      const row = await own(tx, { actor, folderId, importId }, state, true);
      if (row.state !== "uploading") throw notExpected();
      // `writableUntil` is never after `expiresAt` (requireApiKeyActor).
      const expiresAt = new Date(
        Math.min(state.now + LINK_MS, actor.writableUntil),
      );
      await tx.tableImportLinks.replace({
        importId,
        tenantId,
        tokenHash,
        subjectId: actor.id,
        apiKeyId: actor.sessionId,
        actor: Object.fromEntries(
          ACTOR_KEYS.filter((key) => actor[key] !== undefined).map((key) => [
            key,
            actor[key],
          ]),
        ),
        now: new Date(state.now),
        since: new Date(state.now - LINK_MS),
        expiresAt,
      });
      const have = new Set(
        (await tx.tableImports.parts({ id: importId })).numbers,
      );
      const parts = partsOf(row.byteSize);
      return {
        method: "PUT",
        url: `${origin}${IMPORT_TRANSFER_PATH}/${token}/{number}`,
        partBytes: IMPORT_PART_BYTES,
        parts,
        missing: Array.from({ length: parts }, (_, at) => at + 1).filter(
          (number) => !have.has(number),
        ),
        expiresAt: expiresAt.toISOString(),
      };
    });
    // Known from here on: a flood of made-up links cannot use up what this one may do.
    limiter.admit(tokenHash).release?.();
    return link;
  }

  /** The person of a link, with the groups their key's row has now. */
  async function personOf(tx, link, now) {
    const key = await tx.apiKeys.getValid({
      id: link.apiKeyId,
      version: link.actor.sessionVersion,
      now,
    });
    if (!key || key.subjectId !== link.subjectId || !key.eligibilityGroupIds)
      throw invalidLink();
    return Object.freeze({
      ...link.actor,
      groupIds: key.eligibilityGroupIds,
      identityVersion: key.eligibilityIdentityVersion,
    });
  }
  /** The link of this token, its person, and how long the part is. */
  async function opened(tx, { tokenHash, number }) {
    const now = new Date(c.clock());
    const link = await tx.tableImportLinks.find({ tokenHash, now });
    if (!link || link.tenantId !== tenantId) throw invalidLink();
    const actor = await personOf(tx, link, now);
    const state = await c.authenticate(tx, actor);
    const { folderId, importId } = link;
    const row = await own(tx, { actor, folderId, importId }, state);
    return { link, actor, bytes: expected(row, number) };
  }
  async function asLink(work) {
    try {
      return await work();
    } catch (error) {
      throw sameAsNoLink(error) ? invalidLink() : error;
    }
  }

  /**
   * Whether `token` takes part `number` now, decided before its body is read: `{ bytes, receive,
   * close }`. `bytes` is how long the part is, `receive(bytes)` stores it after deciding
   * everything again, and `close()` must follow once the answer is written. `number` is the text
   * of the path.
   */
  async function openPart({ token, number: text }) {
    const held = [];
    const close = () => {
      for (const release of held.splice(0)) release();
    };
    const take = (slot) => {
      if (!slot.allowed) throw limited(slot);
      if (slot.release) held.push(slot.release);
    };
    const stranger = () => take(limiter.charge(STRANGERS, 1));
    const tokenHash = sha256(String(token));
    const number = Number(text);
    try {
      const before = limiter.check(tokenHash);
      take(before);
      if (!before.known) stranger();
      const looking = limiter.authentication();
      const busy = () => {
        if (!looking) throw limited({ retryAfterSeconds: SLOT_RETRY_SECONDS });
      };
      // A link that worked here before is looked up without holding one of these places.
      if (before.known) looking?.();
      else busy();
      let open;
      try {
        open = await asLink(() => {
          if (!TOKEN.test(token) || !NUMBER.test(text)) throw invalidLink();
          return c.store.read((tx) => opened(tx, { tokenHash, number }));
        });
      } catch (error) {
        // One that worked before gets what every other refused link gets, also in a flood.
        if (before.known && error?.code === "not-found") {
          stranger();
          busy();
        }
        throw error;
      } finally {
        looking?.();
      }
      if (!before.known) take(limiter.admit(tokenHash));
      take(limiter.person(open.link.subjectId));
      take(limiter.process());
      return {
        bytes: open.bytes,
        receive: (bytes) =>
          asLink(() =>
            c.store.transaction(async (tx) => {
              const { folderId, importId } = open.link;
              const state = await c.authenticate(tx, open.actor);
              const now = new Date(state.now);
              // The key may have lost a group since the part was opened.
              const actor = await personOf(tx, open.link, now);
              const at = { actor, folderId, importId };
              const row = await own(tx, at, state, true);
              // While this waited for the row, a fresh link may have ended this one.
              const link = await tx.tableImportLinks.find({
                tokenHash,
                now,
              });
              if (link?.importId !== row.id) throw invalidLink();
              const { replayed } = await storePart(tx, {
                state,
                row,
                number,
                bytes,
                otherBytes: LINK_MESSAGES.otherBytes,
              });
              return { number, replayed };
            }),
          ),
        close,
      };
    } catch (error) {
      close();
      throw error;
    }
  }

  return Object.freeze({ uploadLink, openPart });
}
