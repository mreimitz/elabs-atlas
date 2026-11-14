/**
 * DG-132 (owner decisions 2026-10-27): the warning shown before a move, or a narrower folder
 * access list, leaves people unable to open diagrams or documents that use what changes. The
 * server says only yes or no (`locksOutDiagramUsers`), so the warning names no diagram,
 * person or count. The action stays disabled until "I understand" is ticked, and then sends
 * `acknowledgeLockout: true`; the server refuses the change without it.
 */
import { useId } from "react";
import { ShieldAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Checkbox,
  Label,
} from "@elabs-ai/components-ui";

export const LOCKOUT_LABELS = {
  warning:
    "Some people who use this in their diagrams or documents will no longer be able to open them.",
  confirm: "I understand",
} as const;

export function LockoutWarning({
  acknowledged,
  onAcknowledgedChange,
  disabled = false,
}: {
  acknowledged: boolean;
  onAcknowledgedChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Alert variant="warning" data-slot="managed-lockout">
      <ShieldAlert aria-hidden="true" />
      <AlertDescription className="flex flex-col gap-3">
        <span>{LOCKOUT_LABELS.warning}</span>
        <span className="flex items-start gap-2">
          <Checkbox
            id={`${id}-lockout`}
            checked={acknowledged}
            disabled={disabled}
            onCheckedChange={(value) => onAcknowledgedChange(value === true)}
          />
          <Label htmlFor={`${id}-lockout`} className="font-normal">
            {LOCKOUT_LABELS.confirm}
          </Label>
        </span>
      </AlertDescription>
    </Alert>
  );
}
