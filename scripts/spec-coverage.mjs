// The inventory is independent of which constructs happen to occur in an example.
// Paths use the notation of ultra-coverage, qualified by the file that defines them.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse } from "@babel/parser";
import {
  excluded,
  expectedFeatures,
  features,
  pairs,
  variants,
  witnesses,
} from "./feature-pairs.mjs";

const { parse: parseYaml } = createRequire(
  new URL("../packages/core/package.json", import.meta.url),
)("yaml");
const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");

export function entries(schemas) {
  const all = new Set();
  function visit(node, path, section) {
    if (!node || typeof node !== "object") return;
    if (node.$ref || node.patternProperties || node.prefixItems || Array.isArray(node.items))
      throw new Error(`Extend the coverage walker for ${path}`);
    // Some content page keys double as arbitrary section names. The schema repeats
    // the section there (also in document). Keep only the page-specific additions.
    if (section && isDeepStrictEqual(node, section)) return;
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (section?.properties?.[key] && isDeepStrictEqual(child, section.properties[key])) continue;
      const name = `${path}.${key}`;
      all.add(name);
      visit(
        child,
        name,
        path === "smithable.content.yml.pages.*" ? node.additionalProperties : undefined,
      );
    }
    visit(node.additionalProperties, `${path}.*`);
    visit(node.items, `${path}[]`);
    for (const kind of ["oneOf", "anyOf", "allOf"])
      for (const branch of node[kind] ?? []) visit(branch, path, section);
    for (const branch of [node.then, node.else, ...Object.values(node.dependencies ?? {})])
      if (!Array.isArray(branch)) visit(branch, path, section);
    // Constraints under not exclude choices. Repeated alternatives and the
    // string and number spellings of the format version count just once.
    for (const value of node.enum ?? []) all.add(`${path}=${value}`);
    if (Object.hasOwn(node, "const")) all.add(`${path}=${node.const}`);
  }
  for (const [file, schema] of Object.entries(schemas)) visit(schema, file);
  return all;
}

function inventory() {
  const dir = "packages/core/schema/";
  const files = readdirSync(new URL(dir, root)).filter((f) => f.endsWith(".schema.json"));
  if (!files.includes("smithable.schema.json")) throw new Error("Missing spec schema");
  return entries(
    Object.fromEntries(
      files.map((file) => [file.replace(/\.schema\.json$/, ".yml"), JSON.parse(read(dir + file))]),
    ),
  );
}

