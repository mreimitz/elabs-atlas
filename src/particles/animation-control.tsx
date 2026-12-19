import { DropdownMenuCheckboxItem, IconButton } from "@elabs-ai/components-ui";
import { Pause, Play } from "lucide-react";
import { toggleParticles, useParticlePreference } from "./preference";

/** The control's strings, in one place (`conventions/i18n-strings`). */
export const FLOW_ANIMATION_LABELS = {
  item: "Flow animation",
  reduced: "Flow animation off: reduced motion",
  resume: "Resume flow animation",
  pause: "Pause flow animation",
} as const;

/** A drilled-into part's bar (no View options there) and the presentation keep the icon. */
export function FlowAnimationControl() {
  const { paused, reduced } = useParticlePreference();
  const label = reduced
    ? FLOW_ANIMATION_LABELS.reduced
    : paused
      ? FLOW_ANIMATION_LABELS.resume
      : FLOW_ANIMATION_LABELS.pause;
  return (
    <IconButton
      icon={paused || reduced ? <Play /> : <Pause />}
      label={label}
      variant="ghost"
      size="icon-sm"
      aria-disabled={reduced}
      onClick={() => {
        if (!reduced) toggleParticles();
      }}
      className="aria-disabled:opacity-50"
    />
  );
}

/**
 * DG-164 S1 (RS-12 proposal 4.1, owner decision 2026-12-19): the diagram bar's flow animation
 * is an entry of View options, not an icon of its own. Checked while the beams play; with reduced
 * motion it is off and disabled, and says why. An option, not an action: the menu stays open.
 */
export function FlowAnimationMenuItem() {
  const { paused, reduced } = useParticlePreference();
  return (
    <DropdownMenuCheckboxItem
      checked={!paused && !reduced}
      disabled={reduced}
      data-slot="flow-animation-item"
      onCheckedChange={() => {
        if (!reduced) toggleParticles();
      }}
      onSelect={(event) => event.preventDefault()}
    >
      {reduced ? FLOW_ANIMATION_LABELS.reduced : FLOW_ANIMATION_LABELS.item}
    </DropdownMenuCheckboxItem>
  );
}
