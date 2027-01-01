/**
 * JSON Schema (draft 2020-12) for the dialect's authoring form. Entity
 * fragments come from the ui definition base (toJsonSchema); recursion, the
 * flow shorthand, style maps and the position rule are added here by hand.
 * React-free.
 */
import { toJsonSchema, type JsonSchema } from "../../compat/definition";
import {
  ARROW_DEF,
  BADGE_DEF,
  CAPTION_DEF,
  REGION_DEF,
  ROOT_DEF_MARKETECTURE,
  TILE_DEF,
  FLOW_DEF,
  FRAGMENT_DEF,
  LANE_DEF,
  NEXT_DEF,
  PHASE_DEF,
  ROOT_DEF_PROCESS,
  STEP_DEF,
  MESSAGE_DEF,
  NODE_DEF,
  PARTICIPANT_DEF,
  ROOT_DEF,
  ROOT_DEF_SEQUENCE,
  ROOT_DEF_V2,
  SEQ_NOTE_DEF,
  STYLE_DEF,
  ZONE_DEF,
  // DG-96
  CROSS_DEF,
  ROOT_DEF_TREE,
  TREE_NODE_DEF,
  // DG-95
  ERD_COLUMN_DEF,
  ERD_ENTITY_DEF,
  ERD_HINTS_DEF,
  ERD_RELATION_DEF,
  ERD_SCHEMA_DEF,
  ROOT_DEF_ERD,
} from "./definitions";
import {
  ARROW_PATTERN,
  CATALOG_REF_SOURCE,
  CROSS_ARROW_PATTERN,
  ERD_END_PATTERN,
  ERD_RELATION_PATTERN,
  DIAGRAM_REF_SOURCE,
  ID_SOURCE,
  MESSAGE_ARROW_PATTERN,
  MK_ARROW_PATTERN,
  NEXT_ARROW_PATTERN,
} from "./ids";
import { illustrationSchemas } from "./illustration-schema"; // DG-174
import { CUSTOM_COLOUR_PATTERN } from "../brand-rules.mjs"; // DG-610
import { FILL_KEYS, FILL_NAMES, OUTLINES } from "./fill-names"; // DG-417
import {
  ACTIVE_DIALECT_ALIASES,
  spellSchema,
  type DialectAliases,
} from "./aliases"; // DG-354
import {
  DIAGRAM_KINDS,
  DEFAULT_STEP_TYPE,
  STEP_TYPES,
  TYPE_OWNED_KEYS,
  NOT_FOR_KIND,
  OWN_KEYS,
  STORY_STEP_ID_SOURCE, // DG-137
  ERD_CARDINALITY_PAIRS,
  ERD_COLUMN_FLAGS,
  type DiagramKind,
} from "./types";

type Def = Parameters<typeof toJsonSchema>[0];

// P4: library gap — toJsonSchema has no fragment mode; $schema/title are stripped here.
/** A definition's schema as a $defs entry: no $schema/title (only valid at the root). */
function fragment(def: Def): JsonSchema {
  const { $schema: _schema, title: _title, ...rest } = toJsonSchema(def);
  return rest;
}

function props(schema: JsonSchema): Record<string, JsonSchema> {
  return schema.properties as Record<string, JsonSchema>;
}

// P4: library gap — field.string has no pattern; the id grammar is added here.
function withIdPattern(schema: JsonSchema): JsonSchema {
  const all = props(schema);
  return {
    ...schema,
    properties: { ...all, id: { ...all.id, pattern: `^${ID_SOURCE}$` } },
  };
}

// DG-137 — P4: library gap — field.string has no pattern; the story step id grammar is added here.
function withStoryStepIdPattern(story: JsonSchema): JsonSchema {
  const steps = props(story).steps as JsonSchema;
  const step = steps.items as JsonSchema;
  const all = props(step);
  return {
    ...story,
    properties: {
      ...props(story),
      steps: {
        ...steps,
        items: {
          ...step,
          properties: {
            ...all,
            id: { ...all.id, pattern: `^${STORY_STEP_ID_SOURCE}$` },
          },
        },
      },
    },
  };
}

function withoutPosition(schema: JsonSchema): JsonSchema {
  // `size` (zones only) is a manual-layout key like `position`.
  const { position: _p, size: _s, ...rest } = props(schema);
  return { ...schema, properties: rest };
}

// DG-26 — P4: library gap — field.string has no pattern; the ref grammar is added here.
// No new $defs: a reference node is a node. A protocol names a catalog entry or a workspace
// component, the same two roots `readProtocolRef` accepts.
function withProtocolRefPattern(schema: JsonSchema): JsonSchema {
  const all = props(schema);
  return {
    ...schema,
    properties: {
      ...all,
      protocolRef: {
        ...all.protocolRef,
        pattern: `^(?:${CATALOG_REF_SOURCE}|${DIAGRAM_REF_SOURCE})$`,
      },
    },
  };
}

function withRefPattern(schema: JsonSchema): JsonSchema {
  const all = props(schema);
  return {
    ...schema,
    properties: {
      ...all,
      ref: {
        ...all.ref,
        pattern: `^(?:${CATALOG_REF_SOURCE}|${DIAGRAM_REF_SOURCE})$`,
      },
    },
  };
}

