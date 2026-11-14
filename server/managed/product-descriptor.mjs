/**
 * The product-descriptor inspector (DG-256, RS-22 contract §2): the shared
 * profile inspector (profile-descriptor.mjs) with the product key table of
 * profile-kinds.mjs. Pure: no I/O, no database; the server checks of
 * contract §3 are profile-checks.mjs and the product services'.
 *
 * `inspectProductDescriptor(text)` returns `{ valid, diagnostics, product,
 * references }`: `product` the well-formed fields (null when the text is not
 * a mapping), `references` the distinct `ws/` ids of `defaults`, `gallery`
 * and `children` in that order with their roles (`icon`, `illustration`,
 * `documentation`, `presentation`, `gallery`, `child`).
 */
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";

export function inspectProductDescriptor(text) {
  const { valid, diagnostics, profile, references } = inspectProfileDescriptor(
    "product",
    text,
  );
  return { valid, diagnostics, product: profile, references };
}
