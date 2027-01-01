// Every form of Builder tried with a name that is not there and with one that is taken: what the
// person reads names no key, file or operation, and says what to do.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyOperation,
  OPERATIONS,
  type OperationArgs,
  type ProjectFiles,
  plainReason,
} from "@smithable/core";
import { expect, test } from "vitest";
import { plainRefusal, refusalReason } from "./refusal";

const ULTRA = join(import.meta.dirname, "../../../examples/ultra");
const read = (name: string) => readFileSync(join(ULTRA, name), "utf8");

/** The example that uses every section, with what it lacks: two queries, a language, a sample user. */
const app: ProjectFiles = {
  spec: `${read("smithable.yml")}
queries:
  openRepairs: { returns: "Repair[]", custom: true }
  lateRepairs: { returns: "Repair[]", custom: true }
`,
  auth: read("smithable.auth.yml"),
  ux: read("smithable.ux.yml"),
  content: read("smithable.content.yml"),
  context: read("smithable.context.yml"),
  kept: `smithableKept: 0.1
rules:
  lateCancel:
    says: A member can cancel until the class starts, and not after.
    about: Booking.capacity.cancelUntil
    as: member
    examples:
      - { at: 10 minutes before session.startsAt, then: allowed }
`,
  people: "- { name: Ann, role: staff, persona: Works at the desk. }\n",
};

// biome-ignore lint/suspicious/noThenProperty: the file's own word, data and never called.
const ASKED = [{ at: "10 minutes before session.startsAt", then: "allowed" }];

