/** Types of colour-names.mjs: the CSS colour names in a value (DG-610). */

export function isColourName(value: string): boolean;
export function colourNamesIn(style: string): { at: number; value: string }[];
