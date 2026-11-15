---
type: "Source Reference"
title: "Interactive storytelling precedents and browser constraints"
description: "Official references inspected for spatial presenting, branching multimedia, story maps, directional navigation and external-frame limitations."
resource: "https://support.thinglink.com/hc/en-us/articles/26320071153303-Scenario-Builder-editor-overview"
tags: ["research", "RS-18", "source"]
timestamp: "2026-10-31T09:35:25Z"
status: "captured"
---

# Interactive storytelling precedents and browser constraints

## Provenance

Official documentation and public examples inspected through web search/open in this task on
2026-10-31. This is desk research, not a hands-on evaluation of the vendors' authoring tools.
Summaries are paraphrases. The Atlas design recommendations are our inferences, not vendor claims.

| Source | Supported observation | Design lesson |
| --- | --- | --- |
| Prezi Present FAQ — https://support.prezi.com/hc/en-us/articles/360003478254-Prezi-Present-FAQ | Topics/subtopics can return to their overview or move directly onward. | Make context and return destinations explicit. |
| Prezi conversational presenting — https://prezi.com/blog/prezi-audience-engagement-features/ | The presenter can jump to a relevant section and back as questions arise. | Design for a conversation that leaves the prepared route. |
| ThingLink Scenario Builder — https://support.thinglink.com/hc/en-us/articles/26320071153303-Scenario-Builder-editor-overview | Connected media and branching blocks, third-party iframe content, returns to previous blocks and multiple incoming connections. | A mixed-asset graph is a proven authoring pattern; Atlas need not inherit assessment logic. |
| reveal.js vertical slides — https://revealjs.com/vertical-slides/ | Left/right top-level navigation with optional up/down stacks; alternative linear/grid navigation modes. | Directional navigation can be simple, but a stack is not a general story graph. |
| reveal.js media — https://revealjs.com/media/ | Visibility-based media playback, lazy loading and frame start/stop messages. | Scene lifecycle is a first-class responsibility; hidden demos should not continue unexpectedly. |
| Twine story map — https://twinery.org/reference/en/editing-stories/navigating.html | Cards and arrows, explicit start, search and broken-link indicators. | Show structure and authoring errors on the map. Search extract was available; a later direct open returned 403. |
| PowerPoint Zoom — https://support.microsoft.com/en-gb/powerpoint/use-zoom-for-powerpoint-to-bring-your-presentation-to-life | Summary/section navigation and Return to Zoom. | A dependable detour-and-return is useful without complex graph logic. |
| Genially Microsite — https://help.genially.com/es/navegacion-entre-paginas-modo-microsite-en-genially-rk68oDr3o | Authored objects link pages when default navigation arrows are removed. | Hotspots can make an overview an entry point; Atlas should retain a consistent escape/return control. |
| Genially examples — https://genially.com/templates/branching-scenarios/ | Public branching templates. | Reference material for choice labels and interactive overviews. |
| H5P — https://h5p.org/branching-scenario | Rich content structured as branches and endings. | Secondary reference for authoring; scoring and learner assessment are outside this concept. |
| MDN iframe — https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe | Sandbox permissions, frame resource cost, and intentionally unreliable load/error signals for detecting failures. | Never promise that a frame load event proves a demo works; provide a manual fallback. |
| MDN frame-ancestors — https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors | A site can restrict which parents may embed it. | Arbitrary URLs cannot be guaranteed to embed. Do not proxy around a site's restrictions. |

## Local artifact

No vendor assets, screenshots or executable code were copied. The interaction study uses invented
sample content and an isolated local demo frame.
