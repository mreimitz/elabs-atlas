/**
 * DG-227 criterion 3: story verb render, the measured stage (L-201..L-203) of a saved story through
 * the DG-226 render path. The tool runs story verb read's own read first (same refusal for the same
 * person), then `stories.measure`, which is story-exports.mjs `measure` over the requester's
 * manifest (view `revision-live`, the print page's `&draft`) and one services/render `measure`
 * job under a one-job grant. Fake manifest service, grants and render service; the real tool,
 * export service and diagnostics check. The policy-checked manifest service itself is covered by
 * the DB suites of DG-288 (story manifest) and DG-226 (managed-render-grant).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  RenderJobError,
  renderSetupError,
} from "../../server/managed/render-jobs.mjs";
import {
  createStoryExports,
  storyPrintPageUrl,
} from "../../server/managed/story-exports.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { toolError, toolFailure } from "../../server/managed/mcp/errors.mjs";
import { RENDER_UNAVAILABLE_REASONS } from "../../server/managed/render-reasons.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import {
  MCP_CALL_BUDGET_MS,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import {
  MEASURED_MEANINGS,
  RENDER_REASON_HINTS,
  STORY_RENDERS_MAX,
  renderAnswer,
} from "../../server/managed/mcp/story-tools.mjs";

const fixture = JSON.parse(
  await readFile(
    new URL(
      "../../tests/fixtures/story-player/print-plan-parity.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const STORY = fixture.manifest.story;
const OTHER = "00000000-0000-4000-8000-000000000077";
const HEAD = "00000000-0000-4000-8000-000000000020";
const ETAG = `"${"a".repeat(43)}"`;
const ORIGIN = "https://atlas.example.test";
const now = Date.now();
/** An MCP caller: a personal API key's person. */
const keyPerson = () => ({
  id: randomUUID(),
  tenantId: "11111111-1111-4111-8111-111111111111",
  objectId: randomUUID(),
  sessionId: randomUUID(),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
  credential: "api-key",
});
/** The default route's slide pages of the fixture, in route order. */
const SLIDES = ["s-open", "lib/s-a", "s-end"];

const overflow = {
  code: "L-201",
  severity: "error",
  stage: "measured",
  slide: "s-open",
  region: "main",
  element: null,
  range: null,
  message: "Content overflows the region by 11 px",
};
const overlap = {
  code: "L-203",
  severity: "warn",
  stage: "measured",
  slide: "s-a",
  region: "right",
  element: "b-1",
  range: null,
  message: "Two boxes overlap and neither sets z",
};

function setup({
  readable = () => true,
  manifest = fixture.manifest,
  diagnostics = [overflow, overlap],
} = {}) {
  const manifestReads = [];
  const minted = [];
  const ended = [];
  const jobs = [];
  const logs = [];
  let clock = 1_000_000;
  const exports = createStoryExports({
    manifests: {
      manifest: async ({ actor, documentId, view }) => {
        manifestReads.push({ actor: actor.id, documentId, view });
        if (documentId !== STORY || !readable(actor))
          throw new StoreError("not-found");
        return structuredClone(manifest);
      },
    },
    renderGrants: {
      origin: ORIGIN,
      mint: ({ jobId, actor, manifest: m, deadlineMs }) => {
        minted.push({ jobId, actor: actor.id, story: m.story, deadlineMs });
        return { grant: `grant-${jobId}`, expiresAt: clock + 90_000 };
      },
      end: (jobId) => ended.push(jobId),
    },
    renderService: {
      run: async (job) => {
        jobs.push(job);
        return { diagnostics: structuredClone(diagnostics) };
      },
    },
    logger: (entry) => logs.push(entry),
    clock: () => clock,
  });
  return {
    exports,
    manifestReads,
    minted,
    ended,
    jobs,
    logs,
    advance: (ms) => {
      clock += ms;
    },
  };
}

