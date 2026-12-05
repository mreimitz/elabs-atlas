// The pack test kit's refusals (kit-internal; a check reaches `PackTestKitError` through
// test-kit/index.mjs). Every capability module imports these from here, so none imports the
// index and the kit has no import cycle.

/** A use of the kit it does not offer: an unknown name, or a name not yet available. */
export class PackTestKitError extends Error {
  constructor(message) {
    super(`Pack test kit: ${message}`);
    this.name = "PackTestKitError";
  }
}

/** `list[name]`, or a refusal naming the published names of that `kind`. */
export const named = (list, kind, name) => {
  if (!Object.hasOwn(list, name))
    throw new PackTestKitError(
      `${kind} "${name}" is not published (published: ${Object.keys(list).join(", ")})`,
    );
  return list[name];
};

/**
 * `base` (a 1.0 name list) with the façade names of `surfaces` after it, frozen; a façade name
 * already in `base` is refused, since a façade never replaces a published name.
 */
export function withSurfaces(base, surfaces, kind) {
  for (const name of Object.keys(surfaces))
    if (Object.hasOwn(base, name))
      throw new PackTestKitError(
        `${kind} "${name}" is published twice (a façade cannot replace a 1.0 name)`,
      );
  return Object.freeze({ ...base, ...surfaces });
}

/**
 * Marks a published name the kit announces but does not offer yet. The kit's export pin
 * (scripts/tests/pack-test-kit-exports.test.mjs) reads it to tell a planned name from an
 * implemented one.
 */
export const PLANNED = Symbol.for("atlas.pack-test-kit.planned");

/** The refusal of a planned name (`what` names the call, for example `fixturePath()`). */
export const plannedError = (what) =>
  new PackTestKitError(
    `${what} is planned and not yet available in this kit version`,
  );

/** A stub for planned function `name` that throws the planned refusal when called. */
export function planned(name) {
  const stub = {
    [name]() {
      throw plannedError(`${name}()`);
    },
  }[name];
  return Object.defineProperty(stub, PLANNED, { value: true });
}

/** A stub for planned asynchronous function `name` that rejects with the planned refusal. */
export function plannedAsync(name) {
  const stub = {
    async [name]() {
      throw plannedError(`${name}()`);
    },
  }[name];
  return Object.defineProperty(stub, PLANNED, { value: true });
}
