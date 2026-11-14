/**
 * DG-158, DG-177: the visual editor's one insert path for a picked reference, used by the
 * reference picker dialog's Insert and by the `@` menu (DG-191): the directive as a leaf node
 * after the block the caret sits in, standing selected.
 */
import type { AtlasEditorHandle } from "../../document-editor/engine/create-editor";
import { atlasLeafSchema } from "../../document-editor/engine/schema";
import { insertBlockAfter } from "../../document-editor/engine/structure";
import type { DirectiveSpec } from "./model";

export function insertDirective(
  handle: AtlasEditorHandle,
  spec: DirectiveSpec,
): void {
  handle.action((ctx) => {
    const view = handle.view();
    const node = atlasLeafSchema
      .type(ctx)
      .create({ name: spec.name, attributes: spec.attributes });
    view.dispatch(insertBlockAfter(view.state, node, "node"));
    view.focus();
  });
}