/** The story tools over fake route adapters and `measure` (default: the real export service's). */
function toolWorld({ measure, renderImages, readable = () => true } = {}) {
  const calls = [];
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      calls.push(["getDocument", documentId]);
      if (documentId !== STORY || !readable(actor))
        throw new StoreError("not-found");
      return {
        value: {
          id: STORY,
          folderId: OTHER,
          title: "Pitch",
          kind: "story",
          visibility: "shared",
          headRevisionId: HEAD,
          publicationId: null,
          deletedAt: null,
        },
        etag: ETAG,
      };
    },
    getRevision: async ({ revisionId }) => {
      calls.push(["getRevision", revisionId]);
      return { id: revisionId, yaml: "---\nkind: story\n---\n\n# Hi\n" };
    },
  };
  const stories = {
    contract: async () => {
      throw new StoreError("not-found");
    },
    manifest: async () => ({ scenes: [], sections: [] }),
    createStory: async () => ({}),
    ...(measure ? { measure } : {}),
    ...(renderImages ? { renderImages } : {}),
  };
  const tools = new Map(
    createManagedTools({ reads, writes: {}, stories }).map((t) => [t.name, t]),
  );
  return { calls, tools };
}

const run = (tools, name, actor, args) =>
  tools.get(name).run({ actor, args, requestId: randomUUID(), state: {} });

test("the story facade's verb render is a read of rate weight 6 with the contract's caps in its schema", () => {
  const { tools } = toolWorld({ measure: async () => ({}) });
  const story = tools.get("story");
  assert.ok(story, "the story facade is offered with the story adapter");
  assert.equal(story.facade.verbs.render.cost, 6);
  assert.equal(story.costFor({ verb: "render" }), 6);
  assert.equal(story.facade.verbs.render.hint, "read");
  assert.equal(story.writeFor({ verb: "render" }), false);
  // DG-465: verb render alone asks for the longer call budget.
  assert.equal(story.facade.verbs.render.longCall, true);
  assert.equal(story.longCallFor({ verb: "render" }), true);
  for (const verb of Object.keys(story.facade.verbs).filter(
    (name) => name !== "render",
  ))
    assert.equal(story.longCallFor({ verb }), false, verb);
  assert.equal(story.longCallFor({}), false);
  const branch = story.inputSchema.allOf.find(
    (rule) => rule.if.properties.verb.const === "render",
  ).then;
  assert.deepEqual(branch.required, ["documentId"]);
  const { validate } = compileInput(story.inputSchema);
  assert.equal(validate({ verb: "render" }), false, "documentId is required");
  const ok = (args) => validate({ verb: "render", documentId: STORY, ...args });
  assert.equal(ok({}), true);
  assert.equal(ok({ width: 1920 }), true);
  assert.equal(ok({ width: 1921 }), false, "at most 1920 pixels wide");
  assert.equal(ok({ width: 319 }), false);
  assert.equal(ok({ step: "last" }), true);
  assert.equal(ok({ step: 2 }), true);
  assert.equal(ok({ step: "middle" }), false);
  const ids = (n) => Array.from({ length: n }, (_, i) => `s-${i}`);
  assert.equal(STORY_RENDERS_MAX, 30);
  assert.equal(ok({ slides: ids(30) }), true);
  assert.equal(ok({ slides: ids(31) }), false, "at most 30 renders per call");
  assert.equal(ok({ slides: ["S Bad"] }), false);
});

test("story verb render answers renders and the measured diagnostics of the head revision, as the person", async () => {
  const world = setup();
  const actor = keyPerson();
  const { calls, tools } = toolWorld({ measure: world.exports.measure });
  const answer = await run(tools, "story", actor, {
    verb: "render",
    documentId: STORY,
    revisionId: HEAD,
  });
  assert.deepEqual(answer, {
    verb: "render",
    revisionId: HEAD,
    renders: SLIDES.map((slideId) => ({
      slideId,
      step: "last",
      imageUrl: null,
    })),
    valid: false,
    diagnosticCount: 2,
    diagnostics: [overflow, overlap],
    meanings: {
      "L-201": MEASURED_MEANINGS["L-201"],
      "L-203": MEASURED_MEANINGS["L-203"],
    },
  });
  // story verb read's read first, then the manifest as this person at the head (revision-live).
  assert.deepEqual(calls, [
    ["getDocument", STORY],
    ["getRevision", HEAD],
  ]);
  assert.deepEqual(world.manifestReads, [
    { actor: actor.id, documentId: STORY, view: "revision-live" },
  ]);
  // One measure job on the print page's draft view, under its own grant, ended after.
  assert.equal(world.jobs.length, 1);
  assert.equal(world.jobs[0].kind, "measure");
  assert.equal(world.jobs[0].width, 960);
  assert.equal(
    world.jobs[0].pageUrl,
    storyPrintPageUrl(STORY, { draft: true }),
  );
  assert.equal(
    world.jobs[0].pageUrl,
    `/#story/${STORY}&print-pdf&render&draft`,
  );
  assert.equal(world.jobs[0].grant, `grant-${world.minted[0].jobId}`);
  assert.deepEqual(world.ended, [world.minted[0].jobId]);
  assert.equal(world.minted[0].actor, actor.id);
});

