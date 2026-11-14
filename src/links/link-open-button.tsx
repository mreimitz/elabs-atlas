/**
 * DG-283: the quiet Open action (owner decision 2026-10-31: "Open behaves exactly as a click").
 * It is the link itself, drawn as a ghost button: an anchor with the authored address and the
 * same click handling, so the shell's link handlers, Ctrl/Cmd-click and middle click treat it
 * exactly as the link in the text. An outside link's Open is a new browser tab.
 */
import { Button } from "@elabs-ai/components-ui";
import type { ComponentProps, ReactNode } from "react";
import type { ClassifiedLink } from "./classify-link";
import {
  followAtlasLink,
  isPlainClick,
  outsideLinkAttributes,
} from "./link-navigation";

export function OpenLinkButton({
  link,
  children,
  label,
  onFollowed,
  variant = "ghost",
  size = "sm",
}: {
  link: Extract<ClassifiedLink, { kind: "atlas" | "outside" }>;
  children: ReactNode;
  /** The accessible name, naming the target. */
  label?: string;
  /** After a plain click was followed (a card or modal closes then). */
  onFollowed?: () => void;
  /** Quiet by default; the refused Preview's only action is an outline button. */
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
}) {
  return (
    <Button asChild variant={variant} size={size}>
      <a
        href={link.href}
        data-slot="link-open"
        aria-label={label}
        {...(link.kind === "outside" ? outsideLinkAttributes : {})}
        onClick={(event) => {
          const followed =
            link.kind === "atlas"
              ? followAtlasLink(event, link)
              : !event.defaultPrevented && isPlainClick(event);
          if (followed) onFollowed?.();
        }}
      >
        {children}
      </a>
    </Button>
  );
}
