import type { Expr } from "./formula.js";
import type { Hours } from "./hours.js";

/**
 * The Smithable IR: a normalized, technology-independent model of an application.
 * Defaults are applied and references resolved; declaration order is preserved.
 */
export interface SpecIR {
  specVersion: string;
  app: AppIR;
  models: ModelIR[];
  actions: ActionIR[];
  /** What the app does on a clock (timed-actions.md): events raised at a time, running actions. */
  timers: TimerIR[];
  /** Mails and calls the app makes when something happens to a record (integrations.md §4). */
  outgoing: OutgoingIR[];
  /** Addresses other services call, each making a record or handing the call to code (integrations.md §3). */
  incoming: IncomingIR[];
  /** What a record is paid for on a payment provider's page (docs/design/payments.md §3). */
  payments: PaymentIR[];
  /**
   * Models the app has without the spec writing them, written only by the kit: `Payment` and
   * `PaymentRefund` when there is a `payments` section (payments.md §3.3). Not in `models`, so
   * no section's check or operation takes them for the maker's own.
   */
  builtInModels?: ModelIR[];
  queries: QueryIR[];
  pages: PageIR[];
  navigation: MenuIR[];
  /** The public site's menu: its groups, and `main` for the links that stand alone; unsaid, flat. */
  siteNavigation?: MenuIR[];
  /** Where the filled button of the public site's header leads: a page, or "page.section". */
  siteButton?: string;
  /** The values of plugin sections, by key (ARCHITECTURE §5.1). */
  extensions?: Record<string, unknown>;
}

/**
 * One part of a record's name (record-names.md §1): a field of the model, or, with `through`
 * (a reference field), a field of the referenced record. A reference alone names that record by
 * its own name.
 */
export interface NamePartIR {
  field: string;
  through?: string;
}

/** Semantic free text: meaning for AI and developers, never shown to visitors. */
export interface SemanticText {
  description?: string;
  intent?: string;
  rules?: Rule[];
}

export interface Rule {
  /** Stable ID, assigned once something implements the rule. */
  id?: string;
  text: string;
}

export interface AppIR extends SemanticText {
  name: string;
  /** ISO 4217 code, e.g. "EUR". */
  currency?: string;
  /** IANA time zone, e.g. "Europe/Mariehamn". */
  timezone?: string;
  /** How times are written; unsaid, 24-hour. */
  clock?: "12h" | "24h";
  /** The order of a date's day and month (formats.md §2); unsaid, day first. */
  date?: "day-month" | "month-day";
  /** The first day of a calendar's week; unsaid, Monday. */
  week?: "monday" | "sunday";
  /** How numbers are written; unsaid, the language's convention (`numbersOf`). */
  numbers?: "point" | "comma";
}

/** Where a unique value is unique: among one owner's records, or in the whole app. */
export type UniqueScope = "owner" | "app";

/** Fields unique together (`unique: [[customer, number]]`, docs/design/uniqueness.md). */
export interface UniqueIR {
  fields: string[];
  /** `true` as a field's `unique: true`: per owner or app-wide as the access says. */
  scope: true | UniqueScope;
}

/**
 * What a model's records are when shown as a conversation (docs/design/conversation.md §2):
 * which field is the message's body, who wrote it, and which side is ours. Each part optional;
 * what is left out is read from the fields' types and order (core's threadBindings).
 */
export interface ThreadIR {
  body?: string;
  author?: string;
  side?: { field: string; ours: string };
}

/** Whose a record is, by the shape of its `ownedBy` field. */
export type OwnerKind = "user" | "address" | "through";

export interface ModelIR extends SemanticText {
  name: string;
  fields: FieldIR[];
  /** Fields that are unique together, each list two or more of them. */
  unique?: UniqueIR[];
  /** The model's records as messages of a conversation, where the inference should not guess. */
  thread?: ThreadIR;
  /**
   * The field that owns the record instead of the automatic owner (docs/design/support-portal-path.md
   * §2): a `User` field, an `email` field (whoever signed in with that address, proven), or a
   * reference to a model with an owner of either kind (the record belongs to that record's owner).
   */
  ownedBy?: string;
  /** What `ownedBy` names, once checked: a user, an address, or a reference one step away. */
  ownerKind?: OwnerKind;
  /**
   * The one stored text field that names a record (`namedBy: company`): its title wherever one
   * record is shown or referred to (core's titleField). Set only when the name is that one field;
   * left out, the rule picks it from the fields' types and order.
   */
  namedBy?: string;
  /**
   * A record's name as written (docs/design/record-names.md §1): parts joined with " · ", each a
   * field of the model, a reference (that record's own name) or a field one reference away. Set
   * whenever the spec writes `namedBy`; the generated app's formatter composes the name from it.
   */
  nameParts?: NamePartIR[];
  /** At most `max` records per record `per` refers to (a booking's places in a session). */
  capacity?: CapacityIR;
  /** Its records are people (or rooms, chairs) whose time is booked (docs/design/appointments.md). */
  schedule?: ScheduleIR;
  /** Each record takes a scheduled record's time (an appointment its barber's). */
  occupies?: OccupiesIR;
  /**
   * Deleted records go to a trash for thirty days, where whoever may delete them can restore
   * them; the app's readers skip them (docs/design/trash.md).
   */
  trash?: boolean;
  /**
   * Each record may have a time to appear and a time to go; outside them only those who may change
   * it see it (docs/design/show-window.md).
   */
  window?: boolean;
  /**
   * The picture and file fields whose uploads wait for a reviewer before others see them
   * (docs/design/file-review.md), `all` already read as every such field. A required one holds
   * the record; an optional one only the file.
   */
  review?: string[];
  /**
   * Its records are paid to be created (a payments entry with `when: created`, payments.md
   * §3.2): written held until the provider's word comes. The adapter adds the held column and
   * refuses a visitor's API create (§4.7).
   */
  heldByPayment?: true;
}

