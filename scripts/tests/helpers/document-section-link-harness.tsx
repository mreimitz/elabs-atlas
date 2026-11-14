// DG-147: the hosted section action alone on a page, over the real managed client. The browser
// check (`document-section-link-browser.mjs`) answers its document reads with page routes.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createManagedClient } from "../../../src/managed/client";
import { DocumentSectionLink } from "../../../src/managed/document-section-link";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import { LIGHT_THEME } from "../../../src/themes/app-theme";
import "../../../src/index.css";

setManagedRoutes(true);
const params = new URLSearchParams(location.search);
document.documentElement.setAttribute(
  "data-theme",
  params.get("theme") ?? LIGHT_THEME,
);
const part = params.get("part");
const link = {
  documentId: params.get("doc") ?? "",
  ...(part ? { part } : {}),
  section: params.get("section") ?? "",
};
const client = createManagedClient();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main>
      <DocumentSectionLink link={link} client={() => client} />
    </main>
  </StrictMode>,
);
