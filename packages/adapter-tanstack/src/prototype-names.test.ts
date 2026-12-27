import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A choice named like what every plain object has is read as a name: the app's files never carry
// the object's own machinery ("function toString() { [native code] }") for it. No field may have
// such a name (core's own-names.test.ts): the record's type would not hold it.
test("choices called like an object's own properties generate as choices", () => {
  const names = Object.getOwnPropertyNames(Object.prototype).filter((n) =>
    /^[a-z][A-Za-z0-9]*$/.test(n),
  );
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Notes }\nmodels:\n  Note:\n    fields: { title: string!, kind: ${names.join(" | ")} }\npages:\n  notes: { crud: Note }\n`,
  }).ir as SpecIR;
  expect(ir).toBeDefined();
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [notes], read: [Note] }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  for (const file of files) expect(file.content, file.path).not.toMatch(/native code/);
  const ui = files.find((f) => f.path === "src/generated/note.ts")?.content ?? "";
  expect(ui).toContain('"To string"');
});

// An action may be called toString or valueOf, which every plain object has: the activity log, the
// record's history and the recent changes say it in words, not by what the object carries.
test("an action called like an object's own property is said in words", async () => {
  const path: string = "../templates/src/kit/format.ts";
  const { didText } = (await import(path)) as {
    didText: (action: string, labels?: Record<string, string>) => string;
  };
  expect(didText("toString")).toBe("to string");
  expect(didText("valueOf")).toBe("value of");
  expect(didText("hasOwnProperty", {})).toBe("has own property");
  expect(didText("toString", { toString: "Archive" })).toBe("archive");
  expect(didText("valueOf", { valueOf: "Put a price on" })).toBe("put a price on");

  // The same names through a generated app: with no label in the content file, and with one.
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Notes }\nmodels:\n  Note:\n    fields: { title: string!, status: { type: new | done, default: new } }\nactions:\n  toString: { on: Note, set: { status: done } }\n  valueOf: { on: Note, set: { status: new } }\npages:\n  notes: { crud: Note, actions: [toString, valueOf] }\n",
  }).ir as SpecIR;
  expect(ir).toBeDefined();
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
    },
    ir,
  ).auth as AuthIR;
  const activity = (content = emptyContent()) =>
    generateApp(ir, { smithableVersion: "0.0.0", auth, content }).find(
      (f) => f.path === "src/generated/activity.server.ts",
    )?.content ?? "";
  expect(activity()).toContain("didText(action);");
  const worded = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\nactions:\n  toString: { label: Archive }\n  valueOf: { label: Reopen }\n",
    },
    ir,
  ).content;
  expect(worded).toBeDefined();
  expect(activity(worded)).toContain(
    'didText(action, { "toString": "Archive", "valueOf": "Reopen" });',
  );
});
