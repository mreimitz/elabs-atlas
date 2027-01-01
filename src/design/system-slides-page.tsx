/**
 * DG-606: the Slides page of a design system (after-slides.jpg), replacing the story-design list.
 * A layout gallery with the selected layout drawn large (its slots, usage and type beside it), and
 * the master, presenting and waiting screen as tabs. Every fact on the page comes from the
 * system's `slides` read part; the stored design, when loaded, only draws the pictures (else each
 * layout is sketched from the read part). Editing opens the existing story-design editor: the
 * bar's Edit (`design-system-page.tsx`), or the card's View for one layout. DG-623: the selected
 * layout's Used on row counts its slides and stories and lists them (`UsesList`), and the tabs row
 * carries the design's version and theme as a muted caption.
 */
import {
  Badge,
  EmptyState,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { Eye } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { themeLabelIn, useDesignData } from "./design-data";
import { ROLES } from "./design-fixtures";
import { themeVariables, type StoryDesignModel } from "./design-model";
import { useDesignView } from "./design-shared";
import { DesignWaitingScreen } from "./story-waiting-screen";
import { PreviewSlide, StoryCover } from "./story-design-editor";
import { UsesList } from "./uses-list";
import {
  SCHEME_FILTERS,
  SLIDES_TABS,
  artworkLine,
  backgroundLine,
  filterLayouts,
  listsUses,
  overlayStyle,
  selectedLayout,
  slotLine,
  storySlidesLine,
  transitionLine,
  typeLine,
  usageLine,
  versionLine,
  waitingLine,
  type SchemeFilter,
  type SlideLayout,
  type SlideRect,
  type SlidesDesign,
  type SlidesTab,
  type SystemSlides,
} from "./system-slides-model";
import { countsText, useSystemCounts } from "./system-counts";

export function SystemSlidesPage({
  slides,
  designName,
  onPickDesign,
  onEdit,
  defaultDesigns,
  initialTab = "layouts",
}: {
  slides: SystemSlides;
  /** The names of the story designs that are the default (the former list's badge). */
  defaultDesigns?: ReadonlySet<string>;
  /** The design shown when the system holds several; the first when absent or unknown. */
  designName?: string;
  /** Shows another design; the switcher appears only when the system holds several. */
  onPickDesign?: (design: string) => void;
  /** Opens the story-design editor on a design (and, when given, one layout). */
  onEdit?: (design: string, layout?: string) => void;
  /** The tab shown first. */
  initialTab?: SlidesTab;
}) {
  const design =
    slides.designs.find((entry) => entry.name === designName) ??
    slides.designs[0];
  if (!design)
    return (
      <EmptyState
        title="No slide layouts yet"
        description="This design system has no story design."
      />
    );
  return (
    <DesignSlides
      key={design.documentId}
      designs={slides.designs}
      design={design}
      onPickDesign={onPickDesign}
      onEdit={onEdit}
      isDefault={defaultDesigns?.has(design.name) ?? false}
      initialTab={initialTab}
    />
  );
}

function DesignSlides({
  designs,
  design,
  onPickDesign,
  onEdit,
  isDefault,
  initialTab,
}: {
  designs: readonly SlidesDesign[];
  isDefault: boolean;
  design: SlidesDesign;
  onPickDesign?: (design: string) => void;
  onEdit?: (design: string, layout?: string) => void;
  initialTab: SlidesTab;
}) {
  const { storyDesigns, themes } = useDesignData();
  const { phone } = useDesignView();
  const [tab, setTab] = useState<SlidesTab>(initialTab);
  const [filter, setFilter] = useState<SchemeFilter>("all");
  const [picked, setPicked] = useState<string | null>(null);
  // The stored design draws the pictures only; every fact comes from the read part.
  const stored = storyDesigns.find((entry) => entry.name === design.name);
  const variables = useMemo(
    () =>
      stored ? themeVariables(ROLES, themes, stored.theme, "light") : null,
    [stored, themes],
  );
  const model = stored && variables ? stored.model : null;
  const current = selectedLayout(design.layouts, filter, picked);
  const shown = filterLayouts(design.layouts, filter);
  const caption = versionLine(
    design,
    design.theme ? themeLabelIn(themes, design.theme) : null,
  );
  const picture = (layout: SlideLayout) => {
    const drawn = model && drawnLayout(model, layout.id);
    return model && drawn && variables ? (
      <PreviewSlide
        model={model}
        layout={drawn}
        variables={variables}
        omitEmpty
      />
    ) : (
      <LayoutSketch layout={layout} />
    );
  };
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => setTab(next as SlidesTab)}
      className="flex min-w-0 flex-col gap-4 p-4"
      data-slot="system-slides"
      data-slides-design={design.name}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <TabsList aria-label="Slides views">
            {SLIDES_TABS.map((entry) => (
              <TabsTrigger
                key={entry.id}
                value={entry.id}
                data-slides-tab={entry.id}
              >
                {entry.label}
                {entry.id === "layouts" ? ` ${design.layoutCount}` : ""}
              </TabsTrigger>
            ))}
          </TabsList>
          {designs.length > 1 && onPickDesign ? (
            <Select value={design.name} onValueChange={onPickDesign}>
              <SelectTrigger
                aria-label="Story design"
                size="sm"
                className="w-48"
                data-slides-design-switch=""
              >
                <SelectValue>{design.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {designs.map((entry) => (
                  <SelectItem key={entry.documentId} value={entry.name}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          {isDefault ? (
            <Badge variant="secondary" data-default-badge={design.name}>
              Default
            </Badge>
          ) : null}
          {caption ? (
            <span
              className="text-caption text-muted-foreground"
              data-slides-version={design.name}
            >
              {caption}
            </span>
          ) : null}
        </div>
        {tab === "layouts" ? (
          <ToggleGroup
            type="single"
            value={filter}
            onValueChange={(next) => {
              if (next) setFilter(next as SchemeFilter);
            }}
            aria-label="Show layouts"
            variant="outline"
            size="sm"
          >
            {SCHEME_FILTERS.map((entry) => (
              <ToggleGroupItem key={entry.id} value={entry.id}>
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
      </div>
      <TabsContent value="layouts" className="flex flex-col gap-5">
        {current ? (
          <>
            <SelectedLayout
              design={design}
              layout={current}
              picture={picture(current)}
              onEdit={onEdit}
            />
            <ul
              className={cn(
                "grid gap-5",
                phone
                  ? "grid-cols-2"
                  : "grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]",
              )}
              aria-label="Layouts"
            >
              {shown.map((layout) => (
                <li key={layout.id}>
                  <LayoutCard
                    layout={layout}
                    active={layout.id === current.id}
                    onPick={() => setPicked(layout.id)}
                    preview={picture(layout)}
                  />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <EmptyState
            title="No layouts in this filter"
            description="Choose All to see every layout."
          />
        )}
      </TabsContent>
      <TabsContent
        value="master"
        className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
        data-slides-master=""
      >
        <div className="relative">
          {model && variables ? (
            <StoryCover
              model={{ ...model, layouts: [] }}
              variables={variables}
              label="Master slide"
            />
          ) : (
            <Canvas />
          )}
          <Overlays
            label="Master parts"
            zones={design.master}
            mark="data-master-zone"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-subtitle">Master</h2>
          <p className="text-body text-muted-foreground">
            What every slide of this design carries.
          </p>
          {design.master.length ? (
            <ul className="text-body" aria-label="Master part names">
              {design.master.map((zone) => (
                <li key={zone.id} className="capitalize">
                  {zone.id.replace(/-/g, " ")}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body">No fixed parts.</p>
          )}
        </div>
      </TabsContent>
      <TabsContent
        value="presenting"
        className="flex flex-col gap-3"
        data-slides-presenting=""
      >
        <h2 className="text-subtitle">Presenting</h2>
        <p className="text-body text-muted-foreground">
          The surround and the motion of a story played full screen.
        </p>
        <Facts
          rows={[
            [
              "Background",
              <span
                key="background"
                data-presenting-background={design.presenting.background.kind}
              >
                {backgroundLine(design.presenting.background)}
              </span>,
            ],
            [
              "Transition",
              <span
                key="transition"
                data-presenting-transition={design.presenting.transition}
              >
                {transitionLine(design.presenting.transition)}
              </span>,
            ],
            [
              "Named",
              design.presenting.transitions.length ? (
                <ul key="named" data-presenting-transitions="">
                  {design.presenting.transitions.map((name) => (
                    <li key={name}>
                      {name}
                      {design.presenting.meaning[name]
                        ? ` · ${design.presenting.meaning[name]}`
                        : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                "none"
              ),
            ],
          ]}
        />
      </TabsContent>
      <TabsContent
        value="waiting"
        className="flex min-h-0 flex-col gap-3"
        data-slides-waiting={design.waitingScreen.present ? "own" : "built-in"}
      >
        <p className="text-body text-muted-foreground">{waitingLine(design)}</p>
        {design.waitingScreen.present && stored?.source && variables ? (
          <DesignWaitingScreen
            text={stored.source}
            editable={false}
            phone={phone}
            contentTheme={{
              name: stored.theme,
              light: variables,
              dark: variables,
            }}
            onChange={() => {}}
          />
        ) : null}
      </TabsContent>
    </Tabs>
  );
}

const drawnLayout = (model: StoryDesignModel, id: string) =>
  model.layouts.find((entry) => entry.name === id);

/** An empty 16:9 slide, the ground a sketch draws on. */
function Canvas({
  dark = false,
  children,
}: {
  dark?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative aspect-video w-full overflow-hidden rounded-md border border-border",
        dark ? "bg-foreground" : "bg-background",
      )}
    >
      {children}
    </div>
  );
}

/**
 * A layout drawn from the read part alone: its ground and its slots' places. The page and the
 * overview use it when the stored design is not loaded.
 */
export function LayoutSketch({ layout }: { layout: SlideLayout }) {
  const dark = layout.surface === "dark";
  return (
    <div
      data-layout-sketch={layout.id}
      role="img"
      aria-label={`${layout.title} layout`}
    >
      <Canvas dark={dark}>
        {layout.slots.map((slot) =>
          slot.rect ? (
            <span
              key={slot.id}
              className={cn(
                "absolute rounded-xs border",
                dark ? "border-background" : "border-border",
              )}
              style={overlayStyle(slot.rect)}
            />
          ) : null,
        )}
      </Canvas>
    </div>
  );
}

/** Named rectangles over a slide's picture, each with its name on a tag. */
function Overlays({
  label,
  zones,
  mark,
}: {
  label: string;
  zones: readonly { id: string; rect: SlideRect | null }[];
  mark: "data-slot-id" | "data-master-zone";
}) {
  return (
    <ul className="pointer-events-none absolute inset-0" aria-label={label}>
      {zones.map((zone) =>
        zone.rect ? (
          <li
            key={zone.id}
            {...{ [mark]: zone.id }}
            className="absolute border border-dashed border-foreground"
            style={overlayStyle(zone.rect)}
          >
            <span className="absolute -top-4 left-0 rounded-xs bg-foreground px-1 font-mono text-caption text-background">
              {zone.id}
            </span>
          </li>
        ) : null,
      )}
    </ul>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function LayoutCard({
  layout,
  active,
  preview,
  onPick,
}: {
  layout: SlideLayout;
  active: boolean;
  preview: ReactNode;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={active}
      data-layout={layout.id}
      className="flex w-full flex-col gap-1.5 text-left"
    >
      <span
        className={cn(
          "block overflow-hidden rounded-md border-2",
          active ? "border-foreground" : "border-transparent",
        )}
      >
        {preview}
      </span>
      <span className="flex items-baseline justify-between gap-2">
        <span className="truncate text-body font-medium">{layout.title}</span>
        <span className="text-caption text-muted-foreground capitalize">
          {layout.surface}
        </span>
      </span>
    </button>
  );
}

function SelectedLayout({
  design,
  layout,
  picture,
  onEdit,
}: {
  design: SlidesDesign;
  layout: SlideLayout;
  picture: ReactNode;
  onEdit?: (design: string, layout?: string) => void;
}) {
  const counts = useSystemCounts();
  const rows: [string, ReactNode][] = [
    ["Slots", slotLine(layout) || "none"],
    ["Artwork", artworkLine(layout)],
    ["Type", typeLine(layout) || "none"],
    [
      "Used on",
      <span
        key="used-on"
        className="inline-flex items-center gap-1"
        data-layout-usage={layout.id}
      >
        {(layout.usage === null ? countsText(counts, "value") : null) ??
          usageLine(layout)}
        {listsUses(layout) && layout.stories ? (
          <UsesList
            heading={`Stories using ${layout.title}`}
            count={layout.stories.count}
            uses={layout.stories.assets.map((story) => ({
              id: story.id,
              title: story.title,
              detail: storySlidesLine(story),
            }))}
            mark={layout.id}
          />
        ) : null}
      </span>,
    ],
  ];
  return (
    <section
      aria-label={`${layout.title} layout`}
      data-selected-layout={layout.id}
      className="grid gap-5 rounded-lg border border-border p-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
    >
      <div className="relative">
        {picture}
        <Overlays label="Slots" zones={layout.slots} mark="data-slot-id" />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-subtitle">{layout.title}</h2>
          <Badge variant="secondary" className="capitalize">
            {layout.surface}
          </Badge>
        </div>
        {layout.description ? (
          <p className="text-body text-muted-foreground">
            {layout.description}
          </p>
        ) : null}
        <Facts rows={rows} />
        {onEdit ? (
          // Only for those without the bar's Edit (slidesLayoutView): one action, one entry.
          <div className="mt-auto flex gap-1">
            <IconButton
              label="View in story design"
              icon={<Eye />}
              variant="ghost"
              size="icon-sm"
              onClick={() => onEdit(design.name, layout.id)}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
