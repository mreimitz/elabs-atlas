import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  createMcpProtocol,
  classifyMessage,
  MCP_VIEW_CONCURRENCY,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  assetStatsTools,
  viewedBy,
  viewRecorder,
} from "../../server/managed/mcp/stats-tools.mjs";
import {
  parseWindow,
  requireUserSource,
} from "../../server/managed/view-services.mjs";

/**
 * DG-205 without a database: the window and source rules, which MCP read
 * names which asset, the protocol's read hook (a failing hook never changes
 * the answer; only the five reads count), asset_stats arguments, and the
 * client's embed visits (once per target and page, never for a catalog part).
 * The stored rows, dedup and counts run in
 * scripts/integration/managed-asset-views.test.mjs.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACTOR = { id: ID(1), credential: "api-key" };

test("window is Nd with 1 to 365 days, default 30d", () => {
  assert.deepEqual(parseWindow(), { window: "30d", days: 30 });
  assert.deepEqual(parseWindow("365d"), { window: "365d", days: 365 });
  for (const bad of ["0d", "366d", "30", "d", "30D", "-1d", "1000d", 30, null])
    assert.throws(
      () => parseWindow(bad),
      { code: "invalid-input" },
      String(bad),
    );
});

test("a user source is viewer, presentation, review or embed:<uuid>", () => {
  assert.equal(requireUserSource(), "viewer");
  for (const ok of ["viewer", "presentation", "review", `embed:${ID(7)}`])
    assert.equal(requireUserSource(ok), ok);
  for (const bad of ["mcp", "embed:", "embed:x", "Viewer", "", 3, {}])
    assert.throws(() => requireUserSource(bad), { code: "invalid-input" });
});

test("which asset an MCP read opened", () => {
  assert.deepEqual(
    viewedBy("document_read", { documentId: ID(2), revisionId: ID(3) }, {}),
    { documentId: ID(2), publicationId: undefined, revisionId: ID(3) },
  );
  assert.deepEqual(
    viewedBy(
      "document_read_flattened",
      { documentId: ID(2) },
      { source: "publication", publicationId: ID(4) },
    ),
    { documentId: ID(2), publicationId: ID(4), revisionId: undefined },
  );
  assert.deepEqual(
    viewedBy(
      "publication_read",
      { publicationId: ID(4) },
      { publication: { id: ID(4), documentId: ID(2) } },
    ),
    { documentId: ID(2), publicationId: ID(4) },
  );
  assert.equal(viewedBy("workspace_tree", {}, {}), null);
  assert.equal(viewedBy("diagram_read", {}, {}), null);
});

test("the recorder ignores everything but the five reads", async () => {
  const calls = [];
  const record = viewRecorder({ recordMcp: async (c) => calls.push(c) });
  await record({ actor: ACTOR, tool: "folder_list", args: {}, value: {} });
  await record({
    actor: ACTOR,
    tool: "diagram_read",
    args: { documentId: ID(2) },
    value: {},
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tool, "diagram_read");
  assert.equal(calls[0].actor, ACTOR);
});

function protocolWith(onRead, answer = { ok: true }) {
  const stub = {};
  const tools = createManagedTools({
    reads: stub,
    writes: stub,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: stub,
    moves: stub,
    references: stub,
    views: { forDocument: async (input) => ({ seen: input }) },
  });
  const stats = tools.find((t) => t.name === "asset_stats");
  assert.ok(stats, "asset_stats is offered when the view services are wired");
  // A read tool of the same shape, answering a fixed value.
  const read = { ...stats, name: "document_read", run: async () => answer };
  const protocol = createMcpProtocol({ tools: [stats, read], onRead });
  const call = async (name, args, kept = []) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const logs = [];
    const response = await protocol.request(classifyMessage(body), {
      actor: ACTOR,
      requestId: "req-1",
      logger: (entry) => logs.push(entry),
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
      keep: (work) => kept.push(work),
    });
    return { response, logs, kept };
  };
  return call;
}

test("a failing or slow read hook never changes the answer", async () => {
  const seen = [];
  const ok = protocolWith((c) => seen.push(c.tool));
  const first = await ok("document_read", { assetId: ID(2) });
  assert.equal(first.response.result.isError ?? false, false);
  await Promise.all(first.kept);
  assert.deepEqual(seen, ["document_read"]);
  const broken = protocolWith(() => {
    throw Object.assign(new Error("boom"), { code: "store-down" });
  });
  const answer = await broken("document_read", { assetId: ID(2) });
  assert.equal(answer.response.result.isError ?? false, false);
  await Promise.all(answer.kept);
  assert.deepEqual(JSON.parse(answer.response.result.content[0].text), {
    ok: true,
  });
  assert.ok(answer.logs.some((l) => l.event === "mcp-view-failed"));
  const stats = await broken("asset_stats", { assetId: ID(2) });
  assert.equal(stats.response.result.isError ?? false, false);
  assert.ok(
    stats.logs.every((l) => l.event !== "mcp-view-failed"),
    "asset_stats is not a view",
  );
});

test("a view write that never ends neither delays the read nor piles up past the cap", async () => {
  const started = [];
  // A hook stuck forever (a database that never answers).
  const call = protocolWith((c) => {
    started.push(c.tool);
    return new Promise(() => {});
  });
  const answered = [];
  for (let i = 0; i < MCP_VIEW_CONCURRENCY; i++) {
    const kept = [];
    const t0 = Date.now();
    const r = await call("document_read", { assetId: ID(2) }, kept);
    answered.push(Date.now() - t0);
    assert.equal(r.response.result.isError ?? false, false);
    assert.deepEqual(JSON.parse(r.response.result.content[0].text), {
      ok: true,
    });
    assert.equal(kept.length, 1, "the write holds the request's slots");
  }
  for (const ms of answered) assert.ok(ms < 500, `answered after ${ms} ms`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, MCP_VIEW_CONCURRENCY);
  // The next wave finds every slot taken: answered, no view started.
  for (let i = 0; i < 3; i++) {
    const kept = [];
    const r = await call("document_read", { assetId: ID(2) }, kept);
    assert.equal(r.response.result.isError ?? false, false);
    assert.ok(r.logs.some((l) => l.event === "mcp-view-skipped"));
    assert.equal(kept.length, 0);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, MCP_VIEW_CONCURRENCY);
});

test("a finished view write frees its slot of the cap", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let started = 0;
  const call = protocolWith(() => {
    started += 1;
    return gate;
  });
  const waves = [];
  for (let i = 0; i < MCP_VIEW_CONCURRENCY; i++) {
    const kept = [];
    await call("document_read", { assetId: ID(2) }, kept);
    waves.push(...kept);
  }
  const full = await call("document_read", { assetId: ID(2) });
  assert.ok(full.logs.some((l) => l.event === "mcp-view-skipped"));
  release();
  await Promise.all(waves);
  const again = await call("document_read", { assetId: ID(2) });
  await Promise.all(again.kept);
  assert.equal(started, MCP_VIEW_CONCURRENCY + 1);
  assert.ok(again.logs.every((l) => l.event !== "mcp-view-skipped"));
});

test("asset_stats takes an asset id and an optional window only", async () => {
  const call = protocolWith(() => {});
  const ok = await call("asset_stats", { assetId: ID(2), window: "7d" });
  assert.deepEqual(JSON.parse(ok.response.result.content[0].text), {
    seen: { actor: ACTOR, documentId: ID(2), window: "7d" },
  });
  for (const args of [
    {},
    { assetId: "x" },
    { assetId: ID(2), window: "0d" },
    { assetId: ID(2), extra: 1 },
  ]) {
    const bad = await call("asset_stats", args);
    assert.equal(bad.response.result.isError, true, JSON.stringify(args));
  }
  const [definition] = assetStatsTools({
    tool: (d) => d,
    views: { forDocument: async () => ({}) },
  });
  assert.equal(definition.name, "asset_stats");
});

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const embedViews = (
  await runnerImport(`${root}src/managed/embed-views.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const target = (n, extra = {}) => ({
  documentId: ID(n),
  kind: "diagram",
  title: "T",
  revisionId: ID(n + 100),
  publicationId: null,
  ...extra,
});
const embed = (n, status, extra = {}, targetExtra = {}) => ({
  directive: 0,
  name: "diagram",
  reference: `ws/${ID(n)}`,
  status,
  target: target(n, targetExtra),
  ...extra,
});

test("embed visits: readable targets once per page, nested included", async () => {
  embedViews.resetEmbedViews();
  const references = {
    documentId: ID(50),
    revisionId: ID(51),
    publicationId: null,
    embeds: [
      embed(1, "published", {}, { publicationId: ID(9) }),
      embed(1, "published", {}, { publicationId: ID(9) }),
      embed(2, "draft", {
        embeds: [embed(3, "withdrawn")],
      }),
      embed(4, "restricted"),
      { ...embed(5, "published"), target: undefined },
      embed(6, "published", {}, { kind: "catalog-entry" }),
    ],
  };
  assert.deepEqual(
    embedViews.embedTargets(references).map((t) => t.documentId),
    [ID(1), ID(2), ID(3)],
  );
  const calls = [];
  const client = {
    visitDocument: async (...args) => {
      calls.push(args);
      if (args[0] === ID(3)) throw new Error("offline");
      return { first: false, changes: [] };
    },
  };
  assert.equal(embedViews.sendEmbedViews(references, client), 3);
  assert.equal(embedViews.sendEmbedViews(references, client), 0, "once");
  assert.deepEqual(calls[0], [
    ID(1),
    { publicationId: ID(9) },
    `embed:${ID(50)}`,
  ]);
  assert.deepEqual(calls[1], [
    ID(2),
    { revisionId: ID(102) },
    `embed:${ID(50)}`,
  ]);
  // Another containing page counts again.
  assert.equal(
    embedViews.sendEmbedViews({ ...references, documentId: ID(60) }, client),
    3,
  );
  assert.equal(embedViews.sendEmbedViews(null, client), 0);
});

test("embed views are wired in the page view only, gated on shown and not canvas-only", async () => {
  embedViews.resetEmbedViews();
  const sent = [];
  const references = {
    documentId: ID(70),
    revisionId: ID(71),
    publicationId: null,
    embeds: [embed(7, "published")],
  };
  const source = {
    client: {
      documentReferences: async () => references,
      publicationReferences: async () => references,
    },
    documentId: ID(70),
    revisionId: ID(71),
  };
  const cancel = embedViews.sendEmbedViewsOf(source, {
    visitDocument: async (...args) => sent.push(args),
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 1);
  assert.equal(sent[0][2], `embed:${ID(70)}`);
  cancel();
  const { readFileSync } = await import("node:fs");
  const view = readFileSync(`${root}src/managed/document-view.tsx`, "utf8");
  assert.match(view, /useEmbedViews\(references, shownHere && !canvasOnly\)/);
  const workspace = readFileSync(
    `${root}src/managed/markdown-document-workspace.tsx`,
    "utf8",
  );
  assert.doesNotMatch(workspace, /useEmbedViews/);
});

test("DG-310: a tab shown again for the same revision asks its references once", async () => {
  embedViews.resetEmbedViews();
  const asked = [];
  let fail = true;
  const client = {
    documentReferences: async (documentId, revisionId) => {
      asked.push(revisionId);
      if (fail) throw new Error("offline");
      return { documentId, revisionId, publicationId: null, embeds: [] };
    },
    publicationReferences: async () => {
      throw new Error("unused");
    },
  };
  const visits = { visitDocument: async () => ({}) };
  const settle = () => new Promise((r) => setTimeout(r, 10));
  const source = (revision) => ({
    client,
    documentId: ID(80),
    revisionId: ID(revision),
  });
  embedViews.sendEmbedViewsOf(source(81), visits);
  await settle();
  fail = false;
  embedViews.sendEmbedViewsOf(source(81), visits);
  await settle();
  assert.equal(asked.length, 2, "a failed answer is asked again");
  embedViews.sendEmbedViewsOf(source(81), visits);
  await settle();
  assert.equal(asked.length, 2, "an answered revision is not asked again");
  embedViews.sendEmbedViewsOf(source(82), visits);
  await settle();
  assert.deepEqual(asked.slice(2), [ID(82)], "another revision is asked");
});

test("DG-310: a diagram's not-found references answer is not asked again", async () => {
  embedViews.resetEmbedViews();
  let asked = 0;
  const client = {
    documentReferences: async () => {
      asked += 1;
      throw Object.assign(new Error("not found"), {
        status: 404,
        code: "not-found",
      });
    },
    publicationReferences: async () => {
      throw new Error("unused");
    },
  };
  const source = { client, documentId: ID(90), revisionId: ID(91) };
  const visits = { visitDocument: async () => ({}) };
  embedViews.sendEmbedViewsOf(source, visits);
  await new Promise((r) => setTimeout(r, 10));
  embedViews.sendEmbedViewsOf(source, visits);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked, 1);
});

test("a save that moves the head asks the page's references for embed views only once", async () => {
  const { installEditorDom } = await import("./helpers/editor-dom.mjs");
  const window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  try {
    embedViews.resetEmbedViews();
    const asked = [];
    const references = {
      documentReferences: async (documentId, revisionId) => {
        asked.push(`d:${documentId}:${revisionId}`);
        return { documentId, revisionId, publicationId: null, embeds: [] };
      },
      publicationReferences: async (publicationId) => {
        asked.push(`p:${publicationId}`);
        return {
          documentId: ID(60),
          revisionId: ID(61),
          publicationId,
          embeds: [],
        };
      },
    };
    function Page({ source, enabled }) {
      embedViews.useEmbedViews(source, enabled);
      return null;
    }
    const host = window.document.createElement("div");
    window.document.body.append(host);
    const root = createRoot(host);
    const show = (source, enabled = true) =>
      React.act(async () => {
        root.render(React.createElement(Page, { source, enabled }));
      });
    const head = (revision) => ({
      client: references,
      documentId: ID(60),
      revisionId: ID(revision),
    });
    await show(head(61));
    assert.deepEqual(asked, [`d:${ID(60)}:${ID(61)}`]);
    // Two saves: a new head revision (and a new source object) each time.
    await show(head(62));
    await show(head(63));
    assert.equal(asked.length, 1, "a save sends nothing");
    // Another scope (the publication) is another page: asked once.
    await show({ client: references, publicationId: ID(64) });
    await show({ client: references, publicationId: ID(64) });
    assert.deepEqual(asked.slice(1), [`p:${ID(64)}`]);
    // Hidden, nothing is asked.
    await show(head(65), false);
    assert.equal(asked.length, 2);
    await React.act(async () => root.unmount());
  } finally {
    window.close();
  }
});