// DG-94 P1 refine — the kinds' edge sugar exactly as normalize reads it (kind-shared.ts
// `readSugarList`): a shorthand's value is null, a label (a string, number or boolean, read as
// text) or a mapping; the map form's `id` and ends follow the id grammar (normalize reports
// bad-id otherwise). The architecture flow schema above the kinds is v1's and stays as it is.
const SUGAR_LABEL: JsonSchema[] = [
  { type: "null" },
  { type: "string" },
  { type: "number" },
  { type: "boolean" },
];
function withEndPatterns(schema: JsonSchema): JsonSchema {
  const all = props(schema);
  const id = { pattern: `^${ID_SOURCE}$` };
  return {
    ...schema,
    properties: {
      ...all,
      id: { ...all.id, ...id },
      // A number or boolean label is read as written, as after the shorthand's colon.
      ...(all.label !== undefined && {
        label: {
          anyOf: [all.label, { type: "number" }, { type: "boolean" }],
        },
      }),
      from: { ...all.from, ...id },
      to: { ...all.to, ...id },
    },
  };
}

/**
 * DG-610: a box of the v2 schema, whose fills also take a custom colour. The schema cannot say that
 * one needs `brand: off` at the top of the file; normalize does.
 */
function withCustomFills(box: JsonSchema): JsonSchema {
  const all = props(box);
  const relaxed = Object.entries(all).map(([key, value]) => {
    if (!FILL_KEYS.has(key)) return [key, value];
    const { description, ...names } = value;
    const text = (description as string).replace(" Never a colour.", "");
    return [
      key,
      {
        description: `${text} On brand (no brand line, or brand: on) never a colour; a file that says brand: off may also write a custom colour here.`,
        anyOf: [names, { type: "string", pattern: CUSTOM_COLOUR_PATTERN }],
      },
    ];
  });
  return { ...box, properties: Object.fromEntries(relaxed) };
}

// DG-94 P1 refine 2 — the type-owned key rules, from the one table (`TYPE_OWNED_KEYS`, types.ts).
/**
 * Matches an entry whose `type` is not `owner`. Without `types`, any written type but `owner`
 * (the DG-92/DG-93 rules: an unknown value is caught by the type's own enum). With `types`, only
 * a known other type, or no type when the default is another type, so an unknown type is
 * reported once, by its enum.
 */
function otherKnownType(
  owner: string,
  types?: readonly string[],
  fallback?: string,
): JsonSchema {
  if (!types)
    return {
      required: ["type"],
      properties: { type: { not: { const: owner } } },
    };
  const written: JsonSchema = {
    required: ["type"],
    properties: { type: { enum: types.filter((type) => type !== owner) } },
  };
  return fallback === owner
    ? written
    : {
        anyOf: [
          // `properties: { type: true }` matches nothing extra, but Ajv's strict mode refuses
          // `required: ["type"]` in a schema that does not also declare the property.
          { not: { required: ["type"], properties: { type: true } } },
          written,
        ],
      };
}

/** One `if`/`then` per owned key: the key is forbidden on an entry of another type. */
function ownedKeyRules(
  owners: Readonly<Record<string, string>>,
  types?: readonly string[],
  fallback?: string,
): JsonSchema[] {
  return Object.entries(owners).map(([key, owner]) => ({
    if: otherKnownType(owner, types, fallback),
    then: { properties: { [key]: false } },
  }));
}

/**
 * The v1 schema. DG-354: in the active pack's spelling (`aliases`); the checked-in
 * schema/arch-diagram.v1.schema.json is the neutral one (`NO_DIALECT_ALIASES`), and a pack that
 * spells a style profile otherwise ships its own (`dialect.schemas`).
 */
export function buildArchSchema(
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): JsonSchema {
  return spellSchema(archSchemaV1(), aliases);
}

function archSchemaV1(): JsonSchema {
  const node = withRefPattern(withIdPattern(fragment(NODE_DEF)));
  const zone = withIdPattern(fragment(ZONE_DEF));
  const flowObject = withProtocolRefPattern(fragment(FLOW_DEF));

  // P4: library gap — no recursive field kind; children point back at $defs by hand.
  const zoneWith = (
    zoneRef: string,
    nodeRef: string,
    base: JsonSchema,
  ): JsonSchema => ({
    ...base,
    properties: {
      ...props(base),
      children: {
        type: "array",
        description: "Nested zones and nodes.",
        items: { anyOf: [{ $ref: zoneRef }, { $ref: nodeRef }] },
      },
    },
  });

  // P4: library gap — no string pattern / patternProperties; the a -> b shorthand is written here.
  const {
    from: _f,
    to: _t,
    direction: _d,
    ...shorthandProps
  } = props(flowObject);
  const flowShorthandValue: JsonSchema = {
    type: "object",
    properties: shorthandProps,
    additionalProperties: false,
  };
  const flowItem: JsonSchema = {
    anyOf: [
      {
        type: "string",
        pattern: ARROW_PATTERN,
        description: "a -> b, a <- b, a <-> b",
      },
      {
        type: "object",
        minProperties: 1,
        maxProperties: 1,
        patternProperties: {
          [ARROW_PATTERN]: {
            anyOf: [
              { type: "null" },
              { type: "string" },
              { $ref: "#/$defs/flowShorthandValue" },
            ],
          },
        },
        additionalProperties: false,
      },
      { $ref: "#/$defs/flowObject" },
    ],
  };

  const root = toJsonSchema(ROOT_DEF);
  const rootProps = props(root);
  const { items: _zi, ...zonesBase } = rootProps.zones as JsonSchema;
  const { items: _ni, ...nodesBase } = rootProps.nodes as JsonSchema;

  return {
    ...root,
    title: "brand-ui architecture diagram (dialect v1)",
    properties: {
      ...rootProps,
      zones: zonesBase,
      nodes: nodesBase,
      story: withStoryStepIdPattern(rootProps.story as JsonSchema), // DG-137
      flows: { type: "array", items: { $ref: "#/$defs/flowItem" } },
      // P4: library gap — no map-of field kind.
      styles: {
        type: "object",
        additionalProperties: { $ref: "#/$defs/style" },
      },
    },
    // P4: library gap — appliesWhen is not emitted as if/then; the position rule is written here.
    if: { required: ["layout"], properties: { layout: { const: "manual" } } },
    then: {
      properties: {
        zones: { type: "array", items: { $ref: "#/$defs/zone" } },
        nodes: { type: "array", items: { $ref: "#/$defs/node" } },
      },
    },
    else: {
      properties: {
        zones: { type: "array", items: { $ref: "#/$defs/zoneAuto" } },
        nodes: { type: "array", items: { $ref: "#/$defs/nodeAuto" } },
      },
    },
    $defs: {
      zone: zoneWith("#/$defs/zone", "#/$defs/node", zone),
      zoneAuto: zoneWith(
        "#/$defs/zoneAuto",
        "#/$defs/nodeAuto",
        withoutPosition(zone),
      ),
      node,
      nodeAuto: withoutPosition(node),
      flowItem,
      flowObject,
      flowShorthandValue,
      style: fragment(STYLE_DEF),
    },
  };
}

