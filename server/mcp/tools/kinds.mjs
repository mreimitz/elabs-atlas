/**
 * DG-99 — `diagram_kinds`: what an LLM client needs to suggest a diagram kind before it creates
 * a file. Every kind of `DIAGRAM_KINDS` with its picker label, whether Atlas draws it today
 * (`IMPLEMENTED_KINDS`), the Create dialog's "best for" line (`KIND_BEST_FOR`) and the starters
 * `diagram_create({ kind, starter })` accepts, each with its `# starter-label:` /
 * `# starter-summary:` text. Read-only; everything comes from the app's own tables through the
 * spec bridge, so a kind switched on in the app is offered here with no edit.
 */
import { MODEL_IMPORT } from "../../tables-and-keys-erd.mjs";
import { startersByKind } from "./workspace.mjs";

export const kindTools = [
  {
    name: "diagram_kinds",
    description:
      "List the diagram kinds Atlas offers, before creating a diagram. Returns { kinds: [{ " +
      "kind, label, drawn, bestFor, starters: [{ id, label, summary? }] }] }. Use bestFor to " +
      "suggest one or two kinds that fit what the user wants to show; drawn: false means Atlas " +
      "saves and validates that kind but does not draw it yet, so say so before offering it. " +
      "Pass a starter's id to diagram_create with its kind. Kind erd also accepts the " +
      `virtual starter "${MODEL_IMPORT.starter}" (not listed: it needs a model argument, ${MODEL_IMPORT.appModel} ` +
      `from ${MODEL_IMPORT.origin}) to build a diagram from ${MODEL_IMPORT.fromApp}.`,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: async (_, ctx) => {
      const surface = await ctx.bridge.load();
      const starters = await startersByKind(surface.DIAGRAM_KINDS);
      return {
        kinds: surface.DIAGRAM_KINDS.map((kind) => ({
          kind,
          label: surface.KIND_LABELS[kind],
          drawn: surface.IMPLEMENTED_KINDS.includes(kind),
          bestFor: surface.KIND_BEST_FOR[kind],
          starters: starters[kind].map(({ id, text }) => {
            const meta = surface.starterMeta(text);
            return {
              id,
              label: meta.label || id,
              ...(meta.summary && { summary: meta.summary }),
            };
          }),
        })),
      };
    },
  },
];