// A reviewed link from an entry to an observable check in scripts/test-apps.mjs.
// The third column is the ID passed to specFailed in the running flow.
const checks = [
  ["booking", "teachFlow", "subscriber-form", ["smithable.context.yml.plugins"]],
  [
    "status",
    "analyticsFlow",
    "plausible-counter",
    ["smithable.context.yml.analytics", "smithable.context.yml.analytics.plausible"],
  ],
  ["status", "analyticsFlow", "google-counter", ["smithable.context.yml.analytics.google"]],
  ["status", "analyticsFlow", "umami-counter", ["smithable.context.yml.analytics.umami"]],
  ["status", "analyticsFlow", "fathom-counter", ["smithable.context.yml.analytics.fathom"]],
  [
    "ultra",
    "paymentRoutingFlow",
    "fake-checkout",
    ["smithable.context.yml.payments.provider=fake"],
  ],
  [
    "ultra",
    "paymentRoutingFlow",
    "stripe-checkout",
    [
      "smithable.context.yml.payments",
      "smithable.context.yml.payments.provider",
      "smithable.context.yml.payments.provider=stripe",
    ],
  ],
  [
    "ultra",
    "paymentRoutingFlow",
    "mollie-checkout",
    ["smithable.context.yml.payments.provider=mollie"],
  ],
  ["records", "publicAskFlow", "visitor-ask", ["smithable.auth.yml.assistant.for=anyone"]],
  ["records", "publicAskFlow", "member-all", ["smithable.auth.yml.roles.*=all"]],
  ["ultra", "reviewAndAskFlow", "review-all", ["smithable.auth.yml.roles.*.review=all"]],
  ["ultra", "reviewAndAskFlow", "read-only-ask", ["smithable.auth.yml.assistant.may=read"]],
  [
    "api",
    "askPanelFlow",
    "confirm-change",
    ["smithable.auth.yml.assistant.may", "smithable.auth.yml.assistant.may=change"],
  ],
  ["api", "apiAuthFlow", "google-button", ["smithable.auth.yml.signIn.providers[]=google"]],
  ["api", "apiAuthFlow", "facebook-button", ["smithable.auth.yml.signIn.providers[]=facebook"]],
  ["api", "apiAuthFlow", "default-member", ["smithable.auth.yml.defaultRole"]],
  ["api", "apiAuthFlow", "listed-owner", ["smithable.auth.yml.admins"]],
  ["api", "apiAuthFlow", "names-by-admins", ["smithable.auth.yml.signIn.changeOwnName"]],
  ["api", "apiAuthFlow", "except-note", ["smithable.auth.yml.api.except"]],
  ["api", "apiAuthFlow", "delete-tool", ["smithable.auth.yml.api.assistants.delete"]],
  ["api", "apiAuthFlow", "no-actions", ["smithable.auth.yml.roles.*.actions=none"]],
  [
    "api",
    "apiAuthFlow",
    "all-actions",
    ["smithable.auth.yml.roles.*.actions", "smithable.auth.yml.roles.*.actions=all"],
  ],
  ["product", "productAccessFlow", "no-sign-in", ["smithable.auth.yml.signIn=none"]],
  [
    "crm",
    "browserFlow",
    "email-option",
    [
      "smithable.auth.yml.signIn",
      "smithable.auth.yml.signIn.providers",
      "smithable.auth.yml.signIn.providers[]=email",
    ],
  ],
  ["crm", "browserFlow", "invite-only", ["smithable.auth.yml.signIn.selfSignUp"]],
  ["crm", "browserFlow", "invited-domain", ["smithable.auth.yml.signIn.allowedDomains"]],
  ["crm", "browserFlow", "sales-description", ["smithable.auth.yml.roles.*.description"]],
  [
    "records",
    "newAddressFlow",
    "member-ask",
    [
      "smithable.auth.yml.assistant",
      "smithable.auth.yml.assistant.for",
      "smithable.auth.yml.assistant.for=signed-in",
    ],
  ],
  ["api", "apiTrashFlow", "member-add", ["smithable.auth.yml.roles.*.create=all"]],
  ["api", "apiTrashFlow", "member-edit", ["smithable.auth.yml.roles.*.write=all"]],
  [
    "api",
    "apiTrashFlow",
    "member-delete",
    ["smithable.auth.yml.roles.*.delete", "smithable.auth.yml.roles.*.delete=all"],
  ],
  ["marketplace", "reviewFlow", "seller-pages", ["smithable.auth.yml.roles.*.pages=all"]],
  ["ultra", "workshopAccessFlow", "staff-draft", ["smithable.auth.yml.roles.*.read=all"]],
  ["ultra", "workshopAccessFlow", "staff-reviews", ["smithable.auth.yml.roles.*.review"]],
  [
    "ultra",
    "numberFormatsFlow",
    "no-number-grouping",
    ["smithable.yml.models.*.fields.*.numberFormat=plain"],
  ],
  [
    "ultra",
    "numberFormatsFlow",
    "unscaled-percent",
    ["smithable.yml.models.*.fields.*.numberFormat=percent"],
  ],
  [
    "ultra",
    "numberFormatsFlow",
    "regional-fixed-decimals",
    ["smithable.yml.models.*.fields.*.numberFormat"],
  ],
  ["ultra", "builtWithFlow", "built-with", ["smithable.ux.yml.builtWith"]],
  [
    "booking",
    "calendarFlow",
    "calendar-days",
    [
      "smithable.yml.pages",
      "smithable.yml.pages.*.calendar",
      "smithable.ux.yml.pages",
      "smithable.ux.yml.pages.*.calendar",
      "smithable.ux.yml.pages.*.calendar.view",
      "smithable.ux.yml.pages.*.calendar.view=days",
    ],
  ],
  ["booking", "calendarFlow", "level-colour", ["smithable.ux.yml.pages.*.calendar.colorBy"]],
  ["booking", "calendarFlow", "places", ["smithable.ux.yml.pages.*.calendar.capacity"]],
  [
    "booking",
    "calendarFlow",
    "time-filter",
    [
      "smithable.ux.yml.pages.*.calendar.filters",
      "smithable.ux.yml.pages.*.calendar.filters[]=timeOfDay",
    ],
  ],
  ["booking", "calendarFlow", "coming-dates", ["smithable.ux.yml.pages.*.sections.*.layout=dates"]],
  ["booking", "calendarFlow", "class-filter", ["smithable.yml.pages.*.filters"]],
  [
    "booking",
    "bookingsListFlow",
    "member-pages",
    ["smithable.auth.yml.roles", "smithable.auth.yml.roles.*.pages"],
  ],
  ["booking", "bookingsListFlow", "private-bookings", ["smithable.auth.yml.defaultAccess=private"]],
  ["booking", "bookingsListFlow", "staff-read", ["smithable.auth.yml.roles.*.read"]],
  [
    "booking",
    "articlesFlow",
    "public-posts",
    [
      "smithable.auth.yml.public",
      "smithable.auth.yml.public.pages",
      "smithable.auth.yml.public.read",
      "smithable.auth.yml.public.read[].*.where",
    ],
  ],
  [
    "booking",
    "landingFlow",
    "contact-message",
    ["smithable.auth.yml.public.create", "smithable.yml.pages.*.landing.*.form"],
  ],
  ["booking", "bookingFlow", "member-create", ["smithable.auth.yml.roles.*.create"]],
  ["status", "statusFlow", "api-excluded", ["smithable.auth.yml.api.models"]],
  ["status", "statusFlow", "resolve", ["smithable.auth.yml.api.actions"]],
  ["status", "statusFlow", "tools", ["smithable.auth.yml.api.assistants"]],
  [
    "api",
    "apiFlow",
    "shared-tasks",
    [
      "smithable.auth.yml.api",
      "smithable.auth.yml.api.models=all",
      "smithable.auth.yml.defaultAccess",
      "smithable.auth.yml.defaultAccess=shared",
    ],
  ],
  ["api", "apiFlow", "edit-task", ["smithable.auth.yml.roles.*.write"]],
  ["api", "apiFlow", "complete-task", ["smithable.auth.yml.api.actions=all"]],
  [
    "booking",
    "sessionsListFlow",
    "hidden-filter",
    ["smithable.ux.yml.pages.*.filters", "smithable.ux.yml.pages.*.filters.shown"],
  ],
  [
    "booking",
    "sessionsListFlow",
    "teacher-portrait",
    ["smithable.ux.yml.pages.*.filters.look", "smithable.ux.yml.pages.*.filters.look=chips"],
  ],
  [
    "booking",
    "languagesFlow",
    "language",
    ["smithable.content.yml.languages", "smithable.content.yml.languages[]=sv"],
  ],
  [
    "booking",
    "languagesFlow",
    "translated-title",
    ["smithable.content.yml.pages", "smithable.content.yml.pages.*.*.title"],
  ],
  [
    "invoicing",
    "invoicePaymentFlow",
    "invoice-state",
    ["smithable.yml.payments", "smithable.yml.payments.*.when"],
  ],
  ["kiosk", "kioskFlow", "order-opening", ["smithable.yml.pages.*.order.opening"]],
  ["kiosk", "kioskPaymentFlow", "order-amount", ["smithable.yml.payments.*.amount"]],
  [
    "crm",
    "builderPolicyFlow",
    "builder-local",
    ["smithable.context.yml.ai", "smithable.context.yml.ai.policy=local-only"],
  ],
  ["crm", "builderPolicyFlow", "builder-eu", ["smithable.context.yml.ai.policy=eu-only"]],
  ["crm", "builderPolicyFlow", "builder-best", ["smithable.context.yml.ai.policy=best-available"]],
  ["crm", "builderPolicyFlow", "builder-host", ["smithable.context.yml.ai.policy"]],
  ["crm", "builderPolicyFlow", "builder-custom", ["smithable.context.yml.ai.policy=custom"]],
  ["crm", "builderPolicyFlow", "builder-list", ["smithable.context.yml.ai.allow"]],
  [
    "crm",
    "browserFlow",
    "model-create",
    ["smithable.yml.models", "smithable.yml.models.*.fields", "smithable.yml.pages.*.crud"],
  ],
  ["crm", "browserFlow", "field-type", ["smithable.yml.models.*.fields.*.type"]],
  ["crm", "browserFlow", "trash-restore", ["smithable.yml.models.*.trash"]],
  [
    "crm",
    "crmFormsFlow",
    "form-groups",
    [
      "smithable.ux.yml.pages.*.form",
      "smithable.ux.yml.pages.*.form.sections",
      "smithable.ux.yml.pages.*.form.sections[].name",
      "smithable.ux.yml.pages.*.form.sections[].fields",
    ],
  ],
  [
    "crm",
    "crmFormsFlow",
    "form-columns",
    ["smithable.ux.yml.pages.*.form.columns", "smithable.ux.yml.pages.*.form.columns=2"],
  ],
  [
    "crm",
    "crmFormsFlow",
    "control-combobox",
    ["smithable.ux.yml.pages.*.form.control", "smithable.ux.yml.pages.*.form.control.*=combobox"],
  ],
  ["crm", "crmFormsFlow", "control-textarea", ["smithable.ux.yml.pages.*.form.control.*=textarea"]],
  [
    "crm",
    "crmFormsFlow",
    "form-aside",
    ["smithable.ux.yml.pages.*.form.aside", "smithable.ux.yml.pages.*.form.aside=summary"],
  ],
  [
    "crm",
    "crmFormsFlow",
    "field-value-word",
    [
      "smithable.content.yml.models",
      "smithable.content.yml.models.*.fields",
      "smithable.content.yml.models.*.fields.*.values",
    ],
  ],
  ["crm", "crmFormsFlow", "field-help", ["smithable.content.yml.models.*.fields.*.help"]],
  ["crm", "crmFormsFlow", "field-label", ["smithable.content.yml.models.*.fields.*.label"]],
  ["crm", "crmFormsFlow", "field-min", ["smithable.yml.models.*.fields.*.min"]],
  ["crm", "crmFormsFlow", "field-formula", ["smithable.yml.models.*.fields.*.formula"]],
  [
    "booking",
    "bookingFlow",
    "capacity-full",
    [
      "smithable.yml.models.*.capacity",
      "smithable.yml.models.*.capacity.per",
      "smithable.yml.models.*.capacity.max",
    ],
  ],
  [
    "booking",
    "bookingFlow",
    "reserve-words",
    ["smithable.content.yml.models.*.reserve", "smithable.content.yml.models.*.reserve.book"],
  ],
  ["booking", "bookingFlow", "cancel-until", ["smithable.yml.models.*.capacity.cancelUntil"]],
  ["booking", "bookingFlow", "closes-changes", ["smithable.yml.models.*.capacity.closesChanges"]],
  ["booking", "bookingFormsFlow", "booking-closes", ["smithable.yml.models.*.capacity.closes"]],
  ["booking", "bookingFormsFlow", "field-order", ["smithable.ux.yml.pages.*.form.fieldOrder"]],
  [
    "booking",
    "bookingFormsFlow",
    "control-select",
    ["smithable.ux.yml.pages.*.form.control.*=select"],
  ],
  [
    "booking",
    "bookingFormsFlow",
    "control-stepper",
    ["smithable.ux.yml.pages.*.form.control.*=stepper"],
  ],
  ["booking", "bookingFormsFlow", "field-default", ["smithable.yml.models.*.fields.*.default"]],
  ["booking", "bookingFormsFlow", "named-by", ["smithable.yml.models.*.namedBy"]],
  ["booking", "landingFlow", "form-thanks", ["smithable.content.yml.pages.*.*.thanks"]],
  [
    "invoicing",
    "invoiceFormsFlow",
    "set-by-app",
    ["smithable.yml.models.*.fields.*.by", "smithable.yml.models.*.fields.*.by=app"],
  ],
  ["invoicing", "invoiceFormsFlow", "field-unique", ["smithable.yml.models.*.fields.*.unique"]],
  ["invoicing", "invoiceFormsFlow", "field-locked", ["smithable.yml.models.*.fields.*.locked"]],
  ["invoicing", "invoiceFormsFlow", "field-max", ["smithable.yml.models.*.fields.*.max"]],
  [
    "invoicing",
    "addChildFlow",
    "lines-inline",
    ["smithable.ux.yml.pages.*.record.lists", "smithable.ux.yml.pages.*.record.lists.*=inline"],
  ],
  ["invoicing", "onboardingFlow", "onboarding-steps", ["smithable.yml.pages.*.onboarding.steps"]],
  [
    "invoicing",
    "onboardingFlow",
    "onboarding-record",
    ["smithable.yml.pages.*.onboarding", "smithable.yml.pages.*.onboarding.model"],
  ],
  ["invoicing", "onboardingFlow", "settings-saved", ["smithable.yml.pages.*.settings"]],
  ["status", "statusFormsFlow", "control-radio", ["smithable.ux.yml.pages.*.form.control.*=radio"]],
  [
    "marketplace",
    "marketplaceFlow",
    "favourites",
    ["smithable.yml.pages.*.favorites", "smithable.yml.pages.*.favorites=only"],
  ],
  [
    "booking",
    "outgoingFlow",
    "booking-mail",
    [
      "smithable.content.yml.outgoing",
      "smithable.content.yml.outgoing.*.subject",
      "smithable.yml.outgoing",
      "smithable.yml.outgoing.*.to",
      "smithable.yml.outgoing.*.recipient",
      "smithable.yml.outgoing.*.when",
    ],
  ],
  ["booking", "outgoingFlow", "booking-words", ["smithable.content.yml.outgoing.*.text"]],
  ["booking", "outgoingFlow", "mail-previous", ["smithable.yml.outgoing.*.previous"]],
  ["booking", "outgoingFlow", "mail-show", ["smithable.yml.outgoing.*.show"]],
  ["booking", "outgoingFlow", "mail-fields", ["smithable.yml.outgoing.*.fields"]],
  ["booking", "visitorMailFlow", "reply-to", ["smithable.yml.outgoing.*.replyTo"]],
  ["booking", "bookingTimersFlow", "remind-at", ["smithable.yml.timers.*.at"]],
  [
    "booking",
    "bookingTimersFlow",
    "remind-on",
    ["smithable.yml.timers", "smithable.yml.timers.*.on"],
  ],
  [
    "booking",
    "bookingTimersFlow",
    "every-day",
    ["smithable.yml.timers.*.every", "smithable.yml.timers.*.every=day"],
  ],
  ["booking", "bookingTimersFlow", "publish-where", ["smithable.yml.timers.*.where"]],
  ["booking", "bookingTimersFlow", "publish-run", ["smithable.yml.timers.*.run"]],
  ["crm", "crmTimersFlow", "every-monday", ["smithable.yml.timers.*.every=monday"]],
  [
    "crm",
    "crmTimersFlow",
    "follow-up-list",
    [
      "smithable.yml.outgoing.*.list",
      "smithable.yml.outgoing.*.list.model",
      "smithable.yml.outgoing.*.list.when",
    ],
  ],
  ["crm", "crmTimersFlow", "list-where", ["smithable.yml.outgoing.*.list.where"]],
  ["crm", "crmTimersFlow", "list-within", ["smithable.yml.outgoing.*.list.within"]],
  ["crm", "crmTimersFlow", "list-columns", ["smithable.yml.outgoing.*.list.columns"]],
  ["status", "statusTimersFlow", "timer-cron", ["smithable.yml.timers.*.cron"]],
  [
    "status",
    "statusTimersFlow",
    "empty-skip",
    ["smithable.yml.outgoing.*.empty", "smithable.yml.outgoing.*.empty=skip"],
  ],
  ["marketplace", "marketplaceFlow", "contact-seller", ["smithable.yml.pages.*.contact"]],
  ["api", "apiFlow", "action-intent", ["smithable.yml.actions.*.intent"]],
  [
    "status",
    "statusFlow",
    "action-set",
    ["smithable.yml.actions", "smithable.yml.actions.*.set", "smithable.yml.actions.*.on"],
  ],
  ["status", "statusFlow", "action-when", ["smithable.yml.actions.*.when"]],
  ["status", "statusFlow", "action-add", ["smithable.yml.actions.*.add"]],
  ["crm", "browserFlow", "action-merge", ["smithable.yml.actions.*.merge"]],
  ["crm", "browserFlow", "action-input", ["smithable.yml.actions.*.input"]],
  ["crm", "browserFlow", "action-output", ["smithable.yml.actions.*.output"]],
  [
    "crm",
    "browserFlow",
    "action-custom",
    ["smithable.yml.actions.*.custom", "smithable.yml.actions.*.custom=true"],
  ],
  ["invoicing", "invoiceMailFlow", "send-asks", ["smithable.yml.actions.*.confirm"]],
  ["invoicing", "invoiceMailFlow", "send-question", ["smithable.content.yml.actions.*.confirm"]],
  [
    "invoicing",
    "actionWordsFlow",
    "action-label",
    ["smithable.content.yml.actions", "smithable.content.yml.actions.*.label"],
  ],
  ["invoicing", "copyFlow", "page-actions", ["smithable.yml.pages.*.actions"]],
  ["invoicing", "copyFlow", "copy-values", ["smithable.yml.actions.*.copy"]],
  ["invoicing", "copyFlow", "copy-with", ["smithable.yml.actions.*.with"]],
  [
    "status",
    "chatCommandFlow",
    "chat-command",
    [
      "smithable.yml.incoming",
      "smithable.yml.incoming.*.create",
      "smithable.yml.incoming.*.set",
      "smithable.yml.incoming.*.body",
      "smithable.yml.incoming.*.body=form",
      "smithable.yml.incoming.*.signed",
      "smithable.yml.incoming.*.signed.prefix",
    ],
  ],
  [
    "status",
    "chatCommandFlow",
    "chat-signature",
    ["smithable.yml.incoming.*.header", "smithable.yml.incoming.*.signed.sha256"],
  ],
  ["status", "chatCommandFlow", "chat-time", ["smithable.yml.incoming.*.signed.timestamp"]],
  ["status", "chatCommandFlow", "chat-challenge", ["smithable.yml.incoming.*.challenge"]],
  ["booking", "rolePagesFlow", "team-list", ["smithable.yml.pages.*.users"]],
  ["booking", "rolePagesFlow", "team-invite", ["smithable.yml.pages.*.users=manage"]],
  ["booking", "rolePagesFlow", "data-models", ["smithable.yml.pages.*.data=all"]],
  ["booking", "rolePagesFlow", "data-records", ["smithable.yml.pages.*.data"]],
  ["booking", "rolePagesFlow", "owned-by", ["smithable.yml.models.*.ownedBy"]],
  ["marketplace", "reviewFlow", "model-review", ["smithable.yml.models.*.review"]],
  ["marketplace", "reviewFlow", "own-list", ["smithable.yml.pages.*.mine"]],
  [
    "marketplace",
    "reviewFlow",
    "review-queue",
    ["smithable.yml.pages.*.review", "smithable.yml.pages.*.review=all"],
  ],
];

