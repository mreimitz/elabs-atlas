import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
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
 * access gets not-found from the read, the save and the search; the `chart` MCP tool
 * creates, reads, writes and lists as the key's person; and a chart placed in a document
 * (`::chart-asset`) is pinned at save, listed in its used-in, shown to a person who may not
 * read it as the neutral placeholder, and repinned by a save after a newer revision; and the
 * same on a story's slide (a story's revision references carry its stale pins too). DG-561:
 * approving a chart with a blocking check is refused with 422 and the check, nothing is
 * published, and the fixed chart publishes.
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
    "DG-561: publishing refuses a chart with a blocking check; the draft still saves, and the fixed chart publishes",
    async () => {
      // A pie of a negative value: the pie-negative check blocks it.
      const pie = (value) =>
        JSON.stringify(
          {
            chart: 1,
            title: "Signed pie",
            form: "pie",
            data: {
              columns: [
                { key: "k", label: "Name", type: "text" },
                { key: "v", label: "Value", type: "number" },
              ],
              rows: [
                ["Alpha", 3],
                ["Beta", value],
              ],
            },
            encoding: { x: "k", y: "v" },
            text: {
              headline: { text: "Beta leads" },
              source: { text: "Source: sample data." },
            },
            parts: [{ id: "chart", kind: "chart", width: "full" }],
          },
          null,
          1,
        );
      assert.deepEqual(loadChart(pie(-5)).diagnostics, []);
      // The draft with the blocking check is created and saved: the rule is publication's only.
      const chart = await made("Signed pie", pie(-5));
      const resaved = await save(author, chart.id, pie(-6), "Still negative");
      assert.equal(resaved.status, 201, resaved.body);
      const proposal = await w.propose(author, chart.id);
      const refused = await w.approve(owner, proposal);
      assert.equal(refused.status, 422, refused.body);
      assert.equal(refused.json.code, "validation-failed");
      assert.match(
        refused.json.error,
        /^This chart cannot be published\. “Signed pie”: A pie /,
      );
      assert.deepEqual(
        refused.json.problems.map(({ code, sceneId, line }) => ({
          code,
          sceneId,
          line,
        })),
        [{ code: "pie-negative", sceneId: null, line: null }],
      );
      assert.equal(refused.json.problems[0].route?.view, "chart");
      // Nothing is published, and the proposal stays undecided.
      assert.equal((await w.record(chart.id)).publicationId ?? null, null);
      const unpublished = await send(
        owner,
        "GET",
        `/api/v1/documents/${chart.id}/published`,
      );
      assert.equal(unpublished.status, 404, unpublished.body);
      const pending = await send(
        owner,
        "GET",
        `/api/v1/proposals/${proposal.id}`,
      );
      assert.equal(pending.status, 200, pending.body);
      assert.equal(pending.json.status, "submitted");
      // Fixed, saved and proposed again: it publishes.
      const fixed = await save(author, chart.id, pie(5), "Fixed");
      assert.equal(fixed.status, 201, fixed.body);
      const approved = await w.approve(
        owner,
        await w.propose(author, chart.id),
      );
      assert.equal(approved.status, 201, approved.body);
      const published = await send(
        owner,
        "GET",
        `/api/v1/documents/${chart.id}/published`,
      );
      assert.equal(published.status, 200, published.body);
      assert.ok(published.body.includes("Signed pie"));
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
    "placed in a document: a save pins the chart's head, used-in lists the document, a newer revision is a stale pin a re-save updates, and a non-reader gets the placeholder",
    async () => {
      const peer = await w.employee("Peer");
      const shared = await w.restricted("Shared notes", owner, [
        [author, "contributor"],
        [peer, "contributor"],
      ]);
      const chart = await made("Placed chart");
      const chartHead = (await w.record(chart.id)).headRevisionId;
      const placed = (id) =>
        `# Report\n\n::chart-asset{ref=ws/${id} caption="By region" width=80% align=center}\n`;
      const createDoc = (who, folder, title, text) =>
        send(who, "POST", "/api/v1/documents", {
          folderId: folder.id,
          title,
          kind: "doc",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        });
      const pins = async (revisionId) =>
        (
          await w.db.query(
            "SELECT reference, kind, document_id, dependency_revision_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
            [revisionId],
          )
        ).rows;
      const references = async (who, id, revisionId, view = "live") =>
        send(
          who,
          "GET",
          `/api/v1/documents/${id}/revisions/${revisionId}/references?view=${view}`,
        );

      // The save pins the chart's head as a chart pin.
      const created = await createDoc(
        author,
        shared,
        "Report",
        placed(chart.id),
      );
      assert.equal(created.status, 201, created.body);
      const host = created.json;
      const pinnedAt = (await w.record(host.id)).headRevisionId;
      assert.deepEqual(await pins(pinnedAt), [
        {
          reference: `ws/${chart.id}`,
          kind: "chart",
          document_id: chart.id,
          dependency_revision_id: chartHead,
        },
      ]);

      // A wrong kind and a chart the saver cannot read are refused, and nothing is stored.
      const wrongKind = await createDoc(
        author,
        shared,
        "Wrong kind",
        placed(host.id),
      );
      assert.equal(wrongKind.status, 422, wrongKind.body);
      // The web route answers a refused save with the bare code; the reason ("::chart-asset
      // takes a chart, ...") reaches MCP and the editor through validation, proven in
      // managed-document-pins.test.mjs.
      assert.equal(wrongKind.json.code, "validation-failed", wrongKind.body);
      const secret = await send(stranger, "POST", "/api/v1/documents", {
        ...createBody("Secret chart", chartText("Secret chart")),
        folderId: w.hidden.id,
      });
      assert.equal(secret.status, 201, secret.body);
      const unreadable = await createDoc(
        author,
        shared,
        "Unreadable",
        placed(secret.json.id),
      );
      assert.equal(unreadable.status, 422, unreadable.body);
      assert.ok(!unreadable.body.includes("Secret chart"));

      // The author reads the embed as the pinned chart revision.
      const forAuthor = await references(author, host.id, pinnedAt);
      assert.equal(forAuthor.status, 200, forAuthor.body);
      assert.deepEqual(forAuthor.json.embeds, [
        {
          directive: 0,
          name: "chart-asset",
          reference: `ws/${chart.id}`,
          status: "draft",
          target: {
            documentId: chart.id,
            kind: "chart",
            title: "Placed chart",
            revisionId: chartHead,
            publicationId: null,
          },
        },
      ]);
      assert.deepEqual(forAuthor.json.stalePins, []);

      // A person who may read the document but not the chart gets the neutral placeholder.
      const forPeer = await references(peer, host.id, pinnedAt);
      assert.equal(forPeer.status, 200, forPeer.body);
      assert.deepEqual(forPeer.json.embeds, [
        {
          directive: 0,
          name: "chart-asset",
          reference: `ws/${chart.id}`,
          status: "restricted",
        },
      ]);
      assert.ok(!forPeer.body.includes("Placed chart"));
      assert.ok(!forPeer.body.includes(chartHead));

      // Used in: the chart's author sees the document; the peer cannot ask about the chart.
      const usedIn = await send(
        author,
        "GET",
        `/api/v1/documents/${chart.id}/used-in`,
      );
      assert.equal(usedIn.status, 200, usedIn.body);
      assert.ok(
        usedIn.json.items.some(
          (item) => item.documentId === host.id && item.kind === "doc",
        ),
        usedIn.body,
      );
      const peerUsedIn = await send(
        peer,
        "GET",
        `/api/v1/documents/${chart.id}/used-in`,
      );
      assert.equal(peerUsedIn.status, 404, peerUsedIn.body);

      // A newer chart revision: the pinned revision is stale for the writer, not for the peer.
      const moved = await save(
        author,
        chart.id,
        chartText("Placed chart", { subheader: "A newer wording." }),
      );
      assert.equal(moved.status, 201, moved.body);
      const newHead = (await w.record(chart.id)).headRevisionId;
      assert.notEqual(newHead, chartHead);
      const stale = await references(author, host.id, pinnedAt);
      assert.equal(stale.status, 200, stale.body);
      assert.deepEqual(
        stale.json.stalePins.map((pin) => [
          pin.reference,
          pin.kind,
          pin.pinned.revisionId,
          pin.head.status,
          pin.head.revisionId,
        ]),
        [[`ws/${chart.id}`, "chart", chartHead, "draft", newHead]],
      );
      // The live view follows the chart's head, as for every embed; the pinned view keeps the
      // pinned revision until the document is saved again.
      assert.equal(stale.json.embeds[0].target.revisionId, newHead);
      const kept = await references(author, host.id, pinnedAt, "pinned");
      assert.equal(kept.status, 200, kept.body);
      assert.equal(kept.json.embeds[0].target.revisionId, chartHead);
      assert.deepEqual(
        (await references(peer, host.id, pinnedAt)).json.stalePins,
        [],
      );

      // Update pins: a save of the unchanged text pins the new head; nothing is stale.
      const etag = (await send(author, "GET", `/api/v1/documents/${host.id}`))
        .headers.etag;
      const repinned = await send(
        author,
        "POST",
        `/api/v1/documents/${host.id}/revisions`,
        {
          expectedRevisionId: pinnedAt,
          yaml: placed(chart.id),
          schemaVersion: "1",
          summary: "Update pins",
        },
        { "If-Match": etag },
      );
      assert.equal(repinned.status, 201, repinned.body);
      const repinnedAt = (await w.record(host.id)).headRevisionId;
      assert.notEqual(repinnedAt, pinnedAt);
      assert.equal((await pins(repinnedAt))[0].dependency_revision_id, newHead);
      const fresh = await references(author, host.id, repinnedAt);
      assert.equal(fresh.json.embeds[0].target.revisionId, newHead);
      assert.deepEqual(fresh.json.stalePins, []);
      // The earlier revision keeps its pin.
      assert.equal((await pins(pinnedAt))[0].dependency_revision_id, chartHead);
    },
  );

  await t.test(
    "placed on a story's slide: a save pins the chart, refuses a wrong kind and an unreadable chart, used-in lists the story, a newer revision is a stale pin a re-save updates, and a non-reader gets the placeholder",
    async () => {
      const peer = await w.employee("Story peer");
      const shared = await w.restricted("Shared stories", owner, [
        [author, "contributor"],
        [peer, "contributor"],
      ]);
      // The story's design (`w.deck` names it): published, so the story saves.
      const template = await w.createTemplate(
        author,
        "Chart story design",
        w.manifest("1.0.0"),
      );
      const designPublished = await w.publish(template.id);
      assert.equal(designPublished.status, 201, designPublished.body);
      const chart = await made("Slide chart");
      const chartHead = (await w.record(chart.id)).headRevisionId;
      const storyText = (id) =>
        w.deck("Chart story") +
        `\n--- {#s-chart layout=title-content}\n# The chart\n\n::chart-asset{ref=ws/${id} caption="By region"}\n`;
      const chartPins = async (revisionId) =>
        (
          await w.db.query(
            "SELECT reference, kind, document_id, dependency_revision_id FROM revision_dependencies WHERE revision_id=$1 AND kind='chart' ORDER BY reference",
            [revisionId],
          )
        ).rows;
      const references = async (who, id, revisionId, view = "live") =>
        send(
          who,
          "GET",
          `/api/v1/documents/${id}/revisions/${revisionId}/references?view=${view}`,
        );
      const chartEntry = (answer) =>
        answer.json.embeds.find((entry) => entry.name === "chart-asset");

      // The save pins the chart's head (it has no publication) as a chart pin.
      const story = await w.presentation(
        author,
        shared.id,
        "Chart story",
        storyText(chart.id),
      );
      assert.equal(story.kind, "story");
      const pinnedAt = (await w.record(story.id)).headRevisionId;
      assert.deepEqual(await chartPins(pinnedAt), [
        {
          reference: `ws/${chart.id}`,
          kind: "chart",
          document_id: chart.id,
          dependency_revision_id: chartHead,
        },
      ]);

      // A wrong kind and a chart the saver cannot read are refused with the documents'
      // messages, and nothing is stored.
      const refusal = async (text) => {
        let caught;
        await assert.rejects(w.save(author, story.id, text), (error) => {
          caught = error;
          return true;
        });
        assert.equal(caught.code, "invalid-content", String(caught));
        return (caught.diagnostics ?? []).map((d) => d.message).join("\n");
      };
      const notChart = await send(author, "POST", "/api/v1/documents", {
        folderId: shared.id,
        title: "Not a chart",
        kind: "doc",
        yaml: "# Not a chart\n",
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(notChart.status, 201, notChart.body);
      assert.match(
        await refusal(storyText(notChart.json.id)),
        /::chart-asset takes a chart, not this kind of item\./,
      );
      const secret = await send(stranger, "POST", "/api/v1/documents", {
        ...createBody("Secret slide chart", chartText("Secret slide chart")),
        folderId: w.hidden.id,
      });
      assert.equal(secret.status, 201, secret.body);
      const unreadable = await refusal(storyText(secret.json.id));
      assert.match(unreadable, /names nothing you can read/);
      assert.ok(!unreadable.includes("Secret slide chart"));
      assert.equal((await w.record(story.id)).headRevisionId, pinnedAt);

      // The author reads the embed as the pinned chart revision; the peer, who may read the
      // story but not the chart, gets the restricted placeholder and nothing of the chart.
      const forAuthor = await references(author, story.id, pinnedAt);
      assert.equal(forAuthor.status, 200, forAuthor.body);
      assert.deepEqual(chartEntry(forAuthor), {
        directive: chartEntry(forAuthor).directive,
        name: "chart-asset",
        reference: `ws/${chart.id}`,
        status: "draft",
        target: {
          documentId: chart.id,
          kind: "chart",
          title: "Slide chart",
          revisionId: chartHead,
          publicationId: null,
        },
      });
      assert.deepEqual(forAuthor.json.stalePins, []);
      const forPeer = await references(peer, story.id, pinnedAt);
      assert.equal(forPeer.status, 200, forPeer.body);
      assert.equal(chartEntry(forPeer).status, "restricted");
      assert.equal(chartEntry(forPeer).target, undefined);
      assert.ok(!forPeer.body.includes("Slide chart"));
      assert.ok(!forPeer.body.includes(chartHead));

      // Used in: the chart's author sees the story.
      const usedIn = await send(
        author,
        "GET",
        `/api/v1/documents/${chart.id}/used-in`,
      );
      assert.equal(usedIn.status, 200, usedIn.body);
      assert.ok(
        usedIn.json.items.some(
          (item) => item.documentId === story.id && item.kind === "story",
        ),
        usedIn.body,
      );

      // A newer chart revision: the story's pin is stale for its writer, not for the peer.
      const moved = await save(
        author,
        chart.id,
        chartText("Slide chart", { subheader: "A newer slide wording." }),
      );
      assert.equal(moved.status, 201, moved.body);
      const newHead = (await w.record(chart.id)).headRevisionId;
      const stale = await references(author, story.id, pinnedAt);
      assert.equal(stale.status, 200, stale.body);
      assert.deepEqual(
        stale.json.stalePins.map((pin) => [
          pin.reference,
          pin.kind,
          pin.pinned.revisionId,
          pin.head.revisionId,
        ]),
        [[`ws/${chart.id}`, "chart", chartHead, newHead]],
      );
      assert.deepEqual(
        (await references(peer, story.id, pinnedAt)).json.stalePins ?? [],
        [],
      );
      const kept = await references(author, story.id, pinnedAt, "pinned");
      assert.equal(chartEntry(kept).target.revisionId, chartHead);

      // Update pins: the story's unchanged text saved again pins the new head.
      const repinned = await save(
        author,
        story.id,
        storyText(chart.id),
        "Update pins",
      );
      assert.equal(repinned.status, 201, repinned.body);
      const repinnedAt = (await w.record(story.id)).headRevisionId;
      assert.notEqual(repinnedAt, pinnedAt);
      assert.equal(
        (await chartPins(repinnedAt))[0].dependency_revision_id,
        newHead,
      );
      assert.deepEqual(
        (await references(author, story.id, repinnedAt)).json.stalePins,
        [],
      );
      assert.equal(
        (await chartPins(pinnedAt))[0].dependency_revision_id,
        chartHead,
      );
    },
  );

  await t.test(
    "MCP: the chart tool creates, reads, writes and lists as the key's person; an invalid text and an outsider are refused",
    async () => {
      const keys = new Map(
        [author, stranger, viewer].map((who) => [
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

      // DG-562: operations change parts and steps by ID and leave the other lines as they were.
      const before = await tool(author, { verb: "read", documentId: id });
      const change = {
        verb: "write",
        documentId: id,
        etag: before.value.etag,
        expectedRevisionId: before.value.headRevisionId,
      };
      const operations = [
        {
          op: "addPart",
          part: { kind: "text", id: "why", text: "A strike closed the port." },
          row: 1,
        },
        {
          op: "addStep",
          step: { id: "step-why", title: "Why it fell", focus: "why" },
        },
      ];
      const missing = await tool(author, {
        ...change,
        operations: [...operations, { op: "removePart", id: "nowhere" }],
      });
      assert.equal(missing.ok, false, JSON.stringify(missing.value));
      assert.equal(
        await revisionCount(id),
        2,
        "one refused operation stores none of them",
      );
      const trial = await tool(author, { ...change, operations, dryRun: true });
      assert.equal(trial.ok, true, JSON.stringify(trial.value));
      assert.equal(await revisionCount(id), 2, "a dry run stores nothing");
      const changed = await tool(author, { ...change, operations });
      assert.equal(changed.ok, true, JSON.stringify(changed.value));
      assert.equal(await revisionCount(id), 3);
      const stored = await headText(id);
      const { chart } = loadChart(stored);
      assert.ok(chart.parts.some((part) => part.id === "why"));
      assert.equal(
        chart.steps.find((step) => step.id === "step-why").state.focus,
        "why",
      );
      const lines = new Set(stored.split("\n"));
      assert.deepEqual(
        next.split("\n").filter((line) => !lines.has(line)),
        [],
        "every line of the chart before is still there",
      );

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
      assert.equal(await revisionCount(id), 3);

      // A revision the chart does not hold is the same conflict, naming the live one.
      const live = await tool(author, { verb: "read", documentId: id });
      const invented = await tool(author, {
        verb: "write",
        documentId: id,
        etag: live.value.etag,
        expectedRevisionId: randomUUID(),
        text: chartText("MCP chart", { subheader: "An invented revision." }),
      });
      assert.deepEqual(
        [invented.ok, invented.value.code, invented.value.currentRevisionId],
        [false, "conflict", live.value.headRevisionId],
        JSON.stringify(invented.value),
      );
      assert.equal(await revisionCount(id), 3);

      // A reader of the folder: not found until a revision is approved, then that revision.
      const early = await tool(viewer, { verb: "read", documentId: id });
      assert.deepEqual([early.ok, early.value.code], [false, "not-found"]);
      const approved = await w.approve(owner, await w.propose(author, id));
      assert.equal(approved.status, 201, approved.body);
      const asReader = await tool(viewer, { verb: "read", documentId: id });
      assert.equal(asReader.ok, true, JSON.stringify(asReader.value));
      assert.deepEqual(
        [asReader.value.source, asReader.value.etag, asReader.value.text],
        ["publication", null, stored],
      );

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
      // The stranger lists only charts of their own (the placement test above gave them one).
      assert.ok(
        theirs.value.items.every(
          (item) => item.id !== id && item.access === "author",
        ),
        JSON.stringify(theirs.value.items),
      );
    },
  );
});
