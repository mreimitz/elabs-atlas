# Story PDF sheet size

A reusable Story design can set its physical PDF sheet dimensions in points
(72 points per inch):

```yaml
printSize:
  width: 960
  height: 540
```

Both dimensions are required, bounded from 72 to 2880 points, and must have the
same aspect ratio as the slide canvas. The slide canvas and its editable content
remain unchanged. The print page converts points to CSS pixels at 96 pixels per
inch; the example produces a 960 by 540 point PDF sheet.

A route uses the first slide's design size for every sheet. The browser print
view and the server PDF export use the same size. Designs without `printSize`
retain the existing 960 CSS pixel sheet width (720 PDF points), with height
following the canvas ratio. No default design changes.

The source contract is `server/managed/story-template-schema.mjs`; the generated
public schema is `schema/story-template.v1.json`. The field is optional and
schema version remains 1.

## PDF bookmark headings

`printOutline: false` omits the invisible headings used for PDF bookmarks, so
selecting or extracting the PDF text does not repeat each scene title. Accessible
sheet labels remain available. The default is `true`, retaining existing bookmarks.
A route uses the first slide design's setting for every sheet. This affects only
print output; it does not change the Story navigation or visible slide content.
