// Ideas by rule: each fits the app it is offered for, can be added as it is, and does not hang on
// what anything is called.
import {
  type AuthIR,
  applyOperations,
  type ContentIR,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import { IDEAS, type Idea, type IdeaId, ideas } from "./ideas.js";

const raw = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const examples = Object.keys(raw)
  .filter((p) => p.endsWith("/smithable.yml"))
  .map((p) => p.split("/").at(-2) as string);

const filesOf = (example: string): ProjectFiles => {
  const file = (name: string) => raw[`../../../examples/${example}/${name}`];
  return {
    spec: file("smithable.yml") as string,
    ...(file("smithable.auth.yml") ? { auth: file("smithable.auth.yml") as string } : {}),
    ...(file("smithable.content.yml") ? { content: file("smithable.content.yml") as string } : {}),
    ...(file("smithable.ux.yml") ? { ux: file("smithable.ux.yml") as string } : {}),
  };
};

function read(files: ProjectFiles): { ir: SpecIR; auth: AuthIR; content?: ContentIR } {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: files.spec });
  if (!ir) throw new Error(diagnostics.map((d) => d.message).join("\n"));
  const { auth } = validateAuth(
    { path: "smithable.auth.yml", text: files.auth ?? "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  );
  const content = files.content
    ? validateContent({ path: "smithable.content.yml", text: files.content }, ir).content
    : undefined;
  return { ir, auth: auth as AuthIR, ...(content ? { content } : {}) };
}

const found = (files: ProjectFiles, wanted?: readonly IdeaId[]): Idea[] => {
  const { ir, auth, content } = read(files);
  return [...ideas(files, ir, auth, content, wanted)];
};
/** Each is a whole check of the app: the largest example takes its time on a loaded machine. */
const LONG = 180_000;

/** What each example app is offered, worked out once. */
const offered: Record<string, Idea[]> = {};

describe.each(examples)("%s", (example) => {
  test("every idea can be added, each answer of it, and is then not offered again for the same", {
    timeout: LONG,
  }, () => {
    const files = filesOf(example);
    offered[example] = found(files);
    for (const idea of offered[example])
      for (const choice of idea.choices) {
        const result = applyOperations(files, choice.steps);
        expect(result.ok, `${idea.id}: ${result.ok ? "" : result.message}`).toBe(true);
        if (!result.ok) continue;
        expect(result.destructive).toBe(false);
        expect(idea.changes).toHaveLength(choice.steps.length);
        const [again] = found(result.files, [idea.id]);
        expect(again?.choices[0]?.steps).not.toEqual(idea.choices[0]?.steps);
      }
  });
});

test("which ideas the example apps get, in the order they are listed", () => {
  for (const all of Object.values(offered))
    expect(all.map((i) => i.id)).toEqual(IDEAS.filter((id) => all.some((i) => i.id === id)));
  expect(
    Object.fromEntries(Object.entries(offered).map(([e, all]) => [e, all.map((i) => i.offer)])),
  ).toMatchInlineSnapshot(`
    {
      "api": [
        "a trash for the projects",
      ],
      "barbers": [
        "a trash for the services",
        "hearts on the barbers",
        "a time for the barbers to appear and to go",
      ],
      "booking": [
        "a trash for the class types",
        "hearts on the instructors",
        "a time for the instructors to appear and to go",
      ],
      "builder": [
        "a mail every Monday with what is due",
        "a trash for the services",
        "hearts on the projects",
      ],
      "business": [
        "hearts on the persons",
        "a time for the persons to appear and to go",
      ],
      "crm": [
        "a chart of the total by month",
      ],
      "invoicing": [
        "a trash for the clients",
      ],
      "kiosk": [
        "a calendar of the orders",
        "a button that copies an order",
        "a trash for the dishes",
        "hearts on the dishes",
        "a time for the dishes to appear and to go",
      ],
      "marketplace": [
        "a time for the items to appear and to go",
      ],
      "painter": [
        "a mail every Monday with what is due",
        "a trash for the jobs",
        "hearts on the jobs",
        "a time for the jobs to appear and to go",
      ],
      "product": [],
      "records": [
        "hearts on the cards",
        "a time for the cards to appear and to go",
      ],
      "restaurant": [
        "a trash for the menus",
      ],
      "status": [
        "a calendar of the updates",
        "a list of the updates that are due",
        "a trash for the components",
      ],
      "support": [
        "a trash for the cases",
      ],
      "ultra": [
        "a list of the workshop sessions that are due",
        "a button that copies a kit order",
        "a trash for the mentors",
        "hearts on the mentors",
        "a time for the mentors to appear and to go",
      ],
    }
  `);
});

/** An app that gets every idea, its names given: no rule may hang on one of them. */
const wide = (n: (name: string) => string) => `smithable: 0.1
app: { name: Any }
models:
  ${n("Task")}:
    fields:
      ${n("title")}: string!
      ${n("day")}: date!
      ${n("state")}: ${n("open")} | ${n("waiting")} | ${n("done")}
      ${n("cost")}: money
      ${n("lines")}: ${n("Line")}[]
      ${n("room")}: ${n("Room")}!
  ${n("Line")}:
    fields:
      ${n("task")}: ${n("Task")}!
      ${n("label")}: string!
      ${n("count")}: int
  ${n("Room")}:
    fields:
      ${n("called")}: string!
      ${n("photo")}: picture
pages:
  ${n("board")}:
    dashboard:
      ${n("all")}: { count: ${n("Task")} }
  ${n("tasks")}: { crud: ${n("Task")} }
  ${n("rooms")}: { crud: ${n("Room")} }
`;
const access = (n: (name: string) => string) => `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
public: { pages: [${n("rooms")}], read: [${n("Room")}] }
roles:
  admin: all
  ${n("member")}: { pages: all, read: all }
`;
const marked = (x: string) => `<${x}>`;
const NAMES = [
  ...new Set([...`${wide(marked)}${access(marked)}`.matchAll(/<(\w+)>/g)].map((m) => m[1] ?? "")),
];
/** Names that mean something else than what they stand for here, and names that mean nothing. */
const MISLEADING =
  "Calendar trash birthday due monday finished Invoice total chart amount copied Message sender year Payment favorites saved window appears week mail status".split(
    " ",
  );

test("an app that has room for them gets all eight, and no name in it changes an answer", {
  timeout: LONG,
}, () => {
  const plain = (x: string) => x;
  const nothing = (x: string) => `${x[0]}${NAMES.indexOf(x)}x`;
  const misleading = (x: string) => {
    const other = MISLEADING[NAMES.indexOf(x) % MISLEADING.length] ?? "";
    const cased = /^[A-Z]/.test(x) ? other[0]?.toUpperCase() : other[0]?.toLowerCase();
    return `${cased}${other.slice(1)}${NAMES.indexOf(x) >= MISLEADING.length ? "Too" : ""}`;
  };
  const shapes = [plain, nothing, misleading].map((n) => {
    let files: ProjectFiles = { spec: wide(n), auth: access(n) };
    const shape: unknown[] = [];
    for (const id of IDEAS) {
      const [idea] = found(files, [id]);
      const choice = idea?.choices.at(-1);
      if (!idea || !choice) throw new Error(`${id} is not offered`);
      // What it does, with this app's names read back as the plain ones.
      const back = new Map(NAMES.map((x) => [n(x), x]));
      const made = (key: string) => ["page", "tile", "action", "name", "outgoing"].includes(key);
      // The operations' own words, which a name of the app may be spelt like.
      const words = ["op", "measure", "every", "at", "to", "within", "recipient"];
      const read = (value: unknown, names = false): unknown =>
        typeof value === "string"
          ? value
              .split(".")
              .map((part) => back.get(part) ?? part)
              .join(".")
          : Array.isArray(value)
            ? value.map((v) => read(v))
            : value && typeof value === "object"
              ? Object.fromEntries(
                  Object.entries(value).map(([k, v]) => [
                    (names && back.get(k)) || k,
                    words.includes(k) && !names
                      ? v
                      : made(k) && !back.has(String(v))
                        ? "made"
                        : read(v, k === "where" || k === "copy"),
                  ]),
                )
              : value;
      shape.push([id, idea.choices.length, read(choice.steps)]);
      const result = applyOperations(files, choice.steps);
      if (!result.ok) throw new Error(`${id}: ${result.message}`);
      files = result.files;
    }
    // With all eight in, the rooms could have a trash too, and nothing else is left.
    expect(found(files).map((i) => i.id)).toEqual(["trash"]);
    return shape;
  });
  expect(shapes[1]).toEqual(shapes[0]);
  expect(shapes[2]).toEqual(shapes[0]);
});
