/** Contextual close names until the published InspectorPanel accepts a closeLabel prop. */
import { type ComponentProps, useCallback } from "react";
import { InspectorPanel as PublishedInspectorPanel } from "@elabs-ai/components-flow";
import { LocaleProvider, useLocale } from "@elabs-ai/components-ui";

type InspectorPanelProps = ComponentProps<typeof PublishedInspectorPanel> & {
  closeLabel?: string;
};

export function InspectorPanel({ closeLabel, ...props }: InspectorPanelProps) {
  const locale = useLocale();
  const translate = useCallback(
    (key: string, vars?: Record<string, string | number>) =>
      key === "flow.inspectorPanel.close" && closeLabel
        ? closeLabel
        : locale.t(key, vars),
    [closeLabel, locale],
  );
  if (!closeLabel) return <PublishedInspectorPanel {...props} />;
  return (
    <div className="contents [&>div]:contents">
      <LocaleProvider
        locale={locale.locale}
        dir={locale.dir}
        translate={translate}
      >
        <PublishedInspectorPanel {...props} />
      </LocaleProvider>
    </div>
  );
}
