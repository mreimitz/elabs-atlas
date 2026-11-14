/** Types for file.mjs: a kit build wrapped into an illustration file (DG-183). */

export interface IllustrationFileOptions {
  title?: string;
  description?: string;
  documentation?: string;
  parts?: Record<string, { title?: string; documentation?: string }>;
  story?: {
    steps: {
      title?: string;
      targets?: string[];
      callouts?: { at: string; text: string }[];
    }[];
  };
  notes?: { at: string; text: string }[];
}

export declare function illustrationFile(
  build: { svg: string; meta: { parts?: { id: string }[] } },
  options?: IllustrationFileOptions,
): string;
