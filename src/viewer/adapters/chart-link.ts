/**
 * DG-560: `interaction/surface-link` for the offline page of a chart. A step's narration links to
 * web addresses only; the real module can also ask the link layer, and with it the route table,
 * the hosted client and the content engine, none of which a page without Atlas has.
 */
export { ProseLink as SurfaceLink } from "@elabs-ai/components-ui";
export const isLayerLink = (): boolean => false;