/** By operation, what its form sends when something it names is gone: "goneThing" or "GoneThing". */
const GONE: Record<string, OperationArgs[]> = {
  grant: [
    { role: "goneThing", what: "read", names: ["Session"] },
    { role: "staff", what: "read", names: ["GoneThing"] },
    { role: "staff", what: "pages", names: ["goneThing"] },
    { role: "staff", what: "actions", names: ["goneThing"] },
  ],
  setOwner: [
    { model: "GoneThing", field: "memberEmail" },
    { model: "Repair", field: "goneThing" },
  ],
  setTheme: [{ preset: "gone-thing" }, { density: "compact", page: "goneThing" }],
  resetThemeOverride: [{ key: "density", page: "goneThing" }],
  removeLookOverride: [{ page: "goneThing" }],
  setSectionLook: [
    { page: "goneThing", section: "hero", key: "look", value: "split" },
    { page: "home", section: "goneThing", key: "look", value: "split" },
  ],
  setFrame: [{ page: "goneThing", frame: "site" }],
  setColumns: [
    { page: "goneThing", columns: ["name"] },
    { page: "sessions", columns: ["goneThing"] },
  ],
  setPhoneCards: [
    { page: "goneThing", mark: "none" },
    { page: "sessions", fields: ["goneThing"] },
  ],
  setTotals: [
    { page: "goneThing", totals: ["name"] },
    { page: "kitOrders", totals: ["goneThing"] },
  ],
  setRecordList: [
    { page: "goneThing", field: "bookings", look: "table" },
    { page: "sessions", field: "goneThing", look: "inline" },
  ],
  setLandingWidth: [{ page: "goneThing", width: "wide" }],
  setRecordSummary: [{ page: "goneThing", place: "header", look: "inherit" }],
  setRecordEmphasis: [
    { page: "goneThing", part: "status", fields: ["name"] },
    { page: "sessions", part: "amount", fields: ["goneThing"] },
  ],
  setRecordFirst: [{ page: "goneThing", first: "form" }],
  setRecordPictures: [{ page: "goneThing", look: "top" }],
  setRecordRead: [
    { page: "goneThing", parts: "title" },
    { page: "guides", parts: "goneThing" },
  ],
  setListRead: [
    { page: "goneThing", text: "title" },
    { page: "kitOrders", text: "goneThing" },
  ],
  setFieldOrder: [
    { page: "goneThing", fields: ["title"] },
    { page: "kitOrders", fields: ["goneThing"] },
  ],
  setTone: [
    { model: "GoneThing", field: "status", value: "new", tone: "success" },
    { model: "Message", field: "goneThing", value: "new", tone: "success" },
    { model: "Message", field: "status", value: "goneThing", tone: "success" },
  ],
  setIcon: [{ page: "goneThing", icon: "users" }],
  setBelow: [
    { page: "goneThing", column: "title", field: "topic" },
    { page: "sessions", column: "goneThing", field: "topic" },
    { page: "sessions", column: "title", field: "goneThing" },
  ],
  setControl: [
    { page: "goneThing", field: "topic", control: "select" },
    { page: "sessions", field: "goneThing", control: "select" },
  ],
  setFormSections: [
    { page: "goneThing", sections: ["main:title"] },
    { page: "sessions", sections: ["main:goneThing"] },
  ],
  setFormColumns: [{ page: "goneThing", columns: 2 }],
  setView: [
    { page: "goneThing", view: "cards" },
    { page: "sessions", view: "cards", cover: "goneThing" },
  ],
  setSort: [
    { page: "goneThing", field: "title" },
    { page: "sessions", field: "goneThing" },
  ],
  setCardText: [
    { page: "goneThing", field: "title" },
    { page: "sessions", field: "goneThing" },
  ],
  setFiltersShown: [
    { page: "goneThing", fields: ["topic"] },
    { page: "sessions", fields: ["goneThing"] },
  ],
  setFiltersLook: [{ page: "goneThing", look: "chips" }],
  setMenuPlacement: [{ page: "goneThing", placement: "top" }],
  setMenuTone: [{ page: "goneThing", tone: "soft" }],
  setCalendarColor: [
    { page: "goneThing", field: "topic" },
    { page: "calendar", field: "goneThing" },
  ],
  setCalendarCapacity: [
    { page: "goneThing", left: "goneThing", of: "seats" },
    { page: "calendar", left: "goneThing", of: "seats" },
  ],
  setCalendarView: [{ page: "goneThing", view: "week" }],
  setCalendarFilters: [{ page: "goneThing", filters: ["timeOfDay"] }],
  setRowActions: [{ page: "goneThing", actions: "menu" }],
  reviewPrivacyPage: [{ page: "goneThing", facts: "0123456789abcdef", on: "2026-12-26" }],
  setText: [
    { path: ["home", "goneThing", "title"], text: "Hi" },
    { path: ["goneThing", "hero", "title"], text: "Hi" },
    { path: ["pages", "goneThing", "title"], text: "Hi" },
    { path: ["pages", "home", "goneThing", "title"], text: "Hi" },
  ],
  setTexts: [{ texts: { "outgoing.goneThing.subject": "Hi" } }],
  setSectionPicture: [
    { page: "goneThing", section: "hero", src: "images/a.jpg", alt: "A" },
    { page: "home", section: "goneThing", src: "images/a.jpg", alt: "A" },
  ],
  setSectionFilm: [
    { page: "goneThing", section: "hero", src: "media/a.mp4" },
    { page: "home", section: "goneThing", src: "media/a.mp4" },
  ],
  keepPicture: [
    { page: "goneThing", section: "hero", kept: true },
    { page: "home", section: "goneThing", kept: true },
  ],
  removeLanguage: [{ language: "sv" }],
  addLanguage: [{ language: "en" }],
  setRoles: [{ roles: { admin: "", staff: "" }, defaultRole: "goneThing" }],
  setPublic: [{ pages: ["goneThing"] }, { read: ["GoneThing"] }, { create: ["GoneThing"] }],
  setApi: [
    { models: ["GoneThing"] },
    { models: ["Session"], actions: ["goneThing"] },
    { models: ["all"], except: ["GoneThing"] },
  ],
  setAssistant: [{ for: ["goneThing"] }],
  addSampleUser: [{ name: "Ann", role: "goneThing" }],
  removeSampleUser: [{ name: "Bo" }],
  keepRule: [
    {
      name: "ruleOne",
      about: "GoneThing.capacity.cancelUntil",
      as: "staff",
      says: "x",
      examples: ASKED,
      fresh: true,
    },
    {
      name: "ruleOne",
      about: "Booking.capacity.cancelUntil",
      as: "goneThing",
      says: "x",
      examples: ASKED,
      fresh: true,
    },
  ],
  confirmRule: [{ name: "goneThing", of: "0123456789abcdef", on: "2026-12-26" }],
  dropRule: [{ name: "goneThing" }],
  setMeaning: [
    { concept: "goneThing", description: "x" },
    { concept: "Session.goneThing", description: "x" },
    { concept: "GoneThing", description: "x" },
  ],
  setNamedBy: [
    { model: "GoneThing", parts: ["title"] },
    { model: "Session", parts: ["goneThing"] },
  ],
  setThread: [
    { model: "GoneThing", body: "note" },
    { model: "RepairUpdate", body: "goneThing" },
    { model: "RepairUpdate", body: "note", author: "goneThing" },
    { model: "RepairUpdate", body: "note", side: "goneThing", ours: "us" },
  ],
  setUnique: [
    { model: "GoneThing", fields: ["title", "topic"] },
    { model: "Session", fields: ["title", "goneThing"] },
    { model: "Session", fields: ["title", "topic"], remove: true },
  ],
  addField: [
    { model: "GoneThing", field: "extra", type: "string" },
    { model: "Session", field: "extra", type: "GoneThing" },
  ],
  changeField: [
    { model: "GoneThing", field: "title", type: "text" },
    { model: "Session", field: "goneThing", type: "text" },
    { model: "Session", field: "title", type: "GoneThing" },
    { model: "Session", field: "topic", type: "textiles | timber", renames: ["tools=goneThing"] },
    { model: "Session", field: "topic", type: "textiles | timber", renames: ["goneThing=timber"] },
  ],
  setFieldRules: [
    { model: "GoneThing", field: "title", by: "app" },
    { model: "Session", field: "goneThing", by: "app" },
    { model: "Session", field: "title", locked: { goneThing: "x" } },
    { model: "Session", field: "welcome", required: { goneThing: "x" } },
  ],
  setFieldDefault: [
    { model: "GoneThing", field: "title", value: "x" },
    { model: "Session", field: "goneThing", value: "x" },
    { model: "Session", field: "topic", value: "goneThing" },
  ],
  setFieldRange: [
    { model: "GoneThing", field: "title", min: 1 },
    { model: "Session", field: "goneThing", min: 1 },
  ],
  renameField: [
    { model: "GoneThing", from: "title", to: "extra" },
    { model: "Session", from: "goneThing", to: "extra" },
  ],
  removeField: [
    { model: "GoneThing", field: "title" },
    { model: "Session", field: "goneThing" },
  ],
  renameModel: [{ from: "GoneThing", to: "Extra" }],
  setCapacity: [
    { model: "GoneThing", per: "session", max: "3" },
    { model: "Booking", per: "goneThing", max: "3" },
    { model: "Booking", per: "session", max: "session.goneThing" },
    { model: "Booking", per: "session", max: "3", where: { goneThing: "x" } },
    { model: "Booking", per: "session", max: "3", closes: "2 hours before session.goneThing" },
    { model: "GoneThing", per: "none" },
  ],
  setSchedule: [
    { model: "GoneThing", hours: { mon: "09:00-10:00" } },
    { model: "GoneThing", hours: "none" },
    {
      model: "Bench",
      hours: { mon: "09:00-10:00" },
      away: { model: "GoneThing", resource: "bench", from: "startsAt", until: "welcome" },
    },
    {
      model: "Bench",
      hours: { mon: "09:00-10:00" },
      away: {
        model: "BenchMaintenance",
        resource: "goneThing",
        from: "startsAt",
        until: "welcome",
      },
    },
  ],
  setOccupies: [
    { model: "GoneThing", resource: "bench", starts: "startsAt", duration: "minutes" },
    { model: "Appointment", resource: "goneThing", starts: "startsAt", duration: "minutes" },
    { model: "Appointment", resource: "bench", starts: "goneThing", duration: "minutes" },
    { model: "Appointment", resource: "bench", starts: "startsAt", duration: "goneThing" },
    {
      model: "Appointment",
      resource: "bench",
      starts: "startsAt",
      duration: "minutes",
      while: { goneThing: "x" },
    },
    {
      model: "Appointment",
      resource: "bench",
      starts: "startsAt",
      duration: "minutes",
      while: { status: "booked" },
      cancelUntil: "12h",
      cancelTo: "goneThing",
    },
  ],
  setTrash: [{ model: "GoneThing", trash: true }],
  setWindow: [{ model: "GoneThing", window: true }],
  setReview: [
    { model: "GoneThing", fields: ["cover"] },
    { model: "Guide", fields: ["goneThing"] },
  ],
  importRecords: [{ model: "GoneThing", text: "a,b\n1,2" }],
  addAction: [
    { action: "extra", on: "GoneThing", set: { status: "x" } },
    { action: "extra", on: "Message", set: { goneThing: "x" } },
    { action: "extra", on: "Message", when: { goneThing: "x" }, set: { status: "new" } },
    { action: "extra", on: "Message", set: { status: "goneThing" } },
    { action: "extra", merge: "GoneThing", fields: ["name"] },
    { action: "extra", split: "GoneThing", move: "lines" },
    { action: "extra", split: "KitOrder", move: "goneThing" },
  ],
  setAction: [
    { action: "goneThing", set: { status: "x" } },
    { action: "answered", set: { goneThing: "x" } },
    { action: "answered", when: { goneThing: "x" } },
    { action: "answered", set: { status: "goneThing" } },
  ],
  removeAction: [{ action: "goneThing" }],
  renameAction: [{ from: "goneThing", to: "extra" }],
  addQuery: [{ query: "extra", returns: "GoneThing" }],
  removeQuery: [{ query: "goneThing" }],
  renameQuery: [{ from: "goneThing", to: "extra" }],
  addTimer: [
    { name: "extra", on: "GoneThing", at: "startsAt" },
    { name: "extra", on: "Session", at: "goneThing" },
    { name: "extra", on: "Session", at: "startsAt", where: { goneThing: "x" } },
    { name: "extra", on: "Session", at: "startsAt", run: "goneThing" },
  ],
  setTimer: [
    { name: "goneThing", at: "startsAt" },
    { name: "remindBeforeClass", on: "GoneThing" },
    { name: "remindBeforeClass", at: "goneThing" },
    { name: "remindBeforeClass", where: { goneThing: "x" } },
    { name: "remindBeforeClass", run: "goneThing" },
  ],
  removeTimer: [{ name: "goneThing" }],
  addPayment: [
    { name: "extra", on: "GoneThing", amount: "price", when: "created" },
    { name: "extra", on: "KitOrder", amount: "goneThing", when: "created" },
    { name: "extra", on: "KitOrder", amount: "total", when: { goneThing: "x" } },
  ],
  setPayment: [
    { name: "goneThing", amount: "estimate" },
    { name: "repairCollection", on: "GoneThing" },
    { name: "repairCollection", amount: "goneThing" },
    { name: "repairCollection", paidSet: { goneThing: "x" } },
    { name: "repairCollection", refundBy: ["goneThing"] },
  ],
  removePayment: [{ name: "goneThing" }],
  addOutgoing: [
    { outgoing: "extra", when: "goneThing", to: "mail", recipient: "owner" },
    { outgoing: "extra", when: "GoneThing created", to: "mail", recipient: "owner" },
    { outgoing: "extra", when: "Session created", to: "mail", recipient: "goneThing" },
  ],
  setOutgoingBody: [
    { outgoing: "goneThing", show: ["session"] },
    { outgoing: "bookingReminder", show: ["goneThing"] },
  ],
  setOutgoingTo: [{ outgoing: "goneThing", to: "mail" }],
  removeOutgoing: [{ outgoing: "goneThing" }],
  addIncoming: [
    { name: "extra", create: "GoneThing", set: ["name=x"] },
    { name: "extra", create: "Message", set: ["goneThing=x"] },
    { name: "extra", create: "Message", set: ["name=x"], as: "goneThing" },
  ],
  removeIncoming: [{ name: "goneThing" }],
  renamePage: [{ from: "goneThing", to: "extra" }],
  setRoute: [{ page: "goneThing", route: "/x" }],
  setPageInput: [
    { page: "goneThing", input: { day: "date" } },
    { page: "home", section: "goneThing", input: { day: "date" } },
  ],
  removePage: [{ page: "goneThing" }],
  setSearch: [
    { page: "goneThing", fields: ["title"] },
    { page: "sessions", fields: ["goneThing"] },
  ],
  setFilters: [
    { page: "goneThing", fields: ["title"] },
    { page: "sessions", fields: ["goneThing"] },
  ],
  setSortable: [
    { page: "goneThing", fields: ["title"] },
    { page: "sessions", fields: ["goneThing"] },
  ],
  setDefaultFilter: [
    { page: "goneThing", field: "topic", value: "tools" },
    { page: "sessions", field: "goneThing", value: "tools" },
    { page: "sessions", field: "topic", value: "goneThing" },
  ],
  setFavorites: [{ page: "goneThing", mode: "on" }],
  setExport: [{ page: "goneThing", offered: "on" }],
  setImport: [{ page: "goneThing", offered: "on" }],
  setMine: [{ page: "goneThing", mode: "on" }],
  setContact: [
    { page: "goneThing", to: "email" },
    { page: "people", to: "goneThing" },
    { page: "people", keep: "GoneThing" },
  ],
  removeSection: [
    { page: "goneThing", section: "hero" },
    { page: "home", section: "goneThing" },
  ],
  moveSection: [
    { page: "goneThing", section: "hero", before: "features" },
    { page: "home", section: "goneThing", before: "features" },
    { page: "home", section: "hero", before: "goneThing" },
  ],
  setSectionWhere: [
    { page: "goneThing", section: "nextClasses", where: { topic: "tools" } },
    { page: "home", section: "goneThing", where: { topic: "tools" } },
    { page: "home", section: "nextClasses", where: { goneThing: "x" } },
  ],
  setHeroButtons: [
    { page: "goneThing", button: "sessions" },
    { page: "home", button: "goneThing" },
    { page: "home", buttonSection: "goneThing" },
    { page: "home", button: "sessions", section: "goneThing" },
  ],
  setPeriod: [
    { page: "goneThing", field: "receivedOn" },
    { page: "repairDesk", field: "goneThing" },
    { page: "repairDesk", byModel: { GoneThing: "receivedOn" } },
  ],
  setChart: [
    { page: "goneThing", chart: "byStatus", by: "status" },
    { page: "repairDesk", chart: "goneThing", by: "status" },
    { page: "repairDesk", chart: "byStatus", by: "goneThing" },
  ],
  editSpec: [
    { file: "smithable.yml", path: ["pages", "goneThing", "search"], value: ["title"] },
    { file: "smithable.yml", path: ["pages", "sessions", "goneThing"], value: null },
    { file: "smithable.yml", path: ["pages", "people", "crud"], value: "GoneThing" },
    {
      file: "smithable.yml",
      path: ["pages", "home", "landing", "nextClasses", "records"],
      value: "GoneThing",
    },
    {
      file: "smithable.yml",
      path: ["pages", "home", "landing", "contact", "form"],
      value: "GoneThing",
    },
    {
      file: "smithable.yml",
      path: ["pages", "home", "landing", "nextClasses", "filters"],
      value: ["goneThing"],
    },
    {
      file: "smithable.yml",
      path: ["pages", "home", "landing", "hero", "shortcuts"],
      value: ["goneThing"],
    },
    {
      file: "smithable.yml",
      path: ["pages", "calendar", "calendar", "starts"],
      value: "goneThing",
    },
    { file: "smithable.yml", path: ["pages", "repairs", "document", "show"], value: ["goneThing"] },
    { file: "smithable.yml", path: ["pages", "repairs", "actions"], value: ["goneThing"] },
    {
      file: "smithable.yml",
      path: ["pages", "repairDesk", "dashboard", "ready", "count"],
      value: "GoneThing",
    },
    { file: "smithable.yml", path: ["navigation", "main"], value: ["goneThing"] },
    { file: "smithable.yml", path: ["siteNavigation", "learn"], value: ["goneThing"] },
    { file: "smithable.auth.yml", path: ["roles", "staff", "goneThing"], value: null },
  ],
  addPage: [{ page: "extra", model: "GoneThing" }],
  addCalendarPage: [{ page: "extra", model: "GoneThing" }],
  addArticlesPage: [{ page: "extra", model: "GoneThing" }],
  addSettingsPage: [{ page: "extra", model: "GoneThing" }],
  addOnboardingPage: [{ page: "extra", model: "GoneThing", steps: { a: ["x"] } }],
  addDataPage: [{ page: "extra", models: ["GoneThing"] }],
  addReviewPage: [{ page: "extra", models: ["GoneThing"] }],
  addOrderPage: [{ page: "extra", from: "GoneThing", into: "KitOrder", ask: ["name"] }],
  addSection: [
    { page: "goneThing", section: "news", text: true },
    { page: "home", section: "news", records: "GoneThing" },
    { page: "home", section: "news", text: true, before: "goneThing" },
    { page: "home", section: "contact2", kind: "contact", form: "GoneThing" },
    { page: "home", section: "callToAction2", kind: "callToAction", button: "goneThing" },
  ],
  addTile: [{ page: "repairDesk", tile: "extra", measure: "count", of: "GoneThing" }],
  addChartSection: [
    { page: "goneThing", section: "extra", measure: "count", of: "Repair", by: "status" },
    { page: "home", section: "extra", measure: "count", of: "GoneThing", by: "status" },
  ],
  setNavigation: [{ menu: "main", pages: ["goneThing"] }],
  setSiteNavigation: [{ menu: "learn", pages: ["goneThing"] }],
};