// DG-91 — dialect v2. `buildArchSchema()` above stays the v1 schema, byte for byte.
const rootDef = (key: string) =>
  `root${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/**
 * Dialect v2 as one flat `oneOf`, discriminated first by `diagram:` and then by `kind`:
 * - `legacy`: `diagram: "0"` or `"1"`, exactly the v1 root keys and no `kind` (v0/v1 files never
 *   read it), so a v1 file validates here as it does against the v1 schema;
 * - one branch per kind, each requiring `diagram: "2"`: `architecture` with `kind` optional
 *   (absent means architecture), every other kind requiring its own `kind` value. Each lists the
 *   v1 root keys minus `NOT_FOR_KIND[kind]` (so a rejected key is schema-invalid exactly where
 *   the validator reports `not-for-kind`) and minus `OWN_KEYS[kind]` (the keys the kind reads in
 *   its own shape), then adds the kind's vocabulary: its own keys, its shape of each `OWN_KEYS`
 *   key, and a shared key it re-declares with its own default (`direction` in process and tree).
 * Root key schemas live once in `$defs` (`rootTitle`, …; `kindDiagram` is v2's `diagram:`).
 * `src/editor/yaml-schema.ts` derives the same branches for completions without reading this file.
 */
/**
 * DG-354: in the active pack's spelling (`aliases`, src/spec/dialect/aliases.ts); the checked-in
 * schema/arch-diagram.v2.schema.json is the neutral one (`NO_DIALECT_ALIASES`), and a pack that
 * renames a key ships its own (`dialect.schemas`, written by `pnpm schema:build`).
 */
export function buildArchSchemaV2(
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): JsonSchema {
  return spellSchema(archSchemaV2(), aliases);
}

function archSchemaV2(): JsonSchema {
  const {
    $schema,
    type,
    properties: v1Properties,
    if: whenManual,
    then: manual,
    else: auto,
    $defs,
  } = archSchemaV1();
  const v2 = toJsonSchema(ROOT_DEF_V2);
  const v2Properties = props(v2);
  const shared = v1Properties as Record<string, JsonSchema>;
  const sorted = (entries: [string, JsonSchema][]) =>
    Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
  const kind = v2Properties.kind as JsonSchema;
  const boxes: Record<string, JsonSchema> = {
    ...($defs as Record<string, JsonSchema>),
  };
  for (const key of ["zone", "zoneAuto", "node", "nodeAuto"])
    boxes[key] = withCustomFills(boxes[key]!);
  const layoutRule = { if: whenManual, then: manual, else: auto };
  const refs = (keys: string[]) =>
    keys.map((key): [string, JsonSchema] => [
      key,
      { $ref: `#/$defs/${rootDef(key)}` },
    ]);
  // DG-610: every branch takes `brand`, v0/v1 files included. As a pattern and not among the
  // `properties`, because those are the keys the editor completes (src/editor/yaml-schema.ts).
  const brandLine = {
    patternProperties: { "^brand$": { $ref: "#/$defs/rootBrand" } },
  };
  const legacy: JsonSchema = {
    title: 'diagram: "0" or "1" (no kind)',
    type: "object",
    properties: sorted(refs(Object.keys(shared))),
    ...brandLine,
    required: ["diagram"],
    additionalProperties: false,
    ...layoutRule,
  };
  // DG-92: the sequence branch adds its vocabulary and takes `notes` in the sequence shape; it
  // has no zones or nodes, so the position rule does not apply to it.
  const sequence = sequenceSchemas();
  // DG-93: the marketecture branch adds regions and arrows; no zones or nodes, no position rule.
  const marketecture = marketectureSchemas();
  // DG-94: the process branch adds lanes, phases, steps and next and its own `direction` (TB by
  // default); no zones or nodes, so not the architecture position rule but its own on steps (P4c).
  const process = processSchemas();
  // DG-96: the tree branch takes `nodes` in the tree shape and adds cross, variant and its own
  // `direction` (TB by default); no zones or architecture nodes, no position rule.
  const tree = treeSchemas();
  // DG-95: the erd branch adds schemas, entities, views, relations, detail, arrangement, center
  // and re-declares `direction`; no zones or nodes, no position rule.
  const erd = canonicalErdSchemas();
  // DG-174: the illustration branch adds projection, elements and arrows; no position rule.
  const illustration = illustrationSchemas();
  const vocabulary: Partial<Record<DiagramKind, Record<string, JsonSchema>>> = {
    sequence: sequence.properties,
    marketecture: marketecture.properties,
    process: process.properties,
    tree: tree.properties,
    erd: erd.properties,
    illustration: illustration.properties,
  };
  const branch = (name: DiagramKind): JsonSchema => {
    // The architecture keys a branch leaves out: those the kind rejects (NOT_FOR_KIND) and those
    // it reads in its own shape (OWN_KEYS). Its vocabulary then adds its own keys, and re-declares
    // a key that keeps its meaning with its own default (`direction` in process and tree).
    const dropped = new Set([...NOT_FOR_KIND[name], ...OWN_KEYS[name]]);
    // The position rule shapes zones and architecture nodes; a branch that drops either has none.
    // DG-94 P4c: a process has its own, on its steps (`process.auto` without layout: manual),
    // inside `allOf` so the branch-level `if` stays the architecture rule alone.
    const positionRule = ["zones", "nodes"].every((key) => !dropped.has(key));
    const kindRule =
      name === "process"
        ? { allOf: [{ if: whenManual, else: { properties: process.auto } }] }
        : {};
    const architecture = Object.fromEntries(
      refs(
        Object.keys(shared).filter(
          (key) => key !== "diagram" && !dropped.has(key),
        ),
      ),
    );
    return {
      title: `diagram: "2", kind: ${name}`,
      type: "object",
      properties: sorted(
        Object.entries({
          ...architecture,
          ...vocabulary[name],
          diagram: { $ref: "#/$defs/kindDiagram" },
          kind: { const: name, description: kind.description },
        }),
      ),
      ...brandLine,
      required: name === "architecture" ? ["diagram"] : ["diagram", "kind"],
      additionalProperties: false,
      ...(positionRule ? layoutRule : kindRule),
    };
  };
  return {
    $schema,
    title: "brand-ui architecture diagram (dialect v2)",
    description: v2.description,
    type,
    required: ["diagram"],
    properties: { kind },
    oneOf: [legacy, ...DIAGRAM_KINDS.map(branch)],
    $defs: {
      ...boxes,
      kindDiagram: v2Properties.diagram as JsonSchema,
      rootBrand: v2Properties.brand as JsonSchema,
      ...sorted(
        Object.entries(shared).map(([key, value]): [string, JsonSchema] => [
          rootDef(key),
          value,
        ]),
      ),
      ...sequence.defs,
      ...marketecture.defs,
      ...process.defs,
      ...tree.defs,
      ...erd.defs,
      ...illustration.defs,
    },
  };
}
// end DG-91