export interface CapacityIR {
  /** A required reference of the model. */
  per: string;
  /** A whole number, or a whole-number field of the referenced record ("session.capacity"). */
  max: number | string;
  /** Only records with these choice or yes/no values count. */
  where?: Condition;
  /** Until when a record may be added (docs/design/booking.md §6): a date-time of the referenced record, with a notice period before it. */
  closes?: DeadlineIR;
  /** Until when a record's owner may delete it; roles that delete everyone's pass. */
  cancelUntil?: DeadlineIR;
  /** From `cancelUntil` on, the owner's own changes that give up the counted place are closed too. */
  closesChanges?: true;
}

/** A deadline: a date-time field of the referenced record ("session.startsAt"), as it is or a period before it. */
export interface DeadlineIR {
  field: string;
  before?: { amount: number; unit: "minutes" | "hours" | "days" };
}

export interface ScheduleIR {
  /** The weekly hours, in the app's time zone; a day not named is closed. */
  hours: Hours;
  /** Spans kept free every open day. */
  breaks: [number, number][];
  /** Minutes kept free after each booking. */
  gap: number;
  /** A model whose records block time: a reference to this model and a start and an end. */
  away?: { model: string; resource: string; from: string; until: string };
}

export interface OccupiesIR {
  /** A required reference to a model with a schedule. */
  resource: string;
  /** A date-and-time field. */
  starts: string;
  /** Minutes: a whole-number field, or one of a referenced record ("service.minutes"). */
  duration: string;
  /** Only records with these choice or yes/no values take the time. */
  while?: Condition;
  /** How long before the start the record's owner may cancel it, written "12h" (30m, 2d). */
  cancelUntil?: string;
  /** From `cancelUntil` on, the owner's own changes that move or release the time are closed too. */
  closesChanges?: true;
  /** The owner's Cancel: the choice field it sets and the value, outside `while`. */
  cancel?: { field: string; to: string };
}

export const ACCESS_OPERATIONS = ["read", "create", "write", "delete"] as const;
export type AccessOperation = (typeof ACCESS_OPERATIONS)[number];

/** The users who sign in; a field of this type refers to one of them. */
export const USER_MODEL = "User";

export const SCALAR_TYPES = [
  "string",
  "text",
  "markdown",
  "int",
  "decimal",
  "money",
  "bool",
  "date",
  "datetime",
  "email",
  "phone",
  "url",
  "picture",
  "pictures",
  "file",
  "files",
  "sound",
] as const;

export type ScalarType = (typeof SCALAR_TYPES)[number];

export type FieldType =
  | { kind: "scalar"; name: ScalarType }
  | { kind: "choice"; values: string[] }
  /**
   * A relation to another model. `many: false` stores a reference (a foreign key column);
   * `many: true` lists the records of `model` that refer back to this one, and stores nothing.
   */
  | { kind: "relation"; model: string; many: boolean };

export type FieldValue = string | number | boolean;

/** An example of a computed field: stored-field values in, the expected value out. */
export interface FieldExample {
  input: Record<string, FieldValue | null>;
  expected: FieldValue | null;
}

/**
 * How a field is stored: a plain column, a reference column (`customer` → `customerId`),
 * or not at all (a list of records that refer back).
 */
export type Storage = "value" | "reference" | "none";

export function storageOf(field: Pick<FieldIR, "type" | "formula">): Storage {
  if (field.formula) return "none";
  if (field.type.kind !== "relation") return "value";
  return field.type.many ? "none" : "reference";
}

/**
 * What a field can own records as (docs/design/support-portal-path.md §2): `user` for a `User`
 * field, `address` for an `email` field (whoever signed in with that address, proven),
 * `through` for a reference to a model whose own owner is a user or an address. Otherwise `why`
 * says in plain words why not, for the diagnostic and the operation's refusal.
 */
export function ownerShape(
  field: FieldIR,
  models: ModelIR[],
  /** Looking at the owner of the record one step away: a reference there is a chain, not followed. */
  nested = false,
): { kind: OwnerKind } | { why: string } {
  const { type } = field;
  if (type.kind === "scalar" && type.name === "email") return { kind: "address" };
  if (type.kind !== "relation" || type.many)
    return {
      why: `${field.name} is ${type.kind === "relation" ? "a list" : type.kind === "scalar" ? `a ${type.name}` : "a choice"}: an owner is a User field, an email field, or a reference to a record with an owner.`,
    };
  if (type.model === USER_MODEL) return { kind: "user" };
  if (nested) return { kind: "through" };
  const target = models.find((m) => m.name === type.model);
  const owner = target?.fields.find((f) => f.name === target.ownedBy);
  if (!target || !owner)
    return {
      why: `${field.name} refers to ${type.model}, which has no "ownedBy": a record one step away owns it only when that record has an owner of its own.`,
    };
  const shape = ownerShape(owner, models, true);
  if ("why" in shape)
    return {
      why: `${field.name} refers to ${type.model}, whose "ownedBy" (${owner.name}) is not in order: a record one step away owns it only when that record has an owner of its own.`,
    };
  if (shape.kind !== "through") return { kind: "through" };
  return {
    why: `${field.name} refers to ${type.model}, whose owner is ${owner.name}, itself a reference: an owner is one step away, never two.`,
  };
}

/**
 * The fields a merge decides between the records (docs/design/intents.md §3): the stored values a
 * person gives. Computed fields are worked out, lists move, sequences, the app's fields and the
 * owner stay the kept record's, and a reference to the model itself moves like the records that
 * point at it.
 */
export function mergedFields(model: ModelIR): FieldIR[] {
  return model.fields.filter(
    (f) =>
      storageOf(f) !== "none" &&
      !f.sequence &&
      !f.byApp &&
      f.name !== model.ownedBy &&
      !(f.type.kind === "relation" && f.type.model === model.name),
  );
}

/** Of those, the fields the person decides when the records differ: with no rule, or `ask`. */
export function mergeAsked(action: StandardActionIR, model: ModelIR): string[] {
  if (!action.merge) return [];
  const { fields } = action.merge;
  return mergedFields(model)
    .filter((f) => (fields[f.name] ?? "ask") === "ask")
    .map((f) => f.name);
}

/** A comparable name for a field's type, ignoring "!", "unique" and defaults. */
export function typeKey(type: FieldType): string {
  if (type.kind === "scalar") return type.name;
  if (type.kind === "choice") return "choice";
  return `${type.model}${type.many ? "[]" : ""}`;
}

