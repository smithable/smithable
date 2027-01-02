// Pair different features anywhere in one app. Two page kinds can coexist on
// different pages, just as merge and split can belong to different actions.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const workshop = new URL("../examples/ultra/", import.meta.url);
export const variants = ["pair-merge-split", "pair-merge-copy", "pair-split-copy"];

export function fixture(name) {
  if (!variants.includes(name)) throw new Error(`Unknown pair app: ${name}`);
  const { parse, stringify } = createRequire(
    new URL("../packages/core/package.json", import.meta.url),
  )("yaml");
  const spec = parse(readFileSync(new URL("smithable.yml", workshop), "utf8"));
  spec.models.Parcel = {
    fields: { label: "string!", place: "string", pieces: "Piece[]" },
    window: true,
    unique: [["label", "place"]],
  };
  spec.models.Piece = { fields: { title: "string!", parcel: "Parcel!" } };
  spec.models.Folder = { fields: { title: "string!", notes: "Note[]" } };
  spec.models.Note = {
    thread: { body: "content", author: "agent", side: { field: "sender", ours: "agent" } },
    fields: {
      content: "text!",
      sender: "agent | customer",
      agent: { type: "User", by: "app", default: "ME()" },
      folder: "Folder!",
    },
  };
  spec.queries = {
    readyParcels: { custom: true, returns: "Parcel[]", intent: "Find parcels ready today." },
  };
  spec.actions.addPiece = { on: "Parcel", add: { Piece: { title: "Wrapped" } } };
  spec.actions.labelParcel = {
    custom: true,
    input: { parcel: "Parcel!" },
    intent: "Print a parcel label.",
  };
  if (name.includes("merge")) spec.actions.mergeFolders = { merge: "Folder" };
  if (name.includes("split")) spec.actions.splitFolders = { split: "Folder", move: "notes" };
  if (name.includes("copy")) spec.actions.copyFolders = { on: "Folder", copy: {} };
  spec.pages.folders = { crud: "Folder" };
  spec.pages.parcels = { crud: "Parcel" };
  spec.pages.planner = { custom: "Planner" };
  return stringify(spec);
}

export function prepare(name, dir) {
  mkdirSync(dir);
  for (const file of [
    "smithable.auth.yml",
    "smithable.context.yml",
    "smithable.content.yml",
    "smithable.ux.yml",
    "public",
    "samples",
  ])
    cpSync(new URL(file, workshop), join(dir, file), { recursive: true });
  writeFileSync(join(dir, "smithable.yml"), fixture(name));
}

// The administrator sees these statements in the running app. Check the actual
// kind, not just a page title. The generated smoke walk separately opens pages.
export const cardChecks = {
  app: "Fallowglass Workshop",
  models: "Parcels: ",
  actions: "Mark answered: changes a message",
  queries: "Custom query readyParcels, choosing parcels.",
  timers: "A day before a booking's session starts",
  payments: "Payments for Repairs:",
  outgoing: "Mail: When a message is added: mails every admin.",
  incoming: "Calls in: When another service calls “Partner enquiry”: adds a message.",
  pages: "Pages: ",
  "pages.*.crud": "(a list of ",
  "pages.*.landing": "(a landing page,",
  "pages.*.sections": "(a page of parts,",
  "pages.*.dashboard": "(a dashboard,",
  "pages.*.settings": "(settings",
  "pages.*.onboarding": "(a first-time setup",
  "pages.*.users": "(the users page,",
  "pages.*.data": "(a data page,",
  "pages.*.review": "(a review page,",
  "pages.*.calendar": "(a calendar",
  "pages.*.calculator": "(a calculator",
  "pages.*.articles": "(articles",
  "pages.*.custom": "(a custom page,",
  "pages.*.legal": "(the privacy page,",
  "pages.*.order": "(an order page",
  "models.*.fields": "Title (text, required)",
  "models.*.ownedBy": "Each belongs to its member email.",
  "models.*.review": "approve the files of guides",
  "models.*.trash": "Deleted ones go to a trash first.",
  "models.*.window": "Each may have a time visitors start seeing it",
  "models.*.unique": "unique together",
  "actions.*.add": "Add piece: changes a parcel, adding pieces.",
  "actions.*.set": "setting status",
  "actions.*.custom": "Label parcel: custom code, described below.",
  "actions.*.merge": "Merge folders: merges folders.",
  "actions.*.split": "Split folders: splits a folder.",
  "actions.*.copy": "Copy folders: copies a folder.",
};

export const appTests = [
  "models.*.capacity",
  "models.*.schedule",
  "models.*.occupies",
  "models.*.namedBy",
  "models.*.thread",
];
const behaviour = new Set(["navigation", "siteNavigation", ...appTests]);
export const features = [...Object.keys(cardChecks), ...behaviour].sort();

