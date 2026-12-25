import type { ModelIR } from "../ir.js";
import { camel, pascal, plural } from "../naming.js";

/** Model names: PascalCase, e.g. "Customer", "InvoiceLine". */
export const MODEL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

/** Field names and choice values: camelCase, e.g. "email", "allLevels". */
export const FIELD_NAME_PATTERN = /^[a-z][A-Za-z0-9]*$/;

/** Page ids, menu names and rule ids: camelCase or kebab-case, e.g. "my-bookings". */
export const NAME_PATTERN = /^[a-z][A-Za-z0-9]*(?:-[a-z0-9]+)*$/;

/** A custom page's or section's component: a name for a file in src/custom/, e.g. Planner. */
export const COMPONENT_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

const LOWER = "must start with a lowercase letter and use only letters and digits";
const DASHED = "must start with a lowercase letter and use only letters, digits and dashes";
/** What each kind of name is called, the rule it follows in words, and an example. */
const NAMES = {
  model: [
    MODEL_NAME_PATTERN,
    "Model name",
    "must start with a capital letter and use only letters and digits",
    '"Customer"',
  ],
  field: [FIELD_NAME_PATTERN, "Field name", LOWER, '"email" or "createdBy"'],
  choice: [FIELD_NAME_PATTERN, "Choice value", LOWER, '"inProgress"'],
  action: [FIELD_NAME_PATTERN, "Action name", LOWER, '"mergeCustomers"'],
  tile: [FIELD_NAME_PATTERN, "Tile name", LOWER, '"totalFuelCost"'],
  query: [FIELD_NAME_PATTERN, "Query name", LOWER, '"churnRisk"'],
  outgoing: [FIELD_NAME_PATTERN, "Outgoing name", LOWER, '"bookingMade"'],
  incoming: [FIELD_NAME_PATTERN, "Incoming name", LOWER, '"monitorDown"'],
  timer: [FIELD_NAME_PATTERN, "Timer name", LOWER, '"remind"'],
  payment: [FIELD_NAME_PATTERN, "Payment name", LOWER, '"orderPayment"'],
  role: [FIELD_NAME_PATTERN, "Role name", LOWER, '"staff"'],
  page: [NAME_PATTERN, "Page name", DASHED, '"orders" or "my-bookings"'],
  menu: [NAME_PATTERN, "Menu name", DASHED, '"main"'],
  rule: [NAME_PATTERN, "Rule id", DASHED, '"no-double-booking"'],
} as const;
export type NameKind = keyof typeof NAMES;

/**
 * Words the code reserves (A 159): a spec name that is one cannot be what the generated app names
 * a function or a value after it, so it is refused, never renamed (the spec stays what the code
 * says). JavaScript's reserved words, strict mode's, and the globals a binding may not shadow.
 */
export const RESERVED_WORDS: ReadonlySet<string> = new Set(
  "await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield constructor prototype undefined NaN Infinity eval arguments".split(
    " ",
  ),
);

/**
 * The columns the app keeps on a record beside its fields, each with what it holds: only a model
 * whose records belong to who created them (in an app with sign-in), or one with a trash, a show
 * window or a payment to be created, has them. A field of the same name would be a second column,
 * so it is refused there, and only there: elsewhere it is a field like any other. The adapter's
 * schema writes them
 * (own-columns.test.ts there compares the two).
 */
export const OWN_COLUMNS = {
  owner: { ownerId: "who owns the record" },
  trash: {
    deletedAt: "when a record went to the trash",
    deletedBy: "who put a record in the trash",
    deletedWith: "what a record went to the trash with",
  },
  window: {
    windowFrom: "from when a record is on show",
    windowUntil: "until when a record is on show",
  },
  heldByPayment: { payHeldAt: "since when a record waits for its payment" },
} as const;

/** What every JavaScript object has already: a field's name is a key of the record's object. */
export const OBJECT_NAMES =
  "constructor hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf".split(
    " ",
  );

/** The own columns this model has, as far as its flags are read; `signIn` once the app's is known. */
function ownColumns(model: OwnColumnFlags, signIn: boolean): Record<string, string> {
  const creatorOwned = !model.ownedBy || model.ownerKind === "through";
  return {
    ...(signIn && creatorOwned ? OWN_COLUMNS.owner : {}),
    ...(model.trash ? OWN_COLUMNS.trash : {}),
    ...(model.window ? OWN_COLUMNS.window : {}),
    ...(model.heldByPayment ? OWN_COLUMNS.heldByPayment : {}),
  };
}
type OwnColumnFlags = Pick<ModelIR, "ownedBy" | "ownerKind" | "trash" | "window" | "heldByPayment">;

