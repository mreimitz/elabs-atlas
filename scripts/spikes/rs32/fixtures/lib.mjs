/**
 * RS-32 fixture generator, shared setup: the shipped parser, compiler and operation dispatch,
 * loaded straight from the sources (Node strips the types; `reg.mjs` resolves imports written
 * without an extension). Run from the repository root:
 *   node --import ./scripts/spikes/rs32/fixtures/reg.mjs --experimental-strip-types \
 *     scripts/spikes/rs32/fixtures/gen.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
export const root = fileURLToPath(new URL("../../../../", import.meta.url));
export const read = (p) => readFileSync(root + p, "utf8");
const tpl = await import(root + "server/managed/story-template.mjs");
const comp = await import(root + "server/managed/story-compile.mjs");
export const src = await import(root + "server/managed/story-source.mjs");
export const dispatch = await import(root + "src/spec/story-ops/dispatch.ts");
const parsed = tpl.parseTemplate(
  read("pack/neutral/workspace/templates/corporate.story-template.yaml"),
);
if (!parsed.manifest)
  throw new Error(JSON.stringify(parsed.diagnostics).slice(0, 500));
export const contract = tpl.contractFromManifest(parsed.manifest);
export const compile = (text, purpose = "save") =>
  comp.compilePresentation(text, contract, null, { purpose });
export const diags = (text) =>
  (compile(text).diagnostics ?? []).map(
    (d) =>
      `${d.severity} ${d.code} ${d.slide ?? ""} L${d.range?.line ?? d.line ?? "?"}: ${d.message}`,
  );
