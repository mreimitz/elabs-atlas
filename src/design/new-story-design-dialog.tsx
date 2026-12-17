/**
 * DG-548: "New story design" in the Design area's Stories page: an empty story design, with the
 * layouts every story uses and its own colours and fonts, and nothing taken from a published one.
 */
import { managedClient } from "../managed/store";
import {
  NewDesignBody,
  NewDesignDialog,
  type NewDesignDialogProps,
} from "./new-design-dialog";

export const NEW_STORY_DESIGN_LABELS = {
  title: "New story design",
  description:
    "A new story design has the basic slide layouts in neutral colours. It stays a draft in your Personal area until you send it for review.",
  name: "Name",
  placeholder: "For example, Spring campaign",
  id: "Design id",
  idHelp: "Stories name the design by this id. It cannot change later.",
  start: "Start design",
  starting: "Starting design…",
  cancel: "Cancel",
  close: "Close",
  refused: "You can no longer start a story design here. Nothing was created.",
  started: "Story design draft started. Send it for review to publish it.",
} as const;

export function NewStoryDesignDialog({
  open,
  onClose,
  ...rest
}: NewDesignDialogProps) {
  return (
    <NewDesignDialog open={open} onClose={onClose}>
      <NewDesignBody
        {...rest}
        onClose={onClose}
        slot="new-story-design"
        labels={NEW_STORY_DESIGN_LABELS}
        noun="story design"
        create={(design) =>
          managedClient().createDesignDraft({ newStoryDesign: design })
        }
      />
    </NewDesignDialog>
  );
}