/** Whether the model's column of this name is the app's own, whatever field is named so. */
export const isOwnColumn = (name: string, model: OwnColumnFlags, signIn: boolean): boolean =>
  Object.hasOwn(ownColumns(model, signIn), name);

/** Why the app cannot hold a field of this name on the model, with a name to use instead. */
export function ownFieldProblem(
  name: string,
  model: OwnColumnFlags & Pick<ModelIR, "name">,
  taken: readonly string[],
  signIn = false,
): string | undefined {
  const own = ownColumns(model, signIn);
  const holds = Object.hasOwn(own, name) ? own[name] : undefined;
  if (!holds && !OBJECT_NAMES.includes(name)) return undefined;
  const why = holds ? `is the app's own, for ${holds}` : "is a word the code reserves";
  const better = `${model.name.charAt(0).toLowerCase()}${model.name.slice(1)}${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  return `Field name "${name}" ${why}: ${taken.includes(better) ? "choose another name" : `name the field "${better}"`}.`;
}

/**
 * Model names the app uses itself, each with one to use instead: its own files and its tests are
 * named so. Some are there only with sign-in, or with the assistant, and are refused only then. The
 * generator still stops at two parts writing one file, for the names only another feature takes.
 */
const OWN_MODELS = {
  every: {
    App: "Application",
    Custom: "CustomItem",
    DevDoor: "Door",
    Hooks: "Hook",
    Other: "OtherItem",
    Page: "WebPage",
    Pages: "WebPage",
    Read: "Reading",
  },
  signIn: { Activity: "ActivityEntry", MyTime: "TimeEntry", Roles: "PersonRole" },
  assistant: { Ask: "Question" },
} as const;

/** Why the app cannot have a model of this name, with a name to use instead. */
export function ownModelProblem(
  name: string,
  part: keyof typeof OWN_MODELS,
  taken: readonly string[],
): string | undefined {
  const own: Record<string, string> = OWN_MODELS[part];
  const better = Object.hasOwn(own, name) ? own[name] : undefined;
  if (!better) return undefined;
  return `Model name "${name}" is one the app uses itself: ${taken.includes(better) ? "choose another name" : `name the model "${better}"`}.`;
}

const list = (text: string): ReadonlySet<string> => new Set(text.split(" "));
/** What an action's own file uses: no action may have these names. */
const IN_ACTION_FILE = list(
  "createServerFn currentViewer getRequestHeaders page w writeAllowed writer z",
);
/** What the page that lists an action uses: refused only for an action a page lists. */
const IN_ACTION_PAGE = list(
  "allows and app at auditLog back buttonVariants canCreate canDelete canWrite chosen count createFileRoute csvName csvOf db desc download eq fetching getHistory guardPage history importButton listQuery navigate newButton notFound optional pageAccess pageHead pageUi router row rows selectable selected setSelected size total useNavigate useRouter useRouterState useState user values viewer",
);

/**
 * Whether the app uses this action's name itself: in the action's own file or the access tests
 * (`model` what it is on),
 * or, `onPage`, in a page of the model's records that lists it.
 */
export function ownActionName(
  name: string,
  model: Pick<ModelIR, "name" | "trash"> | undefined,
  onPage: boolean,
): boolean {
  if (IN_ACTION_FILE.has(name) || (onPage && IN_ACTION_PAGE.has(name))) return true;
  if (!model) return false;
  const one = camel(model.name);
  if ([`${one}Ui`, `${one}Schema`, `${one}Data`].includes(name)) return true;
  const many = pascal(plural(model.name));
  return (
    onPage &&
    [
      ...["get", "update", "delete"].map((verb) => `${verb}${model.name}`),
      ...["list", "delete", "import"].map((verb) => `${verb}${many}`),
      ...(model.trash ? [`restore${many}`] : []),
      ...["Access", "DeleteRule"].map((what) => `${one}${what}`),
    ].includes(name)
  );
}

/** The rule a name of this kind follows, as a sentence about `name`. */
export function nameRule(kind: NameKind, name: string): string {
  const [, what, rule, example] = NAMES[kind];
  return `${what} "${name}" ${rule}, like ${example}.`;
}

/**
 * Why a name does not fit its kind, or undefined when it does: the sentence an operation refuses
 * it with and a file's check reports, so a form can say the same while the name is typed.
 */
export function nameProblem(kind: NameKind, name: string): string | undefined {
  if (!NAMES[kind][0].test(name)) return nameRule(kind, name);
  // An action's name becomes code of its own (A 159); the spec's check also names one that fits.
  if (kind === "action" && RESERVED_WORDS.has(name))
    return `Action name "${name}" is a word the code reserves: choose another name.`;
  return undefined;
}
