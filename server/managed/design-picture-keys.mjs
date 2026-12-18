/**
 * DG-552 V4: whether a personal API key may open a design draft's sample pictures and PDF. On
 * (owner decision 2026-12-18, "Yes, with checks"): the two addresses take exactly one credential
 * like getStoryRenderImage, every open decides again as the key's person, nothing is kept past
 * the five-minute picture cache, and the MCP `design` verb `preview` lists them. Off, the
 * addresses would take the session cookie only and refuse any Authorization header with the /mcp
 * challenge, and `preview` would list no addresses. One line for both, so the routes and MCP
 * never disagree.
 */
export const DESIGN_PICTURE_KEYS = true;