/** How a number is displayed: without grouping, as percent, or with this many decimal places. */
export type NumberFormat = "plain" | "percent" | number;

export interface FieldIR extends SemanticText {
  name: string;
  type: FieldType;
  /** A choice field with a default is always required: it can never be empty. */
  required: boolean;
  /**
   * No two records hold the same value: `true` among an owner's records when the model's records
   * are read by their owners only, else in the whole app (access.ts uniquePerOwner); `owner` or
   * `app` says which outright, so a change of roles never moves the index (docs/design/uniqueness.md).
   */
  unique: boolean | UniqueScope;
  default?: FieldValue;
  min?: number;
  max?: number;
  numberFormat?: NumberFormat;
  /** A computed field: its value comes from this formula and is not stored. */
  formula?: Expr;
  /** A default computed when a record is created, e.g. TODAY(). */
  defaultFormula?: Expr;
  /** A reference to User whose default is who makes the record (`default: ME()`). */
  defaultMe?: true;
  examples?: FieldExample[];
  /**
   * `by: app`: the form never shows it; its value comes from its default, an action, an
   * incoming entry, an import or custom code (record-rules.md §1).
   */
  byApp?: true;
  /**
   * `by: person`: the person who adds the record picks it, said outright, so a choice others
   * read is not handed to the app on a model visitors may create (T2459).
   */
  byPerson?: true;
  /**
   * `sequence: true` on an `int!`: the app gives each new record the next number from the
   * field's counter, never one given before (an order's, an invoice's); never entered, so it is
   * also `byApp`, and unique (orders.md §4).
   */
  sequence?: true;
  /**
   * `locked`: read-only while the record fits the condition (as it is before the change), and
   * after it is made for `true`; an action's `set` may still change it (record-rules.md §2).
   * On a list, always a condition: while the record fits it, no record is added to the list,
   * changed, moved or deleted (closed-lines.md; `closedLists`).
   */
  locked?: true | Condition;
  /** `required: <condition>`: must have a value while the record fits it (record-rules.md §3). */
  requiredWhen?: Condition;
}

/** One thing a page or a section of your own can be asked. */
export interface AskedIR extends FieldIR {
  /** Never read from the page's address: only its own component gives it, when it reads again. */
  address?: false;
}

export interface PageIR extends SemanticText {
  id: string;
  route: string;
  /** What a page of your own can be asked, in its address (`?day=2026-05-01`); each is optional. */
  input?: AskedIR[];
  pattern:
    | { kind: "crud"; model: string }
    | { kind: "landing"; sections: LandingSection[] }
    /** A page of parts and no kind: its `sections` alone (docs/design/page-sections.md §2). */
    | { kind: "sections" }
    | { kind: "dashboard"; items: DashboardItem[] }
    | { kind: "settings"; model: string }
    | { kind: "onboarding"; model: string; steps: OnboardingStep[] }
    | { kind: "users"; mode: "manage" }
    /**
     * A model's records by date: `starts` places them; `ends` (a field) or `duration` (minutes, a
     * field or "reference.field") sizes them; `title` (a field or a reference) names the blocks.
     */
    | {
        kind: "calendar";
        model: string;
        starts: string;
        ends?: string;
        duration?: string;
        title?: string;
      }
    /** An admin view of models: `data: all` (every model, in spec order) or a list of them. */
    | { kind: "data"; models: string[]; all: boolean }
    /**
     * What waits for review, to approve or reject (docs/design/file-review.md): `review: all`
     * (every model with `review`) or a list of them. For admins and the roles granted review.
     */
    | { kind: "review"; models: string[]; all: boolean }
    /** Inputs and results computed as you type, stored nowhere (docs/design/calculator.md). */
    | { kind: "calculator"; calculator: CalculatorIR }
    /** A page of your own: the component in src/custom/pages/, in a route Smithable owns. */
    | { kind: "custom"; component: string }
    /**
     * A privacy page written from the app itself (docs/design/legal-page.md): who runs it, what it
     * stores and why, cookies, mail, logs, rights; the operator's details are texts.
     */
    | { kind: "legal"; legal: "privacy" }
    /**
     * Visitors compose an order (docs/design/orders.md §3): records of `from` chosen with
     * quantities make one `into` record and its lines in one write, the prices read on the
     * server. The keys after `lead` are what validation found in the models, for the generator.
     */
    | {
        kind: "order";
        from: string;
        into: string;
        /** into's fields the customer fills, in this order. */
        ask: string[];
        /** Staff decisions and public messages, resolved by field shape. */
        opening?: { model: string; state: string; from: string; until: string; note: string };
        /** When orders are taken in the absence of a decision; without hours, always. */
        hours?: Hours;
        /** Minutes from now to the earliest time a customer may want the order. */
        lead?: number;
        /** The date-and-time field of `ask` that is when the order is wanted: held to `lead` and `hours`. */
        wanted?: string;
        /** from's choice field the page shows its records under, if it has one. */
        group?: string;
        /** from's price (its one money field) and, if it has one, its yes/no field `available`. */
        price: string;
        available?: string;
        /** into's list of lines, the lines' model, its reference to from and its unit price. */
        lines: string;
        line: string;
        item: string;
        unitPrice: string;
        /** The line's whole-number field for how many, if it has one. */
        quantity?: string;
        /** into's `sequence: true` field: the order's number. */
        number: string;
      }
    /**
     * A model's records as articles (a blog, news): `title` and `body` (a markdown field) always;
     * a `picture`, a `date`, an `address` (a unique string for the article's address) and a
     * `summary` when the model has them.
     */
    | {
        kind: "articles";
        model: string;
        title: string;
        body: string;
        picture?: string;
        date?: string;
        address?: string;
        summary?: string;
        /** The field that refers to the user who wrote it, shown with the article. */
        author?: string;
      };
  /**
   * The page's parts in order (docs/design/page-sections.md): its kind's own section (a landing
   * page's are its `landing` map, a dashboard's one `tiles`) and the `sections` written beside it.
   */
  sections: PageSection[];
  /** Actions offered on the page, e.g. a "Merge customers" button. */
  actions?: string[];
  /** Fields of the model a list can be searched by. */
  search?: string[];
  /** Fields of the model the list can be filtered by: choices and references as chips, numbers and dates as a range, yes/no as a toggle. */
  filters?: string[];
  /**
   * Filter values applied when the address says nothing, by filter, as the address writes them
   * (`{ startsAt: "upcoming", status: "open,pending" }`); "all" in the address clears one.
   */
  defaultFilter?: Record<string, string>;
  /** Fields of the model the list can be sorted by, either way, from a "Sort by" control. */
  sortable?: string[];
  /** A heart on each record and a "Saved" view of the list ("all"), or a list of only the viewer's saved records ("only"). */
  favorites?: "all" | "only";
  /** A dashboard's clock (reports.md §2.4): the date field of each model its tiles count. */
  period?: Record<string, string>;
  /** false: the list offers no Export CSV (the API's CSV, for a key, stays); one shown as cards never does. */
  export?: false;
  /**
   * Who the list offers Import to (access.ts importOffer): true everyone who may create one, false
   * nobody; unsaid, the roles that may create one and read everyone's records in the list.
   */
  import?: boolean;
  /** The page lists only the viewer's own records (my items, my orders); it needs sign-in. */
  mine?: true;
  /** A "contact" block on the record page that mails the record's owner, or the user a field of the model names; `keep` names a model a copy of each message is stored in (alone, without `to`, nobody is mailed here: the app's own `outgoing` entry tells whom it says), and `link` its reference to this page's model, which the server fills from the record. */
  contact?: { to?: string; keep?: string; link?: string };
  /** A crud page's record as a document (record-documents.md §4): each block names its fields. */
  document?: DocumentIR;
}

