/**
 * DG-443: the content engine's callers hold a diagram or component text to the YAML write bounds
 * (server/managed/safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`, the bounds a save of
 * either dialect kind holds since DG-64) before the engine parses it: `checkText`, `compileText`,
 * `parseArchYaml`, `loadComponentFiles` over the pinned files, `storyStepIdsOf`, `upgradeText`;
 * so a revision stored before DG-64 that is past a bound is never parsed:
 *
 * - content-compatibility.mjs: `inspectContent` reads such a text as unreadable (`invalid`, the
 *   bound's one `content-unreadable` diagnostic); a pinned diagram dependency past one is left
 *   out of the files the compiler loads and reported as an unreadable dependency naming the
 *   bound; the reference readers answer none, `storyStepIdsOf` no steps, `previewUpgrade` a
 *   `yaml-error` preview;
 * - authoring-services.mjs: `compile` answers the bound's one error (no diagram), a pinned
 *   component past one is not loaded and is reported; `compose` refuses a head past one
 *   (`ComposeError`) and an edit that takes the text past one (`ComposeInvalid`);
 * - routes/mcp.mjs `flowAdapter().addStepIds`: a saved text past one is left as it is, unparsed,
 *   and a stored head past one reserves no step ids, unparsed.
 *
 * The engine is a recording stub (no built content engine is needed): it notes every text it is
 * asked to parse, so each test proves the over-bound text never reaches it. Each over-bound shape
 * is one the yaml library reads without complaint (a `%YAML 1.1` directive, flow collections one
 * past the depth bound, a `!!binary` tag). A text at the bound reads exactly as before.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  YAML_WRITE_LIMITS,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import {
  ComposeError,
  ComposeInvalid,
  createAuthoringServices,
} from "../../server/managed/authoring-services.mjs";

/** Flow collections nested `n` deep under the key `pad`. */
const nested = (n) => `pad: ${"[".repeat(n)}${"]".repeat(n)}\n`;
const AT_BOUND = nested(YAML_WRITE_LIMITS.flowDepth);
const DIAGRAM = `diagram: "2"\ntitle: Shop\nnodes:\n  - id: api\n    ref: ws/components/Service.yml\n`;
const COMPONENT = `diagram: "2"\ntitle: Service\nnodes:\n  - id: svc\n`;

/** `text` past a YAML write bound in each shape the parser reads silently, by the bound. */
const overBound = (text) => ({
  schema: `%YAML 1.1\n---\n${text}`,
  flowDepth: text + nested(YAML_WRITE_LIMITS.flowDepth + 1),
  tags: `${text}blob: !!binary aGVsbG8=\n`,
});

test("the fixtures are in bounds, at the bound, and past exactly the named bound", () => {
  for (const text of [DIAGRAM, COMPONENT]) {
    assert.equal(yamlWriteProblem(text), null);
    assert.equal(yamlWriteProblem(text + AT_BOUND), null);
    for (const [bound, over] of Object.entries(overBound(text)))
      assert.equal(yamlWriteProblem(over)?.bound, bound, bound);
  }
});

/** The bound's diagnostics as an inspection issue (`path: ""`, as every issue there has). */
const boundIssues = (text) =>
  yamlProblemDiagnostics(yamlWriteProblem(text)).map((issue) => ({
    ...issue,
    path: "",
  }));

/**
 * A content engine that records every text it parses: the text given to a parser, and every
 * pinned file the compiler would read (`sources.files`, a loader's answer).
 */
