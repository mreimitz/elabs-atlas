/**
 * DG-322 test harness: the Design area prototype on a static page, served by a throwaway Vite
 * server (scripts/tests/design-prototype-browser.mjs). The same `DesignPrototypePage` the dev
 * route `#dev/design-prototype` draws, on fixture data, with no server.
 *
 * Query: `theme=light|dark`, `phone=1`, `longName=1` (every design gets a very long name), plus
 * the page's own `view`, `name`, `state`, `role`, `controls=0`.
 */
import { harnessTheme } from "../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import "../../src/compat/monaco-environment";
import { createRoot } from "react-dom/client";
import { DesignPrototypePage } from "../../src/design/design-area";
import {
  DOCUMENT_DESIGNS,
  STORY_DESIGNS,
  THEMES,
} from "../../src/design/design-fixtures";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
// `phone=1` forces the phone layout; without it the page follows the viewport, as the product does.
const phone = params.get("phone") === "1" ? true : undefined;

if (params.get("longName") === "1")
  for (const design of [...THEMES, ...STORY_DESIGNS, ...DOCUMENT_DESIGNS])
    design.label = `${design.label} for the northern region with every appendix, annex and supplementary reference table kept together, along with the regional rollout notes of each quarter so far`;

const container = document.getElementById("app");
if (container) {
  createRoot(container).render(<DesignPrototypePage forcePhone={phone} />);
  requestAnimationFrame(() => {
    document.documentElement.dataset.harness = "ready";
  });
}
