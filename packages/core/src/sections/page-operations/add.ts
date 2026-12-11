// The operations that add a page of a pattern of its own (../page-operations.ts): users, data,
// review, calculator, custom, privacy, sections, settings and onboarding pages, each with the list
// of its pattern's operations.
import type { PageIR } from "../../ir.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../../operation.js";
import { checkFieldArg, FIELD_ARG, type FieldArg } from "../model-operations.js";
import { FIELD_NAME_PATTERN, NAME_PATTERN, nameRule } from "../names.js";
import { addToMainMenu, componentName } from "./shared.js";

const addUsersPage: Operation<{ page?: string; route?: string }> = {
  name: "addUsersPage",
  summary:
    "Add a page where administrators invite people by email address with a role, change roles and remove users; it goes in the main menu. An app has one.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.route", "smithable.yml:pages.*.users"],
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name; team when left out." },
      route: { type: "string", description: "Defaults to / plus the page name." },
    },
  },
  positional: ["page", "route"],
  describe: ({ page = "team" }) => `Add users page ${page}`,
  destructive: () => false,
  apply({ spec, auth }, { page = "team", route }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    const existing = ir.pages.find((p) => p.pattern.kind === "users");
    if (existing) throw new OperationError(`The ${existing.id} page already manages users.`);
    if (auth?.get(["signIn"]) === "none")
      throw new OperationError("A users page needs sign-in, and this app has none.");
    spec.add(["pages"], page, route ? { route, users: "manage" } : { users: "manage" });
    addToMainMenu(spec, page);
    return [];
  },
};

const addDataPage: Operation<{ page?: string; route?: string; models?: string[] }> = {
  name: "addDataPage",
  summary:
    "Add an administrators' page with every model's records (or the models named) to find, open, change and delete; it goes in the main menu.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.route", "smithable.yml:pages.*.data"],
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name; admin when left out." },
      route: { type: "string", description: "Defaults to / plus the page name." },
      models: refTo(
        { ref: "model", label: "Models" },
        { description: "Leave out for every model." },
        true,
      ),
    },
  },
  positional: ["page", "route", "...models"],
  describe: ({ page = "admin", models }) =>
    `Add data page ${page} (${models?.length ? models.join(", ") : "every model"})`,
  destructive: () => false,
  apply({ spec, auth }, { page = "admin", route, models }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    if (auth?.get(["signIn"]) === "none")
      throw new OperationError(
        "A data page is for administrators: it needs sign-in, and this app has none.",
      );
    for (const m of models ?? [])
      if (!ir.models.some((x) => x.name === m))
        throw new OperationError(`There is no model named "${m}".`);
    const data = models?.length ? models : "all";
    spec.add(["pages"], page, route ? { route, data } : { data });
    addToMainMenu(spec, page);
    return [];
  },
};

const addReviewPage: Operation<{ page?: string; route?: string; models?: string[] }> = {
  name: "addReviewPage",
  summary:
    "Add the page where the pictures and files that wait for review (a model's review) are approved or rejected, for admins and the roles granted review; it goes in the main menu.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.route", "smithable.yml:pages.*.review"],
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name; review when left out." },
      route: { type: "string", description: "Defaults to / plus the page name." },
      models: refTo(
        { ref: "model", label: "Models" },
        { description: "Leave out for every model with review." },
        true,
      ),
    },
  },
  positional: ["page", "route", "...models"],
  describe: ({ page = "review", models }) =>
    `Add review page ${page} (${models?.length ? models.join(", ") : "every reviewed model"})`,
  destructive: () => false,
  apply({ spec, auth }, { page = "review", route, models }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    if (auth?.get(["signIn"]) === "none")
      throw new OperationError(
        "A review page is for reviewers: it needs sign-in, and this app has none.",
      );
    for (const m of models ?? [])
      if (!ir.models.some((x) => x.name === m))
        throw new OperationError(`There is no model named "${m}".`);
    const review = models?.length ? models : "all";
    spec.add(["pages"], page, route ? { route, review } : { review });
    addToMainMenu(spec, page);
    return [];
  },
};