test("story verb render narrows to the named slides and refuses one off the default route", async () => {
  const world = setup();
  const actor = keyPerson();
  const { tools } = toolWorld({ measure: world.exports.measure });
  const one = await run(tools, "story", actor, {
    verb: "render",
    documentId: STORY,
    slides: ["lib/s-a"],
    width: 1920,
  });
  assert.deepEqual(one.renders, [
    { slideId: "lib/s-a", step: "last", imageUrl: null },
  ]);
  // A shared section's slide is measured under its own id.
  assert.deepEqual(one.diagnostics, [overlap]);
  assert.equal(one.valid, true);
  assert.deepEqual(Object.keys(one.meanings), ["L-203"]);
  assert.equal(world.jobs.at(-1).width, 1920);
  await assert.rejects(
    run(tools, "story", actor, {
      verb: "render",
      documentId: STORY,
      slides: ["s-hidden"],
    }),
    (error) =>
      error.name === "ToolArgumentError" &&
      /s-hidden/.test(error.issues[0]) &&
      /s-open, lib\/s-a, s-end/.test(error.issues[0]),
  );
});

test("story verb render refuses more than 30 renders, an unsaved text, another revision and another step", async () => {
  const many = {
    plan: Array.from({ length: 31 }, (_, i) => ({
      key: `s-${i}`,
      page: "slide",
    })),
    diagnostics: [],
  };
  assert.throws(
    () => renderAnswer(many, { slides: undefined, step: "last" }),
    (error) =>
      error.name === "ToolArgumentError" && /At most 30/.test(error.issues[0]),
  );
  assert.equal(
    renderAnswer(many, {
      slides: many.plan.slice(0, 30).map((p) => p.key),
      step: "last",
    }).renders.length,
    30,
  );
  // The export service refuses a longer route before any job (the print page draws it all).
  const long = structuredClone(fixture.manifest);
  long.scenes = Array.from({ length: 31 }, (_, i) => ({
    id: `s-${i}`,
    type: "slide",
    status: "ok",
    capabilities: ["show"],
    documentId: STORY,
    revisionId: HEAD,
    beats: 1,
  }));
  long.sections = [];
  long.routes = [
    { id: "main", default: true, stops: long.scenes.map((s) => s.id) },
  ];
  const world = setup({ manifest: long });
  await assert.rejects(
    world.exports.measure({ actor: keyPerson(), storyId: STORY }),
    (error) =>
      error instanceof RenderJobError && error.code === "too-many-pages",
  );
  assert.equal(world.jobs.length, 0);

  const measures = [];
  const { calls, tools } = toolWorld({
    measure: async (args) => {
      measures.push(args);
      return { plan: [], diagnostics: [] };
    },
  });
  const actor = keyPerson();
  // An unsaved text is another verb's argument: the facade's input schema refuses it for render.
  const { validate } = compileInput(tools.get("story").inputSchema);
  assert.equal(validate({ verb: "render", documentId: STORY }), true);
  assert.equal(
    validate({
      verb: "render",
      documentId: STORY,
      text: "---\nkind: story\n---\n",
    }),
    false,
  );
  for (const args of [{ step: "first" }, { step: 1 }, { revisionId: OTHER }])
    await assert.rejects(
      run(tools, "story", actor, {
        verb: "render",
        documentId: STORY,
        ...args,
      }),
      (error) => error.name === "ToolArgumentError",
      JSON.stringify(args),
    );
  assert.equal(measures.length, 0, "nothing is drawn for a refused call");
  // Argument refusals (text, step) come before any read; only the revision check reads.
  assert.equal(calls.filter(([name]) => name === "getDocument").length, 1);
});

