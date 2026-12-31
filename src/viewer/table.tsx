/** DG-591: the script of a table's offline page (`scripts/build-viewer.mjs`, `table-html.ts`). */
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { appThemes, installSchemeMarker } from "../themes/app-theme";
import { readTableSnapshot } from "./table-snapshot";
import { TablePage } from "./table-view";
import "../index.css";

const root = document.getElementById("root")!;
try {
  const snapshot = readTableSnapshot(
    document.getElementById("atlas-snapshot")?.textContent,
  );
  installSchemeMarker();
  createRoot(root).render(
    <ThemeProvider
      themes={appThemes}
      defaultTheme={snapshot.theme}
      storageKey={null}
      motionStorageKey={null}
    >
      <TooltipProvider>
        <TablePage snapshot={snapshot} />
      </TooltipProvider>
    </ThemeProvider>,
  );
} catch (error) {
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent =
    error instanceof Error
      ? error.message
      : "This downloaded file could not be opened.";
  root.replaceChildren(message);
  throw error;
}
