/**
 * DG-167: the whitepaper blocks, plain body directives that hold only text (the grammar is
 * `server/managed/document-references.mjs`): `:::callout`, `:::quote`, `:::features` with its
 * `:::feature` items, `:::steps`, `:::band`, `:::lead`, `:::cta` and `:::aside` (DG-253). One
 * drawing for the visual editor (its node views pass their editable body as `children`), the
 * preview, the published view, the paged view and the PDF (all through
 * `document-embeds-extension.tsx`).
 *
 * The shared contract with the page frame (`document-export/print.css`): the root of a band and
 * of a dark quote carries `data-print-bleed="band"` and sets `--atlas-band-fill` to its fill,
 * which it uses as its background; a whole-page band adds `data-print-page="true"`. Every root
 * has a stable `data-slot` (`atlas-callout`, `atlas-quote`, `atlas-features`, `atlas-feature`,
 * `atlas-steps`, `atlas-band`, `atlas-lead`, `atlas-cta`, `atlas-aside`). DG-253: an aside and a
 * margin callout are drawn in the text column (owner decision 2026-10-29: no margin track); a
 * margin callout is the callout with `data-placement="margin"`. Attribute values are drawn as
 * text (character references decoded); a cta's button is a link only for an http(s) address.
 */
import { useContext } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { WebBandFormContext } from "../document-web/web-band-form";
import { classifyLink } from "../../links/classify-link";
import {
  followAtlasLink,
  outsideLinkAttributes,
} from "../../links/link-navigation";
import {
  linkLayerActive,
  surfaceLinkKind,
} from "../../interaction/surface-link";
import { isHttpUrl } from "../../../server/managed/document-references.mjs";
import iconIndex from "../../icons/icon-index";
import {
  BLOCK_ICON_SET,
  ILLUSTRATION_ICON_SET,
} from "../../icons/illustration-icon-set";
import { LUCIDE_ICONS, LucideByName } from "../../icons/lucide-map";
import type { IconIndex } from "../../icons/register-packs";
import { decodeValue } from "../document-embeds";
import {
  FigureDisplayContext,
  useFigureDisplay,
} from "../figures/figure-display";
import { schemeAttributes } from "../../themes/app-theme";
// The look lives in `whitepaper-blocks.css`, loaded once by `src/index.css` (app and viewer).

export const WHITEPAPER_BLOCKS = [
  "callout",
  "quote",
  "features",
  "feature",
  "steps",
  "band",
  "lead",
  "cta",
  "aside",
] as const;
export type WhitepaperBlockName = (typeof WHITEPAPER_BLOCKS)[number];

export function isWhitepaperBlock(name: string): name is WhitepaperBlockName {
  return (WHITEPAPER_BLOCKS as readonly string[]).includes(name);
}

export const WHITEPAPER_LABELS = {
  names: {
    callout: "Callout",
    quote: "Quote",
    features: "Feature grid",
    feature: "Feature",
    steps: "Numbered steps",
    band: "Band",
    lead: "Lead paragraph",
    cta: "Call to action",
    aside: "Aside",
  } satisfies Record<WhitepaperBlockName, string>,
  missingIcon: "Icon not found",
} as const;

/** The fill of a dark band (a design may set `--atlas-design-navy`). */
export const BAND_FILL_DARK =
  "var(--atlas-design-navy, var(--atlas-brand-navy))";
/** The fill of a teal band, the sample whitepaper's full-page figure band. */
export const BAND_FILL_TEAL =
  "var(--atlas-design-teal-band, var(--atlas-brand-teal))";
/** The fill of a light band: a green tint of the light theme's card. */
export const BAND_FILL_LIGHT =
  "var(--atlas-design-band-light, color-mix(in oklab, var(--primary) 7%, var(--card)))";

const ICON_INDEX = iconIndex as IconIndex;

/** The missing-icon mark: a name that is no icon of the block icon set. */
function MissingIcon() {
  return (
    <span
      data-slot="atlas-wp-icon"
      className="atlas-wp-icon atlas-wp-icon--missing"
      role="img"
      aria-label={WHITEPAPER_LABELS.missingIcon}
    />
  );
}

/**
 * An icon of the pack's illustration set (`<set>/<slug>`), its light artwork and its dark-surface
 * twin; under a pack without that set a base line icon (`lucide/<name>`, DG-356), drawn in the
 * block's text colour.
 */
