// DG-557: the browser page of `chart-look-probe.mjs`: each case drawn as an older chart block
// (`before`), as a chart of its own (`after`), or both next to each other.
import "../../../src/index.css";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { appThemes, themeName } from "../../../src/themes/app-theme";
import { ChartSheet } from "../../../src/chart/chart-sheet";
import { SHEET_WIDTHS } from "../../../src/chart/chart-sheet-model.mjs";
import {
  brandBlockModel,
  type ChartModel,
} from "../../../src/document-editor/blocks/brand-blocks";
import { ChartBlock } from "../../../src/document-editor/blocks/brand-block-views";
import { loadChart } from "../../../src/spec/chart-source.mjs";

interface LookCase {
  name: string;
  width?: "full" | "column" | "phone";
  before?: { attributes: Record<string, string>; body: string };
  after?: unknown;
}

declare global {
  interface Window {
    __chartLook: (cases: LookCase[], scheme: "light" | "dark") => void;
  }
}

function After({
  source,
  width,
}: {
  source: unknown;
  width: LookCase["width"];
}) {
  const text = typeof source === "string" ? source : JSON.stringify(source);
  const { chart, diagnostics } = loadChart(text);
  return chart ? (
    <ChartSheet chart={chart} width={width} paper />
  ) : (
    <pre data-look-refused="">{JSON.stringify(diagnostics, null, 1)}</pre>
  );
}

const root = createRoot(document.getElementById("app")!);
window.__chartLook = (cases, scheme) => {
  document.documentElement.dataset.colorScheme = scheme;
  root.render(
    <ThemeProvider
      key={scheme}
      themes={appThemes}
      defaultTheme={themeName(scheme)}
      storageKey={null}
    >
      <div className="bg-background text-foreground flex flex-col gap-8 p-6">
        {cases.map(({ name, width = "column", before, after }) => (
          <section key={name} data-look={name} className="bg-background">
            <h2 className="mb-2 text-[13px]">{name}</h2>
            <div className="flex items-start gap-8">
              {before ? (
                <div
                  data-look-side="before"
                  style={{ width: SHEET_WIDTHS[width] }}
                >
                  <ChartBlock
                    model={
                      brandBlockModel(
                        "chart",
                        before.attributes,
                        before.body,
                      ) as ChartModel
                    }
                  />
                </div>
              ) : null}
              {after ? (
                <div
                  data-look-side="after"
                  style={{ width: SHEET_WIDTHS[width] }}
                >
                  <After source={after} width={width} />
                </div>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </ThemeProvider>,
  );
};
document.body.dataset.probeReady = "";