function* nodes(node) {
  if (!node || typeof node !== "object") return;
  if (node.type) yield node;
  for (const child of Object.values(node)) yield* nodes(child);
}

export function evidence(source, links) {
  const program = parse(source, { sourceType: "module" }).program;
  const calls = new Set();
  for (const n of nodes(program)) {
    if (n.type !== "IfStatement" || n.test.operator !== "===" || n.test.left.name !== "example")
      continue;
    for (const step of n.consequent.type === "BlockStatement"
      ? n.consequent.body
      : [n.consequent]) {
      const call = step.expression?.argument;
      if (step.expression?.type === "AwaitExpression" && call?.type === "CallExpression")
        calls.add(`${n.test.right.value}:${call.callee.name}`);
    }
  }
  const markers = [...nodes(program)].filter(
    (n) => n.type === "CallExpression" && n.callee.name === "specFailed",
  );
  const found = new Map();
  const ids = new Set();
  for (const [app, flow, id, paths] of links) {
    const fn = program.body.find((n) => n.type === "FunctionDeclaration" && n.id.name === flow);
    const matches = [...nodes(fn)].filter(
      (n) =>
        n.type === "IfStatement" &&
        n.consequent.type === "ThrowStatement" &&
        n.test.callee?.name === "specFailed" &&
        n.test.arguments[0]?.value === id,
    );
    const [check] = matches;
    const predicate = check?.test.arguments[1];
    if (
      !calls.has(`${app}:${flow}`) ||
      matches.length !== 1 ||
      ids.has(id) ||
      !predicate ||
      predicate.type.endsWith("Literal") ||
      markers.filter((n) => n.arguments[0]?.value === id).length !== 1
    )
      throw new Error(`Missing or ambiguous running-app check: ${app} ${flow} ${id}`);
    ids.add(id);
    const assertion = source.slice(check.start, check.end).replace(/\s*\n\s*/g, " ");
    for (const path of paths) {
      if (found.has(path)) throw new Error(`Duplicate assertion for ${path}`);
      found.set(path, [app, flow, assertion]);
    }
  }
  if (markers.length !== ids.size) throw new Error("Unlinked spec check");
  return found;
}

