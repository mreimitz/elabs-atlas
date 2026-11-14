/** The one tenant-wide waiting screen, published with the default Story design. */
import { Alert, AlertDescription, Button } from "@elabs-ai/components-ui";
import { useMemo } from "react";
import { parse, stringify } from "yaml";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { waitingScreenSource } from "../../server/managed/story-waiting.mjs";
import {
  WaitingScreenEditor,
  waitingScreenStarter,
} from "../story-editor/waiting-screen-editor";
import type { StoryTemplate } from "../story-editor/template-load";
import type { ContentThemeInput } from "../themes/content-root.mjs";
import { templateIconInventory } from "../managed/template-preview-model";

export function DesignWaitingScreen({
  text,
  editable,
  phone,
  contentTheme,
  onChange,
}: {
  text: string;
  editable: boolean;
  phone: boolean;
  contentTheme: ContentThemeInput;
  onChange(source: string | null): void;
}) {
  const template = useMemo<StoryTemplate | null>(() => {
    let value: Record<string, unknown>;
    try {
      value = parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    const { waitingScreen, ...design } = value;
    // A temporarily invalid waiting slide stays editable while the normal save reports it.
    const { manifest } = parseTemplate(stringify(design));
    if (!manifest) return null;
    const contract = contractFromManifest(manifest, {
      icons: templateIconInventory(manifest),
    });
    if (!contract) return null;
    const body = waitingScreenSource(waitingScreen);
    return {
      reference: { template: manifest.template, version: manifest.version },
      manifest: {
        ...manifest,
        ...(body === null ? {} : { waitingScreen: { source: body } }),
      },
      contract,
      contentTheme,
    };
  }, [text, contentTheme]);
  const source = template
    ? waitingScreenSource(template.manifest.waitingScreen)
    : null;
  const malformed = useMemo(() => {
    try {
      const value = parse(text)?.waitingScreen;
      return value !== undefined && waitingScreenSource(value) === null;
    } catch {
      return false;
    }
  }, [text]);
  if (!template)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          The design cannot be read. Fix its source before editing the waiting
          screen.
        </AlertDescription>
      </Alert>
    );
  return (
    <section
      data-slot="design-waiting-screen"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-3 px-4 py-3">
        <div className="min-w-48 flex-1">
          <h2 className="text-title font-semibold">Atlas waiting screen</h2>
          <p className="text-caption text-muted-foreground">
            Every story uses this shared screen unless it has an override.
            Changes take effect after this design is published.
          </p>
          {!editable ? (
            <p className="mt-1 text-caption text-muted-foreground">
              Edit a design draft on a larger screen to change the shared
              waiting screen.
            </p>
          ) : null}
        </div>
        {editable ? (
          source || malformed ? (
            <Button variant="outline" size="sm" onClick={() => onChange(null)}>
              Use built-in waiting screen
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => onChange(waitingScreenStarter(template))}
            >
              Customize Atlas waiting screen
            </Button>
          )
        ) : null}
      </div>
      {malformed ? (
        <Alert variant="destructive" className="mx-4 w-auto">
          <AlertDescription>
            This waiting screen cannot be read. Fix it in Source or choose the
            built-in waiting screen.
          </AlertDescription>
        </Alert>
      ) : null}
      {source ? (
        <WaitingScreenEditor
          path={`design:${template.manifest.template}`}
          source={source}
          template={template}
          editable={editable}
          phone={phone}
          onChange={onChange}
        />
      ) : (
        <div
          data-slot="waiting-screen-fallback-preview"
          className="m-4 grid min-h-64 flex-1 place-items-center rounded-lg bg-muted p-8 text-center"
        >
          <div>
            <p className="text-title font-semibold">We’ll be right back</p>
            <p className="mt-2 text-body text-muted-foreground">
              Thank you for your patience.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
