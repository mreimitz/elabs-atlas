/**
 * Test-only stub scene adapter (DG-289 scope 4): exposes beats, capture and restore and records
 * every lifecycle call, so the contract and the control strip can be proven without a renderer.
 * Not shipped; imported by scripts/tests/story-navigation-adapter.test.mjs.
 */
import type {
  SceneAdapter,
  SceneCapabilities,
  StaticFallback,
} from "../../src/story-player/adapter";
import type { ReadableScene, SceneKey } from "../../src/story-player/manifest";

export interface LifecycleCall {
  readonly key: SceneKey;
  readonly call:
    | "load"
    | "render"
    | "focus"
    | "pause"
    | "capture"
    | "restore"
    | "dispose"
    | "beats.goTo"
    | "beats.next"
    | "beats.previous";
  readonly arg?: unknown;
}

export interface StubOptions {
  readonly capabilities?: Partial<SceneCapabilities>;
  /** Keys whose `load` rejects (a blocked demo, no network). */
  readonly failLoad?: readonly SceneKey[];
}

export interface StubFactory {
  /** Every call on every stub, in order. */
  readonly log: LifecycleCall[];
  /** Keys in the order their adapters were created. */
  readonly created: SceneKey[];
  adapterFor(scene: ReadableScene): SceneAdapter;
  /** The value the next `capture()` of this key returns (the same object, unchanged). */
  setCapture(key: SceneKey, value: unknown): void;
  /** Calls for one key, as `call` or `call(arg)` strings. */
  callsOf(key: SceneKey): string[];
}

const show = (c: LifecycleCall) =>
  c.arg === undefined ? c.call : `${c.call}(${JSON.stringify(c.arg)})`;

export function createStubFactory(options: StubOptions = {}): StubFactory {
  const log: LifecycleCall[] = [];
  const created: SceneKey[] = [];
  const captures = new Map<SceneKey, unknown>();
  const capabilities: SceneCapabilities = {
    beats: true,
    capture: true,
    native: false,
    frame: false,
    media: true,
    ...options.capabilities,
  };
  const failing = new Set(options.failLoad ?? []);

  const adapterFor = (scene: ReadableScene): SceneAdapter => {
    const key = scene.id;
    created.push(key);
    const record = (call: LifecycleCall["call"], arg?: unknown) =>
      log.push(arg === undefined ? { key, call } : { key, call, arg });
    let beat = 0;
    const count = Math.max(1, scene.beats ?? 1);
    const fallback: StaticFallback | null = scene.fallback
      ? { text: scene.fallback }
      : null;
    return {
      capabilities,
      async load() {
        record("load");
        if (failing.has(key)) throw new Error(`stub: ${key} failed to load`);
      },
      render() {
        record("render");
      },
      focus() {
        record("focus");
      },
      beats: {
        count: () => count,
        goTo(n) {
          beat = n;
          record("beats.goTo", n);
        },
        next() {
          beat = Math.min(count - 1, beat + 1);
          record("beats.next");
        },
        previous() {
          beat = Math.max(0, beat - 1);
          record("beats.previous");
        },
      },
      pause() {
        record("pause");
      },
      dispose() {
        record("dispose");
      },
      capture() {
        record("capture");
        return captures.get(key);
      },
      restore(value) {
        record("restore", value);
      },
      staticFallback: () => fallback,
      accessibleDescription: () => scene.explanation ?? scene.title,
    };
  };

  return {
    log,
    created,
    adapterFor,
    setCapture: (key, value) => void captures.set(key, value),
    callsOf: (key) => log.filter((c) => c.key === key).map(show),
  };
}
