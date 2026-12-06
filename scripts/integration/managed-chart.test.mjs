import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { backfillSearchText } from "../../server/managed/search-text.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";

/**
 * DG-554: the hosted chart kind on PostgreSQL through the real managed server and `/mcp`.
 * An author creates a chart and reads its exact text back; a valid save appends a revision; an
 * invalid chart is refused on create and on save with 422 `validation-failed` and a problem
 * naming the field, and nothing is stored; a text past the chart byte limit is refused; the
 * history lists every revision and a restore brings an earlier text back as a new revision;
 * search finds the chart by its title, a headline word and a column label, never by a data
 * value; a reader of the folder reads the approved chart and cannot save it; a person without
 * access gets not-found from the read, the save and the search; and the `chart` MCP tool
 * creates, reads, writes and lists as the key's person.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-chart
 */
const STARTER = CHART_STARTERS["chart-only"];
/** The starter under `title`, with words of its own in a column label and the subheader. */
const chartText = (title, { label = "Region", subheader } = {}) =>
  STARTER.replace("title: On-time delivery 2026", `title: ${title}`)
    .replace("label: Region", `label: ${label}`)
    .replace(
      "Share of orders delivered on time, by region and month.",
      subheader ?? "Share of orders delivered on time, by region and month.",
    );
/** A mark's value that is no number: one diagnostic at `marks[0].value`. */
const invalidText = (title) =>
  chartText(title).replace("value: 90,", "value: ninety,");

async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: () => {},
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

