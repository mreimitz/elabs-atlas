/**
 * Managed API response fixtures for the browser UI tests (DG-56 / DG-77 / DG-65 UI).
 * Every builder returns a body that `managedValidator(name)` accepts against
 * schema/managed-api.v1.json; the tests assert that before using one.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { resolvePackValues } from "../../../server/managed/managed-contract.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
// The contract as the server reads it: the active organization pack's values in place of
// each `x-atlas-pack-values` marker (DG-354), which strict Ajv would refuse as unknown.
export const contract = resolvePackValues(
  JSON.parse(readFileSync(`${root}/schema/managed-api.v1.json`, "utf8")),
);
const ajv = new Ajv2020({ strict: true });
addFormats(ajv);
ajv.addFormat("binary", true);
ajv.addSchema({
  $id: "urn:atlas:managed-ui-test",
  $defs: JSON.parse(
    JSON.stringify(contract.components.schemas).replaceAll(
      "#/components/schemas/",
      "#/$defs/",
    ),
  ),
});
const compiled = new Map();
/** An ajv validator for `components.schemas.<name>`. */
export function managedValidator(name) {
  if (!compiled.has(name))
    compiled.set(
      name,
      ajv.compile({ $ref: `urn:atlas:managed-ui-test#/$defs/${name}` }),
    );
  return compiled.get(name);
}

let counter = 0;
/** A deterministic, valid lowercase v4-shaped UUID. */
export function uuid(n = ++counter) {
  const hex = n.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${hex}`;
}

export const SUBJECT = uuid(9001);
export const TENANT = uuid(9002);
export const OTHER = uuid(9003);

export function folder(overrides = {}) {
  return {
    id: uuid(),
    parentId: null,
    name: "Team folder",
    accessMode: "inherited",
    ownerIds: [OTHER],
    policyRevision: "3",
    ...overrides,
  };
}

export function documentBody(overrides = {}) {
  return {
    id: uuid(),
    folderId: uuid(),
    title: "Payments platform",
    kind: "diagram",
    visibility: "shared",
    ownerId: SUBJECT,
    headRevisionId: uuid(),
    publicationId: null,
    lineage: null,
    deletedAt: null,
    version: "4",
    ...overrides,
  };
}

export const YAML =
  'diagram: "1"\ntitle: "Payments"\nnodes:\n  - id: api\n    type: service\n';

export function revision(overrides = {}) {
  return {
    id: uuid(),
    documentId: uuid(),
    parentRevisionId: null,
    restoredFromRevisionId: null,
    actorId: SUBJECT,
    createdAt: "2026-10-01T09:30:00.000Z",
    summary: "Saved",
    yaml: YAML,
    contentHash: `sha256:${"a".repeat(64)}`,
    schemaVersion: "1",
    valid: true,
    diagnostics: [],
    lineage: null,
    reviewBasePublicationId: null,
    ...overrides,
  };
}

export function compare(overrides = {}) {
  return {
    baseRevisionId: uuid(),
    targetRevisionId: uuid(),
    exactYamlDiff:
      '--- base\n+++ target\n@@ -1,2 +1,2 @@\n diagram: "1"\n-title: "Old"\n+title: "New"\n',
    changes: [{ kind: "metadata", path: "title", change: "changed" }],
    semanticStatus: "available",
    ...overrides,
  };
}

export function deleted(overrides = {}) {
  return {
    id: uuid(),
    folderId: uuid(),
    title: "Old landscape",
    kind: "diagram",
    visibility: "private",
    owner: { id: SUBJECT, displayName: "Dana Example" },
    deletedAt: "2026-10-02T12:00:00Z",
    restore: { allowed: true, reason: "allowed" },
    ...overrides,
  };
}

export const page = (items, nextCursor = null) => ({ items, nextCursor });

export const errorBody = (code, error = "Refused.") => ({
  error,
  code,
  requestId: "req-1",
});

export const CSRF = "c".repeat(43);

/** A fetch Response with JSON and optional headers. */
export function respond(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
  });
}

/**
 * A scripted fetch: `routes` maps "METHOD path" (path with query) to a function
 * `(request) => Response`. Every call is recorded with its headers and body.
 */
export function scriptedFetch(routes) {
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const key = `${method} ${input}`;
    const headers = new Headers(init.headers ?? {});
    calls.push({ key, headers, body: init.body ?? null, init });
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected request ${key}`);
    return handler({ headers, body: init.body ?? null, calls });
  };
  return { fetcher, calls };
}

export function managedSession(capabilities = {}) {
  const allowed = { allowed: true, reason: "allowed" };
  return {
    version: 2,
    mode: "managed",
    subject: { id: SUBJECT, tenantId: TENANT, displayName: "Dana Example" },
    userAuthorizationEnforced: true,
    deploymentRole: "employee",
    capabilities: {
      "folder.list": allowed,
      "document.read": allowed,
      "document.create": allowed,
      "document.delete": allowed,
      "history.read": allowed,
      "history.restore": allowed,
      "document.deleted.read": allowed,
      "document.restore": allowed,
      ...capabilities,
    },
  };
}