/**
 * A record as a document, printed from /<page>/<id>/document: who it is from (fields of the
 * settings model), who it is for (a reference and fields of its model), the record's fields, its
 * lines (a list field and the listed model's fields), totals and a note. Exactly these fields.
 */
export interface DocumentIR {
  from?: string[];
  to?: { ref: string; show: string[] };
  show: string[];
  lines?: { list: string; show: string[] };
  totals?: string[];
  note?: string;
}

/**
 * A calculator: fields written as a model's, the entered ones its inputs and the formula
 * fields its results; examples check several results at once.
 */
export interface CalculatorIR {
  fields: FieldIR[];
  examples: CalculatorExample[];
}

export interface CalculatorExample {
  input: Record<string, FieldValue>;
  expected: Record<string, FieldValue>;
}

/** One step of an onboarding: some fields of the record it fills in. */
export interface OnboardingStep {
  name: string;
  fields: string[];
}

export const SECTION_KINDS = [
  "hero",
  "features",
  "records",
  "pricing",
  "testimonials",
  "faq",
  "callToAction",
  "contact",
  "gallery",
  "footer",
  "calculator",
  "custom",
  "text",
  "mediaText",
  "chart",
] as const;
/** A part of a page: the landing page's kinds, a text (heading and paragraphs) and a custom one. */
export type SectionKind = (typeof SECTION_KINDS)[number];
/**
 * The section a page's own kind makes (docs/design/page-sections.md §2): a crud page's list, a
 * dashboard's tiles, a calendar, and so on; every page has it first unless `sections` places it.
 */
export type OwnSectionKind = "tiles" | Exclude<PatternKind, "landing" | "dashboard" | "sections">;

/**
 * A section of a page; its texts are in smithable.content.yml under the page and its name. A
 * landing page's `landing` map is its sections; any page may add more under `sections`.
 */
export interface PageSection {
  name: string;
  kind: SectionKind | OwnSectionKind;
  /** The page kind's own section (a crud page's list, a dashboard's tiles), not a part added to it. */
  own?: true;
  /** A records section's view: cards (the default), a table, or a calendar of its dates. */
  view?: "cards" | "table" | "calendar";
  /** The date field a calendar view places the records by. */
  starts?: string;
  /** A gallery's or media-and-text section's pictures present the owner's own work. */
  pictures?: "work";
  /** The page a hero's or call to action's button opens. */
  button?: string;
  /** The section of that page the button leads to (`button: { section: contact }`); its top when not said. */
  buttonSection?: string;
  /** A hero explicitly set to have no first button. */
  hideButton?: true;
  /** The page a hero's second button (an outline one beside the first) opens; none when not given. */
  secondButton?: string;
  /** The section of that page the second button leads to. */
  secondButtonSection?: string;
  /** A hero's shortcuts: up to four pages, shown as round icons over its lower edge. */
  shortcuts?: string[];
  /** A records section shows this model's records as cards. */
  model?: string;
  /** A records section with a search box, leading to the model's list page with the text. */
  search?: boolean;
  /** A records section's filters, leading to the model's list page with them set. */
  filters?: string[];
  /** A records section shows only the records these values fit (e.g. open incidents). */
  where?: Condition;
  /** A contact section's form: visitors add a record of this model (e.g. Message). */
  form?: string;
  limit?: number;
  /** A calculator section's inputs and results. */
  calculator?: CalculatorIR;
  /** A section of your own: the component in src/custom/sections/ (calculator.md §4). */
  component?: string;
  /** What a section of your own can be asked, in the page's address; each is optional. */
  input?: AskedIR[];
  /** A chart section's chart: a dashboard chart's measure, "by" and view, over readable rows. */
  chart?: DashboardItem;
}
/** The sections of a landing page: the same as any page's. */
export type LandingSection = PageSection;

/**
 * One tile of a dashboard, over the records the viewer may read: a number (count, sum or
 * average), the same by month when `by` names a date field, or the latest records.
 */
