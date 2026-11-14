/**
 * DG-290a test entry: the walkthrough store and the route switch from one module graph, so a
 * unit test that loads it through Vite's module runner sets managed routes on the same parser the
 * store reads (each `runnerImport` call is a separate graph).
 */
export { storyActions, storyStore } from "../../../src/story/story-store";
export { setManagedRoutes } from "../../../src/routes/use-hash";