// DG-92 — the sequence vocabulary's schemas, shared by the v2 file above and the editor's
// completions (src/editor/yaml-schema.ts), so the two cannot drift.
export interface SequenceSchemas {
  /** The sequence branch's own root properties (`participants`, `messages`, `fragments`, `notes`), as `$ref`s. */
  properties: Record<string, JsonSchema>;
  /** The `$defs` those refer to (`seq*` entity schemas and `rootSequence*` lists). */
  defs: Record<string, JsonSchema>;
}

export function sequenceSchemas(): SequenceSchemas {
  const root = props(toJsonSchema(ROOT_DEF_SEQUENCE));
  const list = (key: string, item: string): JsonSchema => {
    const { items: _items, ...base } = root[key] as JsonSchema;
    return { ...base, items: { $ref: `#/$defs/${item}` } };
  };
  const messageObject = withProtocolRefPattern(
    withEndPatterns(fragment(MESSAGE_DEF)),
  );
  const { from: _f, to: _t, ...shorthandProps } = props(messageObject);
  const fragmentBase = fragment(FRAGMENT_DEF);
  const { items: _fi, ...fragmentsBase } = props(fragmentBase)
    .fragments as JsonSchema;
  return {
    properties: {
      participants: { $ref: "#/$defs/rootSequenceParticipants" },
      messages: { $ref: "#/$defs/rootSequenceMessages" },
      fragments: { $ref: "#/$defs/rootSequenceFragments" },
      notes: { $ref: "#/$defs/rootSequenceNotes" },
    },
    defs: {
      rootSequenceFragments: list("fragments", "seqFragment"),
      rootSequenceMessages: list("messages", "seqMessageItem"),
      rootSequenceNotes: list("notes", "seqNote"),
      rootSequenceParticipants: list("participants", "seqParticipant"),
      // P4: library gap — no recursive field kind; nested fragments point back by hand.
      seqFragment: {
        ...fragmentBase,
        properties: {
          ...props(fragmentBase),
          fragments: {
            ...fragmentsBase,
            items: { $ref: "#/$defs/seqFragment" },
          },
        },
        // P4: library gap — appliesWhen is not emitted as if/then. Each operand key belongs to
        // one type (`else` on alt, `and` on par), as normalize's `bad-fragment` says.
        allOf: ownedKeyRules(TYPE_OWNED_KEYS.fragment),
      },
      seqMessageItem: {
        anyOf: [
          {
            type: "string",
            pattern: MESSAGE_ARROW_PATTERN,
            description: "a -> b (sync), a ->> b (async), a --> b (return)",
          },
          {
            type: "object",
            minProperties: 1,
            maxProperties: 1,
            patternProperties: {
              [MESSAGE_ARROW_PATTERN]: {
                anyOf: [
                  ...SUGAR_LABEL,
                  { $ref: "#/$defs/seqMessageShorthandValue" },
                ],
              },
            },
            additionalProperties: false,
          },
          { $ref: "#/$defs/seqMessageObject" },
        ],
      },
      seqMessageObject: messageObject,
      seqMessageShorthandValue: {
        type: "object",
        properties: shorthandProps,
        additionalProperties: false,
      },
      seqNote: fragment(SEQ_NOTE_DEF),
      seqParticipant: withRefPattern(withIdPattern(fragment(PARTICIPANT_DEF))),
    },
  };
}
// end DG-92

