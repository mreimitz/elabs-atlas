# Document reader

The Web reader centres prose and wider figures on the same axis within the available document
canvas. The workspace explorer and an open document inspector take space outside that canvas.

The prose track is at most 632 CSS pixels and the wide track at most 928, with at least 20 pixels
of equal gutters. Notes and tall figures stay in the reading flow. No empty note lane or left
outline column is reserved. The frame follows the preview's container, including beside an
editor, without an alignment breakpoint.

Web and Pages use the same right-side Contents/Comments inspector and remembered open/closed
choice. Where the available workspace is narrower than 1040 pixels, or on a phone, the inspector
opens over the document and closes after a navigation pick. Web retains its numbered outline,
reading progress, changed-section marks, figure navigation, section-edit menus and keyboard
navigation. Pages retains its canonical heading index and page-aware navigation at the selected
zoom. A document without entries adds no Contents panel.

The panel uses one compact header containing the Contents and Comments tabs and its close
control. A quiet neutral surface separates it from the reading canvas. The current section has
a soft selection wash; the outline reserves no continuous vertical rail. Comment conversations
retain their search, filters, avatars, state, reply and moderation controls in a flat reading
treatment. Other inspectors and comment surfaces keep their existing presentation.

A shared footer stays at the bottom of the panel in either tab and either reading layout. Its
two-pixel progress track doubles as the separator above the percentage and remaining-time labels;
it never fills the footer background. Progress follows the reading canvas's actual scrollable
range. Reading time includes the document's counted includes. Closing the panel hides the footer;
reopening measures the latest reading position. Content and conversations scroll independently
above it. The panel and footer are reading controls and are absent from page/PDF output.

Web body text is 18/29 pixels on desktop and 17/28 in a narrow preview. The title is 36/42
(32/36 narrow); chapter, section and subsection headings are 28/34, 22/28 and 18/26. Dense blocks
remain 16/26 and captions 14/20. Reference documents keep their deliberate 17/27 body scale.
These presentation rules do not change page/PDF typography or the active brand's fonts and colours.

An explicit front-matter title takes precedence. Otherwise a lone opening Markdown title is
drawn once as the masthead title, preserving its heading anchor even when the workspace gives the
document a shorter name. Other authored headings and administrative content remain intact.

The owner accepted the centred frame and reading scale on 4 December 2026, and chose Contents on
the right in both modes. This supersedes the earlier in-reader left rail and reserved note lane.
The implementation is shared presentation only; it changes no stored text, API or MCP contract.
