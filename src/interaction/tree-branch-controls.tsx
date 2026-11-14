import {
  DropdownMenuItem,
  DropdownMenuLabel,
  IconButton,
} from "@elabs-ai/components-ui";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useToolbarTreeBranches } from "./tree-toolbar-store";

const LABELS = {
  expand: "Expand all branches",
  collapse: "Collapse all branches",
  walking: "Branches stay expanded during the walkthrough",
};

/**
 * Same icon order and menu entries as zone controls. `compact`: menu entries (the compact bar's
 * options menu, the wide bar's View options); `walkingHint` adds the walkthrough reason under
 * them while a story step holds the branches open (the icons' tooltip said it).
 */
export function TreeBranchControls({
  compact = false,
  walkingHint = false,
}: {
  compact?: boolean;
  walkingHint?: boolean;
}) {
  const branches = useToolbarTreeBranches();
  if (!branches || (!branches.canExpand && !branches.canCollapse)) return null;
  const items = [
    {
      label: LABELS.collapse,
      Icon: ChevronsDownUp,
      action: branches.collapseAll,
      available: branches.canCollapse,
    },
    {
      label: LABELS.expand,
      Icon: ChevronsUpDown,
      action: branches.expandAll,
      available: branches.canExpand,
    },
  ];
  if (compact)
    return (
      <>
        {items.map(({ label, Icon, action, available }) => (
          <DropdownMenuItem
            key={label}
            disabled={branches.disabled || !available}
            onSelect={action}
          >
            <Icon aria-hidden="true" />
            {label}
          </DropdownMenuItem>
        ))}
        {walkingHint && branches.disabled ? (
          // `max-w-56`: wraps instead of widening the menu.
          <DropdownMenuLabel className="max-w-56 pt-0 text-caption font-normal">
            {LABELS.walking}
          </DropdownMenuLabel>
        ) : null}
      </>
    );
  return (
    <div
      data-slot="tree-branch-controls"
      className="flex items-center gap-1"
      role="group"
      aria-label="Tree branches"
    >
      {items.map(({ label, Icon, action, available }) => (
        <IconButton
          key={label}
          label={branches.disabled ? `${label}: ${LABELS.walking}` : label}
          icon={<Icon />}
          variant="ghost"
          size="icon-sm"
          disabled={branches.disabled || !available}
          onClick={action}
        />
      ))}
    </div>
  );
}