// Follow owner-supplied names and array items separately. Read the actual project
// while the flow is running: some flows add a language or payment and undo it.
export function contains(value, path) {
  const [key, ...choice] = path.split("=");
  let values = [value];
  for (const step of key.replaceAll("[]", ".[]").split(".")) {
    values = values.flatMap((item) => {
      if (step === "[]") return Array.isArray(item) ? item : [];
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      if (step === "*") return Object.values(item);
      return Object.hasOwn(item, step) ? [item[step]] : [];
    });
  }
  return values.some(
    (v) =>
      !choice.length || (v !== null && typeof v !== "object" && String(v) === choice.join("=")),
  );
}

export function recorder(example, dir, links = checks) {
  const expected = new Map(
    links.filter(([app]) => app === example).map(([, , id, paths]) => [id, paths]),
  );
  const passed = new Set();
  const failed = new Set();
  return {
    specFailed(id, failure) {
      // Remember failures even if the flow catches the exception or retries the check.
      const prior = failed.has(id);
      failed.add(id);
      const paths = expected.get(id);
      if (!paths) throw new Error(`Unexpected spec check for ${example}: ${id}`);
      if (failure) return true;
      const files = new Map();
      for (const path of paths) {
        const [file, key] = path.split(".yml.");
        if (!files.has(file))
          files.set(file, parseYaml(readFileSync(join(dir, `${file}.yml`), "utf8")));
        if (!contains(files.get(file), key)) throw new Error(`${example} lacks ${path} at ${id}`);
      }
      if (!prior) failed.delete(id);
      passed.add(id);
      return false;
    },
    finish() {
      const missing = [...expected.keys()].filter((id) => !passed.has(id));
      if (missing.length || failed.size)
        throw new Error(
          `${example} spec checks not passed: ${[...new Set([...missing, ...failed])].join(", ")}`,
        );
      return [...passed].sort();
    },
  };
}

