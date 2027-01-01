/**
 * DG-560: one chart alone on the page, the page the render service photographs when an assistant
 * asks for a chart's picture (MCP `chart`, verb render). It reads exactly the revision or the
 * publication its address names, which is all the job's render grant opens, and draws it as the
 * chart's own downloads do (`mountChart`). The service waits for the render signal
 * (`render-signal.ts`) and takes the one `[data-render-page]`. A chart that reads a table is a
 * picture of the sentence that says its rows are not loaded (`chart-unloaded.ts`).
 */
import { useEffect, useRef, useState } from "react";
import { SHEET_WIDTHS } from "../../chart/chart-sheet-model.mjs";
import { rowsNote } from "../../chart/chart-unloaded";
import type { ChartPictureAddress } from "../../routes/use-hash";
import { readChart } from "../../spec/chart-source.mjs";
import {
  clearRenderState,
  renderErrorCode,
  setRenderState,
} from "../../story-player/print/render-signal";
import { schemeAttributes } from "../../themes/app-theme";
import type { ManagedClient } from "../client";
import { managedClient } from "../store";
import { chartToExport, mountChart } from "./chart-export";
import { CHART_LABELS } from "./labels";

/** The chart text of the version the address names. */
async function chartText(
  client: Pick<ManagedClient, "getRevision" | "getPublicationSnapshot">,
  { id, revision, publication }: ChartPictureAddress,
  signal: AbortSignal,
): Promise<string> {
  if (revision !== undefined)
    return (await client.getRevision(id, revision, signal)).yaml;
  return (await client.getPublicationSnapshot(publication!, signal)).snapshot
    .root.yaml;
}

export function ChartPictureRoute({
  address,
  client = managedClient(),
}: {
  readonly address: ChartPictureAddress;
  readonly client?: Pick<
    ManagedClient,
    "getRevision" | "getPublicationSnapshot"
  >;
}) {
  const page = useRef<HTMLElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);

  // Ready once the sentence stands on the page in its font; never for a page already left.
  useEffect(() => {
    if (waiting === null) return;
    let left = false;
    void (async () => {
      await document.fonts?.ready;
      if (!left) setRenderState("ready");
    })();
    return () => {
      left = true;
    };
  }, [waiting]);

  useEffect(() => {
    const abort = new AbortController();
    const host = document.createElement("div");
    let unmount = () => {};
    setRenderState("loading");
    void (async () => {
      try {
        const text = await chartText(client, address, abort.signal);
        if (abort.signal.aborted) return;
        const note = rowsNote(readChart(text).diagnostics);
        if (note !== null) {
          setWaiting(note);
          return;
        }
        const chart = chartToExport(text);
        page.current!.append(host);
        const mounted = mountChart(host, chart, address);
        unmount = mounted.unmount;
        const { drawing } = await mounted.ready;
        if (abort.signal.aborted) return;
        Object.assign(drawing.dataset, {
          renderPage: "0",
          scene: "chart",
          renderKind: "slide",
        });
        setRenderState("ready");
      } catch (error) {
        if (abort.signal.aborted) return;
        setRenderState("failed", renderErrorCode(error));
        setFailed(
          error instanceof Error && error.message
            ? error.message
            : CHART_LABELS.invalid,
        );
      }
    })();
    return () => {
      abort.abort();
      clearRenderState();
      // React refuses to unmount a root while it renders another.
      queueMicrotask(() => unmount());
    };
    // The route is keyed by its address, and the client is one for the page's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main ref={page} data-slot="chart-picture">
      {waiting === null ? null : (
        <div
          data-render-page="0"
          data-scene="chart"
          data-render-kind="slide"
          {...schemeAttributes(address.theme)}
          style={{ width: SHEET_WIDTHS[address.width] }}
          className="bg-card p-8 text-sm text-foreground"
        >
          {waiting}
        </div>
      )}
      {failed === null ? null : (
        <p role="alert" className="p-8 text-sm text-foreground">
          {failed}
        </p>
      )}
    </main>
  );
}
