// DG-467: the revision body and the frame-default context from one module graph, so a test's
// outer provider is the context the revision body reads.
export {
  RevisionBody,
  RevisionFrameDefault,
} from "../../../src/managed/revision-body";
export {
  DiagramFrameDefaultContext,
  useDiagramFrameDefault,
} from "../../../src/managed/figures/diagram-frame";