const addCalculatorPage: Operation<{ page: string; fields: Record<string, FieldArg> }> = {
  name: "addCalculatorPage",
  summary:
    "Add a calculator page: fields written as a model's, the entered ones its inputs and the formula fields its results, stored nowhere; it goes in the main menu.",
  sets: [
    "smithable.yml:pages.*",
    "smithable.yml:pages.*.calculator",
    "smithable.yml:pages.*.calculator.fields",
  ],
  schema: {
    type: "object",
    required: ["page", "fields"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. mortgage." },
      fields: {
        type: "object",
        additionalProperties: FIELD_ARG,
        description:
          'Field name → type shorthand, e.g. { "price": "money = 300000", "years": "int = 25" }; a result is a computed field, { "type": "money", "formula": "price / years" }.',
      },
    },
  },
  positional: ["page", "...fields"],
  describe: ({ page, fields }) =>
    `Add calculator page ${page} with ${Object.keys(fields).join(", ")}`,
  destructive: () => false,
  apply({ spec }, { page, fields }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    if (!Object.keys(fields).length)
      throw new OperationError("A calculator needs at least one field, e.g. price=money.");
    for (const [f, value] of Object.entries(fields)) checkFieldArg(f, value);
    spec.add(["pages"], page, { calculator: { fields } });
    addToMainMenu(spec, page);
    return [];
  },
};

export const calculatorOperations: AnyOperation[] = [addCalculatorPage];

const addCustomPage: Operation<{ page: string; component: string }> = {
  name: "addCustomPage",
  summary:
    "Add a page of your own (a chart, a map, a planner): its component is created once in src/custom/pages/ and is yours; the route, access and menu entry stay Smithable's.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.custom"],
  schema: {
    type: "object",
    required: ["page", "component"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. planner." },
      component: { type: "string", description: "The component's name, e.g. Planner." },
    },
  },
  positional: ["page", "component"],
  describe: ({ page, component }) => `Add page ${page}, your own ${component}`,
  destructive: () => false,
  apply({ spec }, { page, component }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    componentName(component);
    spec.add(["pages"], page, { custom: component });
    addToMainMenu(spec, page);
    return [];
  },
};

export const customOperations: AnyOperation[] = [addCustomPage];

/** A privacy page written from the app (docs/design/legal-page.md); public, linked from the footer. */
const addPrivacyPage: Operation<{ page?: string; route?: string }> = {
  name: "addPrivacyPage",
  summary:
    "Add a privacy page written from the app itself (who runs it, what it stores and why, cookies, mail, logs, rights); open to visitors and linked from the site's footer. The operator's name and contact go in smithable.content.yml.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.route", "smithable.yml:pages.*.legal"],
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      page: { type: "string", description: 'Page name; "privacy" unless said otherwise.' },
      route: { type: "string", description: "Defaults to /privacy." },
    },
  },
  positional: ["page", "route"],
  describe: ({ page = "privacy" }) => `Add the privacy page ${page}`,
  destructive: () => false,
  apply({ spec, auth }, { page = "privacy", route }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    if (ir.pages.some((p) => p.pattern.kind === "legal"))
      throw new OperationError("The app has a privacy page already.");
    const path = route ?? `/${page}`;
    if (ir.pages.some((p) => p.route === path))
      throw new OperationError(`Another page is at ${path} already.`);
    spec.add(["pages"], page, { route: path, legal: "privacy" });
    // For visitors: listed as public.
    if (auth) {
      const pages = auth.get(["public", "pages"]);
      if (Array.isArray(pages)) auth.set(["public", "pages"], [...(pages as string[]), page]);
      else auth.add(["public"], "pages", [page]);
    }
    return [];
  },
};

export const legalOperations: AnyOperation[] = [addPrivacyPage];

const addSectionsPage: Operation<{ page: string; route?: string }> = {
  name: "addSectionsPage",
  summary:
    "Add a page of parts and no kind (an about page), starting with a text section; add more with addSection. It is in the main menu.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.route", "smithable.yml:pages.*.sections"],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. about." },
      route: { type: "string", description: "Defaults to / plus the page name." },
    },
  },
  positional: ["page", "route"],
  describe: ({ page }) => `Add page ${page}, a page of sections`,
  destructive: () => false,
  apply({ spec }, { page, route }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    const sections = { intro: { text: null } };
    spec.add(["pages"], page, route ? { route, sections } : { sections });
    addToMainMenu(spec, page);
    return [];
  },
};

