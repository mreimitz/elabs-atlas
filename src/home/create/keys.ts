/** DG-580: keys that belong to an input method, not to the Create window. */

/**
 * The key is part of an input method's composition: Enter then confirms the typed characters and
 * must neither choose nor create. Safari ends the composition before that key, and marks it only
 * with the old key code 229.
 */
export const isComposingKey = (event: KeyboardEvent): boolean =>
  event.isComposing || event.keyCode === 229;