// DG-93 — the marketecture vocabulary's schemas, shared by the v2 file above and the editor's
// completions (src/editor/yaml-schema.ts), so the two cannot drift.
export interface MarketectureSchemas {
  /** The marketecture branch's own root properties (`regions`, `arrows`), as `$ref`s. */
  properties: Record<string, JsonSchema>;
  /** The `$defs` those refer to (`mk*` entity schemas and `rootMarketecture*` lists). */
  defs: Record<string, JsonSchema>;
}

/**
 * DG-417 (RS-36 A7): a marketecture's `legend`, the shared modes and parts plus a map whose keys
 * are the fill names and outline values (normalize-marketecture.ts reports another key
 * `not-in-enum`; a definition cannot list an object's keys, so the map branch is written here).
 */
function marketectureLegend(generated: JsonSchema): JsonSchema {
  const { anyOf, oneOf, ...rest } = generated as JsonSchema & {
    anyOf?: JsonSchema[];
    oneOf?: JsonSchema[];
  };
  const branches = (anyOf ?? oneOf ?? []).filter(
    (branch) => (branch as { type?: unknown }).type !== "object",
  );
  const label = {
    type: "string",
    minLength: 1,
    description: "The words beside this swatch.",
  };
  return {
    ...rest,
    anyOf: [
      ...branches,
      {
        type: "object",
        minProperties: 1,
        properties: Object.fromEntries(
          [...FILL_NAMES, ...OUTLINES].map((key) => [key, label]),
        ),
        additionalProperties: false,
      },
    ],
  };
}

export function marketectureSchemas(): MarketectureSchemas {
  const root = props(toJsonSchema(ROOT_DEF_MARKETECTURE));
  const list = (key: string, item: string): JsonSchema => {
    const { items: _items, ...base } = root[key] as JsonSchema;
    return { ...base, items: { $ref: `#/$defs/${item}` } };
  };
  const region = withCustomFills(
    withRefPattern(withIdPattern(fragment(REGION_DEF))),
  );
  const { items: _ci, ...childrenBase } = props(region).children as JsonSchema;
  const arrowObject = withEndPatterns(
    withProtocolRefPattern(fragment(ARROW_DEF)),
  );
  const { from: _f, to: _t, ...shorthandProps } = props(arrowObject);
  return {
    properties: {
      regions: { $ref: "#/$defs/rootMarketectureRegions" },
      arrows: { $ref: "#/$defs/rootMarketectureArrows" },
      items: { $ref: "#/$defs/rootMarketectureItems" },
      sheet: { $ref: "#/$defs/rootMarketectureSheet" }, // DG-121
      legend: { $ref: "#/$defs/rootMarketectureLegend" }, // DG-417
      density: { $ref: "#/$defs/rootMarketectureDensity" }, // DG-416
    },
    defs: {
      rootMarketectureItems: root.items as JsonSchema,
      rootMarketectureLegend: marketectureLegend(root.legend as JsonSchema),
      rootMarketectureSheet: root.sheet as JsonSchema,
      rootMarketectureDensity: root.density as JsonSchema,
      rootMarketectureArrows: list("arrows", "mkArrowItem"),
      rootMarketectureRegions: list("regions", "mkRegion"),
      mkArrowItem: {
        anyOf: [
          {
            type: "string",
            pattern: MK_ARROW_PATTERN,
            description: "a -> b between region or tile ids",
          },
          {
            type: "object",
            minProperties: 1,
            maxProperties: 1,
            patternProperties: {
              [MK_ARROW_PATTERN]: {
                anyOf: [
                  ...SUGAR_LABEL,
                  { $ref: "#/$defs/mkArrowShorthandValue" },
                ],
              },
            },
            additionalProperties: false,
          },
          { $ref: "#/$defs/mkArrowObject" },
        ],
      },
      mkArrowObject: arrowObject,
      mkArrowShorthandValue: {
        type: "object",
        properties: shorthandProps,
        additionalProperties: false,
      },
      mkBadge: withIdPattern(fragment(BADGE_DEF)),
      mkCaption: withIdPattern(fragment(CAPTION_DEF)),
      // A region's children: a bare string (a tile label) or one of the four entries.
      mkChild: {
        anyOf: [
          {
            type: "string",
            minLength: 1,
            description: "A tile with this label.",
          },
          { $ref: "#/$defs/mkRegion" },
          { $ref: "#/$defs/mkTile" },
          { $ref: "#/$defs/mkCaption" },
          { $ref: "#/$defs/mkBadge" },
        ],
      },
      // P4: library gap — no recursive field kind; nested children point back by hand.
      mkRegion: {
        ...region,
        properties: {
          ...props(region),
          children: { ...childrenBase, items: { $ref: "#/$defs/mkChild" } },
        },
        // P4: library gap — appliesWhen is not emitted as if/then. A key that belongs to one
        // region type is schema-invalid on another, as normalize's `bad-region` says.
        allOf: ownedKeyRules(TYPE_OWNED_KEYS.region),
      },
      mkTile: withCustomFills(
        withRefPattern(withIdPattern(fragment(TILE_DEF))),
      ),
    },
  };
}
// end DG-93

