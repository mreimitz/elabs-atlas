/** Types of document-designs.mjs (DG-323). */
export interface ShippedZone {
  readonly content:
    | { readonly art: string }
    | { readonly logo: "primary" | "inverse" }
    | { readonly text: string };
  readonly on: string;
  readonly anchor?: string;
  readonly size?: number;
  readonly bleed?: boolean;
  readonly every?: number;
  readonly alternate?: boolean;
}
export interface ShippedDocumentDesign {
  readonly design: string;
  readonly version: string;
  readonly theme: string;
  readonly family: "plain" | "whitepaper";
  readonly label: string;
  readonly description: string;
  readonly contents: boolean;
  readonly zones: Readonly<Record<string, ShippedZone>>;
}
export declare const PLAIN_DOCUMENT_DESIGN: ShippedDocumentDesign;
export declare const WHITEPAPER_DOCUMENT_DESIGN: ShippedDocumentDesign;
export declare const SHIPPED_DOCUMENT_DESIGNS: readonly ShippedDocumentDesign[];
export declare const DEFAULT_DOCUMENT_DESIGN: string;