const addSettingsPage: Operation<{ page: string; model: string }> = {
  name: "addSettingsPage",
  summary:
    "Add a page that edits one record of a model: the viewer's own when its records are private, the app's when they are shared. It goes in the main menu.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.settings"],
  schema: {
    type: "object",
    required: ["page", "model"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. settings." },
      model: refTo({ ref: "model", label: "Record of" }),
    },
  },
  positional: ["page", "model"],
  describe: ({ page, model }) => `Add settings page ${page} for ${model}`,
  destructive: () => false,
  apply({ spec }, { page, model }, ir) {
    newPage(ir, page, model);
    spec.add(["pages"], page, { settings: model });
    addToMainMenu(spec, page);
    return [];
  },
};

const addOnboardingPage: Operation<{
  page: string;
  model: string;
  steps: Record<string, string[] | string>;
}> = {
  name: "addOnboardingPage",
  summary:
    "Add an onboarding: a model's settings record filled in steps the first time someone signs in, each step asking for some of its fields. The steps must ask for every required field without a default. Its titles and texts go in smithable.content.yml.",
  sets: [
    "smithable.yml:pages.*",
    "smithable.yml:pages.*.onboarding",
    "smithable.yml:pages.*.onboarding.model",
    "smithable.yml:pages.*.onboarding.steps",
    "smithable.yml:pages.*.onboarding.steps.*",
    "smithable.yml:pages.*.onboarding.steps.*.*",
  ],
  schema: {
    type: "object",
    required: ["page", "model", "steps"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. welcome." },
      model: refTo({ ref: "model", label: "Record of" }),
      steps: {
        type: "object",
        additionalProperties: { type: ["array", "string"], items: { type: "string" } },
        description:
          'The steps in order, each with the fields it asks for, e.g. { "business": ["businessName", "vatNumber"], "payment": ["iban"] }.',
      },
    },
  },
  positional: ["page", "model"],
  describe: ({ page, model }) => `Add onboarding page ${page} for ${model}`,
  destructive: () => false,
  apply({ spec }, { page, model, steps }, ir) {
    newPage(ir, page, model);
    const written = Object.fromEntries(
      Object.entries(steps).map(([step, fields]) => [
        step,
        Array.isArray(fields) ? fields : fields.split(/[\s,]+/).filter(Boolean),
      ]),
    );
    if (!Object.keys(written).length)
      throw new OperationError(
        'An onboarding needs a step, e.g. { "business": ["businessName"] }.',
      );
    for (const [step, fields] of Object.entries(written)) {
      if (!FIELD_NAME_PATTERN.test(step))
        throw new OperationError(
          `A step is named like business: a small letter, then letters and digits; not "${step}".`,
        );
      if (!fields.length) throw new OperationError(`The ${step} step asks for no field.`);
    }
    spec.add(["pages"], page, { onboarding: { model, steps: written } });
    return [];
  },
};

/** Refuses a name a new page cannot have, or a model there is not. */
function newPage(ir: { pages: PageIR[]; models: { name: string }[] }, page: string, model: string) {
  if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
  if (ir.pages.some((p) => p.id === page))
    throw new OperationError(`Page "${page}" already exists.`);
  if (!ir.models.some((m) => m.name === model))
    throw new OperationError(`There is no model named "${model}".`);
}

/** Operations of a page of sections. */
export const sectionsOperations: AnyOperation[] = [addSectionsPage];

export const settingsOperations: AnyOperation[] = [addSettingsPage];
export const onboardingOperations: AnyOperation[] = [addOnboardingPage];
/** Operations of the data pattern. */
export const dataOperations: AnyOperation[] = [addDataPage];
export const reviewOperations: AnyOperation[] = [addReviewPage];
/** Operations of the users pattern. */
export const usersOperations: AnyOperation[] = [addUsersPage];
