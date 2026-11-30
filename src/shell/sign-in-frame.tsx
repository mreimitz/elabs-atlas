import type { ReactNode } from "react";
import { organizationShortName } from "../pack/wording";
import { BrandLogo } from "./brand-logo";
import {
  BlueprintGrid,
  PanelTarget,
  SignInBackdrop,
  SignInDrawing,
} from "./sign-in-art";

export const SIGN_IN_PANEL = {
  title: "One source, every view.",
  body: "Write your architecture once in YAML, then read it as a technical map, a visual picture or a guided story.",
} as const;

/**
 * The signed-out sheet: the split card, crop-marked on the sheet, the sign-in on the start
 * side and what Atlas does on the end side. The sign-in screen and the personal sign-in page
 * (DG-397) draw their start side inside it.
 */
export function SignInFrame({
  titleId,
  slot,
  notice,
  sheet = "Sheet 00 · Sign in",
  children,
}: {
  /** The heading inside `children` that names the page. */
  titleId: string;
  /** `data-slot` of the page's main landmark. */
  slot: string;
  notice?: string;
  sheet?: string;
  children: ReactNode;
}) {
  return (
    <main
      aria-labelledby={titleId}
      data-slot={slot}
      data-notice={notice}
      className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4 py-16 text-foreground sm:px-12"
    >
      <SignInBackdrop />
      <section
        data-slot="sign-in-card"
        className="hairline-corners w-full max-w-lg lg:max-w-6xl [--hairline-corner-offset:--spacing(3)] [--hairline-corner-size:--spacing(4)]"
      >
        <div className="grid overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl lg:min-h-[38rem] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="relative flex flex-col gap-10 p-8 sm:p-12">
            <div className="flex items-center gap-3">
              <BrandLogo />
              <span aria-hidden="true" className="h-6 w-px bg-rule-strong" />
              <span className="text-title">Atlas</span>
            </div>
            <div className="flex flex-1 flex-col justify-center">
              {children}
            </div>
            {/* The sheet's foot, ruled as the canvas title block is. */}
            <div
              aria-hidden="true"
              className="flex items-center justify-between border-t border-rule pt-4 text-eyebrow text-muted-foreground uppercase"
            >
              <span>{sheet}</span>
              <span>{organizationShortName}</span>
            </div>
          </div>
          <aside
            data-slot="sign-in-panel"
            className="relative isolate hidden flex-col justify-between gap-6 overflow-hidden bg-primary p-8 text-primary-foreground lg:flex xl:p-10"
          >
            <BlueprintGrid />
            <PanelTarget className="absolute top-3 start-3" />
            <PanelTarget className="absolute end-3 bottom-3" />
            <SignInDrawing className="relative w-full" />
            <div className="relative max-w-md">
              <p className="text-title">{SIGN_IN_PANEL.title}</p>
              <p className="mt-2 text-body opacity-85">{SIGN_IN_PANEL.body}</p>
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}