test("DG-554: the chart kind is created, read, saved, refused, restored, found and guarded as its rules say", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand } = w;
  const viewer = await w.employee("Viewer");
  await w.grant(brand, viewer, "reader");

  // The fixtures are valid and the invalid one names the field, before any request.
  assert.deepEqual(loadChart(chartText("Fixture")).diagnostics, []);
  assert.ok(
    loadChart(invalidText("Fixture")).diagnostics.some(
      (item) => item.path === "marks[0].value",
    ),
  );

  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const createBody = (title, yaml) => ({
    folderId: brand.id,
    title,
    kind: "chart",
    yaml,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const create = (who, title, yaml = chartText(title)) =>
    send(who, "POST", "/api/v1/documents", createBody(title, yaml));
  /** A chart the author made, as the create answers it. */
  const made = async (title, yaml) => {
    const response = await create(author, title, yaml);
    assert.equal(response.status, 201, response.body);
    assert.equal(response.json.kind, "chart");
    return response.json;
  };
  /** The document as `who` opens it, with the etag a write needs. */
  const open = async (who, id) => {
    const response = await send(who, "GET", `/api/v1/documents/${id}`);
    assert.equal(response.status, 200, response.body);
    return { ...response.json, etag: response.headers.etag };
  };
  const save = async (who, id, yaml, summary = "Change") => {
    const current = await w.record(id);
    const etag = (await send(author, "GET", `/api/v1/documents/${id}`)).headers
      .etag;
    return send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: current.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary,
      },
      { "If-Match": etag },
    );
  };
  const headText = async (id) =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].yaml;
  const revisionCount = async (id) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [id],
      )
    ).rows[0].n;
  const chartCount = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM documents WHERE kind='chart'",
      )
    ).rows[0].n;
  /** The 422 a chart refusal answers: its problems name the field. */
  const assertRefused = (response, label) => {
    assert.equal(response.status, 422, `${label}: ${response.body}`);
    assert.equal(response.json.code, "validation-failed", label);
    assert.ok(
      (response.json.problems ?? []).some((problem) =>
        String(problem.message).startsWith("marks[0].value"),
      ),
      `${label}: ${response.body}`,
    );
  };

  await t.test(
    "create and read: the author's chart is stored as kind chart and read back byte for byte",
    async () => {
      const text = chartText("Delivery by region");
      const chart = await made("Delivery by region", text);
      assert.equal(chart.title, "Delivery by region");
      assert.equal(chart.folderId, brand.id);
      const opened = await open(author, chart.id);
      assert.equal(opened.kind, "chart");
      const revision = await send(
        author,
        "GET",
        `/api/v1/documents/${chart.id}/revisions/${opened.headRevisionId}`,
      );
      assert.equal(revision.status, 200, revision.body);
      assert.equal(revision.json.yaml, text);
      assert.equal(await headText(chart.id), text);
      assert.equal(await revisionCount(chart.id), 1);
    },
  );

  await t.test(
    "save: a valid text appends one revision and becomes the head",
    async () => {
      const chart = await made("Saved chart");
      const next = chartText("Saved chart", {
        subheader: "A second wording of the subheader.",
      });
      const saved = await save(author, chart.id, next);
      assert.equal(saved.status, 201, saved.body);
      assert.equal(await headText(chart.id), next);
      assert.equal(await revisionCount(chart.id), 2);
      assert.equal((await w.record(chart.id)).headRevisionId, saved.json.id);
    },
  );

  await t.test(
    "an invalid chart is refused on create and on save with the field named, and nothing is stored",
    async () => {
      const before = await chartCount();
      assertRefused(
        await create(author, "Broken", invalidText("Broken")),
        "create",
      );
      assert.equal(await chartCount(), before);
      const chart = await made("Kept valid");
      const head = await headText(chart.id);
      assertRefused(
        await save(author, chart.id, invalidText("Kept valid")),
        "save",
      );
      assert.equal(await headText(chart.id), head);
      assert.equal(await revisionCount(chart.id), 1);
      // Not chart YAML at all: refused the same way, by its own diagnostic.
      const noChart = await save(author, chart.id, "title: No chart here\n");
      assert.equal(noChart.status, 422, noChart.body);
      assert.equal(noChart.json.code, "validation-failed");
      assert.equal(await revisionCount(chart.id), 1);
    },
  );

  await t.test(
    "a text past the chart byte limit is refused and nothing is stored",
    async () => {
      const before = await chartCount();
      const big = `${chartText("Too big")}# ${"x".repeat(CHART_LIMITS.bytes)}\n`;
      const response = await create(author, "Too big", big);
      assert.ok(
        [413, 422].includes(response.status),
        `${response.status}: ${response.body.slice(0, 400)}`,
      );
      assert.equal(await chartCount(), before);
    },
  );

  await t.test(
    "history and restore: every revision is listed, and a restore brings the first text back as a new revision",
    async () => {
      const first = chartText("Restored chart");
      const chart = await made("Restored chart", first);
      const firstRevision = (await w.record(chart.id)).headRevisionId;
      const second = chartText("Restored chart", {
        subheader: "The wording that is undone.",
      });
      const saved = await save(author, chart.id, second, "Second wording");
      assert.equal(saved.status, 201, saved.body);
      const history = await send(
        author,
        "GET",
        `/api/v1/documents/${chart.id}/history?limit=50`,
      );
      assert.equal(history.status, 200, history.body);
      assert.ok(Array.isArray(history.json.items), history.body);
      for (const revisionId of [firstRevision, saved.json.id])
        assert.ok(history.body.includes(revisionId), revisionId);
      const current = await open(author, chart.id);
      const restored = await send(
        author,
        "POST",
        `/api/v1/documents/${chart.id}/restore`,
        {
          revisionId: firstRevision,
          expectedRevisionId: current.headRevisionId,
          summary: "Back to the first wording",
        },
        { "If-Match": current.etag },
      );
      assert.equal(restored.status, 201, restored.body);
      assert.equal(await headText(chart.id), first);
      assert.equal(await revisionCount(chart.id), 3);
      assert.notEqual(
        (await w.record(chart.id)).headRevisionId,
        firstRevision,
        "a restore appends; it never rewinds the head",
      );
    },
  );

  await t.test(
    "permissions: a reader reads the approved chart and cannot save it; a person without access gets not-found everywhere",
    async () => {
      const text = chartText("Guarded chart");
      const chart = await made("Guarded chart", text);
      // Outsider: the read, the revision, the save and the listing carry nothing.
      const head = (await w.record(chart.id)).headRevisionId;
      for (const path of [
        `/api/v1/documents/${chart.id}`,
        `/api/v1/documents/${chart.id}/revisions/${head}`,
        `/api/v1/documents/${chart.id}/history`,
        `/api/v1/documents/${chart.id}/published`,
      ]) {
        const hidden = await send(stranger, "GET", path);
        assert.equal(hidden.status, 404, `${path}: ${hidden.body}`);
        assert.ok(!hidden.body.includes("Guarded chart"), path);
      }
      const outsiderSave = await save(stranger, chart.id, text);
      assert.ok(
        [403, 404].includes(outsiderSave.status),
        `${outsiderSave.status}: ${outsiderSave.body}`,
      );
      // A reader sees publications only: before the approval the chart is not theirs to read.
      const early = await send(viewer, "GET", `/api/v1/documents/${chart.id}`);
      assert.ok([403, 404].includes(early.status), early.body);
      const approved = await w.approve(
        owner,
        await w.propose(author, chart.id),
      );
      assert.equal(approved.status, 201, approved.body);
      const published = await send(
        viewer,
        "GET",
        `/api/v1/documents/${chart.id}/published`,
      );
      assert.equal(published.status, 200, published.body);
      assert.ok(published.body.includes("Guarded chart"));
      // The reader cannot save, create in the folder, or restore.
      const viewerSave = await save(
        viewer,
        chart.id,
        chartText("Guarded chart", { subheader: "A reader's change." }),
      );
      assert.ok(
        [403, 404].includes(viewerSave.status),
        `${viewerSave.status}: ${viewerSave.body}`,
      );
      const viewerCreate = await create(viewer, "Reader's chart");
      assert.ok(
        [403, 404].includes(viewerCreate.status),
        `${viewerCreate.status}: ${viewerCreate.body}`,
      );
      assert.equal(await headText(chart.id), text);
      assert.equal(await revisionCount(chart.id), 1);
    },
  );

  await t.test(
    "search: the title, a subheader word and a column label find the chart for its author; a data value and an outsider find nothing",
    async () => {
      const chart = await made(
        "Quokkaplan deliveries",
        chartText("Quokkaplan deliveries", {
          label: "Vertriebsgebiet",
          subheader: "Abwanderung by region and month.",
        }),
      );
      // The start-up step builds every part row (the ranked search waits for it).
      await backfillSearchText(w.store);
      const reads = createManagedReadServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        loadEngine: () => import("../../.managed/content-engine.mjs"),
      });
      const hit = async (who, query) =>
        (
          await reads.search({
            actor: who.actor,
            query,
            ranked: true,
            withoutComments: true,
            position: null,
            limit: 50,
          })
        ).items.find((item) => item.id === chart.id);
      for (const query of ["Quokkaplan", "Abwanderung", "Vertriebsgebiet"]) {
        const found = await hit(author, query);
        assert.ok(found, query);
        assert.equal(found.kind, "chart", query);
      }
      // The rows are data, not text to find the chart by.
      assert.equal(await hit(author, "Islands"), undefined, "a data value");
      for (const query of ["Quokkaplan", "Abwanderung", "Vertriebsgebiet"])
        assert.equal(await hit(stranger, query), undefined, query);
    },
  );

  await t.test(
    "MCP: the chart tool creates, reads, writes and lists as the key's person; an invalid text and an outsider are refused",
    async () => {
      const keys = new Map(
        [author, stranger].map((who) => [
          `atlas_${randomBytes(48).toString("base64url")}`,
          who,
        ]),
      );
      const keyOf = (who) => [...keys].find(([, person]) => person === who)[0];
      const mcpPort = await serveMcp(t, {
        mcp: mcpAdapter({
          ...w.dependencies,
          rateLimit: {
            capacity: 10000,
            refillPerMinute: 100000,
            personCapacity: 10000,
            personRefillPerMinute: 100000,
          },
          authenticateBearer: async (secret) => {
            const who = keys.get(secret);
            if (!who) throw new IdentityError("authentication-required");
            return who.actor;
          },
        }),
      });
      const tool = async (who, args) => {
        const rpc = JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "chart", arguments: args },
        });
        const response = await call(mcpPort, MCP_PATH, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${keyOf(who)}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "Content-Length": Buffer.byteLength(rpc),
            // The chart tool is in the opt-in charts group.
            "Atlas-Tool-Groups": "charts",
          },
          body: rpc,
        });
        assert.equal(response.status, 200, response.body);
        const result = response.json.result;
        assert.ok(result, response.body);
        return {
          ok: result.isError !== true,
          value: JSON.parse(result.content[0].text),
        };
      };
      const text = chartText("MCP chart");
      const created = await tool(author, {
        verb: "create",
        folderId: brand.id,
        title: "MCP chart",
        text,
      });
      assert.equal(created.ok, true, JSON.stringify(created.value));
      assert.equal(created.value.document.kind, "chart");
      assert.equal(created.value.valid, true);
      const id = created.value.document.id;
      assert.equal(await headText(id), text);

      const read = await tool(author, { verb: "read", documentId: id });
      assert.equal(read.ok, true, JSON.stringify(read.value));
      assert.equal(read.value.text, text);
      assert.equal(typeof read.value.etag, "string");
      const headRevisionId = read.value.headRevisionId ?? read.value.revisionId;
      assert.equal(headRevisionId, (await w.record(id)).headRevisionId);

      const next = chartText("MCP chart", {
        subheader: "Written through the chart tool.",
      });
      const refused = await tool(author, {
        verb: "write",
        documentId: id,
        etag: read.value.etag,
        expectedRevisionId: headRevisionId,
        text: invalidText("MCP chart"),
      });
      assert.equal(refused.ok, false, JSON.stringify(refused.value));
      assert.equal(refused.value.code, "validation-failed");
      assert.ok(
        (refused.value.diagnostics ?? []).some(
          (item) => item.path === "marks[0].value",
        ),
        JSON.stringify(refused.value),
      );
      assert.equal(await revisionCount(id), 1);

      const written = await tool(author, {
        verb: "write",
        documentId: id,
        etag: read.value.etag,
        expectedRevisionId: headRevisionId,
        text: next,
      });
      assert.equal(written.ok, true, JSON.stringify(written.value));
      assert.equal(await headText(id), next);
      assert.equal(await revisionCount(id), 2);
      const kind = (
        await w.db.query(
          "SELECT revision_kind AS kind FROM revisions WHERE document_id=$1 AND id=(SELECT head_revision_id FROM documents WHERE id=$1)",
          [id],
        )
      ).rows[0].kind;
      assert.equal(kind, "mcp", "an MCP save is marked as one");

      // A stale write names nothing new and stores nothing.
      const stale = await tool(author, {
        verb: "write",
        documentId: id,
        etag: read.value.etag,
        expectedRevisionId: headRevisionId,
        text: chartText("MCP chart", { subheader: "A stale write." }),
      });
      assert.equal(stale.ok, false, JSON.stringify(stale.value));
      assert.ok(
        ["precondition-failed", "conflict"].includes(stale.value.code),
        JSON.stringify(stale.value),
      );
      assert.equal(await revisionCount(id), 2);

      const listed = await tool(author, { verb: "list", limit: 100 });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.ok(listed.value.items.length > 0);
      assert.ok(listed.value.items.some((item) => item.id === id));
      for (const item of listed.value.items)
        assert.equal(item.kind, "chart", JSON.stringify(item));

      // Another person's key: the chart is not found and not listed.
      const hidden = await tool(stranger, { verb: "read", documentId: id });
      assert.equal(hidden.ok, false);
      assert.equal(hidden.value.code, "not-found");
      assert.ok(!JSON.stringify(hidden.value).includes("MCP chart"));
      const theirs = await tool(stranger, { verb: "list", limit: 100 });
      assert.equal(theirs.ok, true, JSON.stringify(theirs.value));
      assert.deepEqual(theirs.value.items, []);
    },
  );
});
