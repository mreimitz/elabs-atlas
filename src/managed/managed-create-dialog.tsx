/**
 * Hosted New diagram (owner decision of 2026-10-06): local mode's Create dialog, saving to the
 * managed server (`create-target.ts`). Loaded when first opened: the dialog and its stores are
 * not part of the sidebar's or Home's own module graph.
 */
import { CreateDialog, type CreateDialogProps } from "../home/create-dialog";
import { managedCreateTarget } from "./create-target";

export default function ManagedCreateDialog(
  props: Omit<CreateDialogProps, "target">,
) {
  return <CreateDialog {...props} target={managedCreateTarget} />;
}
