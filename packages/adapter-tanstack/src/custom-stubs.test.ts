// The files written once into src/custom/ are what a person or a coder model reads first, so what
// their comments point at has to be on the approved surface (surface.ts): the check refuses the rest.
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { SURFACE } from "./surface.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { number: string! }
actions:
  planWeek:
    custom: true
    input: { order: Order! }
    output: { created: int! }
    intent: Plan the week.
queries:
  urgent: { custom: true, returns: "Order[]", intent: The orders to do first. }
incoming:
  paid: { custom: true, signed: sha256 }
pages:
  home:
    route: /
    landing:
      hero:
      repayment: { custom: Repayment }
  planner: { custom: Planner }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n",
  },
  ir,
).auth as AuthIR;
const stubs = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).filter(
  (file) => file.zone === "custom",
);

/** `<model>` and the like stand for one name, written out or as the placeholder itself. */
const approved = SURFACE.map(
  ({ module }) =>
    new RegExp(
      `^${module
        .split(/(<\w+>|\*)/)
        .map((part) =>
          part === "*"
            ? "[\\w-]+"
            : part.startsWith("<")
              ? `(?:${part}|[\\w-]+)`
              : part.replace(/[.?+^$()[\]{}|\\]/g, "\\$&"),
        )
        .join("")}$`,
    ),
);
/** The one folder a comment may name as a whole: all of it is on the list. */
const FOLDER = "#/generated/use/";

const comments = (source: string) =>
  (source.match(/\/\*[\s\S]*?\*\/|(?<![:"'`\\])\/\/.*$/gm) ?? []).join("\n");

/** The modules of the app a text names, as an import would. The app's own files are not ones. */
const modules = (text: string) =>
  (text.match(/(?:#\/|\bsrc\/)[\w\-./<>*]+/g) ?? [])
    .map((name) =>
      name
        .replace(/^src\//, "#/")
        .replace(/\.+$/, "")
        .replace(/\.tsx?$/, ""),
    )
    .filter((name) => !name.startsWith("#/custom/"));

const refused = (text: string) =>
  modules(text).filter((name) => name !== FOLDER && !approved.some((re) => re.test(name)));

test("what is refused: the data functions, however they are written", () => {
  expect(refused("src/generated/*.server.ts, src/generated/<model>.server.ts.")).toEqual([
    "#/generated/*.server",
    "#/generated/<model>.server",
  ]);
  expect(refused("#/db and src/kit/caller.server.ts")).toEqual(["#/db", "#/kit/caller.server"]);
  expect(refused("#/generated/use/<model>.server, src/kit/mail.ts and src/custom/a.ts")).toEqual(
    [],
  );
});

test("every file written once into src/custom/ names approved modules only in its comments", () => {
  expect(stubs.map((file) => file.path).sort()).toEqual([
    "src/custom/actions/plan-week.ts",
    "src/custom/hooks.ts",
    "src/custom/incoming/paid.ts",
    "src/custom/pages/Planner.tsx",
    "src/custom/queries/urgent.ts",
    "src/custom/sections/Repayment.tsx",
    "src/custom/styles.css",
  ]);
  expect(
    stubs.flatMap((file) => refused(comments(file.content)).map((name) => `${file.path}: ${name}`)),
  ).toEqual([]);
});