// DG-94 — the process vocabulary's schemas, shared by the v2 file above and the editor's
// completions (src/editor/yaml-schema.ts), so the two cannot drift.
export interface ProcessSchemas {
  /** The process branch's own root properties (`direction`, `lanes`, `next`, `phases`, `steps`), as `$ref`s. */
  properties: Record<string, JsonSchema>;
  /** The `$defs` those refer to (`proc*` entity schemas and `rootProcess*` keys). */
  defs: Record<string, JsonSchema>;
  /**
   * DG-94 P4c: the root properties that replace `properties` without `layout: manual` (`steps`
   * whose items take no `position`), as the architecture position rule swaps `zones` and `nodes`.
   */
  auto: Record<string, JsonSchema>;
}

export function processSchemas(): ProcessSchemas {
  const root = props(toJsonSchema(ROOT_DEF_PROCESS));
  const list = (key: string, item: string): JsonSchema => {
    const { items: _items, ...base } = root[key] as JsonSchema;
    return { ...base, items: { $ref: `#/$defs/${item}` } };
  };
  const lane = withIdPattern(fragment(LANE_DEF));
  const fragmentStep = withRefPattern(
    withIdPattern(withProtocolRefPattern(fragment(STEP_DEF))),
  );
  // DG-94 P4c: a position writes at least one coordinate (normalize reports `position: {}`).
  const step = {
    ...fragmentStep,
    properties: {
      ...props(fragmentStep),
      position: { ...props(fragmentStep).position, minProperties: 1 },
    },
  };
  // DG-94 P4c: a step's `position` is read under layout: manual only (procStepAuto drops it).
  const stepAuto = withoutPosition(step);
  const nextObject = withEndPatterns(
    withProtocolRefPattern(fragment(NEXT_DEF)),
  );
  const { from: _f, to: _t, ...shorthandProps } = props(nextObject);
  const diagramRef = { type: "string", pattern: `^${DIAGRAM_REF_SOURCE}$` };
  const stepRules = procStepRules(diagramRef);
  return {
    properties: {
      direction: { $ref: "#/$defs/rootProcessDirection" },
      lanes: { $ref: "#/$defs/rootProcessLanes" },
      next: { $ref: "#/$defs/rootProcessNext" },
      phases: { $ref: "#/$defs/rootProcessPhases" },
      steps: { $ref: "#/$defs/rootProcessSteps" },
    },
    auto: { steps: { $ref: "#/$defs/rootProcessStepsAuto" } },
    defs: {
      rootProcessDirection: root.direction as JsonSchema,
      rootProcessLanes: list("lanes", "procLane"),
      rootProcessNext: list("next", "procNextItem"),
      rootProcessPhases: list("phases", "procPhase"),
      rootProcessSteps: list("steps", "procStep"),
      rootProcessStepsAuto: list("steps", "procStepAuto"),
      // A lane is a role or persona: its ref names a catalog entry, never a diagram.
      procLane: {
        ...lane,
        properties: {
          ...props(lane),
          ref: { ...props(lane).ref, pattern: `^${CATALOG_REF_SOURCE}$` },
        },
      },
      procNextItem: {
        anyOf: [
          {
            type: "string",
            pattern: NEXT_ARROW_PATTERN,
            description: "a -> b between step ids",
          },
          {
            type: "object",
            minProperties: 1,
            maxProperties: 1,
            patternProperties: {
              [NEXT_ARROW_PATTERN]: {
                anyOf: [
                  ...SUGAR_LABEL,
                  { $ref: "#/$defs/procNextShorthandValue" },
                ],
              },
            },
            additionalProperties: false,
          },
          { $ref: "#/$defs/procNextObject" },
        ],
      },
      procNextObject: nextObject,
      procNextShorthandValue: {
        type: "object",
        properties: shorthandProps,
        additionalProperties: false,
      },
      procPhase: withIdPattern(fragment(PHASE_DEF)),
      // P4: library gap — appliesWhen is not emitted as if/then. As in normalize, only a
      // known step type is judged (an unwritten type is a task; an unknown one is its own
      // `type` error and nothing else): a key that belongs to another type, a ws/ ref outside a
      // subprocess, and expand: true without a ws/ ref on a subprocess are schema-invalid.
      procStep: { ...step, allOf: stepRules },
      procStepAuto: { ...stepAuto, allOf: stepRules },
    },
  };
}
// end DG-94

