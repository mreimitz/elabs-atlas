import assert from "node:assert/strict";
import { test } from "node:test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { parse } from "yaml";

test("documentation edits preserve the file and undo across lenses, without weakening YAML and drill guards", async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = {
    location: { hash: "#d/proof.yaml", pathname: "/", search: "" },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
  };
  const vite = await testViteServer({ configFile: false, logLevel: "silent" });
  try {
    const { diagramActions, diagramStore } = await vite.ssrLoadModule(
      "/src/state/diagram-store.ts",
    );
    const { lensStore } = await vite.ssrLoadModule("/src/shell/lens-store.ts");
    const { modeStore } = await vite.ssrLoadModule("/src/shell/mode-store.ts");
    const { modeActions } = await vite.ssrLoadModule(
      "/src/shell/mode-store.ts",
    );
    const { navigate } = await vite.ssrLoadModule("/src/routes/use-hash.ts");
    const { registerAuthoringFlush } = await vite.ssrLoadModule(
      "/src/state/authoring-flush.ts",
    );
    const { workspaceActions } = await vite.ssrLoadModule(
      "/src/workspace/workspace-store.ts",
    );
    const { historyActions, installHistory } = await vite.ssrLoadModule(
      "/src/state/history.ts",
    );
    globalThis.document = { activeElement: null };
    const original =
      '# Keep this comment\ndiagram: "1"\ntitle: Example\ndescription: Brief summary\nnodes: [{id: a}]\n';
    diagramActions.load(original, "proof.yaml");
    modeStore.set({ modes: { "proof.yaml": "edit" } });
    const stop = installHistory();
    try {
      lensStore.set({ lens: "visual", target: "visual", position: 1 });
      diagramActions.setText("should never replace the diagram");
      assert.equal(diagramStore.get().text, original);
      const markdown = "## Context\n\nA useful **decision**.\n";
      diagramActions.setDocumentation(markdown);
      assert.ok(diagramStore.get().text.startsWith(original));
      assert.equal(parse(diagramStore.get().text).documentation, markdown);
      assert.equal(parse(diagramStore.get().text).description, "Brief summary");
      lensStore.set({ lens: "technical", target: "technical", position: 0 });
      historyActions.undo();
      assert.equal(diagramStore.get().text, original);
      window.location.hash = "#d/proof.yaml&into=component";
      diagramActions.setDocumentation("Forbidden drill edit");
      assert.equal(diagramStore.get().text, original);
      window.location.hash = "#v/proof.yaml";
      diagramActions.setDocumentation("Forbidden published edit");
      assert.equal(diagramStore.get().text, original);
      window.location.hash = "#d/proof.yaml";
      diagramActions.setDocumentation("Good text");
      const before = diagramStore.get().text;
      assert.throws(
        () => diagramActions.setDocumentation("x".repeat(100001)),
        /too large/,
      );
      assert.equal(diagramStore.get().text, before);
      diagramActions.setDocumentation("");
      assert.equal(diagramStore.get().text, original);
      // A failed capture must abort closing, navigation and writes, retaining the editor.
      const blocked = registerAuthoringFlush(() => false);
      try {
        modeActions.setMode("view");
        assert.equal(modeStore.get().modes["proof.yaml"], "edit");
        navigate({ kind: "home" });
        assert.equal(window.location.hash, "#d/proof.yaml");
        assert.equal((await workspaceActions.saveNow()).kind, "failed");
      } finally {
        blocked();
      }
      const pending = registerAuthoringFlush(() => {
        diagramActions.setDocumentation("Last words before leaving");
        return true;
      });
      try {
        modeActions.setMode("view");
        assert.equal(
          parse(diagramStore.get().text).documentation,
          "Last words before leaving",
        );
        assert.equal(modeStore.get().modes["proof.yaml"], "view");
        navigate({ kind: "home" });
        assert.equal(window.location.hash, "#home");
      } finally {
        pending();
      }
    } finally {
      diagramActions.recompile();
      stop();
    }
  } finally {
    await vite.close();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