test("a person who may not read the story gets verb read's refusal from verb render, and nothing is drawn", async () => {
  const world = setup();
  const outsider = keyPerson();
  const { tools } = toolWorld({
    measure: world.exports.measure,
    readable: (actor) => actor.id !== outsider.id,
  });
  const failure = async (verb) => {
    const tool = tools.get("story");
    try {
      await run(tools, "story", outsider, { verb, documentId: STORY });
    } catch (error) {
      return toolFailure(error, tool.mapErrorFor({ verb }));
    }
    assert.fail(`${verb} answered`);
  };
  const read = await failure("read");
  const render = await failure("render");
  assert.deepEqual(render, read);
  assert.equal(render.code, "not-found");
  assert.equal(world.manifestReads.length, 0);
  assert.equal(world.jobs.length, 0);
  // The export service refuses an unreadable manifest the same way, before any job.
  const direct = setup({ readable: () => false });
  await assert.rejects(
    direct.exports.measure({
      actor: keyPerson(),
      storyId: STORY,
      view: "revision-live",
    }),
    (error) => error instanceof RenderJobError && error.code === "not-found",
  );
  assert.equal(direct.jobs.length, 0);
  assert.equal(direct.minted.length, 0);
});

test("a repeated measure is a cache hit for the same person, read again first; another person misses", async () => {
  const world = setup();
  const actor = keyPerson();
  const first = await world.exports.measure({
    actor,
    storyId: STORY,
    view: "revision-live",
  });
  const again = await world.exports.measure({
    actor,
    storyId: STORY,
    view: "revision-live",
  });
  assert.equal(first.cache, "miss");
  assert.equal(again.cache, "hit");
  assert.deepEqual(again.diagnostics, first.diagnostics);
  assert.equal(world.jobs.length, 1);
  assert.equal(
    world.manifestReads.length,
    2,
    "the manifest is read every call",
  );
  // The published view and another person are their own entries.
  await world.exports.measure({ actor, storyId: STORY });
  assert.equal(world.jobs.at(-1).pageUrl, storyPrintPageUrl(STORY));
  await world.exports.measure({
    actor: keyPerson(),
    storyId: STORY,
    view: "revision-live",
  });
  assert.equal(world.jobs.length, 3);
  // Concurrent misses share one job.
  const other = setup();
  const both = await Promise.all([
    other.exports.measure({ actor, storyId: STORY }),
    other.exports.measure({ actor, storyId: STORY }),
  ]);
  assert.equal(other.jobs.length, 1);
  assert.deepEqual(both[0].diagnostics, both[1].diagnostics);
  // A kept result ends with the cache lifetime.
  world.advance(5 * 60_000);
  await world.exports.measure({ actor, storyId: STORY, view: "revision-live" });
  assert.equal(world.jobs.length, 4);
  // The ops log names counts and the outcome, never the story or the person.
  const entry = world.logs.find((e) => e.event === "story-measure");
  assert.deepEqual(Object.keys(entry).sort(), [
    "cache",
    "cacheHits",
    "cacheMisses",
    "event",
    "ms",
    "outcome",
    "slides",
  ]);
});

test("the service's measured answer is checked: only L-201..L-203 of stage measured", async () => {
  for (const bad of [
    { ...overflow, code: "L-103" },
    { ...overflow, stage: "brand" },
    { ...overflow, severity: "info" },
    { ...overflow, message: 7 },
  ]) {
    const world = setup({ diagnostics: [bad] });
    await assert.rejects(
      world.exports.measure({ actor: keyPerson(), storyId: STORY }),
      (error) =>
        error instanceof RenderJobError && error.code === "render-failed",
      JSON.stringify(bad),
    );
    assert.equal(world.ended.length, 1, "the grant is ended after a failure");
  }
  const world = setup();
  for (const args of [{ view: "publication-approved" }, { width: 1921 }])
    await assert.rejects(
      world.exports.measure({ actor: keyPerson(), storyId: STORY, ...args }),
      (error) =>
        error instanceof RenderJobError && error.code === "invalid-request",
    );
  // A browser-only export still refuses an API key: only measure takes one.
  await assert.rejects(
    world.exports.thumbnail({
      actor: keyPerson(),
      storyId: STORY,
      scene: "s-open",
    }),
    (error) => error instanceof RenderJobError && error.code === "not-found",
  );
});

