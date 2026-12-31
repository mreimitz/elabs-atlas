/**
 * `#dev/settings-preview` (development builds only; review round 2 of 2026-10-04): an in-memory
 * stand-in for the routes behind Settings → Personal (API keys, My feedback), Settings → Activity
 * and Settings → Administration (Users, Statistics, Feedback, Announcements). Without a session
 * Atlas has no account to read them for, so this lets the sections be tried with sample people,
 * keys, folders, activity and feedback. Nothing leaves the page: `fetch` below answers from
 * memory, and everything is dropped with the preview.
 *
 * It answers the shapes agreed on 2026-10-04 exactly (the real client and its strict guards
 * read them) and enforces what the servers enforce: five active keys, one-line suspension
 * reasons, control-character-free handover texts, `If-Match`, the CSRF token, no
 * self-suspension, no handover to oneself (409 `conflict`, as the mounted recovery route
 * answers it), the eligibility rule for a new administrator, and 404 for a non-administrator.
 * With `offered` false it answers like a server without these routes, where an unknown `/api`
 * path is 401 `authentication-required`.
 *
 * React-free: scripts/tests/settings-preview.test.mjs validates every answer against the agreed
 * shapes and the contract.
 */
import type {
  ManagedDeploymentRole,
  ManagedSession,
} from "../../managed/session-api";
import type { AdminUser, OrphanedFolder } from "../../managed/admin/guards";
import type { ApiKey, ApiKeyValidity } from "../../managed/api-keys/guards";

/** The hosted address the preview's MCP snippets show: a reserved example domain. */
export const PREVIEW_ORIGIN = "https://atlas.example.com";
/** The sample person the preview signs in as. */
export const PREVIEW_SELF_ID = "00000000-0000-4000-8000-00000000da0a";
export const PREVIEW_TENANT_ID = "00000000-0000-4000-8000-0000000000aa";
/** The preview's CSRF token: a fixed sample, checked like the real one. */
export const PREVIEW_CSRF_TOKEN = "preview-csrf-token-sample-only-not-a-secret";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KEY_LIMIT = 5;
const VALIDITY_DAYS: Record<ApiKeyValidity, number | null> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "180d": 180,
  "1y": 365,
  never: null,
};
/** The preview's administrator group is configured (Dana belongs to it). */
const GROUP_CONFIGURED = true;
const PAGE_DEFAULT = 50;
// eslint-disable-next-line no-control-regex -- the administration service refuses exactly these.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
// eslint-disable-next-line no-control-regex -- folder-services `auditText`: below 32 and DEL.
const AUDIT_CONTROL = /[\u0000-\u001f\u007f]/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY_CHARACTERS = "abcdefghijkmnpqrstuvwxyz23456789";

export type PreviewRole = ManagedDeploymentRole;

export interface PreviewServer {
  /** A `fetch` for `createManagedClient`: answers from memory, never the network. */
  fetch: typeof fetch;
  /** Who the sample person is; only an administrator gets the administration routes. */
  role: PreviewRole;
  /** `false`: answer like a server without these routes (401). */
  offered: boolean;
}

export interface PreviewServerOptions {
  /** The clock, in epoch milliseconds; tests pin it. */
  now?: () => number;
  /** A pause before each answer so loading states show; 0 in tests. */
  latencyMs?: number;
}

/** The sample session: what a hosted Atlas reports for Dana (it lists `session.read` only). */
export function previewSession(role: PreviewRole): ManagedSession {
  return {
    version: 2,
    mode: "managed",
    subject: {
      id: PREVIEW_SELF_ID,
      tenantId: PREVIEW_TENANT_ID,
      displayName: "Dana Example",
    },
    userAuthorizationEnforced: true,
    deploymentRole: role,
    capabilities: { "session.read": { allowed: true, reason: "allowed" } },
  };
}