export interface DashboardItem {
  name: string;
  /** activity: the app's latest changes, for those who may open Activity (look-gap §4). */
  kind: "stat" | "chart" | "list" | "activity";
  model: string;
  measure?: "count" | "sum" | "average";
  /** The number field summed or averaged. */
  field?: string;
  /** A custom query whose records a list shows, instead of the latest ones. */
  query?: string;
  /** Only records whose fields have these values (choice values or yes/no). */
  where?: Condition;
  /**
   * A date field: the chart has one bar per period; a choice field, or a reference's choice field
   * one hop away ("customer.segment"): one bar per value (docs/design/intents.md §5).
   */
  by?: string;
  /** For a date `by`: the span of each bar; month unless said. */
  period?: ChartPeriod;
  /**
   * How a chart is drawn: bars unless said, a line over dates, a pie or donut over a choice, or
   * bars split by `series`, side by side or stacked.
   */
  view?: Exclude<ChartView, "bar">;
  /**
   * groupedBar and stackedBar: a second choice field of the model itself, stored, of five values
   * at most, that splits each bar (docs/design/dashboard-and-section-charts.md).
   */
  series?: string;
  /** For a choice `by`: the choice field, on this model or on the model `reference` points to. */
  choice?: { model: string; field: string; reference?: string };
  limit?: number;
  /**
   * A list of what is due: the records whose date field falls before the end of `within` from
   * today (in the app's time zone), the overdue among them marked, earliest first.
   */
  when?: string;
  /** How far ahead a due list reaches, as written; unsaid, 7 days (DUE_WITHIN). */
  within?: { amount: number; unit: "day" | "week" };
}

/** How far ahead a list of what is due reaches when its tile does not say. */
export const DUE_WITHIN = { amount: 7, unit: "day" } as const;

/** The span of a chart's bars: eight weeks (from Monday), six months, four quarters or three years. */
export type ChartPeriod = "week" | "month" | "quarter" | "year";

/** How a chart draws its numbers (docs/design/dashboard-and-section-charts.md). */
export type ChartView = "bar" | "line" | "pie" | "donut" | "groupedBar" | "stackedBar";

/**
 * A custom query: records of a model chosen or ordered by code in src/custom/queries/, e.g.
 * the customers most likely to churn. The code starts from the records the viewer may read.
 */
export interface QueryIR extends SemanticText {
  name: string;
  custom: true;
  /** The model whose records the query returns. */
  returns: string;
}

/**
 * An action beyond create, edit and delete: custom code with its input and output, or a
 * standard action that sets fields of one record (docs/design/actions.md).
 */
export type ActionIR = CustomActionIR | StandardActionIR;

interface ActionBase extends SemanticText {
  name: string;
}

export interface CustomActionIR extends ActionBase {
  custom: true;
  input: FieldIR[];
  output?: FieldIR[];
  /** The one list of records among the inputs, when there is one: the action runs on the rows picked. */
  rows?: { field: string; model: string };
  /**
   * The code's contract (docs/design/intents.md §6): the models it reads, and the models, or
   * fields of them, it writes. The generated server function hands the code data functions for
   * those alone, and what it writes is held when it runs too; Studio says it in words.
   */
  touches?: { reads: string[]; writes: { model: string; fields?: string[] }[] };
  /** The outgoing entries the code may fire. */
  triggers?: string[];
  /** The examples the generated app tests the code by. */
  examples?: ActionExampleIR[];
}

/**
 * An example of a custom action (docs/design/intents.md §6): a test the generated app runs. The
 * given records are seeded with the example's own ids (a field left out takes the sample data's
 * value for its kind), the action runs as a person of the role `as` (the first admin when left
 * out) at the clock `now` (today when left out), and the records and the output must match `after`
 * and `output`: fields not named are not checked, records not named are not checked unless
 * `nothingElse`, which fails on any other record created, changed or deleted.
 */
export interface ActionExampleIR {
  as?: string;
  now?: string;
  given: Record<string, Record<string, FieldValue | null>[]>;
  /** The input values; a file input names a file under samples/, the list input of an action on rows the ids picked. */
  input?: Record<string, FieldValue | null | FieldValue[]>;
  after?: Record<string, Record<string, FieldValue | null>[]>;
  nothingElse?: boolean;
  /** The values returned, or "refused" when the action must refuse. */
  output?: Record<string, FieldValue | null> | "refused";
}

/** Changes one record of `on`, offered and allowed only when `when` fits it. */
export interface StandardActionIR extends ActionBase {
  custom: false;
  /** Standard actions ask for nothing (yet): no input, no output. */
  input: [];
  output?: undefined;
  on: string;
  when?: Condition;
  /** The new values, in the order written: a literal, a formula on the record as it was, or asked for. */
  set: ActionValueIR[];
  /**
   * Fields the change makes required (record-rules.md §3), asked in its dialog with the record's
   * value filled in.
   */
  asksRequired?: string[];
  /** Related records created with the change, one per model (docs/design/actions.md §7). */
  add?: ActionAddIR[];
  /**
   * A copy instead of a change (§8): a new record of `on` from this one, with these values
   * different; `set` and `add` are then empty.
   */
  copy?: ActionValueIR[];
  /** Lists of the model whose records the copy takes along (§8). */
  with?: string[];
  /**
   * A merge (docs/design/intents.md §3): two or more records of `on` become one; `set` is then
   * empty. `into` says which: `chosen`, the one the person picks, which stays and takes the
   * others' references while they go to the trash; or `new`, a new record made from the picked
   * ones, which stay as they are. `fields` says what each field does; a field not named is asked
   * when the records differ.
   */
  merge?: { into: MergeInto; fields: Record<string, MergeRule> };
  /**
   * A split (docs/design/intents.md §4): one record of `on` becomes two; `set` is then empty.
   * `move` is the list whose picked records go to the new record, `copy` the stored fields the new
   * record takes from the old: as written, or every stored field but the unique, the sequences, the
   * app's, the pictures, the documents and the lists.
   */
  split?: { move: string; copy: string[] };
  /**
   * Its button asks before it runs (docs/design/record-documents.md §6): the content file's
   * `confirm` text, filled from the record as it is, else the action's label and the record's title.
   */
  confirm?: true;
}

export type MergeInto = "chosen" | "new";
/**
 * What a field does in a merge: the kept record's value (the first other's that is not empty when
 * the kept is), the first other's that is not empty, the person's pick when the records differ (the
 * default), the sum (numbers and amounts), or the texts joined. References between models are not
 * fields here: they move. With `into: new` the first picked record stands where the kept one does.
 */
