/**
 * Provenance. Adapted from the owner's copy-own brand-ui registry block `data-model-viewer-01`
 * (source: elabs-components/registry/blocks/data-model-viewer-01/table-node.tsx and model.ts,
 * brand-ui repo HEAD 0a51fa69, MIT, same owner).
 *
 * What changed: the block sizes its table with flow layout (`w-64`, `px-3 py-2`, truncating
 * flex rows); here every box comes from the layout family's `geometry` (DG-95 erd-layout.ts)
 * and is placed absolutely, in node-local space, with the text exactly as the family fitted
 * it. The block's per-column anchors, `detail` prop, highlight and dim props are gone (the
 * family decides the rows; ends are drawn from routes, handles are invisible `out`/`in`).
 * Kept: the look, the key glyph with a screen-reader word, the PII glyph with a word, the
 * nullable `?` with a title, the schema accent strip, and de-emphasis never by opacity.
 * Added: synthetic-key styling, model hint chips, the footer, the focus ring from the process
 * nodes.
 */
import { Eye, KeyRound, Link2, ShieldAlert, Table2 } from "lucide-react";
import { cn } from "@elabs-ai/components-ui";
import {
  FLOW_HANDLE_ANCHOR_CLASS,
  Handle,
  Position,
  type NodeProps,
} from "../../compat/flow";
import { ERD_PORTS } from "../../spec/flow-spec/erd";
import type { ErdRowGeometry } from "../../spec/flow-spec/erd-layout";
import { local } from "../marketecture/marketecture-data";
import { Frame, FrameToggle } from "../frame-slot";
import { Glyph, Line, type Origin } from "./erd-text";
import {
  NO_SCHEMA_ACCENT,
  keyWord,
  splitNullable,
  type ErdEntityNode,
  type ErdEntityNodeData,
} from "./erd-data";

/** Invisible anchors: React Flow creates an edge only between two handles; the edge draws its own route. */
const HIDDEN = `!h-0 !w-0 !min-w-0 !min-h-0 !border-0 !bg-transparent opacity-0 ${FLOW_HANDLE_ANCHOR_CLASS}`;

/**
 * DG-244: the key glyphs are neutral ink, no hue: the icon shape (key, link) and the spoken word
 * (`keyWord`) say which key it is. The PII shield is neutral too; its shape and "personal data" say it.
 */
const KEY_GLYPH = {
  pk: { Icon: KeyRound, className: "text-muted-foreground" },
  fk: { Icon: Link2, className: "text-muted-foreground" },
} as const;

const PORT_POSITION = { left: Position.Left, right: Position.Right } as const;

function Row({
  row,
  data,
  origin,
}: {
  row: ErdRowGeometry;
  data: ErdEntityNodeData;
  origin: Origin;
}) {
  const column = data.columns.find((c) => c.name === row.column);
  const key = column ? keyWord(column) : undefined;
  const glyphs = [
    ...(column?.pk ? [KEY_GLYPH.pk] : []),
    ...(column?.fk ? [KEY_GLYPH.fk] : []),
  ];
  const type = row.type;
  // `type.text` is final and carries the "?" when nullable (also after shortening); a "?" is
  // styled only when it is really in the text, and never appended.
  const { base: typeText, nullable } = splitNullable(
    type?.text ?? "",
    Boolean(column?.nullable),
  );
  return (
    <li
      data-slot="erd-row"
      data-column={row.column}
      title={column?.description}
      className="contents"
    >
      {row.key && glyphs.length > 0 && key ? (
        <Glyph box={row.key} origin={origin} slot="erd-key">
          {glyphs.map(({ Icon, className }, index) => (
            <Icon
              key={index}
              aria-hidden="true"
              className={cn("size-3.5 shrink-0", className)}
            />
          ))}
          <span className="sr-only">{key}</span>
        </Glyph>
      ) : null}
      <Line
        text={row.name}
        origin={origin}
        slot="erd-name"
        // DG-95 E5: the family measures a column name in the proportional meta face, regular
        // weight (`ERD_TEXT_CLASS.name`); drawn in mono or bold it overran its box and was
        // clipped. A primary key is said by its glyph and word, not by weight.
        className="text-foreground"
      />
      {row.pii ? (
        <Glyph box={row.pii} origin={origin} slot="erd-pii">
          <ShieldAlert
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
          />
          <span className="sr-only">personal data</span>
        </Glyph>
      ) : null}
      {type ? (
        <Line
          text={type}
          origin={origin}
          align="end"
          slot="erd-type"
          className="font-mono text-muted-foreground"
        >
          {typeText}
          {nullable ? (
            <>
              <span title="nullable" aria-hidden="true">
                ?
              </span>
              <span className="sr-only">nullable</span>
            </>
          ) : null}
        </Line>
      ) : null}
    </li>
  );
}

