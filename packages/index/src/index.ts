export { describeChange } from "./change-words.js";
export type { ContextOptions, ContextSlice } from "./context.js";
export { buildContext, estimateTokens } from "./context.js";
export {
  appParts,
  DOCS_SITE,
  type DocsHit,
  type DocsIndex,
  searchDocs,
  searchDocsWith,
  searchWords,
  specLines,
} from "./docs-search.js";
export {
  IDEA_PACE,
  type IdeaEvent,
  type IdeaMemory,
  type IdeaMoment,
  ideaDue,
  ideaMemory,
  quietMoment,
  rememberIdea,
  unaskedIdeas,
} from "./idea-offers.js";
export { IDEAS, type Idea, type IdeaChoice, type IdeaId, type IdeaStep, ideas } from "./ideas.js";
export type { PhraseMatch, PhraseOperation, PhraseRefusal } from "./phrases.js";
export { matchRequest, refusalOf } from "./phrases.js";
export { brief, type Part, present, type WalkStop, walk } from "./present.js";
export type {
  ConceptInfo,
  FileRef,
  FileRole,
  GeneratedEntry,
  IndexInput,
  ProjectIndex,
  RuleInfo,
  RuleStatus,
  SourceFile,
} from "./project-index.js";
export {
  buildIndex,
  conceptsAt,
  findImplementation,
  findTests,
  hashRule,
  inspect,
} from "./project-index.js";
export type { Answer } from "./questions.js";
export { answerQuestion, looksLikeQuestion } from "./questions.js";
export { looksLikeInstruction } from "./request-words.js";
export type { SummarySection } from "./summary.js";
export { noSignIn, summarize, wordsFor } from "./summary.js";
