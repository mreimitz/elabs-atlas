// DG-176: the browser page of `chart-editor-probe.mjs`. Mounts the chart editor modal over a
// chart block drawn as the page draws it (no server), hands the probe what the modal applied.
// DG-196: Apply writes and keeps the editor open; Save chart writes and closes it.
import "../../../src/index.css";
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
import {
  brandBlockModel,
  type ChartModel,
} from "../../../src/document-editor/blocks/brand-blocks";
import { ChartBlock } from "../../../src/document-editor/blocks/brand-block-views";
import {
  ChartEditorDialog,
  type ChartEditorValue,
} from "../../../src/document-editor/views/chart-editor-dialog";

declare global {
  interface Window {
    __chartProbe: { applied: ChartEditorValue[]; open: () => void };
  }
}

const START: ChartEditorValue = {
  attributes: { type: "bar", title: "Revenue by region" },
  body: "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
};

function Probe() {
  const [value, setValue] = useState<ChartEditorValue>(START);
  const [open, setOpen] = useState(false);
  window.__chartProbe.open = () => setOpen(true);
  const model = brandBlockModel(
    "chart",
    value.attributes,
    value.body,
  ) as ChartModel;
  return createElement(
    "div",
    { className: "mx-auto max-w-[720px] p-6", "data-probe-page": "" },
    createElement(
      "button",
      {
        type: "button",
        "data-action": "open",
        onClick: () => setOpen(true),
        className: "mb-4 rounded-md border border-border px-3 py-1",
      },
      "Edit chart",
    ),
    createElement(ChartBlock, { model }),
    createElement(
      "pre",
      { "data-body": "", className: "mt-4 text-caption" },
      value.body,
    ),
    createElement(ChartEditorDialog, {
      open,
      mode: "edit",
      value,
      onClose: () => setOpen(false),
      onApply: (next: ChartEditorValue, keepOpen?: boolean) => {
        window.__chartProbe.applied.push(next);
        setValue(next);
        if (!keepOpen) setOpen(false);
      },
    }),
  );
}

window.__chartProbe = { applied: [], open: () => {} };
createRoot(document.getElementById("app")!).render(
  createElement(ThemeProvider, {
    themes: appThemes,
    defaultTheme: LIGHT_THEME,
    storageKey: "atlas-chart-probe",
    children: createElement(Probe),
  }),
);
document.body.dataset.probeReady = "";
