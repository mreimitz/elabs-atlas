import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { parse } from "yaml";
import {
  buildIllustration,
  illustrationDocument,
} from "../../src/illustration/authoring/index.mjs";
import {
  sampleInput,
  SAMPLE_NAMES,
} from "../../src/illustration/authoring/samples.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: M } = await runnerImport(
  `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const {
  module: { attachIllustrationRuntime },
} = await runnerImport(`${root}src/illustration/runtime/attach.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

test("native standalone YAML checks and compiles with complete documented semantic parts", () => {
  for (const name of SAMPLE_NAMES) {
    const result = buildIllustration(sampleInput(name));
    const yaml = illustrationDocument(result),
      document = parse(yaml);
    assert.equal(document.svg, result.svg);
    assert.deepEqual(
      Object.keys(document.parts).sort(),
      result.sidecar.parts.map((p) => p.id).sort(),
    );
    for (const part of Object.values(document.parts)) {
      assert.ok(part.title);
      assert.ok(part.documentation);
    }
    const checked = M.checkText(yaml, M.ICON_NAMES);
    assert.deepEqual(checked.issues, []);
    assert.equal(checked.spec.nodes.length, 1);
    assert.equal(checked.spec.nodes[0].data.svg, result.svg);
  }
});

test("native runtime DOM keyboard visits semantic parts and Escape resets; static SVG stays complete", () => {
  for (const name of SAMPLE_NAMES) {
    const result = buildIllustration(sampleInput(name)),
      doc = parse(illustrationDocument(result));
    const dom = new JSDOM(`<div>${result.svg}</div>`),
      svg = dom.window.document.querySelector("svg");
    const announcements = [];
    const runtime = attachIllustrationRuntime(svg, {
      announce: (text) => announcements.push(text),
      label: (part) => doc.parts[part.getAttribute("data-part")]?.title,
      reducedMotion: true,
    });
    const key = (k) =>
      svg.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", {
          key: k,
          bubbles: true,
          cancelable: true,
        }),
      );
    const visited = [];
    for (let i = 0; i < result.sidecar.parts.length; i++) {
      key("ArrowRight");
      visited.push(
        svg.querySelector("[data-key-active]")?.getAttribute("data-part"),
      );
    }
    assert.deepEqual(
      [...new Set(visited)].sort(),
      Object.keys(doc.parts).sort(),
    );
    assert.equal(announcements.length, visited.length);
    key("Escape");
    assert.equal(svg.querySelector("[data-key-active]"), null);
    assert.equal(
      svg.querySelector("[display='none'],[visibility='hidden']"),
      null,
    );
    runtime.dispose();
    dom.window.close();
  }
});

test("authored semantic titles/docs survive normalized build and native file", () => {
  const input = sampleInput("dashboard");
  input.parts[0].title = "Metrics";
  input.parts[0].documentation = "Static sample values.";
  const result = buildIllustration(input),
    doc = parse(illustrationDocument(result));
  assert.deepEqual(doc.parts.dashboard, {
    title: "Metrics",
    documentation: "Static sample values.",
  });
  assert.throws(() => illustrationDocument({ ok: false }));
});