function sampleId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function samplePeople(now: number): AdminUser[] {
  const ago = (hours: number) => new Date(now - hours * HOUR).toISOString();
  const person = (
    n: number,
    displayName: string,
    patch: Partial<AdminUser> = {},
  ): AdminUser => ({
    id: sampleId(0x100 + n),
    displayName,
    status: "active",
    eligibility: "eligible",
    email: `${displayName.toLowerCase().replaceAll(" ", ".")}@example.com`,
    lastSignInAt: ago(26),
    administrator: { group: false, atlas: false },
    activeSessions: 1,
    activeApiKeys: 0,
    suspendedAt: null,
    invitation: null,
    version: "1",
    ...patch,
  });
  return [
    person(0, "Dana Example", {
      id: PREVIEW_SELF_ID,
      lastSignInAt: ago(0.2),
      administrator: { group: true, atlas: false },
      activeApiKeys: 2,
    }),
    person(1, "Priya Raman", {
      lastSignInAt: ago(3),
      activeSessions: 2,
      activeApiKeys: 1,
    }),
    person(2, "Ana Ruiz", {
      lastSignInAt: ago(30),
      administrator: { group: false, atlas: true },
    }),
    person(3, "Lee Chen", { lastSignInAt: ago(50) }),
    person(8, "Noor Haddad", {
      eligibility: "unknown",
      lastSignInAt: null,
      activeSessions: 0,
      invitation: {
        invitedAt: ago(5),
        invitedBy: { id: PREVIEW_SELF_ID, displayName: "Dana Example" },
      },
    }),
    // Signed in through the company directory: Atlas does not know the address.
    person(4, "Sam Okafor", {
      eligibility: "unknown",
      email: null,
      lastSignInAt: ago(72),
    }),
    person(5, "Mark Olsen", {
      eligibility: "ineligible",
      lastSignInAt: ago(24 * 40),
      activeSessions: 0,
    }),
    person(6, "Jonas Berg", {
      status: "suspended",
      eligibility: "ineligible",
      lastSignInAt: ago(24 * 15),
      suspendedAt: ago(24 * 12),
      activeSessions: 0,
    }),
    // Holds the Atlas administrator grant while suspended: Roles lists the role as inactive.
    person(7, "Kim Novak", {
      status: "suspended",
      lastSignInAt: ago(24 * 3),
      suspendedAt: ago(24 * 2),
      activeSessions: 0,
      administrator: { group: false, atlas: true },
    }),
  ];
}

function sampleOrphans(): OrphanedFolder[] {
  return [
    {
      id: sampleId(0x201),
      name: "Data lake",
      formerOwners: [
        { displayName: "Jonas Berg" },
        { displayName: "Mark Olsen" },
      ],
      etag: '"preview-folder-1"',
    },
    {
      id: sampleId(0x202),
      name: "Payments platform",
      formerOwners: [{ displayName: "Jonas Berg" }],
      etag: '"preview-folder-2"',
    },
    {
      id: sampleId(0x203),
      name: "Prototypes 2025",
      formerOwners: [],
      etag: '"preview-folder-3"',
    },
  ];
}

/** Stored keys; `status` is worked out from `expiresAt` when listed. */
type StoredKey = Omit<ApiKey, "status">;

function sampleKeys(now: number): StoredKey[] {
  const at = (days: number) => new Date(now + days * DAY).toISOString();
  return [
    {
      id: sampleId(0x301),
      name: "Claude Code on my laptop",
      prefix: "atlas_k7m2qx",
      createdAt: at(-12),
      expiresAt: at(18),
      lastUsedAt: new Date(now - 2 * HOUR).toISOString(),
    },
    {
      id: sampleId(0x302),
      name: "Build agent",
      prefix: "atlas_b4n8tz",
      createdAt: at(-60),
      expiresAt: null,
      lastUsedAt: at(-1),
    },
    {
      id: sampleId(0x303),
      name: "Old test key",
      prefix: "atlas_r1p5wd",
      createdAt: at(-100),
      expiresAt: at(-10),
      lastUsedAt: null,
    },
  ];
}

function randomText(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(
    bytes,
    (byte) => KEY_CHARACTERS[byte % KEY_CHARACTERS.length],
  ).join("");
}

