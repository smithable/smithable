export type { Allowed, ModelAllowed, WriteRight } from "./access.js";
export {
  actionAccess,
  adminOnly,
  formForVisitors,
  importOffer,
  modelAccess,
  ownedThrough,
  pageAccess,
  publicSitePages,
  readAccess,
  readingRoles,
  reviewRoles,
  rightsText,
  roleMay,
  signUpRights,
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
  parseOperationArgs,
  plainReason,
  specBefore,
  translationPath,
} from "./apply.js";
export { namesFor } from "./arguments.js";
export type { AskIR } from "./ask-samples.js";
export type { AssistantCaller } from "./assistant.js";
export { asksWith, assistantOffer } from "./assistant.js";
export type { AuthIR, GrantKey, GrantNames, RoleGrants, RoleIR } from "./auth.js";
export {
  apiOffers,
  GRANT_KEYS,
  PROVIDERS,
  reservedDomain,
  rolesWithoutPages,
  shutReferences,
  unreachedCreates,
  validateAuth,
  visitorsReadAll,
} from "./auth.js";
export { type BrandColors, brandColors } from "./brand.js";
export type { CardProject } from "./card.js";
export { appCard, personalFields } from "./card.js";
export { renderCard } from "./card-render.js";
export { writeCardTexts } from "./card-text.js";
export { type ClosedList, closedLists } from "./closed-lists.js";
export {
  clamp,
  contrast,
  gamutMap,
  hexOf,
  hexToRgb,
  type Oklab,
  oklabToRgb,
  over,
  rgbToOklab,
  rgbToOklch,
} from "./color.js";
export { defaultColumns } from "./columns.js";
export { COMPANION_SCHEMAS } from "./companion-schemas.js";
export { completeSpec, type EditedFile, hoverSpec, type Known } from "./complete.js";
export { conceptsWithRules, ruleId } from "./concepts.js";
export type { Said } from "./condition.js";
export { conditionText } from "./condition.js";
export type {
  AssistantTexts,
  ContentFilm,
  ContentImage,
  ContentIR,
  FieldContent,
  SectionContent,
} from "./content.js";
export {
  AI_BADGE_OFF_REFUSAL,
  ASSET_ID,
  ASSISTANT_TEXTS,
  BUSINESS_TEXTS,
  badgedByDefault,
  emptyContent,
  FILM_LONG_SIDE,
  FILM_SECONDS,
  FILM_SHORT_SIDE,
  filmFiles,
  imageAt,
  LANGUAGES,
  type Language,
  PICTURE_KINDS,
  type PictureKind,
  pictureAt,
  pictureFile,
  placeholderProblem,
  sectionTakesPicture,
  textPaths,
  textsToTranslate,
  translationMap,
  validateContent,
  withBusiness,
} from "./content.js";
export {
  ANALYTICS,
  type AnalyticsSetting,
  analyticsOf,
  paymentProviderOf,
  validateContext,
} from "./context-file.js";
export { cutoutLayout } from "./cutout.js";
export { dataDiffSql, restoreOrder } from "./data-diff.js";
export type { Diagnostic } from "./diagnostics.js";
export { diagnosticPlace, formatDiagnostic, hasErrors } from "./diagnostics.js";
export {
  type DrawingIR,
  type DrawingNode,
  drawingNamed,
  parseDrawing,
  partsOf,
} from "./drawing.js";
export { undrawable } from "./drawn-section.js";
export type { YamlValue } from "./edit.js";
export { EditError, YamlEditor } from "./edit.js";
export { editAsOperations } from "./edit-words.js";
export type { AccessResource, AccessScenario, AccessVerb } from "./explain-access.js";
export { explainAccess } from "./explain-access.js";
export { writeExplicit } from "./explicit.js";
export { formatSpec, sameContent } from "./format.js";
export { formatsOf } from "./formats.js";
export type { Expr } from "./formula.js";
export { fieldsUsed, formatFormula, parseFormula } from "./formula.js";
export { hoursText } from "./hours.js";
export { appInitials, initialsOf } from "./initials.js";
export type {
  AccessOperation,
  ActionExampleIR,
  ActionIR,
  ActionValueIR,
  AskedIR,
  CalculatorIR,
  CapacityIR,
  Channel,
  Condition,
  CustomActionIR,
  DashboardItem,
  DeadlineIR,
  FieldIR,
  FieldValue,
  IncomingIR,
  IncomingMailIR,
  IncomingValueIR,
  LandingSection,
  MergeInto,
  MergeRule,
  ModelIR,
  NamePartIR,
  NumberFormat,
  OccupiesIR,
  OnboardingStep,
  OutgoingIR,
  OutgoingListIR,
  PageIR,
  PageSection,
  PatternKind,
  PatternOf,
  PaymentIR,
  QueryIR,
  RecipientIR,
  ScalarType,
  SemanticText,
  SpecIR,
  StandardActionIR,
  TimerIR,
  TimerScheduleIR,
  UniqueIR,
  UniqueScope,
} from "./ir.js";
export {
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
  PICTURES_MAX,
  SCALAR_TYPES,
  storageOf,
  storesFiles,
  storesPictures,
  TIMER_EVERY,
  titleField,
  typeKey,
  USER_MODEL,
} from "./ir.js";
export { type KeptFound, keptCheck, keptResult } from "./kept-check.js";
export {
  forecastKept,
  isConfirmed,
  KEPT_PATH,
  type KeptAnswer,
  type KeptExample,
  type KeptForecast,
  type KeptMoment,
  type KeptNames,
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
export type { LanguageData } from "./languages/language.js";
export { LANGUAGE_DATA, REQUEST_WORDS } from "./languages.js";
export {
  LOOK_KEYS,
  type LookOrigin,
  type LookReset,
  lookAuthorship,
  type ProjectLook,
  pageLookUx,
  type ResolvedLook,
  resolveLook,
  sameLookTheme,
} from "./look.js";
export type { UxInherited } from "./look-defaults.js";
export type { LookImpact } from "./look-impact.js";
export { lookImpact } from "./look-impact.js";
export {
  CARDS_LOOKS,
  FIELD_LOOKS,
  fieldEnvelope,
  fieldWashed,
  HEADER_MATERIALS,
  LOOK_PLUGINS,
  lookNamed,
  SHAPE_LOOKS,
} from "./look-plugins.js";
export type { LookCommand, LookReady, LookRevision } from "./look-protocol.js";
export {
  currentLookHistory,
  currentLookReady,
  currentLookReply,
  lookCommandRuntime,
  parseLookCommand,
  parseLookReply,
} from "./look-protocol.js";
export {
  broughtMedia,
  cutoutClaims,
  type MediaPlace,
  mediaInUse,
  mediaPlaces,
  slotName,
} from "./media.js";
export { MIGRATIONS, migrateSpec } from "./migrate.js";
export {
  type Actor,
  choose,
  coverageWalk,
  emptyMemory,
  type Memory,
  type Move,
  movesFor,
  seeded,
  valueFor,
  variantsOf,
  walk,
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
  several,
  snake,
  words,
} from "./naming.js";
export { OPENING_FIELDS, unconnectedOpenings } from "./opening-model.js";
export type { AnyOperation, ArgRef, Effect, OperationArgs } from "./operation.js";
export { convertsField, forModels, OperationError, refusedArgs } from "./operation.js";
export { linkedSections, pageModel, pageModels, partSections, patternInfo } from "./patterns.js";
export { PEOPLE_MAX, PEOPLE_PATH, type PersonIR, validatePeople } from "./people.js";
export { type PersonalField, publicPersonal } from "./personal.js";
export type { SpecPlugin } from "./plugin.js";
export { checkJson, PLUGIN_INTERFACE, PLUGIN_INTERFACE_OLDEST } from "./plugin.js";
export { PLUGIN_IMPORTS, pluginImports } from "./plugin-imports.js";
export { builtInKey, resolvePlugin } from "./plugin-load.js";
export { type PreviewPage, previewPages, previewRecordPath } from "./preview-pages.js";
export { privacyCheck } from "./privacy-check.js";
export { readProject } from "./read-project.js";
export { landingCardFields, onlyChoiceValue } from "./record-card.js";
export { type SummaryPart, summaryEligible } from "./record-emphasis.js";
export { recordNames, type StoredRow } from "./record-name.js";
export { type ImportRefusal, parseCsv, readRecords } from "./records.js";
export { type RequiredPath, requiredPaths } from "./required-paths.js";
export {
  fitSamples,
  remapSampleReferences,
  SAMPLE_OWNER,
  type SamplesIR,
  sampleFileText,
  validateSamples,
} from "./samples.js";
export { buildJsonSchema } from "./schema.js";
export type { JsonSchema } from "./section.js";
export { drawsCards, HERO_ACROSS, pictureBehind, recordsPicture } from "./section-looks.js";
export { askedOf } from "./sections/asked.js";
export { parseFieldShorthand } from "./sections/field-type.js";
export { incomingText } from "./sections/incoming.js";
export { filterable, filterThrough, sortableBy } from "./sections/list-keys.js";
export { deadlineText } from "./sections/models.js";
export { readNamePart } from "./sections/name-parts.js";
export { isOwnColumn, OWN_COLUMNS, RESERVED_WORDS } from "./sections/names.js";
export { recipientText } from "./sections/outgoing/recipients.js";
export { carriesExplained, notSendable, outgoingText, sendable } from "./sections/outgoing.js";
export { searchableFields } from "./sections/pages.js";
export { paymentText } from "./sections/payments.js";
export { personaFor, sampleRoles } from "./sections/people-operations.js";
export { EDITABLE_FILES, type EditableFile, emptyFile } from "./sections/spec-operations.js";
export { cronProblem, cronText, timerText } from "./sections/timers.js";
export { renamedPath } from "./sections/written-code.js";
export { sensitiveKind } from "./sensitive.js";
export { sha256Hex } from "./sha256.js";
export { WINDOW_KEY, windowWords } from "./show-window.js";
export { siteButton, siteMenus, siteTarget, writtenLink } from "./site-menu.js";
export type { ValidateOptions } from "./spec.js";
export { SECTIONS, SPEC_VERSION, validateSpec } from "./spec.js";
export type { StyleWhere } from "./style-rule.js";
export {
  appliedStyleRules,
  checkStyleRule,
  STYLE_PROPERTIES,
  styleRuleHash,
  styleRuleId,
  withoutStyleMarkers,
  withoutStyleRule,
  withStyleRule,
} from "./style-rule.js";
export type { ScopedStyleRule } from "./style-scope.js";
export { scopeStyleRule, styleContrast } from "./style-scope.js";
export { didYouMean } from "./suggest.js";
export { fillText, placeholdersOf } from "./template.js";
export type { Mode, ThemeIR, Tokens } from "./theme.js";
export {
  BRAND_WASH_KEEP,
  brandWashColor,
  brandWashStrength,
  builtInThemes,
  deriveTokens,
  hardToRead,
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
  withBackground,
} from "./theme.js";
export { areaChoices, themeCharacters } from "./theme-characters.js";
export { themeFit } from "./theme-fit.js";
export { stageThemeSelection } from "./theme-look-edit.js";
export { buildThemeSchema } from "./theme-schema.js";
export { hasAppearance, themeStructure } from "./theme-structure.js";
export {
  DEFAULT_STYLE,
  DISPLAY_FONTS,
  FONT_WEIGHTS,
  STYLE_VALUES,
  type ThemeStyle,
} from "./theme-style.js";
export { threadBindings } from "./thread.js";
export { type GroupEdge, looseReferrers, trashGroup } from "./trash-group.js";
export { signInsGoneText } from "./undo-words.js";
export { writeUniqueScopes } from "./unique-scopes.js";
export { unplacedTransitions } from "./unplaced-transitions.js";
export { DEFAULT_FIELD_STRENGTH, DEFAULT_FIELD_VARIANT } from "./ux/field-look.js";
export type { Band, Icon, ListReadIR, PageUx, ReadIR, ThemePreset, UxIR, Voice } from "./ux.js";
export {
  BANDS,
  CONTROLS,
  cardCover,
  cardLine,
  cardSpan,
  cardText,
  cardTexts,
  controlUnfit,
  datesBy,
  emptyUx,
  FONTS,
  fieldReads,
  HEADER_LOOKS,
  hasSite,
  inlineFields,
  modelCardText,
  orderOnly,
  pageIcon,
  pageTokens,
  READ_KEYS,
  READ_SECONDS,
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
export { PHONE, textLimits } from "./values.js";
export {
  type Check,
  type CheckId,
  type Consequence,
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
export { visitorChoiceReads } from "./visitor-choices.js";
export {
  type ClosedRecords,
  closedRecords,
  VISITOR_WARNINGS,
  visitorWarnings,
} from "./visitor-warnings.js";
