/**
 * Provenance. The schema accent idea (a categorical chart token per schema, the schema also
 * written out) comes from the owner's copy-own brand-ui registry block `data-model-viewer-01`
 * (source: elabs-components/registry/blocks/data-model-viewer-01/table-node.tsx, brand-ui repo
 * HEAD 0a51fa69, MIT, same owner). The block has no schema frame; this one is new for Atlas.
 * DG-244 made the accent one neutral, the same for every schema.
 */
import type { NodeProps } from "../../compat/flow";
import { local } from "../marketecture/marketecture-data";
import { SCHEMA_ACCENT, type ErdSchemaNode } from "./erd-data";
import { Line } from "./erd-text";

/**
 * `erd/schema` — a schema as a frame behind its entities: a quiet tint, a rule, and a header
 * strip with the neutral schema accent along its top edge and its title. A backdrop: not a tab
 * stop and no ARIA of its own (`ERD_NODE_DEFAULTS.schema`); the schema reaches assistive
 * technology through each entity's name ("Table customers in schema sales, ..."). Only the header
 * strip takes the pointer (DG-286), so a right-click on it opens the schema's menu; the band
 * behind the tables stays inert.
 */
export function SchemaNode({ data }: NodeProps<ErdSchemaNode>) {
  const g = data.geometry;
  if (!g) return null;
  const origin = { x: g.rect.x, y: g.rect.y };
  return (
    <div
      className="pointer-events-none relative"
      data-slot="erd-schema"
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      <div
        data-slot="erd-schema-band"
        className="absolute inset-0 rounded-lg border border-border-strong bg-foreground/[0.04]"
      />
      <div
        data-slot="erd-schema-header"
        className="pointer-events-auto absolute rounded-t-lg border-b border-border-strong bg-foreground/[0.08]"
        style={local(g.header, origin)}
      />
      <div
        data-slot="erd-schema-accent"
        aria-hidden="true"
        className="absolute h-1 rounded-t-lg"
        style={{
          ...local(g.header, origin),
          height: 4,
          backgroundColor: SCHEMA_ACCENT,
        }}
      />
      <Line
        text={g.title}
        origin={origin}
        slot="erd-schema-title"
        className="font-semibold text-foreground"
      />
    </div>
  );
}
