/**
 * DG-196: the Insert command and the record of charts just inserted, from one module graph (the
 * record is a WeakSet: two graphs would hold two of them).
 */
export { insertBrandBlock } from "../../../src/document-editor/blocks/brand-block-insert";
export {
  forgetFreshChart,
  isFreshChart,
} from "../../../src/document-editor/blocks/fresh-charts";