function recordingEngine() {
  const parsed = [];
  const files = (sources) => {
    for (const file of sources?.files?.values?.() ?? []) parsed.push(file.text);
  };
  const engine = {
    ICON_NAMES: new Set(["lucide/server"]),
    READ_VERSIONS: ["1", "2"],
    DIALECT_VERSION: "2",
    refFileOf: (reference) =>
      typeof reference === "string" && reference.startsWith("ws/")
        ? reference.slice(3)
        : null,
    refForm: (reference) =>
      String(reference).startsWith("catalog/") ? "catalog" : "ws",
    catalogRefsOf: (ast) => ast?.catalog ?? [],
    diagramRefsOf: (ast) => ast?.refs ?? [],
    catalogLookupOf: () => new Map(),
    parseArchYaml(text) {
      parsed.push(text);
      return { raw: { diagram: "2" } };
    },
    checkText(text, _icons, sources) {
      parsed.push(text);
      files(sources);
      return {
        ok: true,
        ast: { refs: ["components/Service.yml"], catalog: ["aws/lambda"] },
        spec: {},
        view: {},
        issues: [],
      };
    },
    async loadComponentFiles(ast, load, known) {
      const out = new Map(known);
      for (const path of ast.refs) {
        const file = await load(path);
        if (file) {
          parsed.push(file.text);
          out.set(path, file);
        }
      }
      return out;
    },
    storyStepIdsOf(text) {
      parsed.push(text);
      return { ids: ["st-one"], idless: 1 };
    },
    upgradeText(text) {
      parsed.push(text);
      return {
        text,
        from: "2",
        changed: false,
        lines: [],
        reason: "current",
      };
    },
    // The authoring engine (createAuthoringServices).
    async compileText(text, _icons, _entries, loadFile) {
      parsed.push(text);
      if (loadFile) {
        const file = await loadFile("components/Service.yml");
        if (file) parsed.push(file.text);
      }
      return {
        ok: true,
        issues: [],
        diagram: { zones: [], nodes: [], flows: [] },
      };
    },
    diagramKind: () => "architecture",
    setEntryKeys: (text, _path, patch) => `${text}${patch.extra ?? ""}`,
    refHints: () => [],
  };
  return { engine, parsed };
}

const compatibility = () => {
  const { engine, parsed } = recordingEngine();
  return {
    parsed,
    adapter: createContentCompatibility({ loadEngine: () => engine }),
  };
};

const pinned = (yamlText) => [
  {
    kind: "diagram",
    reference: "ws/components/Service.yml",
    documentId: "service",
    revisionId: "s1",
    yamlText,
  },
];

test("inspectContent: a diagram or component past a bound is invalid with the bound's diagnostic and is never parsed", async () => {
  for (const kind of ["diagram", "component"])
    for (const [bound, yamlText] of Object.entries(overBound(DIAGRAM))) {
      const { adapter, parsed } = compatibility();
      const result = await adapter.inspectContent({ kind, yamlText });
      assert.deepEqual(parsed, [], `${kind} ${bound}: not parsed`);
      assert.equal(result.status, "invalid", `${kind} ${bound}`);
      assert.equal(result.ok, false);
      assert.equal(result.canPublish, false);
      assert.equal(result.dialectVersion, null);
      assert.equal(result.spec, null);
      assert.deepEqual(result.issues, boundIssues(yamlText), bound);
      assert.equal(result.yamlText, yamlText, "the original text is kept");
    }
});

test("inspectContent: a text at the bound is parsed and reads as before", async () => {
  const { adapter, parsed } = compatibility();
  const yamlText = DIAGRAM + AT_BOUND;
  const result = await adapter.inspectContent({ kind: "diagram", yamlText });
  assert.ok(parsed.includes(yamlText));
  assert.equal(result.status, "valid");
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
});

test("inspectContent: a pinned dependency past a bound is reported and never parsed; an in-bound one is read", async () => {
  for (const [bound, dependency] of Object.entries(overBound(COMPONENT))) {
    const { adapter, parsed } = compatibility();
    const result = await adapter.inspectContent({
      kind: "diagram",
      yamlText: DIAGRAM,
      dependencies: pinned(dependency),
    });
    assert.ok(parsed.includes(DIAGRAM), `${bound}: the diagram is read`);
    assert.ok(!parsed.includes(dependency), `${bound}: dependency not parsed`);
    assert.equal(result.ok, false, bound);
    assert.equal(result.status, "invalid");
    assert.deepEqual(result.issues, [
      {
        stage: "dependency",
        reference: "ws/components/Service.yml",
        code: "content-unreadable",
        severity: "error",
        path: "",
        message: yamlWriteProblem(dependency).message,
      },
    ]);
    assert.equal(
      result.dependencyManifest.entries.length,
      1,
      "the pin is kept in the manifest",
    );
  }
  const { adapter, parsed } = compatibility();
  const dependency = COMPONENT + AT_BOUND;
  const result = await adapter.inspectContent({
    kind: "diagram",
    yamlText: DIAGRAM,
    dependencies: pinned(dependency),
  });
  assert.ok(parsed.includes(dependency), "an in-bound dependency is read");
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
});

