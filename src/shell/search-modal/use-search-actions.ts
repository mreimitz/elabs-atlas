/**
 * DG-482: the actions the search modal runs after `>` and in its empty state: create, Settings,
 * the theme and the two pages, as the command palette had them (unchanged in what they do),
 * then the commands other parts registered (`registerPaletteCommands`).
 */
import { useMemo } from "react";
import {
  FilePlus,
  FolderPlus,
  House,
  Settings,
  SunMoon,
  type LucideIcon,
} from "lucide-react";
import { kindListIcon } from "../../managed/asset-kinds";
import {
  useFolderActions,
  type FocusReturn,
} from "../../managed/folder-actions";
import { personalRootActions } from "../../managed/menu-entries";
import { useKnownFolders, useManagedNav } from "../../managed/store";
import { navigate, type Route } from "../../routes/use-hash";
import { DARK_THEME, LIGHT_THEME } from "../../themes/app-theme";
import { focusWorkspace } from "../focus";
import { useRegisteredCommands } from "../keymap";
import {
  resolveTheme,
  setThemeChoice,
  useThemeChoice,
} from "../theme-preference";
import { SEARCH_LABELS } from "./labels";
import type { SearchAction } from "./types";

export interface ActionContext {
  hosted: boolean;
  restoreFocus: () => void;
  run: (action: () => void, focusAfter?: () => void) => void;
  handOff: (action: () => void) => void;
  onOpenSettings: () => void;
}

export function useSearchActions({
  hosted,
  restoreFocus,
  run,
  handOff,
  onOpenSettings,
}: ActionContext): SearchAction[] {
  // A dialog the modal opened hands focus back to where it was before the modal; a created
  // diagram opens and its tab takes focus instead.
  const focus: FocusReturn = (request) =>
    request.kind === "create"
      ? (done) => {
          if (!done) restoreFocus();
        }
      : () => restoreFocus();
  const { personalActions } = useFolderActions(focus);
  const root = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root : null,
  );
  const known = useKnownFolders();
  const theme = resolveTheme(useThemeChoice());
  const registered = useRegisteredCommands();
  const own =
    hosted && root ? personalRootActions(personalActions, root, known) : null;
  const action = (
    id: string,
    title: string,
    icon: LucideIcon,
    open: () => void,
    keywords: readonly string[] = [],
  ): SearchAction => ({ id, title, keywords, icon, run: open });
  const go = (route: Route) => () => run(() => navigate(route), focusWorkspace);
  const newDiagram = own?.newDiagram;
  const newFolder = own?.newFolder;
  // `run`, `handOff` and `restoreFocus` read refs and stores only: new closures each render.
  return useMemo(
    () => [
      ...(newDiagram && root
        ? [
            action(
              "new-diagram",
              SEARCH_LABELS.newDiagram,
              FilePlus,
              () => handOff(() => newDiagram(root)),
              ["create"],
            ),
            action(
              "new-document",
              SEARCH_LABELS.newDocument,
              kindListIcon("doc"),
              () => handOff(() => newDiagram(root, "doc")),
              ["create", "markdown"],
            ),
            action(
              "new-story",
              SEARCH_LABELS.newStory,
              kindListIcon("story"),
              () => handOff(() => newDiagram(root, "story")),
              ["create", "slides", "presentation"],
            ),
          ]
        : []),
      ...(own?.newProject && root
        ? [
            action(
              "new-project",
              SEARCH_LABELS.newProject,
              kindListIcon("project"),
              () => handOff(() => own.newProject?.(root)),
              ["create"],
            ),
          ]
        : []),
      ...(own?.newProduct && root
        ? [
            action(
              "new-product",
              SEARCH_LABELS.newProduct,
              kindListIcon("product"),
              () => handOff(() => own.newProduct?.(root)),
              ["create"],
            ),
          ]
        : []),
      ...(newFolder && root
        ? [
            action(
              "new-folder",
              SEARCH_LABELS.newFolder,
              FolderPlus,
              () => handOff(() => newFolder(root)),
              ["create"],
            ),
          ]
        : []),
      action(
        "settings",
        SEARCH_LABELS.settings,
        Settings,
        () => handOff(onOpenSettings),
        ["preferences"],
      ),
      action(
        "theme",
        SEARCH_LABELS.switchTheme,
        SunMoon,
        () =>
          run(() =>
            setThemeChoice(theme === DARK_THEME ? LIGHT_THEME : DARK_THEME),
          ),
        ["dark", "light"],
      ),
      action("home", SEARCH_LABELS.goHome, House, go({ kind: "home" })),
      action(
        "catalog",
        SEARCH_LABELS.goCatalog,
        kindListIcon("catalog-entry"),
        go({ kind: "catalog" }),
      ),
      ...registered.map((command): SearchAction => ({
        id: `registry:${command.group}:${command.id}`,
        title: command.label,
        keywords: command.keywords,
        icon: Settings,
        shortcut: command.shortcut,
        run: () => run(command.run),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      root,
      newDiagram,
      newFolder,
      own?.newProject,
      own?.newProduct,
      theme,
      registered,
      onOpenSettings,
    ],
  );
}