function examples() {
  return readdirSync(new URL("examples/", root), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

// A changed example or check requires new evidence, even when its ID stays the same.
function revision() {
  const hash = createHash("sha256");
  for (const file of [
    "scripts/test-apps.mjs",
    "scripts/spec-coverage.mjs",
    "scripts/test-apps-parallel.mjs",
    "scripts/feature-pairs.mjs",
  ])
    hash.update(read(file));
  for (const dir of ["packages/core/schema/", ...examples().map((name) => `examples/${name}/`)]) {
    for (const file of readdirSync(new URL(dir, root)).sort()) {
      if (/^(smithable.*\.yml|.*\.schema\.json)$/.test(file))
        hash.update(dir + file).update(read(dir + file));
    }
  }
  return hash.digest("hex");
}

export function recordRun(directory, run, results, commit = process.env.GITHUB_SHA ?? "local") {
  const version = revision();
  for (const [app, ids] of results)
    writeFileSync(
      join(directory, `${app}.json`),
      `${JSON.stringify({ run, commit, version, app, ids })}\n`,
    );
}

// Each parallel job owns a disjoint set of apps. A partial set or a mixture of
// workflow runs must never look like the result of a complete run.
export function verified(directory, links = checks, apps = [...examples(), ...variants]) {
  const version = revision();
  let run, commit;
  const paths = new Set();
  const results = new Map();
  for (const app of new Set([...apps, ...links.map(([app]) => app)])) {
    const result = JSON.parse(readFileSync(join(directory, `${app}.json`), "utf8"));
    run ??= result.run;
    commit ??= result.commit;
    const rows = links.filter(([name]) => name === app);
    const ids = variants.includes(app) ? expectedFeatures(app) : rows.map((row) => row[2]).sort();
    if (
      !run ||
      result.run !== run ||
      !commit ||
      result.commit !== commit ||
      result.version !== version ||
      result.app !== app ||
      !isDeepStrictEqual(result.ids, ids)
    )
      throw new Error(`Incomplete or stale spec results for ${app}`);
    if (variants.includes(app)) results.set(app, result.ids);
    for (const row of rows) for (const path of row[3]) paths.add(path);
  }
  return { paths, run, commit, ...(results.size ? witnesses(results) : {}) };
}

// A task covers exactly the suffixes written here. Never infer new gaps from a
// parent path, or a new key under an existing section could go unnoticed.
export function checkInventory(all, tested, backlog) {
  const missing = new Set(all);
  const take = (key) => {
    if (!missing.delete(key)) throw new Error(`Unknown or duplicate spec entry: ${key}`);
  };
  for (const key of tested.keys()) take(key);
  for (const line of backlog.split("\n")) {
    if (!line.trim()) continue;
    const match = /^T[1-9]\d* (\S+[.=]) (.+)$/.exec(line);
    if (!match) throw new Error(`Expected task, prefix and explicit suffixes: ${line}`);
    for (const suffix of match[2].split("|")) take(match[1] + suffix);
  }
  if (missing.size)
    throw new Error(
      `Add a running-app assertion or name a task in docs/testing/not-run.txt for:\n${[...missing].sort().join("\n")}`,
    );
}

function report(tested) {
  const rows = [...tested.keys()].sort().map((key) => [key, ...tested.get(key)].join("\t"));
  return ["Entry\tExample\tTest in scripts/test-apps.mjs\tAssertion", ...rows, ""].join("\n");
}

if (import.meta.main) {
  const all = inventory();
  const linked = evidence(read("scripts/test-apps.mjs"), checks);
  checkInventory(all, linked, read("docs/testing/not-run.txt"));
  const file = "docs/testing/spec-assertions.tsv";
  const expected = report(linked);
  if (process.argv.includes("--write")) writeFileSync(new URL(file, root), expected);
  else if (read(file) !== expected)
    throw new Error(`Stale ${file}. Run node scripts/spec-coverage.mjs --write`);
  const at = process.argv.indexOf("--results");
  if (at !== -1) {
    const { paths: passed, met, checked, run, commit } = verified(process.argv[at + 1]);
    const rows = new Map([...linked].filter(([key]) => passed.has(key)));
    process.stdout.write(report(rows));
    console.log("Feature pair\tMet in one built and opened app\tBoth behaviours passed in");
    for (const pair of pairs(features))
      console.log(`${pair}\t${met.get(pair)}\t${checked.get(pair) ?? ""}`);
    console.error(`Feature pairs met in one built and opened app: ${met.size}.`);
    console.error(`Feature pairs where both behaviours passed in one app: ${checked.size}.`);
    console.error(
      `Spec coverage: ${passed.size} of ${all.size} entries passed in run ${run} (${commit}).`,
    );
  } else {
    const planned = witnesses(variants.map((name) => [name, expectedFeatures(name)]));
    console.log(
      `Feature pairs (plan only): ${planned.met.size} pairs across ${variants.length} apps.`,
    );
    console.log(
      `Spec links (not a run): ${linked.size} of ${all.size} entries linked to running-app assertions, ${all.size - linked.size} not yet linked.`,
    );
  }
  console.log("Excluded feature key\tReason");
  for (const [key, reason] of Object.entries(excluded)) console.log(`${key}\t${reason}`);
}
