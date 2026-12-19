import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { normalizeKeyring } from "./cursors.mjs";

/**
 * Sealed custody of server-held tokens under the deployment's
 * `ATLAS_CURSOR_KEYS` keyring:
 *
 * - one person's delegated Microsoft Graph refresh token (owner decision
 *   2026-10-21, "keep directory link"; held_directory_tokens, migration 038):
 *   `createTokenSeal`;
 * - the tenant's GitHub token for filing user feedback (DG-308;
 *   feedback_settings, migration 066): `createFeedbackTokenSeal`;
 * - a render grant (DG-226, render-grant.mjs): `createRenderGrantSeal`,
 *   never stored, opened only by the web server that sealed it;
 * - a story render image link (DG-227 story (verb render), story-render-images.mjs):
 *   `createStoryRenderImageSeal`, never stored, valid a few minutes;
 * - a chart render image link (DG-560 chart (verb render), chart-render-images.mjs):
 *   `createChartRenderImageSeal`, the same way;
 * - a diagram render image link (DG-343 diagram_render with `picture`,
 *   diagram-render-images.mjs): `createDiagramRenderImageSeal`, the same way;
 * - a whiteboard export link (DG-542 whiteboard (verbs render, export),
 *   whiteboard-exports.mjs): `createWhiteboardExportSeal`, the same way.
 *
 *   base64url( version | keyIdLength | keyId | salt(16) | nonce(12) | ciphertext | tag(16) )
 *
 * AES-256-GCM under a fresh HKDF-SHA256 subkey per seal (random 16-byte
 * salt) of one key of the keyring. Each kind of seal has an info string of
 * its own, so two kinds of seal and a public cursor never share a subkey,
 * even under the same configured key. The additional authenticated data is
 * the header (version, key ID) followed by the kind's binding: the tenant and
 * object ID of the person for a directory token, `feedback-settings/<tenant>`
 * for the feedback token. A sealed value copied to another person, tenant,
 * kind or key never opens. The current (first) key seals; every listed key
 * opens.
 *
 * `open` answers null for anything it cannot open (unknown key, tampering,
 * another binding or kind, malformed text) and never says why: callers treat
 * that as no stored token. Token text never appears in an error or a log.
 */
export const TOKEN_SEAL_VERSION = 1;
export const TOKEN_SEAL_INFO = "atlas-held-directory-token-v1";
/** The feedback token's own HKDF info string (DG-308). */
export const FEEDBACK_TOKEN_SEAL_INFO = "atlas-feedback-github-token-v1";
/** The render grant's own HKDF info string (DG-226). */
export const RENDER_GRANT_SEAL_INFO = "atlas-render-grant-v1";
/** A story render image link's own HKDF info string (DG-227 story (verb render)). */
export const STORY_RENDER_IMAGE_SEAL_INFO = "atlas-story-render-image-v1";
/** A chart render image link's own HKDF info string (DG-560 chart (verb render)). */
export const CHART_RENDER_IMAGE_SEAL_INFO = "atlas-chart-render-image-v1";
/** A diagram render image link's own HKDF info string (DG-343 diagram_render with `picture`). */
export const DIAGRAM_RENDER_IMAGE_SEAL_INFO = "atlas-diagram-render-image-v1";
/** A whiteboard export link's own HKDF info string (DG-542 whiteboard (verbs render, export)). */
export const WHITEBOARD_EXPORT_SEAL_INFO = "atlas-whiteboard-export-v1";
/** A secret deployment setting's own HKDF info string (DG-401). */
export const DEPLOYMENT_SETTING_SEAL_INFO = "atlas-deployment-setting-v1";
/** HKDF info of the key the setup wizard's tested-values digests are keyed with. */
export const SETUP_TEST_DIGEST_INFO = "atlas-setup-test-digest-v1";
/** Longest refresh token sealed, in UTF-8 bytes (directory.mjs MAX_TOKEN_LENGTH). */
export const MAX_SEALED_TOKEN_BYTES = 16384;
/** Longest sealed text; the table's CHECK constraint holds the same bound. */
export const MAX_SEALED_LENGTH = 22000;

const KEY_BYTES = 32;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function person(tenantId, objectId) {
  if (
    typeof tenantId !== "string" ||
    typeof objectId !== "string" ||
    !UUID.test(tenantId) ||
    !UUID.test(objectId)
  )
    throw new TypeError("Invalid token seal person.");
  return Buffer.from(
    `${tenantId.toLowerCase()}/${objectId.toLowerCase()}`,
    "ascii",
  );
}
function feedbackTenant(tenantId) {
  if (typeof tenantId !== "string" || !UUID.test(tenantId))
    throw new TypeError("Invalid token seal tenant.");
  return Buffer.from(`feedback-settings/${tenantId.toLowerCase()}`, "ascii");
}
const header = (keyId) => {
  const id = Buffer.from(keyId, "ascii");
  return Buffer.concat([Buffer.from([TOKEN_SEAL_VERSION, id.length]), id]);
};