test("without a render service verb render answers 503 render-unavailable after the read", async () => {
  const unconfigured = createStoryExports({
    manifests: { manifest: async () => fixture.manifest },
  });
  const { calls, tools } = toolWorld({ measure: unconfigured.measure });
  const tool = tools.get("story");
  let failure;
  try {
    await run(tools, "story", keyPerson(), {
      verb: "render",
      documentId: STORY,
    });
  } catch (error) {
    failure = toolFailure(error, tool.mapErrorFor({ verb: "render" }));
  }
  // DG-382: a deployment without a render service says so.
  assert.deepEqual(failure, {
    status: 503,
    code: "render-unavailable",
    message: "This deployment has no render service",
  });
  assert.equal(calls.length, 2);
  // An adapter without measure (no render path composed) answers the same.
  const bare = toolWorld();
  try {
    await run(bare.tools, "story", keyPerson(), {
      verb: "render",
      documentId: STORY,
    });
    assert.fail("answered");
  } catch (error) {
    assert.equal(
      toolFailure(
        error,
        bare.tools.get("story").mapErrorFor({ verb: "render" }),
      ).code,
      "render-unavailable",
    );
  }
});

test("DG-419: a render-unavailable refusal names its reason and the advice for it", async () => {
  const refusal = async (tools, measureArgs = {}) => {
    const tool = tools.get("story");
    const state = {};
    try {
      await tool.run({
        actor: keyPerson(),
        args: { verb: "render", documentId: STORY, ...measureArgs },
        requestId: randomUUID(),
        state,
      });
    } catch (error) {
      return JSON.parse(
        toolError(error, {
          mapError: tool.mapErrorFor(state),
          requestId: "r-1",
          extra: tool.errorExtra(state),
        }).content[0].text,
      );
    }
    assert.fail("answered");
  };
  // No render path composed (the hosted deployment without ATLAS_RENDER_SERVICE_URL).
  // DG-382: not retryable, with the deployment's own message.
  assert.deepEqual(await refusal(toolWorld().tools), {
    error: "This deployment has no render service",
    code: "render-unavailable",
    requestId: "r-1",
    reason: "not-configured",
    hint: RENDER_REASON_HINTS["not-configured"],
    retryable: false,
  });
  // The export service without grants or a client answers the same reason.
  const unconfigured = createStoryExports({
    manifests: { manifest: async () => fixture.manifest },
  });
  assert.equal(
    (await refusal(toolWorld({ measure: unconfigured.measure }).tools)).reason,
    "not-configured",
  );
  // Each reason the service client or composition sets reaches the answer with its advice.
  for (const reason of RENDER_UNAVAILABLE_REASONS) {
    const code =
      reason === "cancelled" ? "render-cancelled" : "render-unavailable";
    const answer = await refusal(
      toolWorld({
        measure: async () => {
          throw new TypeError("wrapped", {
            cause: new RenderJobError(code, 503, { reason }),
          });
        },
      }).tools,
    ).catch(() => null);
    // A wrapped error is not a RenderJobError: no reason is claimed for it.
    assert.equal(answer?.reason, undefined, reason);
    const direct = await refusal(
      toolWorld({
        measure: async () => {
          throw new RenderJobError(code, 503, { reason, retryable: true });
        },
      }).tools,
    );
    assert.equal(direct.code, "render-unavailable", reason);
    assert.equal(direct.reason, reason);
    assert.equal(direct.hint, RENDER_REASON_HINTS[reason]);
    assert.ok(direct.hint.length > 20 && !/https?:/.test(direct.hint));
  }
  // Other failures carry no reason and keep the generic advice.
  const timeout = await refusal(
    toolWorld({
      measure: async () => {
        throw new RenderJobError("render-timeout", 503, { retryable: true });
      },
    }).tools,
  );
  assert.equal(timeout.code, "render-timeout");
  assert.equal(timeout.reason, undefined);
  // An argument refusal, before any render, carries none either.
  const argument = await refusal(toolWorld().tools, { step: "first" });
  assert.equal(argument.code, "invalid-request");
  assert.equal(argument.reason, undefined);
});

