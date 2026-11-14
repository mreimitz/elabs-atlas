/**
 * DG-24 — catalog tools: the MCP face of `server/catalog-fs.mjs`. The icon names come from
 * the app itself (`ICON_NAMES` through the spec bridge), so the catalog, the validator and
 * the canvas agree on what exists. `catalog_missing` + `catalog_update` are the fill loop the
 * `fill-catalog` prompt drives; the loop never overwrites an entry the maintainer curated.
 */
import * as catalog from "../../catalog-fs.mjs";
import { KINDS, refuseKind } from "./workspace.mjs";
import { loadPackGuidance } from "../../authoring-guidance.mjs";

const { catalogEntryExample, vendorExamples } = await loadPackGuidance();

const VENDOR = {
  type: "string",
  description: `A catalog vendor, e.g. ${vendorExamples}.`,
};

async function iconNames(ctx) {
  return (await ctx.bridge.load()).ICON_NAMES;
}

export const catalogTools = [
  {
    name: "catalog_search",
    description:
      "Find icons and parts by product name, alias or tag (case-insensitive substring). " +
      "Use a result's `name` as a node's `ref: catalog/<name>` (title, icon, type, subtitle " +
      "and badges come with it); a `lucide/*` result is a glyph: use it as `icon:` on a " +
      "custom node. `usableIn` (a diagram kind) keeps the entries that can be placed in that " +
      "kind plus those that name no kinds (an entry with no `usableIn` is usable everywhere); without it " +
      "nothing is filtered. Returns { results: [{ name, label, description?, kind?, tags?, icon, part? }] }.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'e.g. "lambda", "warehouse", "streaming".',
        },
        vendor: VENDOR,
        usableIn: {
          type: "string",
          enum: KINDS,
          description:
            "A diagram kind. Keeps entries usable in that kind, plus entries that declare no `usableIn` (usable in every kind).",
        },
        limit: { type: "integer", description: "Default 20." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    handler: async ({ query, vendor, limit, usableIn }, ctx) => {
      if (usableIn !== undefined)
        refuseKind(
          usableIn,
          (await ctx.bridge.load()).DIAGRAM_KINDS,
          "usableIn",
        );
      const { entries } = await catalog.readAll(await iconNames(ctx));
      return {
        results: catalog
          .search(entries, query, { vendor, limit, usableIn })
          .map(catalog.catalogBrief),
      };
    },
  },
  {
    name: "catalog_get",
    description:
      `One entry by full path ("aws/compute/lambda"${catalogEntryExample}): ` +
      "its metadata, optional authored Markdown documentation, and a ready-to-paste reference node (`yaml`: `id` + `ref:`; a glyph " +
      "gives an `icon:` node).",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            '"vendor/folders/entry", e.g. "aws/compute/lambda". Legacy vendor/slug aliases are accepted.',
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
    handler: async ({ name }, ctx) => {
      const surface = await ctx.bridge.load();
      const { entries } = await catalog.readAll(surface.ICON_NAMES);
      // The app's own snippet (`src/catalog/entry-snippet.ts`): the entry page copies the same text.
      return catalog.catalogEntryDetail(entries, name, surface.entrySnippet);
    },
  },
  {
    name: "catalog_missing",
    description:
      "The fill loop's worklist: entries of one vendor that are not curated and lack a " +
      "description, docs or capability, in slug order. Returns { vendor, total, missing: [{ slug, name, label, generic? }] } — " +
      "`label` is the icon file's name, often not the official product name.",
    inputSchema: {
      type: "object",
      properties: {
        vendor: VENDOR,
        limit: {
          type: "integer",
          description: `Default and maximum ${catalog.MAX_BATCH}.`,
        },
        after: {
          type: "string",
          description:
            "Only slugs after this one (alphabetical): the last slug of your previous batch.",
        },
      },
      required: ["vendor"],
      additionalProperties: false,
    },
    handler: async ({ vendor, limit, after }, ctx) =>
      catalog.missing(vendor, await iconNames(ctx), {
        limit: Math.min(
          Math.max(limit ?? catalog.MAX_BATCH, 1),
          catalog.MAX_BATCH,
        ),
        after,
      }),
  },
  {
    name: "catalog_update",
    description:
      `Write metadata for up to ${catalog.MAX_BATCH} entries of one vendor into catalog/<vendor>.yaml ` +
      "(curated: false). Slugs without their own icon become generic entries: kind is required, icon is optional and must exist. " +
      "Long-form documentation is authored separately and is never changed by this fill tool. " +
      "A new vendor requires create_vendor: true. Curated entries are skipped, never overwritten. Each docs URL is " +
      "fetched; an unreachable one is kept and marked docs_unverified. For a generic concept " +
      'without documentation, pass docs: ""; never invent a URL. Returns { vendor, ' +
      "written, skippedCurated, docsUnverified, rejected: [{ slug, reason }] } — fix and resend " +
      "the rejected ones.",
    inputSchema: {
      type: "object",
      properties: {
        vendor: VENDOR,
        create_vendor: {
          type: "boolean",
          description: "Explicitly allow a new vendor file. Default false.",
        },
        entries: {
          type: "array",
          items: {
            type: "object",
            properties: {
              slug: {
                type: "string",
                description: "Existing or new lowercase product slug.",
              },
              icon: {
                type: "string",
                description:
                  "Optional existing icon name; otherwise the kind glyph is used.",
              },
              name: {
                type: "string",
                description: 'The official product name, e.g. "AWS Lambda".',
              },
              description: {
                type: "string",
                description: `One plain sentence, at most ${catalog.MAX_DESCRIPTION} characters.`,
              },
              docs: {
                type: "string",
                description:
                  'The official documentation URL (https), or "" when none exists for a generic concept.',
              },
              layoutRole: {
                type: "string",
                enum: ["auto", "source", "process", "consumer", "support"],
                description:
                  "Default technical layout role; diagram instances may override it.",
              },
              capability: {
                type: "string",
                maxLength: 80,
                description:
                  "Concise English capability name for visual grouping.",
              },
              kind: {
                type: "string",
                enum: catalog.KINDS,
                description: "Required for a new slug without a shipped icon.",
              },
              tags: { type: "array", items: { type: "string" } },
              aliases: { type: "array", items: { type: "string" } },
            },
            required: ["slug", "name", "description", "docs"],
            additionalProperties: false,
          },
        },
      },
      required: ["vendor", "entries"],
      additionalProperties: false,
    },
    handler: async ({ vendor, entries, create_vendor }, ctx) =>
      catalog.update(vendor, entries, {
        createVendor: create_vendor,
        iconNames: await iconNames(ctx),
      }),
  },
];