test("the reference readers answer none for a text past a bound, unparsed", async () => {
  for (const [bound, yamlText] of Object.entries(overBound(DIAGRAM))) {
    const { adapter, parsed } = compatibility();
    assert.deepEqual(await adapter.wsReferencesOf(yamlText), [], bound);
    assert.deepEqual(await adapter.catalogReferencesOf(yamlText), [], bound);
    assert.deepEqual(parsed, [], `${bound}: not parsed`);
  }
  const { adapter } = compatibility();
  const yamlText = DIAGRAM + AT_BOUND;
  assert.deepEqual(await adapter.wsReferencesOf(yamlText), [
    "ws/components/Service",
  ]);
  assert.deepEqual(await adapter.catalogReferencesOf(yamlText), [
    "catalog/aws/lambda",
  ]);
});

test("storyStepIdsOf: a text past a bound has no steps and is not parsed", async () => {
  for (const [bound, yamlText] of Object.entries(overBound(DIAGRAM))) {
    const { adapter, parsed } = compatibility();
    assert.deepEqual(
      await adapter.storyStepIdsOf(yamlText),
      { ids: [], idless: 0 },
      bound,
    );
    assert.deepEqual(parsed, [], `${bound}: not parsed`);
  }
  const { adapter } = compatibility();
  assert.deepEqual(await adapter.storyStepIdsOf(DIAGRAM + AT_BOUND), {
    ids: ["st-one"],
    idless: 1,
  });
});

test("previewUpgrade: a text past a bound previews as unreadable and is not parsed", async () => {
  for (const [bound, yamlText] of Object.entries(overBound(DIAGRAM))) {
    const { adapter, parsed } = compatibility();
    const preview = await adapter.previewUpgrade(yamlText);
    assert.deepEqual(parsed, [], `${bound}: not parsed`);
    assert.equal(preview.reason, "yaml-error", bound);
    assert.equal(preview.changed, false);
    assert.equal(preview.text, yamlText);
  }
  const { adapter } = compatibility();
  const preview = await adapter.previewUpgrade(DIAGRAM + AT_BOUND);
  assert.equal(preview.reason, "current");
});

const ACTOR = { subject: "00000000-0000-4000-8000-0000000000a1" };
const authoring = () => {
  const { engine, parsed } = recordingEngine();
  const catalog = { readAll: async () => ({ entries: [], images: {} }) };
  return {
    parsed,
    services: createAuthoringServices({ loadEngine: () => engine, catalog }),
  };
};
/** An authoring issue for the bound `text` is past. */
const authoringIssue = (message) => ({
  severity: "error",
  code: "content-unreadable",
  path: "",
  message,
});

test("compile: a text past a bound answers the bound's error without a diagram, unparsed", async () => {
  for (const [bound, text] of Object.entries(overBound(DIAGRAM))) {
    const { services, parsed } = authoring();
    for (const components of [undefined, []]) {
      const result = await services.compile({ actor: ACTOR, text, components });
      assert.deepEqual(
        result,
        {
          ok: false,
          issues: [authoringIssue(yamlWriteProblem(text).message)],
          diagram: null,
        },
        bound,
      );
    }
    assert.deepEqual(parsed, [], `${bound}: not parsed`);
  }
  const { services } = authoring();
  const result = await services.compile({
    actor: ACTOR,
    text: DIAGRAM + AT_BOUND,
  });
  assert.equal(result.ok, true);
  assert.ok(result.diagram);
});

test("compile: a pinned component past a bound is not loaded and is reported; an in-bound one is loaded", async () => {
  for (const [bound, yaml] of Object.entries(overBound(COMPONENT))) {
    const { services, parsed } = authoring();
    const result = await services.compile({
      actor: ACTOR,
      text: DIAGRAM,
      components: [{ reference: "ws/components/Service.yml", yaml }],
    });
    assert.ok(parsed.includes(DIAGRAM), `${bound}: the diagram is read`);
    assert.ok(!parsed.includes(yaml), `${bound}: the component is not read`);
    assert.equal(result.ok, false, bound);
    assert.deepEqual(result.issues, [
      authoringIssue(
        `The pinned component ws/components/Service.yml cannot be read. ${yamlWriteProblem(yaml).message}`,
      ),
    ]);
  }
  const { services, parsed } = authoring();
  const yaml = COMPONENT + AT_BOUND;
  const result = await services.compile({
    actor: ACTOR,
    text: DIAGRAM,
    components: [{ reference: "ws/components/Service.yml", yaml }],
  });
  assert.ok(parsed.includes(yaml), "an in-bound component is loaded");
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
});

