/**
 * DG-260: the `pick` a profile Form hands its organizer and its single-document fields: the
 * reference picker in its choose-only mode (`reference-picker-dialog.tsx`, `choose`). Each call
 * names its rule (the kinds the field takes, and the folder it is locked to for a "below the
 * folder" field, RS-23 §2) and answers the chosen workspace document's id, or `null` when the
 * person closes the picker.
 */
import { useCallback, useRef, useState, type ReactNode } from "react";
import { ReferencePickerDialog } from "../reference-picker/reference-picker-dialog";
import type { ChooseRule } from "../reference-picker/model";

/** One field's picker: its rule and the title the dialog shows. */
export interface PickRequest extends ChooseRule {
  title: string;
}

export function usePickDocument(selfId: string | null): {
  pick: (request: PickRequest) => Promise<string | null>;
  dialog: ReactNode;
} {
  const [request, setRequest] = useState<PickRequest | null>(null);
  const answer = useRef<((id: string | null) => void) | null>(null);
  const settle = (id: string | null) => {
    answer.current?.(id);
    answer.current = null;
    setRequest(null);
  };
  const pick = useCallback(
    (next: PickRequest) =>
      new Promise<string | null>((resolve) => {
        answer.current?.(null);
        answer.current = resolve;
        setRequest(next);
      }),
    [],
  );
  const dialog = (
    <ReferencePickerDialog
      open={request !== null}
      selfId={selfId}
      onClose={() => settle(null)}
      choose={{
        kinds: request?.kinds ?? [],
        ...(request?.scope ? { scope: request.scope } : {}),
        title: request?.title,
        onChoose: (chosen) =>
          settle(chosen.source === "ws" ? chosen.documentId : null),
      }}
    />
  );
  return { pick, dialog };
}
