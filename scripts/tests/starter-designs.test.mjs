/**
 * DG-323 A2: the shipped designs as release content. The managed build stages the corporate
 * theme and the document designs from their data files (src/themes/corporate/) with the names
 * the seed makes the tenant's first defaults; the server's reader returns them in seed order
 * (the theme first) without importing the data files; a root without designs seeds none; a
 * save reads the tenant's published names for a text that may name a design, its key bare or
 * quoted (the check itself: document-design-names.test.mjs).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stageStarterContent } from "../build-managed.mjs";
import {
  finishStarterRun,
  readStarterDesigns,
  resumableDesignDraft,
  starterDesignsWaiting,
} from "../../server/managed/starter-seed.mjs";
import {
  createStarterContentServices,
  deliveryChecks,
} from "../../server/managed/starter-content-services.mjs";
import {
  designNameOf,
  mayNameDocumentDesign,
  publishedDesignNames,
} from "../../server/managed/design-names.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

async function staged(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-designs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot, outDir: out });
  return out;
}

test("DG-323: a release root without designs seeds none, and the delivery check then reads nothing", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-no-designs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const designs = await readStarterDesigns(dir);
  assert.deepEqual(designs, { files: [], defaults: {} });
  let reads = 0;
  const tx = {
    designRecords: {
      async defaultKinds() {
        reads++;
        return new Set();
      },
    },
  };
  assert.equal(
    await starterDesignsWaiting(tx, { tenantId: "t", designs }),
    false,
  );
  assert.equal(reads, 0);
});

test("DG-323: the delivery waits for the designs while any default kind has no row", async (t) => {
  const out = await staged(t);
  const designs = await readStarterDesigns(out);
  const asked = [];
  const tx = (kinds, folded = true, layoutsPending = false) => ({
    designRecords: { defaultKinds: async () => new Set(kinds) },
    designChanges: {
      fold: async () => (folded ? { themeDocumentId: "d" } : null),
      layoutFoldPending: async (input) => {
        asked.push(input);
        return layoutsPending;
      },
    },
  });
  assert.equal(
    await starterDesignsWaiting(tx([]), { tenantId: "t", designs }),
    true,
  );
  assert.equal(
    await starterDesignsWaiting(tx(["theme", "document-design"]), {
      tenantId: "t",
      designs,
    }),
    true,
  );
  assert.equal(
    await starterDesignsWaiting(
      tx(["theme", "document-design", "story-template"]),
      { tenantId: "t", designs },
    ),
    false,
  );
  // DG-323 deliverable B: every default there, but the DG-178 changes not folded yet.
  assert.equal(
    await starterDesignsWaiting(
      tx(["theme", "document-design", "story-template"], false),
      { tenantId: "t", designs },
    ),
    true,
  );
  // DG-328 F: folded, but a document design's frozen page layout not folded yet.
  asked.length = 0;
  assert.equal(
    await starterDesignsWaiting(
      tx(["theme", "document-design", "story-template"], true, true),
      { tenantId: "t", designs },
    ),
    true,
  );
  assert.deepEqual(asked, [
    { tenantId: "t", designIds: ["plain", "whitepaper"] },
  ]);
});

test("DG-323: design names are read from each kind's own key; the published list is null when none names a design", () => {
  assert.equal(
    designNameOf("theme", "theme: corporate\nversion: 1.0.0\n"),
    "corporate",
  );
  assert.equal(
    designNameOf("document-design", "design: whitepaper\n"),
    "whitepaper",
  );
  assert.equal(
    designNameOf("story-template", "template: corporate\n"),
    "corporate",
  );
  assert.equal(designNameOf("theme", "design: corporate\n"), null);
  assert.equal(designNameOf("document-design", "design: Not A Name\n"), null);
  assert.equal(designNameOf("document-design", "design: [\n"), null);
  assert.equal(designNameOf("diagram", "design: plain\n"), null);
  assert.deepEqual(
    publishedDesignNames([
      "design: whitepaper\n",
      "design: plain\n",
      "design: plain\n",
      "nope: 1\n",
    ]),
    ["plain", "whitepaper"],
  );
  assert.equal(publishedDesignNames([]), null);
  assert.equal(publishedDesignNames(["theme: corporate\n"]), null);
});

test("DG-323: a save reads the published design names for a text whose front matter may name one, bare or quoted", () => {
  const rows = [
    ["---\ndesign: brochure\n---\n", true],
    ['---\n"design": brochure\n---\n', true],
    ["---\n'design': brochure\n---\n", true],
    ["---\ndesign : brochure\n---\n", true],
    ['---\n"design" : brochure\n---\n', true],
    ["---\n{title: Notes, design: brochure}\n---\n", true],
    ['---\n{"design": brochure}\n---\n', true],
    ["---\ntitle: Notes\n---\n\n# Notes\n", false],
    ["---\ndesigns: brochure\n---\n", false],
    ["---\ntitle: A design story\n---\n", false],
    ['---\n"designer": Erin\n---\n', false],
  ];
  for (const [text, expected] of rows)
    assert.equal(mayNameDocumentDesign(text), expected, JSON.stringify(text));
  assert.equal(mayNameDocumentDesign(null), false);
});

test("DG-323: an interrupted seed's draft is published only while its text is exactly the shipped file's", () => {
  const file = {
    kind: "theme",
    name: "corporate",
    yaml: "theme: corporate\nversion: 1.0.0\n",
  };
  const exact = { documentId: "a", headRevisionId: "ra", text: file.yaml };
  const edited = {
    documentId: "b",
    headRevisionId: "rb",
    text: "theme: corporate\nversion: 1.0.0\n# Our colours.\n",
  };
  const other = {
    documentId: "c",
    headRevisionId: "rc",
    text: "theme: brochure\nversion: 1.0.0\n",
  };
  // No draft carries the name: the seed creates the design.
  assert.deepEqual(resumableDesignDraft([], file), {});
  assert.deepEqual(resumableDesignDraft([other], file), {});
  // The exact shipped text is resumed, also behind an edited one.
  assert.deepEqual(resumableDesignDraft([exact], file), { draft: exact });
  assert.deepEqual(resumableDesignDraft([edited, exact], file), {
    draft: exact,
  });
  // Only an edited draft carries the name: never published for its editor.
  assert.deepEqual(resumableDesignDraft([edited], file), { edited: true });
  assert.deepEqual(resumableDesignDraft([other, edited], file), {
    edited: true,
  });
});

// DG-323 carry-over 1: while a shipped theme has no live publication, a later release's
// delivery leaves out a story design that names it (a publication's theme record is sealed at
// its approval): it is not claimed, so it stays pending for a start after the theme is published.
// DG-323 carry-over 2: a template republish still to run needs the design seed's answer
// (whether every shipped theme has a live publication), so the design check is never marked
// done before the template check, even when no design default or fold is waiting.
test("DG-323: the delivery's design check waits for the template check", () => {
  const due = {
    pending: false,
    waiting: true,
    designsWaiting: false,
    templatesChecked: false,
    designsChecked: false,
  };
  assert.deepEqual(deliveryChecks(due), {
    templatesChecked: false,
    designsChecked: false,
    done: false,
  });
  // Nothing pending and no republish due: both checks end, and the process is done.
  assert.deepEqual(deliveryChecks({ ...due, waiting: false }), {
    templatesChecked: true,
    designsChecked: true,
    done: true,
  });
  // A design still waiting keeps the seed due, whatever the templates say.
  assert.deepEqual(
    deliveryChecks({ ...due, waiting: false, designsWaiting: true }),
    { templatesChecked: true, designsChecked: false, done: false },
  );
  // A starter still pending keeps both open.
  assert.deepEqual(deliveryChecks({ ...due, pending: true, waiting: false }), {
    templatesChecked: false,
    designsChecked: false,
    done: false,
  });
  // Checks once made stay made.
  assert.deepEqual(
    deliveryChecks({
      ...due,
      pending: true,
      templatesChecked: true,
      designsChecked: true,
    }),
    { templatesChecked: true, designsChecked: true, done: false },
  );
});

test("DG-323: a starter run records its first design defaults only once it is complete, and their failure leaves it complete", async () => {
  const designs = { files: [{ path: "designs/themes/corporate.yaml" }] };
  const clean = { items: [{ path: "examples/a.yaml", result: "published" }] };
  const finish = async ({
    summary = clean,
    answer,
    completion = true,
    release = designs,
    defaults = async () => {},
  }) => {
    const steps = [];
    const logs = [];
    await finishStarterRun({
      completion: completion
        ? {
            record: async () => {
              steps.push("record");
              return answer;
            },
          }
        : null,
      summary,
      designs: release,
      logger: (entry) => logs.push(entry),
      seedDefaults: async () => {
        steps.push("defaults");
        await defaults();
      },
    });
    return { steps, logs };
  };
  // Complete (the first run answers true, a run over a complete marker nothing): defaults after.
  for (const answer of [true, undefined])
    assert.deepEqual((await finish({ answer })).steps, ["record", "defaults"]);
  // Not complete: the run lost its lease, or left an item waiting on a dependency, or has no marker.
  assert.deepEqual((await finish({ answer: false })).steps, ["record"]);
  assert.deepEqual(
    (
      await finish({
        summary: {
          items: [{ path: "examples/a.yaml", result: "skipped-dependency" }],
        },
      })
    ).steps,
    [],
  );
  assert.deepEqual((await finish({ completion: false })).steps, []);
  // A release without designs has no default to record.
  assert.deepEqual(
    (await finish({ release: { files: [], defaults: {} } })).steps,
    ["record"],
  );
  // A failure is logged, under the delivery's event, and rejects nothing.
  const coded = await finish({
    defaults: async () => {
      throw Object.assign(new Error("store"), { code: "unavailable" });
    },
  });
  assert.deepEqual(coded.steps, ["record", "defaults"]);
  assert.deepEqual(coded.logs, [
    { event: "starter-designs-failed", code: "unavailable" },
  ]);
  const uncoded = await finish({
    defaults: async () => {
      throw new Error("no code");
    },
  });
  assert.deepEqual(uncoded.logs, [
    { event: "starter-designs-failed", code: "internal" },
  ]);
});

// DG-682: the seed skips a kind that has a row, so the delivery's first read is what says that none
// of its rows counts: one entry per kind, once per process, and nothing while every kind is fine.
test("DG-682: a start logs once each kind whose recorded defaults all lie where none counts", async (t) => {
  const root = await staged(t);
  const first = async (kinds) => {
    const logs = [];
    let asked = 0;
    const services = createStarterContentServices({
      store: {
        read: async () => assert.fail("the page's own read is used"),
        transaction: async () => assert.fail("nothing is written"),
      },
      tenantId: randomUUID(),
      root,
      logger: (entry) => logs.push(entry),
    });
    const tx = {
      starterContent: { get: async () => ({ state: "complete" }) },
      starterDeliveries: { delivered: async () => [] },
      designRecords: {
        // A kind is missing its first default: the read then asks nothing further.
        defaultKinds: async () => new Set(["story-template"]),
        defaultKindsWithoutEffect: async () => {
          asked++;
          return kinds;
        },
      },
    };
    for (let read = 0; read < 2; read++)
      await (await services.deliveryCheck()).read(tx);
    assert.equal(asked, 1);
    return logs;
  };
  assert.deepEqual(await first(["story-template"]), [
    {
      event: "design-default-without-effect",
      kind: "story-template",
      result: "no-default-applies",
    },
  ]);
  assert.deepEqual(await first([]), []);
});
