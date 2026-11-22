/**
 * DG-367 milestone 5: the transition picker at its four levels (design, story, scene,
 * connection; the last two compact, as the inspectors mount them), the story-level popover of
 * the page's edit bar, as a person sees them. Each
 * change is listed under the pickers, so a browser run reads what a click wrote.
 */
import { harnessTheme } from "../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { PageEditBar } from "../../src/story-player/explore/page-edit-tools";
import { TransitionPicker } from "../../src/design/transition-picker";
import { inheritedTransition } from "../../src/design/transition-model";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const DESIGN = {
  stage: { transition: "fade" },
  motion: {
    transitions: ["none", "fade", "slide", "zoom"],
    meaning: { continue: "slide", explore: "zoom" },
  },
} as const;
const OFFERED = ["none", "fade", "slide", "zoom"] as const;

function Harness() {
  const [log, setLog] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string | null>>({
    design: "fade",
    story: null,
    scene: "zoom",
    connection: null,
  });
  const set = (level: string) => (next: string | null) => {
    setValues((all) => ({ ...all, [level]: next }));
    setLog((all) => [...all, `${level}=${next}`]);
  };
  const noop = () => undefined;
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <PageEditBar
        edit={
          {
            canUndo: false,
            canRedo: false,
            onUndo: noop,
            onRedo: noop,
            onArrange: noop,
            transitionDesign: DESIGN,
            offeredTransitions: OFFERED,
            storyTransition: values.story,
            onStoryTransition: set("story"),
          } as never
        }
      />
      <div className="grid gap-6 sm:grid-cols-2">
        <TransitionPicker
          label="Slide transition (Design area)"
          value={values.design}
          offered={OFFERED}
          inherited={inheritedTransition("stage", {})}
          canInherit={false}
          editable
          onChange={(next) => next && set("design")(next)}
        />
        <TransitionPicker
          label="Story transition"
          value={values.story}
          offered={OFFERED}
          inherited={inheritedTransition("story", { design: DESIGN })}
          editable
          onChange={set("story")}
        />
        <TransitionPicker
          label="Transition into this scene"
          value={values.scene}
          offered={OFFERED}
          inherited={inheritedTransition("scene", {
            design: DESIGN,
            story: values.story,
          })}
          editable
          onChange={set("scene")}
          hint="Plays when a reader arrives here. A connection's own transition wins."
          compact
        />
        <TransitionPicker
          label="Connection transition"
          value={values.connection}
          offered={["fade", "zoom"]}
          inherited={inheritedTransition("connection", {
            design: DESIGN,
            story: values.story,
            scene: values.scene,
            meaning: "explore",
          })}
          editable
          onChange={set("connection")}
          compact
        />
      </div>
      <p data-log="" className="font-mono text-meta">
        {log.join(" ")}
      </p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
document.documentElement.dataset.harness = "ready";
