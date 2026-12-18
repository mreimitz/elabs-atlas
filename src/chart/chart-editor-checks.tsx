/**
 * DG-561: the chart checks while a chart is edited. `useChartChecks` runs them on the chart being
 * edited, a moment after the last change, with the theme's own colours in the scheme being
 * previewed. `ChartChecksList` lists what they found in the inspector's place, the most severe
 * first, in the module's own sentences; choosing one goes to its fix. `goToFix` puts the focus on
 * the control a result's route names. The entry is `chart-checks-button.tsx`; the checks
 * themselves are `chart-checks.mjs` (docs/chart-checks.md). A reader never sees any of this: only
 * the editor loads this file.
 *
 * DG-566: for a filled map the hook loads the border layer the map names and matches its rows,
 * so `map-rows-unmatched` can name the rows that find no region; without a layer it does not run.
 * When it can suggest a region for a row, the list offers "Rename", which writes them all in one
 * edit (`onFix`).
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@elabs-ai/components-ui";
import type { Chart } from "../spec/chart-source.mjs";
import type { ColourScheme } from "../themes/app-theme";
import { MAP_FORM, normalMap } from "../spec/chart-map.mjs";
import { loadMapBoundaries } from "../geography/map-boundaries.mjs";
import { matchMapRegions } from "../geography/match-map-regions";
import { mapRowValues } from "./chart-map-model.mjs";
import {
  CHART_CHECKS,
  checkChart,
  mapRegionFindings,
  type MapRegionFindings,
  type ChartCheckResult,
  type ChartCheckRoute,
  type ChartCheckSection,
  type ChartCheckSeverity,
} from "./chart-checks.mjs";
import { DESIGN_OPTIONS } from "./chart-design-options.mjs";
import { focusAfterClose } from "../shell/focus";

export type ChartCheckReport = ReturnType<typeof checkChart>;

/** How long after the last change the checks run: typing is never held up by them. */
export const CHART_CHECK_DELAY = 200;

/** The colours the chart library draws categories in, in its order (it repeats them after 12). */
const PALETTE = Array.from({ length: 12 }, (_, at) => `--chart-${at + 1}`);

/** The theme's categorical colours as they compute on `element`, up to the first one missing. */
export function themePalette(element: Element): string[] {
  const style = getComputedStyle(element);
  const colours = PALETTE.map((name) => style.getPropertyValue(name).trim());
  const missing = colours.indexOf("");
  return missing === -1 ? colours : colours.slice(0, missing);
}

/** DG-566: how a filled map's rows match its border layer; null for any other chart or no layer. */
function useMapRegions(chart: Chart | null): MapRegionFindings | null {
  const layerName =
    chart?.form === MAP_FORM ? (chart.map?.layer ?? normalMap().layer) : null;
  const [layer, setLayer] = useState<{
    name: string;
    found: Parameters<typeof matchMapRegions>[0] | null;
  } | null>(null);
  useEffect(() => {
    if (!layerName) return;
    const abort = new AbortController();
    loadMapBoundaries(layerName, { signal: abort.signal }).then(
      (found) => {
        if (!abort.signal.aborted) setLayer({ name: layerName, found });
      },
      () => {
        if (!abort.signal.aborted) setLayer({ name: layerName, found: null });
      },
    );
    return () => abort.abort();
  }, [layerName]);
  const rows = chart && layerName ? mapRowValues(chart) : null;
  const key = rows ? JSON.stringify(rows) : "";
  const [findings, setFindings] = useState<MapRegionFindings | null>(null);
  useEffect(() => {
    const found = layer && layer.name === layerName ? layer.found : null;
    const next =
      found && rows ? mapRegionFindings(matchMapRegions(found, rows)) : null;
    setFindings((now) =>
      JSON.stringify(now) === JSON.stringify(next) ? now : next,
    );
    // `key` stands for the rows: a new array each render must not rerun the match.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, layerName, key]);
  return findings;
}

/**
 * What the checks find in `chart`; null until they first ran. `probe` is an element in the
 * previewed scheme, in the page in every view. They run again after a change of the chart, of
 * the previewed scheme and of the page's theme. A run that finds the same changes no state, so
 * typing in a chart does not draw the editor twice.
 */
export function useChartChecks(
  chart: Chart | null,
  scheme: ColourScheme,
  probe: RefObject<Element | null>,
): ChartCheckReport | null {
  const [report, setReport] = useState<ChartCheckReport | null>(null);
  const [theme, setTheme] = useState(0);
  const regions = useMapRegions(chart);
  const ran = useRef(false);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => setTheme((now) => now + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-color-scheme", "class", "style"],
    });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!chart) return;
    const run = () => {
      ran.current = true;
      const palette = probe.current ? themePalette(probe.current) : undefined;
      const next = checkChart(chart, { palette, regions });
      setReport((now) =>
        JSON.stringify(now) === JSON.stringify(next) ? now : next,
      );
    };
    // The first run is at once: the entry never shows a chart that was not checked.
    if (!ran.current) {
      run();
      return;
    }
    const timer = window.setTimeout(run, CHART_CHECK_DELAY);
    return () => window.clearTimeout(timer);
  }, [chart, scheme, theme, probe, regions]);
  return report;
}

