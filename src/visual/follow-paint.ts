import type { ResolvedStyle, StyleProfile } from "../style/types";
import type { ZoneFill } from "../nodes/zone-variants";

/**
 * DG-599: the visual lens under a theme-following profile paints a content theme's `diagram`
 * roles where that theme departs from corporate, as the marketecture already does (DG-324,
 * `marketecturePaint`): the lane's fill (`zone`), its title and a box's caption (`muted`), a
 * filled box (`other`) and its text (`typography`), the canvas ground and the flow label's matte
 * on it (`ground`). Edges, borders and pills take no role, as in the marketecture.
 *
 * Each class replaces one token class the drawing used before and reads
 * `var(--atlas-delta-diagram-<role>, <that class's own token>)`. The departure property exists
 * only on a content root whose theme departs from corporate (`src/themes/content-root.mjs`), so
 * under corporate every class computes exactly the colour of the class it replaces, in light and
 * dark. The `color:` hint keeps the class merge (`cn`) reading each as a colour, so it replaces
 * the token class and nothing else.
 *
 * `null`, and so today's classes, for a fixed profile (it paints its own colours) and on a dark
 * canvas (DG-416: its root maps the tokens to the diagram roles and takes no departure). The
 * ground and the label matte follow only on the default canvas: a frameless one (DG-468) keeps
 * its transparent ground. The literal class strings below are what Tailwind generates from.
 */
export interface VisualFollowClasses {
  /** The lane panel's fill, for `bg-surface-muted`. */
  lane: string;
  /** The lane title and a box's caption, for `text-muted-foreground`. */
  muted: string;
  /** A box's text, inherited before. */
  boxText: string;
  /** A filled box's fill, for its owner's rung; none for a SaaS box, whose hatch drops the fill. */
  boxFill: (rung: ZoneFill | null) => string | undefined;
  /** The canvas ground and the flow label's matte, for `bg-canvas`; absent off the default canvas. */
  ground?: string;
}

const BOX_FILL: Record<ZoneFill, string> = {
  canvas: "bg-[color:var(--atlas-delta-diagram-other,var(--color-background))]",
  muted:
    "bg-[color:var(--atlas-delta-diagram-other,var(--color-surface-muted))]",
  raised: "bg-[color:var(--atlas-delta-diagram-other,var(--color-card))]",
};

const FOLLOWING = {
  lane: "bg-[color:var(--atlas-delta-diagram-zone,var(--color-surface-muted))]",
  muted:
    "text-[color:var(--atlas-delta-diagram-muted,var(--color-muted-foreground))]",
  boxText: "text-[color:var(--atlas-delta-diagram-typography,currentColor)]",
  boxFill: (rung: ZoneFill | null) =>
    rung === null ? undefined : BOX_FILL[rung],
} as const;

const GROUND =
  "bg-[color:var(--atlas-delta-diagram-ground,var(--color-canvas))]";

export function visualFollowClasses(
  profile: StyleProfile,
  canvas: ResolvedStyle["canvas"],
): VisualFollowClasses | null {
  if (!profile.ground.followTheme || canvas === "dark") return null;
  return canvas === undefined ? { ...FOLLOWING, ground: GROUND } : FOLLOWING;
}