function settle(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () =>
      reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal?.aborted) return abort();
    if (ms <= 0) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      abort();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function closed(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return (
    record(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

/** 1..max code points of well-formed text. */
function text(value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  // A lone surrogate is not text.
  if (/[\uD800-\uDFFF]/u.test(value)) return false;
  return [...value].length <= max;
}

export function createPreviewServer(
  options: PreviewServerOptions = {},
): PreviewServer {
  const now = options.now ?? (() => Date.now());
  const latency = options.latencyMs ?? 0;
  const people = samplePeople(now());
  const orphans = sampleOrphans();
  let emailInvitations: {
    id: string;
    email: string;
    invitedBy: string;
    invitedByName: string | null;
    invitedAt: string;
  }[] = [];
  let emailInvitationCount = 0;
  let keys = sampleKeys(now());
  // Administration › Public (DG-610): both settings off, as before the first save.
  let brand = { offBrandPublic: false, folderSystemsPublic: false };
  let brandVersion = 1;
  let requests = 0;
  let createdKeys = 0;

  const server: PreviewServer = {
    role: "platform-administrator",
    offered: true,
    fetch: async (input, init) => {
      const href =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const url = new URL(href, "http://preview.invalid");
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      await settle(latency, init?.signal);
      let body: unknown;
      if (typeof init?.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          return refuse(400, "invalid-request");
        }
      }
      return route(method, url, headers, body);
    },
  };

  function answer(status: number, value?: unknown, etag?: string): Response {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (etag) headers.set("ETag", etag);
    if (value === undefined) return new Response(null, { status, headers });
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify(value), { status, headers });
  }

  const MESSAGES: Record<string, string> = {
    "authentication-required": "Authentication is required.",
    "csrf-invalid": "Request verification failed.",
    "invalid-request": "Invalid request.",
    "invalid-cursor": "Invalid cursor.",
    "not-found": "Not found.",
    forbidden: "Forbidden.",
    conflict: "Conflict.",
    "precondition-failed": "Precondition failed.",
    "precondition-required": "Precondition required.",
    "service-unavailable": "Managed services are unavailable.",
  };

  function refuse(status: number, code: string): Response {
    requests += 1;
    return answer(status, {
      error: MESSAGES[code] ?? "Refused.",
      code,
      requestId: `preview-${requests}`,
    });
  }

  const userEtag = (user: AdminUser) =>
    `"preview-${user.id.slice(-4)}-v${user.version}"`;

  /** Change a person; every change is a new version (and ETag). */
  function change(user: AdminUser, patch: Partial<AdminUser>): void {
    Object.assign(user, patch, { version: String(Number(user.version) + 1) });
  }

  function changed(user: AdminUser, patch: Partial<AdminUser>): Response {
    change(user, patch);
    return answer(200, user, userEtag(user));
  }

  /** `?cursor=&limit=`: a sealed-looking offset cursor over a stable order. */
  function page<T>(items: T[], query: URLSearchParams): Response {
    const limitText = query.get("limit");
    const limit = limitText === null ? PAGE_DEFAULT : Number(limitText);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      return refuse(400, "invalid-request");
    const cursor = query.get("cursor");
    const offset =
      cursor === null
        ? 0
        : /^preview-\d+$/.test(cursor)
          ? Number(cursor.slice("preview-".length))
          : Number.NaN;
    // A tampered or stale cursor: restart the listing, as the contract says.
    if (!Number.isInteger(offset) || offset < 0 || offset > items.length)
      return refuse(400, "invalid-cursor");
    const next = offset + limit;
    return answer(200, {
      items: items.slice(offset, next),
      nextCursor: next < items.length ? `preview-${next}` : null,
    });
  }

  /** The `If-Match` rules of a command on a mutable aggregate. */
  function precondition(headers: Headers, current: string): Response | null {
    const ifMatch = headers.get("If-Match");
    if (ifMatch === null) return refuse(428, "precondition-required");
    if (ifMatch !== current) return refuse(412, "precondition-failed");
    return null;
  }

  function keyList(): ApiKey[] {
    const at = now();
    return keys.map((key) => ({
      ...key,
      status:
        key.expiresAt !== null && Date.parse(key.expiresAt) <= at
          ? "expired"
          : "active",
    }));
  }

  function route(
    method: string,
    url: URL,
    headers: Headers,
    body: unknown,
  ): Response {
    const path = url.pathname;
    if (path === "/api/auth/csrf" && method === "GET")
      return answer(200, { token: PREVIEW_CSRF_TOKEN });
    const keysPath =
      path === "/api/v1/me/api-keys" || path.startsWith("/api/v1/me/api-keys/");
    const adminPath =
      path.startsWith("/api/v1/admin/") || path.startsWith("/api/v1/recovery/");
    // Settings → Activity and Personal → My feedback read these for everyone signed in.
    const personalPath =
      path === "/api/v1/me/activity" || path === "/api/v1/feedback/mine";
    // A server without these routes answers the foundation's anonymous 401.
    if (!(keysPath || adminPath || personalPath) || !server.offered)
      return refuse(401, "authentication-required");
    if (method !== "GET" && headers.get("X-CSRF-Token") !== PREVIEW_CSRF_TOKEN)
      return refuse(403, "csrf-invalid");
    if (keysPath) return apiKeys(method, path, body);
    if (personalPath) return personal(method, url);
    // A non-administrator gets 404 for every administration request, like an unknown path.
    if (server.role !== "platform-administrator")
      return refuse(404, "not-found");
    return administration(method, url, headers, body);
  }

  function apiKeys(method: string, path: string, body: unknown): Response {
    if (path === "/api/v1/me/api-keys" && method === "GET")
      return answer(200, { items: keyList(), limit: KEY_LIMIT });
    if (path === "/api/v1/me/api-keys" && method === "POST") {
      if (
        !closed(body, ["name", "validity"]) ||
        !text(body.name, 64) ||
        typeof body.validity !== "string" ||
        !Object.hasOwn(VALIDITY_DAYS, body.validity)
      )
        return refuse(400, "invalid-request");
      if (
        keyList().filter((key) => key.status === "active").length >= KEY_LIMIT
      )
        return refuse(409, "conflict");
      const days = VALIDITY_DAYS[body.validity as ApiKeyValidity];
      const created = now();
      // A sample secret, marked as one: the first 12 characters are its visible prefix.
      const secret = `atlas_${randomText(6)}_preview_${randomText(24)}`;
      createdKeys += 1;
      const key: StoredKey = {
        id: sampleId(0x400 + createdKeys),
        name: body.name,
        prefix: secret.slice(0, 12),
        createdAt: new Date(created).toISOString(),
        expiresAt:
          days === null ? null : new Date(created + days * DAY).toISOString(),
        lastUsedAt: null,
      };
      keys = [key, ...keys];
      const listed = keyList().find((k) => k.id === key.id);
      return answer(201, { key: listed, secret });
    }
    const id = path.slice("/api/v1/me/api-keys/".length);
    if (method === "DELETE" && UUID.test(id)) {
      if (!keys.some((key) => key.id === id)) return refuse(404, "not-found");
      keys = keys.filter((key) => key.id !== id);
      return answer(204);
    }
    return refuse(404, "not-found");
  }

  function administration(
    method: string,
    url: URL,
    headers: Headers,
    body: unknown,
  ): Response {
    const path = url.pathname;
    // Dana's own row counts the keys she holds here.
    const self = people.find((p) => p.id === PREVIEW_SELF_ID);
    if (self)
      self.activeApiKeys = keyList().filter(
        (k) => k.status === "active",
      ).length;
    if (path === "/api/v1/admin/users" && method === "GET") {
      const status = url.searchParams.get("status") ?? "all";
      if (!["all", "active", "suspended"].includes(status))
        return refuse(400, "invalid-request");
      return page(
        people.filter((user) => status === "all" || user.status === status),
        url.searchParams,
      );
    }
    if (path === "/api/v1/admin/brand-settings") {
      const etag = () => `"preview-brand-v${brandVersion}"`;
      if (method === "GET") return answer(200, brand, etag());
      if (method === "PUT") {
        const refused = precondition(headers, etag());
        if (refused) return refused;
        brand = body as typeof brand;
        brandVersion += 1;
        return answer(200, brand, etag());
      }
    }
    if (path === "/api/v1/admin/directory" && method === "GET")
      return directory(url.searchParams);
    if (path === "/api/v1/admin/invitations" && method === "POST")
      return invite(headers, body);
    if (path === "/api/v1/admin/email-invitations") {
      if (method === "GET") return answer(200, { items: emailInvitations });
      if (method === "POST") return inviteEmail(body);
    }
    const emailMatch = path.match(
      /^\/api\/v1\/admin\/email-invitations\/([0-9a-f-]{36})$/,
    );
    if (emailMatch && method === "DELETE") {
      const found = emailInvitations.find((item) => item.id === emailMatch[1]);
      if (!found) return refuse(404, "not-found");
      emailInvitations = emailInvitations.filter((item) => item !== found);
      return answer(200, found);
    }
    if (path === "/api/v1/admin/orphaned-folders" && method === "GET")
      return page(orphans, url.searchParams);
    let match = path.match(
      /^\/api\/v1\/admin\/users\/([0-9a-f-]{36})(\/(?:suspension|sign-out|administrator|invitation))?$/,
    );
    if (match) {
      const user = people.find((p) => p.id === match?.[1]);
      if (!user) return refuse(404, "not-found");
      return person(method, match[2] ?? "", user, headers, body);
    }
    // The invitation email (owner decision 2026-10-11): the preview has no mailbox, so it
    // answers like a server where email is not available.
    if (
      /^\/api\/v1\/admin\/users\/[0-9a-f-]{36}\/invitation\/email$/.test(
        path,
      ) &&
      method === "POST"
    )
      return refuse(503, "service-unavailable");
    match = path.match(/^\/api\/v1\/recovery\/([0-9a-f-]{36})\/owner$/);
    if (match && method === "POST") {
      const folder = orphans.find((item) => item.id === match?.[1]);
      if (!folder) return refuse(404, "not-found");
      return handOver(folder, headers, body);
    }
    if (method === "GET") {
      const read = administrationReads(url);
      if (read) return read;
    }
    return refuse(404, "not-found");
  }

  /** Thirty sample days, oldest first and ending today (UTC), with their totals. */
  function sampleActivity<K extends string>(
    query: URLSearchParams,
    counts: readonly K[],
    scale: number,
  ): Response {
    // The screens ask for one window only; the servers refuse any other.
    if (query.get("window") !== "30d") return refuse(400, "invalid-request");
    const today = Math.floor(now() / DAY) * DAY;
    const days = Array.from({ length: 30 }, (_, index) => ({
      date: new Date(today - (29 - index) * DAY).toISOString().slice(0, 10),
      ...(Object.fromEntries(
        counts.map((key, k) => [
          key,
          (((index + 1) * (k + 3)) % (k + 5)) * scale,
        ]),
      ) as Record<K, number>),
    }));
    const totals = Object.fromEntries(
      counts.map((key) => [key, days.reduce((sum, day) => sum + day[key], 0)]),
    );
    return answer(200, { window: "30d", days, totals });
  }

  function personal(method: string, url: URL): Response {
    if (method !== "GET") return refuse(404, "not-found");
    if (url.pathname === "/api/v1/me/activity")
      return sampleActivity(
        url.searchParams,
        [
          "viewsUser",
          "viewsMcp",
          "assetsViewed",
          "commentsCreated",
          "commentsResolved",
          "revisions",
        ],
        1,
      );
    // No sample submissions: every row shows its screenshot, an image the page would load from
    // a server, and the preview reaches none.
    return answer(200, { items: [], nextCursor: null });
  }

  /**
   * Administration › Statistics, Feedback and Announcements, read-only: the preview has no
   * GitHub repository and no mailbox, so it answers like a server where neither is set up.
   */
  function administrationReads(url: URL): Response | null {
    switch (url.pathname) {
      case "/api/v1/admin/statistics":
        return sampleActivity(
          url.searchParams,
          [
            "viewsUser",
            "viewsMcp",
            "uniqueViewers",
            "activeUsers",
            "commentsCreated",
            "commentsResolved",
            "revisions",
          ],
          4,
        );
      case "/api/v1/admin/feedback":
        return answer(200, { items: [], nextCursor: null });
      case "/api/v1/admin/feedback-settings":
        return answer(200, {
          repository: null,
          tokenSet: false,
          tokenHint: null,
          updatedAt: null,
          updatedBy: null,
        });
      case "/api/v1/admin/feedback-fix-notices":
        return answer(200, { releases: [] });
      case "/api/v1/admin/announcements":
        return answer(200, {
          recipients: Math.max(
            1,
            people.filter((p) => p.status === "active").length,
          ),
          email: false,
          releases: [],
          announcements: [],
        });
      default:
        return null;
    }
  }

  /** The sample directory: Atlas people are matched by name, the rest are not yet known. */
  const DIRECTORY = [
    { name: "Noor Haddad", mail: "noor.haddad@example.com", group: false },
    { name: "Priya Raman", mail: "priya.raman@example.com", group: true },
    { name: "Omar Said", mail: "omar.said@example.com", group: false },
    { name: "Elena Rossi", mail: "elena.rossi@example.com", group: false },
    { name: "Tomas Novak", mail: null, group: true },
  ].map((entry, n) => ({ ...entry, objectId: sampleId(0x400 + n) }));

  function directory(query: URLSearchParams): Response {
    const needle = (query.get("query") ?? "").trim().toLocaleLowerCase();
    const limit = Number(query.get("limit") ?? 10);
    if (
      [...needle].length < 2 ||
      [...needle].length > 100 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 25
    )
      return refuse(400, "invalid-request");
    const items = DIRECTORY.filter((entry) =>
      entry.name.toLocaleLowerCase().includes(needle),
    )
      .slice(0, limit)
      .map((entry) => {
        const known = people.find((p) => p.displayName === entry.name);
        return {
          type: "user",
          tenantId: PREVIEW_TENANT_ID,
          objectId: entry.objectId,
          displayName: entry.name,
          mail: entry.mail,
          subjectId: known?.id ?? null,
          access: known?.invitation
            ? "invited"
            : entry.group
              ? "group"
              : "none",
        };
      });
    return answer(200, { items });
  }

  /** DG-397 B3: the open invitations by email address (the preview never signs anyone in). */
  function inviteEmail(body: unknown): Response {
    if (!closed(body, ["email"]) || typeof body.email !== "string")
      return refuse(400, "invalid-input");
    const email = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
      return refuse(400, "invalid-input");
    if (emailInvitations.some((item) => item.email === email))
      return refuse(409, "conflict");
    const created = {
      id: sampleId(0x500 + emailInvitationCount++),
      email,
      invitedBy: PREVIEW_SELF_ID,
      invitedByName: "Dana Example",
      invitedAt: new Date(now()).toISOString(),
    };
    emailInvitations = [...emailInvitations, created];
    return answer(201, created);
  }

  function invite(headers: Headers, body: unknown): Response {
    void headers;
    if (
      !closed(body, ["person"]) ||
      !closed(body.person, ["type", "tenantId", "objectId"])
    )
      return refuse(400, "invalid-request");
    const { type, tenantId, objectId } = body.person;
    if (type !== "user" || tenantId !== PREVIEW_TENANT_ID)
      return refuse(404, "not-found");
    const entry = DIRECTORY.find((d) => d.objectId === objectId);
    if (!entry) return refuse(404, "not-found");
    let user = people.find((p) => p.displayName === entry.name);
    if (user?.invitation || user?.status === "suspended")
      return refuse(409, "conflict");
    const invitation = {
      invitedAt: new Date(now()).toISOString(),
      invitedBy: { id: PREVIEW_SELF_ID, displayName: "Dana Example" },
    };
    if (user) {
      change(user, { invitation });
    } else {
      user = {
        id: sampleId(0x300 + people.length),
        displayName: entry.name,
        status: "active",
        eligibility: "unknown",
        email: entry.mail ?? null,
        lastSignInAt: null,
        administrator: { group: false, atlas: false },
        activeSessions: 0,
        activeApiKeys: 0,
        suspendedAt: null,
        invitation,
        version: "1",
      };
      people.push(user);
    }
    return answer(201, user, userEtag(user));
  }

  function person(
    method: string,
    action: string,
    user: AdminUser,
    headers: Headers,
    body: unknown,
  ): Response {
    if (action === "" && method === "GET")
      return answer(200, user, userEtag(user));
    if (action === "/sign-out" && method === "POST") {
      const result = {
        revokedSessions: user.activeSessions,
        revokedApiKeys: user.activeApiKeys,
      };
      change(user, { activeSessions: 0, activeApiKeys: 0 });
      return answer(200, result);
    }
    const refused = precondition(headers, userEtag(user));
    if (action === "/invitation" && method === "DELETE") {
      if (refused) return refused;
      if (!user.invitation) return refuse(409, "conflict");
      return changed(user, { invitation: null });
    }
    if (action === "/suspension" && method === "POST") {
      if (
        !closed(body, ["reason"]) ||
        !text(body.reason, 500) ||
        CONTROL.test(body.reason) ||
        !/\S/u.test(body.reason)
      )
        return refuse(400, "invalid-request");
      if (refused) return refused;
      if (user.id === PREVIEW_SELF_ID || user.status === "suspended")
        return refuse(409, "conflict");
      return changed(user, {
        status: "suspended",
        suspendedAt: new Date(now()).toISOString(),
        activeSessions: 0,
        activeApiKeys: 0,
      });
    }
    if (action === "/suspension" && method === "DELETE") {
      if (refused) return refused;
      if (user.status !== "suspended") return refuse(409, "conflict");
      return changed(user, { status: "active", suspendedAt: null });
    }
    if (action === "/administrator" && method === "PUT") {
      if (!closed(body, ["granted"]) || typeof body.granted !== "boolean")
        return refuse(400, "invalid-request");
      if (refused) return refused;
      const granted = body.granted;
      if (
        granted &&
        (user.status !== "active" || user.eligibility !== "eligible")
      )
        return refuse(409, "conflict");
      // Like `countAtlasAdministrators`: the other Atlas grants in effect (not suspended, not
      // last known ineligible); group membership is not counted.
      const others = people.filter(
        (p) =>
          p.id !== user.id &&
          p.administrator.atlas &&
          p.status === "active" &&
          p.eligibility !== "ineligible",
      );
      if (
        !granted &&
        !GROUP_CONFIGURED &&
        user.administrator.atlas &&
        others.length === 0
      )
        return refuse(409, "conflict");
      return changed(user, {
        administrator: { ...user.administrator, atlas: granted },
      });
    }
    return refuse(404, "not-found");
  }

  function handOver(
    folder: OrphanedFolder,
    headers: Headers,
    body: unknown,
  ): Response {
    if (
      !closed(body, ["reason", "ticketReference", "newOwnerId"]) ||
      !text(body.reason, 4096) ||
      !text(body.ticketReference, 4096) ||
      typeof body.newOwnerId !== "string" ||
      !UUID.test(body.newOwnerId) ||
      AUDIT_CONTROL.test(body.reason) ||
      AUDIT_CONTROL.test(body.ticketReference)
    )
      return refuse(400, "invalid-request");
    if (headers.get("If-Match") === null)
      return refuse(428, "precondition-required");
    // The recovery policy never lets administrator authority become content access. Like the
    // mounted route, self-assignment is refused before the folder is read, as 409 `conflict`
    // like every refused administration rule (403 is only a failed CSRF check).
    if (body.newOwnerId === PREVIEW_SELF_ID) return refuse(409, "conflict");
    const refused = precondition(headers, folder.etag);
    if (refused) return refused;
    const owner = people.find((p) => p.id === body.newOwnerId);
    if (!owner || owner.status !== "active" || owner.eligibility !== "eligible")
      return refuse(404, "not-found");
    orphans.splice(orphans.indexOf(folder), 1);
    requests += 1;
    return answer(
      201,
      {
        id: sampleId(0x500 + requests),
        resourceId: folder.id,
        actorId: PREVIEW_SELF_ID,
        newOwnerId: owner.id,
        reason: body.reason,
        ticketReference: body.ticketReference,
        createdAt: new Date(now()).toISOString(),
      },
      '"preview-folder-recovered"',
    );
  }

  return server;
}
