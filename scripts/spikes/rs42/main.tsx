/**
 * RS-42 spike (DG-555). The page opens on the chart Create step (`src/chart/chart-create.tsx`);
 * creating a chart leads into the real chart editor (`src/chart/chart-editor.tsx`), which holds
 * the chart's text in memory: nothing is saved. `?view=editor` opens the editor at once on the
 * `starter` (also a card starter: `pace`, `streak-stressed`); `?view=gallery` is the sheet gallery described next; `?view=cards` shows the
 * key-figure card forms (DG-562, `cards.tsx`).
 *
 * The gallery: the real chart sheet (`src/chart/chart-sheet.tsx`) on the three
 * starters of the chart format, with a switch for the step of the walkthrough, the three
 * preview widths and light and dark. A spike page, labelled as one: not a product route, and
 * nothing in the hosted app links to it. Served by `vite.config.mjs` beside this file.
 *
 * Every switch is also a query parameter (`starter`, `sample`, `step`, `width`, `scheme`,
 * `select`), so a state can be opened directly and captured.
 */
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../src/index.css";
import { Cards } from "./cards";
import { ChartCreate } from "../../../src/chart/chart-create";
import { ChartEditor } from "../../../src/chart/chart-editor";
import {
  ChartSheet,
  type ChartSheetSelection,
  type SheetWidth,
} from "../../../src/chart/chart-sheet";
import { CHART_CARD_STARTERS } from "../../../src/spec/chart-card-starters.mjs";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import {
  CHART_STARTER_LABELS,
  CHART_STARTERS,
} from "../../../src/spec/chart-starters.mjs";
import {
  schemeAttributes,
  type ColourScheme,
} from "../../../src/themes/app-theme";

const TARGET_LINE =
  "  - { id: target, kind: reference-line, value: 90, label: Target, shade: below }";
const PANELS_LINE = "panels: { by: region, order: data, sharedScale: true }\n";

/** Changes to a starter's text that show the rest of what the sheet draws. */
const SAMPLES: Record<
  string,
  { label: string; edit: (text: string) => string }
> = {
  authored: { label: "As the starter", edit: (text) => text },
  lowest: {
    label: "Panels, lowest first",
    edit: (text) => text.replace("order: data,", "order: lowest-last-first,"),
  },
  own: {
    label: "Panels, own scales",
    edit: (text) => text.replace("sharedScale: true", "sharedScale: false"),
  },
  marks: {
    label: "Range, notes, shade above",
    edit: (text) =>
      text.replace(
        TARGET_LINE,
        [
          TARGET_LINE.replace("shade: below", "shade: above"),
          '  - { id: summer, kind: range, axis: x, from: "2026-06", to: "2026-08", label: Summer }',
          '  - { id: dip, kind: note, at: { x: "2026-07", series: South }, text: Strike week }',
        ].join("\n"),
      ),
  },
  one: {
    label: "One chart, no panels",
    edit: (text) =>
      text
        .replace(PANELS_LINE, "")
        .replace(
          TARGET_LINE,
          [
            TARGET_LINE,
            '  - { id: dip, kind: note, at: { x: "2026-07", series: South }, text: Strike week }',
          ].join("\n"),
        ),
  },
  off: {
    label: "No emphasis",
    edit: (text) =>
      text.replace(
        "emphasis: { mode: rule, rule: furthest-below-reference }\n",
        "emphasis: { mode: off }\n",
      ),
  },
  area: {
    label: "Form: area (general drawing)",
    edit: (text) => text.replace("form: line", "form: area"),
  },
  columns: {
    label: "Form: columns (general drawing)",
    edit: (text) => text.replace("form: line", "form: columns"),
  },
  donut: {
    label: "Form: donut (not drawn yet)",
    edit: (text) => text.replace("form: line", "form: donut"),
  },
};

const STEPS = [
  ["", "As authored"],
  ["step-overview", "Overview"],
  ["step-target", "Target"],
  ["step-lowest", "Lowest"],
] as const;
const WIDTHS: SheetWidth[] = ["full", "column", "phone"];
const SCHEMES: ColourScheme[] = ["light", "dark"];

const query = new URLSearchParams(window.location.search);
const pick = <T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T,
): T => {
  const value = query.get(name);
  return allowed.includes(value as T) ? (value as T) : fallback;
};

function Switch<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset
      style={{
        border: 0,
        margin: 0,
        padding: 0,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 6,
      }}
    >
      <legend
        style={{
          float: "left",
          width: 64,
          padding: 0,
          fontSize: 12,
          color: "var(--muted-foreground)",
        }}
      >
        {label}
      </legend>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          data-switch={`${label.toLowerCase()}:${id}`}
          aria-pressed={id === value}
          onClick={() => onChange(id)}
          style={{
            font: "inherit",
            fontSize: 12,
            lineHeight: "16px",
            padding: "4px 10px",
            borderRadius: 4,
            border: "1px solid var(--border)",
            cursor: "pointer",
            background: id === value ? "var(--foreground)" : "var(--card)",
            color: id === value ? "var(--background)" : "var(--foreground)",
          }}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

