import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { STORY_TEMPLATE_METHODS } from "../../server/managed/mcp/story-tools.mjs";

/**
 * The MCP tools over the composed services of a `templateWorld`, shared by the Design suites
 * (managed-mcp-design-area and managed-design-bundles). Not a suite itself.
 */
export function mcpFacade(w, settings) {
  // The facade as /mcp builds it (routes/mcp.mjs and composition.mjs): the composed adapters,
  // every revision an MCP verb writes stored with kind "mcp", the composed design adapter,
  // and (DG-343 D4c) the generic retry key's store with the reads its replay checks.
  const retries = createMcpRetries(settings);
  const deps = w.dependencies;
  assert.equal(typeof deps.personal?.designArea, "function");
  assert.equal(typeof deps.presentationContracts?.designImpact, "function");
  assert.equal(typeof deps.themeArtwork?.upload, "function");
  // The design adapter as composition.mjs builds it once for /mcp.
  assert.equal(typeof deps.design?.impact, "function");
  // DG-608 C7: impact with documentId, from the composed presentation contracts.
  assert.equal(typeof deps.design?.draftImpact, "function");
  assert.equal(typeof deps.design?.packageBump, "function");
  assert.equal(typeof deps.design?.uploadArtwork, "function");
  // DG-227: the story adapter as routes/mcp.mjs builds it, when the world composes story
  // manifests: contract, manifest, createStory (kind "mcp") and DG-228's template version
  // operations straight from the composed presentation contracts.
  const stories =
    typeof deps.storyManifests?.manifest === "function" &&
    typeof deps.writes.createStory === "function"
      ? Object.freeze({
          contract: (args) => deps.presentationContracts.contract(args),
          manifest: (args) => deps.storyManifests.manifest(args),
          createStory: (args) =>
            deps.writes.createStory({ ...args, revisionKind: "mcp" }),
          ...Object.fromEntries(
            STORY_TEMPLATE_METHODS.filter(
              (method) =>
                typeof deps.presentationContracts[method] === "function",
            ).map((method) => [
              method,
              (args) => deps.presentationContracts[method](args),
            ]),
          ),
        })
      : undefined;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: {
        ...deps.writes,
        saveRevision: (args) =>
          deps.writes.saveRevision({ ...args, revisionKind: "mcp" }),
      },
      copies: deps.copies,
      proposals: deps.proposals,
      personal: deps.personal,
      design: deps.design,
      // DG-546 A6: the document tools (find among them), as composition passes them.
      references: deps.references,
      stories,
    }),
    retries: {
      find: (args) => retries.find(args),
      record: (args) => retries.record(args),
      readDocument: (args) => deps.reads.getDocument(args),
      readFolder: (args) => deps.reads.getFolder(args),
    },
  });
  /** DG-546: any tool, called as /mcp calls it for `who`. */
  const tool = async (who, name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: Buffer.byteLength(JSON.stringify(args)) + 256,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  return {
    tool,
    design: (who, args) => tool(who, "design", args),
    story: (who, args) => tool(who, "story", args),
  };
}
