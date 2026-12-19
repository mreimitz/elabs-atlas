/**
 * DG-343 (2b): whether a person's personal API key opens their diagram picture link
 * (`GET /api/v1/diagrams/{documentId}/render-image`, diagram-render-images.mjs). Off as shipped:
 * the link opens only in the person's signed-in browser, and a request with any Authorization
 * header is refused as the design pictures' session-only links are (routes/story-exports.mjs
 * `pictureSessionActor`). On, the key opens it exactly as a chart's picture link: checked as /mcp
 * checks it, counted against the same limiter, and the picture read again with the key's
 * person's rights at that moment; the link carries no credential either way.
 *
 * The owner decides whether it turns on; until then the contract test's list of key-allowed
 * addresses does not name this one. The route tests pin both states.
 */
export const DIAGRAM_PICTURE_KEYS = false;