function Gallery() {
  const starters = Object.keys(CHART_STARTERS);
  const [starter, setStarter] = useState(() =>
    pick("starter", starters, "figures-and-note"),
  );
  const [sample, setSample] = useState(() =>
    pick("sample", Object.keys(SAMPLES), "authored"),
  );
  const [step, setStep] = useState(() =>
    pick(
      "step",
      STEPS.map(([id]) => id),
      "",
    ),
  );
  const [width, setWidth] = useState(() => pick("width", WIDTHS, "full"));
  const [scheme, setScheme] = useState(() => pick("scheme", SCHEMES, "light"));
  const [selectable, setSelectable] = useState(
    () => query.get("select") === "1",
  );
  const [selected, setSelected] = useState<ChartSheetSelection | null>(null);

  useEffect(() => {
    for (const [name, value] of Object.entries(schemeAttributes(scheme)))
      document.documentElement.setAttribute(name, value);
  }, [scheme]);

  const loaded = useMemo(
    () =>
      loadChart(
        (SAMPLES[sample] ?? SAMPLES.authored!).edit(
          CHART_STARTERS[starter as keyof typeof CHART_STARTERS],
        ),
      ),
    [starter, sample],
  );

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--background)",
        color: "var(--foreground)",
        font: "14px/20px var(--font-sans, system-ui, sans-serif)",
      }}
    >
      <header
        style={{
          display: "grid",
          gap: 8,
          padding: "12px 20px",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <p data-spike-label style={{ margin: 0, fontSize: 12 }}>
          <strong>Spike, not a product page.</strong> RS-42 Chart Studio,
          DG-555: the real chart sheet component, drawn from the chart
          format&apos;s starters.
        </p>
        <Switch
          label="Starter"
          value={starter}
          options={starters.map(
            (id) =>
              [
                id,
                (CHART_STARTER_LABELS as Record<string, string>)[id] ?? id,
              ] as const,
          )}
          onChange={setStarter}
        />
        <Switch
          label="Sample"
          value={sample}
          options={Object.entries(SAMPLES).map(
            ([id, item]) => [id, item.label] as const,
          )}
          onChange={setSample}
        />
        <Switch label="Step" value={step} options={STEPS} onChange={setStep} />
        <Switch
          label="Width"
          value={width}
          options={WIDTHS.map((id) => [id, id] as const)}
          onChange={setWidth}
        />
        <Switch
          label="Scheme"
          value={scheme}
          options={SCHEMES.map((id) => [id, id] as const)}
          onChange={setScheme}
        />
        <label style={{ fontSize: 12, display: "flex", gap: 6 }}>
          <input
            type="checkbox"
            checked={selectable}
            onChange={(event) => {
              setSelectable(event.target.checked);
              setSelected(null);
            }}
          />
          Selectable (as an editor would use it)
          <output data-spike-selected style={{ marginLeft: 8 }}>
            {selectable
              ? selected
                ? `Selected: ${selected.kind}${selected.id ? ` ${selected.id}` : ""}`
                : "Nothing selected"
              : ""}
          </output>
        </label>
      </header>
      <main style={{ padding: 24, display: "grid", justifyItems: "center" }}>
        {loaded.chart ? (
          <ChartSheet
            chart={loaded.chart}
            stepId={step || null}
            width={width}
            selected={selectable ? selected : null}
            onSelect={selectable ? setSelected : undefined}
          />
        ) : (
          <pre data-spike-diagnostics style={{ whiteSpace: "pre-wrap" }}>
            {loaded.diagnostics
              .map((item) => `${item.path}: ${item.message}`)
              .join("\n")}
          </pre>
        )}
      </main>
    </div>
  );
}

const SPIKE_LABEL = (
  <p
    data-spike-label
    style={{
      margin: 0,
      padding: "6px 20px",
      fontSize: 12,
      borderBottom: "1px solid var(--border)",
    }}
  >
    <strong>Spike, not a product page.</strong> RS-42 Chart Studio, DG-555: the
    real create step and chart editor. The chart lives in memory; nothing is
    saved. <a href="?view=gallery">Sheet gallery</a>
  </p>
);

/** What `?view=editor&starter=` opens: a starter of the format, or of a card form (`pace`). */
const EDITOR_STARTERS: Record<string, string> = {
  ...CHART_STARTERS,
  ...CHART_CARD_STARTERS,
};

/** The create step, then the editor on the chart it made. */
function Studio() {
  const [source, setSource] = useState<string | null>(() =>
    query.get("view") === "editor"
      ? EDITOR_STARTERS[
          pick("starter", Object.keys(EDITOR_STARTERS), "figures-and-note")
        ]!
      : null,
  );
  useEffect(() => {
    for (const [name, value] of Object.entries(
      schemeAttributes(pick("scheme", SCHEMES, "light")),
    ))
      document.documentElement.setAttribute(name, value);
  }, []);
  return (
    <div
      style={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        background: "var(--background)",
        color: "var(--foreground)",
        font: "14px/20px var(--font-sans, system-ui, sans-serif)",
      }}
    >
      {SPIKE_LABEL}
      {source === null ? (
        <main style={{ flex: 1, minHeight: 0, overflow: "auto", padding: 24 }}>
          <div style={{ maxWidth: 1040, margin: "0 auto" }}>
            <h1
              style={{ margin: "0 0 16px", fontSize: 20, lineHeight: "28px" }}
            >
              New chart
            </h1>
            <ChartCreate onCreate={setSource} />
          </div>
        </main>
      ) : (
        <div style={{ flex: 1, minHeight: 0 }}>
          <ChartEditor
            source={source}
            onChange={setSource}
            onDone={() => setSource(null)}
            place={[{ label: "Spike" }, { label: "New chart" }]}
            saveState="unsaved"
          />
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {query.get("view") === "cards" ? (
      <Cards
        form={query.get("form")}
        scheme={pick("scheme", SCHEMES, "light")}
        narrow={Number(query.get("narrow")) || 312}
      />
    ) : query.get("view") === "gallery" ? (
      <Gallery />
    ) : (
      <Studio />
    )}
  </StrictMode>,
);
