/**
 * DG-141 step 7: the published UI package as `src/io/export-menu.tsx` and a chart's menu see it
 * in the export menu tests. The menu parts render inline (the real ones portal their content, which static
 * rendering leaves out), so the test reads the entries a menu offers; everything else is the
 * real package. `globalThis.__exportMenuPhone` stands in for a phone's width.
 */
import {
  cloneElement,
  createElement as h,
  type ReactElement,
  type ReactNode,
} from "react";

export * from "@elabs-ai/components-ui";

interface Props {
  children?: ReactNode;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  id?: string;
}

const part =
  (slot: string, role?: string) =>
  ({
    children,
    disabled,
    id,
    "aria-label": label,
    "aria-describedby": describedBy,
  }: Props) =>
    h(
      "div",
      {
        "data-test-menu": slot,
        role,
        "aria-label": label,
        "data-disabled": disabled ? "" : undefined,
        id,
        "aria-describedby": describedBy,
      },
      children,
    );

export const DropdownMenu = part("menu");
// The trigger passes what the tooltip gives it (its `aria-label`) on to its button.
export const DropdownMenuTrigger = ({
  children,
  asChild: _asChild,
  ...rest
}: {
  children: ReactElement;
  asChild?: boolean;
}) => cloneElement(children, rest);
export const DropdownMenuContent = part("content");
export const DropdownMenuSub = part("sub");
export const DropdownMenuSubTrigger = part("sub-trigger");
export const DropdownMenuSubContent = part("sub-content");
export const DropdownMenuItem = part("item", "menuitem");
export const DropdownMenuCheckboxItem = part("item", "menuitemcheckbox");
export const DropdownMenuRadioGroup = part("radios", "group");
export const DropdownMenuRadioItem = part("radio", "menuitemradio");
export const DropdownMenuGroup = part("group", "group");
export const DropdownMenuLabel = part("label");
export const DropdownMenuSeparator = () =>
  h("hr", { "data-test-menu": "separator" });

export function useIsMobile(): boolean {
  return Boolean(
    (globalThis as { __exportMenuPhone?: boolean }).__exportMenuPhone,
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  cancelLabel,
  confirmLabel,
}: {
  open: boolean;
  title: ReactNode;
  description: ReactNode;
  cancelLabel?: string;
  confirmLabel?: string;
}) {
  if (!open) return null;
  return h(
    "div",
    { role: "alertdialog", "data-test-menu": "confirm" },
    h("h2", null, title),
    h("p", null, description),
    h("button", null, cancelLabel),
    h("button", null, confirmLabel),
  );
}