const composeTop = (extra = "") => ({
  name: "compose_set",
  args: { target: "", patch: { extra } },
});

test("compose: a head past a bound is refused before any parse", async () => {
  for (const [bound, text] of Object.entries(overBound(DIAGRAM))) {
    const { services, parsed } = authoring();
    await assert.rejects(
      services.compose({ actor: ACTOR, text, ...composeTop("note: x\n") }),
      (error) =>
        error instanceof ComposeError &&
        error.message ===
          `The diagram cannot be read. ${yamlWriteProblem(text).message} Fix it with diagram_write.`,
      bound,
    );
    assert.deepEqual(parsed, [], `${bound}: not parsed`);
  }
});

test("compose: an edit that takes the text past a bound adds that error, the edited text unparsed", async () => {
  const suffixes = {
    flowDepth: nested(YAML_WRITE_LIMITS.flowDepth + 1),
    tags: "blob: !!binary aGVsbG8=\n",
  };
  for (const [bound, extra] of Object.entries(suffixes)) {
    const { services, parsed } = authoring();
    const next = DIAGRAM + extra;
    assert.equal(yamlWriteProblem(next)?.bound, bound);
    await assert.rejects(
      services.compose({ actor: ACTOR, text: DIAGRAM, ...composeTop(extra) }),
      (error) =>
        error instanceof ComposeInvalid &&
        JSON.stringify(error.issues) ===
          JSON.stringify([authoringIssue(yamlWriteProblem(next).message)]),
      bound,
    );
    assert.deepEqual(parsed, [DIAGRAM], `${bound}: only the head is read`);
  }
  const { services, parsed } = authoring();
  const next = DIAGRAM + AT_BOUND;
  const result = await services.compose({
    actor: ACTOR,
    text: DIAGRAM,
    ...composeTop(AT_BOUND),
  });
  assert.equal(result.text, next);
  assert.deepEqual(parsed, [DIAGRAM, next], "an in-bound edit is checked");
});

/** A content engine for the MCP step-id writer that records every text it parses. */
function stepIdEngine() {
  const parsed = [];
  return {
    parsed,
    engine: {
      flowFromDirectionText: () => "",
      storyStepIdsOf: (text) => {
        parsed.push(text);
        return text.includes("head-step")
          ? { ids: ["head-step"], idless: 0 }
          : { ids: [], idless: 1 };
      },
      addStoryStepIds: (text, { reserved }) => {
        parsed.push(text);
        return { text: `${text}# reserved ${reserved.join(",")}\n`, added: 1 };
      },
    },
  };
}

test("MCP addStepIds: a saved text past a bound is left as it is, never parsed", async () => {
  for (const [bound, over] of Object.entries(overBound(DIAGRAM))) {
    const { parsed, engine } = stepIdEngine();
    const adapter = flowAdapter({ loadEngine: () => engine });
    assert.deepEqual(
      await adapter.addStepIds(over, { head: DIAGRAM }),
      { text: over, added: 0 },
      bound,
    );
    assert.deepEqual(parsed, [], bound);
  }
  // In bounds, up to the bound, the writer runs as before.
  const { parsed, engine } = stepIdEngine();
  const adapter = flowAdapter({ loadEngine: () => engine });
  const text = DIAGRAM + AT_BOUND;
  const result = await adapter.addStepIds(text, {
    head: `${DIAGRAM}# head-step\n`,
  });
  assert.equal(result.added, 1);
  assert.match(result.text, /# reserved head-step\n$/);
  assert.equal(parsed.length, 3);
});

test("MCP addStepIds: a stored head past a bound reserves nothing and is never parsed", async () => {
  for (const [bound, over] of Object.entries(
    overBound(`${DIAGRAM}# head-step\n`),
  )) {
    const { parsed, engine } = stepIdEngine();
    const adapter = flowAdapter({ loadEngine: () => engine });
    const result = await adapter.addStepIds(DIAGRAM, { head: over });
    assert.equal(result.added, 1, bound);
    assert.match(result.text, /# reserved \n$/, bound);
    assert.ok(!parsed.includes(over), bound);
  }
});
