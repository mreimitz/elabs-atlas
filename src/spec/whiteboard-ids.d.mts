/** Types of whiteboard-ids.mjs: a board text's IDs and its highest retired ones (DG-534). */

/** Every ID one whiteboard text declares; empty when the text cannot be read. */
export declare function declaredIds(text: unknown): Set<string>;

/** The highest-numbered retired ID for each prefix of the shared ID allocator, sorted. */
export declare function highestRetiredIds(retired: Iterable<string>): string[];

/** The things a parsed board declares, each as `<id> <what it is>` (`n1 object/sticky`). */
export declare function declaredThings(value: unknown): Set<string>;

/** The ID of one `declaredThings` entry. */
export declare function thingId(thing: string): string;
