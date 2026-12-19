/**
 * `#dev/settings-preview`: an in-memory stand-in for Administration → Provisioning (DG-400 S4).
 * Never contacts an identity provider and stores nothing. It starts with one sample token and
 * keeps the server's rules (`PROVISIONING_TOKEN_RULES`): a create past the limit is 409, an
 * unknown token's revoke is 404. Where the sample deployment does not offer the routes, or the
 * sample person is not an administrator, every call is 404 as on a real server.
 */
import { ManagedApiError } from "../../managed/client";
import {
  PROVISIONING_TOKEN_RULES,
  type ProvisioningClient,
  type ProvisioningToken,
} from "../provisioning-client";

const DAY_MS = 86_400_000;
const PREVIEW_ADMIN = "00000000-0000-4000-8000-000000000001";

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const notFound = () =>
  new ManagedApiError(
    404,
    "not-found",
    "The requested resource was not found.",
  );

export function createProvisioningPreview(
  offered: () => boolean,
): ProvisioningClient {
  const now = Date.now();
  let tokens: ProvisioningToken[] = [
    {
      id: "6f1c2a52-6a52-4bd5-9b52-2f0c1c7a9e01",
      name: "Company directory",
      prefix: "atlas-scim-Q3x9Lk",
      createdAt: new Date(now - 40 * DAY_MS).toISOString(),
      createdBy: PREVIEW_ADMIN,
      expiresAt: new Date(now + 325 * DAY_MS).toISOString(),
      lastUsedAt: new Date(now - 2 * 60_000).toISOString(),
    },
  ];
  const guard = () => {
    if (!offered()) throw notFound();
  };
  return {
    async list() {
      guard();
      return [...tokens];
    },
    async create({ name, expiresInDays }) {
      guard();
      if (tokens.length >= PROVISIONING_TOKEN_RULES.limit)
        throw new ManagedApiError(
          409,
          "conflict",
          "The most provisioning tokens are active.",
        );
      const secret = `atlas-scim-${base64url(crypto.getRandomValues(new Uint8Array(32)))}`;
      const at = Date.now();
      const token: ProvisioningToken = {
        id: crypto.randomUUID(),
        name,
        prefix: secret.slice(0, 17),
        createdAt: new Date(at).toISOString(),
        createdBy: PREVIEW_ADMIN,
        expiresAt: new Date(at + expiresInDays * DAY_MS).toISOString(),
        lastUsedAt: null,
      };
      tokens = [token, ...tokens];
      return { token, secret };
    },
    async revoke(id) {
      guard();
      if (!tokens.some((token) => token.id === id)) throw notFound();
      tokens = tokens.filter((token) => token.id !== id);
    },
  };
}
