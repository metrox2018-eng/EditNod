export { similarityRatio } from './sequence-matcher.js'
export type { AcceptOutcome, DiffOp, DocumentSource, ProposeInput, Revision } from './types.js'
export { EditNodError, type EditNodErrorCode } from './errors.js'
export { RevisionStore, type RevisionStoreOptions } from './store.js'
export { countOccurrences, fuzzyFindAnchor, isUniqueAt, locateAnchor, type AnchorResult, type FuzzyHit } from './anchor.js'
export {
  applyOp, editZone, effectiveEdit, normalizeInsertNewText, padInsertBoundary, planFileBatch,
  sameEffectiveEditAt, sameEffectiveEdit, shiftAfterAccept, stripEchoedAnchor,
  type DiffLite, type EditZone, type EffectiveEdit,
} from './plan.js'
export { createProposeTool, type JSONSchemaObject, type ProposeTool, type ProposeToolOptions } from './tool.js'
export type { Mark, MarkInput, MarkSeverity, MarkStatus } from './marks.js'
export { createMarkRangesTool, type MarkRangesTool, type MarkRangesToolOptions } from './mark-tool.js'
