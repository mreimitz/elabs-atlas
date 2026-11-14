/** Whether `value` (surrounding space ignored) is a colour a theme may store. */
export function isColour(value: string): boolean;
/** The canonical form of a colour (hex upper case and long, function name lower case). */
export function normalizeColour(value: string): string;
