# Canvas-only diagram previews

Append `&canvas=only` to a diagram hash URL:

- Local: `/#d/examples/lakehouse-aws.yaml&canvas=only`
- Managed: `/#m/doc/<documentId>&canvas=only`

The read-only canvas fills the browser page. Atlas navigation, headers, document tabs,
editor, inspector, toolbars, title panel, legend, minimap, zoom buttons, presentation controls
and sheet marks are absent. Only pan, zoom and clicking elements for details remain available. Details never open on
hover or focus alone. Enter/Space provide the keyboard equivalent of a click. Escape dismisses
details. Drill-in, expand/collapse, editing, story controls and navigation actions in details
are unavailable. An `into` parameter is ignored while canvas-only mode is active. Browser Back/Forward and reload preserve the URL's mode.
Removing the flag restores the ordinary workspace. No saved preference or YAML changes.

The flag is scoped to diagram routes. It does not hide sign-in, loading, empty or failure
states, grant access, or alter server authorization. Invalid updates retain the last valid
picture with a warning. Normal URLs and presentation mode retain their existing interface.
The browser application's own address bar and tabs cannot be hidden by Atlas.

Local MCP `view` links use the local document route with this flag. Hosted MCP currently
returns IDs; its authoring guidance requires the managed route above and a verified app base
URL. A browser session still needs its own authorized sign-in. API keys never belong in URLs.
Offline HTML exports retain their existing behavior. The local `#v/<path>` passive viewer went
with local mode (DG-113 slice 7).
