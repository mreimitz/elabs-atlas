/**
 * DG-295: the hosted MCP story verb validate tool over fake adapters, for the files that check its
 * reachability field (managed-story-validate-reachability, story-readiness-parity). Imports
 * only modules that existed before DG-295, so a test over it can be revert-proven.
 */
import corporate from "../../../tests/fixtures/presentation-contract/corporate.mjs";
import { StoreError } from "../../../server/managed/store-errors.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../../server/managed/cursors.mjs";
import { createManagedTools } from "../../../server/managed/mcp/tools.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = Date.now();

export const actor = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};

/** Adapters for a text-only story verb validate: the corporate brand contract and nothing else. */
function adapters() {
  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "unit", key: Buffer.alloc(32, 5) }] }),
  );
  const refuse = async () => {
    throw new StoreError("not-found");
  };
  return {
    reads: { getDocument: refuse, getRevision: refuse, getFolder: refuse },
    writes: { saveRevision: refuse },
    stories: {
      async contract({ template, version }) {
        if (template !== "corporate") throw new StoreError("not-found");
        return {
          template,
          version: version ?? "1.0.0",
          publicationId: ID(40),
          documentId: ID(41),
          contract: corporate,
        };
      },
      manifest: refuse,
      createStory: refuse,
    },
    personal: { pagination, tenantId: TENANT, personal: refuse },
  };
}

/** story verb validate's answer for `text` (checked "text": no save or create). */
export async function validateText(text) {
  const tools = new Map(
    createManagedTools(adapters()).map((tool) => [tool.name, tool]),
  );
  return tools.get("story").run({
    actor,
    args: { verb: "validate", text },
    requestId: ID(999),
    state: {},
  });
}
