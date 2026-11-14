import type { NodeProps } from "../../compat/flow";
import type { SeqPoint } from "../../spec/flow-spec/sequence";
import { FRAGMENT_TYPE_LABEL, type SeqFragmentNode } from "./sequence-data";

/** Depth of the pentagon tab's cut corner. */
const TAB_CUT = 7;

/** `[guard]` as UML writes it. */
export function guardText(title: string | undefined): string | undefined {
  return title ? `[${title}]` : undefined;
}

function Guard({
  anchor,
  origin,
  text,
}: {
  anchor: SeqPoint | undefined;
  origin: SeqPoint;
  text: string | undefined;
}) {
  if (!anchor || !text) return null;
  return (
    <span
      data-slot="seq-fragment-guard"
      className="absolute whitespace-nowrap rounded-xs bg-background px-0.5 text-caption text-foreground"
      style={{ left: anchor.x - origin.x, top: anchor.y - origin.y }}
    >
      {text}
    </span>
  );
}

/**
 * `seq/fragment` — a combined-fragment frame: the rectangle, the pentagon operator tab, the
 * first operand's `[guard]` and a dashed separator with its own `[guard]` per further operand
 * (`else` / `and`). Decorative geometry over the messages it frames, so it is not focusable;
 * its words are the group's accessible name.
 *
 * It stacks above the lifelines and activation bars and below notes and messages
 * (`SEQ_Z`): the frame is transparent and takes no pointer events, while the tab (card fill)
 * and the guards (the message labels' background token) are opaque, so no lifeline or bar
 * strikes through an operator or a guard.
 */
export function FragmentNode({ data }: NodeProps<SeqFragmentNode>) {
  const g = data.geometry;
  const origin = { x: g.rect.x, y: g.rect.y };
  const tab = {
    x: g.tab.x - origin.x,
    y: g.tab.y - origin.y,
    width: g.tab.width,
    height: g.tab.height,
  };
  const label = [
    `${data.type} fragment`,
    FRAGMENT_TYPE_LABEL[data.type],
    guardText(data.title),
    ...data.branches.map((branch) =>
      branch.title ? `then ${guardText(branch.title)}` : undefined,
    ),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div
      role="group"
      aria-label={label}
      data-slot="seq-fragment"
      data-type={data.type}
      data-depth={data.depth}
      className="pointer-events-none relative rounded-xs border border-border-strong bg-transparent"
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 overflow-visible"
        width={g.rect.width}
        height={g.rect.height}
      >
        <polygon
          data-slot="seq-fragment-tab"
          className="fill-card stroke-border-strong"
          strokeWidth={1}
          points={`${tab.x},${tab.y} ${tab.x + tab.width},${tab.y} ${tab.x + tab.width},${tab.y + tab.height - TAB_CUT} ${tab.x + tab.width - TAB_CUT},${tab.y + tab.height} ${tab.x},${tab.y + tab.height}`}
        />
        {g.separators.map((separator, index) => (
          <line
            key={index}
            data-slot="seq-fragment-separator"
            className="stroke-border-strong"
            strokeWidth={1}
            strokeDasharray="6 4"
            x1={0}
            x2={g.rect.width}
            y1={separator.y - origin.y}
            y2={separator.y - origin.y}
          />
        ))}
      </svg>
      <span
        data-slot="seq-fragment-operator"
        className="absolute flex items-center justify-center text-caption font-semibold text-foreground"
        style={{
          left: tab.x,
          top: tab.y,
          width: tab.width - TAB_CUT / 2,
          height: tab.height,
        }}
      >
        {data.type}
      </span>
      <Guard
        anchor={g.titleAnchor}
        origin={origin}
        text={guardText(data.title)}
      />
      {g.separators.map((separator, index) => (
        <Guard
          key={index}
          anchor={separator.titleAnchor}
          origin={origin}
          text={guardText(data.branches[index]?.title)}
        />
      ))}
    </div>
  );
}
