/**
 * DG-93 D1 — the shared deterministic text-width estimate (CSS px at zoom 1). It needs no DOM,
 * so the visual lens (`src/visual/lens-routes.ts`), the `lane-grid` layout family and the
 * geometry checks size text identically in the browser, in Node tests and in the exported
 * viewer. Wide glyphs (`M`, `W`, `@`) count 10, narrow ones (`i`, `l`, space, `.`, `,`, `:`)
 * count 4, every other character 7.
 */
export function visualTextWidth(text: string): number {
  return [...text].reduce(
    (width, char) =>
      width + (/[MW@]/.test(char) ? 10 : /[il .,:]/.test(char) ? 4 : 7),
    0,
  );
}
