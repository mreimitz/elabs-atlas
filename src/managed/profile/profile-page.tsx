/**
 * DG-260: the profile page shell, shared by every profile kind (a project's now, a product's with
 * DG-256; RS-23 concept board, "The Project page"): a header (a large logo, the name with its kind
 * badge, the summary, a quiet meta line and a progress line such as a project's stage, with the
 * page's actions grouped at its right end), the tab row with counts and, while Edit is on, the
 * Form/Source switch at its end, and the chosen tab's body. The kind supplies every piece; the
 * shell only lays them out. The breadcrumb is the top bar's (the folder trail and the name), so
 * the header does not repeat it.
 *
 * Phone (≤ 480 px): the logo sits above the name, the actions below the meta line, the tab row
 * wraps; nothing scrolls sideways.
 *
 * DG-311 (owner review 2026-11-02, "a document with a margin"): a product page is read like a
 * document, so the frame also comes in the document Web view's width (`width="document"`: the
 * same column, gutter and measure as `web-grid.css`), the header in a stacked layout (a small
 * mark above the name, the lead and the byline, as a document's hero), and a section's heading
 * as an eyebrow (`ProfileSection variant="eyebrow"`).
 */
import { useId, type ReactNode } from "react";
import {
  Heading,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { ProfileEditorToggle } from "./profile-editor-toggle";

export interface ProfileTab {
  id: string;
  label: string;
  /** Shown after the label; none for a tab that does not count. */
  count: number | null;
  content: ReactNode;
}

export interface ProfilePageShellProps {
  /** The profile kind, for tests and styles (`data-profile-kind`). */
  kind: string;
  /** The page's accessible name ("Project Atlas"). */
  label: string;
  /** The tab row's accessible name. */
  tabsLabel: string;
  logo: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  summary?: ReactNode;
  meta?: ReactNode;
  /** Below the meta line: where the profile stands (a project's stage). */
  progress?: ReactNode;
  /** The header's actions, grouped at its right end (Follow, a menu of the owner's actions). */
  actions?: ReactNode;
  /** A line above the tabs (a file the page cannot read, a refused write). */
  notice?: ReactNode;
  tabs: readonly ProfileTab[];
  tab: string;
  onTab: (id: string) => void;
  /** Show the Form/Source switch (Edit is on). */
  toggle: boolean;
  /** The page is the Form. */
  form: boolean;
}

/** The logo tile's look, for a kind whose tile is itself a control (a product's icon menu). */
export const PROFILE_LOGO_TILE =
  "flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-card shadow-xs sm:size-24";

/**
 * DG-311: the stacked header's mark, a 3 rem box at the left of the name with no frame of its own
 * (a document's hero draws no tile; the logo or glyph stands on the page), also for a control in
 * its place.
 */
export const PROFILE_LOGO_MARK =
  "relative flex h-12 min-w-12 max-w-48 shrink-0 items-center justify-center rounded-lg";

/**
 * The page's scroll area and its centred container, shared by every profile kind (DG-311: the
 * product page keeps no frame of its own).
 */
export function ProfilePageFrame({
  kind,
  label,
  form,
  slot = "profile-page",
  width = "wide",
  busy,
  children,
}: {
  kind: string;
  label: string | undefined;
  form: boolean;
  slot?: string;
  /**
   * DG-311: `document` is the document Web view's column (its width, gutter and measure come
   * from `web-grid.css`); `wide` the 72 rem container of a project's page.
   */
  width?: "wide" | "document";
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <article
      aria-label={label}
      aria-busy={busy || undefined}
      data-slot={slot}
      data-profile-kind={kind}
      data-profile-form={form || undefined}
      className="h-full min-h-0 w-full min-w-0 overflow-y-auto overscroll-contain bg-background"
    >
      <div
        data-slot="profile-column"
        data-width={width}
        className={cn(
          "flex w-full min-w-0 flex-col gap-6",
          width === "wide" && "mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8",
        )}
      >
        {children}
      </div>
    </article>
  );
}

export interface ProfileHeaderProps {
  /** Drawn inside the logo tile; with `logoTile` false, drawn as it is (it brings the tile). */
  logo: ReactNode;
  logoTile?: boolean;
  /**
   * DG-311: `stacked` draws the mark at the left of the name, then the summary, the meta line and
   * the actions under them in one column (a document's hero); `beside` the tile at the left of
   * them all.
   */
  layout?: "beside" | "stacked";
  title: ReactNode;
  badge?: ReactNode;
  summary?: ReactNode;
  meta?: ReactNode;
  progress?: ReactNode;
  actions?: ReactNode;
}

/** The header: the logo tile, the name with its kind badge, the summary, meta and progress. */
export function ProfileHeader({
  logo,
  logoTile = true,
  layout = "beside",
  title,
  badge,
  summary,
  meta,
  progress,
  actions,
}: ProfileHeaderProps) {
  if (layout === "stacked")
    return (
      <header
        data-slot="profile-header"
        data-layout="stacked"
        className="flex min-w-0 flex-col items-start gap-3"
      >
        <div className="flex min-w-0 max-w-full items-center gap-4">
          {logoTile ? (
            <div data-slot="profile-logo-tile" className={PROFILE_LOGO_MARK}>
              {logo}
            </div>
          ) : (
            logo
          )}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
            {title}
            {badge}
          </div>
        </div>
        {summary}
        {meta}
        {progress ? <div className="min-w-0">{progress}</div> : null}
        {actions ? (
          <div
            data-slot="profile-actions"
            className="flex min-w-0 flex-wrap items-center gap-2"
          >
            {actions}
          </div>
        ) : null}
      </header>
    );
  return (
    <header
      data-slot="profile-header"
      data-layout="beside"
      className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:gap-6"
    >
      {logoTile ? (
        <div data-slot="profile-logo-tile" className={PROFILE_LOGO_TILE}>
          {logo}
        </div>
      ) : (
        logo
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
              {title}
              {badge}
            </div>
            {summary}
            {meta}
          </div>
          {actions ? (
            <div
              data-slot="profile-actions"
              className="flex shrink-0 flex-wrap items-center gap-2"
            >
              {actions}
            </div>
          ) : null}
        </div>
        {progress ? <div className="mt-2 min-w-0">{progress}</div> : null}
      </div>
    </header>
  );
}

export function ProfilePageShell({
  kind,
  label,
  tabsLabel,
  logo,
  title,
  badge,
  summary,
  meta,
  progress,
  actions,
  notice,
  tabs,
  tab,
  onTab,
  toggle,
  form,
}: ProfilePageShellProps) {
  return (
    <ProfilePageFrame kind={kind} label={label} form={form}>
      <ProfileHeader
        logo={logo}
        title={title}
        badge={badge}
        summary={summary}
        meta={meta}
        progress={progress}
        actions={actions}
      />
      {notice}
      <Tabs
        value={tab}
        onValueChange={onTab}
        className="flex min-w-0 flex-col gap-6"
      >
        <div className="flex min-w-0 flex-wrap items-end gap-2 border-b border-border">
          <TabsList
            aria-label={tabsLabel}
            className="h-auto min-w-0 flex-wrap justify-start"
          >
            {tabs.map(({ id, label: name, count }) => (
              <TabsTrigger key={id} value={id} data-profile-tab={id}>
                {name}
                {count !== null ? (
                  <span className="ms-1.5 text-muted-foreground tabular-nums">
                    {count}
                  </span>
                ) : null}
              </TabsTrigger>
            ))}
          </TabsList>
          {toggle ? (
            <div className={cn("ms-auto flex shrink-0 items-center")}>
              <ProfileEditorToggle />
            </div>
          ) : null}
        </div>
        {tabs.map(({ id, content }) => (
          <TabsContent key={id} value={id} className="min-w-0">
            {content}
          </TabsContent>
        ))}
      </Tabs>
    </ProfilePageFrame>
  );
}

/**
 * A titled section of a profile page's Form (Links, About, Products, …): a heading in the page's
 * type scale, an optional action at its end, and the fields below. No card around it: the page is
 * the surface.
 *
 * DG-311: `variant="eyebrow"` names the section with a small capital label in the brand's text
 * colour (a document hero's eyebrow), the actions at its right end, for a part of a page that is
 * read like a document (a product's illustration, documentation, pictures); the heading stays a
 * level-2 heading for a screen reader. `hidden` keeps the heading for the reader alone (the
 * documentation's title is its own first line).
 */
export function ProfileSection({
  title,
  action,
  description,
  children,
  slot,
  variant = "subtitle",
  hidden = false,
  ...rest
}: {
  title: string;
  action?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  slot?: string;
  variant?: "subtitle" | "eyebrow";
  hidden?: boolean;
  [data: `data-${string}`]: string | undefined;
}) {
  const id = useId();
  const eyebrow = variant === "eyebrow";
  return (
    <section
      aria-labelledby={id}
      data-slot={slot ?? "profile-section"}
      data-variant={eyebrow ? "eyebrow" : undefined}
      className={cn("flex min-w-0 flex-col", eyebrow ? "gap-2" : "gap-3")}
      {...rest}
    >
      {eyebrow ? (
        <div
          className={cn(
            "flex min-h-6 min-w-0 flex-wrap items-center gap-x-4 gap-y-1",
            hidden && !action && "sr-only",
          )}
        >
          <h2
            id={id}
            className={cn(
              "m-0 min-w-0 text-eyebrow font-semibold tracking-wide text-primary-text uppercase break-words",
              hidden && "sr-only",
            )}
          >
            {title}
          </h2>
          {action ? (
            <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
              {action}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex min-w-0 items-baseline gap-3">
          <Heading
            id={id}
            level={2}
            size="subtitle"
            className="min-w-0 flex-1 truncate"
          >
            {title}
          </Heading>
          {action}
        </div>
      )}
      {description}
      {children}
    </section>
  );
}

/**
 * DG-311: a margin's facts (a product's facts, the catalog entry): a label column as wide as its
 * longest label and the value beside it, in one `<dl>`; a long value wraps anywhere. A project's
 * details may draw the same.
 */
/**
 * DG-311, shared by the product and project pages ("a document with a margin"): a control's
 * height on a phone is a 44 px target (owner review 2026-11-02, M14); a text-only action sits
 * in the line; a field typed in place has no box and no border, the focus ring alone shows it,
 * and the page's type rules (`web-grid.css`, by `data-part`) give it its size; a part not set
 * is one quiet row of the text column (a 16 px kind icon, its name, Choose…).
 */
export const PROFILE_PHONE_TARGET = "max-sm:min-h-11";
export const PROFILE_TEXT_ACTION = "h-auto p-0";
/** DG-311: a field in the margin's grid: a hairline under it, the brand colour while it has focus. */
export const PROFILE_UNDERLINE_FIELD =
  "h-auto min-h-0 w-full rounded-none border-0 border-b border-[color:var(--rule-strong)] bg-transparent px-0 py-0.5 shadow-none focus-visible:border-primary focus-visible:ring-0 focus-visible:ring-offset-0";
export const PROFILE_INLINE_FIELD =
  "h-auto min-h-0 w-full rounded-sm border-0 bg-transparent px-0 py-0 shadow-none focus-visible:ring-offset-0";
export const PROFILE_EMPTY_ROW =
  "flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule py-2";
export const PROFILE_EMPTY_ROW_ICON = "size-4 shrink-0 text-muted-foreground";
export const PROFILE_EMPTY_ROW_LABEL =
  "min-w-0 flex-1 text-body text-muted-foreground";
export const PROFILE_ROW_ACTIONS =
  "flex shrink-0 flex-wrap items-center justify-end gap-1";

/**
 * The page's two columns (owner review 2026-11-03): from 58 rem of the page's width, the text
 * column with the header at its top, and the margin beside it from the title's line down. Below
 * 58 rem the margin follows the text.
 */
export const PROFILE_COLUMNS =
  "grid min-w-0 grid-cols-1 items-start gap-y-8 @min-[58rem]:grid-cols-[minmax(0,1fr)_20rem] @min-[58rem]:gap-x-12";
/**
 * The margin (owner review 2026-11-03): a white card on the page's gray ground, under a hairline
 * with the cards' faint shadow, so the facts read as apart from the text.
 */
export const PROFILE_MARGIN_PANEL =
  "flex min-w-0 flex-col gap-7 rounded-md border border-border bg-card p-5 shadow-xs text-body outline-none focus-visible:focus-ring";
/**
 * The margin beside the text (`PROFILE_COLUMNS`): it stays in view while the text scrolls, and
 * scrolls on its own when it is taller than the window.
 */
export const PROFILE_MARGIN_BESIDE =
  "@min-[58rem]:sticky @min-[58rem]:top-6 @min-[58rem]:col-start-2 @min-[58rem]:max-h-[calc(100dvh-9rem)] @min-[58rem]:overflow-y-auto @min-[58rem]:overscroll-contain";

export const PROFILE_FACTS_GRID =
  "m-0 grid min-w-0 grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1.5";
export const PROFILE_FACT_LABEL = "min-w-0 text-muted-foreground break-words";
export const PROFILE_FACT_VALUE = "m-0 min-w-0 [overflow-wrap:anywhere]";