test("DG-382: a deployment without a render service is not retryable; a busy or unreachable one is", async () => {
  const refusal = async (measure) => {
    const tool = toolWorld(measure ? { measure } : {}).tools.get("story");
    const state = {};
    try {
      await tool.run({
        actor: keyPerson(),
        args: { verb: "render", documentId: STORY },
        requestId: randomUUID(),
        state,
      });
    } catch (error) {
      return JSON.parse(
        toolError(error, {
          mapError: tool.mapErrorFor(state),
          requestId: "r-1",
          extra: tool.errorExtra(state),
        }).content[0].text,
      );
    }
    assert.fail("answered");
  };
  // No render path composed, and the export service without grants or a client.
  const unconfigured = createStoryExports({
    manifests: { manifest: async () => fixture.manifest },
  });
  for (const measure of [undefined, unconfigured.measure]) {
    const answer = await refusal(measure);
    assert.equal(answer.code, "render-unavailable");
    assert.equal(answer.error, "This deployment has no render service");
    assert.equal(answer.reason, "not-configured");
    assert.equal(answer.retryable, false);
    assert.match(answer.hint, /Retrying does not help/);
    assert.match(answer.hint, /story \(verb validate\)/);
    assert.match(answer.hint, /L-004/);
    assert.match(answer.hint, /slides were not seen/);
  }
  // Settings that are not valid, or a service without its keys: also not retryable, with a
  // message that names no value of the deployment.
  for (const [reason, message] of [
    [
      "config-invalid",
      "This deployment's render service settings are not valid",
    ],
    [
      "keys-required",
      "This deployment's render service is missing the keys it needs",
    ],
  ]) {
    const answer = await refusal(async () => {
      throw renderSetupError(reason);
    });
    assert.equal(answer.code, "render-unavailable", reason);
    assert.equal(answer.error, message, reason);
    assert.equal(answer.reason, reason);
    assert.equal(answer.retryable, false, reason);
    assert.match(answer.hint, /slides were not seen/, reason);
    assert.doesNotMatch(answer.error, /https?:|ATLAS_/, reason);
  }
  // A setup reason is never retryable, whatever the error claims.
  const claimed = await refusal(async () => {
    throw new RenderJobError("render-unavailable", 503, {
      retryable: true,
      reason: "not-configured",
    });
  });
  assert.equal(claimed.retryable, false);
  // A busy or unreachable service stays retryable with the generic message.
  for (const reason of ["unreachable", "browser-unavailable"]) {
    const answer = await refusal(async () => {
      throw new RenderJobError("render-unavailable", 503, {
        retryable: true,
        reason,
      });
    });
    assert.equal(answer.code, "render-unavailable", reason);
    assert.equal(answer.error, "The render service is unavailable.", reason);
    assert.equal(answer.reason, reason);
    assert.equal(answer.retryable, true, reason);
  }
  // A misdirected service (a wrong token or URL) is not retryable, as the client says.
  const wrong = await refusal(async () => {
    throw new RenderJobError("render-unavailable", 503, {
      retryable: false,
      reason: "token-rejected",
    });
  });
  assert.equal(wrong.retryable, false);
  assert.equal(wrong.error, "The render service is unavailable.");
});

/**
 * DG-465 (owner deck report 2026-11-29): the first story verb render answered `timed-out`
 * almost every time and the repeat succeeded. The render service keeps one warm browser
 * (services/render/service.mjs), but each call draws two jobs one after the other for the person
 * (measure, then the PNG route render), each loading the print page in a fresh browser context,
 * so a first call often needs more than the 11 s call budget, and the repeat only succeeded
 * because both renders were kept by then. Verb render now has a longer budget, with its socket
 * held for it by the transport (`hold`). Fake render service on mocked timers: `coldMs` is how
 * long the two jobs take together.
 */
