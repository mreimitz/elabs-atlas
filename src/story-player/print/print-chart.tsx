/**
 * DG-558: a chart scene on the story's print page. The handout keeps one sheet per scene, so a
 * chart's sheet holds every step of its walkthrough side by side (`ChartStepsSheet`), drawn from
 * the revision the scene shows, in the light theme of the paper and the story's content theme.
 * Its own file, imported lazily: a story without charts never loads the chart code to print.
 */
import { useState, type ReactNode } from "react";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import {
  ChartStepsSheet,
  prepareChart,
} from "../../managed/figures/chart-step-figure";
import type { Chart } from "../../spec/chart-source.mjs";
import {
  appThemes,
  themeName,
  type ColourScheme,
} from "../../themes/app-theme";
import { ContentThemeScope } from "../../themes/content-theme-context";
import type { LoadedCanvasScene } from "../adapters/canvas-scene";

function PrintChart({
  chart,
  theme,
  scheme,
}: {
  readonly chart: Chart;
  readonly scheme: ColourScheme;
  readonly theme: LoadedCanvasScene["contentTheme"];
}) {
  // The theme is set on this box alone: the app around the paper keeps its own.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setBox} className="size-full min-h-0 text-foreground">
      {box ? (
        <ThemeProvider
          themes={appThemes}
          defaultTheme={themeName(scheme)}
          storageKey={null}
          attributeTarget={box}
        >
          <ContentThemeScope theme={theme ?? null}>
            <ChartStepsSheet chart={chart} />
          </ContentThemeScope>
        </ThemeProvider>
      ) : null}
    </div>
  );
}

/** The chart `loaded` holds with every step drawn; null when the text holds no chart. */
export async function printChart(
  loaded: LoadedCanvasScene,
  scheme: ColourScheme = "light",
): Promise<ReactNode | null> {
  const chart = await prepareChart(loaded.source);
  return chart ? (
    <PrintChart chart={chart} theme={loaded.contentTheme} scheme={scheme} />
  ) : null;
}