export function WhitepaperIcon({ icon }: { icon: string | undefined }) {
  if (!icon) return null;
  if (!ILLUSTRATION_ICON_SET) {
    const name = icon.startsWith(`${BLOCK_ICON_SET}/`)
      ? icon.slice(BLOCK_ICON_SET.length + 1)
      : undefined;
    if (!name || !Object.hasOwn(LUCIDE_ICONS, name)) return <MissingIcon />;
    return (
      <span
        data-slot="atlas-wp-icon"
        className="atlas-wp-icon atlas-wp-icon--line"
        aria-hidden
      >
        <LucideByName name={name} size="100%" />
      </span>
    );
  }
  const entry = Object.hasOwn(ICON_INDEX, icon) ? ICON_INDEX[icon] : undefined;
  if (!entry || entry.pack !== ILLUSTRATION_ICON_SET) return <MissingIcon />;
  const dark = entry.path.replace(/\/([^/]+)$/, "/dark/$1");
  return (
    <span data-slot="atlas-wp-icon" className="atlas-wp-icon" aria-hidden>
      <img
        className="atlas-wp-icon__light"
        src={entry.path}
        alt=""
        decoding="async"
        draggable={false}
      />
      <img
        className="atlas-wp-icon__dark"
        src={dark}
        alt=""
        decoding="async"
        draggable={false}
      />
    </span>
  );
}

/** The bleed attributes of a band-like root: its fill and the page frame's marks. */
/**
 * The figures inside a dark surface (a dark band or quote) are drawn for that surface: an
 * illustration keeps its paper shapes and draws its free-standing text in paper, as the sample
 * whitepaper draws a figure on its teal page (owner finding 2026-10-19).
 */
function DarkFigures({ children }: { children: ReactNode }) {
  const display = useFigureDisplay();
  return (
    <FigureDisplayContext.Provider value={{ ...display, surface: "dark" }}>
      {children}
    </FigureDisplayContext.Provider>
  );
}

function bleed(fill: string, page = false) {
  return {
    "data-print-bleed": "band",
    ...(page ? { "data-print-page": "true" } : {}),
    style: { "--atlas-band-fill": fill } as CSSProperties,
  };
}

export interface WhitepaperBlockProps {
  name: WhitepaperBlockName;
  /** The directive's attributes as written. */
  attributes: Record<string, string>;
  /** The block's drawn body (in the editor, its editable content). */
  children?: ReactNode;
  /** In the editor: a cta's button is never a live link there. */
  editing?: boolean;
  /**
   * Whether the values are as written (character references undecoded: the body grammar's
   * attributes) or already decoded (the visual editor's, read by the Markdown parser).
   */
  decode?: boolean;
}

