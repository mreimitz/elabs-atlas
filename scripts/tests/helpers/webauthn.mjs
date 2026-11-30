// DG-397 B1b: test means for the Better Auth passkey: a software WebAuthn
// authenticator (P-256, ES256, "none" attestation) and a caller of the
// adapter's route mount with a fake request and response. Shared by the
// unit suite (scripts/tests/managed-better-auth-passkey.test.mjs) and the
// PostgreSQL suite (scripts/integration/managed-better-auth.test.mjs).
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { betterAuthRoutes } from "../../../server/managed/identity-port/better-auth.mjs";

export const PASSKEY_ORIGIN = "https://atlas.example.test";
const RP_ID = new URL(PASSKEY_ORIGIN).hostname;
const ORIGIN = PASSKEY_ORIGIN;

/** The CBOR subset WebAuthn needs: integers, bytes, text and maps. */
function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const out = Buffer.alloc(3);
    out[0] = (major << 5) | 25;
    out.writeUInt16BE(n, 1);
    return out;
  };
  if (Number.isInteger(value))
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Buffer.isBuffer(value))
    return Buffer.concat([head(2, value.length), value]);
  if (typeof value === "string") {
    const text = Buffer.from(value, "utf8");
    return Buffer.concat([head(3, text.length), text]);
  }
  if (value instanceof Map)
    return Buffer.concat([
      head(5, value.size),
      ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)]),
    ]);
  throw new TypeError("cbor: unsupported value");
}

export const b64 = (bytes) => Buffer.from(bytes).toString("base64url");
const UP = 0x01,
  UV = 0x04,
  AT = 0x40;

export function authenticator({ rpId = RP_ID } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const jwk = publicKey.export({ format: "jwk" });
  const credentialId = randomBytes(16);
  const rpIdHash = createHash("sha256").update(rpId).digest();
  let counter = 0;
  const clientData = (type, challenge, origin) =>
    Buffer.from(
      JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    );
  return {
    id: b64(credentialId),
    /** The browser's answer to `navigator.credentials.create`. */
    register({ challenge, origin = ORIGIN, flags = UP | UV | AT }) {
      const cose = cbor(
        new Map([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x, "base64url")],
          [-3, Buffer.from(jwk.y, "base64url")],
        ]),
      );
      const length = Buffer.alloc(2);
      length.writeUInt16BE(credentialId.length);
      const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([flags]),
        Buffer.alloc(4),
        Buffer.alloc(16),
        length,
        credentialId,
        cose,
      ]);
      return {
        id: b64(credentialId),
        rawId: b64(credentialId),
        type: "public-key",
        response: {
          clientDataJSON: b64(clientData("webauthn.create", challenge, origin)),
          attestationObject: b64(
            cbor(
              new Map([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", authData],
              ]),
            ),
          ),
          transports: ["internal"],
        },
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
      };
    },
    /** The browser's answer to `navigator.credentials.get`. */
    assert({ challenge, userHandle, origin = ORIGIN }) {
      counter += 1;
      const count = Buffer.alloc(4);
      count.writeUInt32BE(counter);
      const authData = Buffer.concat([rpIdHash, Buffer.from([UP | UV]), count]);
      const data = clientData("webauthn.get", challenge, origin);
      const signature = sign(
        "sha256",
        Buffer.concat([authData, createHash("sha256").update(data).digest()]),
        privateKey,
      );
      return {
        id: b64(credentialId),
        rawId: b64(credentialId),
        type: "public-key",
        response: {
          clientDataJSON: b64(data),
          authenticatorData: b64(authData),
          signature: b64(signature),
          userHandle,
        },
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
      };
    },
  };
}

export function fakeRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead(status, headers) {
      this.status = status;
      this.headers = { ...this.headers, ...headers };
      this.headersSent = true;
    },
    end(body) {
      this.body = body ? String(body) : "";
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

/** Cookie jar for the engine's cookies (path /api/identity/better-auth/). */
export function jar() {
  const cookies = new Map();
  return {
    take(setCookie = []) {
      for (const line of [].concat(setCookie)) {
        const [pair, ...attributes] = line.split(";");
        const index = pair.indexOf("=");
        const name = pair.slice(0, index).trim();
        const value = pair.slice(index + 1).trim();
        const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
        if (expired || value === "") cookies.delete(name);
        else cookies.set(name, value);
      }
    },
    header: (extra = {}) =>
      [...cookies, ...Object.entries(extra)]
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
    has: (name) => cookies.has(name),
  };
}

/**
 * Calls the adapter's route mount as the managed server does: the request
 * is an async iterable of its body with Node's header views and the TCP
 * peer `address`; the answer is the fake response.
 */
export async function callRoute(
  identity,
  method,
  path,
  { headers = {}, body, address = "192.0.2.1" } = {},
) {
  const chunks = body === undefined ? [] : [Buffer.from(body)];
  const req = Object.assign(
    (async function* () {
      yield* chunks;
    })(),
    {
      method,
      url: path,
      headers: Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k, v[0]]),
      ),
      headersDistinct: headers,
      socket: { remoteAddress: address },
    },
  );
  const res = fakeRes();
  await betterAuthRoutes.handle({ req, res, identity, requestId: "req-1" });
  return res;
}
