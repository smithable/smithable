export type { Allowed, ModelAllowed } from "./access.js";
export {
  actionAccess,
  adminOnly,
  formForVisitors,
  importOffer,
  modelAccess,
  neverImported,
  ownedThrough,
  pageAccess,
  readAccess,
  readingRoles,
  reviewRoles,
  roleMay,
  uniquePerOwner,
  uniqueScope,
} from "./access.js";
export { writeActionGrants } from "./action-grants.js";
export type { OperationResult, ProjectFiles } from "./apply.js";
export {
  applyOperation,
  applyOperations,
  BATCH_STEPS,
  editRename,
  findOperation,
  OPERATIONS,
  operationsFor,
  operationsSetting,
  type ParseWordsOptions,
  parseOperationArgs,
  plainReason,
  setsKey,
  specBefore,
  translationPath,
} from "./apply.js";
export { namesFor } from "./arguments.js";
export {
  ASK_ANSWERS,
  ASK_PATH,
  type AskAnswer,
  type AskExpectation,
  type AskIR,
  validateAsk,
} from "./ask-samples.js";
export type {
  AssistantCaller,
  AssistantKind,
  AssistantOffer,
  AssistantTool,
  FieldFilter,
} from "./assistant.js";
export { asksWith, assistantOffer, refersToUser } from "./assistant.js";
export { type AtRisk, EVERYDAY_WORDS, everyday, wordsAtRisk } from "./at-risk.js";
export type {
  ApiIR,
  ApiOffers,
  AssistantIR,
  AuthIR,
  GrantKey,
  GrantNames,
  Provider,
  RoleGrants,
  RoleIR,
  SignInIR,
} from "./auth.js";
export {
  AUTH_VERSION,
  apiOffers,
  GRANT_KEYS,
  PROVIDERS,
  reservedDomain,
  unreachedCreates,
  validateAuth,
} from "./auth.js";
export { type BrandColors, brandColors } from "./brand.js";
export type {
  CardAction,
  CardCell,
  CardFacts,
  CardField,
  CardInput,
  CardKind,
  CardModel,
  CardPage,
  CardProject,
  CardRow,
  CardSent,
} from "./card.js";
export { appCard, CARD_VERSION, cardHash, personalFields } from "./card.js";
export { renderCard } from "./card-render.js";
export { writeCardTexts } from "./card-text.js";
export {
  clamp,
  contrast,
  gamutMap,
  hexOf,
  hexToRgb,
  type Oklab,
  oklabToRgb,
  over,
  rgbToHex,
  rgbToOklab,
  rgbToOklch,
} from "./color.js";
export { defaultColumns } from "./columns.js";
export { AUTH_SCHEMA, COMPANION_SCHEMAS, CONTENT_SCHEMA, UX_SCHEMA } from "./companion-schemas.js";
export {
  type Completion,
  completeSpec,
  type EditedFile,
  hoverSpec,
  type Known,
  type Suggestion,
} from "./complete.js";
export type { ConceptRules } from "./concepts.js";
export { conceptsWithRules, ruleId } from "./concepts.js";
export { conditionArgs, conditionText, readCondition } from "./condition.js";
export type {
  AssistantTexts,
  BusinessShown,
  BusinessTexts,
  ContentFilm,
  ContentImage,
  ContentIR,
  ContentLibrary,
  FieldContent,
  ModelContent,
  PageContent,
  SectionContent,
} from "./content.js";
export {
  AI_BADGE_OFF_REFUSAL,
  ASSET_ID,
  ASSISTANT_TEXTS,
  BUSINESS_TEXTS,
  badgedByDefault,
  CONTENT_VERSION,
  emptyContent,
  FILM_HEIGHTS,
  FILM_LONG_SIDE,
  FILM_SECONDS,
  FILM_SHORT_SIDE,
  filmFiles,
  IMAGE_SRC,
  imageAt,
  LANGUAGES,
  type Language,
  LOGO_SRC,
  PICTURE_KINDS,
  type PictureKind,
  pictureAt,
  pictureFile,
  placeholderProblem,
  RESERVE_TEXTS,
  sectionTakesPicture,
  textPaths,
  textsToTranslate,
  translationMap,
  validateContent,
  WINDOW_TEXTS,
  withBusiness,
} from "./content.js";
export {
  ANALYTICS,
  type AnalyticsProvider,
  type AnalyticsSetting,
  analyticsOf,
  CONTEXT_SCHEMA,
  PAYMENT_PROVIDERS,
  type PaymentProvider,
  paymentProviderOf,
  paymentsProviderNote,
  validateContext,
} from "./context-file.js";
export { finder, type Named } from "./csv.js";
export { THREE_DECIMAL_CURRENCIES } from "./currencies.js";
export { cutoutFindings, cutoutLayout } from "./cutout.js";
export { type DiffTable, dataDiffSql, restoreOrder } from "./data-diff.js";
export type { Diagnostic, Fix, Severity } from "./diagnostics.js";
export { diagnosticPlace, fixCommand, formatDiagnostic, hasErrors } from "./diagnostics.js";
export type { YamlValue } from "./edit.js";
export { EditError, YamlEditor } from "./edit.js";
export { type EditRename, editAsRename } from "./edit-rename.js";
export { type EditOperation, type EditReading, editAsOperations } from "./edit-words.js";
export type {
  AccessExplanation,
  AccessReason,
  AccessResource,
  AccessScenario,
  AccessVerb,
} from "./explain-access.js";
export { explainAccess } from "./explain-access.js";
export { writeExplicit } from "./explicit.js";
export { formatSpec, sameContent } from "./format.js";
export { compareVersions } from "./format-version.js";
export { type Chosen, FORMAT_KEYS, FORMATS, formatsOf, numbersOf } from "./formats.js";
export type { Expr } from "./formula.js";
export { fieldsUsed, formatFormula, parseFormula } from "./formula.js";
export {
  daysOf,
  type Hours,
  hoursText,
  readSpan,
  type Span,
  WEEKDAYS,
  type Weekday,
} from "./hours.js";
export { appInitials, initialsForm, initialsOf } from "./initials.js";
export type * from "./ir.js";
export {
  ACCESS_OPERATIONS,
  channelsOf,
  DUE_WITHIN,
  FILES_MAX,
  isFile,
  isFiles,
  isMoney,
  isPicture,
  isPictures,
  isSound,
  isUpload,
  mergeAsked,
  mergedFields,
  notCopied,
  PAYMENT_MOVES,
  PAYMENT_STATUSES,
  PICTURES_MAX,
  paymentMoves,
  SCALAR_TYPES,
  SECTION_KINDS,
  storageOf,
  storesFiles,
  storesPictures,
  TIMER_EVERY,
  titleField,
  typeKey,
  USER_MODEL,
} from "./ir.js";
export { type KeptFound, type KeptResult, keptCheck, keptResult } from "./kept-check.js";
export {
  forecastKept,
  isConfirmed,
  KEPT_PATH,
  type KeptAnswer,
  type KeptApp,
  type KeptExample,
  type KeptForecast,
  type KeptMoment,
  type KeptNames,
  type KeptNeed,
  type KeptRename,
  type KeptRule,
  keptAfterUndo,
  keptConsequences,
  keptDeadline,
  keptFingerprint,
  keptModel,
  keptQuestions,
  keptRoles,
  missingWords,
  momentPhrase,
  momentText,
  namesAfter,
  readMoment,
  renameKept,
  sameMoment,
  settleKept,
  validateKept,
  writtenExample,
} from "./kept-rules.js";
export {
  LOOK_KEYS,
  type LookAuthorship,
  type LookKey,
  type LookOrigin,
  type LookReset,
  lookAuthorship,
  type ProjectLook,
  pageLookUx,
  type ResolvedLook,
  resolveLook,
  sameLookTheme,
} from "./look.js";
export type { UxDefaultFact, UxInherited } from "./look-defaults.js";
export * from "./look-impact.js";
export {
  CARDS_LOOKS,
  FIELD_LOOKS,
  fieldEnvelope,
  fieldOnlyOn,
  fieldTurns,
  fieldWashed,
  glassOpacity,
  HEADER_MATERIALS,
  LOOK_PLUGINS,
  LOOK_SLOTS,
  type LookEnvelope,
  type LookPlugin,
  type LookSlot,
  lookNamed,
  SHAPE_LOOKS,
  type SurfaceEnvelope,
  slotLooks,
} from "./look-plugins.js";
export * from "./look-protocol.js";
export {
  broughtMedia,
  cutoutClaims,
  lostMedia,
  type MediaPlace,
  type MediaSlot,
  type MediaUse,
  mediaInUse,
  mediaPlaces,
  mediaSlots,
  slotName,
} from "./media.js";
export type { MigrateResult, SpecMigration } from "./migrate.js";
export { MIGRATIONS, migrateSpec } from "./migrate.js";
export {
  type Actor,
  choose,
  coverageWalk,
  emptyMemory,
  type Memory,
  type Move,
  movesFor,
  REFUSAL_REST,
  type Slot,
  type SlotKind,
  type Step as MoveStep,
  seeded,
  type Variant,
  valueFor,
  variantsOf,
  walk,
  weightOf,
} from "./moves.js";
export { writeNamedBy } from "./named-by.js";
export {
  article,
  camel,
  capitalize,
  humanize,
  identifier,
  kebab,
  listed,
  lowerLabel,
  pascal,
  plural,
  snake,
  words,
} from "./naming.js";
export type {
  AnyOperation,
  ArgRef,
  Effect,
  Operation,
  OperationArgs,
  Refusal,
} from "./operation.js";
export { convertsField, forModels, OperationError, refHint, refusedArgs } from "./operation.js";
export type { PagePattern } from "./patterns.js";
export {
  LANDING_SECTIONS,
  PAGE_PATTERNS,
  PATTERN_KINDS,
  pageModel,
  pageModels,
  partSections,
  patternInfo,
} from "./patterns.js";
export {
  PACE_DEFAULT,
  PACE_MAX,
  PACE_MIN,
  PEOPLE_MAX,
  PEOPLE_PATH,
  type PersonIR,
  validatePeople,
} from "./people.js";
export { type PersonalField, publicPersonal } from "./personal.js";
export type {
  Patch,
  PluginApi,
  PluginEffect,
  PluginFollowed,
  PluginModule,
  SpecPlugin,
} from "./plugin.js";
export { checkJson, PLUGIN_API, PLUGIN_INTERFACE, PLUGIN_INTERFACE_OLDEST } from "./plugin.js";
export { PLUGIN_IMPORTS, pluginImports } from "./plugin-imports.js";
export { builtInKey, resolvePlugin } from "./plugin-load.js";
export { type PreviewPage, previewPages, previewRecordPath } from "./preview-pages.js";
export { privacyCheck } from "./privacy-check.js";
export {
  type FileFindings,
  type ProjectTexts,
  type ReadProject,
  readProject,
} from "./read-project.js";
export {
  SUMMARY_PARTS,
  type SummaryFields,
  type SummaryPart,
  summaryEligible,
} from "./record-emphasis.js";
export { recordNames, type StoredRow } from "./record-name.js";
export {
  IMPORT_MAX,
  type ImportRecords,
  type ImportRefusal,
  type ImportValue,
  parseCsv,
  readRecords,
} from "./records.js";
export { type RequiredPath, requiredPaths } from "./required-paths.js";
export {
  ASK_FILE,
  fitSamples,
  PEOPLE_FILE,
  remapSampleReferences,
  SAMPLE_OWNER,
  type SamplePicture,
  type SampleRecordValue,
  type SamplesIR,
  sampleFileText,
  validateSamples,
} from "./samples.js";
export { buildJsonSchema } from "./schema.js";
export type { JsonSchema, SectionKey, SpecSection } from "./section.js";
export {
  drawsCards,
  HERO_ACROSS,
  MEDIA_LOOKS,
  READING_MEASURES,
  RHYTHMS,
} from "./section-looks.js";
export { DOCUMENT_BLOCKS, DOCUMENT_TEXTS } from "./sections/document.js";
export { parseFieldShorthand } from "./sections/field-type.js";
export { incomingText } from "./sections/incoming.js";
export {
  checkFilterFields,
  checkSortableFields,
  filterable,
  filterableFields,
  filterThrough,
  sortableBy,
} from "./sections/list-keys.js";
export { deadlineText } from "./sections/models.js";
export { partText, readNamePart } from "./sections/name-parts.js";
export {
  isOwnColumn,
  type NameKind,
  nameProblem,
  OWN_COLUMNS,
  RESERVED_WORDS,
} from "./sections/names.js";
export { recipientText } from "./sections/outgoing/recipients.js";
export { carriesExplained, notSendable, outgoingText, sendable } from "./sections/outgoing.js";
export { searchableFields } from "./sections/pages.js";
export {
  PAYMENT_MODEL,
  PAYMENT_REFUND_MODEL,
  paymentModels,
  paymentText,
} from "./sections/payments.js";
export { personaFor, sampleRoles } from "./sections/people-operations.js";
export { EDITABLE_FILES, type EditableFile, emptyFile } from "./sections/spec-operations.js";
export { cronProblem, cronText, timerText } from "./sections/timers.js";
export { renamedPath } from "./sections/written-code.js";
export type { SensitiveKind } from "./sensitive.js";
export { sensitiveKind } from "./sensitive.js";
export { sha256Hex } from "./sha256.js";
export { WINDOW_KEY, windowWords } from "./show-window.js";
export { siteMenus } from "./site-menu.js";
export type { SpecFile, ValidateOptions, ValidateResult } from "./spec.js";
export { SECTIONS, SPEC_VERSION, validateSpec } from "./spec.js";
export * from "./style-rule.js";
export * from "./style-scope.js";
export { didYouMean } from "./suggest.js";
export { fillText, placeholdersOf } from "./template.js";
export type { Mode, ThemeIR, TokenName, Tokens } from "./theme.js";
export {
  BRAND_WASH_KEEP,
  bandLowContrast,
  brandWashColor,
  brandWashStrength,
  builtInThemes,
  checkContrast,
  deriveTokens,
  fieldLowContrast,
  hardToRead,
  lowContrast,
  oppositeMode,
  paperWashStrength,
  parseTheme,
  primaryText,
  SHADOWS,
  TOKEN_NAMES,
  themeNamed,
  themeNames,
  themeThumbnail,
  tokensOf,
  towards,
  washColors,
  washLowContrast,
  withBackground,
} from "./theme.js";
export { type AreaChoice, areaChoices, themeCharacters } from "./theme-characters.js";
export * from "./theme-default-schema.js";
export { type Fit, themeFit } from "./theme-fit.js";
export { stageThemeSelection } from "./theme-look-edit.js";
export * from "./theme-schema.js";
export * from "./theme-structure.js";
export {
  DEFAULT_STYLE,
  DISPLAY_FONTS,
  FONT_WEIGHTS,
  STYLE_VALUES,
  type ThemeStyle,
} from "./theme-style.js";
export { type ThreadBindings, threadBindings } from "./thread.js";
export { type GroupEdge, looseReferrers, type Referrer, trashGroup } from "./trash-group.js";
export { signInsGoneText } from "./undo-words.js";
export { writeUniqueScopes } from "./unique-scopes.js";
export type {
  Band,
  Control,
  HeaderLook,
  Icon,
  ListReadIR,
  PageUx,
  ReadIR,
  ThemePreset,
  Tone,
  UxIR,
  Voice,
} from "./ux.js";
export {
  ACTIVES,
  BANDS,
  CONTROLS,
  cardCover,
  cardLine,
  cardText,
  cardTexts,
  controlUnfit,
  emptyUx,
  FONTS,
  fieldReads,
  HEADER_LOOKS,
  hasSite,
  ICONS,
  inlineFields,
  LANDING_WIDTHS,
  type LandingWidth,
  LIST_READ_KEYS,
  modelCardText,
  orderOnly,
  pageIcon,
  pageTokens,
  READ_KEYS,
  READ_OPENS,
  READ_SECONDS,
  READ_TURNS,
  RECORD_LISTS,
  type RecordList,
  readableParts,
  recordPicture,
  recordSummary,
  SECTION_LOOKS,
  SITE_HEADER_PARTS,
  type SiteHeaderPart,
  screenFields,
  sectionImages,
  stagePage,
  THEME_AREAS,
  THEME_PRESETS,
  type ThemeArea,
  TONES,
  UX_VERSION,
  VOICES,
  validateUx,
  weekBy,
} from "./ux.js";
export {
  MENU_PLACEMENTS,
  MENU_TONES,
  UX_CAPABILITIES,
  type UxCapability,
  type UxCapabilityId,
  type UxChoiceContext,
  uxChoiceProblem,
} from "./ux-capabilities.js";
export { convertValue, PHONE, TEXT_MAX, textLimits, valueFault } from "./values.js";
export {
  CHECKS,
  type Changed,
  type Check,
  type CheckId,
  type CheckKind,
  type CheckState,
  type Consequence,
  changedBy,
  checkOf,
  DEPTH_CHECKS,
  DEPTHS,
  type Depth,
  deepen,
  newVisitorWarnings,
  noKeptRule,
  opensRecords,
  setCheck,
  testsCheck,
  unverified,
  type Verification,
  verificationBefore,
} from "./verification.js";
export { type VisitorChoiceRead, visitorChoiceReads } from "./visitor-choices.js";
export {
  type ClosedRecords,
  closedRecords,
  VISITOR_WARNINGS,
  visitorWarnings,
} from "./visitor-warnings.js";