/** Draws one whitepaper block around its body. */
export function WhitepaperBlock({
  name,
  attributes: a,
  children,
  editing = false,
  decode = true,
}: WhitepaperBlockProps) {
  // DG-376: a band the Web view draws as a tinted section is in the page's own scheme.
  const tinted = useContext(WebBandFormContext) === "tinted";
  const text = (value: string | undefined): string =>
    value === undefined ? "" : (decode ? decodeValue(value) : value).trim();
  // DG-179 `size`: small | large is written as `data-size`; normal (the default) writes nothing.
  const size =
    a.size === "small" || a.size === "large" ? { "data-size": a.size } : {};
  switch (name) {
    case "callout": {
      const tone = ["teal", "green", "navy"].includes(a.tone ?? "")
        ? a.tone
        : "teal";
      return (
        <aside
          data-slot="atlas-callout"
          data-tone={tone}
          data-placement={a.placement === "margin" ? "margin" : undefined}
          {...size}
          className="atlas-wp atlas-callout"
        >
          <WhitepaperIcon icon={a.icon} />
          <div className="atlas-callout__text">{children}</div>
        </aside>
      );
    }
    // DG-253: a side note, drawn in the text column.
    case "aside":
      return (
        <aside
          data-slot="atlas-aside"
          data-tone={
            a.tone === "light" || a.tone === "dark" ? a.tone : undefined
          }
          {...size}
          className="atlas-wp atlas-aside"
        >
          {children}
        </aside>
      );
    case "quote": {
      const dark = a.tone === "dark";
      const by = text(a.by);
      const role = text(a.role);
      return (
        <figure
          data-slot="atlas-quote"
          data-tone={dark ? "dark" : "light"}
          {...size}
          className={`atlas-wp atlas-quote${dark ? " atlas-wp--on-dark" : ""}`}
          {...(dark ? schemeAttributes("dark") : {})}
          {...(dark ? bleed(BAND_FILL_DARK) : {})}
        >
          <span className="atlas-quote__mark" aria-hidden>
            {"“"}
          </span>
          <blockquote className="atlas-quote__text">
            {dark ? <DarkFigures>{children}</DarkFigures> : children}
          </blockquote>
          {by || role ? (
            <figcaption className="atlas-quote__by">
              {by ? <strong>{by}</strong> : null}
              {role ? <span className="atlas-quote__role">{role}</span> : null}
            </figcaption>
          ) : null}
        </figure>
      );
    }
    case "features": {
      const layout = a.layout === "list" ? "list" : "grid";
      const columns =
        a.columns === "1" || a.columns === "2"
          ? a.columns
          : layout === "list"
            ? "1"
            : "2";
      return (
        <div
          data-slot="atlas-features"
          data-layout={layout}
          data-columns={columns}
          {...size}
          className="atlas-wp atlas-features"
        >
          {children}
        </div>
      );
    }
    case "feature":
      return (
        <div data-slot="atlas-feature" className="atlas-wp atlas-feature">
          <WhitepaperIcon icon={a.icon} />
          <div className="atlas-feature__body">
            {text(a.title) ? (
              <strong className="atlas-feature__title">{text(a.title)}</strong>
            ) : null}
            {children}
          </div>
        </div>
      );
    case "steps":
      return (
        <div
          data-slot="atlas-steps"
          data-columns={a.columns === "2" ? "2" : "1"}
          {...size}
          className="atlas-wp atlas-steps"
        >
          {children}
        </div>
      );
    case "band": {
      const light = a.tone === "light";
      const teal = a.tone === "teal";
      const page = a.page === "true";
      if (tinted)
        return (
          <section
            data-slot="atlas-band"
            data-tone={light ? "light" : teal ? "teal" : "dark"}
            data-form="tinted"
            {...size}
            className="atlas-wp atlas-band"
            style={
              {
                "--atlas-band-fill": light
                  ? BAND_FILL_LIGHT
                  : teal
                    ? BAND_FILL_TEAL
                    : BAND_FILL_DARK,
              } as CSSProperties
            }
          >
            {children}
          </section>
        );
      return (
        <section
          data-slot="atlas-band"
          data-tone={light ? "light" : teal ? "teal" : "dark"}
          {...size}
          className={`atlas-wp atlas-band ${light ? "atlas-wp--on-light" : "atlas-wp--on-dark"}`}
          {...schemeAttributes(light ? "light" : "dark")}
          {...bleed(
            light ? BAND_FILL_LIGHT : teal ? BAND_FILL_TEAL : BAND_FILL_DARK,
            page,
          )}
        >
          {light ? children : <DarkFigures>{children}</DarkFigures>}
        </section>
      );
    }
    case "lead":
      return (
        <div data-slot="atlas-lead" {...size} className="atlas-wp atlas-lead">
          {children}
        </div>
      );
    case "cta": {
      const title = text(a.title);
      const label = text(a.label);
      const href = text(a.href);
      const live = !editing && isHttpUrl(href);
      return (
        <aside
          data-slot="atlas-cta"
          className="atlas-wp atlas-cta atlas-wp--on-dark"
          {...schemeAttributes("dark")}
        >
          {title ? <strong className="atlas-cta__title">{title}</strong> : null}
          <div className="atlas-cta__body">{children}</div>
          {label ? (
            live ? (
              // DG-283: in Atlas, an Atlas address opens its Atlas tab in this window, any other
              // a browser tab; the button keeps its look (no link icon or card on a button). An
              // export or render without the link layer keeps the browser tab, as before.
              <a
                className="atlas-cta__button"
                href={href}
                {...(linkLayerActive() && surfaceLinkKind(href) === "atlas"
                  ? {
                      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
                        followAtlasLink(
                          event,
                          classifyLink(href, window.location),
                        );
                      },
                    }
                  : outsideLinkAttributes)}
              >
                {label}
              </a>
            ) : (
              <span className="atlas-cta__button">{label}</span>
            )
          ) : null}
        </aside>
      );
    }
  }
}
