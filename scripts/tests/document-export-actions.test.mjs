/**
 * DG-141 step 7: what the document page's "PDF" and "Markdown (zip)" do
 * (src/managed/document-export/export-actions.ts), with fake dependencies that
 * log every step: the audience read as the server reads it, the restricted-parts
 * warning only when a part cannot be read, the file built before the record is
 * written and handed over only after it, one fresh attempt on a 409
 * `export-parts-changed`, no record for a refused customer export, and the
 * record request for both sources and both formats (through the real client's
 * request body).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const actions = await load("src/managed/document-export/export-actions.ts");
const { createManagedClient, ManagedApiError } = await load(
  "src/managed/client.ts",
);
const { CustomerExportError } = await load(
  "src/managed/document-export/customer-plan.ts",
);
const { PrintBusyError } = await load(
  "src/managed/document-export/print-document.tsx",
);
const {
  DOCUMENT_EXPORT_ITEMS,
  DOCUMENT_EXPORT_LABELS,
  documentExportAudience,
  exportRecordRequest,
  exportViewOf,
  exportViewStore,
  publishExportView,
  runDocumentExport,
  askRestrictedExport,
  answerRestrictedExport,
  cancelRestrictedExport,
  exportWarningStore,
  liveExportDeps,
} = actions;

/** One task later: the warning opens after the menu that asked has closed. */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DOC = id(1);
const REVISION = id(2);
const PUBLICATION = id(3);

const readable = (n) => ({
  directive: n,
  name: "diagram",
  reference: `ws/${id(10 + n)}`,
  status: "published",
  target: {
    documentId: id(10 + n),
    kind: "diagram",
    title: "Part",
    revisionId: id(20 + n),
    publicationId: id(30 + n),
  },
});
const restricted = (n) => ({
  directive: n,
  name: "include",
  reference: `ws/${id(10 + n)}`,
  status: "restricted",
});
const referencesOf = (...embeds) => ({ embeds, changedSinceApproval: 0 });

const textOf = (front) =>
  front === null ? "# Body\n" : `---\n${front}\n---\n# Body\n`;

const revisionView = { revisionId: REVISION, partsView: "live" };
const publicationView = { publicationId: PUBLICATION, partsView: "approved" };

const source = (overrides = {}) => ({
  documentId: DOC,
  name: "Design",
  ownerName: "Ada",
  view: revisionView,
  references: referencesOf(readable(1)),
  text: textOf("audience: internal"),
  ...overrides,
});

const partsChanged = () =>
  new ManagedApiError(
    409,
    "export-parts-changed",
    "A part changed since the export was built.",
  );

/**
 * Fake dependencies: every step is logged in order. `records` lists the
 * outcome of each record call in turn ("ok" or an error to throw).
 */
function fakeDeps({
  records = ["ok"],
  confirm = true,
  shown = true,
  reread = () => referencesOf(readable(1)),
  buildMarkdown,
  print,
} = {}) {
  const log = [];
  const sent = [];
  let recordCall = 0;
  let readCall = 0;
  const deps = {
    async readReferences(documentId, view) {
      log.push(`read-references ${documentId} ${JSON.stringify(view)}`);
      return reread(readCall++);
    },
    async createRecord(documentId, input) {
      log.push("record");
      sent.push({ documentId, input });
      const outcome = records[recordCall++] ?? "ok";
      if (outcome !== "ok") throw outcome;
      return { id: id(99) };
    },
    async confirmRestricted() {
      log.push("warning");
      return confirm;
    },
    stillShown() {
      return shown;
    },
    started() {
      log.push("started");
    },
    buildMarkdown:
      buildMarkdown ??
      (async (input) => {
        log.push(`build-markdown ${input.audience}`);
        return { blob: new Blob(["zip"]), fileName: "design.zip" };
      }),
    saveBlob(blob, fileName) {
      log.push(`save ${fileName}`);
    },
    print:
      print ??
      (async (input, { beforePrint }) => {
        // The real printDocument: lay out, run beforePrint, then open the dialog.
        log.push(`layout ${input.audience}`);
        await beforePrint();
        log.push("print-dialog");
      }),
  };
  return { deps, log, sent };
}

