/**
 * DG-228 D2 harness: the real Create window with a test target whose stories read the
 * starters straight from the release's files (`workspace/templates/`) instead of Public ›
 * Templates, and records what Create would send in `window.__created`. Served by the throwaway
 * Vite server of scripts/tests/story-starters-browser.mjs. Query: `theme=light|dark`.
 */
import { harnessTheme } from "../../harness-theme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import {
  CreateDialog,
  type CreateTarget,
} from "../../../src/home/create-dialog";
import { setCatalogSession } from "../../../src/catalog/catalog-source";
import { configureManaged, managedClient } from "../../../src/managed/store";
import { storyStartSet } from "../../../src/managed/story-starters";
import { packStarterText } from "../../pack-content";

const brand = packStarterText("corporate.story-template.yaml");
const linear = packStarterText("linear-deck.story.md");
const walkthrough = packStarterText("walkthrough-with-detours.story.md");
const demo = packStarterText("demo-story.story.md");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

// Signed in, with the story's design as the server's published snapshot answers it: the sheet
// draws the story before it exists.
setCatalogSession(true);
configureManaged({
  client: Object.assign(Object.create(managedClient()), managedClient(), {
    getPublicationSnapshot: async () => ({
      snapshot: { root: { yaml: brand } },
    }),
  }),
});

const created: { name: string; folder: string; text: string }[] = [];
Object.assign(window, { __created: created });

const tree = [{ path: "f1", name: "Personal", children: [] }];
const target: CreateTarget = {
  initialFolder: () => "f1",
  load: async () => ({ sources: [], files: [], folders: () => tree }),
  roleOf: () => "diagram",
  trail: () => ["Personal"],
  ancestors: () => [],
  create: () => Promise.reject(new Error("The harness creates stories only.")),
  stories: {
    allowed: () => true,
    initialFolder: () => "f1",
    folders: () => tree,
    load: async () =>
      storyStartSet(
        [
          { id: "t1", title: "Linear deck", text: linear },
          { id: "t2", title: "Walkthrough with detours", text: walkthrough },
          { id: "t3", title: "Demo story", text: demo },
        ],
        [{ id: "t0", title: "Corporate", text: brand }],
      ),
    create: async (input) => {
      created.push(input);
      return { open: () => undefined };
    },
  },
};

function App() {
  return <CreateDialog open onOpenChange={() => undefined} target={target} />;
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
document.documentElement.dataset.harness = "ready";
