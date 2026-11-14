# Published package compatibility

Atlas installs brand UI 6.0.0 from the public npm registry. This release exports the flow node, port, tone, type, and edge primitives that Atlas previously supplied locally. `flow/index.ts` now forwards the published flow API. The older local flow source remains in this directory for comparison but is no longer exported to Atlas.

`definition/` remains Atlas's React-free definition module for its diagram dialect. Brand UI 6.0.0 also publishes `@elabs-ai/components-ui/definition`; replacing the local implementation needs a separate dialect compatibility review.

The Monaco worker setup is kept in this app so Vite processes `?worker` imports in its own source. This avoids dependency pre-bundling treating the worker query as a file name in development.

Keep the published packages as the only library dependencies. Retire local source and the dependency patches only after their behavior is verified against the published replacements.