export type MergeRule = "keep" | "other" | "ask" | "add" | "append";

export type ActionValueIR =
  | { field: string; value: FieldValue }
  | { field: string; formula: Expr; text: string }
  /** The person is asked for it when they press the button (§6). */
  | { field: string; asked: true }
  /** The person who pressed the button, for a field that refers to User (§10). */
  | { field: string; me: true };

/** A record of `model` created by a standard action, its `reference` filled with the action's record. */
export interface ActionAddIR {
  model: string;
  reference: string;
  values: ActionValueIR[];
}

/**
 * Something happens to a record and the app tells someone: a mail, or (later) a signed call to a
 * named target whose address is a setting. docs/design/integrations.md §4.
 */
export interface IncomingIR {
  name: string;
  /** One record of this model per call, with `set`'s values; absent when `custom`. */
  create?: string;
  set: IncomingValueIR[];
  /** The call is handed to src/custom/incoming/<name>.ts after it is verified. */
  custom: boolean;
  /**
   * A signature instead of the secret itself: an HMAC-SHA256 made with the secret of `text`
   * ("{body}" as a rule; "v0:{timestamp}:{body}" when the service signs the call's time too),
   * sent as `prefix` and the hex ("sha256=" unless said). `timestamp` names the header the
   * time comes in; a call more than five minutes off is refused (backlog Fable 77).
   */
  signed?: { text: string; prefix: string; timestamp?: string };
  /** The header the secret or the signature comes in. */
  header?: string;
  /** The call's body is form-encoded (key=value&…), not JSON; a value that is JSON is read as JSON. */
  body?: "form";
  /** A path in the call's body ("challenge"): a call that has it is a setup check, answered with the value and nothing else. */
  challenge?: string;
  /** A template of the call's own id ("{event.id}"): a call seen in the last day is not acted on again. */
  id?: string;
  /** The role the call acts as (its record goes through that role's create rule). */
  as: string;
  /**
   * A mail that becomes a record (backlog Fable 29): the call's body is the fixed mail payload,
   * and these name the fields its sender, subject, text and attachments go to.
   */
  mail?: IncomingMailIR;
  /**
   * A mail of the thread of a record this entry made (docs/design/mail-threads.md §2): one
   * record of `create`, referring to that record by `ref`, instead of a new one. `then` sets
   * fields of the record it joins (the spec's `then`: a reply reopens a closed request).
   */
  reply?: {
    create: string;
    ref: string;
    mail: IncomingMailIR;
    set: IncomingValueIR[];
    update: IncomingValueIR[];
  };
}

/** Which field each part of a mail goes to. */
export type IncomingMailIR = {
  from?: string;
  subject?: string;
  body?: string;
  attachments?: string;
};

/** A value an incoming call sets: a literal, a formula, or a text with {path} placeholders from its JSON. */
export type IncomingValueIR =
  | { field: string; value: FieldValue }
  | { field: string; formula: Expr; text: string }
  | { field: string; template: string };

