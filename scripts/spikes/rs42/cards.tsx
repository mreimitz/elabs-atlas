/**
 * RS-42 spike (DG-562), `?view=cards`: the real chart sheet on the 24 starters of the key-figure
 * card forms, grouped by pattern. Each starter (the default and the stressed one) is shown at
 * the full width, at the phone width and in a narrow box, where every card takes its compact
 * arrangement.
 *
 * `form` shows one pattern only, `scheme` is light or dark, `narrow` is the width of the narrow
 * box in pixels (312 by default). A spike page, labelled as one: not a product route.
 */
import { useEffect } from "react";
import { ChartSheet } from "../../../src/chart/chart-sheet";
import { CHART_CARD_FORMS } from "../../../src/spec/chart-schema.mjs";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import {
  CHART_CARD_STARTER_LABELS,
  CHART_CARD_STARTERS,
} from "../../../src/spec/chart-starters.mjs";
import {
  schemeAttributes,
  type ColourScheme,
} from "../../../src/themes/app-theme";

const STARTERS = CHART_CARD_STARTERS as Record<string, string | undefined>;
const LABELS = CHART_CARD_STARTER_LABELS as Record<string, string | undefined>;

function Example({ starter, narrow }: { starter: string; narrow: number }) {
  const { chart, diagnostics } = loadChart(STARTERS[starter] ?? "");
  if (!chart)
    return (
      <p role="alert" style={{ margin: 0 }}>
        {starter}: {diagnostics[0]?.message ?? "no chart"}
      </p>
    );
  return (
    <div data-starter={starter} style={{ display: "grid", gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
        {LABELS[starter] ?? starter}
      </h3>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 20,
          alignItems: "flex-start",
        }}
      >
        <div data-example="wide" style={{ flex: "0 1 960px", minWidth: 0 }}>
          <ChartSheet chart={chart} width="full" />
        </div>
        <div data-example="phone" style={{ flex: "none", width: 390 }}>
          <ChartSheet chart={chart} width="phone" />
        </div>
        <div data-example="narrow" style={{ flex: "none", width: narrow }}>
          <ChartSheet chart={chart} width="phone" />
        </div>
      </div>
    </div>
  );
}

export function Cards({
  form,
  scheme,
  narrow,
}: {
  /** One pattern only; null shows all twelve. */
  form: string | null;
  scheme: ColourScheme;
  narrow: number;
}) {
  useEffect(() => {
    for (const [name, value] of Object.entries(schemeAttributes(scheme)))
      document.documentElement.setAttribute(name, value);
  }, [scheme]);
  const forms = CHART_CARD_FORMS.filter(
    (item) => form === null || item.id === form,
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
          padding: "12px 20px",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <p data-spike-label style={{ margin: 0, fontSize: 12 }}>
          <strong>Spike, not a product page.</strong> RS-42 Chart Studio,
          DG-562: the key-figure card forms on the real chart sheet, each
          starter at the full width, at the phone width and in a {narrow} px
          box.
        </p>
      </header>
      <main style={{ display: "grid", gap: 40, padding: 20 }}>
        {forms.map((item) => (
          <section
            key={item.id}
            data-pattern={item.id}
            aria-label={item.label}
            style={{ display: "grid", gap: 16 }}
          >
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
              {item.label}: {item.asks}
            </h2>
            <Example starter={item.id} narrow={narrow} />
            <Example starter={`${item.id}-stressed`} narrow={narrow} />
          </section>
        ))}
      </main>
    </div>
  );
}