test("the document page offers exactly PDF and Markdown (zip)", () => {
  assert.deepEqual(
    DOCUMENT_EXPORT_ITEMS.map((item) => [item.format, item.label]),
    [
      ["pdf", "PDF"],
      ["markdown", "Markdown (zip)"],
    ],
  );
  assert.equal(DOCUMENT_EXPORT_LABELS.warningCancel, "Cancel");
  assert.equal(DOCUMENT_EXPORT_LABELS.warningConfirm, "Export");
});

test("the audience is read as the server reads it, failing closed", () => {
  assert.deepEqual(documentExportAudience(textOf(null)), {
    ok: true,
    audience: "internal",
  });
  assert.deepEqual(documentExportAudience(textOf("title: Design")), {
    ok: true,
    audience: "internal",
  });
  assert.deepEqual(documentExportAudience(textOf("audience: customer")), {
    ok: true,
    audience: "customer",
  });
  assert.deepEqual(documentExportAudience(textOf("audience: internal")), {
    ok: true,
    audience: "internal",
  });
  assert.deepEqual(documentExportAudience(textOf("audience:")), {
    ok: true,
    audience: "internal",
  });
  for (const value of ["partner", "Customer", "[customer]", "1", "true"])
    assert.deepEqual(
      documentExportAudience(textOf(`audience: ${value}`)),
      { ok: false, problem: "audience" },
      value,
    );
  // Unclosed, unreadable or not a mapping: who it is for cannot be told.
  for (const text of [
    "---\naudience: customer\n# Body\n",
    textOf("audience: [customer"),
    textOf("- customer"),
    textOf("a: &x 1\nb: *x"),
  ])
    assert.deepEqual(
      documentExportAudience(text),
      { ok: false, problem: "front-matter" },
      text,
    );
});

for (const format of ["markdown", "pdf"])
  test(`${format}: the file is built, then recorded, then handed over`, async () => {
    const { deps, log, sent } = fakeDeps();
    const outcome = await runDocumentExport(format, source(), deps);
    assert.deepEqual(
      outcome,
      format === "markdown"
        ? { kind: "saved", fileName: "design.zip" }
        : { kind: "printed" },
    );
    assert.deepEqual(
      log,
      format === "markdown"
        ? ["started", "build-markdown internal", "record", "save design.zip"]
        : ["started", "layout internal", "record", "print-dialog"],
    );
    assert.equal(sent.length, 1);
  });

for (const format of ["markdown", "pdf"])
  test(`${format}: a record that fails hands nothing over`, async () => {
    const { deps, log } = fakeDeps({
      records: [new ManagedApiError(403, "forbidden", "Not allowed.")],
    });
    const outcome = await runDocumentExport(format, source(), deps);
    assert.equal(outcome.kind, "failed");
    assert.ok(!log.includes("save design.zip"));
    assert.ok(!log.includes("print-dialog"));
  });

for (const format of ["markdown", "pdf"])
  test(`${format}: a 409 is retried once with fresh references, then fails`, async () => {
    // First 409, then success: references again, file again, record again.
    const fresh = referencesOf(readable(2));
    const once = fakeDeps({
      records: [partsChanged(), "ok"],
      reread: () => fresh,
    });
    const outcome = await runDocumentExport(format, source(), once.deps);
    assert.equal(
      outcome.kind,
      format === "markdown" ? "saved" : "printed",
      JSON.stringify(outcome),
    );
    const build =
      format === "markdown" ? "build-markdown internal" : "layout internal";
    const handOver = format === "markdown" ? "save design.zip" : "print-dialog";
    assert.deepEqual(once.log, [
      "started",
      build,
      "record",
      `read-references ${DOC} ${JSON.stringify(revisionView)}`,
      build,
      "record",
      handOver,
    ]);
    // The second record names the fresh references' parts.
    assert.equal(once.sent[0].input.parts[0].documentId, id(11));
    assert.equal(once.sent[1].input.parts[0].documentId, id(12));

    // Two 409s: one fresh attempt only, then an error; nothing handed over.
    const twice = fakeDeps({ records: [partsChanged(), partsChanged()] });
    const failed = await runDocumentExport(format, source(), twice.deps);
    assert.deepEqual(failed, {
      kind: "failed",
      message: DOCUMENT_EXPORT_LABELS.partsChanged,
    });
    assert.equal(twice.sent.length, 2);
    assert.equal(twice.log.filter((step) => step === "record").length, 2);
    assert.ok(!twice.log.includes(handOver));
  });