/** When a clock timer runs: a day, the weekdays, a week or a month (their first day), or one weekday. */
export const TIMER_EVERY = [
  "day",
  "weekday",
  "week",
  "month",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type TimerEvery = (typeof TIMER_EVERY)[number];

export type TimerScheduleIR =
  /** At a date-time of the record: `path` is a field of `on`, or a reference then its field; with an offset. */
  | {
      kind: "record";
      path: string[];
      offset?: { amount: number; unit: "minute" | "hour" | "day"; direction: "before" | "after" };
    }
  /** On a clock: `every` and a time "HH:MM", in the app's time zone. */
  | { kind: "every"; every: TimerEvery; at: string }
  /** A five-field cron expression, in the app's time zone. */
  | { kind: "cron"; cron: string };

/**
 * A timer (docs/design/timed-actions.md): an event the app raises itself at a time, running an
 * action over the records the time has come for; `outgoing` listens to it by name. Delivery is
 * never the timer's.
 */
export interface TimerIR {
  name: string;
  /** The records it runs for; a clock timer running a custom action, or feeding a list mail, has none. */
  on?: string;
  /** Only the records that fit. */
  where?: Condition;
  /** A standard action of `on` (run for each record), or a custom action (run once). Without it the timer only raises its event. */
  run?: string;
  schedule: TimerScheduleIR;
}

/** A built-in channel of an outgoing entry: a mail, a browser push, a text message. */
export type Channel = "mail" | "push" | "sms";

/** An entry's built-in channels; an IR made without them reads `to: "mail"` as mail. */
export const channelsOf = (o: Pick<OutgoingIR, "to" | "channels">): Channel[] | undefined =>
  o.channels ?? (o.to === "mail" ? ["mail"] : undefined);

export interface OutgoingIR {
  name: string;
  /**
   * A record of `model` created, changed or deleted; the standard action `action` (on `model`) ran;
   * the timer `timer` (whose records are `model`'s) came for a record; or the custom action
   * `custom` returned without an error (no record: the call carries its input and output).
   * With `clock`, the timer is on a clock with no records (`every` or `cron`, no `on`) and the
   * entry is a list mail: `model` is the model of its `list` (docs/design/reports.md §2.2).
   */
  when:
    | { model: string; event: "created" | "changed" | "deleted" }
    | { model: string; action: string }
    | { model: string; timer: string; clock?: true }
    /** A payment of the payments entry `payment` succeeded, on the paid record (payments.md §4.3). */
    | { model: string; payment: string }
    | { custom: string };
  /**
   * Only for records that fit: a creation or deletion when the record fits, a change when the
   * record fits after it and did not before.
   */
  where?: Condition;
  /** For `<Model> changed`: only a change of one of these stored fields counts. */
  fields?: string[];
  /**
   * The name of a target (camelCase) whose address and secret are settings; or, when the entry
   * goes by built-in channels, the first of `channels` ("mail" whenever mail is one of them, so
   * `to === "mail"` still finds every entry that mails).
   */
  to: string;
  /**
   * The built-in channels the entry goes by, in the order mail, push, sms
   * (docs/design/notifications.md §4): present for every entry whose `to` is a channel or a
   * list of them (`to: mail` gives ["mail"]), absent for a target.
   */
  channels?: Channel[];
  /** For the built-in channels: who gets it, reached by every one of them. */
  recipient?: RecipientIR;
  /**
   * The fields the mail lists under its text and a call's record carries, in this order; "none"
   * for the text alone (a call's record with its id only). Without it, the fields as the record
   * page shows them (docs/design/outgoing-templates.md §2).
   */
  show?: string[] | "none";
  /** For `<Model> changed`: what the changed fields among the sent ones were, before the change. */
  previous?: boolean;
  /**
   * A list mail (docs/design/reports.md §2.2): on a clock timer, the mail shows a table of records
   * instead of telling about one. Its recipient is a role that reads every record of the model.
   */
  list?: OutgoingListIR;
  /** A list mail with nothing to show: no mail (skip, unsaid) or a mail that says so (send). */
  empty?: "skip" | "send";
  /** How many days a `{view}` link opens, from the send (record-documents.md §5); 60 unsaid. */
  viewDays?: number;
  /** The record's email field a reply to the mail goes to; unsaid, the app's own address. */
  replyTo?: string;
}

/**
 * The records a list mail shows: a dashboard list tile's keys (`model` or `query`, `where`,
 * `when` with `within`, `limit`) and the columns of its table.
 */
export interface OutgoingListIR {
  /** The model of the records; a query's `returns` when `query` is given. */
  model: string;
  /** A custom query whose records the mail shows, instead of the model's. */
  query?: string;
  where?: Condition;
  /**
   * A stored date or date-time field of the model, or a reference then its field
   * (`session.startsAt`): the list is the records whose date falls in `within`.
   */
  when?: { path: string[] };
  /**
   * How far the list reaches from the moment the timer fires, in the app's time zone: that day
   * (`today`), the next (`tomorrow`), or up to the end of `<n> days` or `<n> weeks` as a
   * dashboard's due list has it; unsaid with `when`, DUE_WITHIN (7 days).
   */
  within?: { amount: number; unit: "day" | "week" } | "today" | "tomorrow";
  limit?: number;
  /** The fields the mail's table shows, in this order, each one the record page could show. */
  columns: string[];
}

export type RecipientIR =
  /** The record's owner. */
  | { kind: "owner" }
  /** Every user with the role. */
  | { kind: "role"; role: string }
  /**
   * An address on the record: an `email` field, a `phone` field (for sms) or a field that
   * refers to User, on the record itself (one name) or one reference away (two:
   * `customer.email`).
   */
  | { kind: "field"; path: string[]; via: "email" | "phone" | "user" }
  /**
   * Each record of a list field of the record (`bookings.owner`, `bookings.contact`): its
   * owner, or an address on it. `model` is the list's model.
   */
  | {
      kind: "list";
      list: string;
      model: string;
      each: { kind: "owner" } | { kind: "field"; field: string; via: "email" | "phone" | "user" };
    };

export interface MenuIR {
  name: string;
  /** Page ids; in the public site's menu also a section of a page, "page.section". */
  pages: string[];
}

export type PatternKind = PageIR["pattern"]["kind"];
export type PatternOf<K extends PatternKind> = Extract<PageIR["pattern"], { kind: K }>;

/**
 * Whether a record condition can be checked on the model: `field` is a choice field of it
 * with `wanted` one of its values, or a yes/no field with true or false.
 */
/**
 * Field values a record must have: a choice field's value (or a list of them), or a yes/no
 * field's true or false.
 */
export type Condition = Record<string, string | boolean | string[]>;

/**
 * What a condition may want of a reference field (an action's `when` only): empty, set, the
 * person signed in, or anyone but them; the last two for a field that refers to User. Spaces
 * inside do not matter ("not ME()", "not ME ()"); the canonical form, or nothing.
 */
export function referenceWant(text: string): "none" | "any" | "ME()" | "not ME()" | undefined {
  const t = text.trim();
  if (t === "none" || t === "any") return t;
  if (/^ME\s*\(\s*\)$/.test(t)) return "ME()";
  if (/^not\s+ME\s*\(\s*\)$/.test(t)) return "not ME()";
  return undefined;
}

export function conditionFits(
  model: ModelIR,
  field: string,
  wanted: Condition[string],
  /**
   * Whether a computed field may be named: read on the record as it is loaded (an action's
   * `when`, a field's `locked` and `required`), never in a query (record-rules.md §5).
   */
  computed = false,
  /** Whether a reference field may be named (an action's `when`): see referenceWant. */
  reference = false,
): boolean {
  const f = model.fields.find((x) => x.name === field);
  if (!f) return false;
  if (f.type.kind === "relation") {
    if (!reference || f.type.many || typeof wanted !== "string") return false;
    const want = referenceWant(wanted);
    if (want === "none" || want === "any") return true;
    return want !== undefined && f.type.model === USER_MODEL;
  }
  // A computed field as its kind says: yes/no takes true or false, a text a value or a list of
  // them; a number or a date is never a condition (a computed field compares it instead).
  if (f.formula) {
    if (!computed || f.type.kind !== "scalar") return false;
    if (f.type.name === "bool") return typeof wanted === "boolean";
    if (f.type.name === "string" || f.type.name === "text")
      return Array.isArray(wanted)
        ? wanted.length > 0 && wanted.every((v) => typeof v === "string")
        : typeof wanted === "string";
    return false;
  }
  if (f.type.kind === "choice") {
    const values = Array.isArray(wanted) ? wanted : [wanted];
    return (
      values.length > 0 &&
      new Set(values).size === values.length &&
      values.every(
        (v) => typeof v === "string" && (f.type as { values: string[] }).values.includes(v),
      )
    );
  }
  return f.type.kind === "scalar" && f.type.name === "bool" && typeof wanted === "boolean";
}

/** A field that holds an amount of money. */
export const isMoney = (f: FieldIR): boolean => f.type.kind === "scalar" && f.type.name === "money";

/**
 * The field that names a record: the one the model's `namedBy` says; else, by the fields' types
 * and order (docs/design/inference.md), its first short text, else its first long text (a
 * message: its words), which the app cuts to its first line (the kit's titleOf); else its number.
 * Never a field's name: what a field is called says nothing to the engine.
 */
export function titleField(model: ModelIR): string {
  if (model.namedBy) return model.namedBy;
  return titleFieldByRule(model);
}

/** The title rule alone, what `titleField` settles when the spec says nothing. */
export function titleFieldByRule(model: ModelIR): string {
  const kind = (f: { type: ModelIR["fields"][number]["type"] }, ...names: string[]) =>
    f.type.kind === "scalar" && names.includes(f.type.name);
  const stored = model.fields.filter((f) => !f.formula);
  return (
    (stored.find((f) => kind(f, "string")) ?? stored.find((f) => kind(f, "text", "markdown")))
      ?.name ?? "id"
  );
}

/** A long text, which a card can say under its title (cardText). */
export const isLongText = (f: Pick<FieldIR, "type">): boolean =>
  f.type.kind === "scalar" && (f.type.name === "text" || f.type.name === "markdown");

/** A field that stores a picture (a file with its description and size). */
export const isPicture = (f: Pick<FieldIR, "type">): boolean =>
  f.type.kind === "scalar" && f.type.name === "picture";

/** A field that stores several pictures (up to PICTURES_MAX; the first is the cover). */
export const isPictures = (f: Pick<FieldIR, "type">): boolean =>
  f.type.kind === "scalar" && f.type.name === "pictures";

/** A field that stores one picture or several. */
export const storesPictures = (f: Pick<FieldIR, "type">): boolean => isPicture(f) || isPictures(f);

/** How many pictures a `pictures` field holds at most. */
export const PICTURES_MAX = 10;

/** A field that stores one document (a file with its name, kind and size). */
export const isFile = (f: Pick<FieldIR, "type">): boolean =>
  f.type.kind === "scalar" && f.type.name === "file";

/** A field that stores several documents (up to FILES_MAX). */
export const isFiles = (f: Pick<FieldIR, "type">): boolean =>
  f.type.kind === "scalar" && f.type.name === "files";

/** A field that stores one sound (docs/design/sound.md): a file as a document is, played on its page. */
export const isSound = (f: Pick<FieldIR, "type">): boolean =>
  f.type.kind === "scalar" && f.type.name === "sound";

/** A field that stores a file sent as it is: a document or a sound, one or several. */
export const storesFiles = (f: Pick<FieldIR, "type">): boolean =>
  isFile(f) || isFiles(f) || isSound(f);

/** How many documents a `files` field holds at most. */
export const FILES_MAX = 10;

/** A field whose value is an uploaded file: a picture, a document or a sound, one or several. */
export const isUpload = (f: Pick<FieldIR, "type">): boolean => storesPictures(f) || storesFiles(f);

/** What an uploaded file is called in a sentence; undefined for a field that holds none. */
export const uploadKind = (f: FieldIR): "picture" | "sound" | "document" | undefined =>
  storesPictures(f) ? "picture" : isSound(f) ? "sound" : storesFiles(f) ? "document" : undefined;

/**
 * Why a new record made from another (an action's copy, a split) starts without this field's
 * value; undefined when it takes it. The one rule for what is allowed and what is generated.
 */
export function notCopied(f: FieldIR): string | undefined {
  if (f.formula) return "it is computed";
  if (f.type.kind === "relation" && f.type.many) return "it is a list";
  if (f.unique) return "it is unique, so the new record gets its own";
  if (f.sequence) return "the app gives it";
  const kind = uploadKind(f);
  return kind && `it is a ${kind}`;
}

// Payments (docs/design/payments.md §3, §4.3).

/** A payments entry: what a record of `on` is paid for, how much, when, and what follows. */
export interface PaymentIR {
  name: string;
  /** The model whose record is paid for. */
  on: string;
  /** A money field of `on`, stored or computed, read on the server when the payment starts. */
  amount: string;
  /** `created`: pay to create (the record is held until paid); or a condition on the record. */
  when: "created" | Condition;
  /** What a successful payment sets on the record, as a standard action's `set` (nothing asked). */
  paid?: { set: ActionValueIR[] };
  /** Who may refund in the app (admins always may) and, optionally, on which records. */
  refund?: { by: string[]; when?: Condition };
  /** What the payer sees on the provider's page, with `{path}` placeholders; unsaid, the record's title. */
  description?: string;
}

export const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunding", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Who moves a Payment: the provider's verified word, the app itself (a timer, its own refund), or a person. */
export type PaymentMover = "provider" | "app" | "person";

/**
 * The only moves of a Payment's status (payments.md §4.3), for the kit and the tests alike; any
 * other event changes nothing. `paid.set` is applied only on the first move of a pending one to paid.
 */
export const PAYMENT_MOVES: readonly {
  from: PaymentStatus;
  to: PaymentStatus;
  by: readonly PaymentMover[];
  why: string;
}[] = [
  { from: "pending", to: "paid", by: ["provider"], why: "the provider's success, amounts equal" },
  {
    from: "pending",
    to: "failed",
    by: ["provider", "app"],
    why: "the provider's failure or expiry; the hold timer; an unfinished checkout replaced",
  },
  {
    from: "failed",
    to: "paid",
    by: ["provider"],
    why: "a success after the Payment was given up: recorded, then refunded by the app",
  },
  {
    from: "paid",
    to: "refunding",
    by: ["person", "app"],
    why: "a refund asked in the app (by the app itself only for a payment after the hold)",
  },
  {
    from: "paid",
    to: "refunded",
    by: ["provider"],
    why: "the provider's word that the whole amount went back",
  },
  {
    from: "refunding",
    to: "refunded",
    by: ["provider"],
    why: "the provider's word that the whole amount went back",
  },
  {
    from: "refunding",
    to: "paid",
    by: ["provider"],
    why: "the provider's refusal of the refund, noted",
  },
];

/** Whether a Payment may move from one status to another, and by whom. */
export const paymentMoves = (from: PaymentStatus, to: PaymentStatus, by: PaymentMover): boolean =>
  PAYMENT_MOVES.some((m) => m.from === from && m.to === to && m.by.includes(by));
