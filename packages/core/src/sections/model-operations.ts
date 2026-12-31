import "../columns.js";
import "../condition.js";
import "../formula.js";
import "../ir.js";
import "../naming.js";
import "../operation.js";
import type { AnyOperation } from "../operation.js";
import "../patterns.js";
import "../show-window.js";
import "./field-type.js";
import "./models.js";
import "./name-parts.js";
import "./names.js";
import { scheduleOperations } from "./schedule-operations.js";

export { longForm } from "./model-operations/field-rules.js";
export {
  checkFieldArg,
  FIELD_ARG,
  FIELD_BOUNDS,
  type FieldArg,
} from "./model-operations/fields.js";
export { renameInFormulas, renameValuesInFormulas } from "./model-operations/formulas.js";
export { fieldPath } from "./model-operations/shared.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import {
  setFieldDefault,
  setFieldRange,
  setFieldRules,
  setNumberFormat,
} from "./model-operations/field-rules.js";
import {
  addField,
  addModel,
  changeField,
  removeField,
  renameField,
  renameModel,
} from "./model-operations/fields.js";
import { setMeaning } from "./model-operations/meaning.js";
import { setNamedBy } from "./model-operations/named-by.js";
import {
  importRecords,
  setCapacity,
  setReview,
  setTrash,
  setWindow,
} from "./model-operations/records.js";
import { setThread } from "./model-operations/thread.js";
import { setUnique } from "./model-operations/unique.js";

export const modelOperations: AnyOperation[] = [
  setMeaning,
  setNamedBy,
  setThread,
  setUnique,
  addModel,
  addField,
  changeField,
  setFieldRules,
  setFieldDefault,
  setFieldRange,
  setNumberFormat,
  renameField,
  removeField,
  renameModel,
  setCapacity,
  ...scheduleOperations,
  setTrash,
  setWindow,
  setReview,
  importRecords,
];