const SEVERITY_TITLES: Record<ChartCheckSeverity, string> = {
  blocking: "Fix before sharing",
  warning: "Worth fixing",
  hint: "Small improvements",
};
const SEVERITIES = ["blocking", "warning", "hint"] as const;
const LABELS = new Map(CHART_CHECKS.map((check) => [check.id, check.label]));

/** The entry in the bar, or the menu that holds it in a compact bar. */
const checksEntry = () =>
  document.querySelector<HTMLElement>('button[data-slot="chart-checks"]') ??
  document.querySelector<HTMLElement>('[data-slot="document-file-menu"]');

/** Escape in the list gives the focus back to the entry that opened it. */
export const focusChecksEntry = () => checksEntry()?.focus();

/** The renames a result offers in one click (DG-566), or none. */
export const resultFixes = (result: ChartCheckResult) =>
  result.detail.fixes ?? [];

/** The list in the inspector's place. It takes the focus when it opens. */
export function ChartChecksList({
  report,
  onFollow,
  onFix,
}: {
  report: ChartCheckReport;
  onFollow: (result: ChartCheckResult) => void;
  onFix?: (result: ChartCheckResult) => void;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const first = () =>
      root.current?.querySelector<HTMLElement>("[data-check]") ?? root.current;
    // A compact bar opens the list from its menu, which hands the focus back as it closes.
    const menu = '[role="menu"]';
    if (document.querySelector(menu)) focusAfterClose(menu, first);
    else first()?.focus();
  }, []);
  const { results, notRun } = report;
  return (
    <div
      ref={root}
      role="region"
      aria-label="Chart checks"
      tabIndex={-1}
      data-part="chart-checks"
      className="flex flex-col gap-5 outline-none"
    >
      {results.length === 0 ? (
        <p data-checks-clear="" className="m-0 text-sm">
          {notRun.length === 0
            ? "Nothing to fix. This chart passes every check."
            : "Nothing to fix in the checks that ran."}
        </p>
      ) : (
        SEVERITIES.map((severity) => {
          const found = results.filter((item) => item.severity === severity);
          if (found.length === 0) return null;
          return (
            <section
              key={severity}
              data-check-severity={severity}
              className="flex flex-col gap-1"
            >
              <h3 className="m-0 flex justify-between gap-2 text-xs font-semibold text-muted-foreground">
                {SEVERITY_TITLES[severity]}
                <span className="tabular-nums">{found.length}</span>
              </h3>
              <ul className="m-0 flex list-none flex-col p-0">
                {found.map((item) => (
                  <li
                    key={`${item.id}:${JSON.stringify(item.route)}`}
                    className="flex flex-col items-start gap-1"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      data-check={item.id}
                      className="-mx-2 h-auto w-[calc(100%+1rem)] flex-col items-start gap-0.5 px-2 py-2 text-start font-normal whitespace-normal"
                      onClick={() => onFollow(item)}
                    >
                      <span className="font-medium">{LABELS.get(item.id)}</span>
                      <span className="text-muted-foreground">
                        {item.message}
                      </span>
                    </Button>
                    {onFix && resultFixes(item).length > 0 ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-check-fix={item.id}
                        title={`Write the suggested ${resultFixes(item).length === 1 ? "name" : "names"} into the data`}
                        onClick={() => onFix(item)}
                      >
                        Rename
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
      {notRun.some((item) => item.reason !== "no-borders") ? (
        <p data-checks-not-run="" className="m-0 text-xs text-muted-foreground">
          The colours were not checked: the theme&apos;s chart colours could not
          be read.
        </p>
      ) : null}
      {notRun.some((item) => item.reason === "no-borders") ? (
        <p
          data-checks-not-run="map"
          className="m-0 text-xs text-muted-foreground"
        >
          The map&apos;s rows were not matched to regions: its borders are not
          available yet.
        </p>
      ) : null}
    </div>
  );
}

/** The inspector's section each route section names (`data-section`). */
const SECTION_TITLES: Record<ChartCheckSection, string> = {
  form: "Form",
  panels: "Panels",
  "screen-readers": "Screen readers",
  table: "Table",
};

const CONTROLS =
  'input:not([type="search"]), textarea, button, [role="combobox"], [role="switch"]';

/** The name of the inspector setting a route leads to, when it leads to one. */
export const settingName = (route: ChartCheckRoute): string | null =>
  "setting" in route
    ? (DESIGN_OPTIONS.find((item) => item.id === route.setting)?.label ?? null)
    : null;

/** The element a route leads to, once the editor shows its view. */
function fixTarget(
  root: Element,
  chart: Chart,
  route: ChartCheckRoute,
): { place: Element; control: HTMLElement } | null {
  const found = (place: Element | null | undefined, selector = CONTROLS) => {
    const control = place?.querySelector<HTMLElement>(selector);
    return place && control ? { place, control } : null;
  };
  if (route.view === "data") {
    const at = chart.data.columns.findIndex((c) => c.key === route.column);
    const control = root.querySelector<HTMLElement>(
      `[data-cell="c${Math.max(at, 0)}"]`,
    );
    return control && { place: control, control };
  }
  const inspector = root.querySelector('[data-part="chart-inspector"]');
  const named = (attribute: "data-section" | "data-setting", name: string) =>
    [...(inspector?.querySelectorAll(`[${attribute}]`) ?? [])].find(
      (item) => item.getAttribute(attribute) === name,
    );
  if ("section" in route)
    return found(named("data-section", SECTION_TITLES[route.section]));
  if ("setting" in route) {
    const name = settingName(route);
    return found(name === null ? null : named("data-setting", name));
  }
  const { kind } = route.select;
  const place = inspector?.querySelector("[data-setting]");
  // A text that is written and switched off is fixed by its switch, the first control; any
  // other by its field.
  if (kind === "headline" || kind === "subheader" || kind === "source") {
    const { show, text } = chart.text[kind];
    if (show || text.trim() === "") return found(place, "textarea");
  }
  // The series a chart part draws is what its findings ask to change.
  if (kind === "part")
    return found(inspector, "[data-part-series]") ?? found(place);
  return found(place);
}

/** Scrolls to the control a result's route leads to, and puts the focus on it. */
export function goToFix(root: Element, chart: Chart, route: ChartCheckRoute) {
  const target = fixTarget(root, chart, route);
  if (!target) return;
  target.place.scrollIntoView({ block: "nearest", inline: "nearest" });
  // The ring shows where the fix is after a click too, not only after a key.
  const options: FocusOptions & { focusVisible?: boolean } = {
    focusVisible: true,
  };
  target.control.focus(options);
}
