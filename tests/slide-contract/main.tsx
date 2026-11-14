/**
 * DG-340 test harness: the Design area's story canvas (`StoryCover`, the `SlideCanvas` every story
 * design screen draws) at slide size, for one stored manifest, served by a throwaway Vite server
 * (scripts/tests/slide-contract-browser.mjs). The manifest and the theme's text arrive on
 * `window.__slideContract`; the model comes from `storyModelOf`, as in hosted Atlas.
 *
 * Query: `theme=light|dark`, the app's scheme; `layout=<id>`, the layout to draw. With a
 * `document` on the window: `page=cover|chapter`, one page of the read screen at `width=<px>`.
 */
import { harnessTheme } from "../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import type { CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import {
  FIXTURE_DESIGN_DATA,
  DesignDataProvider,
} from "../../src/design/design-data";
import { ROLES, THEMES } from "../../src/design/design-fixtures";
import { themeVariables } from "../../src/design/design-model";
import {
  documentLookOf,
  storyModelOf,
  themeLayerOf,
} from "../../src/design/design-source";
import { StoryCover } from "../../src/design/story-design-editor";
import { DocumentPage } from "../../src/design/document-look";

declare global {
  interface Window {
    __slideContract: {
      manifest: Record<string, unknown>;
      theme: string;
      /** A document design: draws its pages instead of a slide. */
      document?: Record<string, unknown>;
    };
  }
}

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const { manifest, theme, document: documentDesign } = window.__slideContract;
const layer = themeLayerOf(theme, "Corporate");
const themes = layer ? [THEMES[0]!, layer] : [THEMES[0]!];
const whole = storyModelOf(manifest);
const model = {
  ...whole,
  layouts: whole.layouts.filter((entry) => entry.name === params.get("layout")),
};
const variables = themeVariables(ROLES, themes, layer?.name ?? "base", "light");

const container = document.getElementById("app");
if (container) {
  createRoot(container).render(
    <DesignDataProvider value={{ ...FIXTURE_DESIGN_DATA, themes, artwork: [] }}>
      {documentDesign ? (
        <div
          style={{
            ...(variables as CSSProperties),
            width: Number(params.get("width")),
          }}
        >
          <DocumentPage
            look={documentLookOf(documentDesign)}
            page={params.get("page") === "chapter" ? "chapter" : "cover"}
            sample
          />
        </div>
      ) : (
        <StoryCover model={model} variables={variables} label="" />
      )}
    </DesignDataProvider>,
  );
  requestAnimationFrame(() => {
    document.documentElement.dataset.harness = "ready";
  });
}
