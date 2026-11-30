/** The live figure runtime (`runtime.mjs`), loaded once on demand. */
export declare function loadLiveRuntime(): Promise<
  typeof import("./runtime.mjs")
>;