async function coldRender(t, { coldMs, hold }) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const jobs = [];
  const exports = createStoryExports({
    manifests: { manifest: async () => structuredClone(fixture.manifest) },
    renderGrants: {
      origin: ORIGIN,
      mint: ({ jobId }) => ({ grant: `grant-${jobId}`, expiresAt: 0 }),
      end: () => {},
    },
    renderService: {
      run: async (job) => {
        jobs.push(job.kind);
        // The measure job takes half of the cold time, the PNG job the rest.
        await new Promise((resolve) => setTimeout(resolve, coldMs / 2));
        if (job.kind === "measure") return { diagnostics: [] };
        return {
          pages: fixture.pages.map((page, index) => ({
            index,
            scene: page.key,
            kind: page.kind,
            png: Buffer.from(`png-${index}`),
            width: job.width,
            height: 540,
          })),
        };
      },
    },
  });
  const { tools } = toolWorld({
    measure: exports.measure,
    renderImages: async (args) => {
      const drawn = await exports.renderImages({
        ...args,
        view: "revision-live",
      });
      return args.slides.map((slide) =>
        drawn.pages?.some((page) => page.scene === slide)
          ? `${ORIGIN}/image/${slide}`
          : null,
      );
    },
  });
  const protocol = createMcpProtocol({ tools: [...tools.values()] });
  let settled = false;
  const answer = protocol
    .request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "story",
          arguments: { verb: "render", documentId: STORY },
        },
      },
      {
        actor: keyPerson(),
        requestId: randomUUID(),
        logger: () => {},
        bodyBytes: 256,
        keep: () => {},
        ...(hold ? { hold } : {}),
      },
    )
    .finally(() => {
      settled = true;
    });
  // Mocked time runs one second at a time while the call is open.
  let elapsed = 0;
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  while (!settled && elapsed < 120_000) {
    t.mock.timers.tick(1000);
    elapsed += 1000;
    for (let i = 0; i < 20; i++) await flush();
  }
  const response = await answer;
  return {
    elapsed,
    jobs,
    isError: response.result?.isError === true,
    value: JSON.parse(response.result.content[0].text),
  };
}

test("a cold first story verb render past the 11 s call budget answers its renders on the first call", async (t) => {
  const holds = [];
  const cold = await coldRender(t, {
    coldMs: 20_000,
    hold: (ms) => {
      holds.push(ms);
      return true;
    },
  });
  assert.ok(MCP_CALL_BUDGET_MS < 20_000);
  assert.equal(cold.isError, false, JSON.stringify(cold.value));
  assert.deepEqual(
    cold.value.renders.map((render) => render.imageUrl),
    SLIDES.map((slide) => `${ORIGIN}/image/${slide}`),
  );
  assert.ok(cold.elapsed >= 20_000, `answered after ${cold.elapsed} ms`);
  assert.deepEqual(cold.jobs, ["measure", "png"]);
  // The transport was asked to hold the socket past the whole longer budget.
  assert.equal(holds.length, 1);
  assert.ok(holds[0] > 20_000, `socket held for ${holds[0]} ms`);
});

test("a story verb render past even its longer budget, or with no socket to hold, still answers timed-out", async (t) => {
  await t.test("past the longer budget", async (t) => {
    const slow = await coldRender(t, { coldMs: 120_000, hold: () => true });
    assert.equal(slow.isError, true);
    assert.equal(slow.value.code, "timed-out");
    assert.ok(slow.elapsed > MCP_CALL_BUDGET_MS);
    assert.ok(slow.elapsed < 60_000, `answered after ${slow.elapsed} ms`);
  });
  // Guard: the ordinary budget predates DG-465, so this subtest passes without the fix.
  await t.test("no transport hold: the ordinary call budget", async (t) => {
    const unheld = await coldRender(t, { coldMs: 20_000 });
    assert.equal(unheld.isError, true);
    assert.equal(unheld.value.code, "timed-out");
    assert.ok(unheld.elapsed <= MCP_CALL_BUDGET_MS + 1000);
  });
});
