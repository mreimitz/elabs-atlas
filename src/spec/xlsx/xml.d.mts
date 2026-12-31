/** Types of xml.mjs (DG-592). */
export interface XmlElement {
  attrs: Record<string, string>;
  inner: string;
}
export declare const bare: (xml: string) => string;
export declare function attributes(text: string): Record<string, string>;
export declare function decode(text: string): string;
export declare function itemText(xml: string): string;
export declare function stringText(xml: string): string;
export declare function relationships(
  xml: string | null | undefined,
  base: string,
): Map<string, { target: string; type: string }>;
export declare function resolve(base: string, target: string): string;
export declare function elements(
  xml: string,
  name: string,
): Generator<XmlElement>;
export declare function first(xml: string, name: string): XmlElement | null;
export declare function textOf(inner: string): string;
export declare function childElements(
  xml: string,
): Generator<XmlElement & { name: string; from: number; to: number }>;
export declare function relationPrefixes(xml: string): string[];
export declare function relationId(
  attrs: Record<string, string>,
  prefixes: string[],
  name?: string,
): string | undefined;
export declare class Cursor {
  constructor(chunks: AsyncIterable<string>, elementLimit: number);
  limit: number;
  rest: string;
  next(): Promise<string | null>;
  through(marker: string): Promise<string | null>;
  tag(): Promise<string | null>;
  remainder(): Promise<string>;
  children(
    prefix: string,
    name: string,
    container: string,
  ): AsyncGenerator<XmlElement>;
}