/** A theme of one's own, called as a built-in one is. */
const DUSK = `smithableTheme: 0.1
name: dusk
modes: light
light: { background: "#ffffff", foreground: "#101522", primary: "#335588" }
`;

/** By operation, what its form sends with a name something else has. */
const TAKEN: Record<string, OperationArgs[]> = {
  addModel: [{ model: "KitOrder", fields: { name: "string!" } }],
  addField: [{ model: "Session", field: "startsAt", type: "string" }],
  renameField: [{ model: "Session", from: "seats", to: "durationMinutes" }],
  renameModel: [{ from: "Session", to: "KitOrder" }],
  renamePage: [{ from: "sessions", to: "savedSessions" }],
  renameAction: [{ from: "packOrder", to: "collectOrder" }],
  renameQuery: [{ from: "lateRepairs", to: "openRepairs" }],
  addAction: [{ action: "packOrder", on: "KitOrder", set: { status: "packed" } }],
  addQuery: [{ query: "openRepairs", returns: "Repair" }],
  addTimer: [{ name: "remindBeforeClass", on: "Session", at: "startsAt" }],
  addPayment: [{ name: "repairCollection", on: "KitOrder", amount: "total", when: "created" }],
  addOutgoing: [
    { outgoing: "bookingReminder", when: "Session created", to: "mail", recipient: "owner" },
  ],
  addIncoming: [{ name: "partnerEnquiry", create: "Message", set: ["name=x"] }],
  addSampleUser: [{ name: "Ann", role: "staff" }],
  keepRule: [
    {
      name: "lateCancel",
      about: "Booking.capacity.cancelUntil",
      as: "member",
      says: "x",
      examples: ASKED,
      fresh: true,
    },
  ],
  addTheme: [{ name: "dusk", text: DUSK }],
  applyTheme: [{ name: "dusk", text: DUSK, mode: "create" }],
  setRoute: [{ page: "sessions", route: "/services" }],
  addPage: [{ page: "kitOrders", model: "Session" }],
  addLandingPage: [{ page: "kitOrders" }],
  addSectionsPage: [{ page: "kitOrders" }],
  addSettingsPage: [{ page: "kitOrders", model: "MemberProfile" }],
  addOnboardingPage: [{ page: "kitOrders", model: "MemberProfile", steps: { a: ["topic"] } }],
  addUsersPage: [{ page: "kitOrders" }],
  addDataPage: [{ page: "kitOrders", models: ["Session"] }],
  addReviewPage: [{ page: "kitOrders", models: ["Guide"] }],
  addCalendarPage: [{ page: "kitOrders", model: "Session" }],
  addCalculatorPage: [{ page: "kitOrders", fields: { a: "int" } }],
  addArticlesPage: [{ page: "kitOrders", model: "Guide" }],
  addCustomPage: [{ page: "kitOrders", component: "Planner" }],
  addPrivacyPage: [{ page: "kitOrders" }],
  addOrderPage: [{ page: "kitOrders", from: "RepairKit", into: "KitOrder", ask: ["name"] }],
  addSection: [{ page: "home", section: "nextClasses", text: true }],
  addTile: [{ page: "repairDesk", tile: "byStatus", measure: "count", of: "Repair" }],
  addChartSection: [
    { page: "home", section: "nextClasses", measure: "count", of: "Repair", by: "status" },
  ],
};

