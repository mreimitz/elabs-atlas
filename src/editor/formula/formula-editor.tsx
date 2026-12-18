/**
 * DG-596 M2b: the formula field of every Atlas asset. This entry is small on purpose: it imports
 * neither Monaco nor `@elabs-ai/components-editor`. The editor code loads when a formula field
 * first opens, and a phone never loads it: it gets the plain field with the same result line.
 */
import { Suspense, lazy, useEffect, useState } from "react";
import { FormulaPlainField } from "./formula-plain-field";
import type { FormulaEditorProps } from "./formula-props";

export type { FormulaEditorProps } from "./formula-props";

/** A failed chunk falls back to the plain field, so the formula stays editable. */
const MonacoFormulaEditor = lazy(() =>
  import("./formula-editor-impl").catch(() => ({ default: FormulaPlainField })),
);

const PHONE_QUERY = "(max-width: 639px), (pointer: coarse)";

/** Below 640 px or on a coarse pointer (touch) the field is plain text. */
export function useFormulaPhone(): boolean {
  const [phone, setPhone] = useState(
    () => typeof matchMedia === "function" && matchMedia(PHONE_QUERY).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia(PHONE_QUERY);
    const on = () => setPhone(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return phone;
}

export function FormulaEditor(props: FormulaEditorProps) {
  const phone = useFormulaPhone();
  if (phone) return <FormulaPlainField {...props} />;
  return (
    <Suspense
      fallback={
        <div
          data-slot="formula-loading"
          className="h-9 rounded-md border border-border bg-muted/40"
          aria-busy="true"
        />
      }
    >
      <MonacoFormulaEditor {...props} />
    </Suspense>
  );
}

export default FormulaEditor;