test("the warning shows only when a part cannot be read", async () => {
  const quiet = fakeDeps();
  await runDocumentExport("markdown", source(), quiet.deps);
  assert.ok(!quiet.log.includes("warning"));

  const go = fakeDeps();
  await runDocumentExport(
    "markdown",
    source({ references: referencesOf(readable(1), restricted(2)) }),
    go.deps,
  );
  assert.deepEqual(go.log, [
    "warning",
    "started",
    "build-markdown internal",
    "record",
    "save design.zip",
  ]);
  // The restricted part is recorded without ids.
  assert.deepEqual(go.sent[0].input.parts[1], {
    depth: 0,
    name: "include",
    status: "restricted",
    documentId: null,
    revisionId: null,
    publicationId: null,
  });

  // Cancel: nothing built, recorded or handed over.
  for (const format of ["markdown", "pdf"]) {
    const cancel = fakeDeps({ confirm: false });
    const outcome = await runDocumentExport(
      format,
      source({ references: referencesOf(restricted(1)) }),
      cancel.deps,
    );
    assert.deepEqual(outcome, { kind: "cancelled" });
    assert.deepEqual(cancel.log, ["warning"]);
  }

  // A retry after the person confirmed does not ask again.
  const retried = fakeDeps({
    records: [partsChanged(), "ok"],
    reread: () => referencesOf(restricted(1)),
  });
  await runDocumentExport(
    "markdown",
    source({ references: referencesOf(restricted(1)) }),
    retried.deps,
  );
  assert.equal(retried.log.filter((step) => step === "warning").length, 1);
});

test("a customer export the filter refuses writes no record", async () => {
  const refusal = new CustomerExportError(
    "A part cannot be shown to a customer.",
  );
  for (const format of ["markdown", "pdf"]) {
    const { deps, log, sent } = fakeDeps({
      buildMarkdown: async () => {
        throw refusal;
      },
      print: async () => {
        throw refusal;
      },
    });
    const outcome = await runDocumentExport(
      format,
      source({ text: textOf("audience: customer") }),
      deps,
    );
    assert.deepEqual(outcome, { kind: "refused", message: refusal.message });
    assert.equal(sent.length, 0);
    assert.ok(!log.includes("record"));
  }
});

test("an audience Atlas does not know is refused before anything runs", async () => {
  for (const [front, message] of [
    ["audience: partner", DOCUMENT_EXPORT_LABELS.audience],
    ["audience: [x", DOCUMENT_EXPORT_LABELS.frontMatter],
  ]) {
    const { deps, log } = fakeDeps();
    const outcome = await runDocumentExport(
      "pdf",
      source({ text: textOf(front) }),
      deps,
    );
    assert.deepEqual(outcome, { kind: "refused", message });
    assert.deepEqual(log, []);
  }
});

test("a busy print and an abort hand nothing over", async () => {
  const busy = new PrintBusyError();
  const { deps, sent } = fakeDeps({
    print: async () => {
      throw busy;
    },
  });
  assert.deepEqual(await runDocumentExport("pdf", source(), deps), {
    kind: "failed",
    message: busy.message,
  });
  assert.equal(sent.length, 0);

  const controller = new AbortController();
  const aborted = fakeDeps({
    buildMarkdown: async () => {
      controller.abort();
      return { blob: new Blob(["zip"]), fileName: "design.zip" };
    },
  });
  assert.deepEqual(
    await runDocumentExport(
      "markdown",
      source(),
      aborted.deps,
      controller.signal,
    ),
    { kind: "cancelled" },
  );
  assert.ok(!aborted.log.includes("save design.zip"));
  assert.equal(aborted.sent.length, 0);
});

