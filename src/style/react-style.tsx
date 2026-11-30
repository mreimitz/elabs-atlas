import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useTheme } from "@elabs-ai/components-tokens";
import type { ArchDiagram } from "../spec/dialect";
import { BUILTIN_PROFILES } from "./builtins";
import { resolveStyle, themeBindingFor } from "./resolve-style";
import { currentStyleConfig, onStyleConfigChange } from "./config-service";
import type { ResolvedStyle } from "./types";
import { LIGHT_THEME } from "../themes/app-theme";
const fallback = resolveStyle({
  theme: themeBindingFor(LIGHT_THEME),
  profiles: BUILTIN_PROFILES,
});
const StyleContext = createContext<ResolvedStyle>(fallback);
export function useResolvedStyle(ast?: ArchDiagram | null) {
  const { theme } = useTheme();
  const workspace = useSyncExternalStore(
    onStyleConfigChange,
    currentStyleConfig,
  );
  return useMemo(
    () =>
      resolveStyle({
        theme: themeBindingFor(theme),
        workspace,
        diagram: ast?.style,
        profiles: BUILTIN_PROFILES,
      }),
    [theme, workspace, ast?.style],
  );
}
export function DiagramStyleProvider({
  value,
  children,
}: {
  value: ResolvedStyle;
  children: ReactNode;
}) {
  return (
    <StyleContext.Provider value={value}>{children}</StyleContext.Provider>
  );
}
export const useDiagramStyle = () => useContext(StyleContext);
/**
 * DG-416 (RS-36 A2): the diagram's canvas (`"dark"`, or `undefined` for the default), for a node
 * renderer whose drawing a token alone cannot switch. Every host that spreads `canvasVariables`
 * provides it (the lens panes, the live canvas every viewer and embed draws through, the
 * drill-down); outside one it is the default canvas.
 */
const CanvasContext = createContext<ResolvedStyle["canvas"]>(undefined);
export function DiagramCanvasProvider({
  canvas,
  children,
}: {
  canvas: ResolvedStyle["canvas"];
  children: ReactNode;
}) {
  return (
    <CanvasContext.Provider value={canvas}>{children}</CanvasContext.Provider>
  );
}
export const useDiagramCanvas = () => useContext(CanvasContext);
