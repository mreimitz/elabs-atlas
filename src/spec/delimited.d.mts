export type Separator = "," | ";" | "\t";
export declare const SEPARATORS: Readonly<Record<Separator, string>>;
export declare function parseDelimited(
  text: string,
  separator: string,
  limit?: number,
): string[][];
export declare function detectSeparator(text: string): {
  separator: Separator;
  named: boolean;
};
export declare function readDelimitedText(text: string): {
  grid: string[][];
  separator: Separator;
  decimalComma: boolean;
  detectDecimal: boolean;
};
