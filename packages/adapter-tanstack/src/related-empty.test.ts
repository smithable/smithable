// A related list with no rows on a record's page: who is told that it is empty.
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Kennel }
models:
  Animal:
    ownedBy: contact
    fields: { name: string!, contact: email, notes: "Note[]", visits: "Visit[]", photos: "Photo[]" }
  Note:
    fields: { text: string!, animal: Animal }
  Visit:
    fields: { reason: string!, animal: Animal }
  Photo:
    fields: { caption: string!, animal: Animal }
pages:
  animals: { crud: Animal }
  notes: { crud: Note }
  visits: { crud: Visit }
  photos: { crud: Photo }
`;
const authText = `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
defaultRole: customer
roles:
  admin: all
  desk: { pages: all, create: all, read: all }
  customer: { pages: [animals], create: [Visit], read: [Photo] }
`;

function made(auth: string, text = spec) {
  const ir = validateSpec({ path: "smithable.yml", text }).ir;
  if (!ir) throw new Error("the spec is invalid");
  const checked = validateAuth({ path: "smithable.auth.yml", text: auth }, ir);
  if (!checked.auth) throw new Error(JSON.stringify(checked.diagnostics));
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth: checked.auth });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
}

test("an empty list is left out for who neither reads that kind by role nor may add one", () => {
  const file = made(authText);
  // Notes only: the customer may add a visit and reads every photo.
  const server = file("src/generated/animal.ts");
  expect(server).toContain(
    'saysEmpty: { notes: readScope(noteAccess.read, viewer) === "all" || allows(noteAccess.create, viewer) },',
  );
  const page = file("src/routes/animals/$id.tsx");
  expect(page).toContain("{(row.notes.length > 0 || saysEmpty.notes) && (");
  expect(page).not.toContain("saysEmpty.visits");
  expect(page).not.toContain("saysEmpty.photos");
});

test("nothing is asked where everyone who opens the page reads them all", () => {
  const file = made(authText.replace("read: [Photo]", "read: [Photo, Note]"));
  expect(file("src/generated/animal.ts")).not.toContain("saysEmpty");
  expect(file("src/routes/animals/$id.tsx")).not.toContain("saysEmpty");
});

test("a visitor of a public page is one of them, and the trash answers the same", () => {
  const file = made(
    `${authText.replace("read: [Photo]", "read: [Photo, Note]")}public: { pages: [animals], read: [Animal, Photo] }\n`,
    spec.replace("    ownedBy: contact\n", "    ownedBy: contact\n    trash: true\n"),
  );
  const server = file("src/generated/animal.ts");
  expect(server.match(/saysEmpty: \{ notes: [^}]+, visits: [^}]+ \},/g)).toHaveLength(2);
  expect(file("src/routes/animals/$id.tsx")).toContain("saysEmpty.visits");
});
