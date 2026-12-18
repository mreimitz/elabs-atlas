/**
 * DG-539: a whiteboard scene on the story's print page. The handout keeps one sheet per scene, so
 * a board's sheet holds the whole board, fitted as its overview, and its walkthrough's steps in
 * order, each with its title and caption. Placed content is never read for paper: every placement
 * stands as its neutral placeholder, so the sheet shows nothing a reader of the story may not see.
 * Its own file, imported lazily: a story without whiteboards never loads the board code to print.
 */
import { useLayoutEffect, useState, type ReactNode } from "react";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { appThemes, themeName } from "../../themes/app-theme";
import { ContentThemeScope } from "../../themes/content-theme-context";
import { sceneOfText, type Scene } from "../../whiteboard/scene";
import { stepName } from "../../whiteboard/walkthrough";
import {
  fitTransform,
  transformAttribute,
} from "../../whiteboard/view-transform";
import { BOARD_INK, SceneShape } from "../../whiteboard/whiteboard-view";
import type { LoadedCanvasScene } from "../adapters/canvas-scene";

/** The whole board, fitted into its box once the box has a size. */
function BoardPicture({ scene }: { readonly scene: Scene }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!box) return;
    const measure = () =>
      setSize({ width: box.clientWidth, height: box.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  const transform = fitTransform(scene.home, size.width, size.height, 16);
  return (
    <div
      ref={setBox}
      data-slot="print-whiteboard-board"
      className="relative min-h-0 flex-1 overflow-hidden bg-canvas"
      style={BOARD_INK}
    >
      {size.width > 0 ? (
        <svg className="absolute inset-0 size-full" aria-hidden="true">
          <g transform={transformAttribute(transform)}>
            {scene.items.map((item) => (
              <SceneShape key={item.id} item={item} />
            ))}
          </g>
        </svg>
      ) : null}
    </div>
  );
}

function PrintWhiteboard({
  scene,
  theme,
}: {
  readonly scene: Scene;
  readonly theme: LoadedCanvasScene["contentTheme"];
}) {
  // The theme is set on this box alone: the app around the paper keeps its own.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const board = scene.board;
  const steps = board?.steps ?? [];
  return (
    <div ref={setBox} className="size-full min-h-0 text-foreground">
      {box ? (
        <ThemeProvider
          themes={appThemes}
          defaultTheme={themeName("light")}
          storageKey={null}
          attributeTarget={box}
        >
          <ContentThemeScope theme={theme ?? null}>
            <div
              data-slot="print-whiteboard"
              className="flex size-full min-h-0 flex-col gap-3"
            >
              <BoardPicture scene={scene} />
              {board && steps.length ? (
                <ol
                  data-slot="print-whiteboard-steps"
                  className="flex list-decimal flex-col gap-1 pl-5 text-sm"
                >
                  {steps.map((step) => (
                    <li key={step.id}>
                      <span className="font-medium">
                        {stepName(board, step)}
                      </span>
                      {step.caption ? (
                        <span className="text-muted-foreground">
                          {" "}
                          {step.caption}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : null}
            </div>
          </ContentThemeScope>
        </ThemeProvider>
      ) : null}
    </div>
  );
}

/** The board `loaded` holds with its steps listed; null when the text holds no board. */
export function printWhiteboard(loaded: LoadedCanvasScene): ReactNode | null {
  const read = sceneOfText(loaded.source);
  return read.ok && read.scene.board ? (
    <PrintWhiteboard scene={read.scene} theme={loaded.contentTheme} />
  ) : null;
}
