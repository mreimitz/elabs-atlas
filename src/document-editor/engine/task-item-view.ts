/**
 * DG-158: a GFM task item (`- [ ] text`) inside the visual editor. The list item's own DOM has no
 * checkbox, so a task item showed as a bare line. This view draws the checkbox before the item's
 * text (the `.label_wrapper` the stylesheet places) and clicking it toggles `checked`, which the
 * serializer writes back as `[ ]` or `[x]`. A plain list item renders as before. Plain DOM, so
 * the engine stays React free.
 */
import { listItemSchema } from "@milkdown/kit/preset/commonmark";
import type { Node } from "@milkdown/kit/prose/model";
import type {
  EditorView,
  NodeView,
  ViewMutationRecord,
} from "@milkdown/kit/prose/view";
import { $view } from "@milkdown/kit/utils";

export const TASK_ITEM_LABELS = {
  checkbox: "Done",
} as const;

const isTask = (node: Node) => node.attrs.checked != null;

class TaskItemView implements NodeView {
  dom: HTMLLIElement;
  contentDOM: HTMLElement;
  private input: HTMLInputElement | null = null;
  private node: Node;

  constructor(
    node: Node,
    private view: EditorView,
    private getPos: () => number | undefined,
  ) {
    this.node = node;
    this.dom = document.createElement("li");
    if (!isTask(node)) {
      this.contentDOM = this.dom;
      this.sync();
      return;
    }
    const label = document.createElement("span");
    label.className = "label_wrapper";
    label.contentEditable = "false";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("aria-label", TASK_ITEM_LABELS.checkbox);
    input.addEventListener("mousedown", (event) => event.preventDefault());
    input.addEventListener("change", () => this.toggle());
    label.append(input);
    this.input = input;
    this.contentDOM = document.createElement("div");
    this.dom.append(label, this.contentDOM);
    this.sync();
  }

  /** The item's attributes as the schema's own DOM writes them, and the checkbox state. */
  private sync() {
    const { attrs } = this.node;
    const set = (name: string, value: unknown) => {
      if (value == null) this.dom.removeAttribute(name);
      else this.dom.setAttribute(name, String(value));
    };
    set("data-item-type", isTask(this.node) ? "task" : null);
    set("data-label", attrs.label);
    set("data-list-type", attrs.listType);
    set("data-spread", attrs.spread);
    set("data-checked", attrs.checked);
    if (this.input) {
      this.input.checked = attrs.checked === true;
      this.input.disabled = !this.view.editable;
    }
  }

  private toggle() {
    const pos = this.getPos();
    if (pos === undefined || !this.view.editable) {
      this.sync();
      return;
    }
    this.view.dispatch(
      this.view.state.tr.setNodeMarkup(pos, undefined, {
        ...this.node.attrs,
        checked: !this.node.attrs.checked,
      }),
    );
  }

  update(node: Node) {
    // A task item becoming a plain item (or back) changes the DOM's shape: draw it again.
    if (node.type !== this.node.type || isTask(node) !== isTask(this.node))
      return false;
    this.node = node;
    this.sync();
    return true;
  }

  stopEvent(event: Event) {
    return this.input !== null && event.target === this.input;
  }

  ignoreMutation(mutation: ViewMutationRecord) {
    // The checkbox is the view's own; the item's text is ProseMirror's.
    return (
      this.input?.parentNode?.contains(mutation.target as globalThis.Node) ??
      false
    );
  }
}

/** The list item view: a checkbox for task items, the plain item otherwise. */
export const taskItemView = $view(
  listItemSchema.node,
  () => (node, view, getPos) => new TaskItemView(node, view, getPos),
);