test("without the page's references the view's references are read first", async () => {
  const { deps, log } = fakeDeps();
  await runDocumentExport(
    "pdf",
    source({ references: null, view: publicationView }),
    deps,
  );
  assert.equal(
    log[0],
    `read-references ${DOC} ${JSON.stringify(publicationView)}`,
  );
});

test("the record request for both sources and both formats", async () => {
  const bodies = [];
  const fetcher = async (url, init = {}) => {
    if (String(url).endsWith("/api/auth/csrf"))
      return new Response(JSON.stringify({ token: "t".repeat(40) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    bodies.push({
      url: String(url),
      method: init.method,
      body: JSON.parse(init.body),
    });
    return new Response(
      JSON.stringify({ error: { code: "x", message: "x" } }),
      {
        status: 500,
        headers: { "content-type": "application/json" },
      },
    );
  };
  const client = createManagedClient(fetcher);
  for (const format of ["pdf", "markdown"])
    for (const view of [revisionView, publicationView]) {
      const { deps, sent } = fakeDeps();
      await runDocumentExport(
        format,
        source({ view, text: textOf("audience: customer") }),
        deps,
      );
      assert.deepEqual(
        sent[0].input,
        exportRecordRequest(format, "customer", view, sent[0].input.parts),
      );
      await client
        .createExportRecord(DOC, sent[0].input)
        .catch(() => undefined);
    }
  const expectedParts = [
    {
      depth: 0,
      name: "diagram",
      status: "published",
      documentId: id(11),
      revisionId: id(21),
      publicationId: id(31),
    },
  ];
  assert.deepEqual(
    bodies.map(({ url, method, body }) => [url, method, body]),
    [
      ["pdf", revisionView],
      ["pdf", publicationView],
      ["markdown", revisionView],
      ["markdown", publicationView],
    ].map(([format, view]) => [
      `/api/v1/documents/${DOC}/export-records`,
      "POST",
      {
        acknowledgeUngoverned: true,
        format,
        audience: "customer",
        ...("publicationId" in view
          ? { publicationId: view.publicationId }
          : { revisionId: view.revisionId }),
        partsView: view.partsView,
        parts: expectedParts,
      },
    ]),
  );
});

test("the page publishes its view; a revision's parts are always live", () => {
  assert.deepEqual(exportViewOf({ revisionId: REVISION }, "approved"), {
    revisionId: REVISION,
    partsView: "live",
  });
  assert.deepEqual(exportViewOf({ publicationId: PUBLICATION }, "approved"), {
    publicationId: PUBLICATION,
    partsView: "approved",
  });
  assert.equal(exportViewOf(undefined, "live"), null);

  const first = {
    path: "managed/a",
    view: revisionView,
    references: null,
    text: "",
  };
  const second = { ...first, path: "managed/b" };
  const withdrawFirst = publishExportView(first);
  const withdrawSecond = publishExportView(second);
  // The first page withdrawing late leaves the second one's view.
  withdrawFirst();
  assert.equal(exportViewStore.get().shown, second);
  withdrawSecond();
  assert.equal(exportViewStore.get().shown, null);
});

test("the warning answers once; a second ask cancels the first", async () => {
  const first = askRestrictedExport("managed/a");
  // It opens one task later, once the menu that asked has closed.
  assert.equal(exportWarningStore.get().open, false);
  await nextTask();
  assert.deepEqual(exportWarningStore.get(), { open: true, path: "managed/a" });
  const second = askRestrictedExport("managed/b");
  assert.equal(await first, false);
  await nextTask();
  assert.deepEqual(exportWarningStore.get(), { open: true, path: "managed/b" });
  answerRestrictedExport(true);
  assert.equal(await second, true);
  assert.equal(exportWarningStore.get().open, false);
  // A late dismissal after the answer changes nothing.
  answerRestrictedExport(false);
  assert.equal(exportWarningStore.get().open, false);
});

test("leaving the page cancels its warning, and only its own", async () => {
  // Cancelled before it opened: it never opens.
  const early = askRestrictedExport("managed/a");
  cancelRestrictedExport("managed/a");
  assert.equal(await early, false);
  await nextTask();
  assert.equal(exportWarningStore.get().open, false);

  const ask = askRestrictedExport("managed/a");
  await nextTask();
  // Another page closing leaves it open.
  cancelRestrictedExport("managed/b");
  assert.deepEqual(exportWarningStore.get(), { open: true, path: "managed/a" });
  cancelRestrictedExport("managed/a");
  assert.equal(await ask, false);
  assert.deepEqual(exportWarningStore.get(), { open: false, path: null });
});

test("an Export confirmed after the page changed hands nothing over and writes no record", async () => {
  for (const format of ["markdown", "pdf"]) {
    const stale = fakeDeps({ shown: false });
    const outcome = await runDocumentExport(
      format,
      source({ references: referencesOf(readable(1), restricted(2)) }),
      stale.deps,
    );
    assert.deepEqual(outcome, { kind: "cancelled" }, format);
    assert.deepEqual(stale.log, ["warning"], format);
    assert.deepEqual(stale.sent, [], format);
  }

  // The live run asks the page store: only the page it started on lets it go ahead.
  const deps = liveExportDeps({
    client: {},
    saveBlob() {},
    catalogEntries: () => [],
    confirmRestricted: async () => true,
    path: "managed/a",
    documentId: DOC,
    name: "Design",
    view: revisionView,
  });
  const page = {
    path: "managed/a",
    view: revisionView,
    references: null,
    text: "",
  };
  assert.equal(deps.stillShown(), false);
  const withdrawA = publishExportView(page);
  assert.equal(deps.stillShown(), true);
  const withdrawB = publishExportView({ ...page, path: "managed/b" });
  assert.equal(deps.stillShown(), false);
  withdrawB();
  withdrawA();
  assert.equal(deps.stillShown(), false);
});

// ── A research bundle (DG-141 step 10) ──────────────────────────────────────────────────────

const { exportPartSet } =
  await import("../../server/managed/export-record-parts.mjs");
const { documentBodyStart, parseDocumentBody } =
  await import("../../server/managed/document-references.mjs");

/** A bundle whose text order differs from its reading order, with one internal-only part. */
const BUNDLE_TEXT = (audience) => `---
kind: research
type: Research Topic
title: Payments study
audience: ${audience}
---
# Topic

Topic intro.

::diagram{ref="ws/${id(41)}"}

::part{path="notes/market/eu"}
---
title: EU market
---
EU text.

::diagram{ref="ws/${id(42)}"}

::part{path="notes/secret"}
---
title: QUOKKA plans
---
:::internal
QUOKKA text.

::diagram{ref="ws/${id(43)}"}
:::

::part{path="notes/market"}
---
title: Market
---
Market text.

::diagram{ref="ws/${id(44)}"}
`;

/** The resolver's answer for `text`: one published entry per embed, in document order. */
function bundleReferences(text) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const embeds = [];
  parsed.directives.forEach((d, directive) => {
    if (d.name !== "diagram") return;
    const documentId = d.attributes.ref.slice(3);
    embeds.push({
      directive,
      name: "diagram",
      reference: d.attributes.ref,
      status: "published",
      target: {
        documentId,
        kind: "diagram",
        title: `Figure ${documentId.slice(-2)}`,
        revisionId: id(Number(documentId.slice(-2)) + 100),
        publicationId: id(Number(documentId.slice(-2)) + 200),
      },
    });
  });
  return { embeds, changedSinceApproval: 0 };
}

for (const format of ["markdown", "pdf"])
  for (const audience of ["customer", "internal"])
    test(`a research bundle's ${format} ${audience} export is built in reading order, recorded in document order`, async () => {
      const text = BUNDLE_TEXT(audience);
      const references = bundleReferences(text);
      const built = [];
      const capture = async (input) => {
        built.push(input);
        return { blob: new Blob(["zip"]), fileName: "payments.zip" };
      };
      const { deps, sent } = fakeDeps({
        buildMarkdown: capture,
        print: async (input, { beforePrint }) => {
          built.push(input);
          await beforePrint();
        },
      });
      const outcome = await runDocumentExport(
        format,
        source({ text, references }),
        deps,
      );
      assert.equal(
        outcome.kind,
        format === "markdown" ? "saved" : "printed",
        JSON.stringify(outcome),
      );
      // The record names the parts as the server resolves them: document order, all four.
      assert.equal(sent.length, 1);
      assert.deepEqual(
        sent[0].input.parts,
        exportPartSet(references, { audience }),
      );
      assert.deepEqual(
        sent[0].input.parts.map((part) => part.documentId),
        [id(41), id(42), id(43), id(44)],
      );
      // The file is built from the bundle in reading order: Market before its EU part.
      assert.equal(built.length, 1);
      const { text: out, references: outReferences } = built[0];
      assert.ok(!out.includes("::part"), out);
      assert.ok(out.indexOf("Market text.") < out.indexOf("EU text."), out);
      if (audience === "customer") {
        // The internal-only part is left out, title and figure too.
        assert.ok(!out.includes("QUOKKA"), out);
        assert.deepEqual(
          outReferences.embeds.map((embed) => embed.target.documentId),
          [id(41), id(44), id(42)],
        );
      } else {
        assert.ok(out.includes("QUOKKA plans"), out);
        assert.equal(outReferences.embeds.length, 4);
      }
    });

test("a research bundle that cannot be built is refused before any warning or record", async () => {
  const front = `---
kind: research
type: Research Topic
title: Payments study
audience: customer
---
`;
  const partOf = (path, n) =>
    `::part{path="${path}"}\n---\ntitle: ${path}\n---\n::diagram{ref="ws/${id(n)}"}\n`;
  for (const [label, text, message] of [
    [
      // Past the parser's 2000 directives no pairing can be exact (BundleExportError).
      "pairing",
      front +
        "::note\n".repeat(1995) +
        "\n" +
        partOf("notes/a", 51) +
        partOf("notes/b", 52) +
        partOf("notes/c", 53),
      null,
    ],
  ]) {
    const references = bundleReferences(text);
    // A restricted part too: the refusal comes before the warning.
    references.embeds.push(restricted(references.embeds.length + 3000));
    const { deps, log, sent } = fakeDeps();
    const outcome = await runDocumentExport(
      "markdown",
      source({ text, references }),
      deps,
    );
    assert.equal(
      outcome.kind,
      "refused",
      `${label}: ${JSON.stringify(outcome)}`,
    );
    assert.ok(outcome.message, label);
    if (message) assert.equal(outcome.message, message, label);
    assert.equal(sent.length, 0, label);
    assert.deepEqual(log, [], label);
  }
});

// ── DG-145: `ws/` Image asset parts ──────────────────────────────────────────────────────────

const { parseExportRecord } = await load("src/managed/guards.ts");

/** A resolved `ws/` image (`ResolvedImage`) of Image asset `id(10 + n)`. */
const imageOf = (status, n) =>
  status === "restricted" || status === "over-budget"
    ? { reference: `ws/${id(10 + n)}`, status }
    : {
        reference: `ws/${id(10 + n)}`,
        status,
        target: {
          documentId: id(10 + n),
          kind: "image",
          title: "Picture",
          revisionId: id(20 + n),
          publicationId: status === "draft" ? null : id(30 + n),
        },
        image: { assetId: id(40 + n), contentType: "image/png", alt: "A" },
      };
const partOf = (depth, name, status, n) =>
  n === null
    ? {
        depth,
        name,
        status,
        documentId: null,
        revisionId: null,
        publicationId: null,
      }
    : {
        depth,
        name,
        status,
        documentId: id(10 + n),
        revisionId: id(20 + n),
        publicationId: status === "draft" ? null : id(30 + n),
      };

test("DG-145: the record lists each text's `ws/` images after its embeds", async () => {
  const references = {
    embeds: [
      readable(1),
      {
        ...restricted(2),
        status: "published",
        target: { ...readable(2).target },
        embeds: [readable(3)],
        images: [imageOf("draft", 4)],
      },
    ],
    images: [imageOf("published", 5)],
    changedSinceApproval: 0,
  };
  for (const format of ["markdown", "pdf"]) {
    const { deps, log, sent } = fakeDeps();
    await runDocumentExport(format, source({ references }), deps);
    // Every image readable: no warning.
    assert.ok(!log.includes("warning"), format);
    assert.deepEqual(
      sent[0].input.parts,
      [
        partOf(0, "diagram", "published", 1),
        partOf(0, "include", "published", 2),
        partOf(1, "diagram", "published", 3),
        partOf(1, "image", "draft", 4),
        partOf(0, "image", "published", 5),
      ],
      format,
    );
  }
});

test("DG-145: an image the person cannot read asks first and is recorded without ids", async () => {
  for (const status of ["restricted", "over-budget"])
    for (const format of ["markdown", "pdf"]) {
      const references = {
        embeds: [readable(1)],
        images: [imageOf("published", 5), imageOf(status, 6)],
        changedSinceApproval: 0,
      };
      const { deps, log, sent } = fakeDeps();
      await runDocumentExport(format, source({ references }), deps);
      assert.equal(log[0], "warning", `${status} ${format}`);
      assert.deepEqual(sent[0].input.parts.slice(1), [
        partOf(0, "image", "published", 5),
        partOf(0, "image", status, null),
      ]);
      assert.ok(!JSON.stringify(sent[0].input).includes(id(16)));
      // Cancel exports nothing.
      const cancel = fakeDeps({ confirm: false });
      assert.deepEqual(
        await runDocumentExport(format, source({ references }), cancel.deps),
        { kind: "cancelled" },
      );
      assert.deepEqual(cancel.log, ["warning"]);
    }
});

test("DG-145: the client reads a record's image parts, never as a cycle or too deep", () => {
  const record = (parts) => ({
    id: id(99),
    documentId: DOC,
    format: "pdf",
    audience: "internal",
    view: "revision",
    partsView: "live",
    revisionId: REVISION,
    publicationId: null,
    customer: null,
    createdAt: "2026-10-17T10:00:00.000Z",
    parts,
  });
  const parts = [
    partOf(0, "image", "published", 5),
    partOf(1, "image", "draft", 4),
    partOf(0, "image", "withdrawn", 7),
    partOf(0, "image", "restricted", null),
    partOf(0, "image", "over-budget", null),
  ];
  assert.deepEqual(parseExportRecord(record(parts)).parts, parts);
  for (const bad of [
    partOf(0, "image", "cycle", null),
    partOf(0, "image", "too-deep", null),
    {
      ...partOf(0, "image", "restricted", null),
      documentId: id(16),
      revisionId: id(26),
    },
    { ...partOf(1, "image", "draft", 4), publicationId: id(34) },
    partOf(0, "picture", "published", 5),
  ])
    assert.throws(() => parseExportRecord(record([bad])), JSON.stringify(bad));
  // An include part may still be a cycle.
  assert.equal(
    parseExportRecord(record([partOf(0, "include", "cycle", null)])).parts[0]
      .status,
    "cycle",
  );
});

test("DG-261: the client reads a record's project parts", () => {
  const parts = [
    partOf(0, "project", "published", 5),
    partOf(1, "project", "draft", 4),
    partOf(0, "project", "restricted", null),
  ];
  const record = {
    id: id(99),
    documentId: DOC,
    format: "markdown",
    audience: "internal",
    view: "revision",
    partsView: "live",
    revisionId: REVISION,
    publicationId: null,
    customer: null,
    createdAt: "2026-10-26T10:00:00.000Z",
    parts,
  };
  assert.deepEqual(parseExportRecord(record).parts, parts);
  assert.throws(() =>
    parseExportRecord({
      ...record,
      parts: [partOf(0, "projects", "published", 5)],
    }),
  );
});

test("DG-261: a project's logo is read as the person reads the Image asset: publication first, else head", async () => {
  const LOGO = id(60);
  const ASSET = "aaaaaaaa-0000-4000-8000-000000000060";
  const calls = [];
  const clientWith = (document, assets = [{ id: ASSET }]) => ({
    getDocument: async (documentId) => {
      calls.push(["getDocument", documentId]);
      return { value: { id: documentId, ...document } };
    },
    publicationImages: async (publicationId) => {
      calls.push(["publicationImages", publicationId]);
      return assets;
    },
    revisionImages: async (documentId, revisionId) => {
      calls.push(["revisionImages", documentId, revisionId]);
      return assets;
    },
  });
  const read = (client) => actions.imageAssetReader(client)(LOGO);
  assert.deepEqual(
    await read(
      clientWith({
        kind: "image",
        headRevisionId: REVISION,
        publicationId: PUBLICATION,
      }),
    ),
    {
      assetId: ASSET,
      source: { kind: "publication", publicationId: PUBLICATION },
    },
  );
  const image = {
    kind: "image",
    headRevisionId: REVISION,
    publicationId: null,
  };
  assert.deepEqual(await read(clientWith(image)), {
    assetId: ASSET,
    source: { kind: "document", revisionId: REVISION },
  });
  assert.deepEqual(calls, [
    ["getDocument", LOGO],
    ["publicationImages", PUBLICATION],
    ["getDocument", LOGO],
    ["revisionImages", LOGO, REVISION],
  ]);
  // Not an Image asset, no single linked image, or unreadable: no logo.
  assert.equal(await read(clientWith({ ...image, kind: "diagram" })), null);
  assert.equal(await read(clientWith(image, [])), null);
  assert.equal(
    await read(clientWith(image, [{ id: ASSET }, { id: id(61) }])),
    null,
  );
  assert.equal(
    await read({
      getDocument: async () => {
        throw new ManagedApiError(404, "not-found", "Gone.");
      },
    }),
    null,
  );
  // An abort is passed on, never read as "no logo".
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    actions.imageAssetReader({
      getDocument: async () => {
        throw new DOMException("The export was cancelled.", "AbortError");
      },
    })(LOGO, controller.signal),
    { name: "AbortError" },
  );
});

test("DG-155: an Image asset's picture comes from the references' entry, the version the page draws", async () => {
  const W = (n) => id(70 + n);
  const ASSET = (n) => `aaaaaaaa-0000-4000-8000-0000000000${70 + n}`;
  const entry = (n, status, publicationId = id(80 + n)) => ({
    reference: `ws/${W(n)}`,
    status,
    target: {
      documentId: W(n),
      kind: "image",
      title: `Image ${n}`,
      revisionId: id(90 + n),
      publicationId,
    },
    image: { assetId: ASSET(n), contentType: "image/png" },
  });
  const fallbacks = [];
  const fallback = async (documentId) => {
    fallbacks.push(documentId);
    return { assetId: "fallback", source: { kind: "document" } };
  };
  const references = {
    images: [
      entry(1, "published"),
      entry(2, "draft", null),
      { reference: `ws/${W(3)}`, status: "restricted" },
      entry(4, "withdrawn"),
      { reference: `ws/${W(5)}`, status: "over-budget" },
      entry(7, "published", null),
    ],
    embeds: [
      {
        directive: 0,
        name: "include",
        reference: `ws/${id(99)}`,
        status: "published",
        embeds: [],
        // An include's own images count; the root's entry wins for one both name.
        images: [entry(6, "published"), entry(1, "draft", null)],
      },
    ],
  };
  const read = actions.referencedImageReader(references, fallback);
  assert.deepEqual(await read(W(1)), {
    assetId: ASSET(1),
    source: { kind: "publication", publicationId: id(81) },
  });
  assert.deepEqual(await read(W(2)), {
    assetId: ASSET(2),
    source: { kind: "document", revisionId: id(92) },
  });
  assert.deepEqual(await read(W(6)), {
    assetId: ASSET(6),
    source: { kind: "publication", publicationId: id(86) },
  });
  // Restricted, withdrawn, over budget, or published with no publication: no picture, no fallback.
  for (const n of [3, 4, 5, 7]) assert.equal(await read(W(n)), null, String(n));
  assert.deepEqual(fallbacks, []);
  // A document the references do not name (a project's logo) is read by the fallback.
  assert.deepEqual(await read(W(8)), {
    assetId: "fallback",
    source: { kind: "document" },
  });
  assert.deepEqual(fallbacks, [W(8)]);
  // No references: every document is read by the fallback.
  await actions.referencedImageReader(null, fallback)(W(1));
  assert.deepEqual(fallbacks, [W(8), W(1)]);
});
