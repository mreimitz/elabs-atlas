import { TreeBranchControls } from "../interaction/tree-branch-controls";
import { FlowAnimationControl } from "../particles/animation-control";
import { useEffect, useLayoutEffect } from "react";
import { LayoutGrid, Network } from "lucide-react";
import { createRoot } from "react-dom/client";
import { ThemeProvider, defineTheme } from "@elabs-ai/components-tokens";
import {
  Button,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { CanvasPane } from "../panes/canvas-pane";
import { DrillDownView } from "../interaction/drill-down-view";
import { DrillBreadcrumb } from "../interaction/drill-breadcrumb";
import {
  diagramActions,
  diagramStore,
  useDiagram,
} from "../state/diagram-store";
import { lensActions, useLens } from "../shell/lens-store";
import { detailLevelActions } from "../shell/detail-level-store"; // DG-234
import {
  DetailLevelAnnouncer,
  DetailLevelToggle,
} from "../shell/detail-level-control"; // DG-234
import { navigate, parseRoute, useRoute } from "../routes/use-hash";
import { registerIconPacks } from "./adapters/icons";
import { provideFrameView } from "../nodes/frame-slot";
import { snapshot } from "./snapshot";
import { readFigureFrames } from "./figure-frames"; // DG-476
import { PublishedFigureFramesContext } from "../nodes/illustration/use-live-figure";
import { provideEmbeddedThemeFonts } from "../design/theme-typefaces-client"; // DG-549
import { kindHasErdDetail, kindHasLensSwitch } from "../chrome/kind-chrome"; // DG-92, DG-95
import {
  ErdDetailAnnouncer,
  ErdDetailToggle,
} from "../shell/erd-detail-control"; // DG-95 E5
import { diagramKind } from "../spec/dialect/types";
import { ContentThemeScope } from "../themes/content-theme-context";
import "../index.css";
import { installSchemeMarker } from "../themes/app-theme";
import "../illustration/runtime/illustration-runtime.css"; // DG-173
import "../illustration/runtime/illustration-motion.css"; // DG-183
const LABELS = {
  back: "Back to main diagram",
  view: "Diagram view",
  technical: "Technical",
  visual: "Visual",
  untitled: "Published diagram",
};
const initial = parseRoute(window.location.hash);
const path =
  initial.kind === "doc" &&
  initial.path &&
  Object.hasOwn(snapshot.documents, initial.path)
    ? initial.path
    : snapshot.root;
if (initial.kind !== "doc" || initial.path !== path)
  window.history.replaceState(null, "", `#d/${path}`);
// DG-234: the detail level the link names (`?detail=`), else the one it was published at.
detailLevelActions.start(snapshot.detail);
// DG-549 part 2: the theme's font files come only from the file itself, never the network.
provideEmbeddedThemeFonts(snapshot.themeFonts ?? null);
diagramActions.load(snapshot.documents[path]!, path);
registerIconPacks();
// DG-116: frames drawing another kind's diagram (the hosts may not import their renderer).
provideFrameView(() => import("../nodes/frame-view"));
// The neutral `data-color-scheme` marker follows the applied theme, as in the app.
installSchemeMarker();
function Viewer() {
  const route = useRoute();
  const title = useDiagram((state) => state.drawn.ast?.title);
  // DG-92: a kind without both lenses (a sequence) shows no Technical/Visual switch.
  const lensSwitch = useDiagram((state) =>
    kindHasLensSwitch(diagramKind(state.drawn.ast)),
  );
  const erdDetail = useDiagram((state) =>
    kindHasErdDetail(diagramKind(state.drawn.ast)),
  );
  const target = useLens((state) => state.target);
  const path =
    route.kind === "doc" &&
    route.path &&
    Object.hasOwn(snapshot.documents, route.path)
      ? route.path
      : snapshot.root;
  useLayoutEffect(() => {
    if (route.kind !== "doc" || route.path !== path)
      navigate({ kind: "doc", path }, { replace: true });
    if (diagramStore.get().path !== path) {
      lensActions.settleForDocument();
      diagramActions.load(snapshot.documents[path]!, path);
    }
  }, [path, route]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== "Escape" ||
        route.kind !== "doc" ||
        !route.present ||
        route.into?.length ||
        (event.target instanceof Element &&
          event.target.closest(
            "input,textarea,[contenteditable],[role=menu],[role=dialog]",
          ))
      )
        return;
      event.preventDefault();
      navigate({ ...route, present: false });
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [route]);
  const into = route.kind === "doc" ? route.into : undefined;
  return (
    <main
      className="flex h-dvh min-h-0 flex-col bg-background text-foreground"
      id="diagram-workspace"
      tabIndex={-1}
    >
      <header className="bg-hairline-stripes flex min-w-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        {into?.length && route.kind === "doc" ? (
          <DrillBreadcrumb route={route} />
        ) : (
          <>
            <Text className="min-w-32 flex-1 truncate">
              {title ?? LABELS.untitled}
            </Text>
            {path !== snapshot.root ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate({ kind: "doc", path: snapshot.root })}
              >
                {LABELS.back}
              </Button>
            ) : null}
            {lensSwitch ? (
              <ToggleGroup
                type="single"
                role="radiogroup"
                variant="segmented"
                size="sm"
                value={target}
                onValueChange={(value) => {
                  if (value === "technical" || value === "visual")
                    lensActions.setLens(value);
                }}
                aria-label={LABELS.view}
              >
                {[
                  {
                    value: "technical",
                    label: LABELS.technical,
                    Icon: Network,
                  },
                  { value: "visual", label: LABELS.visual, Icon: LayoutGrid },
                ].map(({ value, label, Icon }) => (
                  <Tooltip key={value}>
                    <TooltipTrigger asChild>
                      <ToggleGroupItem
                        value={value}
                        aria-label={label}
                        className="w-8 px-0"
                      >
                        <Icon aria-hidden="true" />
                      </ToggleGroupItem>
                    </TooltipTrigger>
                    <TooltipContent>{label}</TooltipContent>
                  </Tooltip>
                ))}
              </ToggleGroup>
            ) : null}
            {/* DG-234: the technical lens's detail level, beside the lens switch. */}
            {lensSwitch ? <DetailLevelToggle /> : null}
            {lensSwitch ? <DetailLevelAnnouncer /> : null}
            {/* DG-95 E5: an ERD's All columns | Keys | Names, as on the canvas (view state;
                the published picture equals the canvas picture for the same mode). */}
            {erdDetail ? <ErdDetailToggle shortcut={false} /> : null}
            {erdDetail ? <ErdDetailAnnouncer /> : null}
          </>
        )}
        {!(into?.length && route.kind === "doc" && route.present) ? (
          <TreeBranchControls />
        ) : null}
        {!(route.kind === "doc" && route.present) &&
        (into?.length || target === "technical") ? (
          <FlowAnimationControl />
        ) : null}
      </header>
      <section className="relative min-h-0 flex-1">
        {/* DG-324: the content's theme stops at the content; the controls above are the shell's. */}
        <ContentThemeScope theme={snapshot.contentTheme}>
          <div
            className="absolute inset-0"
            style={{ visibility: into?.length ? "hidden" : undefined }}
            inert={into?.length ? true : undefined}
          >
            <CanvasPane
              presenting={route.kind === "doc" && route.present === true}
            />
          </div>
          {into?.length ? <DrillDownView chain={into} /> : null}
        </ContentThemeScope>
      </section>
    </main>
  );
}
const figureFrames = readFigureFrames(document);
createRoot(document.getElementById("root")!).render(
  <ThemeProvider
    themes={[
      defineTheme({
        value: snapshot.theme,
        label: snapshot.theme,
        dark: snapshot.theme.endsWith("dark"),
      }),
    ]}
    defaultTheme={snapshot.theme}
    storageKey={null}
    motionStorageKey={null}
  >
    <TooltipProvider>
      {/* DG-476 slice 3: the frames drawn at publish time for figures in a shader style. */}
      <PublishedFigureFramesContext.Provider value={figureFrames}>
        <Viewer />
      </PublishedFigureFramesContext.Provider>
    </TooltipProvider>
  </ThemeProvider>,
);