// Keep the scope explicit, including keys which may occur in a fixture but
// have no independent place in the matrix.
export const excluded = {
  smithable: "Format version",
  "models.*.description": "Model documentation",
  "models.*.intent": "Model guidance",
  "models.*.rules": "Model guidance",
  "actions.*.on": "Target of an action",
  "actions.*.when": "Condition on an action",
  "actions.*.confirm": "Confirmation option",
  "actions.*.with": "Action parameter",
  "actions.*.into": "Destination of an action",
  "actions.*.fields": "Field mapping within an action",
  "actions.*.touches": "Custom action contract",
  "actions.*.triggers": "Custom action contract",
  "actions.*.examples": "Action examples",
  "actions.*.move": "Split option",
  "actions.*.input": "Action input contract",
  "actions.*.output": "Action output contract",
  "actions.*.description": "Action documentation",
  "actions.*.intent": "Action guidance",
  "actions.*.rules": "Action guidance",
  "pages.*.route": "Page address",
  "pages.*.actions": "Actions offered on a page",
  "pages.*.search": "List option",
  "pages.*.filters": "List option",
  "pages.*.defaultFilter": "List option",
  "pages.*.sortable": "List option",
  "pages.*.mine": "List option",
  "pages.*.period": "Page date range option",
  "pages.*.favorites": "List option",
  "pages.*.export": "Page export option",
  "pages.*.import": "Page import option",
  "pages.*.contact": "Contact block within a page",
  "pages.*.document": "Document within a page",
  "pages.*.input": "What a custom page is asked in its address",
  "pages.*.description": "Page documentation",
  "pages.*.intent": "Page guidance",
  "pages.*.rules": "Page guidance",
};
export const forbidden = []; // None at app scope. No two kinds need to be on the same page or action.

export function expectedFeatures(name) {
  if (!variants.includes(name)) throw new Error(`Unknown pair app: ${name}`);
  return features.filter(
    (key) =>
      !["actions.*.merge", "actions.*.split", "actions.*.copy"].includes(key) ||
      name.includes(key.split(".").at(-1)),
  );
}

export function pairs(keys) {
  return keys
    .flatMap((left, i) => keys.slice(i + 1).map((right) => [left, right].sort().join(" + ")))
    .filter((pair) => !forbidden.includes(pair));
}

// A card statement can establish presence only. Keep both proofs in one app.
export function witnesses(results) {
  const found = new Map();
  const checked = new Map();
  for (const [app, present] of results) {
    for (const pair of pairs(present)) if (!found.has(pair)) found.set(pair, app);
    for (const pair of pairs(present.filter((key) => behaviour.has(key)))) {
      if (!checked.has(pair)) checked.set(pair, app);
    }
  }
  const missing = pairs(features).filter((pair) => !found.has(pair));
  if (missing.length) throw new Error(`Missing feature pairs: ${missing.join(", ")}`);
  return { met: found, checked };
}

export const modelChecks = `// Runs with the generated app's own Vitest suite and isolated database.
import { expect, test } from "vitest";
import { db } from "#/db";
import { benches, bookings, sessions } from "#/db/schema";
import { caller } from "#/kit/testing";
import { appointmentData } from "#/generated/appointment.server";
import { bookingData } from "#/generated/booking.server";
import { noteOurs } from "#/generated/note";
import { repairName } from "#/generated/repair.name";

test("models.*.namedBy", () => {
  expect(repairName({ number: 7, item: "Clock" })).toBe("7 · Clock");
});

test("models.*.thread", () => {
  expect([...noteOurs].sort()).toEqual(["admin", "staff"]);
});

test("models.*.capacity", () => {
  const sessionId = db.insert(sessions).values({
    title: "Mending", startsAt: new Date("2099-01-15T10:00:00Z"), seats: 2,
  }).returning().get().id;
  db.insert(bookings).values([{ sessionId }, { sessionId, status: "cancelled" }]).run();
  expect(bookingData.places(sessionId)).toMatchObject({ taken: 1, max: 2 });
});

test("models.*.schedule", () => {
  const viewer = caller("admin");
  const resource = db.insert(benches).values({ name: "Schedule check" }).returning().get().id;
  const times = (date: string) => appointmentData.freeTimes(viewer, { resource, length: 60, date }).times;
  expect(times("2099-01-12")).toHaveLength(0); // Monday
  expect(times("2099-01-13")[0]?.at).toBe("2099-01-13T07:00:00.000Z"); // 09:00 Mariehamn
});

test("models.*.occupies", async () => {
  const viewer = caller("admin");
  const benchId = db.insert(benches).values({ name: "Occupation check" }).returning().get().id;
  const values = { benchId, startsAt: new Date("2099-01-13T07:00:00Z"), minutes: 60, project: "Clock", status: "booked" } as const;
  await appointmentData.create(viewer, values);
  await expect(appointmentData.create(viewer, values)).rejects.toThrow(/^not-free:/);
});
`;