/** DG-94: the `if`/`then` rules every step schema carries (manual or not). */
function procStepRules(diagramRef: JsonSchema): JsonSchema[] {
  return [
    ...ownedKeyRules(TYPE_OWNED_KEYS.step, STEP_TYPES, DEFAULT_STEP_TYPE),
    {
      if: {
        allOf: [
          { required: ["ref"], properties: { ref: diagramRef } },
          otherKnownType("subprocess", STEP_TYPES, DEFAULT_STEP_TYPE),
        ],
      },
      then: { properties: { ref: false } },
    },
    {
      if: {
        required: ["expand", "type"],
        properties: {
          expand: { const: true },
          type: { const: "subprocess" },
        },
      },
      then: { required: ["ref"], properties: { ref: diagramRef } },
    },
  ];
}
// end DG-94 rules

// DG-96 — the tree vocabulary's schemas, shared by the v2 file above and the editor's completions
// (src/editor/yaml-schema.ts), so the two cannot drift.
export interface TreeSchemas {
  /** The tree branch's own root properties (`cross`, `direction`, `nodes`, `variant`), as `$ref`s. */
  properties: Record<string, JsonSchema>;
  /** The `$defs` those refer to (`tree*` entity schemas and `rootTree*` keys). */
  defs: Record<string, JsonSchema>;
}

/** A tree title as normalize reads it: text that is empty or not blank, a number or a boolean. */
const TREE_TITLE: JsonSchema[] = [
  { type: "string", pattern: "^$|\\S" },
  { type: "number" },
  { type: "boolean" },
];

export function treeSchemas(): TreeSchemas {
  const root = props(toJsonSchema(ROOT_DEF_TREE));
  const list = (key: string, item: string): JsonSchema => {
    const { items: _items, ...base } = root[key] as JsonSchema;
    return { ...base, items: { $ref: `#/$defs/${item}` } };
  };
  const node = withRefPattern(
    withIdPattern(withProtocolRefPattern(fragment(TREE_NODE_DEF))),
  );
  const { items: _ci, ...childrenBase } = props(node).children as JsonSchema;
  const crossObject = withEndPatterns(
    withProtocolRefPattern(fragment(CROSS_DEF)),
  );
  const { from: _f, to: _t, ...shorthandProps } = props(crossObject);
  // `properties: { key: … }` beside each `required` keeps Ajv's strict mode content.
  const names = (key: string, value: JsonSchema = {}): JsonSchema => ({
    required: [key],
    properties: { [key]: value },
  });
  return {
    properties: {
      cross: { $ref: "#/$defs/rootTreeCross" },
      direction: { $ref: "#/$defs/rootTreeDirection" },
      nodes: { $ref: "#/$defs/rootTreeNodes" },
      variant: { $ref: "#/$defs/rootTreeVariant" },
    },
    defs: {
      rootTreeCross: list("cross", "treeCrossItem"),
      rootTreeDirection: root.direction as JsonSchema,
      rootTreeNodes: {
        ...list("nodes", "treeNodeItem"),
        items: {
          $ref: "#/$defs/treeNodeItem",
          not: {
            type: "object",
            anyOf: ["protocol", "protocolRef", "secure"].map((key) =>
              names(key),
            ),
          },
        },
      },
      rootTreeVariant: root.variant as JsonSchema,
      treeCrossItem: {
        anyOf: [
          {
            type: "string",
            pattern: CROSS_ARROW_PATTERN,
            description: "a -> b between node ids",
          },
          {
            type: "object",
            minProperties: 1,
            maxProperties: 1,
            patternProperties: {
              [CROSS_ARROW_PATTERN]: {
                anyOf: [
                  ...SUGAR_LABEL,
                  { $ref: "#/$defs/treeCrossShorthandValue" },
                ],
              },
            },
            additionalProperties: false,
          },
          { $ref: "#/$defs/treeCrossObject" },
        ],
      },
      treeCrossObject: crossObject,
      treeCrossShorthandValue: {
        type: "object",
        properties: shorthandProps,
        additionalProperties: false,
      },
      // P4: library gap — no recursive field kind; nested children point back by hand. As in
      // normalize, a node names itself by its id, its title (a string) or a ref.
      treeNode: {
        ...node,
        properties: {
          ...props(node),
          // A title is text: a string that is empty (an explicit override) or not blank, or a
          // number or boolean read as written; null leaves it to the ref.
          title: {
            anyOf: [...TREE_TITLE, { type: "null" }],
            description: props(node).title?.description,
          },
          linkLabel: { ...props(node).linkLabel, pattern: "\\S" },
          children: {
            ...childrenBase,
            items: { $ref: "#/$defs/treeNodeItem" },
          },
        },
        anyOf: [
          names("id"),
          names("ref"),
          names("title", { anyOf: TREE_TITLE }),
        ],
      },
      // A `nodes` or `children` entry: a node's title (not blank; a number or boolean is read as
      // written) or a node mapping.
      treeNodeItem: {
        anyOf: [
          {
            type: "string",
            minLength: 1,
            pattern: "\\S",
            description: "A node with this title.",
          },
          { type: "number" },
          { type: "boolean" },
          { $ref: "#/$defs/treeNode" },
        ],
      },
    },
  };
}
// end DG-96

// DG-95 — the ERD vocabulary's schemas, shared by the v2 file above and the editor's completions
// (src/editor/yaml-schema.ts), so the two cannot drift.
export interface ErdSchemas {
  /** The erd branch's own root properties, as `$ref`s. */
  properties: Record<string, JsonSchema>;
  /** The `$defs` those refer to (`erd*` entry schemas and `rootErd*` keys). */
  defs: Record<string, JsonSchema>;
}

