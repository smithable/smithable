export { plural } from "@smithable/core";
export { earlierActionName } from "./actions.js";
export { convertedValue, valueCheck } from "./convert-values.js";
export { samplePeople } from "./dev-door.js";
export { FONT_ASSET_VERSION, FONT_ASSETS, fontImportRuntime } from "./fonts.js";
export { explainAnswers } from "./generate/answers.js";
export { appMark } from "./generate/app-files.js";
export type { GeneratedFile, GenerateOptions } from "./generate.js";
export {
  customPageFromEdit,
  customPageSource,
  generateApp,
  privacyReviews,
  readme,
  starterSources,
  withoutReplyTo,
} from "./generate.js";
export { implementationIndex } from "./implementation.js";
export {
  fieldColumn,
  importColumns,
  importOwnerColumn,
  importUniqueKeys,
  insertRecord,
  nextNumbers,
  recordTable,
  type StoredValue,
  storedValue,
} from "./import.js";
export { KEPT_CONFIG, KEPT_REACHED, KEPT_REPORT, keptRunFiles } from "./kept-test.js";
export { kitSummary } from "./kit-summary.js";
export {
  CARRIED,
  type ColumnConversion,
  type ColumnFill,
  carryFieldSql,
  carryMarksSql,
  carryModelSql,
  changeLines,
  choiceValueSql,
  columnOf,
  convertColumns,
  copyKeptColumns,
  dropTakenColumn,
  dropTakenTables,
  dropTakenTablesSql,
  emptyValue,
  endLeftLinksSql,
  fillColumns,
  goneFirst,
  hasMarks,
  inSnapshot,
  inTurn,
  NAMING_TABLES,
  NOTHING_LOST,
  rebuiltFor,
  renameColumnSql,
  renameInSnapshot,
  renameModelInSnapshot,
  renameModelSql,
  unsaidChanges,
  wholeReferences,
} from "./migrations.js";
export { marksExplained, payLinksExplained, pushEntries } from "./outgoing.js";
export { calendarBlockName } from "./pages/calendar.js";
export { landingCardFields, onlyChoiceValue } from "./pages/landing.js";
export type { PrivacyFactKey } from "./pages/legal.js";
export { siteFrameMeetsGuest } from "./pages/root.js";
export { dataKey, scalarField, tableNames, titleField } from "./shared.js";
export { OWN_TIMES, type OwnTimes, SIGN_IN_ROWS, type SignInRows } from "./sign-in-rows.js";
export {
  RELEASE_AGE_EXCEPTIONS,
  RELEASE_EXCLUSIONS,
  RELEASE_POLICY,
  STACK_PROFILE,
} from "./stack.js";
export { STACK_PINS_HASH } from "./stack-pins.js";
export {
  modelOfFile,
  modelOfTable,
  SURFACE,
  type SurfaceModule,
  surfaceOf,
  surfaceText,
} from "./surface.js";
export { TEMPLATES as kitSources } from "./templates.gen.js";
export { themeCss, themeOf } from "./themes.js";
export { emptyTrashSql, trashKinds, trashQuery } from "./trash-off.js";