/** One kind of seal, by its HKDF info string; `binding` is the AAD suffix. */
function createSealer(keys, info) {
  const { current, ring } = normalizeKeyring(keys);
  const infoBytes = Buffer.from(info);
  const subkey = (key, salt) =>
    Buffer.from(hkdfSync("sha256", key, salt, infoBytes, KEY_BYTES));
  return {
    seal(binding, token) {
      if (
        typeof token !== "string" ||
        !token.length ||
        !token.isWellFormed() ||
        Buffer.byteLength(token) > MAX_SEALED_TOKEN_BYTES
      )
        throw new TypeError("Invalid token to seal.");
      const head = header(current);
      const salt = randomBytes(SALT_BYTES);
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv(
        "aes-256-gcm",
        subkey(ring.get(current), salt),
        nonce,
        { authTagLength: TAG_BYTES },
      );
      cipher.setAAD(Buffer.concat([head, binding]));
      const body = Buffer.concat([
        cipher.update(token, "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([
        head,
        salt,
        nonce,
        body,
        cipher.getAuthTag(),
      ]).toString("base64url");
    },
    open(binding, sealed) {
      if (
        typeof sealed !== "string" ||
        sealed.length > MAX_SEALED_LENGTH ||
        !BASE64URL.test(sealed)
      )
        return null;
      const bytes = Buffer.from(sealed, "base64url");
      if (bytes.toString("base64url") !== sealed || bytes.length < 2)
        return null;
      if (bytes[0] !== TOKEN_SEAL_VERSION) return null;
      const idLength = bytes[1];
      const start = 2 + idLength;
      if (
        idLength < 1 ||
        bytes.length <= start + SALT_BYTES + NONCE_BYTES + TAG_BYTES
      )
        return null;
      const keyId = bytes.subarray(2, start).toString("ascii");
      const key = ring.get(keyId);
      if (!key) return null;
      const salt = bytes.subarray(start, start + SALT_BYTES);
      const nonce = bytes.subarray(
        start + SALT_BYTES,
        start + SALT_BYTES + NONCE_BYTES,
      );
      const body = bytes.subarray(
        start + SALT_BYTES + NONCE_BYTES,
        bytes.length - TAG_BYTES,
      );
      const decipher = createDecipheriv(
        "aes-256-gcm",
        subkey(key, salt),
        nonce,
        { authTagLength: TAG_BYTES },
      );
      decipher.setAAD(Buffer.concat([bytes.subarray(0, start), binding]));
      decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
      const plain = Buffer.concat([
        decipher.update(body),
        decipher.final(),
      ]).toString("utf8");
      return plain.length && plain.isWellFormed() ? plain : null;
    },
  };
}

/**
 * `createTokenSeal(keys)`: `keys` is a parsed keyring (`parseCursorKeyring`
 * of ATLAS_CURSOR_KEYS: `[{id,key}]`, current first, at most four).
 */
export function createTokenSeal(keys) {
  const sealer = createSealer(keys, TOKEN_SEAL_INFO);
  return Object.freeze({
    /** The sealed text of `token` for one person. */
    seal({ tenantId, objectId, token }) {
      return sealer.seal(person(tenantId, objectId), token);
    },
    /** The token sealed for this person, or null. Never throws. */
    open({ tenantId, objectId, sealed }) {
      try {
        return sealer.open(person(tenantId, objectId), sealed);
      } catch {
        return null;
      }
    },
  });
}

/**
 * `createFeedbackTokenSeal(keys)`: the tenant's GitHub feedback token
 * (DG-308). Same keyring and format as `createTokenSeal`, but its own info
 * string and AAD binding, so neither kind ever opens as the other.
 */
export function createFeedbackTokenSeal(keys) {
  const sealer = createSealer(keys, FEEDBACK_TOKEN_SEAL_INFO);
  return Object.freeze({
    /** The sealed text of `token` for the tenant. */
    seal({ tenantId, token }) {
      return sealer.seal(feedbackTenant(tenantId), token);
    },
    /** The token sealed for the tenant, or null. Never throws. */
    open({ tenantId, sealed }) {
      try {
        return sealer.open(feedbackTenant(tenantId), sealed);
      } catch {
        return null;
      }
    },
  });
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]{1,253}(?::[0-9]{1,5})?$/;
function renderGrantBinding(tenantId, origin) {
  if (
    typeof tenantId !== "string" ||
    !UUID.test(tenantId) ||
    typeof origin !== "string" ||
    !ORIGIN.test(origin)
  )
    throw new TypeError("Invalid render grant binding.");
  return Buffer.from(
    `render-grant/${tenantId.toLowerCase()}/${origin}`,
    "ascii",
  );
}

/**
 * `createRenderGrantSeal(keys)`: a render grant's claims (DG-226,
 * render-grant.mjs). Same keyring and format, its own info string and the
 * AAD binding `render-grant/<tenant>/<origin>`, so no other kind of seal
 * (and no grant of another tenant or origin) ever opens as a grant, and a
 * grant never opens as another kind.
 */
export function createRenderGrantSeal(keys) {
  const sealer = createSealer(keys, RENDER_GRANT_SEAL_INFO);
  return Object.freeze({
    /** The sealed text of `claims` (a JSON string) for the tenant and origin. */
    seal({ tenantId, origin, claims }) {
      return sealer.seal(renderGrantBinding(tenantId, origin), claims);
    },
    /** The claims text sealed for the tenant and origin, or null. Never throws. */
    open({ tenantId, origin, sealed }) {
      try {
        return sealer.open(renderGrantBinding(tenantId, origin), sealed);
      } catch {
        return null;
      }
    },
  });
}

/** A picture link's seal: its own info string, bound to `<kind>/<tenant>/<objectId>`. */
function renderImageSeal(keys, info, kind) {
  const sealer = createSealer(keys, info);
  const binding = (tenantId, objectId) =>
    Buffer.concat([
      Buffer.from(`${kind}/`, "ascii"),
      person(tenantId, objectId),
    ]);
  return Object.freeze({
    /** The sealed text of `claims` (a JSON string) for one person. */
    seal({ tenantId, objectId, claims }) {
      return sealer.seal(binding(tenantId, objectId), claims);
    },
    /** The claims text sealed for this person, or null. Never throws. */
    open({ tenantId, objectId, sealed }) {
      try {
        return sealer.open(binding(tenantId, objectId), sealed);
      } catch {
        return null;
      }
    },
  });
}

/**
 * `createStoryRenderImageSeal(keys)`: the claims of a story render image
 * link (DG-227 story (verb render), story-render-images.mjs). Same keyring and
 * format, its own info string and the AAD binding
 * `story-render-image/<tenant>/<objectId>` of the person who asked, so a
 * link opens for no other person or tenant, no other kind of seal (and no
 * public cursor) ever opens as a link, and a link never opens as another
 * kind.
 */
export function createStoryRenderImageSeal(keys) {
  return renderImageSeal(
    keys,
    STORY_RENDER_IMAGE_SEAL_INFO,
    "story-render-image",
  );
}

/**
 * `createChartRenderImageSeal(keys)`: the claims of a chart render image link (DG-560 chart
 * (verb render), chart-render-images.mjs), as `createStoryRenderImageSeal` with its own info
 * string and the AAD binding `chart-render-image/<tenant>/<objectId>`, so neither kind of link
 * ever opens as the other.
 */
export function createChartRenderImageSeal(keys) {
  return renderImageSeal(
    keys,
    CHART_RENDER_IMAGE_SEAL_INFO,
    "chart-render-image",
  );
}

/**
 * `createDiagramRenderImageSeal(keys)`: the claims of a diagram render image link (DG-343
 * diagram_render with `picture`, diagram-render-images.mjs), as `createChartRenderImageSeal`
 * with its own info string and the AAD binding `diagram-render-image/<tenant>/<objectId>`, so no
 * other kind of link ever opens as one.
 */
export function createDiagramRenderImageSeal(keys) {
  return renderImageSeal(
    keys,
    DIAGRAM_RENDER_IMAGE_SEAL_INFO,
    "diagram-render-image",
  );
}

/**
 * `createWhiteboardExportSeal(keys)`: the claims of a whiteboard export link (DG-542,
 * whiteboard-exports.mjs), as `createChartRenderImageSeal` with its own info string and the AAD
 * binding `whiteboard-export/<tenant>/<objectId>`, so no other kind of link ever opens as one.
 */
export function createWhiteboardExportSeal(keys) {
  return renderImageSeal(
    keys,
    WHITEBOARD_EXPORT_SEAL_INFO,
    "whiteboard-export",
  );
}

const SETTING_KEY = /^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31}){1,3}$/;
function deploymentSettingBinding(key) {
  if (typeof key !== "string" || !SETTING_KEY.test(key))
    throw new TypeError("Invalid deployment setting key.");
  return Buffer.from(`deployment-setting/${key}`, "ascii");
}

