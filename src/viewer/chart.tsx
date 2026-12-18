/** DG-560: the script of a chart's offline page (`scripts/build-viewer.mjs`, `chart-html.ts`). */
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { appThemes, installSchemeMarker } from "../themes/app-theme";
import { ChartPage } from "./chart-view";
import { chartBorderLayer, readChartSnapshot } from "./chart-snapshot";
import { provideMapBoundaries } from "../geography/map-boundaries.mjs";
import "../index.css";

const root = document.getElementById("root")!;
try {
  const { theme, chart, borders } = readChartSnapshot(
    document.getElementById("atlas-snapshot")?.textContent,
  );
  // DG-566: the map draws the layer the page carries, or says it has none; it asks no server.
  const layer = chartBorderLayer(chart);
  if (layer) provideMapBoundaries(layer, borders?.collection ?? null);
  installSchemeMarker();
  createRoot(root).render(
    <ThemeProvider
      themes={appThemes}
      defaultTheme={theme}
      storageKey={null}
      motionStorageKey={null}
    >
      <TooltipProvider>
        <ChartPage chart={chart} title={document.title || chart.title} />
      </TooltipProvider>
    </ThemeProvider>,
  );
} catch (error) {
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent =
    error instanceof Error
      ? error.message
      : "This published chart could not be opened.";
  root.replaceChildren(message);
  throw error;
}