/** The column sugar as normalize reads it: a name, then flags anywhere and at most one type. */
const FLAG_WORD = `(?:${ERD_COLUMN_FLAGS.join("|")})`;
const COLUMN_SUGAR_PATTERN = `^\\s*\\S+(?:\\s+${FLAG_WORD}(?=\\s|$))*(?:\\s+(?!${FLAG_WORD}(?:\\s|$))\\S+)?(?:\\s+${FLAG_WORD}(?=\\s|$))*\\s*$`;

/** DG-354: in the active pack's spelling, as `buildArchSchemaV2`. */
export function erdSchemas(
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): ErdSchemas {
  // The definitions are spelled as a schema's `$defs`, so a renamed one and its `$ref`s agree.
  const { defs, ...rest } = canonicalErdSchemas();
  const { $defs, ...spelled } = spellSchema({ ...rest, $defs: defs }, aliases);
  return { ...spelled, defs: $defs };
}

function canonicalErdSchemas(): ErdSchemas {
  const root = props(toJsonSchema(ROOT_DEF_ERD));
  const list = (key: string, item: string): JsonSchema => {
    const { items: _items, ...base } = root[key] as JsonSchema;
    return { ...base, items: { $ref: `#/$defs/${item}` } };
  };
  const entity = withIdPattern(fragment(ERD_ENTITY_DEF));
  const { items: _ci, ...columnsBase } = props(entity).columns as JsonSchema;
  const relation = withProtocolRefPattern(fragment(ERD_RELATION_DEF));
  const relationProps = props(relation);
  const cardinality: JsonSchema = {
    enum: [...ERD_CARDINALITY_PAIRS],
    description: relationProps.cardinality?.description,
  };
  const end = (description: unknown): JsonSchema => ({
    anyOf: [
      {
        type: "string",
        pattern: ERD_END_PATTERN,
        description:
          "entity.column, or an entity alone (its header), by id or name",
      },
      { $ref: "#/$defs/erdEndObject" },
    ],
    ...(typeof description === "string" && { description }),
  });
  const relationObject: JsonSchema = {
    ...relation,
    properties: {
      ...relationProps,
      id: { ...relationProps.id, pattern: `^${ID_SOURCE}$` },
      from: end(relationProps.from?.description),
      to: end(relationProps.to?.description),
      cardinality,
      // A number or boolean label is read as written, as after the shorthand's colon.
      label: {
        anyOf: [relationProps.label, { type: "number" }, { type: "boolean" }],
      },
    },
  };
  const { from: _f, to: _t, ...shorthandProps } = props(relationObject);
  return {
    properties: {
      arrangement: { $ref: "#/$defs/rootErdArrangement" },
      center: { $ref: "#/$defs/rootErdCenter" },
      detail: { $ref: "#/$defs/rootErdDetail" },
      direction: { $ref: "#/$defs/rootErdDirection" },
      entities: { $ref: "#/$defs/rootErdEntities" },
      relations: { $ref: "#/$defs/rootErdRelations" },
      schemas: { $ref: "#/$defs/rootErdSchemas" },
      views: { $ref: "#/$defs/rootErdViews" },
    },
    defs: {
      rootErdArrangement: root.arrangement as JsonSchema,
      // An entity id or name (refine 1): no id pattern.
      rootErdCenter: root.center as JsonSchema,
      rootErdDetail: root.detail as JsonSchema,
      rootErdDirection: root.direction as JsonSchema,
      rootErdEntities: list("entities", "erdEntity"),
      rootErdRelations: list("relations", "erdRelationItem"),
      rootErdSchemas: list("schemas", "erdSchema"),
      rootErdViews: list("views", "erdEntity"),
      erdSchema: withIdPattern(fragment(ERD_SCHEMA_DEF)),
      // A table or a view (the same keys); `hints` only here.
      erdEntity: {
        ...entity,
        properties: {
          ...props(entity),
          hints: { $ref: "#/$defs/erdHints" },
          columns: { ...columnsBase, items: { $ref: "#/$defs/erdColumnItem" } },
        },
      },
      erdHints: fragment(ERD_HINTS_DEF),
      erdColumnItem: {
        anyOf: [
          {
            type: "string",
            pattern: COLUMN_SUGAR_PATTERN,
            description: "<name> [<type>] [pk] [fk] [nullable] [pii]",
          },
          { $ref: "#/$defs/erdColumn" },
        ],
      },
      erdColumn: fragment(ERD_COLUMN_DEF),
      erdEndObject: {
        type: "object",
        properties: {
          entity: {
            type: "string",
            minLength: 1,
            description: "An entity id or name.",
          },
          column: { type: "string", minLength: 1 },
        },
        required: ["entity"],
        additionalProperties: false,
      },
      erdRelationItem: {
        anyOf: [
          {
            type: "string",
            pattern: ERD_RELATION_PATTERN,
            description: "entity.column -> entity.column (many-one)",
          },
          {
            type: "object",
            minProperties: 1,
            maxProperties: 1,
            patternProperties: {
              [ERD_RELATION_PATTERN]: {
                anyOf: [
                  { type: "null" },
                  cardinality,
                  { $ref: "#/$defs/erdRelationShorthandValue" },
                ],
              },
            },
            additionalProperties: false,
          },
          { $ref: "#/$defs/erdRelationObject" },
        ],
      },
      erdRelationObject: relationObject,
      erdRelationShorthandValue: {
        type: "object",
        properties: shorthandProps,
        additionalProperties: false,
      },
    },
  };
}
// end DG-95