/**
 * `createDeploymentSettingSeal(keys)`: a secret deployment setting the setup
 * wizard stores (DG-401, deployment_settings). Same keyring and format, its
 * own info string and the AAD binding `deployment-setting/<key>`, so a sealed
 * value copied to another setting, or any other kind of seal, never opens.
 */
export function createDeploymentSettingSeal(keys) {
  const sealer = createSealer(keys, DEPLOYMENT_SETTING_SEAL_INFO);
  return Object.freeze({
    /** The sealed text of `value` for the setting `key`. */
    seal({ key, value }) {
      return sealer.seal(deploymentSettingBinding(key), value);
    },
    /** The value sealed for `key`, or null. Never throws. */
    open({ key, sealed }) {
      try {
        return sealer.open(deploymentSettingBinding(key), sealed);
      } catch {
        return null;
      }
    },
  });
}

/**
 * The setup wizard's record of values that passed a test (DG-401): an HMAC
 * of their digest under a key derived from the current cursor key, so a
 * stored record cannot be used to guess a password or client secret
 * offline. After a key rotation the values need one new test.
 */
export function createSetupTestDigest(keys) {
  const { current, ring } = normalizeKeyring(keys);
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      ring.get(current),
      Buffer.alloc(0),
      Buffer.from(SETUP_TEST_DIGEST_INFO),
      KEY_BYTES,
    ),
  );
  return (digest) => createHmac("sha256", key).update(digest).digest();
}
