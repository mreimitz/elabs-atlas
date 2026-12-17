import { useId, useState } from "react";
import {
  Label,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@elabs-ai/components-ui";
import { managedClient } from "../managed/store";
import {
  NewDesignBody,
  NewDesignDialog,
  type NewDesignDialogProps,
} from "./new-design-dialog";

export const NEW_DOCUMENT_DESIGN_LABELS = {
  title: "New document design",
  description:
    "A new document design uses the Base theme and your chosen page layout. It stays a draft in your Personal area until you send it for review.",
  name: "Name",
  placeholder: "For example, Spring campaign",
  id: "Design id",
  idHelp: "Documents name the design by this id. It cannot change later.",
  start: "Start design",
  starting: "Starting design…",
  cancel: "Cancel",
  close: "Close",
  refused:
    "You can no longer start a document design here. Nothing was created.",
  started: "Document design draft started. Send it for review to publish it.",
} as const;

const FAMILIES = [
  { value: "plain", label: "Plain" },
  { value: "whitepaper", label: "Whitepaper" },
  { value: "basic", label: "Basic" },
] as const;
type Family = (typeof FAMILIES)[number]["value"];

export function NewDocumentDesignDialog({
  open,
  onClose,
  ...rest
}: NewDesignDialogProps) {
  return (
    <NewDesignDialog open={open} onClose={onClose}>
      <NewDocumentDesignBody onClose={onClose} {...rest} />
    </NewDesignDialog>
  );
}

function NewDocumentDesignBody(props: Omit<NewDesignDialogProps, "open">) {
  const id = useId();
  const [family, setFamily] = useState<Family>("plain");
  return (
    <NewDesignBody
      {...props}
      slot="new-document-design"
      labels={NEW_DOCUMENT_DESIGN_LABELS}
      noun="document design"
      create={(design) =>
        managedClient().createDesignDraft({
          newDocumentDesign: { ...design, family },
        })
      }
      after={
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-family`}>Page layout</Label>
          <Select
            value={family}
            onValueChange={(value) => {
              const chosen = FAMILIES.find((entry) => entry.value === value);
              if (chosen) setFamily(chosen.value);
            }}
          >
            <SelectTrigger
              id={`${id}-family`}
              data-slot="new-document-design-family"
              className="w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FAMILIES.map((entry) => (
                <SelectItem key={entry.value} value={entry.value}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      }
    />
  );
}
