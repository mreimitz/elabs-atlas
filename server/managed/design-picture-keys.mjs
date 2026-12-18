/**
 * DG-552 (V4 open, the owner decides): whether a personal API key may open a design draft's
 * sample pictures and PDF. Off, the two addresses take the session cookie only and refuse any
 * Authorization header with the /mcp challenge, and the MCP `design` verb `preview` lists no
 * picture addresses; on, the addresses take exactly one credential like getStoryRenderImage,
 * every open decides again as the key's person, and `preview` lists them. One line for both, so
 * the routes and MCP never disagree.
 */
export const DESIGN_PICTURE_KEYS = false;
