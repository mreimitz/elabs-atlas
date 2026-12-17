/**
 * DG-551: "Add design" on a theme package draft's page: a further empty story or document design
 * inside the draft. It takes the package's own theme and is released with the package, so the
 * dialog asks only which of the two it is and its name.
 */
import { useState } from "react";
import { managedClient } from "../managed/store";
import { StartChoice } from "./design-start-fields";
import {
  NewDesignBody,
  NewDesignDialog,
  type NewDesignDialogProps,
} from "./new-design-dialog";

export const NEW_PACKAGE_MEMBER_LABELS = {
  title: "Add design",
  description:
    "The new design uses this package's theme and is sent for review with the package.",
  name: "Name",
  placeholder: "For example, Spring campaign",
  id: "Design id",
  idHelp:
    "Stories and documents name the design by this id. It cannot change later.",
  start: "Add design",
  starting: "Adding design…",
  cancel: "Cancel",
  close: "Close",
  refused:
    "You can no longer add a design of this kind here. Nothing was created.",
  started: "Design added to the theme package.",
} as const;

const KINDS = [
  {
    value: "newStoryDesign",
    label: "Story design",
    hint: "Slides, with every standard layout.",
    noun: "story design",
  },
  {
    value: "newDocumentDesign",
    label: "Document design",
    hint: "Pages, with the plain page layout.",
    noun: "document design",
  },
] as const;
type Kind = (typeof KINDS)[number]["value"];

export function NewPackageMemberDialog({
  open,
  onClose,
  ...rest
}: NewDesignDialogProps & { packageDraftId: string }) {
  return (
    <NewDesignDialog open={open} onClose={onClose}>
      <NewPackageMemberBody onClose={onClose} {...rest} />
    </NewDesignDialog>
  );
}

function NewPackageMemberBody({
  packageDraftId,
  ...props
}: Omit<NewDesignDialogProps, "open"> & { packageDraftId: string }) {
  const [kind, setKind] = useState<Kind>("newStoryDesign");
  return (
    <NewDesignBody
      {...props}
      slot="new-package-member"
      labels={NEW_PACKAGE_MEMBER_LABELS}
      noun={KINDS.find((entry) => entry.value === kind)!.noun}
      create={(design) =>
        managedClient().createDesignDraft(
          kind === "newStoryDesign"
            ? { newStoryDesign: design, packageDraftId }
            : { newDocumentDesign: design, packageDraftId },
        )
      }
      before={
        <StartChoice
          slot="new-package-member-kind"
          label="Kind of design"
          options={KINDS}
          value={kind}
          onValue={setKind}
        />
      }
    />
  );
}
