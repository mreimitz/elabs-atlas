import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { call } from "./template-versions-fixture.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import {
  apiKeyPrefix,
  createApiKeyAuthentication,
  generateApiKeySecret,
  hashApiKeySecret,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import {
  createCredentialRevocations,
  principalInspection,
} from "../../server/managed/identity.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import {
  configInput,
  groupId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

/**
 * `/mcp` over the services of a `templateWorld`, authenticated by the real key service. Its log
 * entries are collected in `logged`; `groups` is the `Atlas-Tool-Groups` header of every call.
 */
export async function serveMcp(t, w, logged = [], groups = "whiteboards") {
  const config = validateIdentityConfig(configInput);
  const pepper = Buffer.alloc(32, 11);
  const keys = new Map();
  const { authenticateApiKey } = createApiKeyAuthentication({
    store: w.store,
    config,
    // The world's directory answers with the time the world was made; a key whose evidence has
    // aged is only renewed by an answer of now, as a real directory gives.
    principals: principalInspection({
      ...w.directory,
      inspect: async (objectId) => {
        const found = await w.directory.inspect(objectId);
        const at = Date.now();
        return {
          ...found,
          groupIds: [groupId],
          identityVersion: eligibilityVersion(config, objectId, [groupId]),
          verifiedAt: at,
          expiresAt: at + config.evidenceMaxAgeMs,
        };
      },
    }),
    pepper,
    credentialRevocations: registerApiKeyRevocation(
      createCredentialRevocations(),
    ),
  });
  const keyOf = async (who) => {
    if (keys.has(who)) return keys.get(who);
    const id = randomUUID();
    const secret = generateApiKeySecret(id);
    // One instant for both: the key trigger refuses a check later than the
    // key's creation, which two separate clock reads produce on a tick.
    const at = new Date();
    await w.store.transaction((tx) =>
      tx.apiKeys.create({
        id,
        tenantId,
        subjectId: who.actor.id,
        name: "integration suite",
        prefix: apiKeyPrefix(secret),
        secretHash: hashApiKeySecret(pepper, secret),
        createdAt: at,
        expiresAt: null,
        evidence: {
          checkedAt: at,
          identityVersion: eligibilityVersion(config, who.actor.objectId, [
            groupId,
          ]),
          groupIds: [groupId],
        },
      }),
    );
    keys.set(who, secret);
    return secret;
  };
  const dependencies = {
    mcp: mcpAdapter({
      ...w.dependencies,
      stories: {
        contract: (args) => w.dependencies.presentationContracts.contract(args),
        manifest: (args) => w.dependencies.storyManifests.manifest(args),
      },
      retries: createMcpRetries({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      }),
      rateLimit: {
        capacity: 10000,
        refillPerMinute: 100000,
        personCapacity: 10000,
        personRefillPerMinute: 100000,
      },
      authenticateBearer: authenticateApiKey,
    }),
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: (...entry) => logged.push(JSON.stringify(entry)),
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  /** One tool call with `who`'s key: `{ok, value, body}`, `body` the whole HTTP answer. */
  return async (who, name, args) => {
    const rpc = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const response = await call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await keyOf(who)}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": Buffer.byteLength(rpc),
        "Atlas-Tool-Groups": groups,
      },
      body: rpc,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
      body: response.body,
    };
  };
}
