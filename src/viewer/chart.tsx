/** DG-560: the script of a chart's offline page (`scripts/build-viewer.mjs`, `chart-html.ts`). */
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { appThemes, installSchemeMarker } from "../themes/app-theme";
import { ChartPage } from "./chart-view";
import { readChartSnapshot } from "./chart-snapshot";
import "../index.css";

const root = document.getElementById("root")!;
try {
  const { theme, chart } = readChartSnapshot(
    document.getElementById("atlas-snapshot")?.textContent,
  );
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
