/**
 * DG-158: the visual editor's engine, apart from React. `createAtlasEditor` mounts a Milkdown
 * editor (CommonMark, GFM, history, clipboard, cursor, trailing paragraph, the Atlas dialect of
 * `schema.ts`) into a DOM element and gives back the handle the toolbar, the write-back and the
 * tests use: the Markdown as the editor would write it, the parse-then-serialize of any text
 * (the spelling the write-back compares with), the ProseMirror view and the command runner.
 *
 * Who calls it: the React surface (`visual-editor.tsx`) for the page, the Node tests with jsdom
 * for the round-trip proofs. Nothing here reads Atlas state.
 */
import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  parserCtx,
  rootCtx,
  serializerCtx,
  commandsCtx,
} from "@milkdown/kit/core";
import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { cursor, dropCursorConfig } from "@milkdown/kit/plugin/cursor";
import { history } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { trailing } from "@milkdown/kit/plugin/trailing";
import {
  commonmark,
  remarkPreserveEmptyLinePlugin,
} from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import { getMarkdown, replaceAll } from "@milkdown/kit/utils";
import type { CmdKey } from "@milkdown/kit/core";
import { block } from "@milkdown/kit/plugin/block";
import { fromEngineFences, toEngineFences } from "./fences";
import { chartIdPaste } from "./chart-ids";
import { atlasKeymap } from "./keymap";
import { modalMarkers } from "./modal-markers";
import { atlasSearch } from "./search";
import { atlasSchemaPlugins } from "./schema";
import { atlasSpacePlugins } from "./spaces";
import { taskItemView } from "./task-item-view";

/**
 * The CommonMark preset without its empty-line keeper: that plugin writes an empty paragraph
 * as `<br />`, raw HTML the Atlas renderer never draws. An empty paragraph writes nothing.
 */
const emptyLineParts = new Set<unknown>(remarkPreserveEmptyLinePlugin.flat());
const commonmarkWithoutEmptyLines = commonmark
  .flat(Infinity)
  .filter((plugin) => !emptyLineParts.has(plugin)) as MilkdownPlugin[];

export interface AtlasEditorOptions {
  root: HTMLElement;
  /** The body the editor opens with. */
  defaultValue: string;
  readOnly?: boolean;
  ariaLabel?: string;
  /** Every change, with the editor's own serialization of the whole body. */
  onMarkdown?: (markdown: string) => void;
  /** Plugins added after the dialect (views, the toolbar's selection watch, block handles). */
  plugins?: MilkdownPlugin[];
  /** Runs inside the editor's config step, after the defaults. */
  configure?: (ctx: Ctx) => void;
}

export interface AtlasEditorHandle {
  editor: Editor;
  /** The editor's view (throws before the editor is ready). */
  view(): EditorView;
  /** The body as the editor writes it. */
  markdown(): string;
  /** `text` parsed and serialized by this editor's pipeline. */
  normalize(text: string): string;
  /** `text` parsed by this editor's pipeline, as a document (the editor is not changed). */
  parse(text: string): ProseNode;
  /** Replaces the whole document (an outside change). */
  replace(markdown: string): void;
  /** Runs a Milkdown command by its key. */
  call<T>(key: CmdKey<T>, payload?: T): boolean;
  /** Runs `fn` with the editor context. */
  action<T>(fn: (ctx: Ctx) => T): T;
  destroy(): Promise<void>;
}

/** Creates and mounts the editor; resolves once it is ready. */
export async function createAtlasEditor(
  options: AtlasEditorOptions,
): Promise<AtlasEditorHandle> {
  const {
    root,
    defaultValue,
    readOnly = false,
    ariaLabel = "Document",
    onMarkdown,
    plugins = [],
    configure,
  } = options;
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, toEngineFences(defaultValue));
      ctx.update(editorViewOptionsCtx, (prev) => ({
        ...prev,
        editable: () => !readOnly,
        attributes: {
          ...(prev.attributes as Record<string, string> | undefined),
          "aria-label": ariaLabel,
          "data-slot": "atlas-visual-editor-surface",
          class: "atlas-visual-editor",
        },
      }));
      if (onMarkdown)
        ctx.get(listenerCtx).markdownUpdated((_, markdown, previous) => {
          if (markdown !== previous) onMarkdown(fromEngineFences(markdown));
        });
      // The drop indicator: a 3 px line in the theme's colour (`visual-editor.css`).
      ctx.set(dropCursorConfig.key, {
        width: 3,
        color: false,
        class: "atlas-drop-indicator",
      });
      configure?.(ctx);
    })
    .use(commonmarkWithoutEmptyLines)
    .use(gfm)
    .use(taskItemView)
    .use(history)
    .use(clipboard)
    .use(cursor)
    .use(trailing)
    .use(listener)
    .use(atlasSchemaPlugins)
    .use(atlasSpacePlugins)
    .use(atlasKeymap)
    .use(chartIdPaste)
    .use(block)
    .use(modalMarkers)
    .use(atlasSearch)
    .use(plugins);
  await editor.create();
  const action = <T>(fn: (ctx: Ctx) => T): T => editor.action(fn);
  return {
    editor,
    action,
    view: () => action((ctx) => ctx.get(editorViewCtx)),
    markdown: () => fromEngineFences(editor.action(getMarkdown())),
    normalize: (text) =>
      action((ctx) => {
        const parse = ctx.get(parserCtx) as (md: string) => ProseNode;
        const serialize = ctx.get(serializerCtx) as (doc: ProseNode) => string;
        return fromEngineFences(serialize(parse(toEngineFences(text))));
      }),
    parse: (text) =>
      action((ctx) =>
        (ctx.get(parserCtx) as (md: string) => ProseNode)(toEngineFences(text)),
      ),
    replace: (markdown) => editor.action(replaceAll(toEngineFences(markdown))),
    call: (key, payload) =>
      action((ctx) => ctx.get(commandsCtx).call(key, payload)),
    destroy: async () => {
      await editor.destroy();
    },
  };
}
