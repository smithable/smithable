import "../auth.js";
import "../condition.js";
import "../content.js";
import "../ir.js";
import "../operation.js";
import "../patterns.js";

import "./document.js";
import "./list-keys.js";
import "./model-operations.js";
import "./names.js";
import "./schedule-operations.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
export {
  calculatorOperations,
  customOperations,
  dataOperations,
  legalOperations,
  onboardingOperations,
  reviewOperations,
  sectionsOperations,
  settingsOperations,
  usersOperations,
} from "./page-operations/add.js";
export { crudOperations } from "./page-operations/crud.js";
export { dashboardOperations } from "./page-operations/dashboard.js";
export { landingOperations } from "./page-operations/landing.js";
export {
  navigationOperations,
  pageOperations,
  siteNavigationOperations,
} from "./page-operations/pages.js";
export {
  articlesOperations,
  calendarOperations,
  orderOperations,
} from "./page-operations/parts.js";
