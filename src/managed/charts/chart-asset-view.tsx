/**
 * DG-554: the chart page's body, and the one mount point of everything a chart shows below the
 * shared asset bar: the stored chart drawn by the chart sheet. DG-555: in Edit (`edit`, a person
 * who may save the chart) the chart editor replaces the read view here; the page
 * (`document-view.tsx`) keeps mounting `ChartAssetView` and nothing else for the kind.
 *
 * The text drawn is the one the page holds for the chart (`markdownTextStore`, where its editing
 * session keeps it) once it holds one, so leaving Edit shows the chart as edited at once, before
 * its save comes back; until then, the text given.
 *
 * States: loading (a grey sheet, no spinner), failed ("could not be loaded" with Try again),
 * and the drawing. A reader without access never reaches this view: the page shows the ordinary
 * not-found panel instead.
 */
import { Button, StatePanel } from "@elabs-ai/components-ui";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { markdownTextStore } from "../editing/use-managed-editing";
import type { ChartVersion } from "./chart-rows";
import { CHART_LABELS } from "./labels";

const ChartAssetSheet = lazy(() => import("./chart-asset-sheet"));
const ChartAssetEditor = lazy(() => import("./chart-asset-editor"));

export type ChartAssetViewState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly text: string };

export interface ChartAssetViewProps {
  readonly state: ChartAssetViewState;
  /** Reads the chart again after a failure. */
  readonly onRetry?: () => void;
  /** The chart's managed path: the page's held text of it is drawn once there is one. */
  readonly path?: string;
  /** DG-555: the page is in Edit for a person who may save the chart: the editor shows. */
  readonly edit?: boolean;
  /** DG-593: the saved version `state.text` is, whose rows are read when it reads a table. */
  readonly version?: ChartVersion;
}

/** The text the page holds for `path`, or null while it holds another document's. */
function useHeldChartText(path: string | undefined): string | null {
  const read = () => {
    const held = markdownTextStore.get();
    return path !== undefined && held.path === path ? held.text : null;
  };
  return useSyncExternalStore(markdownTextStore.subscribe, read, read);
}

export function ChartAssetView({
  state,
  onRetry,
  path,
  edit = false,
  version,
}: ChartAssetViewProps) {
  const held = useHeldChartText(path);
  if (state.status === "failed")
    return (
      <div
        data-slot="chart-asset-view"
        data-state="failed"
        className="flex size-full items-center justify-center bg-canvas p-6"
      >
        <div data-slot="chart-error" role="alert">
          <StatePanel
            kind="error"
            title={CHART_LABELS.loadFailed}
            actions={
              onRetry ? (
                <Button onClick={onRetry}>{CHART_LABELS.retry}</Button>
              ) : undefined
            }
          />
        </div>
      </div>
    );
  if (state.status === "loading") return <ChartSkeleton />;
  const text = held ?? state.text;
  if (edit && path !== undefined && held !== null)
    return (
      <div
        data-slot="chart-asset-view"
        data-state="edit"
        className="flex size-full min-h-0 min-w-0"
      >
        <Suspense fallback={<SkeletonBody />}>
          <ChartAssetEditor
            path={path}
            text={text}
            saved={state.text}
            version={version}
          />
        </Suspense>
      </div>
    );
  return (
    <div
      data-slot="chart-asset-view"
      data-state="ready"
      className="size-full overflow-auto bg-canvas"
    >
      {/* The fallback is the skeleton's body only: one chart view, in one state, at a time. */}
      <Suspense fallback={<SkeletonBody />}>
        <ChartAssetSheet
          text={text}
          path={path}
          saved={state.text}
          version={version}
        />
      </Suspense>
    </div>
  );
}

function ChartSkeleton() {
  return (
    <div
      data-slot="chart-asset-view"
      data-state="loading"
      aria-busy="true"
      className="size-full overflow-hidden bg-canvas"
    >
      <SkeletonBody />
    </div>
  );
}

function SkeletonBody() {
  return (
    <div
      data-slot="chart-skeleton"
      aria-hidden="true"
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-6"
    >
      <div className="h-8 w-2/3 rounded-md bg-surface-muted motion-safe:animate-pulse" />
      <div className="h-72 w-full rounded-lg bg-surface-muted motion-safe:animate-pulse" />
    </div>
  );
}