/** The forms that ask for no name of something in the app: a choice of a list, or free words. */
const NO_NAME = new Set([
  "setAppLook",
  "setSiteHeader",
  "setBuiltWith",
  "setAiBadge",
  "setPictureStyle",
  "setAssistantVoice",
  "setAssistantDictation",
  "setAssistantTexts",
  "setMenuLayout",
  "setMenuActive",
  "setChrome",
  "setLanguage",
  "setLogo",
  "setSignUp",
  "setNameChange",
  "setDomains",
  "setDefaultAccess",
  "setAdmins",
  "setProviders",
  "setApp",
]);

/** What Studio shows of a refusal: the notice's reasons where there are errors, or the message. */
function shown(op: string, args: OperationArgs): string[] {
  const result = applyOperation(app, op, args);
  if (result.ok) throw new Error(`${op} takes ${JSON.stringify(args)}`);
  const plain = plainReason(result);
  return [
    plainRefusal({ output: result.message, plain }),
    ...result.diagnostics.map((d) => refusalReason(d)),
  ];
}

/** The files' own terms: a file, an operation, a quoted key, a name as the spec writes it. */
const SPEC =
  /\.ya?ml|["`{}]|\b[a-z]+[A-Z]\w*|\b[A-Z][a-z]+[A-Z]\w*|\b\w+\.\w|\b(model|spec|route|invalid)\b/;
const WAY =
  /\b(choose|take|add|write|quote|save|update|change|look again|did you mean)\b|may have been (removed|dropped|taken away)/i;

const cases = (table: Record<string, OperationArgs[]>) =>
  Object.entries(table).flatMap(([op, all]) => all.map((args) => ({ op, args })));

test.each([...cases(GONE), ...cases(TAKEN)])("$op says no spec key for $args", ({ op, args }) => {
  for (const text of shown(op, args)) {
    expect(text).not.toMatch(SPEC);
    expect(text).toMatch(WAY);
  }
});

test("a near name is offered, and a taken one asks for another", () => {
  expect(shown("addField", { model: "Sesion", field: "extra", type: "string" })[0]).toBe(
    "There is no kind of record called “Sesion”. Did you mean “Session”?",
  );
  expect(shown("addPage", { page: "kitOrders", model: "Session" })[0]).toBe(
    "There is already a page called “Kit orders”. Choose another name.",
  );
});

test("every operation Builder names is tried here, or asks for no name", () => {
  const source = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
    .map((f) => readFileSync(join(import.meta.dirname, f), "utf8"))
    .join("\n");
  const left = OPERATIONS.map((o) => o.name).filter(
    (name) => source.includes(`"${name}"`) && !GONE[name] && !TAKEN[name] && !NO_NAME.has(name),
  );
  expect(left).toEqual([]);
});