/**
 * `erd/entity` — one table or view as a card filling `geometry.rect`: an accent strip coloured
 * by schema, a header (kind icon, title, subtitle, model hint chips), one row per shown column
 * (key glyph, name, PII glyph, type) and an optional footer. A synthetic-key table has a dashed
 * border besides its chip. Tokens only, so light and dark both read.
 *
 * The accessible name is the node object's `ariaLabel` (`entityAriaLabel`); the rows keep their
 * own words ("primary key", "personal data", "nullable"), so no meaning rests on colour or
 * glyph alone. Handles are invisible and not connectable. No motion of its own.
 */
/**
 * The invisible, non-connectable `out` and `in` handles React Flow creates the relation edges
 * from (the relation renderer draws from the route, never from them).
 */
function EntityPorts() {
  return (
    <>
      <Handle
        id="out"
        type="source"
        position={PORT_POSITION[ERD_PORTS.out.side]}
        isConnectable={false}
        className={HIDDEN}
      />
      <Handle
        id="in"
        type="target"
        position={PORT_POSITION[ERD_PORTS.in.side]}
        isConnectable={false}
        className={HIDDEN}
      />
    </>
  );
}

export function EntityNode({ id, data, selected }: NodeProps<ErdEntityNode>) {
  const g = data.geometry;
  // DG-95 E5: before its first layout an entity has no geometry (state/erd-graph.ts) and is
  // staged invisible, but React Flow creates its edges from the handles right away; draw them alone.
  if (!g) return <EntityPorts />;
  const origin = { x: g.rect.x, y: g.rect.y };
  const KindIcon = data.entityType === "view" ? Eye : Table2;
  const synthetic = Boolean(data.hints?.syntheticKey);
  return (
    <div
      data-slot="erd-entity"
      data-entity-type={data.entityType}
      data-synthetic-key={synthetic || undefined}
      className={cn(
        "relative overflow-hidden rounded-lg bg-flow-node text-flow-node-foreground shadow-sm",
        selected && "ring-2 ring-ring",
        "[[data-id]:focus-visible_&]:focus-ring-static",
      )}
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      {/* The border is an overlay so the absolute boxes below measure from the card's outer edge. */}
      <div
        data-slot="erd-border"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 z-10 rounded-lg border",
          synthetic ? "border-dashed border-border-strong" : "border-border",
        )}
      />
      <EntityPorts />
      <div
        data-slot="erd-accent"
        aria-hidden="true"
        className="absolute"
        style={{
          ...local(g.accent, origin),
          backgroundColor: data.accent ?? NO_SCHEMA_ACCENT,
        }}
      />
      <div
        data-slot="erd-header"
        className="absolute border-b border-border bg-surface-muted"
        style={local(g.header, origin)}
      />
      <Glyph box={g.icon} origin={origin} slot="erd-icon">
        <KindIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      </Glyph>
      <Line
        text={g.title}
        origin={origin}
        slot="erd-title"
        className="font-semibold text-foreground"
      />
      {g.subtitle ? (
        <Line
          text={g.subtitle}
          origin={origin}
          slot="erd-subtitle"
          className="text-muted-foreground"
        />
      ) : null}
      {g.hints.map((chip) => (
        <div
          key={chip.hint}
          data-slot="erd-hint"
          data-hint={chip.hint}
          className="absolute rounded-xs border border-border-strong bg-card"
          style={local(chip.rect, origin)}
        />
      ))}
      {g.hints.map((chip) => (
        <Line
          key={chip.hint}
          text={chip.text}
          origin={origin}
          slot="erd-hint-text"
          align="center"
          className="text-foreground"
        />
      ))}
      {g.rows.length > 0 ? (
        <ul
          aria-label={`Columns of ${data.title}`}
          data-slot="erd-rows"
          className="contents"
        >
          {g.rows.map((row) => (
            <Row key={row.column} row={row} data={data} origin={origin} />
          ))}
        </ul>
      ) : null}
      {g.footer ? (
        <>
          <div
            data-slot="erd-footer-rule"
            aria-hidden="true"
            className="absolute border-t border-border"
            style={{
              left: 0,
              width: g.rect.width,
              top: g.footer.rect.y - origin.y,
              height: 0,
            }}
          />
          <Line
            text={g.footer.text}
            origin={origin}
            slot="erd-footer"
            className="text-muted-foreground"
          />
        </>
      ) : null}
      {g.toggle ? (
        // DG-116: the referenced diagram expands in a frame below the last row.
        <div className="absolute z-20 flex" style={local(g.toggle, origin)}>
          <FrameToggle
            id={id}
            title={data.title}
            expanded={Boolean(data.frame)}
            className="size-5 p-0"
          />
        </div>
      ) : null}
      {g.frame && data.frame ? (
        <div className="absolute z-20" style={local(g.frame, origin)}>
          <Frame frame={data.frame} title={data.title} />
        </div>
      ) : null}
    </div>
  );
}
