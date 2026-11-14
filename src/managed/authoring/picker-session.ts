/**
 * DG-139: the reference picker's session and the autosave hold it carries. Atlas opens the
 * picker (Monaco's suggest widget fed by `provider.ts`) from a slash command or a typed `@` or
 * `[[`; while the person types the query, the half-typed reference sits inside the directive
 * (`::diagram{ref="Zephyrg"}`), and a shared document's save of it would be refused. So the
 * session holds autosave while it is armed (`holdAutosave` in `managed-editing.ts`) and releases
 * the hold when it ends; the save then follows once. Setting `armed` takes or releases the hold,
 * so every place that ends the session (an acceptance, an undo or redo, the context ending in
 * `authoring-aids.tsx`) releases it too. React-free, on Monaco's public `ICodeEditor` events.
 */
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";

/** The editor events that end a session. */
export type PickerEditor = Pick<
  MonacoCodeEditor,
  "onKeyDown" | "onDidBlurEditorText" | "onDidChangeCursorPosition"
>;

export interface PickerSession {
  /** True while the picker was opened by Atlas; setting it takes or releases the hold. */
  armed: boolean;
  /** The line the picker was opened on. */
  line: number;
  /**
   * Ends the session on Escape (it closes the suggest widget), when the editor loses focus and
   * when the caret leaves the line. A session arms only while attached; detaching (an unmount,
   * another editor, a read-only editor) ends it. Returns the detach, safe to call twice.
   */
  attach(editor: PickerEditor): () => void;
}

/** `hold` takes an autosave hold and returns its release. */
export function createPickerSession(hold: () => () => void): PickerSession {
  let release: (() => void) | null = null;
  let attached = 0;
  const end = () => {
    session.armed = false;
  };
  const session: PickerSession = {
    line: 0,
    get armed() {
      return release !== null;
    },
    set armed(value: boolean) {
      if (value && release === null && attached > 0) release = hold();
      else if (!value && release !== null) {
        const done = release;
        release = null;
        done();
      }
    },
    attach(editor) {
      attached++;
      const listening = [
        editor.onKeyDown((event) => {
          if (event.browserEvent.key === "Escape") end();
        }),
        editor.onDidBlurEditorText(end),
        editor.onDidChangeCursorPosition((event) => {
          if (event.position.lineNumber !== session.line) end();
        }),
      ];
      let detached = false;
      return () => {
        if (detached) return;
        detached = true;
        for (const listener of listening) listener.dispose();
        attached--;
        end();
      };
    },
  };
  return session;
}
